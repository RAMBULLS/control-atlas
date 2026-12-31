#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJsonAtomically } from './lib/write-json-atomically.mjs';
import { INGESTION_STAGES, INGESTION_TASKS, validateIngestionPipelineDefinition } from './lib/ingestion-pipeline.mjs';
import { loadSourceRefreshContract, validateSourceRefreshContract } from './lib/source-refresh-contract.mjs';
import { sourceUnitsForTask, localProjectionForTask, localExtraction, loadSourceUnitInventory } from './lib/refresh-source-outputs.mjs';
import { loadHydrationResolutions } from './hydrate-artifacts.mjs';
import { acceptedInputs, fileProjection, recordedInputs } from './lib/accepted-inputs.mjs';
import { runSourceTransaction } from './lib/source-transaction.mjs';
import { cloudReview } from './lib/editorial-providers.mjs';
import { refreshBuildDecision } from '../tools/classify-refresh-outcome.mjs';
import { resetSourceCheckReceipt, sourceCheckReceiptPath } from './lib/source-check-receipts.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Between whole-source attempts after a transient failure: 15s, then 30s (cap 60s).
export const DEFAULT_UNIT_BACKOFF = Object.freeze({ baseMs: 15000, maxMs: 60000 });

export function executeRefreshUnit(unit, root, spawn = spawnSync) {
  const args = unit.script === 'fetch-disa-stigs.mjs' && process.platform === 'win32'
    ? ['--max-old-space-size=1024', '--expose-gc', join(root, 'scripts', unit.script), ...unit.args]
    : [join(root, 'scripts', unit.script), ...unit.args];
  const result = spawn(process.execPath, args, {
    cwd: root, stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024, timeout: 15 * 60 * 1000,
    env: { ...process.env, CONTROL_ATLAS_REQUIRE_FRESH_FETCH: '1',
      CONTROL_ATLAS_SOURCE_CHECK_RECEIPT: unit.checkReceiptPath ? join(root, unit.checkReceiptPath) : '',
      CONTROL_ATLAS_REFRESH_STARTED_AT: unit.refreshStartedAt || '',
    },
  });
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${unit.script} exited ${result.status}: ${String(result.stderr || result.signal || 'No diagnostic was recorded').trim().slice(-4000)}`);
}

async function withRefreshEnv(unit, root, operation) {
  const keys = ['CONTROL_ATLAS_REQUIRE_FRESH_FETCH', 'CONTROL_ATLAS_SOURCE_CHECK_RECEIPT', 'CONTROL_ATLAS_REFRESH_STARTED_AT'];
  const prior = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.CONTROL_ATLAS_REQUIRE_FRESH_FETCH = '1';
  process.env.CONTROL_ATLAS_SOURCE_CHECK_RECEIPT = unit.checkReceiptPath ? join(root, unit.checkReceiptPath) : '';
  process.env.CONTROL_ATLAS_REFRESH_STARTED_AT = unit.refreshStartedAt || '';
  try {
    return await operation();
  } finally {
    for (const key of keys) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  }
}

/**
 * Executes high-unit-count remote scripts (hydrate-artifacts and
 * enrich-commons-resources) in-process inside the existing per-unit
 * runSourceTransaction rollback boundary to avoid 150+ Node cold starts while
 * preserving exact receipt scoping and failure isolation.
 */
export async function executeRefreshUnitInProcess(unit, root, {
  fallback = executeRefreshUnit,
  hydrateImpl,
  enrichImpl,
} = {}) {
  const args = unit.args || [];
  if (unit.script === 'hydrate-artifacts.mjs' && args.length === 2 && args[0] === '--only' && args[1]) {
    const hydrate = hydrateImpl || (await import('./hydrate-artifacts.mjs')).hydrateArtifacts;
    return withRefreshEnv(unit, root, () => hydrate({ root, only: args[1], ...(unit.resolutions ? { resolutions: unit.resolutions } : {}),
      ...(unit.reviewMissing ? { reviewMissing: unit.reviewMissing } : {}) }));
  }
  if (unit.script === 'enrich-commons-resources.mjs') {
    const idArg = args.find((arg) => arg.startsWith('--id='));
    const id = idArg ? idArg.slice('--id='.length) : '';
    if (id) {
      const enrich = enrichImpl || (await import('./enrich-commons-resources.mjs')).enrichCommonsDataset;
      return withRefreshEnv(unit, root, async () => {
        const datasetPath = join(root, 'data', 'commons-resource-dataset.json');
        const current = JSON.parse(readFileSync(datasetPath, 'utf8'));
        const { dataset, unchanged } = await enrich(current, {
          refresh: args.includes('--refresh'),
          id,
          validateMedia: args.includes('--validate-media'),
        });
        if (!unchanged) writeJsonAtomically(datasetPath, dataset, { recordArrays: ['collections', 'resources', 'evidenceCatalog'] });
      });
    }
  }
  return fallback(unit, root);
}

export async function runRefreshPipeline({
  root = ROOT, tasks = INGESTION_TASKS, executor = executeRefreshUnitInProcess, reviewMissing,
  validateCandidate, recordResult, finalize, hasPendingAcceptance, describeSources = sourceUnitsForTask, reuse,
  describeProjection = localProjectionForTask, sleep, backoff = DEFAULT_UNIT_BACKOFF, shouldBuild = () => ({ publish: true }),
} = {}) {
  if (typeof validateCandidate !== 'function' || typeof finalize !== 'function') {
    throw new Error('Refresh requires candidate validation and finalization gates');
  }
  // Resolve all ownership before any fetch or mutation.
  const inventory = loadSourceUnitInventory(root, tasks);
  const describeUnits = (task, inventory) => {
    const units = task.remote_fetch ? describeSources(task, inventory).map((unit) => {
      const checkReceiptPath = sourceCheckReceiptPath(unit.taskId, unit.sourceId);
      return { ...unit, checkReceiptPath, paths: [...(unit.paths || []), checkReceiptPath] };
    }) : [];
    if (task.remote_fetch && (!units.length || units.some((unit) => unit.paths.length < 2))) {
      throw new Error(`Missing output ownership for ${task.id}`);
    }
    return units;
  };
  const execution = tasks.map((task) => {
    if (task.isolation !== (task.remote_fetch === true ? 'quarantinable' : 'fail_fast')) {
      throw new Error(`Invalid isolation for ${task.id}`);
    }
    const units = describeUnits(task, inventory);
    return { task, units, projection: describeProjection(task) };
  });
  console.log(`Refresh plan: ${execution.length} tasks; ${execution.reduce((sum, entry) => sum + entry.units.length, 0)} remote source units; sequential execution; retries declared per unit.`);
  const startedAt = new Date().toISOString();
  const results = [];
  const sourceResults = [];
  function save(status, failedTask = null) {
    const timing = { started_at: startedAt, completed_at: status === 'running' ? null : new Date().toISOString() };
    writeJsonAtomically(join(root, 'data', 'ingestion-pipeline-manifest.json'), {
      schema_version: '1.0', pipeline: 'Control Atlas public-source ingestion',
      stages: INGESTION_STAGES, ...timing, status, failed_task: failedTask, results,
    });
    writeJsonAtomically(join(root, '.local', 'source-refresh-results.json'), {
      schema_version: '1.0', ...timing, status, failed_task: failedTask, results: sourceResults,
      successfulPaths: [...new Set(sourceResults.flatMap((entry) => entry.successfulPaths))],
      quarantinedPaths: [...new Set(sourceResults.flatMap((entry) => entry.quarantinedPaths))],
    });
  }
  save('running');
  let skipProjection = false;
  let quietPaths;
  for (const { task, units, projection } of execution) {
    const taskStarted = Date.now();
    const taskSources = [];
    const taskRecord = { task_id: task.id, script: task.script, args: task.args || [], stages: task.stages, scope: task.scope };
    try {
      if (task.id === 'build-taxonomy-registry') {
        const decision = await shouldBuild();
        const bookkeeping = new Set(decision?.bookkeeping_paths);
        skipProjection = decision?.publish === false && !hasPendingAcceptance?.(sourceResults, bookkeeping);
        if (skipProjection) quietPaths = bookkeeping;
      }
      if (skipProjection) {
        results.push({ ...taskRecord, status: 'skipped_unchanged',
          reason: 'Verified inputs unchanged with no pending acceptance or freshness update.' });
        save('running');
        continue;
      }
      console.log(`\n==> [${task.stages.join(' + ')}] ${task.id}`);
      const extraction = localExtraction(task.id);
      const reconcile = task.id === 'reconcile-freshness';
      const local = reuse && (projection || extraction || reconcile) ? {
        taskId: task.id, sourceId: projection?.sourceId || task.id, isolation: 'fail_fast',
        checkReceiptPath: sourceCheckReceiptPath(task.id, projection?.sourceId || task.id),
      } : null;
      if (local) resetSourceCheckReceipt(root, local, reuse(local));
      if (task.remote_fetch) {
        // Resolve the just-admitted editions once, after acquisition. Re-reading
        // all the catalogs for every artifact is both expensive and inconsistent.
        const resolutions = task.id === 'hydrate-artifacts' ? loadHydrationResolutions(root, reuse) : null;
        // A newly admitted build can add or remove child pages. Use the
        // post-acquisition inventory while preserving the preflight checks.
        const planned = resolutions ? describeUnits(task, { ...inventory, hydration: resolutions }) : units;
        for (const unit of planned) {
          let review;
          const investigate = resolutions && reviewMissing ? { reviewMissing: async question => {
            review = await reviewMissing(question);
            return review;
          } } : {};
          const result = await runSourceTransaction({
            root, sourceId: unit.sourceId, paths: unit.paths, attempts: unit.retries || 1,
            backoff, ...(sleep ? { sleep } : {}),
            operation: async () => {
              // A failed partial attempt cannot lend checks to a later retry.
              resetSourceCheckReceipt(root, unit, reuse?.(unit));
              await executor({ ...unit, ...investigate, ...(resolutions ? { resolutions } : {}), refreshStartedAt: startedAt }, root);
              if (unit.followUp) await executor({ ...unit, ...unit.followUp, followUp: undefined, refreshStartedAt: startedAt }, root);
            },
            validate: () => validateCandidate(unit),
          });
          const reuseEvidence = result.status === 'accepted' && reuse
            ? recordedInputs(join(root, unit.checkReceiptPath)) : {};
          const entry = {
            ...unit, ...(reuseEvidence.input_proofs ? { reused_inputs: reuseEvidence.reused_inputs } : {}), status: result.status, attempts: result.attempts, completed_at: new Date().toISOString(),
            ...(result.error ? { error: result.error, failure_class: result.failure_class } : {}),
            ...(result.status === 'quarantined' && review?.memo ? { editorial: review.memo } : {}),
            successfulPaths: result.status === 'accepted' ? [...unit.paths] : [],
            quarantinedPaths: result.status === 'quarantined' ? [...unit.paths] : [],
          };
          sourceResults.push(entry);
          taskSources.push({ source_id: entry.sourceId, status: entry.status, attempts: entry.attempts, ...reuseEvidence });
          await recordResult?.(entry);
          if (entry.status === 'quarantined') save('running');
        }
      } else {
        const files = paths => paths.map(path => join(root, path));
        const derived = extraction && local && fileProjection(task.id, task.args || [], files(extraction.outputs),
          { receiptPath: join(root, local.checkReceiptPath), dependencies: files(extraction.inputs) });
        if (!derived?.reused) {
          await executor({ ...task, taskId: task.id, sourceId: task.id, ...(reconcile ? local : {}), args: task.args || [], refreshStartedAt: startedAt }, root);
          derived?.commit();
        }
      }
      // These local derivations have no publisher requests. Keep their proofs
      // apart from remote checks and recovery results.
      if (projection) await executor({ ...projection, ...local, refreshStartedAt: startedAt }, root);
      if (local) taskRecord.projection = { source_id: local.sourceId, ...recordedInputs(join(root, local.checkReceiptPath)) };
      const quarantined = taskSources.filter((entry) => entry.status === 'quarantined').length;
      results.push({
        ...taskRecord,
        status: quarantined ? (quarantined === taskSources.length ? 'quarantined' : 'partial') : 'complete',
        attempts: Math.max(1, ...taskSources.map((entry) => entry.attempts)),
        duration_ms: Date.now() - taskStarted,
        ...(taskSources.length ? { source_results: taskSources } : {}),
      });
      save('running');
    } catch (error) {
      results.push({ ...taskRecord, status: 'failed', attempts: 1, duration_ms: Date.now() - taskStarted, error: String(error.message || error) });
      save('failed', task.id);
      throw error;
    }
  }
  try {
    await finalize(sourceResults, quietPaths);
  } catch (error) {
    save('failed', 'candidate-finalization');
    throw error;
  }
  const status = sourceResults.some((entry) => entry.status === 'quarantined') ? 'complete_with_quarantine' : 'complete';
  save(status);
  if (reuse) {
    const entries = results.flatMap(row => [...(row.source_results || []), ...(row.projection ? [row.projection] : [])]);
    const reused = entries.reduce((total, entry) => total + (entry.reused_inputs || 0), 0);
    const recorded = entries.reduce((total, entry) => total + (entry.input_proofs?.length || 0), 0);
    console.log('Input reuse: ' + reused + ' unchanged projections reused, ' + recorded + ' bound to accepted results.');
  }
  return { status, results, sourceResults };
}

// This report survives even when the publication decision restores the
// tracked manifest. Only fixed identifiers and aggregate counts are printed.
export function processingSummary(results) {
  const counts = new Map();
  let accepted = 0;
  let reused = 0;
  for (const task of results) {
    for (const unit of [...(task.source_results || []), ...(task.projection ? [task.projection] : [])]) {
      for (const row of unit.input_decisions || []) {
        accepted++;
        if (['reused', 'preflight_reused'].includes(row.reason)) reused++;
        const key = [task.task_id, unit.source_id, row.operation, row.reason]
          .map(value => String(value).replace(/[^a-zA-Z0-9_./-]/g, '_')).join(' | ');
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
  }
  const skipped = results.filter(task => task.status === 'skipped_unchanged').length;
  return ['### Refresh processing', '',
    accepted + ' accepted results, ' + reused + ' reused, ' + (accepted - reused) + ' processed or rechecked.',
    skipped + ' downstream tasks skipped because the inputs were unchanged.', '',
    'Task | Source | Operation | Reason | Results', '--- | --- | --- | --- | ---:',
    ...Array.from(counts, ([key, count]) => key + ' | ' + count), ''].join('\n');
}

async function main() {
  const errors = validateIngestionPipelineDefinition();
  if (errors.length) throw new Error(`Invalid ingestion pipeline: ${errors.join('; ')}`);
  const contractErrors = validateSourceRefreshContract(
    loadSourceRefreshContract(), INGESTION_TASKS,
    readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'),
    JSON.parse(readFileSync(join(ROOT, 'data', 'source-registry.json'), 'utf8')),
  );
  if (contractErrors.length) throw new Error(`Invalid source refresh contract: ${contractErrors.join('; ')}`);
  const { createCandidateGate } = await import('./lib/refresh-candidate-gate.mjs');
  const gate = await createCandidateGate(ROOT);
  const editorial = await cloudReview();
  const result = await runRefreshPipeline({ ...gate, root: ROOT, reviewMissing: editorial.review, reuse: acceptedInputs(ROOT), shouldBuild: () => refreshBuildDecision(ROOT) });
  await editorial.exampleIfRequested();
  const summary = editorial.summary();
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n\n' + processingSummary(result.results));
  console.log(`\nrefresh:data ${result.status}; source outcomes: .local/source-refresh-results.json`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}

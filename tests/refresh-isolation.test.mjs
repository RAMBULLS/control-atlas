import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';
import { runRefreshPipeline, executeRefreshUnit, executeRefreshUnitInProcess } from '../scripts/refresh-data.mjs';
import { INGESTION_TASKS, validateIngestionPipelineDefinition } from '../scripts/lib/ingestion-pipeline.mjs';
import { sourceUnitsForTask, localProjectionForTask } from '../scripts/lib/refresh-source-outputs.mjs';
import { fetchFrameworkCatalogs } from '../scripts/fetch-framework-catalogs.mjs';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', '.local', 'refresh-isolation-tests');
mkdirSync(fixtures, { recursive: true });
after(() => rmdirSync(fixtures));
function setup(t) {
  const root = mkdtempSync(join(fixtures, 'run-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, value) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), value); };
  const get = (path) => readFileSync(join(root, path), 'utf8');
  return { root, put, get };
}
const task = (id, remote = true) => ({ id, script: `${id}.mjs`, args: [], stages: ['acquire'], scope: [id], retries: 1, remote_fetch: remote, isolation: remote ? 'quarantinable' : 'fail_fast' });
const descriptor = (task) => [{ taskId: task.id, sourceId: task.id, script: task.script, args: [], paths: ['data/shared.json'], retries: task.retries }];
const gates = { validateCandidate: () => {}, finalize: () => {}, describeProjection: () => null };

test('unchanged validated inputs skip heavy projections and retain an explicit task disposition', async (t) => {
  const { root, put, get } = setup(t); put('data/shared.json', '{}');
  const calls = [];
  const result = await runRefreshPipeline({ ...gates, root,
    tasks: [task('source'), task('build-taxonomy-registry', false), task('build-framework-data', false)],
    describeSources: descriptor, shouldBuild: () => ({ publish: false }), executor: (unit) => calls.push(unit.taskId),
  });
  assert.deepEqual(calls, ['source']);
  assert.equal(result.results[1].status, 'skipped_unchanged');
  assert.equal(result.results[2].status, 'skipped_unchanged');
  assert.ok(JSON.parse(get('data/ingestion-pipeline-manifest.json')).results[1].reason.includes('unchanged'));
});

test('a failed projection decision leaves a failed run with the exact task and no source quarantine', async (t) => {
  const { root, get } = setup(t);
  await assert.rejects(runRefreshPipeline({ ...gates, root, tasks: [task('build-taxonomy-registry', false)],
    shouldBuild: () => { throw new Error('Could not read the reviewed baseline'); },
    executor: () => assert.fail('no projection can be selected'), finalize: () => assert.fail('no acceptance'),
  }), /Could not read the reviewed baseline/);
  const report = JSON.parse(get('.local/source-refresh-results.json'));
  assert.equal(report.status, 'failed');
  assert.equal(report.failed_task, 'build-taxonomy-registry');
  assert.deepEqual(report.results, []);
  assert.match(JSON.parse(get('data/ingestion-pipeline-manifest.json')).results.at(-1).error, /reviewed baseline/);
});

test('failed subprocess reports the actual source diagnostic and has a finite deadline', () => {
  assert.throws(() => executeRefreshUnit({ script: 'example.mjs', args: [] }, '.', (_exe, _args, options) => {
    assert.equal(options.timeout, 900000);
    return { status: 1, stderr: 'HTTP 404: official publisher detail is missing' };
  }), /HTTP 404: official publisher detail is missing/);
});

test('registered reference reconciliation fails the refresh before finalization', async (t) => {
  const { root, get } = setup(t);
  const reconciliation = INGESTION_TASKS.find((entry) => entry.id === 'verify-reference-relationships');
  assert.equal(reconciliation?.script, 'verify-reference-relationships.mjs');
  assert.equal(reconciliation.isolation, 'fail_fast');
  const seen = [];
  await assert.rejects(runRefreshPipeline({ ...gates, root, tasks: [reconciliation],
    executor: (unit) => { seen.push(unit.script); throw new Error('Missing publisher assertion endpoint'); },
    finalize: () => assert.fail('unreconciled relationships cannot finalize'),
  }), /Missing publisher assertion endpoint/);
  assert.deepEqual(seen, ['verify-reference-relationships.mjs']);
  const manifest = JSON.parse(get('data/ingestion-pipeline-manifest.json'));
  assert.equal(manifest.status, 'failed');
  assert.equal(manifest.failed_task, 'verify-reference-relationships');
});

test('every production remote task has explicit outputs and local isolation cannot quarantine', () => {
  assert.deepEqual(validateIngestionPipelineDefinition(), []);
  const remote = INGESTION_TASKS.filter((entry) => entry.remote_fetch);
  assert.equal(remote.length, 16);
  for (const entry of remote) assert.ok(sourceUnitsForTask(entry, { hydration: [{ id: 'artifact-example' }], resourceIds: ['repo-example'] }).every((unit) => unit.paths.length));
  const invalid = INGESTION_TASKS.map((entry) => entry.remote_fetch ? entry : { ...entry, isolation: 'quarantinable' });
  assert.match(validateIngestionPipelineDefinition(invalid).join(' '), /invalid isolation/);
  assert.throws(() => sourceUnitsForTask(task('unowned')), /no declared output/);
});

test('remote quarantine restores immediate shared state and allows the next source and local task', async (t) => {
  const { root, put, get } = setup(t);
  put('data/shared.json', 'original');
  const seen = [];
  const recorded = [];
  let finalized;
  const result = await runRefreshPipeline({ ...gates, root,
    tasks: [task('A'), task('B'), task('C'), task('local', false)], describeSources: descriptor,
    executor: (unit) => {
      if (unit.sourceId === 'C') assert.deepEqual(recorded, ['A', 'B']);
      seen.push(unit.sourceId);
      if (unit.sourceId === 'A') put('data/shared.json', 'accepted A');
      if (unit.sourceId === 'B') { put('data/shared.json', 'bad B'); throw new Error('offline'); }
      if (unit.sourceId === 'C') assert.equal(get('data/shared.json'), 'accepted A');
    }, recordResult: (result) => recorded.push(result.sourceId), finalize: (results) => { finalized = results; },
  });
  assert.deepEqual(seen, ['A', 'B', 'C', 'local']);
  assert.equal(result.status, 'complete_with_quarantine');
  assert.equal(result.results[1].status, 'quarantined');
  assert.equal(finalized.length, 3);
  const report = JSON.parse(get('.local/source-refresh-results.json'));
  assert.deepEqual(report.results[1].quarantinedPaths, ['data/shared.json', '.local/source-check-receipts/B--B.json']);
  assert.equal(existsSync(join(root, report.results[1].checkReceiptPath)), false, 'quarantine removes rejected attempt receipts');
  assert.equal(JSON.parse(get(report.results[0].checkReceiptPath)).source_id, 'A');
  assert.equal(report.results[1].error, 'offline');
});

test('retry starts with empty request receipts and local projections cannot inherit an active receipt sink', async (t) => {
  const { root, put, get } = setup(t);
  put('data/shared.json', 'accepted');
  let attempts = 0;
  await runRefreshPipeline({ ...gates, root, tasks: [{ ...task('remote'), retries: 2 }], describeSources: descriptor,
    sleep: async () => {}, executor: (unit) => {
      const receipt = JSON.parse(get(unit.checkReceiptPath));
      assert.deepEqual(receipt.requests, [], 'each attempt starts empty');
      assert.equal(unit.refreshStartedAt, JSON.parse(get('.local/source-refresh-results.json')).started_at);
      attempts += 1;
      if (attempts === 1) {
        receipt.requests.push({ url: 'https://csrc.nist.gov/partial-attempt' });
        put(unit.checkReceiptPath, JSON.stringify(receipt));
        const error = new Error('connection reset');
        error.code = 'ECONNRESET';
        throw error;
      }
    },
  });
  assert.equal(attempts, 2);
  const report = JSON.parse(get('.local/source-refresh-results.json'));
  assert.deepEqual(JSON.parse(get(report.results[0].checkReceiptPath)).requests, []);
  executeRefreshUnit({ script: 'local.mjs', args: [] }, root, (_exe, _args, options) => {
    assert.equal(options.env.CONTROL_ATLAS_SOURCE_CHECK_RECEIPT, '');
    return { status: 0 };
  });
});

test('framework catalogs execute as independent only units followed by one local projection', async (t) => {
  const { root, put } = setup(t);
  const framework = INGESTION_TASKS.find((entry) => entry.id === 'fetch-framework-catalogs');
  const units = sourceUnitsForTask(framework);
  for (const unit of units) for (const path of unit.paths) put(path, 'last-good');
  const seen = [];
  const result = await runRefreshPipeline({ ...gates, root, tasks: [framework],
    describeProjection: localProjectionForTask,
    executor: (unit) => {
      seen.push(unit.args);
      if (unit.sourceId === 'nist-csf-2') throw new Error('CSF unavailable');
    },
  });
  assert.equal(units.length, 8);
  // "CSF unavailable" is a deterministic answer, so it is not asked for twice.
  assert.deepEqual(seen.slice(0, 8), units.map((unit) => unit.args));
  assert.deepEqual(seen[8], localProjectionForTask(framework).args);
  assert.deepEqual(units.at(-1).args, ['--public', 'fedramp-baselines']);
  assert.equal(result.results[0].status, 'partial');
});

test('quarantined NIST baseline refresh restores catalog and profile evidence together', async (t) => {
  const { root, put, get } = setup(t);
  const framework = INGESTION_TASKS.find((entry) => entry.id === 'fetch-framework-catalogs');
  const unit = sourceUnitsForTask(framework).find((entry) => entry.sourceId === 'nist-800-53-rev5');
  assert.deepEqual(unit.paths, ['data/controls-800-53.json', 'data/nist-800-53b-profile-manifest.json']);
  for (const path of unit.paths) put(path, `accepted ${path}`);
  const result = await runRefreshPipeline({ ...gates, root, tasks: [framework], describeSources: () => [unit],
    executor: () => { for (const path of unit.paths) put(path, 'rejected partial update'); throw new Error('offline'); },
  });
  assert.equal(result.status, 'complete_with_quarantine');
  for (const path of unit.paths) assert.equal(get(path), `accepted ${path}`);
});

test('unknown ownership fails before any task, manifest or source write', async (t) => {
  const { root } = setup(t);
  await assert.rejects(runRefreshPipeline({ ...gates, root,
    tasks: [task('local', false), task('unowned')], executor: () => assert.fail('must not execute'),
  }), /no declared output/);
  assert.equal(existsSync(join(root, 'data/ingestion-pipeline-manifest.json')), false);
});

test('local failure stops subsequent work and finalization without quarantine', async (t) => {
  const { root, get } = setup(t);
  const seen = [];
  await assert.rejects(runRefreshPipeline({ ...gates, root,
    tasks: [task('local', false), task('later', false)],
    executor: (unit) => { seen.push(unit.sourceId); throw new Error('local invariant'); },
    finalize: () => assert.fail('must not finalize'),
  }), /local invariant/);
  assert.deepEqual(seen, ['local']);
  const manifest = JSON.parse(get('data/ingestion-pipeline-manifest.json'));
  assert.equal(manifest.status, 'failed');
  assert.equal(manifest.failed_task, 'local');
});

test('candidate validation rolls back while finalization failure remains fail-fast', async (t) => {
  const { root, put, get } = setup(t);
  put('data/shared.json', 'last-good');
  await assert.rejects(runRefreshPipeline({ ...gates, root, tasks: [task('A')], describeSources: descriptor,
    executor: () => put('data/shared.json', 'invalid'),
    validateCandidate: () => { throw new Error('candidate mismatch'); },
    finalize: (results) => { assert.equal(results[0].status, 'quarantined'); throw new Error('final invariant'); },
  }), /final invariant/);
  assert.equal(get('data/shared.json'), 'last-good');
  assert.equal(JSON.parse(get('.local/source-refresh-results.json')).failed_task, 'candidate-finalization');
});

test('derived projections run after raw fetch and before candidate validation', async (t) => {
  const { root, put, get } = setup(t);
  const source = { ...INGESTION_TASKS.find((entry) => entry.id === 'fetch-nara-cui'), retries: 1 };
  const unit = sourceUnitsForTask(source)[0];
  for (const path of unit.paths) put(path, 'old');
  const seen = [];
  await runRefreshPipeline({ ...gates, root, tasks: [source], executor: (operation) => {
    if (operation.args[0] === '--public') {
      seen.push('projection');
      assert.equal(get('data/nara-cui-registry-manifest.json'), 'fresh raw');
      put('data/cui-policy.json', 'fresh normalized');
    } else {
      seen.push('raw');
      put('data/nara-cui-registry-manifest.json', 'fresh raw');
    }
  }, validateCandidate: () => {
    seen.push('validate');
    assert.equal(get('data/cui-policy.json'), 'fresh normalized');
  } });
  assert.deepEqual(seen, ['raw', 'projection', 'validate']);
  for (const id of ['fetch-zero-trust-workbooks', 'fetch-nist-zero-trust', 'fetch-nist-structured-catalogs']) {
    const derived = sourceUnitsForTask(INGESTION_TASKS.find((entry) => entry.id === id))[0];
    for (const catalog of derived.followUp.args.slice(1)) assert.ok(derived.paths.includes(`data/${catalog}.json`));
  }
});

test('failed projection restores raw and normalized outputs in the same transaction', async (t) => {
  const { root, put, get } = setup(t);
  const source = { ...INGESTION_TASKS.find((entry) => entry.id === 'fetch-nara-cui'), retries: 1 };
  const unit = sourceUnitsForTask(source)[0];
  for (const path of unit.paths) put(path, 'last-good');
  const result = await runRefreshPipeline({ ...gates, root, tasks: [source], executor: (operation) => {
    if (operation.args[0] === '--public') {
      put('data/cui-policy.json', 'partial projection');
      throw new Error('projection failed');
    }
    put('data/nara-cui-registry-manifest.json', 'fresh raw');
  }, validateCandidate: () => assert.fail('incomplete projection cannot validate') });
  assert.equal(result.sourceResults[0].status, 'quarantined');
  for (const path of unit.paths) assert.equal(get(path), 'last-good');
});

test('DoD projection follows extraction and initial projection excludes dynamic or remote catalogs', async (t) => {
  const { root } = setup(t);
  const source = INGESTION_TASKS.find((entry) => entry.id === 'extract-dod-zero-trust');
  const seen = [];
  await runRefreshPipeline({ ...gates, root, tasks: [source], describeProjection: localProjectionForTask,
    executor: (unit) => seen.push([unit.script, unit.args]),
  });
  assert.deepEqual(seen, [['extract-dod-zt.mjs', []], ['fetch-framework-catalogs.mjs', ['--public', 'dod-zt']]]);
  const initial = localProjectionForTask(INGESTION_TASKS.find((entry) => entry.id === 'fetch-framework-catalogs')).args;
  for (const id of ['dod-zt', 'cui-policy', 'nist-zt', 'microsoft-zt-maturity', 'nist-iot-cybersecurity', 'nist-mobile-threats', 'fedramp-baselines']) assert.ok(!initial.includes(id));
});

test('FedRAMP membership failure propagates before any public catalog write', async () => {
  await assert.rejects(fetchFrameworkCatalogs({
    onlyPublic: ['fedramp-baselines'],
    fetchFedrampMembership: () => { throw new Error('workbook unavailable'); },
    fetchImpl: () => assert.fail('no unrelated catalog request'),
    writeJson: () => assert.fail('failed membership cannot publish fallback'),
  }), /workbook unavailable/);
});

test('in-process unit execution scopes receipt env for hydration and commons enrichment and preserves fallback', async (t) => {
  const { root, put, get } = setup(t);
  put('data/commons-resource-dataset.json', JSON.stringify({ collections: [], resources: [{ id: 'tool-demo', name: 'Demo' }], evidenceCatalog: [] }));
  const priorReceipt = process.env.CONTROL_ATLAS_SOURCE_CHECK_RECEIPT;
  const seen = [];

  await executeRefreshUnitInProcess(
    { script: 'hydrate-artifacts.mjs', args: ['--only', 'artifact-demo'], checkReceiptPath: '.local/r1.json', refreshStartedAt: '2026-12-21T00:00:00Z' },
    root,
    {
      hydrateImpl: async ({ root: targetRoot, only }) => {
        seen.push({ kind: 'hydrate', targetRoot, only, receipt: process.env.CONTROL_ATLAS_SOURCE_CHECK_RECEIPT, fresh: process.env.CONTROL_ATLAS_REQUIRE_FRESH_FETCH });
      },
      fallback: () => assert.fail('hydrate unit must run in-process'),
    },
  );
  assert.equal(process.env.CONTROL_ATLAS_SOURCE_CHECK_RECEIPT, priorReceipt);

  await executeRefreshUnitInProcess(
    { script: 'enrich-commons-resources.mjs', args: ['--refresh', '--id=tool-demo'], checkReceiptPath: '.local/r2.json', refreshStartedAt: '2026-12-21T00:00:00Z' },
    root,
    {
      enrichImpl: async (dataset, opts) => {
        seen.push({ kind: 'enrich', opts, receipt: process.env.CONTROL_ATLAS_SOURCE_CHECK_RECEIPT });
        dataset.resources[0].enriched = true;
        return { dataset };
      },
      fallback: () => assert.fail('commons unit must run in-process'),
    },
  );
  assert.equal(process.env.CONTROL_ATLAS_SOURCE_CHECK_RECEIPT, priorReceipt);
  assert.equal(JSON.parse(get('data/commons-resource-dataset.json')).resources[0].enriched, true);

  let fallbackCalls = 0;
  await executeRefreshUnitInProcess(
    { script: 'fetch-mitre-data.mjs', args: [] },
    root,
    { fallback: () => { fallbackCalls += 1; } },
  );
  assert.equal(fallbackCalls, 1);
  assert.equal(seen[0].kind, 'hydrate');
  assert.equal(seen[0].only, 'artifact-demo');
  assert.equal(seen[0].fresh, '1');
  assert.ok(seen[0].receipt.endsWith(join('.local', 'r1.json')));
  assert.equal(seen[1].kind, 'enrich');
  assert.deepEqual(seen[1].opts, { refresh: true, id: 'tool-demo', validateMedia: false });
  assert.ok(seen[1].receipt.endsWith(join('.local', 'r2.json')));
});

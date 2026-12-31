import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';
import { runRefreshPipeline, executeRefreshUnit, executeRefreshUnitInProcess, processingSummary } from '../scripts/refresh-data.mjs';
import { classifyRefresh } from '../tools/classify-refresh-outcome.mjs';
import { INGESTION_TASKS, validateIngestionPipelineDefinition } from '../scripts/lib/ingestion-pipeline.mjs';
import { sourceUnitsForTask, localProjectionForTask } from '../scripts/lib/refresh-source-outputs.mjs';
import { pageExtraction, collectStructuredAssets } from '../scripts/discover-nist-structured-assets.mjs';
import { catalogEntries, retrieveOlirEntry } from '../scripts/fetch-olir-catalog.mjs';
import { reusePlan, fileProjection, inputLedger, registryIdentity, recordedInputs } from '../scripts/lib/accepted-inputs.mjs';
import { observePublisherResponse } from '../scripts/lib/source-check-receipts.mjs';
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

test('a checked publisher replay skips processing and downstream work only for the identical accepted result', async t => {
  const { root, put, get } = setup(t);
  const path = 'data/shared.json';
  const registry = { freshness: { sources: [{ source_id: 'example', sync_model: 'auto_synced',
    last_checked: '2026-12-27', check_evidence: { checked_at: '2026-12-27T01:00:00Z' } }] } };
  put(path, '{}');
  let prior, checked = 0, parsed = 0, validated = 0, built = 0;
  async function run(body) {
    const head = Buffer.from(get(path));
    const result = await runRefreshPipeline({ ...gates, root, reuse: reusePlan('processor', prior),
      tasks: [task('source'), task('build-taxonomy-registry', false), task('build-framework-data', false)],
      describeSources: descriptor, validateCandidate: () => { validated++; },
      shouldBuild: () => classifyRefresh({ changes: [{ path, head, working: Buffer.from(get(path)) }],
        headRegistry: registry, workingRegistry: registry, now: new Date('2026-12-28') }),
      executor: unit => {
        if (unit.taskId !== 'source') { built++; return; }
        checked++;
        const work = fileProjection('read', [body], [join(root, path)], { receiptPath: join(root, unit.checkReceiptPath) });
        if (!work.reused) { parsed++; put(path, JSON.stringify({ content: JSON.parse(body) })); work.commit(); }
      },
    });
    prior = JSON.parse(get('data/ingestion-pipeline-manifest.json'));
    if (checked === 2) {
      const summary = processingSummary(result.results);
      assert.match(summary, /1 accepted results, 1 reused, 0 processed or rechecked/);
      assert.match(summary, /source \| source \| read \| reused \| 1/);
      assert.match(summary, /2 downstream tasks skipped/);
      assert.doesNotMatch(summary, /"one"|sha256/);
    }
    return [result.results[0].source_results[0].input_decisions[0].reason,
      result.results.filter(row => row.status === 'skipped_unchanged').length, checked, parsed, validated, built];
  }
  assert.deepEqual(await run('"one"'), ['no_prior_proof', 0, 1, 1, 1, 2]);
  assert.deepEqual(await run('"one"'), ['reused', 2, 2, 1, 2, 2]);
  assert.deepEqual(await run('"two"'), ['input_changed', 0, 3, 2, 3, 4]);
  put(path, '{"content":"damaged"}');
  assert.deepEqual(await run('"two"'), ['output_mismatch', 0, 4, 3, 4, 6]);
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
  const contract = JSON.parse(readFileSync('data/source-refresh-contract.json', 'utf8'));
  assert.deepEqual(remote.map(entry => [entry.id, entry.script]).sort(),
    contract.tasks.map(task => [task.task_id, task.script]).sort());
  for (const entry of remote) {
    const units = sourceUnitsForTask(entry, { hydration: [{ id: 'artifact-example' }], resourceIds: ['repo-example'] });
    assert.ok(units.length > 0 && units.every(unit => unit.paths.length > 0), entry.id);
    assert.equal(new Set(units.map(unit => unit.sourceId)).size, units.length, entry.id);
  }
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
  assert.deepEqual(unit.paths, [
    'data/controls-800-53.json', 'data/nist-800-53b-profile-manifest.json',
    'data/curated/reference-catalogs/publisher-units/nist-800-53a.json',
    'data/curated/reference-catalogs/publisher-units/nist-800-53b.json',
  ]);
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

test('hash before parse across refreshes, including five removals and a same-size correction', async (t) => {
  const { root, get, put } = setup(t);
  const source = INGESTION_TASKS.find(entry => entry.id === 'fetch-framework-catalogs');
  const unit = sourceUnitsForTask(source).find(entry => entry.sourceId === 'nist-ai-rmf-playbook');
  const file = unit.paths[0];
  const rows = Array.from({ length: 7 }, (_, index) => ({ title: `GOVERN ${index + 1}`, description: 'Original' }));
  let accepted;
  let raw;
  let parses = 0;
  const parse = JSON.parse;
  t.mock.method(JSON, 'parse', (text, ...rest) => {
    if (text === raw) parses++;
    return parse(text, ...rest);
  });
  const run = async (payload, processor = 'current', reject = false) => {
    raw = JSON.stringify(payload);
    const before = parses;
    const result = await runRefreshPipeline({
      ...gates, root, tasks: [source], describeSources: () => [unit],
      reuse: reusePlan(processor, accepted),
      executor: async ({ checkReceiptPath }) => {
        const receiptPath = join(root, checkReceiptPath);
        await fetchFrameworkCatalogs({ root, only: [unit.sourceId], receiptPath,
          fetchImpl: url => observePublisherResponse(new Response(raw), { path: receiptPath, url }) });
        const receipt = JSON.parse(get(checkReceiptPath));
        assert.equal(receipt.requests.length, 1);
        assert.equal(receipt.requests[0].byte_length, Buffer.byteLength(raw));
      },
      validateCandidate: () => !reject,
    });
    accepted = JSON.parse(get('data/ingestion-pipeline-manifest.json'));
    const outcome = result.results[0].source_results[0];
    assert.equal(outcome.status, reject ? 'quarantined' : 'accepted');
    if (reject) assert.equal(outcome.input_proofs, undefined);
    else assert.equal(outcome.reused_inputs, parses === before ? 1 : 0);
    return parses - before;
  };
  assert.equal(await run(rows), 1);
  const original = get(file);
  assert.equal(await run(rows), 0);
  assert.equal(get(file), original);
  const corrected = rows.map(row => ({ ...row, description: 'Repaired' }));
  assert.equal(JSON.stringify(rows).length, JSON.stringify(corrected).length);
  assert.equal(await run(corrected), 1);
  assert.equal(JSON.parse(get(file)).records[0].description, 'Repaired');
  const fewer = corrected.slice(5);
  assert.equal(await run(fewer), 1);
  assert.deepEqual(JSON.parse(get(file)).records.map(row => row.id), fewer.map(row => row.title));
  assert.equal(await run(fewer), 0);
  put(file, 'corrupt');
  assert.equal(await run(fewer), 1);
  assert.equal(await run(fewer, 'updated'), 1);
  const good = get(file);
  assert.equal(await run(rows, 'updated', true), 1);
  assert.equal(get(file), good);
  assert.equal(await run(rows, 'updated'), 1);
  assert.equal(await run(rows, 'updated'), 0);
  accepted.status = 'failed';
  assert.equal(await run(rows, 'updated'), 1);
});

test('reuse binds every upstream file and every output, including the companion manifest', t => {
  const { root, put } = setup(t);
  const receiptPath = join(root, 'receipt.json');
  const prior = [];
  const gate = () => {
    put('receipt.json', JSON.stringify({ input_reuse: { context: 'a'.repeat(64), prior } }));
    return fileProjection('one', ['live'], [join(root, 'output'), join(root, 'manifest')],
      { receiptPath, dependencies: [join(root, 'correction')] });
  };
  for (const file of ['correction', 'manifest', 'output']) put(file, file);
  gate().commit();
  prior.push(...JSON.parse(readFileSync(receiptPath)).input_proofs);
  assert.equal(gate().reused, true);
  put('correction', 'changed');
  assert.equal(gate().reused, false);
  put('correction', 'correction');
  put('manifest', 'stale');
  assert.equal(gate().reused, false);
});

test('each saved result explains reuse, changed input, local dependency, repaired output or processor', t => {
  const { root, put } = setup(t);
  const receiptPath = join(root, 'receipt');
  const unit = { taskId: 'catalog', sourceId: 'official' };
  let prior;
  function run(input, processor = 'v1') {
    put('receipt', JSON.stringify({ input_reuse: reusePlan(processor, prior)(unit) }));
    const result = fileProjection('page', [input], [join(root, 'output')],
      { receiptPath, dependencies: [join(root, 'scope')] });
    if (!result.reused) {
      put('output', 'accepted');
      result.commit();
    }
    const entry = recordedInputs(receiptPath);
    prior = { status: 'complete', results: [{ task_id: unit.taskId, source_results: [
      { source_id: unit.sourceId, status: 'accepted', ...entry },
    ] }] };
    assert.equal(entry.input_proofs.length, 1);
    assert.equal(entry.input_decisions.length, 1);
    assert.equal(entry.reused_inputs, Number(result.reused));
    assert.equal(entry.input_decisions[0].operation, 'page');
    assert.equal(JSON.stringify(entry).includes(input), false);
    return entry.input_decisions[0].reason;
  }
  put('scope', 'original');
  assert.equal(run('first response'), 'no_prior_proof');
  assert.equal(run('first response'), 'reused');
  put('scope', 'revised');
  assert.equal(run('first response'), 'dependency_changed');
  put('output', 'damaged');
  assert.equal(run('first response'), 'output_mismatch');
  assert.equal(run('second response'), 'input_changed');
  assert.equal(run('second response', 'v2'), 'processor_changed');
  assert.equal(run('second response', 'v2'), 'reused');
});

test('a preflight match counts only once and only if the same result survives verification', t => {
  const { root, put } = setup(t);
  const path = join(root, 'receipt');
  const context = 'a'.repeat(64);
  const start = prior => {
    put('receipt', JSON.stringify({ input_reuse: { context, prior } }));
    return inputLedger(path);
  };
  const old = () => ['accepted'];
  const first = start([]);
  for (const name of ['index', 'page', 'guard']) first.record(name, 'same', old);
  first.save();
  const next = start(recordedInputs(path).input_proofs);
  assert.ok(next.known('index', 'same', old));
  assert.ok(next.known('page', 'same', old));
  next.save();
  assert.deepEqual(recordedInputs(path), {});
  next.record('index', 'same', old);
  next.record('page', 'same', () => ['new']);
  next.record('guard', 'same', old);
  next.save();
  next.record('index', 'same', old);
  next.save();
  const entry = recordedInputs(path);
  assert.equal(entry.reused_inputs, 1);
  assert.equal(entry.input_decisions.length, 3);
  const reasons = Object.fromEntries(entry.input_decisions.map(row => [row.operation, row.reason]));
  assert.equal(reasons.index, 'preflight_reused');
  assert.equal(reasons.guard, 'verified_again');
  assert.notEqual(reasons.page, 'preflight_reused');
});

test('an unchanged page supplies its own labels while a changed child removes one link', t => {
  const { root, put, get } = setup(t);
  const project = { repo_name: 'p', disposition: 'candidate' };
  const url = 'https://pages.nist.gov/p/';
  const child = url + 'data/';
  let prior = [];
  const previous = new Map();
  const run = suffix => {
    put('receipt', JSON.stringify({ input_reuse: { context: 'b'.repeat(64), prior } }));
    const ledger = inputLedger(join(root, 'receipt'));
    const page = (finalUrl, depth, html) => pageExtraction(project, finalUrl, depth,
      { bytes: Buffer.from(html), finalUrl }, previous, ledger);
    const parent = page(url, 0, '<a href="data/">Data</a><a href="one.csv">First</a>');
    assert.deepEqual(parent.children, [child]);
    const pages = [parent, page(child, 1, `<a href="../one.csv">Same file</a>${suffix}`)];
    const { pageEvidence, assets } = collectStructuredAssets([{ project, pages }]);
    for (const row of pageEvidence) previous.set(`p|${row.depth}|${row.url}`, row);
    ledger.save();
    const receipt = JSON.parse(get('receipt'));
    prior = receipt.input_proofs;
    return { assets, hits: receipt.reused_inputs };
  };
  const extra = '<a href="two.csv">Second</a>';
  const original = run(extra);
  assert.equal(original.assets.length, 2);
  assert.deepEqual(run(extra), { ...original, hits: 2 });
  const changed = run('');
  assert.equal(changed.hits, 1);
  assert.deepEqual(changed.assets.map(row => row.labels), [['First', 'Same file']]);
});

test('a recheck leaves graph endpoints reusable while an eligibility or ownership change invalidates them', () => {
  const registry = { sources: [{ id: 'source-a', graph_eligible: true, publication_source_id: 'pub-a' }] };
  const original = registryIdentity(registry);
  registry.sources[0].last_checked_at = '2026-01-02';
  assert.equal(registryIdentity(registry), original);
  registry.sources[0].graph_eligible = false;
  assert.notEqual(registryIdentity(registry), original);
  registry.sources[0].graph_eligible = true;
  registry.sources[0].publication_source_id = 'pub-b';
  assert.notEqual(registryIdentity(registry), original);
});

test('registry membership is independent of file order without changing the order used by the reader', () => {
  const registry = {
    publications: [{ id: 'B' }, { id: 'A' }], artifacts: [{ id: 'D' }, { id: 'C' }],
    sources: [{ id: 'F' }, { id: 'E' }], catalog_source_bundles: [{ catalog_id: 'H' }, { catalog_id: 'G' }],
  };
  const copy = structuredClone(registry);
  const original = registryIdentity(registry);
  assert.deepEqual(registry, copy);
  for (const rows of Object.values(copy)) rows.reverse();
  assert.equal(registryIdentity(copy), original);
  copy.catalog_source_bundles[0].primary_artifact_ids = ['C'];
  assert.notEqual(registryIdentity(copy), original);
});

test('OLIR checks every child while unchanged inventory and detail JSON skip decoding', async t => {
  const { root, put, get } = setup(t);
  const url = 'https://www.infoblox.com/wp-content/uploads/Cybersecurity_Framework_v2_0_Concept_Crosswalk_SP800-81r3.xlsx';
  const original = readFileSync(new URL('./fixtures/olir/infoblox-csf-2026.xlsx', import.meta.url));
  const entry = { informativeReferenceFrameworkVersionId: 123, focusDocName: 'NIST Cybersecurity Framework',
    frameworkVersionIdentifier: 'scope-a', version: '2.0' };
  const catalog = JSON.stringify({ response: { searchResults: [entry] } });
  const detail = JSON.stringify({ response: [{ webSite: url }] });
  const parse = JSON.parse;
  let decoded = 0, details = 0, downloads = 0;
  t.mock.method(JSON, 'parse', (text, ...args) => {
    if (text === catalog || text === detail) decoded++;
    return parse(text, ...args);
  });
  let previous = [], proofs = [];
  async function run(bytes) {
    put('receipt', JSON.stringify({ input_reuse: { context: 'a'.repeat(64), prior: proofs } }));
    const ledger = inputLedger(join(root, 'receipt'));
    const [row] = await catalogEntries(new Response(catalog), previous, ledger);
    const result = await retrieveOlirEntry(row, { root, ledger, prior: previous[0],
      detailFetch: async () => { details++; return new Response(detail); },
      fetchImpl: async () => {
        downloads++;
        return new Response(bytes, { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
      },
    });
    assert.ok(result.mapping, result.unavailable_reason);
    if (result.document) {
      put(result.mapping.map_file, JSON.stringify(result.document));
      result.commit(result.mapping);
    }
    ledger.save();
    proofs = parse(get('receipt')).input_proofs;
    previous = [{ id: row.informativeReferenceFrameworkVersionId, focal_document: row.focusDocName,
      framework_version_identifier: row.frameworkVersionIdentifier, version: row.version,
      retrieval_attempts: result.attempts, artifact: result.mapping }];
    return Boolean(result.reused);
  }
  assert.equal(await run(original), false);
  assert.equal(decoded, 2);
  assert.equal(await run(original), true);
  // Add a valid ZIP comment without changing either parent or the worksheet.
  const changed = Buffer.concat([original, Buffer.from('revision')]);
  changed.writeUInt16LE(8, original.length - 2);
  assert.equal(await run(changed), false);
  assert.equal(await run(changed), true);
  assert.deepEqual({ decoded, details, downloads }, { decoded: 2, details: 4, downloads: 4 });
  previous[0].version = 'inconsistent local value';
  assert.equal(await run(changed), true);
  assert.equal(decoded, 3);
  assert.equal(previous[0].version, '2.0');
});

test('OLIR hashes linked pages and repository listings before decoding and still retrieves each workbook', async t => {
  const { root, put, get } = setup(t);
  const url = 'https://aamcyber.com/registered/';
  const page = '<a href="https://github.com/example/mapping/blob/main/OLIR.xlsx">Data</a>';
  const github = JSON.stringify({ type: 'file', name: 'OLIR.xlsx', path: 'OLIR.xlsx' });
  const workbook = readFileSync(new URL('./fixtures/olir/infoblox-csf-2026.xlsx', import.meta.url));
  const entry = { informativeReferenceFrameworkVersionId: 123, focusDocName: 'NIST Cybersecurity Framework',
    frameworkVersionIdentifier: 'submitted', version: '2.0' };
  const parse = JSON.parse;
  let prior, proofs = [], decodes = 0, downloads = 0;
  t.mock.method(JSON, 'parse', (value, ...args) => {
    if (value === github) decodes++;
    return parse(value, ...args);
  });
  async function run(html) {
    put('receipt', JSON.stringify({ input_reuse: { context: 'c'.repeat(64), prior: proofs } }));
    const ledger = inputLedger(join(root, 'receipt'));
    const result = await retrieveOlirEntry(entry, { root, ledger, prior,
      retrieveDetail: async () => ({ status: 200, submission_url: url }),
      fetchImpl: async target => {
        if (target === url) return new Response(html, { headers: { 'content-type': 'text/html' } });
        if (target.startsWith('https://api.github.com/')) return new Response(github);
        assert.equal(target, 'https://raw.githubusercontent.com/example/mapping/main/OLIR.xlsx');
        downloads++;
        return new Response(workbook);
      },
    });
    assert.ok(result.mapping, result.unavailable_reason);
    if (result.document) {
      put(result.mapping.map_file, JSON.stringify(result.document));
      result.commit(result.mapping);
    }
    ledger.save();
    const receipt = parse(get('receipt'));
    proofs = receipt.input_proofs;
    prior = { artifact: result.mapping, ingested: true, retrieval_attempts: result.attempts };
    return receipt.reused_inputs;
  }
  assert.equal(await run(page), 0);
  assert.equal(await run(page), 3);
  // Same byte count, different parent. The child attribution stays intact.
  const changed = page.replace('Data', 'File');
  assert.equal(await run(changed), 2);
  assert.equal(await run(changed), 3);
  prior.retrieval_attempts.find(row => row.kind === 'GitHub Contents API').resolved_urls = ['https://example.org/incorrect.xlsx'];
  assert.equal(await run(changed), 2);
  assert.deepEqual({ decodes, downloads }, { decodes: 2, downloads: 5 });
});

test('OLIR can reuse discovery after an unavailable child but must request the child again to recover', async t => {
  const { root, put, get } = setup(t);
  const url = 'https://aamcyber.com/registered/';
  const html = '<a href="https://aamcyber.com/registered/OLIR.xlsx">Download</a>';
  const bytes = readFileSync(new URL('./fixtures/olir/infoblox-csf-2026.xlsx', import.meta.url));
  const entry = { informativeReferenceFrameworkVersionId: 123, focusDocName: 'NIST Cybersecurity Framework',
    frameworkVersionIdentifier: 'submitted', version: '2.0' };
  let prior, proofs = [], attempts = 0;
  async function run(available) {
    put('receipt', JSON.stringify({ input_reuse: { context: '7'.repeat(64), prior: proofs } }));
    const ledger = inputLedger(join(root, 'receipt'));
    const result = await retrieveOlirEntry(entry, { root, ledger, prior,
      retrieveDetail: async () => ({ status: 200, submission_url: url }),
      fetchImpl: async target => {
        if (target === url) return new Response(html, { headers: { 'content-type': 'text/html' } });
        assert.equal(target, url + 'OLIR.xlsx');
        attempts++;
        return available ? new Response(bytes) : new Response('', { status: 404 });
      },
    });
    ledger.save();
    const receipt = JSON.parse(get('receipt'));
    proofs = receipt.input_proofs;
    prior = { ingested: false, retrieval_attempts: result.attempts };
    return [receipt.reused_inputs, Boolean(result.mapping), attempts];
  }
  assert.deepEqual(await run(false), [0, false, 1]);
  assert.deepEqual(await run(false), [1, false, 2]);
  assert.deepEqual(await run(true), [1, true, 3]);
});

test('OLIR reuses a verified workbook and invalidates it for changed scope or a damaged map', async t => {
  const { root, put, get } = setup(t);
  const bytes = readFileSync(new URL('./fixtures/olir/infoblox-csf-2026.xlsx', import.meta.url));
  const url = 'https://www.infoblox.com/wp-content/uploads/Cybersecurity_Framework_v2_0_Concept_Crosswalk_SP800-81r3.xlsx';
  const entry = { informativeReferenceFrameworkVersionId: 123, focusDocName: 'NIST Cybersecurity Framework',
    frameworkVersionIdentifier: 'scope-a', version: '2.0' };
  let prior;
  let proofs = [];
  const run = async () => {
    put('receipt', JSON.stringify({ input_reuse: { context: 'b'.repeat(64), prior: proofs } }));
    const ledger = inputLedger(join(root, 'receipt'));
    const result = await retrieveOlirEntry(entry, { root, ledger, prior,
      retrieveDetail: async () => ({ status: 200, submission_url: url }),
      fetchImpl: async () => new Response(bytes, { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } }),
    });
    assert.ok(result.mapping, result.unavailable_reason);
    if (result.document) {
      put(result.mapping.map_file, JSON.stringify(result.document));
      result.commit(result.mapping);
    }
    ledger.save();
    proofs = JSON.parse(get('receipt')).input_proofs;
    prior = { artifact: result.mapping };
    return Boolean(result.reused);
  };
  assert.equal(await run(), false);
  assert.equal(await run(), true);
  entry.frameworkVersionIdentifier = 'scope-b';
  assert.equal(await run(), false);
  put(prior.artifact.map_file, 'bad copy');
  assert.equal(await run(), false);
  assert.equal(await run(), true);
});

test('local output reuse is separate from publisher freshness and invalidates on changed inputs', async t => {
  const { root, put, get } = setup(t);
  put('local.json', 'edition A');
  let prior;
  let builds = 0;
  const run = async () => {
    const result = await runRefreshPipeline({ ...gates, root, tasks: [task('extract-dod-zero-trust', false)],
      reuse: reusePlan('processor', prior), describeProjection: localProjectionForTask,
      executor: unit => {
        if (!unit.checkReceiptPath) return;
        const projection = fileProjection('catalog', [], [join(root, 'data/dod-zt.json')],
          { receiptPath: join(root, unit.checkReceiptPath), dependencies: [join(root, 'local.json')] });
        if (projection.reused) return;
        builds++;
        put('data/dod-zt.json', get('local.json'));
        projection.commit();
      },
    });
    assert.deepEqual(result.sourceResults, []);
    prior = JSON.parse(get('data/ingestion-pipeline-manifest.json'));
    assert.equal(prior.results[0].source_results, undefined);
    return prior.results[0].projection.reused_inputs;
  };
  assert.equal(await run(), 0);
  assert.equal(await run(), 1);
  assert.equal(builds, 1);
  put('local.json', 'edition B');
  assert.equal(await run(), 0);
  assert.equal(get('data/dod-zt.json'), 'edition B');
});

test('unchanged discovery bypasses local classification and a modified projection is repaired', async t => {
  const { root, put, get } = setup(t);
  const source = 'data/nist-structured-asset-discovery.json';
  const result = 'data/nist-structured-asset-triage.json';
  const tasks = [task('triage-nist-structured-assets', false)];
  let prior;
  let parses = 0;
  const run = async () => {
    await runRefreshPipeline({ ...gates, root, tasks, reuse: reusePlan('classifier', prior),
      executor: () => { parses++; put(result, get(source).toUpperCase()); },
    });
    prior = JSON.parse(get('data/ingestion-pipeline-manifest.json'));
    return get(result);
  };
  put(source, 'index A');
  assert.equal(await run(), 'INDEX A');
  assert.equal(await run(), 'INDEX A');
  assert.equal(parses, 1);
  put(source, 'index B');
  assert.equal(await run(), 'INDEX B');
  put(result, 'damaged');
  assert.equal(await run(), 'INDEX B');
  assert.equal(parses, 3);
});

import { readNativeInventory } from '../scripts/build-catalog-source-inventory.mjs';
import { buildFedramp2026FromBytes, fedrampRecordPartition } from '../scripts/build-fedramp-2026-catalog.mjs';
import { runSourceTransaction } from '../scripts/lib/source-transaction.mjs';
import { assertCuratedCatalogSemantics, semanticContentSha } from '../scripts/lib/publisher-inventory.mjs';
import { buildCuiPolicyCatalog } from '../tools/importers/framework-adapters.mjs';
import { hydrateArtifacts, hydrationResolutions } from '../scripts/hydrate-artifacts.mjs';
import { validateSourceRegistry } from '../tools/validators/source-registry.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import test from 'node:test';
import { CATALOG_REFRESH_PROFILES, catalogPath } from '../scripts/lib/catalog-refresh-profiles.mjs';
import { reusePlan, recordedInputs } from '../scripts/lib/accepted-inputs.mjs';
import { resetSourceCheckReceipt } from '../scripts/lib/source-check-receipts.mjs';
import { observeCatalog } from '../scripts/lib/source-baseline.mjs';
import { assertRegistryTrustUnchanged, createCandidateGate, pruneHistoricalQuarantines } from '../scripts/lib/refresh-candidate-gate.mjs';
import { agingHoldWarnings } from '../scripts/lib/refresh-report.mjs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

test('fresh refresh startup and native admission import no generated artifact', (t) => {
  mkdirSync('.local', { recursive: true });
  const root = mkdtempSync(resolve('.local', 'cold-refresh-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const loader = join(root, 'no-generated.mjs');
  writeFileSync(loader, `export async function resolve(specifier, context, next) {
    const result = await next(specifier, context);
    if (result.url.includes('/data/generated/')) throw new Error('Generated artifact unavailable in fresh checkout');
    return result;
  }`);
  const preload = join(root, 'offline.mjs');
  writeFileSync(preload, `import { register } from 'node:module';
    register(${JSON.stringify(pathToFileURL(loader).href)}, import.meta.url);
    globalThis.fetch = () => { throw new Error('Cold startup must be offline'); };`);
  const code = `
    import assert from 'node:assert/strict';
    const refresh = await import(${JSON.stringify(pathToFileURL(resolve('scripts/refresh-data.mjs')).href)});
    const gate = await import(${JSON.stringify(pathToFileURL(resolve('scripts/lib/refresh-candidate-gate.mjs')).href)});
    const projection = await import(${JSON.stringify(pathToFileURL(resolve('scripts/build-framework-data.mjs')).href)});
    assert.equal(typeof refresh.runRefreshPipeline, 'function');
    assert.equal(typeof gate.createCandidateGate, 'function');
    assert.equal(typeof projection.buildNodes, 'function');
    assert.equal(typeof projection.validateRecordPresentation, 'function');
    console.log('Fresh source transaction and native validation ready');`;
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, '--input-type=module', '--eval', code], {
    encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Fresh source transaction and native validation ready/);
});

// Count-policy fixtures isolate native record semantics; real source cases below use the default validator.
function fixture(t) {
  mkdirSync('.local', { recursive: true });
  const root = mkdtempSync(resolve('.local', 'candidate-gate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'data'));
  const bytes = Buffer.from(JSON.stringify({ records: [{ id: 'A' }, { id: 'B' }] }));
  const observation = observeCatalog(bytes);
  const baseline = { schema_version: '1.0', seed_commit: 'a'.repeat(40), catalogs: {} };
  const policy = { schema_version: '1.0', description: 'Synthetic policy fixture', catalogs: {} };
  for (const id of Object.keys(CATALOG_REFRESH_PROFILES)) {
    writeFileSync(join(root, catalogPath(id)), bytes);
    baseline.catalogs[id] = { anchor: observation, accepted: observation, accepted_at: '2026-09-09', history: [] };
    policy.catalogs[id] = { absolute_floor: 1, max_delta_pct: 50, max_anchor_delta_pct: 50, require_independent_inventory: false };
  }
  const committed = new Map([
    ['data/source-baselines.json', Buffer.from(JSON.stringify(baseline))],
    ['data/source-refresh-policy.json', Buffer.from(JSON.stringify(policy))],
    ['data/source-registry.json', Buffer.from('{}')],
  ]);
  for (const [path, value] of committed) writeFileSync(join(root, path), value);
  return { root, committed, gate: createCandidateGate(root, {
    readCommitted: (path) => committed.get(path), readNativeInventory: () => null, validateRecords: () => {},
  }) };
}

test('candidate uses committed baseline even if its working baseline is overwritten', (t) => {
  const { root, gate } = fixture(t);
  writeFileSync(join(root, 'data/source-baselines.json'), '{}');
  assert.throws(() => gate.validateCandidate({ paths: ['data/ccis.json'] }), /mutated/);
});

test('quiet catalog checks keep the reviewed baseline and log without bypassing final validation', t => {
  const { root, gate, committed } = fixture(t);
  const file = 'data/ccis.json';
  const before = readFileSync(join(root, file));
  committed.set(file, before);
  writeFileSync(join(root, file), JSON.stringify({ ...JSON.parse(before), retrieved_at: '2026-12-30T00:00:00Z' }));
  const changed = new Set([file]);
  const results = [{ paths: [file], status: 'accepted' }];
  gate.validateCandidate(results[0]);
  gate.recordResult(results[0]);
  assert.equal(gate.hasPendingAcceptance(results, changed), false);
  assert.deepEqual(gate.finalize(results, changed), JSON.parse(committed.get('data/source-baselines.json')));
  assert.deepEqual(readFileSync(join(root, 'data/source-baselines.json')), committed.get('data/source-baselines.json'));
  assert.throws(() => readFileSync(join(root, 'data/source-change-log.json')), { code: 'ENOENT' });
  writeFileSync(join(root, file), '{"records":[{"id":"A","text":"material"},{"id":"B"}]}');
  assert.throws(() => gate.finalize(results, changed), /after the quiet decision/);
  writeFileSync(join(root, file), '{"records":[]}');
  assert.throws(() => gate.finalize(results, changed), /malformed_or_empty/);
});

test('zero candidate rejected before acceptance, unchanged sources retain dates', (t) => {
  const { root, gate, committed } = fixture(t);
  const path = join(root, 'data/ccis.json');
  const previous = readFileSync(path);
  writeFileSync(path, '{"records":[]}');
  assert.throws(() => gate.validateCandidate({ paths: ['data/ccis.json'] }), /malformed_or_empty/);
  writeFileSync(path, previous);
  assert.deepEqual(gate.finalize([]), JSON.parse(committed.get('data/source-baselines.json')));
});

test('quarantined output cannot advance after another writer changes it', (t) => {
  const { root, gate } = fixture(t);
  writeFileSync(join(root, 'data/ccis.json'), '{"records":[{"id":"A"}]}');
  assert.throws(() => gate.finalize([{ status: 'quarantined', paths: ['data/ccis.json'] }]), /after rollback/);
});

test('trust-field deletion and newly admitted sources are rejected', () => {
  const previous = { sources: [{ id: 'X', mandate_basis: ['authority'], metadata: { identity_kind: 'normative' } }] };
  assert.throws(() => assertRegistryTrustUnchanged(previous, { sources: [{ id: 'X' }] }), /protected/);
  assert.throws(() => assertRegistryTrustUnchanged(previous, { sources: [...previous.sources, { id: 'Y' }] }), /identities/);
  assert.doesNotThrow(() => assertRegistryTrustUnchanged(previous, structuredClone(previous)));
});

test('unproven reviewed count changes and native count mismatches quarantine before generation', (t) => {
  const { root, gate, committed } = fixture(t);
  writeFileSync(join(root, 'data/cui-policy.json'), '{"records":[{"id":"A"}]}');
  assert.throws(() => gate.validateCandidate({ paths: ['data/cui-policy.json'] }), /requires publisher completeness/);
  const nativeGate = createCandidateGate(root, {
    readCommitted: (path) => committed.get(path),
    readNativeInventory: () => ({ expected_count: 3, excluded_count: 0 }),
  });
  assert.throws(() => nativeGate.validateCandidate({ paths: ['data/ccis.json'] }), /native source inventory/);
});

test('unchanged admitted catalog bytes bypass decoding until evidence or identity resolution changes', t => {
  const { root, committed } = fixture(t);
  const unit = { sourceId: 'sample', taskId: 'ingest', paths: ['data/cui-policy.json'], checkReceiptPath: 'receipt.json' };
  const companion = join(root, 'data/nara-cui-registry-manifest.json');
  const writeEvidence = ids => writeFileSync(companion, JSON.stringify({ publisher_inventory: { record_count: ids.length, record_ids: ids } }));
  writeEvidence(['A', 'B']);
  let validations = 0;
  const gate = createCandidateGate(root, {
    readCommitted: path => committed.get(path), validateRecords: () => { validations++; },
  });
  let prior;
  const run = () => {
    resetSourceCheckReceipt(root, unit, reusePlan('rules', prior)(unit));
    gate.validateCandidate(unit);
    const recorded = recordedInputs(join(root, unit.checkReceiptPath));
    prior = { status: 'complete', results: [{ task_id: unit.taskId, source_results: [
      { source_id: unit.sourceId, status: 'accepted', ...recorded },
    ] }] };
    return recorded.reused_inputs;
  };
  assert.equal(run(), 0);
  assert.equal(run(), 1);
  assert.equal(validations, 1);
  writeEvidence(['B', 'A']);
  assert.equal(run(), 0);
  writeFileSync(join(root, 'data/source-registry.json'), JSON.stringify({ catalog_source_bundles: [{ catalog_id: 'cui-policy', primary_artifact_ids: ['alternate'] }] }));
  assert.equal(run(), 0);
  assert.equal(validations, 3);
  writeEvidence(['A', 'C']);
  assert.throws(run, /identities differ/);
  writeEvidence(['A', 'B']);
  writeFileSync(join(root, 'data/cui-policy.json'), JSON.stringify({ records: [{ id: 'B' }, { id: 'C' }] }));
  assert.throws(run, /identities differ/, 'equal counts do not admit the wrong identities');
});

test('verified native growth can advance a baseline outside the prior count band', t => {
  const { root, committed } = fixture(t);
  const path = 'data/cui-policy.json';
  const record_ids = ['A', 'B', 'C', 'D'];
  committed.set(path, readFileSync(join(root, path)));
  const gate = createCandidateGate(root, {
    readCommitted: file => committed.get(file), validateRecords: () => {},
  });
  writeFileSync(join(root, path), JSON.stringify({ records: record_ids.map(id => ({ id })) }));
  writeFileSync(join(root, 'data/nara-cui-registry-manifest.json'), JSON.stringify({ publisher_inventory: { record_count: record_ids.length, record_ids } }));
  gate.validateCandidate({ paths: [path] });
  assert.equal(gate.finalize([]).catalogs['cui-policy'].accepted.record_count, record_ids.length);
});

test('a later failed writer does not erase earlier accepted shared-file progress', (t) => {
  const { root, gate } = fixture(t);
  writeFileSync(join(root, 'data/ccis.json'), '{"records":[{"id":"A"}]}');
  const accepted = { sourceId: 'first', taskId: 'first', status: 'accepted', paths: ['data/ccis.json'] };
  gate.validateCandidate(accepted);
  gate.recordResult(accepted);
  const failed = { sourceId: 'second', taskId: 'second', status: 'quarantined', error: 'Synthetic failure', paths: ['data/ccis.json'] };
  gate.recordResult(failed);
  assert.equal(gate.finalize([accepted, failed]).catalogs['disa-cci'].accepted.record_count, 1);
  assert.equal(gate.verifyPublished(), true);
});

test('retired historical artifacts with publisher retirement are pruned from quarantine while active holds stay', (t) => {
  const registry = {
    artifacts: [
      { id: 'artifact-ai-mil-responsible-ai', lifecycle_status: 'historical', metadata: { publisher_retirement: { observed_at: '2026-11-18' } } },
      { id: 'artifact-fedramp-2026-rules', lifecycle_status: 'active', metadata: {} },
    ],
    quarantine: [
      { id: 'artifact-ai-mil-responsible-ai', refresh_source_id: 'artifact-ai-mil-responsible-ai', disposition: 'retained_last_good' },
      { id: 'artifact-fedramp-2026-rules', refresh_source_id: 'fetch-fedramp-rules', disposition: 'retained_last_good' },
    ],
  };
  const { pruned, remaining } = pruneHistoricalQuarantines(registry, [{ sourceId: 'fetch-fedramp-rules', status: 'quarantined' }]);
  assert.deepEqual(pruned.map((entry) => entry.id), ['artifact-ai-mil-responsible-ai']);
  assert.deepEqual(remaining.map((entry) => entry.id), ['artifact-fedramp-2026-rules']);

  const { root, committed } = fixture(t);
  committed.set('data/source-registry.json', Buffer.from(JSON.stringify(registry)));
  writeFileSync(join(root, 'data/source-registry.json'), JSON.stringify(registry));
  const gate = createCandidateGate(root, { readCommitted: (path) => committed.get(path), readNativeInventory: () => null, validateRecords: () => {} });
  gate.finalize([{ sourceId: 'fetch-fedramp-rules', status: 'quarantined', paths: ['data/fedramp-2026-rules.json'] }]);
  const saved = JSON.parse(readFileSync(join(root, 'data/source-registry.json'), 'utf8'));
  assert.deepEqual(saved.quarantine.map((entry) => entry.id), ['artifact-fedramp-2026-rules']);
});

test('agingHoldWarnings flags missing or aging auto_synced checks and long-retained OLIR holds', () => {
  const warnings = agingHoldWarnings({
    now: new Date('2026-12-21T00:00:00Z'),
    warnAfterDays: 30,
    registry: {
      freshness: {
        stale_after_days: 45,
        sources: [
          { source_id: 'fresh-source', sync_model: 'auto_synced', last_checked: '2026-12-19', last_imported: '2026-12-19' },
          { source_id: 'unchecked-source', sync_model: 'auto_synced', last_checked: null, last_imported: '2026-12-06' },
          { source_id: 'aging-source', sync_model: 'auto_synced', last_checked: '2026-11-10', last_imported: '2026-11-10' },
          { source_id: 'curated-source', sync_model: 'curated', last_checked: null, last_imported: null },
        ],
      },
    },
    olirManifest: {
      processed_items: [
        { id: 194, refresh_status: 'retained_last_good', retention: { cause: 'publisher_unavailable', first_retained_at: '2026-09-21T15:12:54.460Z' } },
        { id: 222, refresh_status: 'retained_last_good', retention: { cause: 'publisher_unavailable', first_retained_at: '2026-12-01T00:00:00.000Z' } },
      ],
    },
  });
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /unchecked-source/);
  assert.match(warnings[1], /aging-source.*41 days/);
  assert.match(warnings[2], /OLIR submission 194.*90 days/);
});


test('reviewed 53A identity hydrates through closed candidate validation and finalization without source freshness', async (t) => {
    const { root, committed } = fixture(t);
    const seeded = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
    const id = 'artifact-nist-800-53a-procedure-pdf';
    const artifact = seeded.artifacts.find(row => row.id === id);
    assert.ok(artifact);
    assert.equal(artifact.source_role, 'reconciliation');
    assert.equal(artifact.record_count, 0);
    const bytes = Buffer.from(JSON.stringify(seeded));
    committed.set('data/source-registry.json', bytes);
    writeFileSync(join(root, 'data/source-registry.json'), bytes);
    const gate = createCandidateGate(root, { readCommitted: path => committed.get(path), readNativeInventory: () => null, validateRecords: () => {} });
    const resolution = hydrationResolutions().find(row => row.id === id);
    // Synthetic responses exercise the existing gate; the canonical seed keeps its real captured-byte evidence.
    const pdf = Buffer.from('%PDF-1.7 synthetic procedure-publication test bytes');
    const page = Buffer.from('<meta name="citation_technical_report_number" content="NIST Special Publication (SP) 800-53A Rev. 5"><a href="https://doi.org/10.6028/NIST.SP.800-53Ar5">Publication</a>');
    await hydrateArtifacts({ root, only: id, resolutions: [resolution], fetchImpl: async (url) => ({ status: 200, buf: url === resolution.url ? pdf : page }) });
    const candidate = JSON.parse(readFileSync(join(root, 'data/source-registry.json'), 'utf8'));
    assert.deepEqual(validateSourceRegistry(candidate), []);
    assert.deepEqual(candidate.publications, seeded.publications);
    assert.deepEqual(candidate.freshness, seeded.freshness);
    const unit = { sourceId: id, status: 'accepted', paths: ['data/source-registry.json', 'data/artifact-hydration-manifest.json'] };
    assert.doesNotThrow(() => gate.validateCandidate(unit));
    const unreviewed = structuredClone(candidate);
    unreviewed.artifacts.push({ ...unreviewed.artifacts.find(row => row.id === id), id: 'unreviewed-artifact' });
    writeFileSync(join(root, 'data/source-registry.json'), JSON.stringify(unreviewed));
    assert.throws(() => gate.validateCandidate(unit), /changed admitted artifacts identities/);
    assert.throws(() => gate.finalize([unit]), /changed admitted artifacts identities/);
    writeFileSync(join(root, 'data/source-registry.json'), JSON.stringify(candidate));
    assert.doesNotThrow(() => gate.finalize([unit]));
    assert.doesNotThrow(() => gate.verifyPublished());
});


test('real source transactions retain damaged same-count meaning, preserve a healthy source and accept a corrected retry', async (t) => {
  await exerciseFedrampRecovery(t, readFileSync('data/fedramp-2026-rules.json'), readFileSync('data/fedramp-2026-catalog.json'));
});

test('class and text damage still reach raw-source validation when the reader retains historical routes', async (t) => {
  const bytes = readFileSync('tests/fixtures/fedramp/cr26-v33.json');
  const { current } = JSON.parse(readFileSync('data/curated/fedramp-transition-mappings.json')).historical_rules;
  const document = buildFedramp2026FromBytes(bytes, {
    publisher_inventory: { source_sha256: current.sha256, source_byte_length: current.byte_length },
  });
  assert.ok(fedrampRecordPartition(document).historical.length > 0);
  await exerciseFedrampRecovery(t, bytes, Buffer.from(JSON.stringify(document)));
});

async function exerciseFedrampRecovery(t, raw, catalog) {
  const { root, committed } = fixture(t);
  const registryBytes = readFileSync('data/source-registry.json');
  committed.set('data/source-registry.json', registryBytes);
  writeFileSync(join(root, 'data/source-registry.json'), registryBytes);
  const baseline = JSON.parse(committed.get('data/source-baselines.json'));
  const sourcePaths = ['data/requirements-800-171.json', 'data/fedramp-2026-catalog.json'];
  for (const [index, path] of sourcePaths.entries()) {
    const bytes = index === 0 ? readFileSync(path) : catalog, id = index === 0 ? 'nist-800-171' : 'fedramp-2026';
    committed.set(path, bytes); writeFileSync(join(root, path), bytes);
    const observed = observeCatalog(bytes);
    baseline.catalogs[id] = { anchor: observed, accepted: observed, accepted_at: '2026-09-09', history: [] };
  }
  writeFileSync(join(root, 'data/fedramp-2026-rules.json'), raw);
  committed.set('data/source-baselines.json', Buffer.from(JSON.stringify(baseline)));
  writeFileSync(join(root, 'data/source-baselines.json'), committed.get('data/source-baselines.json'));
  const gate = createCandidateGate(root, { readCommitted: path => committed.get(path), readNativeInventory: () => null, commitTimestamp: () => '2026-09-09T00:00:00Z' });
  const transact = async (sourceId, path, value) => {
    const unit = { sourceId, taskId: sourceId, paths: [path] };
    const result = await runSourceTransaction({ root, sourceId, paths: unit.paths,
      operation: () => writeFileSync(join(root, path), value), validate: () => gate.validateCandidate(unit) });
    const reported = { ...unit, ...result }; gate.recordResult(reported); return reported;
  };
  const healthy = await transact('fetch-nist-800-171-rev3', sourcePaths[0], committed.get(sourcePaths[0]));
  assert.equal(healthy.status, 'accepted');
  const accepted = committed.get(sourcePaths[1]);
  const broken = JSON.parse(accepted);
  const varied = fedrampRecordPartition(broken).current.find(record => record.metadata?.fedramp_scope?.classes?.b);
  assert.ok(varied);
  varied.metadata.fedramp_scope.classes.b.force = 'NOT-A-PUBLISHER-FORCE';
  // Even a recomputed output checksum cannot substitute for raw publisher meaning.
  broken.publisher_inventory.semantic_content_sha256 = semanticContentSha(fedrampRecordPartition(broken).current);
  const failed = await transact('fetch-fedramp-rules', sourcePaths[1], JSON.stringify(broken));
  assert.equal(failed.status, 'quarantined');
  assert.match(failed.error, /Lost publisher class field|Unproven publisher scope|Lost inherited publisher/);
  assert.deepEqual(readFileSync(join(root, sourcePaths[1])), accepted);
  assert.deepEqual(readFileSync(join(root, sourcePaths[0])), committed.get(sourcePaths[0]));
  assert.ok(JSON.parse(readFileSync(join(root, 'data/source-registry.json'))).quarantine.some(row => row.refresh_source_id === 'fetch-fedramp-rules'));
  const invented = JSON.parse(accepted);
  const rule = fedrampRecordPartition(invented).current.find(record => record.type === 'rule');
  assert.ok(rule);
  rule.description += ' Not in the publisher statement.';
  invented.publisher_inventory.semantic_content_sha256 = semanticContentSha(fedrampRecordPartition(invented).current);
  const incorrectText = await transact('fetch-fedramp-rules', sourcePaths[1], JSON.stringify(invented));
  assert.equal(incorrectText.status, 'quarantined');
  assert.ok(incorrectText.error.includes(`Changed FedRAMP publisher text: ${rule.id}`), incorrectText.error);
  assert.deepEqual(readFileSync(join(root, sourcePaths[1])), accepted);
  assert.deepEqual(readFileSync(join(root, sourcePaths[0])), committed.get(sourcePaths[0]));

  const recovered = await transact('fetch-fedramp-rules', sourcePaths[1], accepted);
  assert.equal(recovered.status, 'accepted');
  assert.ok(!JSON.parse(readFileSync(join(root, 'data/source-registry.json'))).quarantine.some(row => row.refresh_source_id === 'fetch-fedramp-rules'));
  gate.finalize([healthy, recovered]);
  assert.equal(gate.verifyPublished(), true);
  assert.equal(JSON.parse(readFileSync(join(root, 'data/source-baselines.json'))).catalogs['fedramp-2026'].accepted_at, '2026-09-09');
}

function realGovernedCatalogFixture(t) {
  const { root, committed } = fixture(t);
  const evidence = {
    'cmmc-2': 'data/curated/cmmc-selected-requirements.json',
    'cisa-cpg': 'data/curated/cisa-cpg-goals.json',
    'fips-200': 'data/curated/fips-200-requirements.json',
    'fips-199': 'data/curated/fips-199-impact.json',
    'dod-rai': 'data/curated/dod-rai-guidance.json',
    'fedramp-rev5': 'data/curated/fedramp-legacy-tailoring.json',
    'nist-800-37': 'data/curated/rmf-tasks.json',
    'dod-zt': 'data/curated/dod-zt/activities.json',
    'cui-policy': 'data/nara-cui-registry-manifest.json',
  };
  const baseline = JSON.parse(committed.get('data/source-baselines.json'));
  const copy = path => {
    const bytes = readFileSync(path);
    mkdirSync(resolve(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), bytes);
    committed.set(path, bytes);
    return bytes;
  };
  copy('data/source-registry.json');
  for (const [id, evidencePath] of Object.entries(evidence)) {
    const observed = observeCatalog(copy(catalogPath(id)));
    baseline.catalogs[id] = { anchor: observed, accepted: observed, accepted_at: '2026-09-09', history: [] };
    copy(evidencePath);
  }
  committed.set('data/source-baselines.json', Buffer.from(JSON.stringify(baseline)));
  writeFileSync(join(root, 'data/source-baselines.json'), committed.get('data/source-baselines.json'));
  const native = new Map();
  const gate = createCandidateGate(root, { readCommitted: path => committed.get(path),
    readNativeInventory: (_root, id) => {
      if (!native.has(id)) native.set(id, readNativeInventory(process.cwd(), id));
      return native.get(id);
    }, commitTimestamp: () => '2026-09-09T00:00:00Z' });
  const transact = async (id, bytes) => {
    const path = catalogPath(id), sourceId = `fetch-framework-catalogs:${id}`;
    const unit = { sourceId, taskId: 'fetch-framework-catalogs', paths: [path] };
    const result = await runSourceTransaction({ root, sourceId, paths: unit.paths,
      operation: () => writeFileSync(join(root, path), bytes), validate: () => gate.validateCandidate(unit) });
    const reported = { ...unit, ...result };
    gate.recordResult(reported);
    return reported;
  };
  return { root, committed, gate, transact, ids: Object.keys(evidence) };
}

test('all nine governed publication inputs pass the real native transaction including four historical baselines', async t => {
  const { gate, transact, committed, ids } = realGovernedCatalogFixture(t);
  const results = [];
  for (const id of ids) {
    const result = await transact(id, committed.get(catalogPath(id)));
    assert.equal(result.status, 'accepted', `${id}: ${result.error}`);
    results.push(result);
  }
  gate.finalize(results);
  assert.equal(gate.verifyPublished(), true);
});

test('same-count publication damage keeps the last good version until a clean retry', async t => {
  const { root, transact, committed } = realGovernedCatalogFixture(t);
  const cases = [
    ['fedramp-rev5', document => { document.records[0].metadata.controls[0] = 'NOT-A-PUBLISHER-CONTROL'; }, /Changed legacy FedRAMP membership/],
    ['cmmc-2', document => { document.records.find(record => record.id === 'AC.L3-3.1.2e').metadata.program_level = 'LEVEL-1'; }, /Incorrect CMMC requirement level/],
    ['cmmc-2', document => { document.records.find(record => record.id === 'LEVEL-2').metadata.requires_800_171_rev = 'rev3'; }, /Incorrect CMMC LEVEL-2 dependency/],
    ['cmmc-2', document => { document.records.find(record => record.id === 'LEVEL-3').metadata.requires_800_171_rev = 'rev3'; }, /Incorrect CMMC LEVEL-3 dependency/],
    ['cmmc-2', document => { document.records.find(r => r.id === 'LEVEL-1').metadata.requires_800_171_rev = 'rev2'; }, /Incorrect CMMC LEVEL-1 dependency/],
    ['cmmc-2', document => { document.records.find(r => r.id === 'LEVEL-2').metadata.dependencies[0] = 'NIST SP 800-171 Rev. 3'; }, /Incorrect CMMC LEVEL-2 dependency/],
    ['cmmc-2', document => {
      const row = document.records.find(r => r.id === 'AC.L3-3.1.3e');
      row.metadata.publisher_context = row.metadata.publisher_context.replace('February 2021', 'February 2022');
    }, /CMMC publisher context/],
    ['cmmc-2', document => {
      document.records.find(r => r.id === 'FAR-52.204-21-b-1-i').source.locator = 'FAR 52.204-21(b)(1)(v)';
    }, /CMMC citation/],
    ['cui-policy', document => {
      const [first, second] = document.records.filter(r => r.type === 'cui-category');
      first.source.locator = second.source.locator;
    }, /NARA citation/],
    ['nist-800-37', document => { document.records.find(record => record.id === 'A-2').metadata.rmf_step_id = 'RMF-PREPARE'; }, /Incorrect RMF task parent/],
  ];
  for (const [id, mutate, expected] of cases) {
    const path = catalogPath(id), accepted = committed.get(path), damaged = JSON.parse(accepted);
    mutate(damaged);
    const held = await transact(id, JSON.stringify(damaged));
    assert.equal(held.status, 'quarantined');
    assert.match(held.error, expected);
    assert.deepEqual(readFileSync(join(root, path)), accepted);
    assert.equal((await transact(id, accepted)).status, 'accepted');
  }
});

test('a NARA marking-only fallback keeps the verified identity and both limits on its evidence', t => {
  const { root } = fixture(t);
  const path = join(root, 'markings.json');
  const entry = {
    status: 'OK', slug: 'privileged-safety-info', title: 'Privileged Safety Information',
    designation: 'CUI-BASIC', grouping: 'Defense', category_marking: 'PSI', banner_marking: 'CUI',
    detail_url: 'https://www.archives.gov/cui/registry/marking-list', authorities: [],
    detail_status: 'UNKNOWN', detail_unavailable_reason: 'Category unavailable (404)',
    identity_evidence: 'Only the official marking table identified this category.',
  };
  const manifest = { results: [entry] };
  writeFileSync(path, JSON.stringify(manifest));
  const { records } = buildCuiPolicyCatalog('2026-12-28', path);
  const verify = rows => assertCuratedCatalogSemantics('cui-policy', rows, manifest);
  verify(records);
  const row = records.find(r => r.type === 'cui-category');
  const warnings = row.metadata.source_warnings;
  for (const changed of [undefined, warnings.slice(0, 1), ['No restriction', warnings[1]]]) {
    row.metadata.source_warnings = changed;
    assert.throws(() => verify(records), /NARA source warnings/);
  }
  row.metadata.source_warnings = warnings;
  verify(records);
});

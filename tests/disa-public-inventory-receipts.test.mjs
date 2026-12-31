import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { DISA_PUBLIC_INVENTORY_URL, DISA_PUBLIC_REQUEST_FINGERPRINT,
  disaCanonicalHash, disaEvidenceHash, parseDisaPublicInventory, reconcileDisaPublicInventory } from '../scripts/lib/disa-public-inventory.mjs';
import { DISA_EVIDENCE_DIRECTORY, DISA_ACCEPTED_OUTPUT_PATHS,
  hashDisaFile, verifyRetainedDisaFile, hasDisaNativeAcceptance, validateDisaAcceptanceEvidence } from '../scripts/lib/disa-source-acceptance.mjs';
import { recordDisaInventoryReceipt, recordDisaNativeAcceptance, collectSourceChecks } from '../scripts/lib/source-check-receipts.mjs';
import { requireDisaHydrationAcceptance, hydrateArtifacts } from '../scripts/hydrate-artifacts.mjs';
import { runSourceTransaction } from '../scripts/lib/source-transaction.mjs';
import { disaAdmissionIdentity } from '../scripts/lib/disa-source-acceptance.mjs';
import { sourceUnitsForTask } from '../scripts/lib/refresh-source-outputs.mjs';
import { reportRefreshAlerts } from '../tools/report-refresh-alerts.mjs';
import { fetchDisaPublicInventoryBytes } from '../scripts/lib/strict-conditional-fetch.mjs';

const sourceId = 'fetch-disa-library';
const receiptPath = '.local/source-check-receipts/fetch-disa-library--fetch-disa-library.json';
const publicationIds = ['disa-stig-library', 'disa-srg-library', 'disa-stig-srg-cci-references'];
const archive = 'https://dl.dod.cyber.mil/wp-content/uploads/stigs/zip/U_SRG-STIG_Library_October_2026.zip';
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'atlas-disa-integrity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const previousSha = process.env.GITHUB_SHA; process.env.GITHUB_SHA = '8b47ab6247734ba43c39583ce0591b8b35632c2a';
  t.after(() => { if (previousSha === undefined) delete process.env.GITHUB_SHA; else process.env.GITHUB_SHA = previousSha; });
  const now = new Date().toISOString(); const start = new Date(Date.now() - 5000).toISOString();
  const put = (path, value) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), Buffer.isBuffer(value) || typeof value === 'string' ? value : JSON.stringify(value)); };
  const get = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
  const rows = ['U_SRG-STIG_Library_October_2026.zip', 'U_Example_V1R1_STIG.zip'].map((filename, index) => ({
    Name: `File-00${index + 1}`, FileName: filename, Classification: 'Unclassified', DocumentLibrary: 'STIGs', RawDocumentLibrary: 'STIGs',
    DownloadLink: `https://dl.dod.cyber.mil/wp-content/uploads/stigs/zip/${filename}`, DownloadType: 'STIGs', RawDownloadType: 'STIGs', Topic: 'STIGs', UploadDate: '2026-10-26',
  }));
  const raw = Buffer.from(JSON.stringify({ returnValue: rows, cacheable: true }));
  const baselineCount = rows.length;
  put(receiptPath, { schema_version: '1.0', task_id: sourceId, source_id: sourceId, started_at: start, requests: [] });
  const snapshot = parseDisaPublicInventory(raw, { baselineCount, observedAt: now, requestFingerprint: DISA_PUBLIC_REQUEST_FINGERPRINT, resolvedUrl: DISA_PUBLIC_INVENTORY_URL });
  const reconciliation = reconcileDisaPublicInventory(snapshot, { acceptedCompilationFiles: ['U_Example_V1R1_STIG.zip'] });
  const rawPath = `${DISA_EVIDENCE_DIRECTORY}/${snapshot.response_checksum.slice(7)}.json`; put(rawPath, raw);
  const inventory = recordDisaInventoryReceipt(join(root, receiptPath), { raw, baselineCount, observedAt: now,
    requestFingerprint: DISA_PUBLIC_REQUEST_FINGERPRINT, resolvedUrl: DISA_PUBLIC_INVENTORY_URL, reconciliation, rawPath });
  const archiveBytes = Buffer.from('synthetic accepted archive bytes'); put('tmp/disa-cache/compilation.zip', archiveBytes);
  const manifest = { schema_version: '2.0', discovery_source: DISA_PUBLIC_INVENTORY_URL, artifact_url: archive, compilation_url: archive,
    checksum: disaEvidenceHash(archiveBytes), byte_length: archiveBytes.length, retrieval_timestamp: '2026-10-28T15:41:39.615Z',
    public_inventory: { receipt: inventory, reconciliation },
    publications: { expected_canonical_publications: 1, represented_in_compilation: 1, standalone_ingested: 0, failed_publications: 0, missing_publications: 0 },
    reconciliation: { failed_files: 0, standalone_packages: [] } };
  put('data/disa-artifact-manifest.json', manifest);
  const unit = { taskId: sourceId, sourceId, status: 'accepted', completed_at: new Date().toISOString(), checkReceiptPath: receiptPath };
  const report = { schema_version: '1.0', status: 'running', started_at: start, results: [unit] };
  const checks = () => collectSourceChecks({ registry: { publications: publicationIds.map((id) => ({ id })) }, report,
    activeStartedAt: start, readReceipt: () => get(receiptPath), disa: get('data/disa-artifact-manifest.json'),
    validateDisaEvidence: (m, r, times) => { try { return validateDisaAcceptanceEvidence(root, m, r, times); } catch { return false; } } });
  return { root, put, get, raw, baselineCount, now, start, manifest, inventory, report, unit, checks };
}
function acceptNative(f) {
  // Simulated already-verified native output, not live publisher data. The
  // independent XML equivalence itself is covered by disa-refresh fixtures.
  for (const path of DISA_ACCEPTED_OUTPUT_PATHS) f.put(path, { fixture: 'verified native output', path });
  f.put(`${DISA_EVIDENCE_DIRECTORY}/native.json`, { fixture: 'independently verified native inventory' });
  const evidence = verifyRetainedDisaFile(join(f.root, 'tmp/disa-cache/compilation.zip'),
    { ...f.manifest, source_url: archive }, archive);
  f.manifest.native_acceptance = { scope: 'publisher_bytes_and_native_content', code_commit: f.inventory.code_commit,
    verified_at: new Date().toISOString(), response_checksum: f.inventory.sha256, inventory_checksum: f.inventory.inventory_checksum,
    native_checksum: hashDisaFile(join(f.root, DISA_EVIDENCE_DIRECTORY, 'native.json')).checksum,
    output_checksum: disaCanonicalHash(DISA_ACCEPTED_OUTPUT_PATHS.map((path) => ({ path, ...hashDisaFile(join(f.root, path)) }))), archives: [evidence] };
  recordDisaNativeAcceptance(join(f.root, receiptPath), f.manifest);
  f.put('data/disa-artifact-manifest.json', f.manifest); f.unit.completed_at = new Date().toISOString();
}
const issues = [255, 419].map((number) => ({ number, state: 'open', title: 'Source refresh quarantined: fetch-disa-library',
  body: '<!-- control-atlas-refresh:fetch-disa-library -->\nRecorded legacy directory HTTP 403. Source not recovered.' }));
function reportPlans(f, status) {
  f.put('.local/source-refresh-results.json', { ...f.report, status: 'complete', results: [{ ...f.unit, status }] });
  return reportRefreshAlerts({ root: f.root, reportPath: join(f.root, '.local/source-refresh-results.json'),
    repository: 'RAMBULLS/control-atlas', execFileImpl: (_command, args) => args.includes('--slurp') ? JSON.stringify([issues]) : '{}' });
}

test('admission can reuse a verified DISA observation only with a valid fresh receipt and the same evidence', t => {
  const f = fixture(t);
  acceptNative(f);
  const reference = disaAdmissionIdentity(f.manifest, f.get(receiptPath), f.unit.completed_at);
  assert.match(reference, /^sha256:[a-f0-9]{64}$/);
  const next = structuredClone(f.manifest);
  const { receipt, reconciliation } = next.public_inventory;
  const proof = next.native_acceptance;
  const time = new Date(Date.parse(f.unit.completed_at) + 1000).toISOString();
  receipt.checked_at = reconciliation.observed_at = proof.verified_at = proof.archives[0].verified_at = time;
  proof.code_commit = receipt.code_commit = 'a'.repeat(40);
  receipt.reconciliation_checksum = disaCanonicalHash(reconciliation);
  const current = () => disaAdmissionIdentity(next, { ...f.get(receiptPath),
    requests: [receipt], disa_native_acceptance: proof }, time);
  assert.equal(current(), reference);
  assert.equal(disaAdmissionIdentity(next, f.get(receiptPath), time), null);
  proof.native_checksum = disaEvidenceHash('different native rules');
  assert.notEqual(current(), reference);
  proof.native_checksum = f.manifest.native_acceptance.native_checksum;
  reconciliation.dispositions[0].disposition = 'changed';
  assert.equal(current(), null);
  receipt.reconciliation_checksum = disaCanonicalHash(reconciliation);
  assert.notEqual(current(), reference);
  proof.archives[0].verified_at = '2000-01-01T00:00:00Z';
  assert.equal(current(), null);
});

test('legacy 403 plus fixed public metadata success never visits legacy directory or marks recovery', async (t) => {
  const f = fixture(t); const seen = [];
  const result = await fetchDisaPublicInventoryBytes({ fetchImpl: async (url) => {
    seen.push(url); const response = new Response(f.raw, { headers: { 'content-type': 'application/json' } });
    Object.defineProperty(response, 'url', { value: DISA_PUBLIC_INVENTORY_URL }); return response;
  } });
  assert.deepEqual(result.bytes, f.raw); assert.deepEqual(seen, [DISA_PUBLIC_INVENTORY_URL]);
  assert.equal(f.checks().size, 0);
  assert.throws(() => requireDisaHydrationAcceptance(f.root, f.manifest, f.start), /metadata alone/);
  for (const status of ['accepted', 'accepted_partial']) assert.ok(!reportPlans(f, status).some((plan) => plan.payload.state === 'closed'));
  assert.equal(f.get('data/disa-artifact-manifest.json').retrieval_timestamp, '2026-10-28T15:41:39.615Z');
});

test('metadata-only hydration fails atomically and keeps existing artifact timestamps and evidence', async (t) => {
  const f = fixture(t); const id = 'artifact-disa-compilation-zip';
  f.put('data/source-registry.json', { artifacts: [{ id, retrieved_at: '2026-10-28', sha256: f.manifest.checksum }] });
  f.put('data/artifact-hydration-manifest.json', { results: [{ id, retrieved_at: '2026-10-28', status: 'OK' }] });
  const paths = ['data/source-registry.json', 'data/artifact-hydration-manifest.json'];
  const before = paths.map((path) => readFileSync(join(f.root, path)));
  const old = [process.env.CONTROL_ATLAS_REQUIRE_FRESH_FETCH, process.env.CONTROL_ATLAS_REFRESH_STARTED_AT];
  process.env.CONTROL_ATLAS_REQUIRE_FRESH_FETCH = '1'; process.env.CONTROL_ATLAS_REFRESH_STARTED_AT = f.start;
  try { await assert.rejects(hydrateArtifacts({ root: f.root, only: id, resolutions: [{ id, url: archive }], fetchImpl: () => assert.fail('must not fetch archive') }), /metadata alone/); }
  finally {
    for (const [index, name] of ['CONTROL_ATLAS_REQUIRE_FRESH_FETCH', 'CONTROL_ATLAS_REFRESH_STARTED_AT'].entries()) {
      if (old[index] === undefined) delete process.env[name]; else process.env[name] = old[index];
    }
  }
  assert.deepEqual(paths.map((path) => readFileSync(join(f.root, path))), before);
});

test('actual retained hashes plus current native/output proof are distinct from fresh retrieval and metadata', (t) => {
  const f = fixture(t); acceptNative(f);
  assert.equal(hasDisaNativeAcceptance(f.manifest, f.get(receiptPath), { startedAt: f.start, completedAt: f.unit.completed_at }), true);
  assert.equal(validateDisaAcceptanceEvidence(f.root, f.manifest, f.get(receiptPath), { startedAt: f.start, completedAt: f.unit.completed_at }), true);
  const checks = f.checks(); assert.deepEqual([...checks.keys()], publicationIds);
  assert.equal(checks.get(publicationIds[0]).publisher_bytes_retrieved, false);
  assert.equal(requireDisaHydrationAcceptance(f.root, f.manifest, f.start).archives[0].retrieval_timestamp, '2026-10-28T15:41:39.615Z');
  assert.equal(reportPlans(f, 'accepted').filter((plan) => plan.payload.state === 'closed').length, 2);
});

test('same-size changed bytes, stale proof, modified native/output or raw evidence cannot recover', (t) => {
  const f = fixture(t); acceptNative(f);
  const originalArchive = readFileSync(join(f.root, 'tmp/disa-cache/compilation.zip'));
  const changed = Buffer.from(originalArchive); changed[0] ^= 1;
  f.put('tmp/disa-cache/compilation.zip', changed);
  assert.throws(() => verifyRetainedDisaFile(join(f.root, 'tmp/disa-cache/compilation.zip'), { ...f.manifest, source_url: archive }, archive), /differ/);
  assert.equal(f.checks().size, 0); assert.ok(!reportPlans(f, 'accepted_partial').some((plan) => plan.payload.state === 'closed'));
  f.put('tmp/disa-cache/compilation.zip', originalArchive);
  for (const path of [f.inventory.raw_path, `${DISA_EVIDENCE_DIRECTORY}/native.json`, 'data/stig-rules.json']) {
    const before = readFileSync(join(f.root, path)); f.put(path, '{}');
    assert.equal(f.checks().size, 0, path); f.put(path, before);
  }
  const accepted = f.get('data/disa-artifact-manifest.json');
  const widened = structuredClone(accepted); widened.public_inventory.receipt.completeness.minimum = 1;
  f.put('data/disa-artifact-manifest.json', widened); assert.equal(f.checks().size, 0, 'widened count band');
  f.put('data/disa-artifact-manifest.json', accepted);
  const prior = f.get(receiptPath); prior.started_at = '2026-10-01'; f.put(receiptPath, prior);
  assert.equal(f.checks().size, 0);
});

test('downstream native failure restores the entire declared DISA source/cache/receipt and historical times', async (t) => {
  const f = fixture(t);
  const task = { id: sourceId, script: 'fetch-disa-stigs.mjs', remote_fetch: true, isolation: 'quarantinable', retries: 1 };
  const paths = [...sourceUnitsForTask(task, {})[0].paths, receiptPath];
  const retained = ['data/disa-artifact-manifest.json', 'tmp/disa-cache/compilation.zip', f.inventory.raw_path, receiptPath];
  const before = retained.map((path) => readFileSync(join(f.root, path)));
  const old = new Date('2026-10-28T15:41:39Z'); for (const path of retained) utimesSync(join(f.root, path), old, old);
  const outcome = await runSourceTransaction({ root: f.root, sourceId, paths, operation: () => {
    for (const path of retained) f.put(path, 'unaccepted candidate');
    f.put('tmp/disa-cache/inventory/unaccepted.json', 'temporary proof');
    f.put('data/stig-rules.json', 'unaccepted normalized data');
    throw new Error('native IDs/editions did not reconcile');
  } });
  assert.equal(outcome.status, 'quarantined');
  assert.deepEqual(retained.map((path) => statSync(join(f.root, path)).mtimeMs), retained.map(() => old.getTime()));
  assert.deepEqual(retained.map((path) => readFileSync(join(f.root, path))), before);
  assert.equal(existsSync(join(f.root, 'tmp/disa-cache/inventory/unaccepted.json')), false);
  assert.equal(existsSync(join(f.root, 'data/stig-rules.json')), false);
  assert.ok(!reportPlans(f, 'accepted').some((plan) => plan.payload.state === 'closed'));
});

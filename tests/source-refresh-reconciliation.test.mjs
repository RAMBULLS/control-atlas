import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

import { INGESTION_TASKS } from '../scripts/lib/ingestion-pipeline.mjs';
import { syncCatalogSourceBundles } from '../scripts/sync-catalog-source-bundles.mjs';
import { fetchCatalogWithFallback } from '../scripts/fetch-framework-catalogs.mjs';

import { join, resolve } from 'node:path';
import { artifactHash, freshnessDocuments, reconcileFreshness } from '../scripts/reconcile-source-freshness.mjs';
import { collectSourceChecks, ecfrEditionDiscovery, ecfrPinnedUnits, retrievalScope, sourceCheckReceiptPath } from '../scripts/lib/source-check-receipts.mjs';

test('normal reconciliation persists the unsupported 53A proxy date once without fabricating another check', () => {
  const id = 'nist-800-53a-assessment-procedures';
  const documents = new Map([[id, [{ records: [{ id: 'AC-01' }] }]]]);
  const registry = { publications: [{ id, retrieved_at: '2026-06-13' }], freshness: { sources: [{ source_id: id,
    sync_model: 'auto_synced', last_checked: '2026-10-08', last_imported: '2026-09-10', hash: artifactHash(documents.get(id)) }] } };
  reconcileFreshness(registry, documents, '2026-10-09');
  const freshness = registry.freshness.sources[0];
  assert.equal(freshness.last_checked, null);
  assert.equal(freshness.unsupported_check_history[0].last_checked, '2026-10-08');
  assert.equal(freshness.unsupported_check_history[0].status, 'unsupported_source_identity');
  assert.equal(freshness.last_imported, '2026-09-10');
  assert.equal(registry.publications[0].retrieved_at, '2026-06-13');
  const history = structuredClone(freshness.unsupported_check_history);
  reconcileFreshness(registry, documents, '2026-10-10');
  assert.deepEqual(freshness.unsupported_check_history, history);
  const check = { scope: 'publisher_artifact_retrieval', checked_at: '2026-10-11T12:00:00Z',
    requests: [{ url: 'https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-53Ar5.pdf',
      checked_at: '2026-10-11T12:00:00Z', http: 200, validation: 'remote', sha256: `sha256:${'b'.repeat(64)}`, byte_length: 100 }] };
  // An incoming receipt without an admitted procedure artifact remains invalid.
  reconcileFreshness(registry, documents, '2026-10-11', new Map([[id, check]]));
  assert.equal(freshness.last_checked, null);
  assert.equal(freshness.unsupported_check_history.length, 2);
  assert.deepEqual(freshness.unsupported_check_history[0], history[0]);
  assert.match(freshness.unsupported_check_history[1].reason, /does not match an admitted SP 800-53A publisher procedure artifact/);
  const historyBeforeAdmission = structuredClone(freshness.unsupported_check_history);
  registry.artifacts = [{ id: 'artifact-fixture-nist-800-53a', publication_source_id: id,
    authority_class: 'publisher', origin: 'publisher_exact', format: 'pdf', artifact_url: check.requests[0].url,
    sha256: check.requests[0].sha256, byte_length: check.requests[0].byte_length }];
  reconcileFreshness(registry, documents, '2026-10-11', new Map([[id, check]]));
  reconcileFreshness(registry, documents, '2026-10-12');
  assert.equal(freshness.last_checked, '2026-10-11');
  assert.deepEqual(freshness.check_evidence, check);
  assert.deepEqual(freshness.unsupported_check_history, historyBeforeAdmission);
});

const checkTime = '2026-10-08T12:00:02.000Z';
const checkSha = `sha256:${'a'.repeat(64)}`;
const request = (url, extra = {}) => ({ url, checked_at: checkTime, method: 'GET', http: 200,
  validation: 'remote', scope: 'publisher_artifact_retrieval', sha256: checkSha, byte_length: 20, ...extra });
function checkFixture(ids) {
  const registry = { publications: ids.map((id) => ({ id })), artifacts: [], freshness: { sources: [] } };
  const report = { status: 'running', started_at: '2026-10-08T12:00:00.000Z', results: [] };
  const receipts = new Map();
  const fixture = { registry, report, activeStartedAt: report.started_at, readReceipt: (path) => receipts.get(path), hydration: { results: [] } };
  fixture.unit = (taskId, sourceId, requests) => {
    const path = sourceCheckReceiptPath(taskId, sourceId);
    report.results.push({ taskId, sourceId, checkReceiptPath: path, status: 'accepted', completed_at: '2026-10-08T12:00:03.000Z' });
    receipts.set(path, { task_id: taskId, source_id: sourceId, started_at: '2026-10-08T12:00:01.000Z', requests });
    return receipts.get(path);
  };
  fixture.artifact = (sourceId, id, url) => {
    registry.artifacts.push({ id, publication_source_id: sourceId, artifact_url: url, sha256: checkSha });
    fixture.hydration.results.push({ id, status: 'OK', http: 200, url, sha256: checkSha });
    return fixture.unit('hydrate-artifacts', id, [request(url)]);
  };
  return fixture;
}

test('canonical framework checks use exact accepted requests and CSF requires both inputs', () => {
  const fixture = checkFixture(['nist-800-53', 'nist-800-171', 'nist-csf-2', 'nist-oscal', 'nist-800-53a-assessment-procedures']);
  const base = 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/';
  fixture.unit('fetch-framework-catalogs', 'nist-800-53-rev5', [request(`${base}SP800-53/rev5/json/NIST_SP-800-53_rev5_catalog.json`)]);
  fixture.unit('fetch-framework-catalogs', 'nist-800-171-rev3', [request(`${base}SP800-171/rev3/json/NIST_SP800-171_rev3_catalog.json`)]);
  const csf = fixture.unit('fetch-framework-catalogs', 'nist-csf-2', [request(`${base}CSF/v2.0/json/NIST_CSF_v2.0_catalog.json`)]);
  let checks = collectSourceChecks(fixture);
  assert.equal(checks.has('nist-800-53'), true);
  assert.equal(checks.has('nist-800-171'), true);
  assert.equal(checks.has('nist-csf-2'), false);
  assert.equal(checks.has('nist-oscal'), false);
  csf.requests.push(request('https://csrc.nist.gov/extensions/nudp/services/json/csf/download?olirids=all'));
  checks = collectSourceChecks(fixture);
  assert.equal(checks.has('nist-csf-2'), true);
  assert.equal(checks.has('nist-oscal'), true);
  assert.equal(checks.has('nist-800-53a-assessment-procedures'), false, 'controls are not assessment procedures');
});

test('CCI check receipts follow the admitted URL and digest across a DISA rename', () => {
  const ids = ['disa-cci-list', 'disa-cci-nist-references'];
  const fixture = checkFixture(ids);
  const url = 'https://dl.dod.cyber.mil/wp-content/uploads/stigs/zip/renamed-list.zip';
  const archive = request(url);
  fixture.cci = () => ({ source_key: ids[0], source_artifact: url, checksum: checkSha,
    publisher_inventory: { source_sha256: checkSha, source_byte_length: 20 } });
  fixture.artifact(ids[0], 'artifact-disa-cci-list', url);
  assert.equal(collectSourceChecks(fixture).size, 0, 'a previous ZIP can still respond after its listing is removed');
  const receipt = fixture.unit('fetch-ccis', 'fetch-ccis', [archive]);
  for (const id of ids) assert.equal(collectSourceChecks(fixture).get(id).requests[0].url, url);
  for (const change of [{ url: url.replace('renamed', 'stale') }, { byte_length: 19 }, { sha256: 'sha256:' + 'b'.repeat(64) }]) {
    receipt.requests = [{ ...archive, ...change }];
    assert.equal(collectSourceChecks(fixture).size, 0);
  }
});

test('all owned artifacts need successful current-run receipts, with no backfill from manifest generated_at', () => {
  const fixture = checkFixture(['publication']);
  fixture.artifact('publication', 'first', 'https://csrc.nist.gov/first');
  const second = fixture.artifact('publication', 'second', 'https://csrc.nist.gov/second');
  const good = second.requests[0];
  for (const bad of [[], [request(good.url, { checked_at: '2026-08-12T12:00:00Z' })], [request(good.url, { validation: 'cache_only' })], [request(good.url, { http: 404 })]]) {
    second.requests = bad;
    fixture.hydration.generated_at = checkTime;
    assert.equal(collectSourceChecks(fixture).has('publication'), false);
  }
  second.requests = [good];
  assert.equal(collectSourceChecks(fixture).has('publication'), true);
  fixture.hydration.results[1].carried_forward_from = '2026-08-12';
  assert.equal(collectSourceChecks(fixture).has('publication'), false);
});

test('old, quarantined, mismatched and non-active transaction receipts cannot mint check dates', () => {
  const fixture = checkFixture(['publication']);
  const receipt = fixture.artifact('publication', 'artifact', 'https://csrc.nist.gov/publication');
  for (const status of ['quarantined', 'failed']) {
    fixture.report.results[0].status = status;
    assert.equal(collectSourceChecks(fixture).size, 0);
  }
  fixture.report.results[0].status = 'accepted';
  receipt.source_id = 'other';
  assert.equal(collectSourceChecks(fixture).size, 0);
  receipt.source_id = 'artifact';
  fixture.activeStartedAt = '2026-10-01T12:00:00Z';
  assert.equal(collectSourceChecks(fixture).size, 0);
  fixture.activeStartedAt = fixture.report.started_at;
  fixture.report.status = 'complete';
  assert.equal(collectSourceChecks(fixture).size, 0);
});

test('a dated eCFR fetch records only pinned-edition retrieval, preserving the source check and import', () => {
  const fixture = checkFixture(['dod-cmmc-rule']);
  const url = 'https://www.ecfr.gov/api/versioner/v1/full/2026-08-01/title-32.xml?part=170';
  fixture.artifact('dod-cmmc-rule', 'artifact-dod-cmmc-rule', url);
  fixture.registry.freshness.sources.push({ source_id: 'dod-cmmc-rule', sync_model: 'curated', last_checked: '2026-06-09', last_imported: '2026-06-09', hash: checkSha });
  const checks = collectSourceChecks(fixture);
  assert.equal(checks.get('dod-cmmc-rule').scope, 'pinned_edition_retrieval');
  reconcileFreshness(fixture.registry, new Map(), '2026-10-08', checks);
  const freshness = fixture.registry.freshness.sources[0];
  assert.equal(freshness.last_checked, '2026-06-09');
  assert.equal(freshness.last_imported, '2026-06-09');
  assert.equal(freshness.last_retrieval_checked, '2026-10-08');
  assert.equal(retrievalScope('https://raw.githubusercontent.com/usnistgov/oscal-content/v1.5.0/catalog.json'), 'pinned_edition_retrieval');
});

test('local and committed-extraction hydration never checks DoD, and missing publications initialize unknown', () => {
  const fixture = checkFixture(['dod-zt-strategy', 'nist-iot-device-cybersecurity-requirement-catalogs']);
  fixture.artifact('dod-zt-strategy', 'artifact-dod-zt-strategy', 'https://dodcio.defense.gov/strategy.pdf');
  for (const http of ['local', 'committed-extraction']) {
    fixture.hydration.results[0].http = http;
    assert.equal(collectSourceChecks(fixture).size, 0);
  }
  reconcileFreshness(fixture.registry, new Map(), '2026-10-08', collectSourceChecks(fixture));
  assert.equal(fixture.registry.freshness.sources.length, 2);
  assert.ok(fixture.registry.freshness.sources.every((entry) => entry.last_checked === null && entry.last_imported === null && entry.hash === null));
});

test('actual Microsoft, NIST PDF, IoT workbook and mobile retrievals reach their own admitted publication', () => {
  const ids = ['microsoft-zero-trust-maturity-questionnaire-v1-1', 'nist-sp-800-207', 'nist-sp-800-207a', 'nist-iot-requirements-80053-mapping-draft', 'nist-mobile-threat-catalogue'];
  const fixture = checkFixture(ids);
  for (const id of ids) fixture.artifact(id, `artifact-${id}`, `https://csrc.nist.gov/${id}`);
  reconcileFreshness(fixture.registry, new Map(), '2026-10-08', collectSourceChecks(fixture));
  assert.deepEqual(fixture.registry.freshness.sources.map((entry) => [entry.source_id, entry.last_checked, entry.last_imported]), ids.map((id) => [id, '2026-10-08', null]));
});

test('a partially retained MITRE mapping cannot borrow the successful ontology check', () => {
  const fixture = checkFixture(['mitre-d3fend-mappings', 'mitre-d3fend-ontology']);
  const ontology = 'https://d3fend.mitre.org/ontologies/d3fend.json';
  const mappings = 'https://d3fend.mitre.org/ontologies/d3fend/1.6.0/d3fend-full-mappings.json';
  fixture.hydration.results = [
    { id: 'artifact-mitre-d3fend-ontology', sha256: checkSha, url: ontology },
    { id: 'artifact-mitre-d3fend-mappings', sha256: checkSha, url: mappings },
  ];
  const receipt = fixture.unit('fetch-mitre', 'fetch-mitre', [request(ontology), request('https://d3fend.mitre.org/api/version.json')]);
  assert.equal(collectSourceChecks(fixture).has('mitre-d3fend-ontology'), true);
  assert.equal(collectSourceChecks(fixture).has('mitre-d3fend-mappings'), false);
  receipt.requests.push(request(mappings, { sha256: `sha256:${'b'.repeat(64)}` }));
  assert.equal(collectSourceChecks(fixture).has('mitre-d3fend-mappings'), false, 'a different rejected payload is not the retained mapping');
  receipt.requests.push(request(mappings));
  assert.equal(collectSourceChecks(fixture).has('mitre-d3fend-mappings'), true);
});

test('a local reconcile preserves every auto source check even when imported content changed', () => {
  const registry = { publications: [{ id: 'auto' }], freshness: { sources: [{ source_id: 'auto', sync_model: 'auto_synced', last_checked: '2026-08-01', last_imported: '2026-08-01', hash: checkSha }] } };
  reconcileFreshness(registry, new Map([['auto', [{ records: [{ id: 'changed' }] }]]]), '2026-10-08');
  assert.equal(registry.freshness.sources[0].last_checked, '2026-08-01');
  assert.equal(registry.freshness.sources[0].last_imported, '2026-10-08');
});

test('canonical 800-171 quarantine follows its verified primary artifact alias', () => {
  const fixture = checkFixture(['nist-800-171']);
  fixture.registry.quarantine = [{ id: 'artifact-nist-800-171-oscal-mappings', disposition: 'retained_last_good' }];
  reconcileFreshness(fixture.registry, new Map(), '2026-10-08', new Map([['nist-800-171', { scope: 'publisher_artifact_retrieval', checked_at: checkTime }]]));
  assert.equal(fixture.registry.freshness.sources[0].last_checked, null);
});

test('all four baseline profiles and the live publisher revision discovery are required', () => {
  const fixture = checkFixture(['nist-800-53b-baselines']);
  const root = 'https://raw.githubusercontent.com/usnistgov/oscal-content/0123456789012345678901234567890123456789/nist.gov/SP800-53/rev5/json/';
  const profiles = ['LOW', 'MODERATE', 'HIGH', 'PRIVACY'].map((name) => ({ url: `${root}NIST_SP-800-53_rev5_${name}-baseline_profile.json` }));
  fixture.baselines = { profiles, discovery: { profiles,
    revision_discovery: { url: 'https://api.github.com/repos/usnistgov/oscal-content/commits/main' },
    url: 'https://api.github.com/repos/usnistgov/oscal-content/contents/nist.gov/SP800-53/rev5/json?ref=0123456789012345678901234567890123456789',
  } };
  const urls = [fixture.baselines.discovery.revision_discovery.url, fixture.baselines.discovery.url, ...profiles.map((entry) => entry.url)];
  const receipt = fixture.unit('fetch-framework-catalogs', 'nist-800-53-rev5', urls.slice(0, -1).map((url) => request(url)));
  assert.equal(collectSourceChecks(fixture).has('nist-800-53b-baselines'), false);
  receipt.requests.push(request(urls.at(-1)));
  assert.equal(collectSourceChecks(fixture).get('nist-800-53b-baselines').scope, 'publisher_revision_retrieval');
});

test('legacy DISA directory and range receipts never substitute for complete byte/native acceptance', () => {
  const ids = ['disa-stig-library', 'disa-srg-library', 'disa-stig-srg-cci-references'];
  const fixture = checkFixture(ids);
  const index = 'https://dl.dod.cyber.mil/wp-content/uploads/stigs/zip/';
  const archive = `${index}compilation.zip`;
  fixture.disa = { discovery_source: index, artifact_url: archive, byte_length: 100, retrieval_timestamp: checkTime,
    publications: { failed_publications: 0, missing_publications: 0, standalone_ingested: 1 },
    reconciliation: { failed_files: 0, standalone_packages: [{ filename: 'standalone.zip', checksum: checkSha }] },
  };
  const receipt = fixture.unit('fetch-disa-library', 'fetch-disa-library', [request(index), request(archive, { http: 206, scope: 'publisher_range_probe', total_byte_length: 100 })]);
  assert.equal(collectSourceChecks(fixture).size, 0, 'a disk-cached standalone does not count');
  receipt.requests.push(request(`${index}standalone.zip`));
  assert.equal(collectSourceChecks(fixture).size, 0, 'range plus standalone receipts still lack complete inventory and native acceptance');
  receipt.requests[1].total_byte_length = 99;
  assert.equal(collectSourceChecks(fixture).size, 0);
});

test('optional unavailable link observations cannot borrow an accepted observation task', () => {
  const fixture = checkFixture(['nuwcdivnpt-stig-manager']);
  const url = 'https://github.com/nuwcdivnpt/stig-manager';
  fixture.unit('observe-disa-sources', 'observe-disa-sources', [request(url)]);
  fixture.observations = [{ source_id: 'nuwcdivnpt-stig-manager', url, observed_at: checkTime, available: false }];
  assert.equal(collectSourceChecks(fixture).size, 0);
  fixture.observations[0].available = true;
  assert.equal(collectSourceChecks(fixture).has('nuwcdivnpt-stig-manager'), true);
});

test('artifact hashes ignore refresh timestamps but retain substantive changes', () => {
  const first = { snapshot_date: '2026-01-01', records: [{ id: 'A', title: 'Alpha' }] };
  const later = { snapshot_date: '2026-07-16', records: [{ id: 'A', title: 'Alpha' }] };
  const changed = { snapshot_date: '2026-07-16', records: [{ id: 'A', title: 'Beta' }] };
  assert.equal(artifactHash(first), artifactHash(later));
  assert.notEqual(artifactHash(first), artifactHash(changed));
});

test('reconciliation separates checked dates, imported dates, and link observations', () => {
  const unchangedArtifact = { source_version: '1', records: [{ id: 'A' }] };
  const existingHash = artifactHash([unchangedArtifact]);
  const registry = {
    sources: [{ id: 'auto', version: '1' }, { id: 'changed', version: '1' }, { id: 'link', version: 'current' }],
    freshness: { sources: [
      { source_id: 'auto', sync_model: 'auto_synced', last_checked: '2026-07-01', last_imported: '2026-07-01', hash: existingHash },
      { source_id: 'changed', sync_model: 'auto_synced', last_checked: '2026-07-01', last_imported: '2026-07-01', hash: null },
      { source_id: 'link', sync_model: 'link_out', last_checked: '2026-07-01', last_imported: null, hash: null },
    ] },
  };
  const artifacts = new Map([
    ['auto', [unchangedArtifact]],
    ['changed', [{ source_version: '2', records: [{ id: 'B' }] }]],
  ]);
  reconcileFreshness(registry, artifacts, '2026-07-16', new Map(['auto', 'changed', 'link'].map((id) => [id, {
    scope: 'publisher_artifact_retrieval', checked_at: '2026-07-16T12:00:00Z', requests: [],
  }])));
  assert.equal(registry.freshness.sources[0].last_checked, '2026-07-16');
  assert.equal(registry.freshness.sources[0].last_imported, '2026-07-01');
  assert.equal(registry.freshness.sources[1].last_imported, '2026-07-16');
  assert.equal(registry.sources[1].version, '2');
  assert.equal(registry.freshness.sources[2].last_checked, '2026-07-16');
  assert.equal(registry.freshness.sources[2].last_imported, null);
});

test('reconciliation keeps publication, source, and primary-artifact versions aligned', () => {
  const registry = {
    publications: [{ id: 'attack', version: '1', retrieved_at: '2026-07-01' }],
    sources: [{ id: 'attack', version: '1', retrieved_at: '2026-07-01' }],
    artifacts: [{ id: 'artifact-attack', publication_source_id: 'attack', version: '1', retrieved_at: '2026-07-01' }],
    freshness: { sources: [{ source_id: 'attack', sync_model: 'auto_synced', last_checked: '2026-07-01', last_imported: '2026-07-01', hash: null }] },
  };
  reconcileFreshness(registry, new Map([['attack', [{ source_version: '2', records: [{ id: 'A' }] }]]]), '2026-07-16');
  assert.equal(registry.publications[0].version, '2');
  assert.equal(registry.sources[0].version, '2');
  assert.equal(registry.artifacts[0].version, '2');
  assert.equal(registry.publications[0].retrieved_at, '2026-07-16');
});

test('bundle sync runs before the generator that creates its input, so it must tolerate absence', () => {
  // Regression guard for the 2026-09-09 refresh outage (run 34371450147):
  // sync-catalog-source-bundles read data/generated/catalog-records with a bare
  // readdirSync and aborted the refresh with ENOENT. data/generated is
  // gitignored, and the directory is produced by build-framework-data, which
  // runs LATER in the pipeline -- so on a clean runner the input cannot exist
  // and "none yet" is the correct answer.
  const ids = INGESTION_TASKS.map((task) => task.id);
  const sync = ids.indexOf('sync-source-bundles');
  const generator = ids.indexOf('build-framework-data');
  assert.ok(sync >= 0 && generator >= 0, 'both tasks must exist in the pipeline');
  assert.ok(
    sync < generator,
    'sync-source-bundles still precedes build-framework-data; if this ever flips, the '
      + 'absent-directory guard in catalogIds() can be revisited',
  );

  // The guard must never prune: `known` is seeded from the committed registry,
  // so a run that finds no generated records leaves every existing bundle in place.
  const registry = JSON.parse(readFileSync(new URL('../data/source-registry.json', import.meta.url), 'utf8'));
  const before = registry.catalog_source_bundles.length;
  assert.equal(syncCatalogSourceBundles(registry).catalog_source_bundles.length, before);
});

test('a catalog falls back to its backup source only when the primary is unavailable', async () => {
  const target = {
    id: 'nist-800-53-rev5',
    url: 'https://primary.example/catalog.json',
    backupUrls: ['https://backup.example/catalog.json'],
  };
  const ok = (url) => ({ ok: true, status: 200, url });

  // Healthy primary wins and the backup is never contacted.
  const seen = [];
  const healthy = await fetchCatalogWithFallback(target, async (url) => {
    seen.push(url);
    return ok(url);
  });
  assert.equal(healthy.url, target.url);
  assert.equal(healthy.usedBackup, false);
  assert.deepEqual(seen, [target.url]);

  // A non-OK primary falls through to the backup and reports that it did.
  const viaStatus = await fetchCatalogWithFallback(target, async (url) => (
    url === target.url ? { ok: false, status: 404 } : ok(url)
  ));
  assert.equal(viaStatus.url, target.backupUrls[0]);
  assert.equal(viaStatus.usedBackup, true);
  assert.match(viaStatus.failures[0], /HTTP 404/);

  // A throwing primary (DNS, TLS, a thrown 304) falls through the same way.
  const viaThrow = await fetchCatalogWithFallback(target, async (url) => {
    if (url === target.url) throw new Error('getaddrinfo ENOTFOUND');
    return ok(url);
  });
  assert.equal(viaThrow.usedBackup, true);

  // Every candidate failing is still an error, and names each one.
  await assert.rejects(
    () => fetchCatalogWithFallback(target, async () => { throw new Error('boom'); }),
    (error) => error.message.includes('primary.example')
      && error.message.includes('backup.example')
      && error.message.includes('all 2 candidate'),
  );
});


test('remapping the same publisher bytes advances the import and preserves artifact acquisition', () => {
  const id = 'nist-800-171-oscal-mappings';
  const artifact = { id: 'artifact-' + id, publication_source_id: id, retrieved_at: '2026-10-28',
    artifact_url: 'https://example.org/approved.json', sha256: checkSha };
  const state = { source_id: id, sync_model: 'auto_synced', hash: checkSha, last_checked: '2026-10-28', last_imported: '2026-10-28' };
  const registry = { publications: [{ id }], artifacts: [artifact], freshness: { sources: [state] } };
  const input = { source_version: 'Edition 3', source_artifact: artifact.artifact_url, checksum: checkSha, relationships: [{ id: 'reconciled' }] };
  reconcileFreshness(registry, new Map([[id, [input]]]), '2026-11-11');
  assert.equal(state.last_imported, '2026-11-11');
  assert.equal(state.last_checked, '2026-10-28');
  assert.equal(artifact.retrieved_at, '2026-10-28');
  assert.equal(artifact.version, input.source_version);
});

test('downstream DISA reconciliation cannot turn a changed projection or retained archive into new retrieval dates', () => {
  const ids = ['disa-stig-library', 'disa-srg-library', 'disa-stig-srg-cci-references', 'non-disa-fixture'];
  const registry = { publications: ids.map((id) => ({ id, retrieved_at: '2026-10-28' })),
    artifacts: ids.map((id) => ({ id: `artifact-${id}`, publication_source_id: id, retrieved_at: '2026-10-28' })),
    freshness: { sources: ids.map((id) => ({ source_id: id, sync_model: 'auto_synced', hash: checkSha,
      last_checked: '2026-10-28', last_imported: '2026-10-28' })) } };
  const documents = new Map(ids.map((id) => [id, [{ source_version: 'Verified native edition', records: [{ id: 'changed' }] }]]));
  reconcileFreshness(registry, documents, '2026-11-11');
  for (const id of ids.slice(0, 3)) {
    assert.equal(registry.publications.find((row) => row.id === id).retrieved_at, '2026-10-28');
    assert.equal(registry.artifacts.find((row) => row.publication_source_id === id).retrieved_at, '2026-10-28');
    const state = registry.freshness.sources.find((row) => row.source_id === id);
    assert.equal(state.last_imported, '2026-11-11'); assert.equal(state.last_checked, '2026-10-28');
  }
  assert.equal(registry.publications.at(-1).retrieved_at, '2026-11-11', 'other source behavior is unchanged');
  assert.equal(registry.artifacts.at(-1).retrieved_at, '2026-11-11');
});


test('eCFR edition discovery requires complete exact-part metadata and matching pinned units', () => {
  const xml = Buffer.from('<DIV1 TYPE="TITLE" N="32"><DIV5 TYPE="PART" N="170"><DIV8 TYPE="SECTION" N="170.1"></DIV8><DIV8 TYPE="SECTION" N="170.2"></DIV8></DIV5></DIV1>');
  const row = id => ({title:'32',part:'170',identifier:id,type:'section',date:'2024-12-16',issue_date:'2024-12-16',removed:false});
  const rows = [row('170.1'),row('170.2')];
  const discover = values => ecfrEditionDiscovery(Buffer.from(JSON.stringify({content_versions:values})), '170','2026-08-01',xml);
  assert.equal(discover(rows).matches_pinned_edition,true);
  for(const bad of [rows.slice(1),rows.map(value=>({...value,part:'2002'})),rows.map(value=>({...value,title:'31'}))]) assert.throws(()=>discover(bad),/scope|cover/);
  assert.throws(()=>ecfrEditionDiscovery(Buffer.from(JSON.stringify({content_versions:rows})),'170','2026-08-01',Buffer.from(xml.toString().replace('N="170"','N="2002"'))),/requested part/);
  assert.equal(discover(rows.map(value=>({...value,date:'2026-12-01'}))).matches_pinned_edition,false);
});

test('eCFR currentness needs exact metadata and pinned byte receipts; unknown metadata preserves prior dates', () => {
  const id='dod-cmmc-rule', artifactId='artifact-dod-cmmc-rule';
  const url='https://www.ecfr.gov/api/versioner/v1/full/2026-08-01/title-32.xml?part=170';
  const metadataUrl='https://www.ecfr.gov/api/versioner/v1/versions/title-32.json?part=170';
  const fixture=checkFixture([id]);const receipt=fixture.artifact(id,artifactId,url);
  const discovery={title:'32',part:'170',pinned_date:'2026-08-01',latest_revision_date:'2024-12-16',unit_count:2,matches_pinned_edition:true,url:metadataUrl,sha256:checkSha,byte_length:20};
  fixture.hydration.results[0].edition_discovery=discovery;
  receipt.requests.push(request(metadataUrl));
  assert.equal(collectSourceChecks(fixture).get(id).scope,'publisher_revision_retrieval');
  const valid=structuredClone(discovery);
  for(const bad of [{matches_pinned_edition:false},{part:'2002'},{latest_revision_date:'2026-12-19'},{byte_length:21},{sha256:'sha256:'+'b'.repeat(64)},{unit_count:0}]){
    fixture.hydration.results[0].edition_discovery={...valid,...bad};
    assert.equal(collectSourceChecks(fixture).get(id).scope,'pinned_edition_retrieval');
  }
  delete fixture.hydration.results[0].edition_discovery;
  fixture.registry.freshness.sources.push({source_id:id,sync_model:'curated',last_checked:'2026-06-09',last_imported:'2026-06-09',hash:checkSha});
  reconcileFreshness(fixture.registry,new Map(),'2026-10-08',collectSourceChecks(fixture));
  assert.equal(fixture.registry.freshness.sources[0].last_checked,'2026-06-09');
  assert.equal(fixture.registry.freshness.sources[0].last_retrieval_checked,'2026-10-08');
  fixture.hydration.results[0].edition_discovery=valid;
  receipt.requests[1].checked_at='2026-08-01T00:00:00Z';
  assert.equal(collectSourceChecks(fixture).get(id).scope,'pinned_edition_retrieval');
});

test('53A currentness requires its admitted PDF and the matching official edition-page receipt', () => {
  const id='nist-800-53a-assessment-procedures';const fixture=checkFixture([id]);
  const receipt=fixture.artifact(id,'artifact-nist-800-53a-procedure-pdf','https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-53Ar5.pdf');
  const identity={report:'NIST SP 800-53A Rev. 5',url:'https://csrc.nist.gov/pubs/sp/800/53/a/r5/final',sha256:checkSha,byte_length:20};
  assert.equal(collectSourceChecks(fixture).has(id),false);
  fixture.hydration.results[0].publisher_identity=identity;
  receipt.requests.push(request(identity.url));
  assert.equal(collectSourceChecks(fixture).has(id),true);
  for(const bad of [{report:'NIST SP 800-53 Rev. 5'},{url:'https://csrc.nist.gov/pubs/sp/800/53/r5/final'},{byte_length:19},{sha256:'sha256:'+'b'.repeat(64)}]){
    fixture.hydration.results[0].publisher_identity={...identity,...bad};assert.equal(collectSourceChecks(fixture).has(id),false);
  }
  fixture.hydration.results[0].publisher_identity=identity;fixture.hydration.results[0].carried_forward_from='2026-06-13';
  assert.equal(collectSourceChecks(fixture).has(id),false);
});


test('clean and populated runners retain reviewed bundle ownership and inventory across PDF admission changes', () => {
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const before = registry.catalog_source_bundles;
  const artifactId = 'artifact-nist-800-53a-procedure-pdf';
  const aliases = ['nist-800-171', 'nist-800-53a'];
  for (const discovered of [[], aliases, ['nist-800-53a']]) {
    const current = structuredClone(registry);
    assert.deepEqual(syncCatalogSourceBundles(current, discovered).catalog_source_bundles, before);
    current.artifacts = current.artifacts.filter((item) => item.id !== artifactId);
    const withoutPdf = structuredClone(before);
    withoutPdf.find((item) => item.catalog_id === 'nist-800-53a').reconciliation_source_ids = [];
    assert.deepEqual(syncCatalogSourceBundles(current, discovered).catalog_source_bundles, withoutPdf);
    current.artifacts = registry.artifacts;
    assert.deepEqual(syncCatalogSourceBundles(current, discovered).catalog_source_bundles, before);
  }
});

test('catalog synchronization keeps the admitted 53A PDF as reference-only reconciliation beside its OSCAL primary', () => {
  const artifactId='artifact-nist-800-53a-procedure-pdf';
  for(const admitted of [false,true]){
    const registry=JSON.parse(readFileSync('data/source-registry.json','utf8'));
    registry.artifacts=registry.artifacts.filter(row=>row.id!==artifactId);
    if(admitted)registry.artifacts.push({id:artifactId,publication_source_id:'nist-800-53a-assessment-procedures',source_role:'reconciliation'});
    syncCatalogSourceBundles(registry);
    const bundle=registry.catalog_source_bundles.find(row=>row.catalog_id==='nist-800-53a');
    assert.deepEqual(bundle.primary_artifact_ids,['artifact-nist-800-53']);
    assert.deepEqual(bundle.reconciliation_source_ids,admitted?[artifactId]:[]);
    assert.ok(!bundle.enrichment_artifact_ids.includes(artifactId));
    syncCatalogSourceBundles(registry);
    assert.deepEqual(registry.catalog_source_bundles.find(row=>row.catalog_id==='nist-800-53a'),bundle);
  }
});


test('accepted eCFR part-rooted publisher bytes retain exact scope and complete units', () => {
    for (const [part, bytes, sha, count] of [
        ['2002', 89692, '3c595476a48f2b16cec4aacc6d5e78588dafa7ddf4d4c56a5c6bbb2641a1e930', 26],
        ['170', 178061, '3dc8b9bebbe56753206429657cbac24ff32bfd64c75356ba276af38a1032b628', 25],
    ]) {
        const xml = readFileSync(`tests/fixtures/ecfr/title-32-part-${part}-2026-08-01.xml`);
        const metadata = readFileSync(`tests/fixtures/ecfr/title-32-part-${part}-versions.json`);
        assert.equal(xml.length, bytes);
        assert.equal(createHash('sha256').update(xml).digest('hex'), sha);
        assert.equal(ecfrPinnedUnits(xml, part).size, count);
        assert.equal(ecfrEditionDiscovery(metadata, part, '2026-08-01', xml).matches_pinned_edition, true);
        assert.throws(() => ecfrPinnedUnits(xml, part === '170' ? '2002' : '170'), /requested part|wrong-part/);
        for (const wrong of [xml.toString().replaceAll('title-32', 'title-31'), xml.toString().replaceAll('32 CFR Part', '31 CFR Part'), xml.toString().replace(/<\/DIV5>\s*$/, ''), xml.toString().replace(`N="${part}.1"`, 'N="999.1"')])
            assert.throws(() => ecfrPinnedUnits(Buffer.from(wrong), part), /requested part|wrong-part/);
    }
});

test('fresh receipts advance without decoding stable imports and a changed supporting shard cannot be missed', t => {
  mkdirSync('.local', { recursive: true });
  const root = mkdtempSync(resolve('.local', 'freshness-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const shards = join(root, 'data/curated/disa/stig-srg-to-cci-citations');
  mkdirSync(shards, { recursive: true });
  mkdirSync(join(root, 'maps'));
  const path = join(root, 'maps/stig-srg-to-cci.json');
  const shard = join(shards, 'older.json');
  const receipt = join(root, 'receipt.json');
  const id = 'disa-stig-srg-cci-references';
  const row = { source_id: id, sync_model: 'auto_synced', hash: null, last_checked: null };
  const registry = { publications: [{ id }], artifacts: [], freshness: { sources: [row] } };
  writeFileSync(path, JSON.stringify({ relationships: [{ source_id: 'A', target_id: 'B' }] }));
  writeFileSync(shard, 'prior');
  let reads = 0;
  let prior = [];
  const run = day => {
    writeFileSync(receipt, JSON.stringify({ input_reuse: { context: 'a'.repeat(64), prior } }));
    const documents = freshnessDocuments(root, receipt);
    const get = documents.get;
    documents.get = id => { reads++; return get(id); };
    const check = { checked_at: day + 'T12:00:00Z', scope: 'publisher_artifact_retrieval',
      requests: [request('https://www.cyber.mil/edition', { checked_at: day + 'T12:00:00Z' })] };
    reconcileFreshness(registry, documents, day, new Map([[id, check]]));
    prior = JSON.parse(readFileSync(receipt)).input_proofs;
  };
  run('2026-10-08');
  run('2026-10-09');
  assert.equal(reads, 1);
  assert.equal(row.last_imported, '2026-10-08');
  assert.equal(row.last_checked, '2026-10-09');
  writeFileSync(shard, 'other');
  run('2026-10-10');
  assert.equal(reads, 2);
  assert.equal(row.last_imported, '2026-10-08');
  writeFileSync(path, JSON.stringify({ relationships: [{ source_id: 'A', target_id: 'C' }] }));
  run('2026-10-11');
  assert.equal(reads, 3);
  assert.equal(row.last_imported, '2026-10-11');
});

test('only the current NIST build page inventory can earn a revision receipt', () => {
  const id = 'nist-sp-1800-35';
  const fixture = checkFixture([id]);
  const urls = ['index.html', 'VolumeC/HowTo-E1B1.html'].map(path =>
    `https://raw.githubusercontent.com/usnistgov/zero-trust-architecture/${'a'.repeat(40)}/${path}`);
  fixture.registry.artifacts = urls.map((url, index) => ({
    id: 'page-' + index, publication_source_id: id, artifact_url: url, sha256: checkSha, byte_length: 20,
  }));
  fixture.nistZeroTrust = { sources: structuredClone(fixture.registry.artifacts) };
  fixture.registry.artifacts.push({ id: 'absent', artifact_url: 'https://pages.nist.gov/old.html',
    publication_source_id: id, metadata: { retained_prior_build: true } });
  const branch = request('https://api.github.com/repos/usnistgov/zero-trust-architecture/branches/nist-pages');
  const receipt = fixture.unit('fetch-nist-zero-trust', 'fetch-nist-zero-trust', [branch, ...urls.map(url => request(url))]);
  assert.equal(collectSourceChecks(fixture).get(id).scope, 'publisher_revision_retrieval');
  receipt.requests.pop();
  fixture.registry.artifacts[1].metadata = { retained_prior_build: true };
  assert.equal(collectSourceChecks(fixture).has(id), false);
});

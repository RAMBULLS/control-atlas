import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { INGESTION_TASKS } from '../scripts/lib/ingestion-pipeline.mjs';
import hydration from '../data/artifact-hydration-manifest.json' with { type: 'json' };
import csfCatalog from '../data/csf-subcategories.json' with { type: 'json' };

import { migrateSourceRegistryDocument, reconcileRetainedHydrationEvidence, reconcileReviewedEditions } from '../scripts/migrate-source-truth-profiles.mjs';
import { loadSourceRegistry } from '../tools/validators/source-registry.mjs';
import { artifactHash, reconcileFreshness } from '../scripts/reconcile-source-freshness.mjs';
import { admittedOscalArtifactInputs } from '../scripts/lib/catalog-refresh-profiles.mjs';
import { admittedOscalArtifacts } from '../scripts/check-oscal.mjs';

const sourceIds = [
  'mitre-attack-enterprise', 'mitre-attack-ics',
  'mitre-d3fend-ontology', 'mitre-d3fend-mappings',
];
const runDate = '2026-09-09';
const previousImportDate = '2026-09-01';

test('the review register accepts edition bindings and rejects an empty version', () => {
  const schema = JSON.parse(readFileSync('data/schemas/source-review-manifest.schema.json', 'utf8'));
  const register = JSON.parse(readFileSync('data/source-review-manifest.json', 'utf8'));
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  assert.ok(validate(register), ajv.errorsText(validate.errors));
  register.catalogs[0].reviewed_version = '';
  assert.equal(validate(register), false);
  assert.ok(validate.errors.some(error => error.instancePath.endsWith('/reviewed_version')));
});

test('only the documented publication, primary file and same edition alias inherit supersession', () => {
  const edition = { id: 'edition', version: '2.4', artifact_url: 'https://example.org/v2.csv', lifecycle_status: 'active' };
  const file = { ...edition, id: 'file', publication_source_id: 'edition', source_role: 'primary_data' };
  const review = { catalog_id: 'guide', upstream_currentness_review: 'superseded', reviewed_version: '2.4',
    official_sources: [{ url: edition.artifact_url }] };
  const before = {
    catalog_source_bundles: [{ catalog_id: 'guide', publication_source_id: 'edition', primary_artifact_ids: ['file'] }],
    publications: [{ ...edition }], sources: [{ ...edition }],
    artifacts: [file, { ...file, id: 'map', source_role: 'mapping' }],
  };
  const after = structuredClone(before);
  reconcileReviewedEditions(after, [review]);
  reconcileReviewedEditions(after, [review]);
  assert.deepEqual(after, { ...before, publications: [{ ...edition, lifecycle_status: 'superseded' }],
    sources: [{ ...edition, lifecycle_status: 'superseded' }],
    artifacts: [{ ...file, lifecycle_status: 'superseded' }, before.artifacts[1]] });
  for (const change of [
    (_, r) => { r.upstream_currentness_review = 'blocked'; },
    (_, r) => { r.official_sources = [{ url: 'https://example.org/v3' }]; },
    (_, r) => { delete r.reviewed_version; },
    (_, r) => { r.reviewed_version = '3'; },
    r => { r.artifacts[0].publication_source_id = 'another'; },
    r => { r.artifacts[0].artifact_url = 'https://example.org/other.csv'; },
    r => { r.artifacts[0].source_role = 'mapping'; },
    r => { r.artifacts[0].version = '2.5'; },
    r => { r.artifacts[0].lifecycle_status = 'draft'; },
    r => { r.catalog_source_bundles[0].primary_artifact_ids.push('map'); },
  ]) {
    const [registry, disposition] = structuredClone([before, review]);
    change(registry, disposition);
    const original = structuredClone(registry);
    reconcileReviewedEditions(registry, [disposition]);
    assert.deepEqual(registry, original);
  }
});

test('current OSCAL receipts match the registry after either a fresh download or retained reconciliation', () => {
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const id = 'artifact-nist-800-172-rev3';
  assert.ok(admittedOscalArtifacts(registry, hydration).some((row) => row.id === id));
  const current = hydration.results.find((entry) => entry.id === id);
  if (current.http === 'retained-hash-native-verified') assert.ok(current.prior_attestation);
});

test('retained hydration evidence uses the accepted receipt without fabricating a new download or erasing prior attempts', () => {
  // The Dec 19 pinned and accepted editions were different. A later successful
  // download has no previous receipt, so keep that historical pair together here.
  const id = 'artifact-nist-800-172-rev3';
  const source = 'nist-800-172-rev3';
  const scope = 'publisher_artifact_retrieval';
  const url = 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/SP800-172/rev3/json/NIST_SP800-172_rev3_catalog.json';
  const previous = {
    id, status: 'OK', http: 200, url: url.replace('/main/', '/v1.5.0/'),
    sha256: 'sha256:21c6df17c7ff1c8330f16334fdddd488ffc10f71051078dd73c18595a33da5ab',
    byte_length: 980722, record_count: 115, retrieved_at: '2026-08-07',
    checked_at: '2026-12-19T08:55:31.022Z', check_scope: 'pinned_edition_retrieval',
  };
  const request = {
    url, resolved_url: url, checked_at: '2026-12-19T08:54:07.492Z', http: 200, validation: 'revalidated',
    sha256: 'sha256:694a5a3ea7bf1f78af112f5634af33fca9c22f6044c2bc824565876e5126e893', byte_length: 993703,
  };
  const registry = {
    freshness: { sources: [{ source_id: source, check_evidence: { scope, requests: [request] } }] },
    artifacts: [{
      id, format: 'oscal_json', origin: 'publisher_exact', artifact_url: url,
      sha256: request.sha256, byte_length: request.byte_length, record_count: 115,
      retrieved_at: request.checked_at.slice(0, 10),
      metadata: { retained_source_reconciliation: { accepted_receipt: { source_id: source, scope, request: structuredClone(request) } } },
    }],
  };
  const original = { generated_at: previous.checked_at, results: [previous] };
  const downloaded = { ...previous, url, sha256: request.sha256, byte_length: request.byte_length, checked_at: request.checked_at };
  const fresh = { generated_at: request.checked_at, results: [downloaded] };
  assert.deepEqual(reconcileRetainedHydrationEvidence(structuredClone(fresh), registry), fresh);
  assert.doesNotThrow(() => admittedOscalArtifacts(registry, fresh));
  assert.throws(() => admittedOscalArtifacts(registry, original), /evidence mismatch/);
  const beforeChecks = structuredClone(registry.freshness);
  const projected = reconcileRetainedHydrationEvidence(structuredClone(original), registry);
  const entry = projected.results[0];
  const artifact = registry.artifacts.find((row) => row.id === entry.id);
  const proof = artifact.metadata.retained_source_reconciliation.accepted_receipt;
  assert.equal(entry.sha256, artifact.sha256);
  assert.equal(entry.byte_length, artifact.byte_length);
  assert.equal(entry.url, artifact.artifact_url);
  assert.equal(entry.http, 'retained-hash-native-verified');
  assert.equal(entry.publisher_bytes_retrieved, false);
  assert.equal(entry.checked_at, proof.request.checked_at);
  assert.equal(projected.generated_at, original.generated_at);
  assert.deepEqual(entry.prior_attestation, previous);
  assert.deepEqual(registry.freshness, beforeChecks);
  assert.deepEqual(reconcileRetainedHydrationEvidence(structuredClone(projected), registry), projected);
  assert.doesNotThrow(() => admittedOscalArtifacts({ ...registry, artifacts: [artifact] }, projected));
  const missing = structuredClone(registry);
  delete missing.artifacts.find((row) => row.id === artifact.id).metadata.retained_source_reconciliation.accepted_receipt;
  assert.deepEqual(reconcileRetainedHydrationEvidence(structuredClone(original), missing), original);
  assert.throws(() => admittedOscalArtifacts({ ...missing, artifacts: missing.artifacts.filter((row) => row.id === artifact.id) }, projected), /evidence mismatch/);
  const wrong = structuredClone(registry);
  wrong.artifacts.find((row) => row.id === artifact.id).metadata.retained_source_reconciliation.accepted_receipt.request.sha256 = `sha256:${'0'.repeat(64)}`;
  assert.deepEqual(reconcileRetainedHydrationEvidence(structuredClone(original), wrong), original);
  assert.throws(() => admittedOscalArtifacts({ ...wrong, artifacts: wrong.artifacts.filter((row) => row.id === artifact.id) }, projected), /evidence mismatch/);
  const failed = { ...original, results: [{ ...previous, status: 'ERROR' }] };
  assert.deepEqual(reconcileRetainedHydrationEvidence(structuredClone(failed), registry), failed);
});

test('all admitted OSCAL catalogs and baseline profiles retain their own exact native input tuple', () => {
  const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
  const registry = read('data/source-registry.json');
  const inputs = admittedOscalArtifactInputs(registry, read);
  const csfInput = csfCatalog.publisher_inventory.context_artifacts.find((input) => input.source_url.endsWith('/NIST_CSF_v2.0_catalog.json'));
  assert.equal(inputs.get('artifact-nist-csf-2').sha256, csfInput.source_sha256);
  const parents = ['nist-800-53', 'nist-800-53b-baselines', 'nist-800-172-rev3', 'nist-800-171-oscal-mappings', 'nist-ssdf', 'nist-csf-2'];
  const expected = registry.artifacts.filter((artifact) => artifact.format === 'oscal_json' && parents.includes(artifact.publication_source_id));
  assert.deepEqual([...inputs.keys()].sort(), expected.map((artifact) => artifact.id).sort());
  for (const artifact of expected) {
    const input = inputs.get(artifact.id);
    assert.equal(artifact.artifact_url, input.url, artifact.id);
    assert.equal(artifact.sha256, input.sha256, artifact.id);
    assert.equal(artifact.byte_length, input.byte_length, artifact.id);
    assert.equal(artifact.version, input.publisher_version, artifact.id);
  }
  assert.equal(registry.artifacts.find((artifact) => artifact.id === 'artifact-nist-csf-2').source_role, 'reconciliation');
  assert.equal(registry.catalog_source_bundles.find((bundle) => bundle.catalog_id === 'csf-2').primary_artifact_ids.includes('artifact-nist-csf-2'), false);
  const foreign = admittedOscalArtifactInputs(registry, (path) => {
    const value = read(path);
    if (path === 'data/requirements-800-172.json') value.publisher_inventory.source_url = value.publisher_inventory.source_url.replace('raw.githubusercontent.com', 'example.com');
    return value;
  });
  assert.equal(foreign.has('artifact-nist-800-172-rev3'), false);
  const wrongBaseline = admittedOscalArtifactInputs(registry, (path) => {
    const value = read(path);
    if (path === 'data/nist-800-53b-profile-manifest.json') value.catalog.sha256 = `sha256:${'0'.repeat(64)}`;
    return value;
  });
  assert.equal([...wrongBaseline.keys()].some((id) => /-profile$/.test(id)), false);
});

test('accepted catalog wire receipts repair held artifact drift without advancing checks or regulation section counts', () => {
  const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
  const registry = read('data/source-registry.json');
  const catalog = read('data/fedramp-2026-catalog.json');
  const requirements = new Map([
    ['nist-800-172-rev3', read('data/requirements-800-172.json')],
  ]);
  const artifact = registry.artifacts.find((entry) => entry.id === 'artifact-fedramp-2026-rules');
  // Simulate drift and a matching receipt as a pair. A stored receipt for
  // another edition must never be taken as proof for the catalog under test.
  const inventory = catalog.publisher_inventory;
  const check = registry.freshness.sources.find((entry) => entry.source_id === 'fedramp-2026-rules');
  const request = {
    url: inventory.source_url, resolved_url: inventory.source_url, http: 200,
    checked_at: `${runDate}T14:32:01.000Z`, validation: 'revalidated',
    sha256: inventory.source_sha256, byte_length: inventory.source_byte_length,
  };
  check.check_evidence = { scope: 'publisher_artifact_retrieval', requests: [request] };
  const differentDigest = `sha256:${createHash('sha256').update('different accepted input').digest('hex')}`;
  artifact.sha256 = inventory.source_sha256;
  artifact.byte_length = inventory.source_byte_length;
  artifact.version = `older-${inventory.publisher_version}`;
  artifact.retrieved_at = previousImportDate;
  delete artifact.metadata?.retained_source_reconciliation;
  const oldTuple = structuredClone(artifact);
  const checks = structuredClone(registry.freshness);
  const regulationCounts = registry.artifacts.filter((entry) => ['artifact-dod-cmmc-rule', 'artifact-isoo-cui-regulation'].includes(entry.id)).map((entry) => [entry.id, entry.record_count]);
  const result = migrateSourceRegistryDocument(registry, catalog, new Map(), requirements);
  const accepted = result.artifacts.find((entry) => entry.id === artifact.id);
  assert.equal(accepted.sha256, catalog.publisher_inventory.source_sha256);
  assert.equal(accepted.byte_length, catalog.publisher_inventory.source_byte_length);
  assert.equal(accepted.version, catalog.publisher_inventory.publisher_version);
  assert.deepEqual(accepted.metadata.retained_source_reconciliation.accepted_receipt.request, request);
  assert.equal(accepted.retrieved_at, request.checked_at.slice(0, 10));
  assert.equal(accepted.metadata.retained_source_reconciliation.previous_registry_tuple.sha256, oldTuple.sha256);
  assert.deepEqual(result.freshness, checks);
  assert.deepEqual(result.artifacts.filter((entry) => regulationCounts.some(([id]) => id === entry.id)).map((entry) => [entry.id, entry.record_count]), regulationCounts);
  for (const [id, document] of requirements) {
    assert.equal(result.publications.find((entry) => entry.id === id).version, document.publisher_inventory.publisher_version);
    const legacy = result.sources.find((entry) => entry.id === id);
    if (legacy) assert.equal(legacy.version, document.publisher_inventory.publisher_version);
  }
  assert.deepEqual(migrateSourceRegistryDocument(structuredClone(result), catalog, new Map(), requirements), result);
  for (const requests of [[], [{ ...request, sha256: differentDigest }], [{ ...request, byte_length: request.byte_length + 1 }]]) {
    const missing = structuredClone(registry);
    Object.assign(missing.artifacts.find((entry) => entry.id === artifact.id), structuredClone(oldTuple));
    missing.freshness.sources.find((entry) => entry.source_id === 'fedramp-2026-rules').check_evidence.requests = requests;
    const unchanged = migrateSourceRegistryDocument(missing, catalog, new Map(), requirements).artifacts.find((entry) => entry.id === artifact.id);
    assert.equal(unchanged.sha256, oldTuple.sha256);
    assert.equal(unchanged.version, oldTuple.version);
    assert.equal(unchanged.retrieved_at, oldTuple.retrieved_at);
    assert.equal(unchanged.metadata?.retained_source_reconciliation, undefined);
  }
});

test('control-catalog proxy versions cannot overwrite reviewed assessment publication identity', () => {
  const id = 'nist-800-53a-assessment-procedures';
  const reviewed = { id, version: 'Revision 5, Release 5.2.0', retrieved_at: previousImportDate };
  const document = [{ source_version: '5.3.0', records: [{ id: 'AC-1' }] }];
  const registry = {
    publications: [{ ...reviewed }], sources: [{ ...reviewed }],
    artifacts: [{ id: 'procedure-artifact', publication_source_id: id, version: '5.2.0', retrieved_at: previousImportDate }],
    freshness: { sources: [{ source_id: id, sync_model: 'auto_synced', hash: artifactHash([]), last_checked: null }] },
  };
  reconcileFreshness(registry, new Map([[id, document]]), runDate);
  assert.deepEqual(registry.publications[0], reviewed);
  assert.deepEqual(registry.sources[0], reviewed);
  assert.equal(registry.artifacts[0].version, '5.2.0');
  assert.equal(registry.artifacts[0].retrieved_at, previousImportDate);
  assert.equal(registry.freshness.sources[0].hash, artifactHash(document));
  assert.equal(registry.freshness.sources[0].last_imported, runDate);
  assert.equal(registry.freshness.sources[0].last_checked, null);
});

test('baseline publication labels retain revision context while native artifact releases advance', () => {
  const id = 'nist-800-53b-baselines';
  const registry = {
    publications: [{ id, version: 'Revision 5, Release 5.2.0' }],
    sources: [{ id, version: 'Revision 5, Release 5.2.0' }],
    artifacts: [{ id: 'baseline-profile', publication_source_id: id, version: '5.2.0' }],
    freshness: { sources: [{ source_id: id, sync_model: 'auto_synced', hash: artifactHash([]), last_checked: null }] },
  };
  reconcileFreshness(registry, new Map([[id, [{ records: [{ id: 'LOW', source: { version: '5.3.0' } }] }]]]), runDate);
  assert.equal(registry.publications[0].version, 'Revision 5, Release 5.3.0');
  assert.equal(registry.sources[0].version, 'Revision 5, Release 5.3.0');
  assert.equal(registry.artifacts[0].version, '5.3.0');
  assert.equal(registry.freshness.sources[0].last_imported, runDate);
  assert.equal(registry.freshness.sources[0].last_checked, null);
});

test('quarantine preserves last checked while hashing accepted shared-source changes', () => {
  const document = [{ records: [{ id: 'accepted' }] }];
  const registry = {
    sources: [], publications: [],
    artifacts: [{ id: 'artifact', publication_source_id: 'shared' }],
    quarantine: [{ id: 'artifact', disposition: 'retained_last_good' }],
    freshness: { sources: [{ source_id: 'shared', sync_model: 'auto_synced',
      hash: artifactHash([]), last_checked: previousImportDate, last_imported: previousImportDate }] },
  };
  reconcileFreshness(registry, new Map([['shared', document]]), runDate);
  const state = registry.freshness.sources[0];
  assert.equal(state.last_checked, previousImportDate);
  assert.equal(state.last_imported, runDate);
  assert.equal(state.hash, artifactHash(document));
  reconcileFreshness(registry, new Map([['shared', document]]), '2026-09-10');
  assert.equal(state.last_imported, runDate);
  assert.equal(state.last_checked, previousImportDate);
});

function fixture(changed) {
  const catalogs = new Map(sourceIds.map((id) => [id, {
    source_version: 'test-version',
    snapshot_date: '2026-08-20',
    checksum: `sha256:${createHash('sha256').update(id).digest('hex')}`,
    records: [{ id }],
  }]));
  // Reconciliation hashes normalized document arrays, not publisher checksums.
  const documents = new Map([...catalogs].map(([id, catalog]) => [id, [catalog]]));
  const registry = {
    publications: sourceIds.map((id) => ({ id })),
    artifacts: [], sources: [], catalog_source_bundles: [],
    freshness: { sources: sourceIds.map((source_id) => ({
      source_id,
      sync_model: 'auto_synced',
      hash: artifactHash(changed ? [] : documents.get(source_id)),
      last_checked: previousImportDate,
      last_imported: previousImportDate,
    })) },
  };
  reconcileFreshness(registry, documents, runDate, new Map(sourceIds.map((id) => [id, {
    scope: 'publisher_artifact_retrieval', checked_at: `${runDate}T12:00:00Z`, requests: [],
  }])));
  return { registry, catalogs };
}

for (const changed of [false, true]) {
  test(`profile migration preserves reconciled MITRE freshness for ${changed ? 'changed' : 'unchanged'} content`, () => {
    const { registry, catalogs } = fixture(changed);
    const reconciled = structuredClone(registry.freshness);
    const migrated = migrateSourceRegistryDocument(registry, {}, catalogs);
    assert.deepEqual(migrated.freshness, reconciled);
    for (const source of migrated.freshness.sources) {
      assert.equal(source.last_checked, runDate);
      assert.equal(source.last_imported, changed ? runDate : previousImportDate);
      assert.notEqual(source.hash, catalogs.get(source.source_id).checksum);
    }
    // Exercise the real identity migration as well as preservation.
    assert.equal(migrated.publications[0].version, 'test-version');
    assert.equal(migrated.publications[0].entity_kind, 'publication');
  });
}

test('ownership regression assertion rejects the former publisher-checksum and snapshot-date overwrite', () => {
  const { registry, catalogs } = fixture(false);
  const reconciled = structuredClone(registry.freshness);
  const migrated = migrateSourceRegistryDocument(registry, {}, catalogs);
  for (const freshness of migrated.freshness.sources) {
    const catalog = catalogs.get(freshness.source_id);
    freshness.hash = catalog.checksum;
    freshness.last_imported = catalog.snapshot_date;
    freshness.last_checked = catalog.snapshot_date;
  }
  assert.throws(() => assert.deepEqual(migrated.freshness, reconciled), {
    code: 'ERR_ASSERTION',
  });
});

test('profile migration preserves synchronized catalog inventory contracts', () => {
  const fedrampExpected = {
    basis: 'publisher inventory', evidence_class: 'publisher_inventory_or_reviewed_snapshot',
    evidence_locator: 'data/generated/catalog-source-inventory.json#catalogs.fedramp-2026.discovered_records',
    imported_evidence_locator: 'data/generated/catalog-source-inventory.json#catalogs.fedramp-2026.normalized_records', exclusions: [],
  };
  const iotExpected = {
    basis: 'publisher mapping inventory', evidence_class: 'publisher_mapping_inventory',
    evidence_locator: 'data/curated/nist-structured-catalogs/source-manifest.json#reconciliation.iot.records',
    imported_evidence_locator: 'data/generated/catalog-source-inventory.json#catalogs.nist-iot-cybersecurity.normalized_records', exclusions: [],
  };
  const registry = {
    publications: [], artifacts: [], sources: [], freshness: { sources: [] },
    catalog_source_bundles: [
      { catalog_id: 'fedramp-2026', expected_inventory: fedrampExpected },
      { catalog_id: 'nist-iot-cybersecurity', expected_inventory: iotExpected },
    ],
  };
  const migrated = migrateSourceRegistryDocument(registry, {}, new Map());
  assert.deepEqual(
    migrated.catalog_source_bundles.find(({ catalog_id }) => catalog_id === 'fedramp-2026').expected_inventory,
    fedrampExpected,
  );
  assert.deepEqual(
    migrated.catalog_source_bundles.find(({ catalog_id }) => catalog_id === 'nist-iot-cybersecurity').expected_inventory,
    iotExpected,
  );
});


const directDownloadIds = ['disa-cci-list', 'disa-cci-nist-references', 'mitre-d3fend-mappings'];
const admittedArtifacts = JSON.parse(readFileSync('data/source-registry.json', 'utf8')).artifacts;
const currentDownloads = ['artifact-disa-cci-list', 'artifact-disa-cci-list', 'artifact-mitre-d3fend-mappings']
  .map(id => admittedArtifacts.find(artifact => artifact.id === id).artifact_url);

test('the refresh commits a matching receipt on the first build, including an equal-size publisher edit', () => {
  const id = 'fedramp-2026-rules';
  const url = 'https://example.test/rules.json';
  const scope = 'publisher_artifact_retrieval';
  const receipt = (text, day) => ({ url, http: 200, checked_at: `${day}T08:00:00Z`,
    sha256: `sha256:${createHash('sha256').update(text).digest('hex')}`, byte_length: Buffer.byteLength(text) });
  const old = receipt('{"rule":"A"}', '2026-01-02');
  const current = receipt('{"rule":"B"}', '2026-01-03');
  const check = request => ({ scope, checked_at: request.checked_at, requests: [request] });
  const catalog = { source_version: '2', publisher_inventory: { source_url: url, source_sha256: current.sha256,
    source_byte_length: current.byte_length, publisher_version: '2', imported_count: 1 }, records: [{ id: 'rule', text: 'B' }] };
  const history = { sha256: old.sha256, byte_length: old.byte_length, version: '1', retrieved_at: '2026-01-02' };
  const registry = { publications: [{ id, version: '1' }], sources: [], catalog_source_bundles: [],
    freshness: { sources: [{ source_id: id, sync_model: 'auto_synced', last_checked: '2026-01-02', check_evidence: check(old) }] },
    artifacts: [{ id: `artifact-${id}`, publication_source_id: id, source_role: 'primary_data', artifact_url: url,
      sha256: current.sha256, byte_length: current.byte_length, version: '2',
      metadata: { retained_source_reconciliation: { previous_registry_tuple: history,
        accepted_receipt: { source_id: id, scope, request: old } } } }] };
  const migrate = doc => migrateSourceRegistryDocument(doc, catalog, new Map());
  for (const task of INGESTION_TASKS) {
    if (task.id === 'reconcile-freshness') {
      reconcileFreshness(registry, new Map([[id, [catalog]]]), '2026-01-03', new Map([[id, check(current)]]));
    }
    if (task.id === 'migrate-source-truth-profiles') migrate(registry);
  }
  const evidence = registry.artifacts[0].metadata.retained_source_reconciliation;
  assert.deepEqual(evidence.accepted_receipt.request, current);
  assert.deepEqual(evidence.previous_registry_tuple, history);
  assert.equal(registry.freshness.sources[0].last_checked, '2026-01-03');
  assert.deepEqual(migrate(structuredClone(registry)), registry);
});

test('direct-download publications follow exact admitted artifacts without changing historical evidence or separate browse pages', () => {
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const before = structuredClone(registry);
  const fedramp = JSON.parse(readFileSync('data/fedramp-2026-catalog.json', 'utf8'));
  for (const id of directDownloadIds) {
    const publication = registry.publications.find(row => row.id === id);
    publication.artifact_url = 'https://example.test/obsolete-file';
    publication.catalog_browse_url = 'https://example.test/obsolete-file';
  }
  const migrated = migrateSourceRegistryDocument(registry, fedramp, new Map());
  for (const [index, id] of directDownloadIds.entries()) {
    const publication = migrated.publications.find(row => row.id === id);
    assert.equal(publication.artifact_url, currentDownloads[index]);
    assert.equal(publication.catalog_browse_url, currentDownloads[index]);
    const actual = before.publications.find(row => row.id === id);
    assert.equal(actual.artifact_url, currentDownloads[index], 'canonical data must materialize the corrected download');
    assert.equal(actual.catalog_browse_url, currentDownloads[index]);
  }
  for (const publication of before.publications.filter(row => !directDownloadIds.includes(row.id))) {
    assert.equal(migrated.publications.find(row => row.id === publication.id).catalog_browse_url, publication.catalog_browse_url);
  }
  assert.deepEqual(migrated.freshness, before.freshness);
  assert.deepEqual(migrated.quarantine, before.quarantine);
  assert.deepEqual(migrated.artifacts, before.artifacts);
  assert.deepEqual(migrated.sources, before.sources);
  const loaded = loadSourceRegistry(migrated);
  for (const [index, id] of directDownloadIds.entries()) {
    assert.equal(loaded.byId.get(id).artifact_url, currentDownloads[index], 'canonical publication wins over legacy source metadata');
    assert.equal(loaded.byId.get(id).catalog_browse_url, currentDownloads[index]);
  }
  assert.deepEqual(migrateSourceRegistryDocument(structuredClone(migrated), fedramp, new Map()), migrated);
});

test('direct-download reconciliation retains old editions and fails closed on unproven or conflicting artifacts', () => {
  const fixture = () => ({ publications: [{id: 'mitre-d3fend-mappings', version: '1.5.0', artifact_url: 'https://example.test/retained', catalog_browse_url: 'https://example.test/retained'}],
    artifacts: [{id: 'artifact-mitre-d3fend-mappings', publication_source_id: 'mitre-d3fend-mappings', version: '1.5.0', artifact_url: 'https://d3fend.mitre.org/ontologies/d3fend/1.5.0/d3fend-full-mappings.json', byte_length: 12, sha256: `sha256:${createHash('sha256').update('test fixture').digest('hex')}`}], sources: [], catalog_source_bundles: [] });
  for (const version of ['1.5.0', '1.6.0']) {
    const registry = fixture();
    registry.publications[0].version = version;
    registry.artifacts[0].version = version;
    registry.artifacts[0].artifact_url = `https://d3fend.mitre.org/ontologies/d3fend/${version}/d3fend-full-mappings.json`;
    const retained = migrateSourceRegistryDocument(registry, {}, new Map());
    assert.equal(retained.publications[0].artifact_url, retained.artifacts[0].artifact_url);
    assert.equal(retained.publications[0].catalog_browse_url, retained.artifacts[0].artifact_url);
  }
  for (const change of [
    registry => { registry.artifacts = []; },
    registry => { registry.artifacts.push(structuredClone(registry.artifacts[0])); },
    registry => { registry.artifacts[0].sha256 = null; },
    registry => { registry.artifacts[0].byte_length = 0; },
    registry => { registry.artifacts[0].version = '1.6.0'; },
    registry => { registry.artifacts[0].publication_source_id = 'other-publication'; },
  ]) {
    const registry = fixture(); change(registry);
    const result = migrateSourceRegistryDocument(registry, {}, new Map());
    assert.equal(result.publications[0].artifact_url, 'https://example.test/retained');
    assert.equal(result.publications[0].catalog_browse_url, 'https://example.test/retained');
  }
});


test('reviewed CIO relocation fixes canonical and legacy reader pointers without advancing checks', () => {
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const recovered = registry.artifacts.filter(row => row.metadata?.source_recovery?.status === 'verified_relocation');
  const before = structuredClone(registry);
  for (const artifact of recovered) {
    artifact.artifact_url = artifact.metadata.source_recovery.prior_url;
    const publication = registry.publications.find(row => row.id === artifact.publication_source_id);
    publication.artifact_url = artifact.artifact_url;
    publication.catalog_browse_url = artifact.artifact_url;
  }
  const retainedStrategy = recovered.find(row => row.id === 'artifact-dod-zt-strategy');
  const priorAuthority = registry.publications.find(row => row.id === 'authority-dod-zt-strategy');
  priorAuthority.artifact_url = retainedStrategy.metadata.source_recovery.prior_url;
  priorAuthority.catalog_browse_url = new URL('/Library/', priorAuthority.artifact_url).href;
  delete priorAuthority.metadata.source_recovery;
  const fedramp = JSON.parse(readFileSync('data/fedramp-2026-catalog.json', 'utf8'));
  const migrated = migrateSourceRegistryDocument(registry, fedramp, new Map());
  for (const artifact of recovered) {
    const accepted = artifact.metadata.source_recovery.accepted_url;
    assert.equal(migrated.artifacts.find(row => row.id === artifact.id).artifact_url, accepted);
    const publication = migrated.publications.find(row => row.id === artifact.publication_source_id);
    assert.equal(publication.artifact_url, accepted);
    assert.equal(publication.catalog_browse_url, accepted);
    for (const kind of ['artifacts', 'publications', 'sources']) {
      const old = before[kind].find(row => row.id === (kind === 'artifacts' ? artifact.id : artifact.publication_source_id));
      const current = migrated[kind].find(row => row.id === old?.id);
      if (!old) continue;
      assert.equal(current.retrieved_at, old.retrieved_at);
      assert.equal(current.checked_at, old.checked_at);
      assert.equal(current.sha256, old.sha256);
      assert.equal(current.checksum, old.checksum);
    }
  }
  const strategy = recovered.find(row => row.id === 'artifact-dod-zt-strategy');
  const originalAuthority = before.publications.find(row => row.id === 'authority-dod-zt-strategy');
  const authority = migrated.publications.find(row => row.id === originalAuthority.id);
  assert.equal(authority.artifact_url, strategy.metadata.source_recovery.accepted_url);
  assert.equal(authority.catalog_browse_url, strategy.metadata.source_recovery.inventory_url);
  for (const field of ['id', 'version', 'retrieved_at', 'checked_at', 'sha256', 'checksum'])
    assert.equal(authority[field], originalAuthority[field], `authority ${field} stays distinct`);
  assert.deepEqual(authority.metadata.source_recovery, strategy.metadata.source_recovery);
  for (const damage of [
    row => { row.version = 'different edition'; },
    row => { row.artifact_url = 'https://example.test/other.pdf'; },
    row => { row.metadata.authority_node_id = 'authority:OTHER'; },
    (row, artifact) => { artifact.sha256 = 'sha256:' + '0'.repeat(64); },
  ]) {
    const candidate = structuredClone(before);
    const row = candidate.publications.find(row => row.id === originalAuthority.id);
    const artifact = candidate.artifacts.find(row => row.id === strategy.id);
    row.artifact_url = artifact.metadata.source_recovery.prior_url;
    row.catalog_browse_url = new URL('/Library/', row.artifact_url).href;
    delete row.metadata.source_recovery;
    damage(row, artifact);
    const original = structuredClone(row);
    const result = migrateSourceRegistryDocument(candidate, fedramp, new Map());
    assert.deepEqual(result.publications.find(row => row.id === original.id), original, 'unbound authority pointers remain unchanged');
  }
  const separateBrowse = structuredClone(before);
  separateBrowse.publications.find(row => row.id === originalAuthority.id).catalog_browse_url = 'https://example.test/authority-context';
  assert.equal(migrateSourceRegistryDocument(separateBrowse, fedramp, new Map()).publications.find(row => row.id === originalAuthority.id).catalog_browse_url, 'https://example.test/authority-context');
  assert.deepEqual(migrated.freshness, before.freshness);
  assert.deepEqual(migrateSourceRegistryDocument(structuredClone(migrated), fedramp, new Map()), migrated);
});

test('Final OLIR publication and source pointers follow their own admitted workbook without promoting genuine drafts', () => {
  const registry = JSON.parse(readFileSync("data/source-registry.json", "utf8"));
  const ids = ['nist-olir-csf2-to-sp800-171', 'nist-olir-csf2-to-sp800-53'];
  const original = structuredClone(registry);
  const result = migrateSourceRegistryDocument(registry, {}, new Map());
  for (const id of ids) {
    const artifact = result.artifacts.find(row => row.id === `artifact-${id}`);
    for (const kind of ['sources', 'publications']) {
      const row = result[kind].find(item => item.id === id);
      assert.equal(row.lifecycle_status, 'active');
      assert.equal(row.artifact_url, artifact.artifact_url);
      assert.equal(row.version, artifact.version);
      assert.equal(row.retrieved_at, artifact.retrieved_at);
      assert.deepEqual(result.freshness, original.freshness);
      if (kind === 'sources') assert.equal(row.checksum, artifact.sha256);
      else assert.equal(row.catalog_browse_url, artifact.artifact_url);
    }
  }
  for (const artifact of result.artifacts.filter(row => row.id.includes('iot-') && row.id.includes('-draft'))) {
    assert.equal(artifact.lifecycle_status, 'draft');
  }
  assert.deepEqual(migrateSourceRegistryDocument(structuredClone(result), {}, new Map()), result);
  const missing = structuredClone(original);
  missing.artifacts = missing.artifacts.filter(row => row.id !== `artifact-${ids[0]}`);
  assert.deepEqual(migrateSourceRegistryDocument(missing, {}, new Map()).publications.find(row => row.id === ids[0]),
    original.publications.find(row => row.id === ids[0]));
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { migrateSourceRegistryDocument } from '../scripts/migrate-source-truth-profiles.mjs';
import { loadSourceRegistry } from '../tools/validators/source-registry.mjs';
import { artifactHash, reconcileFreshness } from '../scripts/reconcile-source-freshness.mjs';

const sourceIds = [
  'mitre-attack-enterprise', 'mitre-attack-ics',
  'mitre-d3fend-ontology', 'mitre-d3fend-mappings',
];
const runDate = '2026-09-09';
const previousImportDate = '2026-09-01';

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
  assert.deepEqual(migrated.freshness, before.freshness);
  assert.deepEqual(migrateSourceRegistryDocument(structuredClone(migrated), fedramp, new Map()), migrated);
});

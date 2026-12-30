import { projectNativeCatalogRecord } from '../tools/importers/framework-adapters.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  activityNodeId,
  capabilityNodeId,
  extractDodZeroTrust,
  extractOverlayRelationships,
  normalizeControlId,
  parseActivitiesFromFragments,
  parseCapabilitiesFromFragments,
  parseOtActivitiesFromFragments,
} from '../tools/importers/dod-zt-extract.mjs';
import { buildDodZeroTrustCatalog } from '../tools/importers/framework-adapters.mjs';
import { dodCapabilityParents } from '../scripts/lib/dod-zt-parents.mjs';
import { readNativeInventory } from '../scripts/build-catalog-source-inventory.mjs';

const native = readNativeInventory(process.cwd(), 'dod-zt').record_ids;
const capabilityIds = native.filter(id => id.startsWith('CAP-')).sort();
const enterpriseIds = native.filter(id => id.startsWith('ACT-') && !id.endsWith('-OT')).sort();
const otIds = native.filter(id => id.startsWith('ACT-') && id.endsWith('-OT')).sort();
const documentIds = native.filter(id => id.startsWith('DOC-')).sort();

// The captured publication determines the source references. Which of those
// references can be published also depends on the current control catalog.
function overlaySelection() {
  const capture = JSON.parse(readFileSync('data/curated/dod-zt/source-fragments/overlays.json', 'utf8'));
  const { records } = JSON.parse(readFileSync('data/controls-800-53.json', 'utf8'));
  const ids = new Set(records.map(row => row.id));
  const text = capture.pages.map(page => page.text).join('\n');
  const raw = extractOverlayRelationships(text);
  const linked = [], rejected = [...raw.rejected_references];
  for (const row of raw.relationships) {
    const controlId = row.source_id.replace(/\((\d+)\)$/, '.$1');
    (ids.has(controlId) || ids.has(row.source_id) ? linked : rejected).push(row);
  }
  return { linked, rejected, raw };
}
const pairIds = rows => rows.map(row => `${row.source_id}:${row.target_id}`).sort();


test('capabilities and activities resolve to the named RA pillar regardless of document order', () => {
  const { records } = JSON.parse(readFileSync('data/dod-zt.json', 'utf8'));
  const parents = dodCapabilityParents(records);
  const expected = ['User', 'Device', 'Applications and Workload', 'Data',
    'Network and Environment', 'Automation and Orchestration', 'Visibility and Analytics'];
  assert.ok(capabilityIds.length);
  assert.deepEqual([...parents.keys()].sort(), capabilityIds);
  assert.deepEqual(parents, dodCapabilityParents([...records].reverse()));
  for (const [id, parent] of parents) {
    assert.equal(records.find((r) => r.id === parent)?.title, expected[Number(id.split('-')[1]) - 1], id);
  }
  for (const activity of records.filter((r) => r.type === 'zt_activity')) {
    assert.ok(parents.has(activity.metadata.capability_id), activity.id);
  }
  const app = records.find((r) => r.id === 'PILLAR-4');
  assert.equal(parents.get('CAP-3-1'), app.id);
  assert.throws(() => dodCapabilityParents(records.filter((r) => r !== app)), /Unknown DoD/);
  assert.throws(() => dodCapabilityParents([...records, { ...app, id: 'duplicate' }]), /Ambiguous DoD/);
});

test('normalizeControlId preserves NIST 800-53 Rev 5 identifiers', () => {
  assert.equal(normalizeControlId('AC-2'), 'AC-2');
  assert.equal(normalizeControlId('AC-2(7)'), 'AC-2(7)');
  assert.equal(normalizeControlId('IA-5(1)'), 'IA-5(1)');
  assert.equal(normalizeControlId('bad'), null);
});

test('capabilityNodeId maps dotted capability ids to graph ids', () => {
  assert.equal(capabilityNodeId('1.1'), 'CAP-1-1');
  assert.equal(capabilityNodeId('7.6'), 'CAP-7-6');
});

test('extractOverlayRelationships parses control to capability mappings from overlay text', () => {
  const sample = `
Capability 1.1: User Inventory
AC-2 Account Management X
AC-2(7) Privileged User Accounts X
IA-2 Identification and Authentication X

Capability 1.2: Conditional User Access
AC-3 Access Enforcement X
AC-2 Account Management X
`;
  const { relationships } = extractOverlayRelationships(sample);
  assert.ok(relationships.some((entry) =>
    entry.source_id === 'AC-2'
    && entry.target_id === 'CAP-1-1'
    && entry.relationship_type === 'supports'));
  assert.ok(relationships.some((entry) =>
    entry.source_id === 'AC-3'
    && entry.target_id === 'CAP-1-2'));
  assert.equal(new Set(relationships.map((entry) => `${entry.source_id}:${entry.target_id}`)).size, relationships.length);
});

test('extractOverlayRelationships rejects figure labels and invalid control tokens', () => {
  const validControlIds = new Set(['AC-2', 'SC-16']);
  const sample = `Capability 2.7: Endpoint Detection\nFigure EC-1\nAC-2 Account Management\nSAC-16(3) typo\nSC-16 Security Attributes`;
  const result = extractOverlayRelationships(sample, 'dod-zt-overlays-2024', validControlIds);
  assert.deepEqual(result.relationships.map((entry) => entry.source_id), ['AC-2', 'SC-16']);
  assert.deepEqual(result.rejected_references.map((entry) => entry.source_id), ['EC-1', 'SAC-16(3)']);
});

test('authoritative table fragments reconcile every DoD capability and activity', () => {
  const capabilitiesSource = JSON.parse(readFileSync('data/curated/dod-zt/source-fragments/capabilities.json', 'utf8'));
  const otSource = JSON.parse(readFileSync('data/curated/dod-zt/source-fragments/ot.json', 'utf8'));
  const capabilities = parseCapabilitiesFromFragments(capabilitiesSource);
  const enterprise = parseActivitiesFromFragments(capabilitiesSource);
  const operationalTechnology = parseOtActivitiesFromFragments(otSource);

  assert.ok(enterpriseIds.length && otIds.length);
  assert.deepEqual(capabilities.map(row => capabilityNodeId(row.id)).sort(), capabilityIds);
  assert.deepEqual(enterprise.map(row => activityNodeId(row.id)).sort(), enterpriseIds);
  assert.deepEqual(operationalTechnology.map(row => activityNodeId(row.id)).sort(), otIds);
  assert.ok([...capabilities, ...enterprise, ...operationalTechnology].every((entry) => entry.source_fragments.length > 0));
  assert.ok(operationalTechnology.every((entry) => entry.operational_technology === true));
});

test('DoD extraction is fail-closed and contains no synthetic records', async () => {
  const result = await extractDodZeroTrust();
  const manifest = JSON.parse(readFileSync('data/curated/dod-zt/source-manifest.json', 'utf8'));
  const taxonomy = JSON.parse(readFileSync('data/curated/dod-zt/taxonomy.json', 'utf8'));
  const { linked, rejected } = overlaySelection();
  assert.equal(result.documents_extracted, manifest.documents.length);
  assert.equal(result.pages_extracted, manifest.documents.reduce((sum, row) => sum + row.pages, 0));
  assert.equal(result.capabilities, capabilityIds.length);
  assert.equal(result.enterprise_activities, enterpriseIds.length);
  assert.equal(result.operational_technology_activities, otIds.length);
  assert.equal(result.synthetic_records, 0);
  assert.equal(result.parser_failures, 0);
  assert.equal(result.overlay_relationships_discovered, linked.length + rejected.length);
  assert.equal(result.overlay_relationships_published, linked.length);
  assert.equal(result.overlay_relationships_rejected, rejected.length);

  assert.equal(manifest.reconciliation.atlas_documents, documentIds.length);
  assert.equal(manifest.reconciliation.supporting_documents,
    manifest.documents.filter(row => row.atlas_role === 'supporting_resource').length);
  assert.equal(manifest.reconciliation.atlas_records_expected, native.length);
  assert.ok(manifest.documents.every((document) => document.byte_length > 0 && document.retrieved_at));
  assert.ok(taxonomy.documents.every((document) => document.description && document.document_sections.length > 0));
  assert.ok(taxonomy.documents.every((document) => document.description_source_fragments.length > 0));

  const catalog = buildDodZeroTrustCatalog('2026-08-12', 'data/curated/dod-zt');
  assert.equal(catalog.record_count, native.length);
  assert.deepEqual(catalog.records.map(row => row.id).sort(), [...native].sort());
  assert.deepEqual(catalog.records.filter(row => row.type === 'zt_document').map(row => row.id).sort(), documentIds);
  assert.ok(catalog.records.find((record) => record.id === 'DOC-OVERLAYS')?.metadata?.relationships
    .some((relationship) => relationship.target_id === 'DOC-RA' && relationship.source_locator === 'overlays.pdf#page=2'));
  assert.ok(catalog.records.filter((record) => record.type === 'zt_document')
    .every((record) => record.description !== record.title && record.metadata.document_sections.length > 0));
  assert.ok(!catalog.records.some((record) => record.id === 'DOC-NEWSLETTER-2024-11' || record.id === 'DOC-PLACEMATS'));

  const source = readFileSync('tools/importers/dod-zt-extract.mjs', 'utf8');
  assert.doesNotMatch(source, /fallback/i);
  assert.doesNotMatch(source, /[a-z]:[\\/](?:storage|users)[\\/]/i);
});

function verifyOverlayRegistry(registry) {
  const dodArtifacts = registry.artifacts.filter((artifact) => artifact.id.startsWith('artifact-dod-zt-'));
  const { documents } = JSON.parse(readFileSync('data/curated/dod-zt/source-manifest.json', 'utf8'));
  assert.deepEqual(dodArtifacts.map(row => row.publication_source_id).sort(), documents.map(row => row.source_key).sort());
  const id = 'artifact-dod-zt-overlays-2024';
  const overlay = dodArtifacts.find(artifact => artifact.id === id);
  assert.equal(overlay.lifecycle_status, 'historical');
  assert.equal(overlay.source_role, 'mapping');
  const holds = registry.quarantine.filter(entry => entry.id === id);
  assert.ok(holds.length <= 1, 'a second failure must replace this source’s previous hold');
  if (holds.length) {
    // A failed check must preserve the last admitted publisher capture,
    // never the slightly larger archive or the attempted retrieval date.
    const [hold] = holds;
    assert.equal(hold.refresh_source_id, id);
    assert.equal(hold.task_id, 'hydrate-artifacts');
    assert.equal(hold.disposition, 'retained_last_good');
    assert.ok(hold.reason?.trim());
    assert.ok(Number.isFinite(Date.parse(hold.attempted_at)));
    assert.equal(overlay.metadata.source_recovery.retain_last_good, true);
    assert.equal(overlay.byte_length, 6398712);
    assert.equal(overlay.sha256, 'sha256:196d381b7e74a2dc7b88e7d7705cf64e4389f35019282332b97d5a575f05f3fc');
    const prior = JSON.parse(readFileSync('data/artifact-hydration-manifest.json', 'utf8')).results.find(entry => entry.id === id);
    assert.equal(prior.sha256, overlay.sha256);
    assert.equal(prior.byte_length, overlay.byte_length);
    assert.equal(prior.retrieved_at.slice(0, 10), overlay.retrieved_at);
    const freshness = registry.freshness.sources.find(entry => entry.source_id === overlay.publication_source_id);
    const attempt = hold.attempted_at.slice(0, 10);
    assert.ok(overlay.retrieved_at <= attempt && freshness.last_checked <= attempt && freshness.last_imported <= attempt);
  }
  assert.deepEqual(dodArtifacts.filter(row => row.source_role === 'enrichment').map(row => row.publication_source_id).sort(),
    documents.filter(row => row.atlas_role === 'supporting_resource').map(row => row.source_key).sort());
}

test('DoD source registry distinguishes historical mappings and supporting resources', () => {
  verifyOverlayRegistry(JSON.parse(readFileSync('data/source-registry.json', 'utf8')));
});

test('an overlay hold must keep its verified bytes and receipt', () => {
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const id = 'artifact-dod-zt-overlays-2024';
  const overlay = registry.artifacts.find(row => row.id === id);
  const freshness = registry.freshness.sources.find(row => row.source_id === overlay.publication_source_id);
  // Exercise a failure after the last good receipt, even after a later recovery.
  const latest = [overlay.retrieved_at, freshness.last_checked, freshness.last_imported].sort().at(-1);
  const attempted = new Date(Date.parse(latest) + 86400000).toISOString();
  const hold = {
    id, refresh_source_id: id, task_id: 'hydrate-artifacts',
    disposition: 'retained_last_good', attempted_at: attempted, reason: 'Test retrieval failure',
  };
  registry.quarantine = [hold];
  verifyOverlayRegistry(registry);
  for (const changes of [{ byte_length: overlay.byte_length + 1 }, { sha256: null }, { retrieved_at: attempted.slice(0, 10) }]) {
    const candidate = structuredClone(registry);
    Object.assign(candidate.artifacts.find(row => row.id === id), changes);
    assert.throws(() => verifyOverlayRegistry(candidate), assert.AssertionError);
  }
  assert.throws(() => verifyOverlayRegistry({ ...registry, quarantine: [hold, hold] }), assert.AssertionError);
});

test('committed dod-zt overlay map uses capability graph ids', () => {
  const map = JSON.parse(readFileSync('maps/800-53-to-dod-zt-overlays.json', 'utf8'));
  assert.equal(map.source_key, 'dod-zt-overlays-2024');
  assert.ok(map.relationships.length > 100);
  assert.ok(map.relationships.every((entry) => entry.target_id.startsWith('CAP-')));
  assert.ok(map.relationships.every((entry) => entry.relationship_type === 'supports'));
  const { linked, rejected, raw } = overlaySelection();
  assert.deepEqual(pairIds(map.relationships), pairIds(linked));
  assert.deepEqual(pairIds(map.rejected_references), pairIds(rejected));
  // These are known non-control citations in the retained February 2024
  // edition. A missing current target is a separate reason for exclusion.
  assert.deepEqual(raw.rejected_references.map((entry) => entry.source_id).sort(), [
    'EC-1', 'IA-4(14)', 'NSM-8', 'SA-18(8)', 'SAC-16(3)', 'SC-4(10)', 'SC-4(26)',
  ]);
});


test('native Zero Trust projection separates all activity statements from retained outcomes without rewriting the capture', () => {
  const catalog = JSON.parse(readFileSync('data/dod-zt.json', 'utf8'));
  const activities = JSON.parse(readFileSync('data/curated/dod-zt/activities.json', 'utf8')).records;
  const before = structuredClone(catalog);
  for (const activity of activities) {
    const retained = catalog.records.find(record => record.id === `ACT-${activity.id.replace(/\./g, '-')}`);
    const projected = projectNativeCatalogRecord(retained, 'dod-zt');
    assert.equal(projected.description, activity.description);
    assert.equal(projected.metadata.outcomes, activity.outcomes || null);
    assert.equal(projected.metadata.end_state, activity.end_state || null);
    assert.deepEqual(projectNativeCatalogRecord(projected, 'dod-zt'), projected);
    assert.deepEqual(projected.metadata.source_fragments, retained.metadata.source_fragments);
  }
  assert.deepEqual(catalog, before);
});

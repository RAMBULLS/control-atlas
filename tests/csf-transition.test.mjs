import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readWorkbookInventory, transitionDocument } from '../scripts/lib/artifact-workbooks.mjs';
import { CATALOGS, buildNodes, attachPublishedContextEvidence } from '../scripts/build-framework-data.mjs';
import { loadSourceRegistry } from '../tools/validators/source-registry.mjs';
import { projectCsfTransition } from '../tools/relationship-builders/csf-transition.mjs';
import reviewed from '../data/curated/reference-catalogs/csf-transition.json' with { type: 'json' };

test('CSF transition preserves mixed scopes and explicit unpaired outcomes from the dated publisher fixture', async () => {
  const bytes = readFileSync('tests/fixtures/csf-transition.xlsx');
  const source = { ...reviewed.source, sha256: 'sha256:' + createHash('sha256').update(bytes).digest('hex'), byte_length: bytes.length };
  const fixture = { source, rows: (await readWorkbookInventory(bytes, 'transition')).rows };
  const registered = JSON.parse(readFileSync('data/source-registry.json'));
  const artifact = registered.artifacts.find(row => row.id === source.artifact_id);
  Object.assign(artifact, { sha256: source.sha256, byte_length: source.byte_length, artifact_url: source.url });
  const registry = loadSourceRegistry(registered);
  const native = buildNodes(registry, { catalogs: CATALOGS.filter(([, id]) => ['csf-2', 'nist-csf-1.1'].includes(id)), readCatalog: (path) => JSON.parse(readFileSync(path)) });
  const projection = projectCsfTransition(native.nodes, fixture, registry);
  assert.equal(projection.relationships.length, 185);
  assert.equal(fixture.rows.filter((row) => !row.previous_id).length, 20);
  assert.equal(projection.relationships.filter((row) => /:CATEGORY-|:FUNCTION-/.test(row.current + row.previous)).length, 30);
  assert.equal(projection.contexts.get('csf-2:ID.IM-03').rows.length, 7);
  assert.equal(projection.contexts.get('nist-csf-1.1:RC.CO-2').rows[0].comment, 'No counterpart is listed in this workbook.');
  assert.ok(!projection.contexts.get('nist-csf-1.1:RC.CO-2').rows[0].id);
  const unpaired = ['CATEGORY-DE.DP', 'CATEGORY-PR.IP', 'CATEGORY-PR.MA', 'CATEGORY-PR.PT', 'RC.CO-2'].map(id => {
    const node = structuredClone(native.nodes.find(entry => entry.id === `nist-csf-1.1:${id}`));
    assert.ok(node);
    node.metadata.csf_transition = projection.contexts.get(node.id);
    assert.equal(node.metadata.csf_transition.rows.length, 1);
    assert.ok(!node.metadata.csf_transition.rows[0].locator);
    return node;
  });
  attachPublishedContextEvidence(unpaired, registry, { processed_items: [] });
  for (const node of unpaired) assert.deepEqual(node.claim_evidence.find(claim => claim.field_path === '/metadata/csf_transition').evidence_refs,
    [fixture.source.artifact_id], 'Absence of a counterpart is evidenced by the workbook, not an invented row');
  assert.ok(projection.relationships.some((row) => row.current === 'csf-2:CATEGORY-GV.PO' && row.previous === 'nist-csf-1.1:ID.GV-1'));
  assert.ok(projection.relationships.some((row) => row.current === 'csf-2:ID.AM-08' && row.previous === 'nist-csf-1.1:CATEGORY-PR.DS'));
  const damaged = structuredClone(fixture);
  damaged.rows[0].previous_id = 'ABSENT';
  assert.throws(() => projectCsfTransition(native.nodes, damaged, registry), /Unresolved CSF transition scope/);
  const changed = structuredClone(fixture);
  changed.source.byte_length++;
  assert.throws(() => projectCsfTransition(native.nodes, changed, registry), /artifact no longer matches/);
});


test('published transition follows the current admitted rows and resolves both editions independently of a fixture', () => {
  const registry = loadSourceRegistry(JSON.parse(readFileSync('data/source-registry.json')));
  const catalogs = CATALOGS.filter(([, id]) => ['csf-2', 'nist-csf-1.1'].includes(id));
  const native = buildNodes(registry, { catalogs, readCatalog: path => JSON.parse(readFileSync(path)) });
  const artifact = registry.byId.get(reviewed.source.artifact_id);
  const projection = projectCsfTransition(native.nodes, reviewed, registry);
  assert.equal(artifact.record_count, reviewed.rows.length);
  assert.equal(artifact.relationship_count, projection.relationships.length);
  assert.deepEqual(projection.relationships.map(pair => pair.locator), reviewed.rows.filter(row => row.previous_id).map(row => row.locator));
  const inputs = [{ records: [{ id: 'GV.OC-01' }] }, { records: [{ id: 'ID.BE-1' }] }];
  const blank = { current_id: 'GV.OC-01', previous_id: null, comment: 'New outcome in the updated publication', locator: 'Relationships!row-2' };
  const pair = { ...blank, previous_id: 'ID.BE-1', locator: 'Relationships!row-3' };
  for (const rows of [[blank], [blank, pair], [pair]]) {
    const doc = transitionDocument(rows, reviewed.source, inputs);
    const updated = projectCsfTransition(native.nodes, doc, registry);
    assert.equal(updated.relationships.length, rows.filter(row => row.previous_id).length);
    assert.equal(updated.contexts.get('csf-2:GV.OC-01').rows[0].comment, blank.comment);
  }
  assert.throws(() => transitionDocument([{ ...blank, comment: null }], reviewed.source, inputs), /disposition/);
  assert.throws(() => transitionDocument([pair], reviewed.source, inputs.slice().reverse()), /scope/);
});

test('late transition and submitted-reference fields retain their own input evidence', () => {
  const registry = loadSourceRegistry(JSON.parse(readFileSync('data/source-registry.json', 'utf8')));
  const manifest = JSON.parse(readFileSync('data/olir-catalog-manifest.json', 'utf8'));
  const nodes = [];
  const header = JSON.parse(readFileSync('data/generated/nodes.json', 'utf8'));
  let seen = 0;
  for (const shard of header.sharded_collection.shards) {
    const rows = JSON.parse(readFileSync(`data/generated/${shard.path}`, 'utf8')).nodes;
    assert.equal(rows.length, shard.record_count);
    seen += rows.length;
    for (const node of rows) if (['csf-2:CATEGORY-DE.AE', 'nist-ssdf:PO.1.1'].includes(node.id)) nodes.push(node);
  }
  assert.equal(seen, header.sharded_collection.record_count);
  assert.equal(nodes.length, 2);
  for (const node of nodes) node.claim_evidence = node.claim_evidence.filter(claim => !['/metadata/csf_transition', '/metadata/olir_references'].includes(claim.field_path));
  const primary = nodes.map(node => structuredClone(node.claim_evidence));
  attachPublishedContextEvidence(nodes, registry, manifest);
  for (const [index, node] of nodes.entries()) {
    assert.deepEqual(node.claim_evidence.filter(claim => !['/metadata/csf_transition', '/metadata/olir_references'].includes(claim.field_path)), primary[index]);
    for (const field of ['csf_transition', 'olir_references']) {
      if (!node.metadata[field]) continue;
      const claim = node.claim_evidence.find(entry => entry.field_path === `/metadata/${field}`);
      assert.ok(claim);
      assert.equal(claim.origin, 'publisher_derived');
      assert.ok(claim.evidence_refs.length > 0);
      assert.ok(claim.evidence_refs.every(ref => field === 'csf_transition' ? ref.startsWith(reviewed.source.artifact_id) : ref.startsWith('maps/olir/')));
      assert.ok(!claim.evidence_refs.some(ref => ref.startsWith(node.source_material_id + '#')));
    }
  }
  const once = JSON.stringify(nodes);
  attachPublishedContextEvidence(nodes, registry, manifest);
  assert.equal(JSON.stringify(nodes), once, 'Repeating the projection never duplicates field evidence');
  const damaged = structuredClone(nodes);
  damaged.find(node => node.metadata.olir_references).metadata.olir_references[0].source.sha256 = 'sha256:' + '0'.repeat(64);
  assert.throws(() => attachPublishedContextEvidence(damaged, registry, manifest), /differs from the retained submission/);
  const changed = structuredClone(nodes);
  changed.find(node => node.metadata.csf_transition).metadata.csf_transition.source.sha256 = 'sha256:' + '0'.repeat(64);
  assert.throws(() => attachPublishedContextEvidence(changed, registry, manifest), /differs from the admitted workbook/);
});

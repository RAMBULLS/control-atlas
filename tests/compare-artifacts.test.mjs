import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import test from 'node:test';
import { buildComparisonArtifacts } from '../scripts/lib/compare-artifacts.mjs';
import { isBaselineSelection, isComparisonCapableEdge } from '../src/shared/compare-capability.mjs';
import { comparisonPairKey } from '../src/shared/compare-scope.mjs';

const node = (id, catalog) => ({ id, label: id, node_type: 'requirement', source_id: 'publisher', metadata: { catalog_id: catalog, item_id: id } });
const edge = (id) => ({ id: `edge:${id}`, source_node_id: 'a:1', target_node_id: `b:${id}`, relationship_type: 'maps_to', relationship_class: 'correlation', publication_status: 'published', source_refs: [{ source_id: 'publisher', locator: `official#${id}` }], evidence_ids: [`evidence:${id}`] });

test('Compare artifacts are deterministic and complete even across small chunk budgets', () => {
  const edges = Array.from({ length: 25 }, (_, i) => edge(String(i)));
  const graph = { sources: [{ id: 'publisher' }], nodes: [node('a:1', 'a'), ...edges.map((e) => node(e.target_node_id, 'b'))], edges, evidence: edges.map((e) => ({ id: e.evidence_ids[0], source_id: 'publisher', locator: e.source_refs[0].locator })) };
  const a = buildComparisonArtifacts(graph, 2048), b = buildComparisonArtifacts(graph, 2048);
  assert.deepEqual([...a.files], [...b.files]);
  const manifest = JSON.parse(a.files.get(a.manifest['a|b'].path));
  assert.ok(manifest.chunks.length > 1);
  assert.ok(manifest.chunks.every((chunk) => chunk.bytes <= 2048));
  const emitted = manifest.chunks.flatMap((chunk) => JSON.parse(a.files.get(chunk.path)).edges);
  assert.deepEqual(emitted.map((e) => e.id).sort(), edges.map((e) => e.id).sort());
  assert.equal(new Set(emitted.map((e) => e.id)).size, edges.length);
  assert.throws(() => buildComparisonArtifacts({ ...graph, evidence: [] }), /evidence missing/);
});

test('Compare artifacts retain a bounded publisher excerpt for number-only Rev. 2 requirements', () => {
  const relationship = edge("171");
  const [requirement] = JSON.parse(readFileSync("data/requirements-800-171-rev2.json", "utf8")).records;
  const target = node(relationship.target_node_id, "nist-800-171-rev2");
  Object.assign(target.metadata, {
    item_id: requirement.id,
    title: requirement.title,
    description: requirement.description,
  });
  const comparison = buildComparisonArtifacts({
    sources: [{ id: "publisher" }],
    nodes: [node("a:1", "cmmc-2"), target],
    edges: [relationship],
    evidence: [{ id: relationship.evidence_ids[0], source_id: "publisher", locator: relationship.source_refs[0].locator }],
  });
  const manifest = JSON.parse(comparison.files.get(comparison.manifest["cmmc-2|nist-800-171-rev2"].path));
  const [chunk] = manifest.chunks;
  const compact = JSON.parse(comparison.files.get(chunk.path)).nodes.find((entry) => entry.id === target.id);
  assert.equal(compact.metadata.title, requirement.title);
  const excerpt = compact.metadata.comparison_excerpt;
  assert.ok(excerpt.endsWith("…") && excerpt.length <= 120);
  assert.ok(requirement.description.startsWith(excerpt.slice(0, -1)));
  assert.equal(compact.metadata.description, undefined);
});

test('all generated Compare pairs reconcile to the admitted governed graph, including direction and evidence', () => {
  const generated = 'data/generated';
  const read = (path) => JSON.parse(readFileSync(`${generated}/${path}`, 'utf8'));
  function* collection(name) {
    const manifest = read(`${name}.json`);
    const shards = manifest.sharded_collection?.shards;
    if (!Array.isArray(shards)) {
      assert.ok(Array.isArray(manifest[name]), `${name} collection`);
      yield* manifest[name];
      return;
    }
    const paths = new Set();
    let total = 0;
    for (const shard of shards) {
      const scope = relative(resolve(generated), resolve(generated, shard.path));
      assert.ok(scope && !scope.startsWith('..') && !isAbsolute(scope), shard.path);
      assert.ok(!paths.has(shard.path), `Duplicate ${name} shard ${shard.path}`);
      paths.add(shard.path);
      const chunk = read(shard.path);
      assert.ok(Array.isArray(chunk[name]), `${shard.path} collection`);
      assert.equal(chunk[name].length, shard.record_count, `${shard.path} count`);
      total += chunk[name].length;
      yield* chunk[name];
    }
    assert.equal(total, manifest.sharded_collection.record_count, `${name} total`);
  }
  const { comparison_pairs: pairs, comparison_baselines: baselines } = read('catalog-bootstrap.json').catalog_bootstrap;
  const byId = new Map();
  let retainedWithdrawalReference = false;
  for (const node of collection('nodes')) {
    assert.ok(!byId.has(node.id), `Duplicate node ${node.id}`);
    byId.set(node.id, { id: node.id, node_type: node.node_type, catalog: node.metadata?.catalog_id,
      status: node.lifecycle_status || node.status, withdrawn: node.lifecycle_status === 'withdrawn' || node.metadata?.publisher_withdrawal?.status === 'withdrawn' });
    if (node.metadata?.current_snapshot_presence === false) {
      assert.equal(node.lifecycle_status, 'historical', `Retained record still current: ${node.id}`);
    }
    if (node.id === 'csf-2:DE.AE-06') retainedWithdrawalReference = node.metadata.olir_references.some(reference => reference.source.id === 186
      && reference.relationships.some(row => row.reference_id === 'RA-04' && row.locator === 'Relationships#row-691'));
  }
  assert.equal(byId.get('nist-800-53:RA-4')?.withdrawn, true);
  assert.equal(retainedWithdrawalReference, true, 'the submitted RA-4 citation remains reader context while excluded from current coverage');
  const expected = new Map(), selections = new Map();
  for (const e of collection('edges')) {
    const from = byId.get(e.source_node_id), to = byId.get(e.target_node_id);
    if (isBaselineSelection(e, from, to)) {
      const ids = selections.get(e.source_node_id) || new Set();
      assert.ok(!ids.has(e.id), `Duplicate baseline selection ${e.id}`);
      ids.add(e.id); selections.set(e.source_node_id, ids);
    }
    if (!isComparisonCapableEdge(e) || !e.source_refs?.length) continue;
    // Reconcile independently of the emitter. A retained endpoint cannot
    // establish current coverage, regardless of which publisher supplied it.
    assert.ok(from && to, `Missing endpoint for ${e.id}`);
    if ([from, to].some((node) => node.node_type === 'catalog' || node.withdrawn ||
      ['withdrawn', 'historical', 'retired'].includes(node.status))) continue;
    const key = comparisonPairKey(from?.catalog, to?.catalog);
    if (!key) continue;
    const ids = expected.get(key) || new Set();
    assert.ok(!ids.has(e.id), `Duplicate comparison edge ${e.id}`);
    ids.add(e.id); expected.set(key, ids);
  }
  assert.deepEqual(Object.keys(pairs).sort(), [...expected.keys()].sort());
  for (const [key, entry] of Object.entries(pairs)) {
    const header = read(entry.path);
    const emitted = new Set();
    let count = 0;
    for (const part of header.chunks) {
      const chunk = read(part.path);
      assert.ok(Array.isArray(chunk.edges) && Array.isArray(chunk.evidence) && Array.isArray(chunk.nodes), part.path);
      count += chunk.edges.length;
      for (const edge of chunk.edges) {
        assert.ok(!emitted.has(edge.id), `Duplicate emitted edge ${edge.id}`);
        emitted.add(edge.id);
      }
      const evidence = new Set(chunk.evidence.map((item) => item.id));
      for (const edge of chunk.edges) for (const id of edge.evidence_ids || [`evidence:${edge.id.slice(5)}`]) assert.ok(evidence.has(id), edge.id);
      assert.ok(chunk.nodes.every((node) => !node.metadata.source_fragments && !node.metadata.implementation_sections), key);
    }
    assert.equal(count, header.edge_count, key);
    assert.deepEqual(emitted, expected.get(key), key);
  }
  assert.equal(pairs['csf-2|nist-zt'].scope, 'implementation');
  assert.equal(pairs['dod-zt|nist-800-53'].scope, 'frameworks');
  assert.ok(!Object.keys(pairs).some((key) => key.includes('microsoft-zt-maturity')));
  assert.deepEqual(Object.keys(baselines).sort(), [...selections.keys()].sort());
  for (const [id, baseline] of Object.entries(baselines)) {
    const header = read(baseline.path);
    const emitted = new Set();
    let count = 0;
    for (const part of header.chunks) {
      const chunk = read(part.path);
      assert.ok(Array.isArray(chunk.edges), part.path);
      count += chunk.edges.length;
      for (const edge of chunk.edges) {
        assert.ok(!emitted.has(edge.id), `Duplicate emitted selection ${edge.id}`);
        emitted.add(edge.id);
      }
    }
    assert.equal(count, header.edge_count, id);
    assert.deepEqual(emitted, selections.get(id), id);
    assert.ok(header.chunks.every((chunk) => chunk.bytes <= 512 * 1024));
  }
  assert.equal(baselines['fedramp-rev5:MODERATE'].lifecycle_status, 'historical');
  assert.ok(baselines['nist-800-53b:MODERATE']);
  assert.ok(!Object.keys(baselines).some((id) => id.startsWith('fedramp-2026:')));
});

test('baseline projection retains unmapped selections and rejects broken membership evidence', () => {
  const baseline = { ...node('baseline:low', 'baseline'), node_type: 'baseline' };
  const control = { ...node('controls:one', 'controls'), node_type: 'control' };
  const selection = { ...edge('selection'), source_node_id: baseline.id, target_node_id: control.id,
    relationship_type: 'selects', relationship_class: 'applicability' };
  const graph = { nodes: [baseline, control], edges: [selection], sources: [{ id: 'publisher', name: 'Official baseline', lifecycle_status: 'historical' }],
    evidence: [{ id: selection.evidence_ids[0], source_id: 'publisher', locator: 'profile#one' }] };
  const projection = buildComparisonArtifacts(graph);
  assert.deepEqual(projection.manifest, {});
  assert.equal(projection.baselineManifest[baseline.id].edge_count, 1);
  assert.equal(projection.baselineManifest[baseline.id].lifecycle_status, 'historical');
  assert.throws(() => buildComparisonArtifacts({ ...graph, nodes: [baseline] }), /control missing/);
  assert.throws(() => buildComparisonArtifacts({ ...graph, edges: [{ ...selection, evidence_ids: [] }] }), /evidence missing/);
  assert.throws(() => buildComparisonArtifacts({ ...graph, evidence: [{ ...graph.evidence[0], source_id: 'unknown' }] }), /evidence missing/);
});


test('withdrawn endpoints never become current mapping evidence while their reader inventory remains available', () => {
  const from = { ...node('a:1', 'nist-800-171'), lifecycle_status: 'withdrawn' };
  from.metadata.publisher_withdrawal = { status: 'withdrawn', references: [{ relationship: 'addressed_by', href: '03.13.08', target_id: '3.13.8', target_catalog: 'nist-800-171' }] };
  const relationship = edge('1');
  const graph = { sources: [{ id: 'publisher' }], nodes: [from, { ...node('b:1', 'nist-800-53'), node_type: 'control' }], edges: [relationship], evidence: [] };
  const result = buildComparisonArtifacts(graph, 8192, true);
  assert.deepEqual(result.manifest, {});
  const inventory = JSON.parse(result.files.get(result.contentManifest['nist-800-171'].path));
  const emitted = JSON.parse(result.files.get(inventory.chunks[0].path)).records[0];
  assert.equal(emitted.lifecycle_status, 'withdrawn');
  assert.deepEqual(emitted.metadata.publisher_withdrawal, from.metadata.publisher_withdrawal);
});

test('the same published citation leaves and reenters coverage when either endpoint changes status', () => {
  const graph = {
    sources: [{ id: 'publisher' }],
    nodes: [{ ...node('a:1', 'disa-stig'), node_type: 'stig_rule' }, node('b:1', 'disa-cci')],
    edges: [edge('1')],
    evidence: [{ id: 'evidence:1', source_id: 'publisher', locator: 'official#1' }],
  };
  const published = () => Object.keys(buildComparisonArtifacts(graph, 8192, true).manifest);
  const pair = comparisonPairKey('disa-stig', 'disa-cci');
  assert.deepEqual(published(), [pair]);
  for (const endpoint of graph.nodes) {
    for (const status of ['historical', 'withdrawn', 'retired']) {
      endpoint.lifecycle_status = status;
      assert.deepEqual(published(), []);
      endpoint.lifecycle_status = 'active';
      assert.deepEqual(published(), [pair]);
    }
  }
});

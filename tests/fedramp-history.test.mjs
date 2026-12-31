import { recordPresentationContract } from '../src/shared/record-presentation.mjs';
import { createFederalGraphRuntime } from '../src/app/runtime.mjs';
import { buildComparisonArtifacts } from '../scripts/lib/compare-artifacts.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildFedramp2026FromBytes, normalizeFedramp2026, retainFedrampHistory, fedrampRecordPartition } from '../scripts/build-fedramp-2026-catalog.mjs';
import { assertFedrampRecordContinuity, fetchFedramp2026Rules } from '../scripts/fetch-fedramp-2026-rules.mjs';
import { observeCatalog } from '../scripts/lib/source-baseline.mjs';
import { buildInventory } from '../scripts/build-catalog-source-inventory.mjs';
import { diffCatalogRecords } from '../scripts/lib/source-change-evidence.mjs';
import { isComparisonRecord } from '../src/shared/content-comparison.mjs';
import { buildAtlasSpine, buildNodes, buildLibrarySearch, validateRecordPresentation } from '../scripts/build-framework-data.mjs';
import { loadSourceRegistry } from '../tools/validators/source-registry.mjs';
import { migrateSourceRegistryDocument } from '../scripts/migrate-source-truth-profiles.mjs';
import { recordPublisherSource } from '../src/shared/record-acceptance.mjs';

const history = JSON.parse(readFileSync('data/curated/fedramp-transition-mappings.json')).historical_rules;
const bytes = readFileSync('tests/fixtures/fedramp/cr26-v33.json');
const subset = JSON.parse(readFileSync('tests/fixtures/fedramp/cr26-prior-removed-rules-subset.json'));
const ids = history.records.map(record => record.id).sort();
const digest = value => 'sha256:' + createHash('sha256').update(value).digest('hex');
const publisherEvidence = { source_url: 'https://raw.githubusercontent.com/FedRAMP/rules/main/fedramp-consolidated-rules.json', source_sha256: digest(bytes), source_byte_length: bytes.length };
const current = () => buildFedramp2026FromBytes(bytes, {publisher_inventory: publisherEvidence});

// Stable regression ID: its original 447 count predates the recovered class-only
// control contexts. The assertions below reconcile all 779 current identities.
test('exact reviewed v33 bytes retain five historical destinations outside the 447 current publisher identities', () => {
  assert.equal(digest(bytes), history.current.sha256);
  assert.equal(bytes.length, history.current.byte_length);
  const document = current();
  const partition = fedrampRecordPartition(document);
  assert.equal(partition.current.length, 779);
  assert.equal(partition.historical.length, 5);
  assert.equal(document.record_count, 784);
  assert.equal(document.publisher_inventory.eligible_count, 779);
  assert.equal(document.publisher_inventory.imported_count, 779);
  assert.equal(partition.current.filter(record => record.type === 'rule' && record.discussion).length, 111);
  assert.deepEqual(partition.historical.map(record => record.id).sort(), ids);
  assert.equal(observeCatalog(Buffer.from(JSON.stringify(document))).record_count, 784);
  const inventory = buildInventory(document, null);
  assert.equal(inventory.current_publisher_records, 779);
  assert.equal(inventory.historical_records, 5);
  assert.equal(inventory.normalized_records, 784);
  assert.equal(inventory.discovered_records, 784);
});

test('historical text exactly matches the scoped prior publisher rules and unchanged refreshes preserve it', () => {
  assert.deepEqual(history,JSON.parse(readFileSync('data/curated/fedramp-transition-mappings.json')).historical_rules);
  assert.equal(subset.fixture_scope.kind, 'publisher_rule_subset');
  assert.deepEqual(subset.fixture_scope.whole_document, history.prior);
  const normalizedSubset = normalizeFedramp2026(subset).records.map((record) => {
    const { fedramp_scope, ...originalMetadata } = record.metadata;
    assert.equal(fedramp_scope.common.statement, record.description);
    return { ...record, metadata: originalMetadata };
  });
  // The retained historical snapshot stays exact; the current class reader is
  // additional projection metadata, not a rewrite of the prior rule text.
  assert.deepEqual(normalizedSubset, history.records);
  const document = current();
  const repeated = buildFedramp2026FromBytes(bytes, document);
  assert.deepEqual(repeated, document);
  assert.deepEqual(diffCatalogRecords(document.records, repeated.records), { previous_count:779,candidate_count:779,added_count:0,removed_count:0,changed_count:0,stamp_only_count:0,unchanged_count:779,removed_pct:0,added_sample:[],removed_sample:[],changed_sample:[],lifecycle_transitions:[] });
  for (const record of fedrampRecordPartition(document).historical) {
    const { status, metadata, ...retained } = record;
    const original = history.records.find(row => row.id === record.id);
    assert.equal(status, 'historical');
    assert.deepEqual(retained, Object.fromEntries(Object.entries(original).filter(([key])=>key!=='metadata')));
    assert.deepEqual(metadata.historical_source, history.prior);
  }
});

test('historical permission cannot admit unknown missing IDs, altered text, dropped history or unreviewed response bytes', () => {
  const document = current();
  assert.doesNotThrow(()=>assertFedrampRecordContinuity(document,{records:history.records}));
  assert.throws(()=>assertFedrampRecordContinuity(document,{records:[...history.records,{id:'UNREVIEWED-REMOVAL'}]}),/UNREVIEWED-REMOVAL/);
  for (const change of [
    value=>{value.records.find(record=>record.status==='historical').description+=' altered';},
    value=>{value.records=value.records.filter(record=>record.id!==ids[0]);value.historical_partition.record_ids=value.historical_partition.record_ids.filter(id=>id!==ids[0]);},
    value=>{value.historical_partition.prior.sha256='sha256:'+'0'.repeat(64);},
  ]) { const value=structuredClone(document);change(value);assert.throws(()=>observeCatalog(Buffer.from(JSON.stringify(value))),/historical/); }
  const raw=normalizeFedramp2026(JSON.parse(bytes),{...publisherEvidence,source_sha256:'sha256:'+'0'.repeat(64)});
  assert.equal(retainFedrampHistory(raw).historical_partition,undefined);
  assert.throws(()=>assertFedrampRecordContinuity(raw,{records:history.records}),/retaining the accepted edition/);
});

test('historical reader sources keep exact prior edition and bytes while active comparison stays current', () => {
  const document=current();
  for(const record of document.records){
    const node={id:'fedramp-2026:'+record.id,node_type:record.type,lifecycle_status:record.status||'active',metadata:{catalog_id:'fedramp-2026',item_id:record.id,title:record.title,...record.metadata}};
    if(record.status==='historical') assert.equal(isComparisonRecord(node),false);
    else if(record.type==='rule') assert.equal(isComparisonRecord(node),true);
    const source={id:'fedramp-2026-rules',version:'33',artifact_url:history.current.url,last_checked:'2026-12-23',check_evidence:{scope:'publisher_revision_retrieval'}};
    const actual=recordPublisherSource(node,source);
    if(record.status==='historical'){assert.equal(actual.version,history.prior.version);assert.equal(actual.artifact_url,history.prior.url);assert.equal(actual.checksum,history.prior.sha256);assert.equal(actual.last_checked,null);assert.equal(actual.check_evidence,null);}
    else assert.equal(actual,source);
  }
});


test('the existing fetch transaction validates the real v33 schema and preserves historical routes before writes', async () => {
  const schema=readFileSync('tests/fixtures/fedramp/cr26-v33.schema.json');
  const legacy=Array.from({length:27},(_,i)=>`<a href="assets/fixture-${i}.pdf">file</a>`).join('');
  const writes=[];
  await fetchFedramp2026Rules('2026-12-23',{fetchImpl:async url=>new Response(url.includes('/schemas/')?schema:url.includes('/legacy/')?legacy:bytes),writeFile:(...args)=>writes.push(args)});
  const output=JSON.parse(writes.find(([path])=>path.endsWith('fedramp-2026-catalog.json'))[1]);
  assert.equal(output.publisher_inventory.imported_count,779);
  assert.equal(output.record_count,784);
  assert.deepEqual(fedrampRecordPartition(output).historical.map(record=>record.id).sort(),ids);
  assert.equal(writes.length,4);
  assert.equal(digest(Buffer.from(writes.find(([path])=>path.endsWith('fedramp-2026-rules.json'))[1])),digest(bytes));
});


test('native graph projection keeps all historical readers but removes them from current Library search', () => {
    const presentation = recordPresentationContract('fedramp-2026', 'rule');
    assert.equal(presentation.field_dispositions.historical_source.disposition, 'source_metadata');
    assert.equal(presentation.field_dispositions.program_class_scope.disposition, 'source_metadata');
    const registry = loadSourceRegistry(JSON.parse(readFileSync('data/source-registry.json', 'utf8')));
    const result = buildNodes(registry, { catalogs: [['fedramp-2026-catalog.json', 'fedramp-2026', 'fedramp-2026-rules', 'rule']], readCatalog: () => current() });
    assert.equal(result.findings.length, 0);
    assert.doesNotThrow(() => validateRecordPresentation(result.nodes));
    const actualIds = new Set(current().records.map(record => record.id));
    const records = result.nodes.filter(node => actualIds.has(node.metadata?.item_id));
    assert.equal(records.length, 784);
    for (const id of ids) {
        const node = records.find(row => row.metadata.item_id === id);
        assert.ok(node);
        assert.equal(node.lifecycle_status, 'historical');
        assert.deepEqual(node.metadata.historical_source, history.prior);
    }
    const search = buildLibrarySearch({ nodes: result.nodes, sources: [...registry.byId.values()], edges: [] });
    for (const id of ids)
        assert.equal(search.documents.some(row => row.item_id === id), false);
    assert.ok(search.documents.filter(row => actualIds.has(row.item_id)).length > 300);
    assert.equal(result.nodes.filter(node => actualIds.has(node.metadata?.item_id) && node.lifecycle_status === 'active').length, 779);
    const graph = { nodes: result.nodes, sources: [...registry.byId.values()], edges: [], evidence: [], findings: [], librarySearch: search };
    const runtime = createFederalGraphRuntime(graph);
    const catalog = 'fedramp-2026';
    const visibleIds = fedrampRecordPartition(current()).current
      .filter(record => record.type !== 'control_context').map(record => record.id).sort();
    assert.deepEqual(search.documents.filter(row => row.catalog_id === catalog).map(row => row.item_id).sort(), visibleIds);
    assert.equal(runtime.getCatalogs().find(row => row.id === catalog).leaf_record_count, visibleIds.length);
    const trunk = { id: 'atlas:TRUNK', node_type: 'trunk' };
    const limb = { id: 'atlas:LIMB-TEST', label: 'Test' };
    const spine = buildAtlasSpine({ ...graph, nodes: [trunk, ...result.nodes.filter(node => node.metadata?.catalog_id === catalog)] },
      { publications: [{ catalog_id: catalog }], instruments: [] },
      { trunk, limbs: [limb], catalogLimbs: { [catalog]: limb.id } });
    const entry = spine.entries.find(row => row.node_type === 'catalog');
    assert.equal(entry.descendant_record_count, visibleIds.length);
    assert.equal(spine.entries.filter(row => row.parent_id === entry.id)
      .reduce((total, row) => total + row.descendant_record_count, 0), visibleIds.length);
    for (const id of ids) {
        const node = records.find(row => row.metadata.item_id === id);
        assert.equal(runtime.getLibraryDocument(node.id).title, node.metadata.title);
    }
    assert.equal(runtime.getLibraryDocument('fedramp-2026:UNKNOWN-HISTORICAL-ID'), null);
    const content = buildComparisonArtifacts(graph, 512 * 1024, true);
    const compared = [...content.files.values()].flatMap(file => { const value = JSON.parse(file); return value.records || []; });
    assert.deepEqual(compared.filter(row => row.metadata?.catalog_id === catalog).map(row => row.metadata.item_id).sort(), visibleIds);
    for (const id of ids)
        assert.ok(!compared.some(record => record.item_id === id || record.id === 'fedramp-2026:' + id));
});


test('profile migration keeps retained readers out of publisher coverage and preserves unrelated held bytes', () => {
  const catalog = current();
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const find = registry => registry.artifacts.find(row => row.id === 'artifact-fedramp-2026-rules');
  registry.freshness.sources = [];
  Object.assign(find(registry), { sha256: publisherEvidence.source_sha256, byte_length: bytes.length, record_count: catalog.record_count });
  const result = migrateSourceRegistryDocument(registry, catalog, new Map());
  assert.equal(find(result).record_count, fedrampRecordPartition(catalog).current.length);
  Object.assign(find(registry), { sha256: 'sha256:' + 'b'.repeat(64), record_count: 23 });
  assert.equal(find(migrateSourceRegistryDocument(registry, catalog, new Map())).record_count, 23);
});

test('a legacy listing below the published floor fails inside the FedRAMP transaction before writes', async () => {
  const schema = readFileSync('tests/fixtures/fedramp/cr26-v33.schema.json');
  const legacy = Array.from({ length: 26 }, (_, i) => `<a href="assets/fixture-${i}.pdf">file</a>`).join('');
  await assert.rejects(fetchFedramp2026Rules('2026-12-23', {
    fetchImpl: async url => new Response(url.includes('/schemas/') ? schema : url.includes('/legacy/') ? legacy : bytes),
    writeFile: () => assert.fail('partial publisher inventory must roll back'),
  }), /official FedRAMP legacy downloads/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
import { fetchFrameworkCatalogs, frameworkCatalogOptions } from '../scripts/fetch-framework-catalogs.mjs';
import { syncCciIdentity } from '../scripts/migrate-source-truth-profiles.mjs';
import { admittedCciInput } from '../scripts/lib/cci-inventory.mjs';
import { fetchCcis } from '../scripts/fetch-ccis.mjs';
import { loadHydrationResolutions, hydrateArtifacts } from '../scripts/hydrate-artifacts.mjs';
import { DISA_PUBLIC_INVENTORY_URL } from '../scripts/lib/disa-public-inventory.mjs';
import { zipSync } from 'fflate';
import { tmpdir } from 'node:os';
import { verifyCanonicalNormalizers } from '../tools/run-local-validation.mjs';
import { inputLedger, recordedInputs } from '../scripts/lib/accepted-inputs.mjs';
import { fetchMitreData, d3fendMappingsUrl, fetchJson } from '../scripts/fetch-mitre-data.mjs';
import { fetchFedramp2026Rules } from '../scripts/fetch-fedramp-2026-rules.mjs';
import { normalizeFedramp2026, buildFedramp2026FromBytes } from '../scripts/build-fedramp-2026-catalog.mjs';
import { enrichCsfCatalogFromReferenceTool, parseCsfReferenceToolRows } from '../tools/importers/csf-reference-tool-adapter.mjs';

const response = (value) => new Response(JSON.stringify(value, null, 2));
test('framework fetch gates zero records before writes and attests actual response bytes', async () => {
  const writes = [];
  const body = '[\n {"title":"GOVERN 1", "description":"Publisher outcome"}\n]';
  await fetchFrameworkCatalogs({ only: ['nist-ai-rmf-playbook'], fetchImpl: async () => new Response(body), writeJson: (...args) => writes.push(args) });
  assert.equal(writes.length, 1);
  const inventory = writes[0][1].publisher_inventory;
  assert.equal(inventory.eligible_count, 1);
  assert.equal(inventory.source_byte_length, Buffer.byteLength(body));
  assert.equal(inventory.source_sha256, `sha256:${createHash('sha256').update(body).digest('hex')}`);
  writes.length = 0;
  await assert.rejects(fetchFrameworkCatalogs({ only: ['nist-ai-rmf-playbook'], fetchImpl: async () => response([]), writeJson: (...args) => writes.push(args) }), /Empty eligible/);
  assert.equal(writes.length, 0);
});

test('framework integration catches a publisher root control lost by the existing projection', async () => {
  const writes = [];
  const catalog = {
    uuid: '12345678-1234-4234-8234-123456789012',
    metadata: { title: 'Test', 'last-modified': '2026-01-01', version: '1', 'oscal-version': '1.1.2' },
    controls: [{ id: '03.01.01', class: 'requirement', title: 'Requirement' }],
  };
  await assert.rejects(fetchFrameworkCatalogs({ only: ['nist-800-171-rev3'], fetchImpl: async () => response({ catalog }), writeJson: (...args) => writes.push(args) }), /inventory mismatch/);
  assert.equal(writes.length, 0);
});

function stix(id = 'T1') {
  return { objects: [{ id: 'attack-pattern--test', type: 'attack-pattern', name: 'Technique', external_references: [{ source_name: 'mitre-attack', external_id: id }] }, { id: 'collection--test', type: 'x-mitre-collection', x_mitre_version: '19.2' }] };
}
function mitreFetch(bundle, mappings = []) {
  return async (url) => {
    const api = 'https://api.github.com/repos/mitre-attack/attack-stix-data';
    const commit = 'a'.repeat(40);
    if (url === `${api}/releases/latest`) return response({
      tag_name: 'v19.2', draft: false, prerelease: false,
      html_url: 'https://github.com/mitre-attack/attack-stix-data/releases/tag/v19.2',
    });
    if (url === `${api}/commits/v19.2`) return response({ sha: commit, url: `${api}/commits/${commit}` });
    if (url.includes('enterprise-attack') || url.includes('ics-attack')) return response(bundle);
    if (url.includes('version.json')) return response({ ontology_version: '1.6.0' });
    if (url.includes('mappings')) return response({ results: { bindings: mappings } });
    return response({ '@graph': [{ '@id': 'd3f:Alpha', 'd3f:d3fend-id': 'D3-A', 'd3f:enables': { '@id': 'd3f:Detect' } }, { '@id': 'd3f:Detect' }] });
  };
}
test('MITRE fetch attaches inventory and byte evidence without canonical reserialization', async () => {
  const result = await fetchMitreData({ fetchImpl: mitreFetch(stix()) });
  assert.equal(result.enterprise.publisher_inventory.eligible_count, 1);
  assert.equal(result.ics.publisher_inventory.imported_count, 1);
  assert.equal(result.enterprise.checksum_basis, 'raw_bytes');
  const body = JSON.stringify(stix(), null, 2);
  assert.equal(result.enterprise.checksum, `sha256:${createHash('sha256').update(body).digest('hex')}`);
  assert.equal(result.enterprise.source_artifact_byte_length, Buffer.byteLength(body));
  assert.equal(result.enterprise.publisher_inventory.source_sha256, result.enterprise.checksum);
  assert.equal(result.enterprise.publisher_inventory.publisher_version, '19.2');
  assert.equal(result.d3fend.publisher_inventory.eligible_count, 1);
  assert.equal(result.d3fend.publisher_inventory.publisher_version, '1.6.0');
});
test('MITRE retries failed mappings without decoding the accepted STIX, ontology or release responses again', async t => {
  fs.mkdirSync('.local', { recursive: true });
  const root = fs.mkdtempSync(resolve('.local/mitre-transaction-'));
  const receiptPath = resolve(root, 'receipt.json');
  const bindings = [{ off_tech_id: { value: 'T1' }, def_tech: { value: 'http://d3fend.mitre.org/ontologies/d3fend.owl#Alpha' },
    def_tech_label: { value: 'Alpha' } }];
  const files = {
    enterprise: 'data/attack-techniques-enterprise.json', ics: 'data/attack-techniques-ics.json',
    d3fend: 'data/d3fend-countermeasures.json', attackMap: 'maps/attack-to-d3fend.json',
    nistMap: 'maps/d3fend-to-800-53.json',
  };
  // Isolate committed fixtures and the publisher inventory from the working tree.
  const stored = new Map();
  const store = (name, value) => stored.set(resolve(name), JSON.stringify(value));
  const original = fs.readFileSync;
  const read = t.mock.method(fs, 'readFileSync', (file, ...args) => {
    const text = stored.get(resolve(String(file)));
    return text ? args[0] === 'utf8' ? text : Buffer.from(text) : original(file, ...args);
  });
  syncBuiltinESMExports();
  t.after(() => {
    read.mock.restore();
    syncBuiltinESMExports();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const parse = JSON.parse;
  let decoded = 0, requested = 0, prior = [];
  t.mock.method(JSON, 'parse', (text, ...args) => {
    if (/^\{\n {2}"(?:objects|@graph|tag_name|sha|ontology_version)":/.test(text)) decoded++;
    return parse(text, ...args);
  });
  async function run(mode) {
    fs.writeFileSync(receiptPath, JSON.stringify({ input_reuse: { context: 'f'.repeat(64), prior } }));
    const transport = mitreFetch(stix(), mode === 'malformed' ? [{}] : bindings);
    const result = await fetchMitreData({ requireFresh: true, receiptPath, fetchImpl: async url => {
      if (url.includes('mappings')) {
        requested++;
        if (mode === 'offline') return new Response('', { status: 503 });
      }
      return transport(url);
    } });
    if (!result.reused) {
      for (const [key, path] of Object.entries(files)) store(path, result[key]);
      store('data/source-registry.json', { artifacts: [
        { id: 'artifact-mitre-attack-enterprise', version: '19.2', artifact_url: result.enterprise.source_artifact },
        { id: 'artifact-mitre-d3fend-ontology', version: '1.6.0' },
      ] });
      store('data/artifact-hydration-manifest.json', { results: [
        ['attack-enterprise', 'enterprise'], ['attack-ics', 'ics'], ['d3fend-ontology', 'd3fend'], ['d3fend-mappings', 'attackMap'],
      ].map(([id, key]) => ({ id: 'artifact-mitre-' + id, sha256: result[key].checksum })) });
      result.commit();
    }
    prior = parse(original(receiptPath, 'utf8')).input_proofs;
    assert.ok(prior?.length);
    return result;
  }
  assert.equal((await run('malformed')).partialFallback, true);
  const initial = decoded;
  assert.ok(initial > 0);
  assert.equal((await run('malformed')).partialFallback, true, 'malformed mapping bytes are never accepted for reuse');
  assert.equal((await run('offline')).partialFallback, true);
  const recovered = await run('valid');
  assert.equal(recovered.partialFallback, false);
  assert.equal(recovered.attackMap.relationships.length, 1);
  assert.equal((await run('valid')).reused, true);
  assert.equal((await run('valid')).reused, true);
  assert.equal(decoded, initial);
  assert.equal(requested, 6);
});

test('MITRE rejects zero and missing publisher external IDs instead of returning committed fallback', async () => {
  const noTechniques = { objects: stix().objects.filter((entry) => entry.type === 'x-mitre-collection') };
  await assert.rejects(fetchMitreData({ fetchImpl: mitreFetch(noTechniques) }), /Empty eligible/);
  const bundle = stix();
  bundle.objects[0].external_references = [];
  await assert.rejects(fetchMitreData({ fetchImpl: mitreFetch(bundle) }), /Missing publisher identity/);
});

test('CSF workbook reconciliation compares both directions of independent publisher IDs', () => {
  const records = Array.from({ length: 106 }, (_, index) => ({
    id: `GV.A${String.fromCharCode(65 + Math.floor(index / 99))}-${String(index % 99 + 1).padStart(2, '0')}`,
    description: `Outcome ${index}`, function_id: 'GV', category_id: `GV.A${String.fromCharCode(65 + Math.floor(index / 99))}`,
  }));
  const rows = [['Publisher export'], ['Function', 'Category', 'Subcategory'], ...records.map((record) => ['', '', `${record.id}: ${record.description}`])];
  const publisher = parseCsfReferenceToolRows(rows);
  const result = enrichCsfCatalogFromReferenceTool(records, publisher);
  assert.equal(result.publisher_inventory.raw_count, 106);
  assert.equal(result.publisher_inventory.raw_identity_sha256, result.publisher_inventory.imported_identity_sha256);
  assert.throws(() => enrichCsfCatalogFromReferenceTool(records.slice(1), publisher), /missing publisher subcategories/);
  const additional = { ...records[0], id: 'GV.ZZ-99' };
  assert.throws(() => enrichCsfCatalogFromReferenceTool([...records, additional], publisher), /missing active OSCAL identifiers/);
});

// Synthetic active inventory with exact withdrawal syntax observed in the
// official CSF 2.0 all-in-one worksheet on 2026-09-09.
const csfActive = Array.from({ length: 106 }, (_, index) => ({
  id: `GV.A${String.fromCharCode(65 + Math.floor(index / 99))}-${String(index % 99 + 1).padStart(2, '0')}`,
  description: `Active outcome ${index}`, function_id: 'GV', category_id: `GV.A${String.fromCharCode(65 + Math.floor(index / 99))}`,
}));
const csfWithdrawn = [
  ['', '', 'ID.BE-01: [Withdrawn: Incorporated into GV.OC-05]'],
  ['', '', 'PR.IP-01: [Withdrawn: Incorporated into PR.PS-01]'],
];
const csfRows = (records = csfActive) => [
  ['', 'The NIST Cybersecurity Framework 2.0'],
  ['Function', 'Category', 'Subcategory', 'Implementation Examples', 'Informative References'],
  ...records.map((record) => ['', '', `${record.id}: ${record.description}`, 'Example', 'Reference']),
  ...csfWithdrawn,
];

test('CSF publisher withdrawal markers independently exclude legacy IDs from the active inventory', () => {
  const source = parseCsfReferenceToolRows(csfRows());
  assert.equal(source.raw_ids.length, 108);
  assert.equal(source.records.size, 106);
  assert.deepEqual(source.excluded.map((entry) => entry.id), ['ID.BE-01', 'PR.IP-01']);
  assert.ok(source.excluded.every((entry) => entry.reason.startsWith('[Withdrawn:')));
  const enriched = enrichCsfCatalogFromReferenceTool(csfActive, source);
  assert.equal(enriched.publisher_inventory.raw_count, 108);
  assert.equal(enriched.publisher_inventory.eligible_count, 106);
  assert.equal(enriched.publisher_inventory.excluded.length, 2);
  assert.equal(enriched.reconciliation.subcategories, 106);
});

test('CSF withdrawn rows cannot hide a missing active publisher or imported ID', () => {
  const fewer = parseCsfReferenceToolRows(csfRows(csfActive.slice(1)));
  assert.throws(() => enrichCsfCatalogFromReferenceTool(csfActive, fewer), /missing active OSCAL identifiers/);
  const source = parseCsfReferenceToolRows(csfRows());
  assert.throws(() => enrichCsfCatalogFromReferenceTool(csfActive.slice(1), source), /missing publisher subcategories/);
  assert.throws(() => enrichCsfCatalogFromReferenceTool([...csfActive, { id: 'ID.BE-01' }], source), /missing active OSCAL identifiers/);
});

test('CSF accepts changed inventories only when publisher IDs, parents and titles agree', () => {
  for (const records of [csfActive.slice(5), [...csfActive,
    { id: 'PR.ZZ-01', description: 'New outcome', function_id: 'PR', category_id: 'PR.ZZ' }]]) {
    const source = parseCsfReferenceToolRows(csfRows(records));
    const candidate = enrichCsfCatalogFromReferenceTool(records, source);
    assert.deepEqual(candidate.records.map(row => row.id), records.map(row => row.id));
    assert.throws(() => enrichCsfCatalogFromReferenceTool([{ ...records[0], function_id: 'ID' }, ...records.slice(1)], source), /parent identifiers/);
    assert.throws(() => enrichCsfCatalogFromReferenceTool([{ ...records[0], description: 'Incorrect' }, ...records.slice(1)], source), /title disagree/);
  }
  assert.throws(() => parseCsfReferenceToolRows(csfRows([])), /no active/);
  assert.throws(() => parseCsfReferenceToolRows([...csfRows(), ['', '', 'GV.AA-01 malformed']]), /Invalid CSF/);
  assert.throws(() => parseCsfReferenceToolRows([['Function', 'Category', 'Subcategory'],
    ['GOVERN (GV)'], ['', 'Context (GV.OC)'], ['', '', 'GV.ZZ-01: Wrong category']]), /parent mismatch/);
});

test('CSF duplicates and unmarked extra publisher IDs remain failures', () => {
  assert.throws(() => parseCsfReferenceToolRows([...csfRows(), csfWithdrawn[0]]), /repeats subcategory/);
  const source = parseCsfReferenceToolRows([...csfRows(), ['', '', 'GV.ZZ-99: New active publisher outcome']]);
  assert.throws(() => enrichCsfCatalogFromReferenceTool(csfActive, source), /missing publisher subcategories: GV.ZZ-99/);
});

const rules = () => ({ info: { version: 'test', last_updated: '2026-01-01' }, CTL: {}, FRD: { data: { all: { D1: { definition: 'Publisher definition' } } } }, FRR: {}, KSI: {} });
test('FedRAMP builder independently gates final projection including manufactured empty variants', () => {
  assert.equal(normalizeFedramp2026(rules()).publisher_inventory.eligible_count, 1);
  const payload = rules();
  payload.KSI.G = { indicators: { K1: { varies_by_class: { a: { statement: '' } } } } };
  const result = normalizeFedramp2026(payload);
  assert.equal(result.records.length, 1);
  assert.equal(result.records.some((record) => record.id === 'K1'), false, 'empty class labels never manufacture a public record');
});
test('FedRAMP fetch validates raw-versus-final inventory before any artifact write', async () => {
  const writes = [];
  const payload = rules();
  payload.FRD.data.all = {};
  await assert.rejects(fetchFedramp2026Rules('2026-01-01', {
    fetchImpl: async (url) => response(url.includes('schema') ? { type: 'object' } : payload),
    writeFile: (...args) => writes.push(args),
  }), /Empty eligible/);
  assert.equal(writes.length, 0);
});

test('FedRAMP fetch rejects a smaller discussion inventory before any artifact write', async () => {
  const payload = JSON.parse(readFileSync('tests/fixtures/fedramp/cr26-v33.json', 'utf8'));
  // Include nested discussions now correctly retained by the class-aware parser.
  const discussionIds = new Set(normalizeFedramp2026(payload).records.filter(record => record.type === 'rule' && record.discussion).map(record => record.id));
  let toRemove = discussionIds.size - 107;
  for (const process of Object.values(payload.FRR)) for (const subsets of Object.values(process.data))
    for (const entries of Object.values(subsets)) for (const [id, rule] of Object.entries(entries)) {
      if (!discussionIds.has(id) || toRemove <= 0) continue;
      for (const unit of [rule, ...Object.values(rule.varies_by_class || {})])
        for (const field of ['note', 'notes', 'following_information']) delete unit[field];
      toRemove -= 1;
    }
  assert.equal(normalizeFedramp2026(payload).records.filter(record => record.type === 'rule' && record.discussion).length, 107);
  const schema = readFileSync('tests/fixtures/fedramp/cr26-v33.schema.json');
  const writes = [];
  await assert.rejects(fetchFedramp2026Rules('2026-01-01', {
    fetchImpl: async (url) => new Response(url.includes('/schemas/') ? schema : JSON.stringify(payload)),
    writeFile: (...args) => writes.push(args),
  }), /107 rule discussions; retaining the reviewed inventory of at least 108/);
  assert.equal(writes.length, 0);
});

test('framework CLI selection rejects unknown IDs before fetch and supports Rev2 CSV inventory', async () => {
  let fetches = 0;
  await assert.rejects(fetchFrameworkCatalogs({ ...frameworkCatalogOptions(['--only', 'unknown']), fetchImpl: async () => { fetches += 1; } }), /Unknown/);
  assert.equal(fetches, 0);
  assert.throws(() => frameworkCatalogOptions(['--only']), /requires/);
  assert.throws(() => frameworkCatalogOptions(['--only', 'a', '--public', 'b']), /Use --only/);
  const writes = [];
  const body = 'Family,Identifier,Security Requirement,Discussion\nAccess,3.1.1,Requirement,Discussion\n';
  await fetchFrameworkCatalogs({ ...frameworkCatalogOptions(['--only', 'nist-800-171-rev2']), fetchImpl: async () => new Response(body), writeJson: (...args) => writes.push(args) });
  assert.equal(writes[0][1].publisher_inventory.eligible_count, 1);
  assert.equal(writes[0][1].publisher_inventory.publisher_version, null);
});

test('FedRAMP standalone preserves source evidence only for byte-identical downloaded input', () => {
  const bytes = Buffer.from(JSON.stringify(rules(), null, 2));
  const sha = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  const prior = normalizeFedramp2026(rules(), { source_sha256: sha, source_byte_length: bytes.length, source_url: 'https://example.test/rules.json' });
  const same = buildFedramp2026FromBytes(bytes, prior);
  assert.equal(same.publisher_inventory.source_sha256, sha);
  assert.equal(same.publisher_inventory.publisher_version, 'test');
  const changed = buildFedramp2026FromBytes(Buffer.from(JSON.stringify(rules())), prior);
  assert.equal(changed.publisher_inventory.source_sha256, null);
  assert.match(changed.publisher_inventory.source_evidence_reason, /do not match/);
  assert.match(changed.publisher_inventory.input_sha256, /^sha256:/);
});

test('FedRAMP fetch output is byte-stable under the standalone builder', async () => {
  const bytes = readFileSync('data/fedramp-2026-rules.json');
  const schemaBytes = readFileSync('data/fedramp-2026-rules.schema.json');
  const legacy = Array.from({ length: 27 }, (_, index) => (
    `<a href="assets/LEGACY_File_${index}.pdf">File ${index}</a>`
  )).join('');
  const writes = [];
  await fetchFedramp2026Rules('2026-01-01', {
    fetchImpl: async (url) => {
      if (url.includes('/schemas/')) return new Response(schemaBytes);
      if (url.includes('/legacy/')) return new Response(legacy);
      return new Response(bytes);
    },
    writeFile: (...args) => writes.push(args),
  });
  const catalogWrite = writes.find(([path]) => path.endsWith('fedramp-2026-catalog.json'));
  assert.ok(catalogWrite, 'fetch must write the normalized catalog');
  // Run the production CLI on the fetcher's bytes. Re-serializing a parsed
  // object in this test missed a difference in the actual files shipped.
  const proof = verifyCanonicalNormalizers(process.cwd(), {
    beforeRun(sandbox) {
      fs.writeFileSync(resolve(sandbox, 'data/fedramp-2026-catalog.json'), catalogWrite[1]);
    },
  });
  assert.equal(proof.repeatStable, true);
});


test('CCI producer and hydration use the current exact DISA File-1853 URL', async () => {
  // The case name identifies the original incident. The approved list can move
  // or get a new publisher id independently of the subscriber's last import.
  const catalog = JSON.parse(readFileSync('data/ccis.json', 'utf8'));
  const mappings = JSON.parse(readFileSync('maps/cci-to-800-53.json', 'utf8'));
  const artifact = loadHydrationResolutions().find(row => row.id === 'artifact-disa-cci-list');
  assert.equal(artifact.url, catalog.source_artifact);
  assert.equal(artifact.format, 'xml', 'the cci_list document uses DISA XML');
  assert.equal(artifact.parser, 'cci-xml');
  assert.equal(artifact.url, mappings.source_artifact);
  assert.equal(catalog.publisher_inventory.source_sha256, mappings.checksum);
  const result = await fetchCcis({ xml: readFileSync('tests/fixtures/cci/sample.xml', 'utf8') });
  assert.equal(result.catalog.source_artifact, catalog.source_artifact);
  assert.equal(result.mappings.source_artifact, mappings.source_artifact);
  assert.equal(result.catalog.publisher_inventory.source_sha256, null, 'injected XML cannot attest downloaded archive bytes');
});

test('both CCI source identities, version and relationship totals reflect the same retained bytes', () => {
  const registry = JSON.parse(readFileSync('data/source-registry.json'));
  const hydration = JSON.parse(readFileSync('data/artifact-hydration-manifest.json'));
  const catalog = JSON.parse(readFileSync('data/ccis.json'));
  const mappings = JSON.parse(readFileSync('maps/cci-to-800-53.json'));
  const source = registry.sources.find(item => item.id === mappings.source_key);
  const artifact = registry.artifacts.find(row => row.id === 'artifact-disa-cci-list');
  const aliases = registry.sources.filter(row => [catalog.source_key, mappings.source_key].includes(row.id));
  assert.deepEqual(aliases.map(row => row.id).sort(), [catalog.source_key, mappings.source_key].sort());
  assert.equal(artifact.format, 'xml');
  assert.equal(artifact.profile_id, 'artifact.xml');
  assert.ok(aliases.every(row => row.artifact_type === artifact.format && row.profile_id === artifact.profile_id));
  const before = structuredClone(registry);
  assert.ok(syncCciIdentity(registry, hydration));
  assert.deepEqual(registry, before);
  const input = admittedCciInput(catalog, mappings);
  assert.equal(artifact.relationship_count, input.relationship_count);
  assert.equal(artifact.record_count, input.record_count);
  assert.equal(source.checksum, input.sha256);
  assert.equal(source.artifact_url, input.url);
  source.artifact_url = 'https://example.com/prior.zip';
  source.checksum = 'sha256:' + 'b'.repeat(64);
  source.version = 'older';
  artifact.format = 'oscal_xml';
  artifact.profile_id = 'artifact.oscal_xml';
  source.artifact_type = artifact.format;
  source.profile_id = artifact.profile_id;
  const proof = hydration.results.find(row => row.id === artifact.id);
  const original = proof.sha256;
  proof.sha256 = 'sha256:' + 'a'.repeat(64);
  assert.equal(syncCciIdentity(registry, hydration), false);
  assert.equal(source.version, 'older');
  assert.equal(source.artifact_type, 'oscal_xml');
  proof.sha256 = original;
  assert.ok(syncCciIdentity(registry, hydration));
  assert.deepEqual(registry, before);
  assert.throws(() => admittedCciInput(catalog, { ...mappings, checksum: 'wrong' }), /disagree/);
});

test('CCI discovers the list by publisher meaning and binds the archive, both outputs and hydration', async t => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/disa-public-inventory/response.json'));
  const xml = readFileSync('tests/fixtures/cci/sample.xml');
  const folder = 'https://dl.dod.cyber.mil/wp-content/uploads/stigs/zip/';
  const entry = fixture.returnValue.find(row => row.FileName === 'CCI List');
  const url = folder + 'Control_Correlation_Identifiers_2027.zip';
  entry.Name = 'File-99999';
  entry.DownloadLink = url;
  let archive = zipSync({ 'CCI_List.xml': xml, 'readme.txt': Buffer.from('Notes') });
  const requested = [];
  const root = fs.mkdtempSync(resolve(tmpdir(), 'atlas-cci-proof-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (p, data) => fs.writeFileSync(resolve(root, p), JSON.stringify(data));
  fs.mkdirSync(resolve(root, 'data'));
  fs.mkdirSync(resolve(root, 'maps'));
  put('data/disa-artifact-manifest.json', { public_inventory: { reconciliation: { record_count: fixture.returnValue.length } } });
  const only = 'artifact-disa-cci-list';
  put('data/source-registry.json', { artifacts: [{ id: only, publication_source_id: 'disa-cci-list', artifact_url: url }] });
  const receiptPath = resolve(root, 'check.json');
  put('check.json', { input_reuse: { context: 'a'.repeat(64), prior: [] } });
  const first = inputLedger(receiptPath);
  const run = ledger => fetchCcis({
    root, ledger,
    inventoryFetchImpl: async endpoint => {
      assert.equal(endpoint, DISA_PUBLIC_INVENTORY_URL);
      return Object.defineProperty(Response.json(fixture), 'url', { value: endpoint });
    },
    fetchImpl: async endpoint => {
      requested.push(endpoint);
      assert.equal(endpoint, url);
      return new Response(archive);
    },
  });
  const { catalog, mappings } = await run(first);
  first.save();
  const prior = recordedInputs(receiptPath).input_proofs;
  put('check.json', { input_reuse: { context: 'a'.repeat(64), prior } });
  const repeat = inputLedger(receiptPath);
  const parse = JSON.parse;
  const inventory = JSON.stringify(fixture);
  const check = t.mock.method(JSON, 'parse', (text, ...args) => {
    if (String(text) === inventory) throw new Error('Repeated inventory decode');
    return parse(text, ...args);
  });
  try { assert.deepEqual(await run(repeat), { catalog, mappings }); } finally { check.mock.restore(); }
  repeat.save();
  assert.equal(recordedInputs(receiptPath).reused_inputs, 1);
  assert.deepEqual(requested, [url, url]);
  assert.equal(catalog.source_artifact, url);
  assert.equal(mappings.source_artifact, url);
  assert.equal(mappings.checksum, 'sha256:' + createHash('sha256').update(archive).digest('hex'));
  put('data/ccis.json', catalog);
  put('maps/cci-to-800-53.json', mappings);
  const hydrate = () => hydrateArtifacts({ root, only, fetchImpl: async endpoint => {
    assert.equal(endpoint, url);
    return { status: 200, buf: Buffer.from(archive) };
  } });
  await hydrate();
  const art = JSON.parse(readFileSync(resolve(root, 'data/source-registry.json'))).artifacts[0];
  assert.equal(art.sha256, catalog.checksum);
  assert.equal(art.format, 'xml');
  assert.equal(art.parser, 'cci-xml');
  assert.equal(art.version, catalog.source_version);
  assert.equal(art.record_count, catalog.records.length);
  assert.equal(art.relationship_count, mappings.relationships.length);
  archive = zipSync({ 'CCI_List.xml': Buffer.from(xml.toString().replace(/CCI-\d{6}/, 'CCI-123456')) });
  assert.notEqual('sha256:' + createHash('sha256').update(archive).digest('hex'), catalog.checksum);
  await assert.rejects(hydrate(), /CCI|Hydration/);
  assert.deepEqual(JSON.parse(readFileSync(resolve(root, 'data/source-registry.json'))).artifacts[0], art);
  archive = zipSync({ 'CCI_List.xml': xml, 'second.xml': xml });
  await assert.rejects(run(), /CCI.*XML/);
  entry.DownloadLink = 'https://example.com/list.zip';
  await assert.rejects(run(), /approved public archive|CCI/);
  entry.DownloadLink = url;
  fixture.returnValue.push({ ...entry, Name: 'File-99001', DownloadLink: folder + 'another.zip' });
  await assert.rejects(run(), /CCI/);
  fixture.returnValue = fixture.returnValue.filter(row => row.FileName !== 'CCI List');
  await assert.rejects(run(), /CCI/);
  assert.deepEqual(requested, [url, url, url]);
});

test('D3FEND mappings derive their exact official versioned path and bound response bytes', async () => {
  assert.equal(d3fendMappingsUrl('1.6.0'), 'https://d3fend.mitre.org/ontologies/d3fend/1.6.0/d3fend-full-mappings.json');
  assert.throws(() => d3fendMappingsUrl('../1.6.0'), /Invalid/);
  const seen = [];
  const transport = mitreFetch(stix());
  await fetchMitreData({ fetchImpl: async url => { seen.push(url); return transport(url); } });
  assert.ok(seen.includes(d3fendMappingsUrl('1.6.0')));
  assert.ok(!seen.some(url => url.includes('/api/ontology/inference/')));
  await assert.rejects(fetchJson(d3fendMappingsUrl('1.6.0'), async () => new Response('{}', { headers: { 'content-length': '100663297' } })), /byte bound/);
});


test('D3FEND mapping admission preserves raw byte evidence and rejects zero resolved relationships', async t => {
  const bindings = [{ off_tech_id: { value: 'T1' }, def_tech: { value: 'http://d3fend.mitre.org/ontologies/d3fend.owl#Alpha' }, def_tech_label: { value: 'Alpha' } }];
  const result = await fetchMitreData({ fetchImpl: mitreFetch(stix(), bindings) });
  assert.equal(result.attackMap.relationships.length, 1);
  assert.equal(result.attackMap.source_artifact, d3fendMappingsUrl('1.6.0'));
  assert.equal(result.attackMap.checksum_basis, 'raw_bytes');
  const fetchedBytes = JSON.stringify({ results: { bindings } }, null, 2);
  assert.equal(result.attackMap.checksum, `sha256:${createHash('sha256').update(fetchedBytes).digest('hex')}`);
  assert.equal(result.attackMap.source_artifact_byte_length, Buffer.byteLength(fetchedBytes));
  assert.equal(result.partialFallback, false);
  const unknown = structuredClone(bindings); unknown[0].def_tech.value = 'http://d3fend.mitre.org/ontologies/d3fend.owl#Unknown';
  await assert.rejects(fetchMitreData({ fetchImpl: mitreFetch(stix(), unknown) }), /Empty publisher D3FEND mapping inventory/);
  // A retained snapshot may already use the attempted version's URL. Exercise
  // both states without mutating accepted data or depending on its current age.
  const originalRead = fs.readFileSync;
  let retained;
  const read = t.mock.method(fs, 'readFileSync', (path, ...args) =>
    resolve(String(path)) === resolve('maps/attack-to-d3fend.json')
      ? JSON.stringify(retained) : originalRead(path, ...args));
  syncBuiltinESMExports();
  t.after(() => { read.mock.restore(); syncBuiltinESMExports(); });
  for (const version of ['1.5.0', '1.6.0']) {
    const retainedBytes = JSON.stringify({ syntheticRetainedVersion: version, bindings });
    retained = { ...structuredClone(result.attackMap),
      source_artifact: d3fendMappingsUrl(version), source_version: version,
      checksum: `sha256:${createHash('sha256').update(retainedBytes).digest('hex')}`,
      source_artifact_byte_length: Buffer.byteLength(retainedBytes),
    };
    const malformed = await fetchMitreData({ fetchImpl: mitreFetch(stix(), [{}]) });
    assert.equal(malformed.partialFallback, true);
    assert.match(malformed.fallbackMode, /malformed publisher bindings/);
    assert.deepEqual(malformed.attackMap, retained, `preserve the complete retained ${version} document`);
    assert.notEqual(malformed.attackMap.checksum, result.attackMap.checksum,
      'fallback never adopts the attempted response checksum, even at the same URL');
  }
});

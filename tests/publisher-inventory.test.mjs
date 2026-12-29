import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPublisherInventory as check, assertCuratedCatalogSemantics } from '../scripts/lib/publisher-inventory.mjs';
import { readFileSync } from 'node:fs';
import { parseAiRmfPlaybook, parseSsdfCatalog } from '../tools/importers/framework-adapters.mjs';
import { parse80053Catalog } from '../tools/normalizers/oscal-normalize.mjs';

test('NIST 53A objective identities, targets, methods and objects survive unchanged record counts', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/oscal/800-53-sa24-subset.json', 'utf8'));
  const resources = new Map(fixture.catalog['back-matter'].resources.map(resource => [resource.uuid, resource]));
  const references = value => {
    if (Array.isArray(value)) return value.flatMap(references);
    if (!value || typeof value !== 'object') return [];
    return Object.entries(value).flatMap(([key, item]) => key === 'href' && typeof item === 'string'
      && /^#[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item) ? [item.slice(1)] : references(item));
  };
  const { 'back-matter': backMatter, ...selectedCatalog } = fixture.catalog;
  const pending = references(selectedCatalog);
  const reached = new Set();
  while (pending.length) {
    const id = pending.pop();
    if (reached.has(id)) continue;
    assert.ok(resources.has(id), `Retained publisher reference ${id} resolves`);
    reached.add(id);
    pending.push(...references(resources.get(id)));
  }
  assert.equal(backMatter.resources.length, 14);
  assert.deepEqual([...resources.keys()].sort(), [...reached].sort(), 'The subset retains every required resource and no unrelated bibliography');
  const catalog = parse80053Catalog(fixture, 'nist-oscal');
  assert.doesNotThrow(() => check('oscal-800-53', fixture, catalog.records));
  assert.equal(catalog.records[0].metadata.assessment.objectives.length, 16);
  for (const mutate of [
    (record) => { record.description = 'Shortened statement'; },
    (record) => record.metadata.assessment.objectives.pop(),
    (record) => { record.metadata.assessment.objectives[0].statement_refs = ['ac-2_smt']; },
    (record) => { record.metadata.assessment.methods[0].objects = ['Truncated object']; },
    (record) => { record.metadata.assessment.methods[0].method = 'TEST'; },
  ]) {
    const damaged = structuredClone(catalog.records);
    mutate(damaged[0]);
    assert.equal(damaged.length, catalog.records.length);
    assert.throws(() => check('oscal-800-53', fixture, damaged), /Lost NIST|Changed NIST/);
  }
});

test('SSDF preserves examples and the exact cited resource and element scope before admission', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/oscal/ssdf-context-subset.json', 'utf8'));
  const catalog = parseSsdfCatalog(fixture, '2026-08-07');
  assert.doesNotThrow(() => check('oscal-ssdf', fixture, catalog.records));
  for (const mutate of [
    (records) => records[0].metadata.implementation_examples.pop(),
    (records) => records[0].metadata.informative_references.pop(),
    (records) => { records[0].metadata.informative_references[0].cited_elements = 'Different scope'; },
    (records) => { records[0].metadata.informative_references[0].publisher_url = 'https://example.com/other'; },
  ]) {
    const damaged = structuredClone(catalog.records);
    mutate(damaged);
    assert.equal(damaged.length, catalog.records.length);
    assert.throws(() => check('oscal-ssdf', fixture, damaged), /Lost SSDF|Changed SSDF/);
  }
  assert.doesNotThrow(() => check('oscal-ssdf', fixture, catalog.records));
});

test('AI RMF preserves every decision section and rejects same-count lost prompts or actor scope', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/ai-rmf-playbook-sections.json', 'utf8'));
  const catalog = parseAiRmfPlaybook(fixture.entries, '2026-08-07');
  assert.doesNotThrow(() => check('ai-rmf', fixture.entries, catalog.records));
  for (const field of ['background', 'suggested_actions', 'documentation_prompts', 'published_references', 'ai_actors', 'topics']) {
    const damaged = structuredClone(catalog.records);
    delete damaged[0].metadata[field];
    assert.equal(damaged.length, catalog.records.length);
    assert.throws(() => check('ai-rmf', fixture.entries, damaged), /Lost AI RMF/);
  }
  assert.doesNotThrow(() => check('ai-rmf', fixture.entries, catalog.records));
});

test('same-count public projections retain complete FIPS, assigned CMMC and NARA authority meaning', () => {
  const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
  for (const [id, file, evidence] of [
    ['fips-200', 'fips-200', 'data/curated/fips-200-requirements.json'],
    ['cmmc-2', 'cmmc-practices', 'data/curated/cmmc-selected-requirements.json'],
    ['cui-policy', 'cui-policy', 'data/nara-cui-registry-manifest.json'],
    ['nist-800-37', 'tasks-800-37', 'data/curated/rmf-tasks.json'],
    ['dod-zt', 'dod-zt', 'data/curated/dod-zt/activities.json'],
    ['cisa-cpg', 'cisa-cpg', 'data/curated/cisa-cpg-goals.json'],
  ]) {
    const records = read(`data/${file}.json`).records;
    const publisher = read(evidence);
    assert.doesNotThrow(() => assertCuratedCatalogSemantics(id, records, publisher));
    const damaged = structuredClone(records);
    if (id === 'cui-policy') damaged.find((record) => record.metadata?.authorities?.length).metadata.authorities.pop();
    else damaged.find((record) => id === 'dod-zt' ? record.type === 'zt_activity' : id === 'nist-800-37' ? record.type === 'rmf_task' : id === 'fips-200' || record.type !== 'cmmc-level').description = 'Truncated obligation.';
    assert.equal(damaged.length, records.length);
    assert.throws(() => assertCuratedCatalogSemantics(id, damaged, publisher), /Lost/);
  }
});

const oscal = (controls) => ({ catalog: { groups: [{ id: 'family', controls }] } });
const control = (id) => ({ id, class: 'SP800-53' });
test('independent OSCAL count catches lost and legitimately added publisher records', () => {
  const payload = oscal([control('ac-1'), control('ac-2')]);
  assert.throws(() => check('oscal-800-53', payload, [{ id: 'AC-1' }]), /mismatch/);
  const records = [{ id: 'AC-2', type: '800-53-control' }, { id: 'AC-1', type: '800-53-control' }];
  const result = check('oscal-800-53', payload, records);
  assert.throws(() => check('oscal-800-53', payload, records.map(record => ({ ...record, type: 'requirement' }))), /Incorrect publisher record type/);
  assert.throws(() => check('oscal-800-53', payload, records.map(record => ({ ...record, status: 'withdrawn' }))), /Changed NIST control lifecycle/);
  assert.equal(result.eligible_count, 2);
  assert.equal(result.raw_count, 3);
  assert.equal(result.excluded.length, 1);
  assert.match(result.raw_identity_sha256, /^sha256:[a-f0-9]{64}$/);
});
test('silent-zero and malformed publisher shapes fail closed', () => {
  for (const payload of [{}, { catalog: {} }, { catalog: { controls: {} } }]) assert.throws(() => check('oscal-800-53', payload, []));
  assert.throws(() => check('unknown', {}, []), /Unsupported/);
  assert.throws(() => check('ai-rmf', [{ title: 'A', description: 'text' }], []), /mismatch/);
});
test('duplicate raw, normalized, imported and missing IDs fail', () => {
  assert.throws(() => check('oscal-800-53', oscal([control('ac-1'), control('ac-1')]), []), /Duplicate publisher/);
  assert.throws(() => check('oscal-800-53', oscal([control('ac-1'), control('AC-1')]), []), /Duplicate eligible/);
  assert.throws(() => check('oscal-800-53', oscal([control(null)]), []), /Missing publisher/);
  assert.throws(() => check('oscal-800-53', oscal([control('ac-1')]), [{ id: 'AC-1' }, { id: 'AC-1' }]), /Duplicate imported/);
});
test('root and nested OSCAL controls are inventoried with requirement ID projection', () => {
  assert.equal(check('oscal-800-171', { catalog: { controls: [{ id: '03.01.01', class: 'requirement', parts: [{ name: 'statement', prose: 'Publisher requirement' }] }] } }, [{ id: '3.1.1', type: '800-171-requirement', description: 'Publisher requirement' }]).eligible_count, 1);
  assert.equal(check('oscal-800-172', oscal([{ id: '03.01.01a', class: 'security_requirement', parts: [{ name: 'statement', prose: 'Publisher requirement' }] }]), [{ id: '3.1.1A', type: '800-172-requirement', description: 'Publisher requirement' }]).eligible_count, 1);
  assert.equal(check('oscal-ssdf', { catalog: { groups: [{ id: 'g', groups: [{ id: 'g2', controls: [{ id: 'po-1', controls: [{ id: 'po-1-1', parts: [{ name: 'statement', prose: 'Publisher SSDF task' }] }] }] }] }] } }, [{ id: 'PO.1.1', type: 'ssdf-task', description: 'Publisher SSDF task', metadata: { implementation_examples: [], informative_references: [] } }]).eligible_count, 1);
});
test('ATT&CK retains revoked techniques and requires publisher external IDs in both domains', () => {
  const payload = { objects: [{ id: 'attack-pattern--1', type: 'attack-pattern', revoked: true, external_references: [{ source_name: 'mitre-attack', external_id: 'T1' }] }] };
  for (const format of ['attack-enterprise', 'attack-ics']) assert.equal(check(format, payload, [{ id: 'T1' }]).eligible_count, 1);
  payload.objects[0].external_references = [];
  assert.throws(() => check('attack-ics', payload, []), /Missing publisher identity/);
});

test('ICS reconciles both publisher namespaces without accepting missing or ambiguous identities', () => {
  // Identity extracted from the official immutable v19.2 ICS STIX bundle.
  const entry = { id: 'attack-pattern--23270e54-1d68-4c3b-b763-b25607bcef80', type: 'attack-pattern',
    name: 'Role Identification', external_references: [
      { source_name: 'mitre-ics-attack', url: 'https://attack.mitre.org/techniques/T0850', external_id: 'T0850' },
    ],
  };
  const payload = { objects: [entry] };
  assert.equal(check('attack-ics', payload, [{ id: 'T0850' }]).eligible_count, 1);
  assert.throws(() => check('attack-enterprise', payload, []), /Missing publisher identity/);
  entry.external_references.push({ source_name: 'mitre-attack', external_id: 'T0850' });
  assert.equal(check('attack-ics', payload, [{ id: 'T0850' }]).eligible_count, 1);
  entry.external_references[1].external_id = 'T0999';
  assert.throws(() => check('attack-ics', payload, [{ id: 'T0850' }]), /Ambiguous publisher/);
  entry.external_references = [{ source_name: 'mitre-ics-attack' }];
  assert.throws(() => check('attack-ics', payload, []), /Missing publisher identity/);
});
test('AI RMF records explicit exclusions and rejects cleaned-empty IDs', () => {
  const result = check('ai-rmf', [{ title: ' A ', description: 'text' }, { title: 'B' }], [{ id: 'A', type: 'ai-rmf-outcome', description: 'text' }]);
  assert.equal(result.excluded.length, 1);
  assert.throws(() => check('ai-rmf', [{ title: '<b></b>', description: 'text' }], []), /Missing publisher/);
});
test('FedRAMP independently walks each section and excludes empty variants', () => {
  const payload = { CTL: { AC: { 'AC-1': { guidance: ['guide'] }, 'AC-2': {} } }, FRD: { data: { all: { D1: { definition: 'meaning' } } } }, FRR: { P: { data: { all: { S: { R1: { statement: 'rule' }, R2: { varies_by_class: { a: { statement: '' } } } } } } } }, KSI: { G: { indicators: { K1: { varies_by_class: { a: { statement: 'indicator' } } } } } } };
  const records = [
    { id: 'CTL-AC-1', type: 'control_context', description: 'guide', metadata: { fedramp_scope: { common: { guidance: ['guide'] }, classes: {} } } },
    { id: 'D1', type: 'definition', title: 'D1', description: 'meaning' },
    { id: 'R1', type: 'rule', description: 'rule', metadata: { fedramp_scope: { common: { statement: 'rule', applicable: 'all' }, classes: {} } } },
    { id: 'K1', type: 'key_security_indicator', description: '', metadata: { fedramp_scope: { common: {}, classes: { a: { statement: 'indicator' } } } } },
  ];
  const result = check('fedramp-2026', payload, records);
  assert.equal(result.raw_count, 6);
  assert.equal(result.eligible_count, 4);
  assert.equal(result.excluded.length, 2);
  assert.throws(() => check('fedramp-2026', payload, [...records, { id: 'R2' }]), /unexpected/);
  delete payload.FRR.P.data;
  assert.throws(() => check('fedramp-2026', payload, records), /Invalid publisher object/);
});

test('Rev2 CSV inventories decoded publisher rows and catches lost and duplicate requirements', () => {
  const csv = 'Family,Identifier,Security Requirement,Discussion\r\nAccess,3.1.1,"Requirement, quoted","Two\nlines"\r\nAccess,3.1.2,Other,Text\r\n';
  assert.equal(check('csv-800-171-rev2', csv, [{ id: '3.1.1' }, { id: '3.1.2' }]).eligible_count, 2);
  assert.throws(() => check('csv-800-171-rev2', csv, [{ id: '3.1.1' }]), /mismatch/);
  assert.throws(() => check('csv-800-171-rev2', csv.replace('3.1.2', '3.1.1'), []), /Duplicate publisher/);
  assert.throws(() => check('csv-800-171-rev2', csv + 'Access,,Requirement,Text\n', []), /Missing publisher/);
  assert.throws(() => check('csv-800-171-rev2', csv + '"unfinished', []), /unterminated/);
});

test('D3FEND independently traverses graph links with explicit unreachable and structural exclusions', () => {
  const payload = { '@graph': [
    { '@id': 'd3f:Detect' },
    { '@id': 'd3f:Parent', 'd3f:enables': { '@id': 'd3f:Detect' } },
    { '@id': 'd3f:A', 'd3f:d3fend-id': 'D3-A', 'rdfs:subClassOf': [{ '@id': 'd3f:Parent' }] },
    { '@id': 'd3f:B', 'd3f:d3fend-id': 'D3-B', 'rdfs:subClassOf': { '@id': 'd3f:B' } },
  ] };
  const result = check('d3fend', payload, [{ id: 'D3-A' }]);
  assert.equal(result.raw_count, 4);
  assert.equal(result.excluded.length, 3);
  assert.ok(result.excluded.some((entry) => entry.id === 'd3f:B' && /no reachable/.test(entry.reason)));
  assert.throws(() => check('d3fend', payload, []), /mismatch/);
  payload['@graph'].push({ '@id': 'd3f:C', 'd3f:d3fend-id': 'D3-A' });
  assert.throws(() => check('d3fend', payload, []), /Duplicate publisher technique/);
});

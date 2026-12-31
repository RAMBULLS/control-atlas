import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolveRedundantPublisherReference, rejectInvalidPublisherIdentifier } from '../tools/importers/reference-dispositions.mjs';
import { parseCategoryList, parseCategoryDetail, parseRegistryMarkingIdentity } from '../scripts/fetch-nara-cui-registry.mjs';
import { buildCisaCpgCatalog, buildDodRaiPublicCatalog, buildFips199Catalog } from '../tools/importers/framework-adapters.mjs';
import { assertCuratedCatalogSemantics } from '../scripts/lib/publisher-inventory.mjs';
import cisaGoals from '../data/curated/cisa-cpg-goals.json' with { type: 'json' };
import cisaCatalog from '../data/cisa-cpg.json' with { type: 'json' };
import fips199 from '../data/curated/fips-199-impact.json' with { type: 'json' };
import raiGuidance from '../data/curated/dod-rai-guidance.json' with { type: 'json' };
import raiCatalog from '../data/dod-rai.json' with { type: 'json' };
import { CATALOGS, buildNodes, buildLibrarySearch } from '../scripts/build-framework-data.mjs';
import { loadSourceRegistry } from '../tools/validators/source-registry.mjs';
import { assertCategoryProjection, publishedCategories } from './helpers/cui-evidence.mjs';
import nara from '../data/nara-cui-registry-manifest.json' with { type: 'json' };
import { createFederalGraphRuntime } from '../src/app/runtime.mjs';

test('CUI publisher markings resolve to the exact native category in document and indexed search', () => {
  const registry = loadSourceRegistry(JSON.parse(readFileSync('data/source-registry.json', 'utf8')));
  const native = buildNodes(registry, { catalogs: CATALOGS.filter(([, id]) => id === 'cui-policy'), readCatalog: (path) => JSON.parse(readFileSync(path, 'utf8')) });
  const library = buildLibrarySearch({ ...native, sources: registry.sources, edges: [] });
  const expected = new Map();
  for (const [id, source] of publishedCategories(nara)) {
    for (const marking of [source.banner_marking, ...Object.values(source.alternative_banner_markings || {})]) {
      if (!marking) continue;
      const codes = marking.match(/\bCUI\/\/[A-Z0-9]+(?:[-/][A-Z0-9]+)*/gi) || [];
      if (codes.length !== 1) continue;
      const [code] = codes;
      if (!expected.has(code)) expected.set(code, new Set());
      expected.get(code).add('cui-policy:' + id);
    }
  }
  const fields = [...new Set(library.documents.flatMap(document => Object.keys(document)))].filter(field => field !== 'identifier_aliases');
  for (const search of [library, { identifier_aliases: library.identifier_aliases, indexed_transport: { format: 'columns-v1', fields, columns: fields.map((field) => library.documents.map((document) => document[field])) } }]) {
    const runtime = createFederalGraphRuntime({ nodes: [], edges: [], sources: registry.sources, evidence: [], librarySearch: search });
    for (const [marking, ids] of expected) {
      const matches = runtime.searchLibrary(marking);
      assert.deepEqual(matches.map(document => document.id).sort(), [...ids].sort(), marking);
    }
  }
});

test('CUI category projections follow publisher revisions and reject equally sized substitutions', () => {
  const one = { slug: 'first', status: 'OK', authorities: [{ authority_citation: 'First' }] };
  const two = { slug: 'second', status: 'OK', authorities: [{ authority_citation: 'Second' }] };
  const manifest = { publisher_inventory: { record_ids: ['CATEGORY-FIRST', 'CATEGORY-SECOND'] }, results: [one, two] };
  const categories = [one, two].map(entry => ({ metadata: {
    item_id: 'CATEGORY-' + entry.slug.toUpperCase(), cui_registry: { authorities: structuredClone(entry.authorities) },
  } }));
  assertCategoryProjection(manifest, categories);
  const corrected = { authority_citation: 'Updated' };
  one.authorities[0] = corrected;
  assert.throws(() => assertCategoryProjection(manifest, categories), /publisher authorities/);
  categories[0].metadata.cui_registry.authorities[0] = structuredClone(corrected);
  assertCategoryProjection(manifest, categories);
  one.authorities.push({ authority_citation: 'Supplement' });
  assert.throws(() => assertCategoryProjection(manifest, categories), /publisher authorities/);
  categories[0].metadata.cui_registry.authorities = structuredClone(one.authorities);
  assertCategoryProjection(manifest, categories);
  assert.throws(() => assertCategoryProjection(manifest, [categories[0], categories[0]]), assert.AssertionError);
  manifest.results.pop();
  manifest.publisher_inventory.record_ids.pop();
  assert.throws(() => assertCategoryProjection(manifest, categories), assert.AssertionError);
  assertCategoryProjection(manifest, categories.slice(0, 1));
});

test('FIPS 199 preserves all nine definitions, system aggregation and actual examples', () => {
  const records = buildFips199Catalog('2026-08-01').records;
  assert.doesNotThrow(() => assertCuratedCatalogSemantics('fips-199', records, fips199));
  for (const field of ['confidentiality', 'system', 'example-4', 'source']) {
    const damaged = structuredClone(records);
    damaged[0].metadata.document_sections.find((section) => section.id === field).structured_content[0].text = 'Changed';
    assert.equal(damaged.length, records.length);
    assert.throws(() => assertCuratedCatalogSemantics('fips-199', damaged, fips199), /Lost FIPS 199/);
  }
});

test('DoD AI retains six SHIELD activities and illustrative public tool context', () => {
  const current = buildDodRaiPublicCatalog(raiCatalog.records[0].source.snapshot_date);
  assert.deepEqual(JSON.parse(JSON.stringify(current)), raiCatalog);
  assert.doesNotThrow(() => assertCuratedCatalogSemantics('dod-rai', current.records, raiGuidance));
  const damaged = structuredClone(current.records);
  damaged.find((record) => record.id === 'PRINCIPLE-TOOLS').metadata.document_sections[0].structured_content[0].items.pop();
  assert.throws(() => assertCuratedCatalogSemantics('dod-rai', damaged, raiGuidance), /Lost illustrative AIA/);
  for (const step of raiGuidance.shield) {
    const missing = structuredClone(current.records);
    const record = missing.find((entry) => entry.id === step.id);
    record.metadata.document_sections = record.metadata.document_sections.filter((section) => section.id !== 'atlas-example');
    assert.throws(() => assertCuratedCatalogSemantics('dod-rai', missing, raiGuidance), /Lost SHIELD practical context/);
  }
});

test('all 34 voluntary CISA goals preserve seven fields and every original list item', async () => {
  const { parse } = await import('node-html-parser');
  const root = parse(readFileSync('tests/fixtures/cisa-cpg-goals.html', 'utf8'));
  const headings = root.querySelectorAll('dt');
  const details = root.querySelectorAll('dd');
  assert.equal(headings.length, 34);
  assert.equal(details.length, 34);
  assert.equal(details.reduce((total, detail) => total + detail.querySelectorAll('li').length, 0), 296);
  const compact = (value) => value.replace(/\s+/g, ' ').trim();
  for (const [index, goal] of cisaGoals.goals.entries()) {
    assert.equal(compact(headings[index].text), `${goal.title} (${goal.id})`);
    const labels = details[index].querySelectorAll('strong').map((node) => compact(node.text).replace(/:$/, ''));
    assert.deepEqual(labels, goal.sections.map((section) => section.heading));
    assert.deepEqual(details[index].querySelectorAll('ul').map((list) => list.querySelectorAll('li').map((node) => compact(node.text))), goal.sections.map((section) => section.items));
    assert.ok(root.querySelector(`[id="${goal.anchor}"]`));
  }
  const current = buildCisaCpgCatalog();
  assert.deepEqual(JSON.parse(JSON.stringify(current)), cisaCatalog);
  assert.doesNotThrow(() => assertCuratedCatalogSemantics('cisa-cpg', current.records, cisaGoals));
  const mfa = current.records.find((record) => record.id === '3.F');
  assert.deepEqual(mfa.metadata.document_sections.filter((section) => ['Cost', 'Impact', 'Ease of Implementation'].includes(section.title)).map((section) => section.structured_content[0].items), [['Moderate'], ['High'], ['Moderate']]);
  const damaged = structuredClone(current.records);
  damaged.find((record) => record.id === '3.F').metadata.document_sections.find((section) => section.title === 'Cost').structured_content[0].items[0] = 'Low';
  assert.equal(damaged.length, current.records.length);
  assert.throws(() => assertCuratedCatalogSemantics('cisa-cpg', damaged, cisaGoals), /Lost CISA Cost/);
});

const row = (id, number, extra = {}) => ({ id, locator: `official.xlsx#sheet=One&row=${number}`, mapping_kind: 'csf_2', collaborator: 'Publisher', architecture_component: 'PEP', product: 'Product', target_id: 'PR.PS-01', relationship_parse_status: 'explicit', source_fragments: [{ source_key: 'publisher-workbook' }], ...extra });
test('redundant notes point to all earlier native assertions without choosing a direction', () => {
  const first = row('first', 2, { relationship: 'Supports (integral to)' });
  const second = row('second', 3, { relationship: 'Is supported by (precedes)' });
  const duplicate = row('duplicate', 4, { relationship: 'PR.PS-01 (already listed)', relationship_parse_status: 'unresolved' });
  assert.deepEqual(resolveRedundantPublisherReference(duplicate, [first, second, duplicate]).mapping_ids, ['first', 'second']);
  assert.equal(resolveRedundantPublisherReference(duplicate, [row('different', 2, { product: 'Other' }), duplicate]), null);
  assert.equal(resolveRedundantPublisherReference({ ...duplicate, relationship: 'unclear' }, [first]), null);
});
test('same-as-previous requires the exact earlier row and edition/context', () => {
  const duplicate = row('dup', 4, { relationship: 'Also maps to PR.PS-01 (same as previous row)', relationship_parse_status: 'unresolved' });
  assert.equal(resolveRedundantPublisherReference(duplicate, [row('far', 2)]), null);
  assert.equal(resolveRedundantPublisherReference(duplicate, [row('wrong-edition', 3, { mapping_kind: 'csf_1_1' })]), null);
  assert.deepEqual(resolveRedundantPublisherReference(duplicate, [row('previous', 3)]).mapping_ids, ['previous']);
});
test('all six retained workbook shorthand notes have source-linked duplicate dispositions', () => {
  const mappings = JSON.parse(readFileSync('data/curated/nist-zt/mappings.json')).records;
  const notes = mappings.filter((entry) => entry.relationship_parse_status === 'unresolved');
  assert.equal(notes.length, 6);
  for (const note of notes) assert.ok(resolveRedundantPublisherReference(note, mappings)?.mapping_ids.length, note.id);
});
test('invalid publisher identifiers are rejected without guessed corrections', () => {
  const mapping = { target_catalog: 'nist-csf-1.1', target_id: 'PT.PT-1', source_locator: 'official.xlsx#row=4' };
  const ids = new Set(['PR.PT-1']);
  assert.throws(() => rejectInvalidPublisherIdentifier(mapping, ids), /complete attested/);
  const rejection = rejectInvalidPublisherIdentifier(mapping, ids, { source_sha256: `sha256:${createHash('sha256').update(JSON.stringify([...ids])).digest('hex')}`, record_ids: [...ids], source_url: 'https://www.nist.gov/' });
  assert.equal(rejection.status, 'rejected_invalid_publisher_identifier');
  assert.equal(rejection.replacement_id, undefined);
  assert.equal(rejectInvalidPublisherIdentifier({ ...mapping, target_id: 'PR.PT-1' }, ids), null);
});
test('NARA marking-table identity preserves a listed category despite a broken detail URL', () => {
  const html = '<table><tr><td><a href="/cui/registry/category-detail/cui/registry/category-detail/privileged-safety-info">Privileged Safety Information</a></td><td></td><td>CUI</td><td>PSI</td><td>Defense</td></tr></table>';
  const item = parseRegistryMarkingIdentity(html, 'privileged-safety-info');
  assert.equal(item.title, 'Privileged Safety Information'); assert.equal(item.category_marking, 'PSI'); assert.equal(item.designation, 'CUI-BASIC');
  assert.deepEqual(item.authorities, []); assert.equal(item.last_modified, null);
  assert.throws(() => parseRegistryMarkingIdentity('<table></table>', 'missing'), /0 identities/);
});


test('NARA authority extraction follows table structure, publisher paths and conditional markings', () => {
  const detail = (slug) => parseCategoryDetail(readFileSync(`tests/fixtures/nara/${slug}.html`, 'utf8'), slug);
  const occ = detail('occ-mto-agreements');
  assert.equal(occ.designation, 'CUI-BASIC');
  assert.equal(occ.authorities.length, 1);
  assert.equal(occ.authorities[0].authority_citation, '46 USC 40306');
  const psi = detail('privileged-safety-info');
  assert.equal(psi.authorities.length, 2);
  assert.ok(psi.authorities.some((row) => row.authority_citation.includes('115-232')));
  assert.ok(psi.authorities.some((row) => row.authority_citation.includes('10 USC 185')));
  const health = detail('health-info');
  assert.equal(health.banner_marking, 'CUI//SP-HLTH');
  assert.equal(health.banner_marking_context, 'Specified Authorities');
  assert.equal(health.designation, 'MIXED');
  const substances = detail('controlled-substances');
  assert.equal(substances.banner_marking, 'CUI//SP-SUB');
  assert.ok(substances.authorities.some((row) => row.banner_marking === 'CU//SP-SUB'));
  for (const [slug, count] of [['nato-restricted', 1], ['nato-unclassified', 2]]) {
    const nato = detail(slug);
    assert.equal(nato.banner_marking, null);
    assert.equal(nato.designation, 'CUI-SPECIFIED');
    assert.equal(nato.authorities.length, count);
    assert.equal(nato.authorities[0].authority_citation, 'United States Security Authority for NATO, Instruction 1-07');
    assert.ok(nato.authorities.every((row) => row.banner_marking === null && row.sanctions === null));
  }
  const withoutBanner = (heading, extra = '') => parseCategoryDetail(
    '<table><tr><th>Safeguarding and/or Dissemination Authority</th><th>Basic or Specified</th>' +
    `<th>${heading}</th></tr><tr><td>Source</td><td>Specified</td><td>Penalty</td>${extra}</tr></table>`, 'example',
  );
  const [authority] = withoutBanner('Sanctions').authorities;
  assert.equal(authority.sanctions, 'Penalty');
  assert.equal(authority.banner_marking, null);
  assert.deepEqual(withoutBanner('Other').authorities, []);
  assert.deepEqual(withoutBanner('Sanctions', '<td>Unexpected</td>').authorities, []);
  const unknown = parseCategoryDetail('<h1>CUI Category: Example</h1><h2>Banner Marking: CUI</h2>', 'example');
  assert.equal(unknown.designation, 'UNKNOWN');
  assert.deepEqual(unknown.authorities, []);
  const list = '<table><tr><th>Organizational Index Grouping</th><th>Categories</th></tr><tr><td>Defense</td><td>' +
    '<a href="/cui/registry/category-detail/cui/registry/category-detail/privileged-safety-info">PSI</a>' +
    '<a href="https://www.archives.gov/cui/registry/category-detail/nuclear-security-related-info.html">SRI</a>' +
    '<a href="https://example.com/cui/registry/category-detail/foreign">Foreign</a></td></tr></table>';
  const parsed = parseCategoryList(list);
  assert.deepEqual(parsed.map((row) => row.slug), ['privileged-safety-info', 'nuclear-security-related-info']);
  assert.equal(parsed[0].detail_url, 'https://www.archives.gov/cui/registry/category-detail/cui/registry/category-detail/privileged-safety-info');
  assert.ok(parsed[1].detail_url.endsWith('nuclear-security-related-info.html'));
});

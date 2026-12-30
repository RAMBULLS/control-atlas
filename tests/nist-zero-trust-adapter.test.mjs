import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { admittedBuildPages, labelRetainedPages, nistPageId } from '../scripts/lib/nist-build-pages.mjs';
import { publishedBytes, saveNativeInventory } from '../scripts/lib/publisher-native-proof.mjs';
import { nistZeroTrustPageUnits } from '../tools/importers/native-unit-inventories.mjs';
import test from 'node:test';
import { discoverNistBuilds, nistCollaborators, parseNistBuildPage, parseSp800207A, parseSp800207Core } from '../tools/importers/nist-zero-trust-adapter.mjs';
import { buildNistZeroTrustCatalog } from '../tools/importers/framework-adapters.mjs';
import { assertPublisherVolume } from './helpers/publisher-volume.mjs';

const manifest = JSON.parse(readFileSync('data/curated/nist-zt/nist-source-manifest.json', 'utf8'));
const builds = JSON.parse(readFileSync('data/curated/nist-zt/sp1800-35-builds.json', 'utf8')).records;
const mappings = JSON.parse(readFileSync('data/curated/nist-zt/mappings.json', 'utf8')).records;

test('SP 800-207 parser extracts the seven tenets and eleven logical components from located lines', () => {
  const fragments = JSON.parse(readFileSync('data/curated/nist-zt/source-fragments/sp800-207.json', 'utf8'));
  const parsed = parseSp800207Core(fragments);
  assert.equal(parsed.tenets.length, 7);
  assert.equal(parsed.components.length, 11);
  assert.equal(parsed.components.filter((entry) => entry.component_class === 'core').length, 3);
  assert.ok([...parsed.tenets, ...parsed.components].every((entry) => entry.source_fragments.length > 0));
});

test('SP 800-207A parser extracts every labeled cloud-native zero trust requirement', () => {
  const fragments = JSON.parse(readFileSync('data/curated/nist-zt/source-fragments/sp800-207a.json', 'utf8'));
  const parsed = parseSp800207A(fragments);
  assert.equal(parsed.requirements.length, 11);
  assert.deepEqual(parsed.requirements.map((entry) => entry.id), [
    'ID-SEG-REC-1', 'ID-SEG-REC-2', 'ID-SEG-REC-3', 'ID-SEG-REC-4', 'ID-SEG-REC-5',
    'MON-CNA-REQ-1', 'MON-CNA-REQ-2', 'MON-CNA-REQ-3', 'MON-CNA-REQ-4',
    'MON-DATA-USE-1', 'MON-DATA-USE-2',
  ]);
  assert.ok(parsed.requirements.every((entry) => entry.source_fragments.length > 0));
});

test('NIST SP 1800-35 corpus reconciles discovered builds and both page types', () => {
  const pages = manifest.sources.filter((source) => /^SP180035-/.test(source.source_key));
  assert.ok(builds.length > 0);
  assert.equal(new Set(builds.map((build) => build.id)).size, builds.length);
  assert.equal(new Set(pages.map((page) => page.source_key)).size, pages.length);
  assert.equal(manifest.reconciliation.sp1800_35_builds_discovered, builds.length);
  assert.equal(manifest.reconciliation.sp800_207a_requirements, 11);
  assert.equal(manifest.reconciliation.sp1800_35_builds_ingested, builds.length);
  assert.equal(manifest.reconciliation.sp1800_35_architecture_pages, pages.filter((page) => page.role === 'architecture').length);
  assert.equal(manifest.reconciliation.sp1800_35_implementation_guides, pages.filter((page) => page.role === 'implementation_guide').length);
  assert.equal(manifest.reconciliation.failed_pages, 0);
  assert.equal(manifest.reconciliation.synthetic_records, 0);
  assert.match(manifest.repository.commit, /^[a-f0-9]{40}$/);
  assert.deepEqual(pages.map((page) => page.source_key).sort(), builds.flatMap((build) =>
    ['architecture', 'implementation_guide'].map((role) => `${build.id}-${role}`)).sort());
  assert.ok(manifest.sources.filter((source) => /^SP180035-/.test(source.source_key))
    .every((source) => source.artifact_url.includes(`/${manifest.repository.commit}/`)));
  // This compares retained ingestion evidence; original discovery HTML is not
  // retained, so it does not claim independent raw publisher enumeration.
  for (const build of builds) {
    assert.equal(build.id, `SP180035-${build.code}`);
    assert.deepEqual(build.source_pages.map((page) => page.role).sort(), ['architecture', 'implementation_guide']);
    for (const page of build.source_pages) {
      const source = pages.find((entry) => entry.source_key === `${build.id}-${page.role}`);
      for (const field of ['url', 'artifact_url', 'sha256', 'byte_length', 'sections']) assert.equal(page[field], source[field]);
      assert.equal(page.sections, (page.role === 'architecture' ? build.architecture_sections : build.implementation_sections).length);
    }
  }
  assert.ok(builds.every((build) => build.architecture_sections.length > 0 && build.implementation_sections.length > 0));
  assert.deepEqual(builds.find((build) => build.code === 'E1B3').related_build_codes, ['E1B2']);
  assert.ok(builds.every((build) => build.source_pages.every((page) => /^sha256:[a-f0-9]{64}$/.test(page.sha256) && page.artifact_url.includes(`/${manifest.repository.commit}/`))));
});

test('NIST SP 1800-35 keeps the official collaborator roster distinct from mapping-workbook labels', () => {
  const catalog = buildNistZeroTrustCatalog('2026-08-13', 'data/curated/nist-zt');
  assertPublisherVolume('nist-zt', 'data/nist-zt.json', catalog.records.length);
  const roster = catalog.records.filter((record) => record.type === 'zt_collaborator');
  const mappingContributors = catalog.records.filter((record) => record.type === 'zt_mapping_contributor');
  const overview = JSON.parse(readFileSync('data/curated/nist-zt/sp1800-35-overview.json', 'utf8'));
  const table = overview.sections.flatMap(section => section.structured_content)
    .find(block => block.caption === 'Technology Partners/Collaborators');
  const names = table.rows.slice(table.header_row_count || 0).flat().map(cell => cell.text.trim()).filter(Boolean);
  assert.deepEqual(roster.map(record => record.title), names);
  assert.deepEqual(mappingContributors.map((record) => record.title).sort(),
    [...new Set(mappings.map((mapping) => mapping.collaborator).filter(Boolean))].sort());
  assert.ok(mappingContributors.every((record) => record.metadata.publisher_field === 'Collaborator'));
  assert.ok(catalog.records.filter((record) => record.type === 'zt_product_component')
    .every((record) => mappingContributors.some((contributor) => contributor.id === record.metadata.parent_id)));
});

test('NIST SP 1800-35 HTML parser preserves native table structure without altering canonical source fragments', () => {
  const html = `
    <article>
      <h1>Synthetic Zero Trust Build<a class="headerlink" href="#top">#</a></h1>
      <section id="technologies">
        <h2>Technologies<a class="headerlink" href="#technologies">#</a></h2>
        <p>Lead paragraph before table.</p>
        <table>
          <caption><p>Table 1 - Synthetic Products</p><a class="headerlink" href="#table-1">#</a></caption>
          <thead>
            <tr>
              <th scope="col" rowspan="2"><p>Component</p></th>
              <th scope="colgroup" colspan="2"><p>Implementation Details</p></th>
            </tr>
            <tr>
              <th scope="col" colspan="1"><p>Product</p></th>
              <th scope="col" rowspan="0"><p>Function</p></th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row"><p>PE</p></th>
              <td>
                <p>Policy Engine A<br>
Policy Engine B</p>
                <p>Second paragraph wrapped
 across lines.</p>
              </td>
              <td><p>   </p></td>
            </tr>
            <tr>
              <th scope="invalid" colspan="bad"><p>PEP</p></th>
              <td scope="col">
                <p>Intro:</p>
                <ul>
                  <li>Gateway one</li>
                  <li>Gateway two</li>
                </ul>
              </td>
              <td></td>
            </tr>
          </tbody>
        </table>
        <ul>
          <li>Ordinary list item one</li>
          <li>Ordinary list item two</li>
        </ul>
        <pre>sudo zt-check --verify</pre>
        <p>Trailing paragraph after table.</p>
      </section>
      <section id="no-thead-table">
        <h2>Unheaded Table</h2>
        <table>
          <tbody>
            <tr>
              <td>Component</td>
              <td>Product</td>
            </tr>
            <tr>
              <th scope="row">PA</th>
              <td>Controller</td>
            </tr>
          </tbody>
        </table>
      </section>
    </article>
  `;
  const url = 'https://example.test/build.html';
  const pageId = 'nist-sp-1800-35-synthetic';
  const parsed = parseNistBuildPage(html, pageId, url);
  assert.equal(parsed.title, 'Synthetic Zero Trust Build');
  assert.equal(parsed.sections.length, 2);

  const technologies = parsed.sections[0];
  assert.equal(technologies.id, 'technologies');
  assert.deepEqual(technologies.structured_content, [
    { type: 'paragraph', text: 'Lead paragraph before table.' },
    {
      type: 'table',
      caption: 'Table 1 - Synthetic Products',
      header_row_count: 2,
      rows: [
        [
          { text: 'Component', header: true, scope: 'col', row_span: 2 },
          { text: 'Implementation Details', header: true, scope: 'colgroup', col_span: 2 },
        ],
        [
          { text: 'Product', header: true, scope: 'col' },
          { text: 'Function', header: true, scope: 'col' },
        ],
        [
          { text: 'PE', header: true, scope: 'row' },
          { text: 'Policy Engine A\nPolicy Engine B\n\nSecond paragraph wrapped across lines.' },
          { text: '' },
        ],
        [
          { text: 'PEP', header: true },
          { text: 'Intro:\n\nGateway one\nGateway two' },
          { text: '' },
        ],
      ],
    },
    { type: 'unordered_list', items: ['Ordinary list item one', 'Ordinary list item two'] },
    { type: 'code', text: 'sudo zt-check --verify' },
    { type: 'paragraph', text: 'Trailing paragraph after table.' },
  ]);

  const expectedFragmentTexts = [
    'Lead paragraph before table.',
    'Table 1 - Synthetic Products',
    'Component',
    'Implementation Details',
    'Product',
    'Function',
    'PE',
    'Policy Engine A\n\nPolicy Engine B',
    'Second paragraph wrapped\n across lines.',
    'PEP',
    'Intro:',
    'Gateway one\nGateway two',
    'Ordinary list item one\nOrdinary list item two',
    'sudo zt-check --verify',
    'Trailing paragraph after table.',
  ];
  assert.equal(technologies.source_fragments.length, expectedFragmentTexts.length);
  expectedFragmentTexts.forEach((text, index) => {
    const fragment = technologies.source_fragments[index];
    assert.equal(fragment.source_key, pageId);
    assert.equal(fragment.locator, `${url}#technologies:block-${index + 1}`);
    assert.equal(fragment.text, text);
    assert.equal(fragment.checksum, `sha256:${createHash('sha256').update(text).digest('hex')}`);
    assert.equal(fragment.extraction_method, 'explicit-html-markup');
  });

  const unheaded = parsed.sections[1];
  assert.equal(unheaded.id, 'no-thead-table');
  assert.deepEqual(unheaded.structured_content, [
    {
      type: 'table',
      rows: [
        [{ text: 'Component' }, { text: 'Product' }],
        [{ text: 'PA', header: true, scope: 'row' }, { text: 'Controller' }],
      ],
    },
  ]);
  assert.equal('caption' in unheaded.structured_content[0], false);
  assert.equal('header_row_count' in unheaded.structured_content[0], false);
  assert.deepEqual(unheaded.source_fragments, []);
});

test('collaborators follow the named publisher table through movement, additions and removals', () => {
  const overview = html => parseNistBuildPage(`<article><section id="intro">
    <p>Unrelated paragraph</p><p>Technology Collaborators who participated in this project</p>
    <table><caption>Technology Partners/Collaborators</caption><tbody><tr>${html}</tr></tbody></table>
    <p>Unrelated conclusion</p></section></article>`, 'nist-sp-1800-35', 'https://pages.nist.gov/zero-trust-architecture/');
  const before = nistCollaborators(overview('<td><p>A</p></td><td>B</td>'));
  assert.deepEqual(before.roster.map(row => row.text), ['A', 'B']);
  assert.match(before.roster[0].locator, /block-3$/);
  const after = nistCollaborators(overview('<td>B</td><td>C</td><td>D</td>'));
  assert.deepEqual(after.roster.map(row => row.text), ['B', 'C', 'D']);
  assert.throws(() => nistCollaborators(overview('<td>C</td><td>C</td>')), /duplicate/);
  assert.throws(() => nistCollaborators(overview('<td> </td>')), /Empty/);
});

test('every NIST build pairs by ID with an admitted architecture and guide regardless of order or quantity', () => {
  const base = 'https://pages.nist.gov/zero-trust-architecture/';
  const architecture = id => `<a href="VolumeB/appendices/Appendix-${id}.html">Build (${id})</a>`;
  const guide = id => `<a href="VolumeC/HowTo-${id}.html">Steps (${id})</a>`;
  const pair = id => architecture(id) + guide(id);
  assert.deepEqual(discoverNistBuilds(guide('E4B9') + pair('E1B3') + architecture('E4B9'), base)
    .map(build => build.code), ['E1B3', 'E4B9']);
  assert.equal(discoverNistBuilds(pair('E1B3'), base).length, 1);
  for (const extra of [guide('E2B2'), architecture('E2B2')]) {
    assert.throws(() => discoverNistBuilds(pair('E1B3') + extra, base), /every discovered build/);
  }
  assert.throws(() => discoverNistBuilds(pair('E4B9').replace('VolumeC/', 'https://other.invalid/VolumeC/'), base), /Untrusted/);
  assert.throws(() => discoverNistBuilds(pair('E4B9').replace('(E4B9)', '(E1B3)'), base), /Inconsistent/);
});

test('only a complete independently observed page pair can extend an admitted NIST publication', t => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'data/curated/nist-zt');
  mkdirSync(folder, { recursive: true });
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const template = registry.artifacts.find(item => item.publication_source_id === 'nist-sp-1800-35' &&
    item.id.endsWith('-architecture') && !item.metadata);
  const previous = { publications: [{ id: template.publication_source_id }], artifacts: [template] };
  const commit = 'a'.repeat(40);
  const code = 'E91B82';
  const locator = `VolumeB/appendices/Appendix-${code}.html`;
  const sources = ['architecture', 'implementation_guide'].map((role, index) => {
    const path = index ? `VolumeC/HowTo-${code}.html` : locator;
    return { source_key: `SP180035-${code}-${role}`, role, sections: 2,
      url: `https://pages.nist.gov/zero-trust-architecture/${path}`,
      artifact_url: `https://raw.githubusercontent.com/usnistgov/zero-trust-architecture/${commit}/${path}`,
      sha256: `sha256:${createHash('sha256').update(role).digest('hex')}`, byte_length: role.length,
      retrieved_at: '2026-09-01T12:00:00Z' };
  });
  const publish = rows => writeFileSync(join(folder, 'nist-source-manifest.json'),
    JSON.stringify({ repository: { commit }, sources: rows }));
  publish(sources);
  const pair = sources.map(entry => {
    const name = `NIST SP 1800-35 ${code} ${entry.role}`;
    return { ...template, id: nistPageId(entry), name, display_name: name, artifact_url: entry.artifact_url,
      sha256: entry.sha256, byte_length: entry.byte_length, retrieved_at: '2026-09-01', record_count: entry.sections };
  });
  const inputs = {
    overviewHtml: `<a href="${locator}">Build</a><table><caption><span class="caption-text">Technology Partners/Collaborators</span><a>#</a></caption><tr><td>Example</td></tr></table>`,
    htmlSources: sources.map(row => ({ id: row.source_key })),
  };
  const { units, exclusions } = nistZeroTrustPageUnits(inputs);
  assert.equal(units.find(unit => unit.title === 'Example').locator, 'Technology Partners/Collaborators');
  assert.throws(() => nistZeroTrustPageUnits({ ...inputs, htmlSources: inputs.htmlSources.slice(1) }), /lacks acquired/);
  assert.throws(() => admittedBuildPages(root, previous, pair), /evidence/);
  saveNativeInventory(root, 'fetch-nist-zero-trust', 'nist-zt', { scope: 'SP 1800-35 test overview',
    record_ids: units.map(unit => unit.id).sort(), record_count: units.length, native_units: units, exclusions },
  sources.map(row => publishedBytes(row.source_key, row.artifact_url, row.sha256, row.byte_length, row.retrieved_at)));
  assert.deepEqual(admittedBuildPages(root, previous, pair), pair);
  assert.throws(() => admittedBuildPages(root, previous, pair.slice(1)), /requires/);
  for (const change of [{ id: 'unrelated' }, { authority_class: 'other' }, { publication_source_id: 'new' },
    { artifact_url: 'https://example.org/' }, { sha256: pair[1].sha256 }, { record_count: 3 }]) {
    assert.throws(() => admittedBuildPages(root, previous, [{ ...pair[0], ...change }, pair[1]]), /identities|requires/);
  }
  for (const change of [{ retrieved_at: '2026-09-02T12:00:00Z' }, { url: 'https://example.org/' },
    { artifact_url: sources[1].artifact_url }, { sha256: pair[1].sha256 }]) {
    publish([{ ...sources[0], ...change }, sources[1]]);
    assert.throws(() => admittedBuildPages(root, previous, pair), /Unverified/);
  }
  const retained = structuredClone(pair);
  labelRetainedPages(retained, []);
  assert.ok(retained.every(item => item.metadata.retained_prior_build));
  labelRetainedPages(retained, pair.map(item => item.id));
  assert.deepEqual(retained, pair);
});

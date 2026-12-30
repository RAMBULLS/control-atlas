import assert from 'node:assert/strict';
import test from 'node:test';
import { collectStructuredAssets } from '../scripts/discover-nist-structured-assets.mjs';
import {
  extractNistPagesInventory,
  extractStructuredAssets,
  selectStructuredAssetCandidatePages,
} from '../scripts/lib/nist-pages-discovery.mjs';

test('NIST Pages discovery inventories and classifies every table project', () => {
  const html = `
    <table><tbody>
      <tr><th>Repo Name</th><th>Description</th></tr>
      <tr><td><a href="../zero-trust-architecture/">zero-trust-architecture</a></td><td>Implementing a Zero Trust Architecture</td></tr>
      <tr><td><a href="/OSCAL/">OSCAL</a></td><td>Open Security Controls Assessment Language</td></tr>
      <tr><td><a href="/fds/">fds</a></td><td>Fire Dynamics Simulator</td></tr>
    </tbody></table>`;
  const entries = extractNistPagesInventory(html);
  assert.equal(entries.length, 3);
  assert.equal(entries.find((entry) => entry.repo_name === 'zero-trust-architecture').disposition, 'candidate');
  assert.ok(entries.find((entry) => entry.repo_name === 'OSCAL').topics.includes('security-controls'));
  assert.deepEqual(entries.find((entry) => entry.repo_name === 'fds').reason, 'no-cybersecurity-or-governance-title-signal');
  assert.equal(entries.find((entry) => entry.repo_name === 'zero-trust-architecture').url, 'https://pages.nist.gov/zero-trust-architecture/');
});

test('structured asset discovery finds data files and bounded relevant child pages', () => {
  const html = `
    <a href="Mappings.html">Mappings</a>
    <a href="downloads/control-map.xlsx#sheet">Control map</a>
    <a href="/project/data/catalog.json">JSON catalog</a>
    <a href="guide.html">Ordinary guide</a>`;
  assert.deepEqual(extractStructuredAssets(html, 'https://pages.nist.gov/project/').map((asset) => [asset.format, asset.url]), [
    ['json', 'https://pages.nist.gov/project/data/catalog.json'],
    ['xlsx', 'https://pages.nist.gov/project/downloads/control-map.xlsx'],
  ]);
  assert.deepEqual(selectStructuredAssetCandidatePages(html, 'https://pages.nist.gov/project/'), [
    'https://pages.nist.gov/project/Mappings.html',
  ]);
});

test('deep and shallow publisher pages yield the same complete CSV evidence', () => {
  const source = 'https://pages.nist.gov/p/';
  for (const depth of [50, 20000]) {
    const html = `${'<div>'.repeat(depth)}<a href="/x.csv">c</a>${'</div>'.repeat(depth)}`;
    assert.deepEqual(extractStructuredAssets(html, source), [
      { url: 'https://pages.nist.gov/x.csv', format: 'csv', label: 'c', source_page: source },
    ]);
  }
});

test('a parser failure is recorded without losing assets from the next page', () => {
  const first = 'https://pages.nist.gov/p/';
  const next = 'https://pages.nist.gov/p/data/';
  const pages = [
    { requested_url: first, url: first, status: 'fetched', depth: 0, html: '<div></div>' },
    { requested_url: next, url: next, status: 'fetched', depth: 1, html: '<a href="x.csv">CSV</a>' },
  ];
  const results = [{ project: { repo_name: 'p' }, pages }];
  const { assets, pageEvidence } = collectStructuredAssets(results, (html, url) => {
    if (url === first) throw new RangeError('parser limit');
    return extractStructuredAssets(html, url);
  });
  assert.deepEqual(pageEvidence, [
    { requested_url: first, url: first, project: 'p', depth: 0, status: 'parse_failed', reason: 'parser limit', structured_assets: 0 },
    { requested_url: next, url: next, project: 'p', depth: 1, status: 'fetched', structured_assets: 1,
      extracted: [{ url: next + 'x.csv', format: 'csv', label: 'CSV', source_page: next }] },
  ]);
  assert.deepEqual(assets, [
    { url: next + 'x.csv', format: 'csv', labels: ['CSV'], projects: ['p'], source_pages: [next] },
  ]);
});

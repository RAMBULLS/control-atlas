import { submittedReferenceDestination } from '../src/shared/published-reference-destinations.mjs';
import { olirHtmlTables } from '../tools/relationship-builders/olir-html.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRegisteredOlirFetch, parseOlirStructuredArtifact } from '../tools/relationship-builders/olir-retrieval.mjs';
import { retrieveStructuredOlirArtifact } from '../tools/relationship-builders/olir-retrieval.mjs';
import { retrieveOlirEntry } from '../scripts/fetch-olir-catalog.mjs';

test('Five Laws submissions preserve supporting direction, example property and every law row', async () => {
  for (const [id, scope, path, count] of [[238, 'csf-2', 'csf-2-0', 6], [239, 'nist-800-53', 'sp-800-53', 11], [240, 'nist-ai-rmf', 'ai-rmf', 7]]) {
    const bytes = readFileSync(`tests/fixtures/olir/aam-five-laws-${id}.html`);
    const url = `https://aamcyber.com/standard/five-laws/${path}/`;
    const parsed = await parseOlirStructuredArtifact({ bytes, url, content_type: 'text/html' }, { focalCatalogId: scope });
    const tables = olirHtmlTables(bytes.toString('utf8'), url, scope);
    assert.equal(tables.reduce((total, table) => total + table.rows.length - 1, 0), count);
    assert.equal(parsed.relationships.length, count);
    assert.ok(parsed.relationships.every((row) => row.raw_relationship_type === 'supports'
      && row.relationship_type === 'Supportive' && row.relationship_property === 'example of'
      && row.relationship_direction === 'reference_to_focal' && row.source_locator.startsWith('table-1#row-')));
    if (id === 240) {
      const rows = parsed.relationships.filter((row) => row.focal_id === 'GOVERN 1.7');
      assert.equal(rows.length, 2);
      assert.equal(new Set(rows.map((row) => row.reference_id)).size, 2);
    }
    if (id === 239) assert.ok(parsed.relationships.some((row) => /-[0-9]{2}/.test(row.focal_id)));
  }
});

test('Infoblox reaches the submitted file only via its linked CSF download and keeps blank counterparts out of claims', async () => {
  const bytes = readFileSync('tests/fixtures/olir/infoblox-csf-2026.xlsx');
  const page = 'https://www.infoblox.com/solutions/compliance/';
  const download = 'https://www.infoblox.com/infoblox-datasheet-nist-csf-20-mapping-to-nist-sp-800-81r3/';
  const workbook = 'https://www.infoblox.com/wp-content/uploads/Cybersecurity_Framework_v2_0_Concept_Crosswalk_SP800-81r3.xlsx';
  const entry = {
    informativeReferenceFrameworkVersionId: 205, frameworkVersionIdentifier: 'SP-800-81-r3-to-Cybersecurity-Framework-v2.0',
    focusDocName: 'NIST Cybersecurity Framework', shortName: 'Cybersecurity Framework v2.0', version: '1.0.0',
    authorityDescription: 'Non-Owner',
  };
  const run = async ({ link = download, target = workbook, submission = entry } = {}) => {
    const calls = [];
    const transport = async url => {
      calls.push(String(url));
      if (url === page) return new Response(`<a href="/another.xlsx">Other</a><a href="${link}">Learn more</a>`, { headers: { 'content-type': 'text/html' } });
      if (url === download) return new Response(null, { status: 301, headers: { location: target } });
      if (url !== workbook) throw new Error('Unregistered workbook');
      const response = new Response(bytes, { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
      Object.defineProperty(response, 'url', { value: url });
      return response;
    };
    const result = await retrieveOlirEntry(submission, {
      retrieveDetail: async () => ({ submission_url: page, status: 200 }),
      fetchImpl: createRegisteredOlirFetch([page], { fetchImpl: transport }),
    });
    return { calls, ...result };
  };
  const offered = await run();
  assert.deepEqual(offered.calls, [page, download, workbook]);
  assert.equal(offered.mapping.artifact_url, workbook);
  assert.equal(offered.mapping.checksum, 'sha256:7170fc2f6458231e5e7452c3f7e1e52975eeac3dd5784331172eae1c60d64e0c');
  const { relationships, unpaired_focal_rows: unpaired } = offered.document;
  assert.equal(relationships.length, 60);
  assert.equal(new Set(relationships.map(row => row.focal_id)).size, 23);
  assert.ok(relationships.every(row => row.reference_id && row.focal_id));
  assert.equal(unpaired.length, 111);
  assert.deepEqual(unpaired[0], { focal_id: 'GV', source_locator: 'Relationships#row-2' });
  assert.equal(new Set([...unpaired, ...relationships].map(row => row.source_locator)).size, 171);
  for (const [request, calls] of [
    [{ link: '/unrelated' }, [page]],
    [{ submission: { ...entry, frameworkVersionIdentifier: 'other' } }, [page]],
    [{ target: workbook.replace('81r3', '81r2') }, [page, download]],
    [{ target: workbook.replace('www.', 'elsewhere.') }, [page, download]],
  ]) {
    const held = await run(request);
    assert.deepEqual(held.calls, calls);
    assert.equal(held.mapping, null);
  }
});

test('the moved P-SSCRM submission recovers only its exact original workbook and 43 published relationships', async () => {
  const original = 'https://p-sscrm.github.io/assets/data/P-SSCRM_to_SSDF_CROSSWALK_20260219.xlsx';
  const current = 'https://raw.githubusercontent.com/p-sscrm/p-sscrm.github.io/main/static/data/P-SSCRM_to_SSDF_CROSSWALK_20260219.xlsx';
  const bytes = readFileSync('tests/fixtures/olir/psscrm-20260219.xlsx');
  const transport = (content) => async (url) => {
    assert.ok([original, current].includes(String(url)), 'no newer site JSON or unrelated repository file is requested');
    return String(url) === original ? new Response('missing', { status: 404 }) : new Response(content, { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
  };
  const run = (content) => retrieveStructuredOlirArtifact([original], {
    sourceIdentifier: 'P-SSCRM-v2.0-to-SSDF-v1.1',
    fetchImpl: createRegisteredOlirFetch([original], { fetchImpl: transport(content) }),
  });
  const result = await run(bytes);
  assert.equal(result.artifact.url, current);
  assert.equal(result.artifact.sha256, 'sha256:6cf6178d0e19c782c35bcf03ffae8cc41a06362a8c9ae5aef15ae94b473db898');
  assert.equal(result.artifact.bytes.length, 16571);
  const parsed = await parseOlirStructuredArtifact(result.artifact, { focalCatalogId: 'nist-ssdf' });
  assert.equal(parsed.relationships.length, 43);
  assert.ok(parsed.relationships.some((row) => row.focal_id === 'PO.1.1' && row.reference_id === 'G.1.1'
    && row.rationale === 'Organizational security requirements, such as those imposed by standards and regulations, are included in the SDLC.'));
  assert.ok(parsed.relationships.every((row) => row.source_locator.startsWith('Sheet1#row-')));
  // A move to another host rejects the redirect before it can return a 404.
  // Only the already reviewed, byte-identical repository copy may substitute.
  const move = async (sourceIdentifier) => {
    const calls = [];
    const result = await retrieveStructuredOlirArtifact([original], {
      sourceIdentifier,
      fetchImpl: createRegisteredOlirFetch([original], { fetchImpl: async url => {
        calls.push(String(url));
        return url === original
          ? new Response(null, { status: 301, headers: { location: original.replace('.github.io/', '.org/') } })
          : transport(bytes)(url);
      } }),
    });
    return { calls, ...result };
  };
  const moved = await move('P-SSCRM-v2.0-to-SSDF-v1.1');
  assert.deepEqual(moved.calls, [original, current]);
  assert.equal(moved.artifact.sha256, result.artifact.sha256);
  const recovered = { id: 194, artifact_url: moved.artifact.url, sha256: moved.artifact.sha256 };
  assert.equal(recovered.artifact_url, current);
  assert.equal(submittedReferenceDestination(recovered).url, current);
  assert.match(submittedReferenceDestination(recovered).label, /publisher repository/);
  assert.equal(submittedReferenceDestination({ ...recovered, sha256: 'sha256:' + '0'.repeat(64) }), null);
  assert.match(moved.attempted[0].error, /source URL policy/);
  const other = await move('Other');
  assert.deepEqual(other.calls, [original]);
  assert.equal(other.artifact, null);
  const changed = await run(Buffer.concat([bytes, Buffer.from('changed')]));
  assert.equal(changed.artifact, null);
  assert.ok(changed.attempted.some((attempt) => attempt.availability === 'reviewed_relocation_bytes_changed'));
  await assert.rejects(createRegisteredOlirFetch([], { fetchImpl: transport(bytes) })(current), /source URL policy/);
  await assert.rejects(createRegisteredOlirFetch([original], { fetchImpl: transport(bytes) })(current.replace('/main/', '/other/')), /source URL policy/);
});

test('GitHub blob XLSX is retrieved through the Contents API without a HEAD page probe', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET' });
    if (String(url).startsWith('https://api.github.com/repos/example/mapping/contents/OLIR.xlsx')) {
      return Response.json({
        type: 'file', name: 'OLIR.xlsx', path: 'OLIR.xlsx',
        download_url: 'https://raw.githubusercontent.com/example/mapping/main/OLIR.xlsx',
      });
    }
    if (String(url).startsWith('https://raw.githubusercontent.com/example/mapping/main/OLIR.xlsx')) {
      return new Response(Buffer.from([0x50, 0x4b, 0x03, 0x04]), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    throw new Error(`unexpected URL: ${url}`);
  };
  try {
    const result = await retrieveStructuredOlirArtifact(
      ['https://github.com/example/mapping/blob/main/OLIR.xlsx'],
      { fetchImpl: globalThis.fetch },
    );
    assert.ok(result.artifact, 'the GitHub XLSX must be downloaded, not quarantined');
    assert.equal(result.artifact.url, 'https://raw.githubusercontent.com/example/mapping/main/OLIR.xlsx');
    assert.equal(result.artifact.bytes.length, 4);
    assert.ok(calls.some((call) => call.url.includes('api.github.com/repos/example/mapping/contents/OLIR.xlsx')));
    assert.ok(calls.every((call) => call.method === 'GET'), 'a GitHub blob page HEAD request is not an artifact test');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('public Google Sheets submission resolves through its deterministic XLSX export', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://docs.google.com/spreadsheets/d/public-sheet/export?format=xlsx');
    return new Response(Buffer.from([0x50, 0x4b, 0x03, 0x04]), { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
  };
  try {
    const result = await retrieveStructuredOlirArtifact(
      ['https://docs.google.com/spreadsheets/d/public-sheet/edit'],
      { fetchImpl: globalThis.fetch },
    );
    assert.equal(result.artifact?.url, 'https://docs.google.com/spreadsheets/d/public-sheet/export?format=xlsx');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OLIR workbook preserves every relationship sheet and keeps strength separate from type', async () => {
  const { default: ExcelJS } = await import('exceljs');
  const { parseOlirStructuredArtifact } = await import('../tools/relationship-builders/olir-retrieval.mjs');
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('General Information').addRow(['Field Name', 'Value']);
  workbook.getWorksheet('General Information').addRow(['Informative Reference Name', 'Mapping (Focal: CSF 2.0)']);
  for (const family of ['AC', 'SR']) {
    const sheet = workbook.addWorksheet(family === 'AC' ? 'Relationships-AC' : 'SR');
    sheet.addRow(['Focal Document Element', 'Reference Document Element', 'Strength of Relationship (Optional)', 'Relationship Explanation']);
    sheet.addRow([`${family}-01`, 'CIP-003-9', 8, 'Publisher explanation']);
  }
  const supportive = workbook.addWorksheet('Relationships-Supportive');
  supportive.addRow(['Focal Document Element', 'Reference Document Element', 'Relationship Type', 'Strength of Relationship']);
  supportive.addRow(['GV.OC-01', '12.1.1', 'supports', 5]);
  const artifact = { url: 'https://example.org/mapping.xlsx', bytes: Buffer.from(await workbook.xlsx.writeBuffer()) };
  const result = await parseOlirStructuredArtifact(artifact);
  assert.equal(result.relationships.length, 3);
  assert.deepEqual(result.relationships.map(row => row.focal_id), ['AC-01', 'SR-01', 'GV.OC-01']);
  assert.equal(result.relationships[0].relationship_type, 'Concept Crosswalk');
  assert.equal(result.relationships[0].relationship_strength, '8');
  assert.equal(result.relationships[0].relationship_explanation, 'Publisher explanation');
  assert.match(result.relationships[1].source_locator, /^SR#/);
  assert.equal(result.relationships[2].relationship_type, 'Supportive');
  assert.equal(result.relationships[2].raw_relationship_type, 'supports');
  workbook.addWorksheet('Relationships-Broken').addRow(['Unrecognized content']);
  await assert.rejects(parseOlirStructuredArtifact({ ...artifact, bytes: Buffer.from(await workbook.xlsx.writeBuffer()) }), /columns are absent/);
});

test('registered submission grants are exact, isolated, and enforced on redirects', async () => {
  const { createRegisteredOlirFetch } = await import('../tools/relationship-builders/olir-retrieval.mjs');
  const registered = 'https://github.com/example/maps/tree/main/olir';
  const calls = [];
  const transport = async (url) => { calls.push(url); return new Response('bytes'); };
  const scoped = createRegisteredOlirFetch([registered, 'https://securecontrolsframework.com/content/olir/map.xlsx'], { fetchImpl: transport });
  await scoped('https://api.github.com/repos/example/maps/contents/olir?ref=main');
  await scoped('https://raw.githubusercontent.com/example/maps/main/olir/new-version.xlsx');
  await scoped('https://securecontrolsframework.com/content/olir/map.xlsx');
  assert.equal(calls.length, 3);
  for (const url of [
    'https://raw.githubusercontent.com/example/maps/main/elsewhere.xlsx',
    'https://raw.githubusercontent.com/example/maps/other/olir/new-version.xlsx',
    'https://raw.githubusercontent.com/example/maps/main/olir/subdir/other.xlsx',
    'https://securecontrolsframework.com/content/olir/other.xlsx',
    'https://127.0.0.1/mapping.xlsx',
    'https://api.github.com/repos/example/maps/contents/olir?ref=other',
  ]) await assert.rejects(scoped(url), /source URL policy/);
  assert.equal(calls.length, 3, 'denied destinations must never reach transport');
  await assert.rejects(createRegisteredOlirFetch([], { fetchImpl: transport })('https://raw.githubusercontent.com/example/maps/main/olir/new-version.xlsx'), /source URL policy/);
  const redirected = createRegisteredOlirFetch([registered], { fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://attacker.test/mapping.xlsx' } }) });
  await assert.rejects(redirected('https://api.github.com/repos/example/maps/contents/olir?ref=main'), /source URL policy/);
});

test('registered publisher redirects preserve artifact identity', async () => {
  const { createRegisteredOlirFetch } = await import('../tools/relationship-builders/olir-retrieval.mjs');
  const scoped = createRegisteredOlirFetch([
    'https://docs.google.com/spreadsheets/d/public-sheet/edit',
    'https://securecontrolsframework.com/content/olir/map.xlsx',
  ], { fetchImpl: async () => new Response('bytes') });
  await scoped('https://doc-0c-98-sheets.googleusercontent.com/export/token/public-sheet?format=xlsx');
  await scoped('https://content.securecontrolsframework.com/olir/map.xlsx');
  await assert.rejects(scoped('https://doc-0c-98-sheets.googleusercontent.com/export/token/other-sheet?format=xlsx'), /source URL policy/);
  await assert.rejects(scoped('https://content.securecontrolsframework.com/olir/other.xlsx'), /source URL policy/);
  await assert.rejects(scoped('https://doc-0c-98-sheets.googleusercontent.com.attacker.test/export/token/public-sheet?format=xlsx'), /source URL policy/);
});

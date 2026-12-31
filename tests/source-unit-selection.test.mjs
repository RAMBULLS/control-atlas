import { buildFedramp2026FromBytes } from '../scripts/build-fedramp-2026-catalog.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';
import { hydrateArtifacts, hydrationResolutions, loadHydrationResolutions, fetchBytes } from '../scripts/hydrate-artifacts.mjs';
import { admittedRelationships, CSF_CATALOGS, CSF_TRANSITION, TRANSITION_FILE, readWorkbookInventory, worksheetInventory } from '../scripts/lib/artifact-workbooks.mjs';
import { enrichCommonsDataset, repositoryResourceIds, repositoryIdentity } from '../scripts/enrich-commons-resources.mjs';
import { sourceUnitsForTask, loadSourceUnitInventory } from '../scripts/lib/refresh-source-outputs.mjs';
import { verifyNormalizedArtifactEvidence } from '../scripts/lib/normalized-artifact-evidence.mjs';
import { runSourceTransaction } from '../scripts/lib/source-transaction.mjs';
import { createStrictConditionalFetch } from '../scripts/lib/strict-conditional-fetch.mjs';
import { artifactOrigin, migrateResourceDataset } from '../scripts/migrate-source-truth-profiles.mjs';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', '.local', 'source-unit-tests');
mkdirSync(fixtures, { recursive: true });
after(() => rmdirSync(fixtures));
function setup(t) {
  const root = mkdtempSync(join(fixtures, 'case-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, value) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), JSON.stringify(value)); };
  const get = (path) => readFileSync(join(root, path), 'utf8');
  return { root, put, get };
}
const checksum = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

test('CSV hydration counts complete records after decoding and rejects broken quotes', async (t) => {
  const { root, put, get } = setup(t);
  const resolution = hydrationResolutions().find(row => row.id === 'artifact-nist-800-171-rev2');
  const only = resolution.id;
  put('data/source-registry.json', { artifacts: [{ id: only, authority_class: 'publisher' }] });
  const load = csv => hydrateArtifacts({ root, only, resolutions: [resolution],
    fetchImpl: async () => ({ status: 200, buf: Buffer.from(csv) }) });
  const payload = '\uFEFF"ID",Text\r\nA,"first line\r\n\r\nand second"\r\nB,"comma, with ""quotes"""\r\n\r\n';
  await load(payload);
  const before = get('data/source-registry.json');
  const artifact = JSON.parse(before).artifacts[0];
  assert.equal(artifact.record_count, 2);
  assert.equal(artifact.sha256, checksum(Buffer.from(payload)));
  assert.equal(JSON.parse(get('data/artifact-hydration-manifest.json')).results[0].record_count, 2);
  await assert.rejects(load('ID,Text\nA,"partial'), /unterminated quote/);
  await assert.rejects(load('ID,Text\nA'), /row width/);
  assert.equal(get('data/source-registry.json'), before);
});

test('baseline hydration separates local payload evidence from its upstream reference', async (t) => {
  const { root, put, get } = setup(t);
  const resolution = hydrationResolutions().find((entry) => entry.id === 'artifact-nist-800-53b-baselines');
  const payload = { schema_version: '1.0', source_key: 'baselines', records: ['LOW', 'MODERATE', 'HIGH', 'PRIVACY'].map((id) => ({ id, type: 'baseline', framework: 'nist', title: id, description: '',
    source: { locator: `https://raw.githubusercontent.com/usnistgov/oscal-content/${'f'.repeat(40)}/nist.gov/SP800-53/rev5/json/NIST_SP-800-53_rev5_${id}-baseline_profile.json` } })) };
  put(resolution.local, payload);
  put('data/source-registry.json', { artifacts: [{ id: resolution.id, authority_class: 'publisher', record_count: 5, relationship_count: 902 }], catalog_source_bundles: [] });
  await hydrateArtifacts({ root, only: resolution.id, resolutions: [resolution], fetchImpl: () => { throw new Error('local hydration must not fetch'); } });
  const artifact = JSON.parse(get('data/source-registry.json')).artifacts[0];
  const evidence = JSON.parse(get('data/artifact-hydration-manifest.json')).results[0];
  assert.equal(artifact.record_count, 4);
  assert.equal(artifactOrigin(artifact), 'publisher_normalized');
  assert.equal(artifactOrigin({ id: 'artifact-nist-800-53', authority_class: 'publisher' }), 'publisher_exact');
  assert.equal(artifactOrigin({ id: 'artifact-dod-rai-toolkit', authority_class: 'publisher' }), 'publisher_derived');
  assert.equal(artifact.relationship_count, 0);
  assert.equal(artifact.byte_length, Buffer.byteLength(get(resolution.local)));
  assert.equal(artifact.artifact_url, resolution.url);
  assert.notEqual(artifact.artifact_url, artifact.upstream_reference_url);
  assert.equal(artifact.upstream_reference_url, payload.records.find(r => r.id === 'MODERATE').source.locator);
  verifyNormalizedArtifactEvidence(artifact, evidence, root);
  assert.throws(() => verifyNormalizedArtifactEvidence({ ...artifact, artifact_url: artifact.upstream_reference_url }, { ...evidence, url: artifact.upstream_reference_url }, root), /locator or scope mismatch/);
  assert.throws(() => verifyNormalizedArtifactEvidence({ ...artifact, upstream_reference_url: undefined }, { ...evidence, upstream_reference_url: undefined }, root), /locator or scope mismatch/);
  for (const patch of [{ byte_length: 1 }, { record_count: 5 }, { relationship_count: 902 }, { url: artifact.upstream_reference_url }, { local_path: '../outside.json' }]) {
    assert.throws(() => verifyNormalizedArtifactEvidence(artifact, { ...evidence, ...patch }, root), /mismatch|locator/);
  }
});

test('audited publisher repository transfers resolve before requesting API evidence', () => {
  assert.deepEqual(repositoryIdentity({ repositoryUrl: 'https://github.com/IBM/compliance-trestle' }), { owner: 'oscal-compass', repo: 'compliance-trestle', scope: 'repository' });
  assert.deepEqual(repositoryIdentity({ repositoryUrl: 'https://github.com/mitre/caldera' }), { owner: 'apache', repo: 'caldera', scope: 'repository' });
  assert.equal(repositoryIdentity({ repositoryUrl: 'https://github.com/mitre/unknown' }).owner, 'mitre');
});

test('exact hydration failure cannot carry prior OK forward or write either file', async (t) => {
  const { root, put, get } = setup(t);
  put('data/source-registry.json', { artifacts: [{ id: 'artifact-a', sha256: checksum('old') }], catalog_source_bundles: [] });
  put('data/artifact-hydration-manifest.json', { results: [{ id: 'artifact-a', status: 'OK', sha256: checksum('old') }] });
  const before = [get('data/source-registry.json'), get('data/artifact-hydration-manifest.json')];
  await assert.rejects(hydrateArtifacts({ root, only: 'artifact-a', resolutions: [{ id: 'artifact-a', url: 'https://example.invalid/a' }], fetchImpl: () => { throw new Error('offline'); } }), /Hydration artifact-a failed/);
  assert.deepEqual([get('data/source-registry.json'), get('data/artifact-hydration-manifest.json')], before);
});

test('exact hydration selects no prefix siblings and preserves unrelated registry/log entries', async (t) => {
  const { root, put, get } = setup(t);
  const unrelated = { id: 'artifact-nist-oscal', sha256: checksum('unrelated') };
  put('data/source-registry.json', { artifacts: [{ id: 'artifact-a' }, unrelated], catalog_source_bundles: [] });
  const prior = { id: 'artifact-b', status: 'OK', sha256: checksum('b') };
  put('data/artifact-hydration-manifest.json', { results: [prior] });
  const seen = [];
  const resolutions = [{ id: 'artifact-a', url: 'https://example.invalid/a' }, { id: 'artifact-a-child', url: 'https://example.invalid/child' }];
  await hydrateArtifacts({ root, only: 'artifact-a', resolutions, fetchImpl: (url) => { seen.push(url); return { buf: Buffer.from('a'), status: 200 }; } });
  assert.deepEqual(seen, ['https://example.invalid/a']);
  assert.deepEqual(JSON.parse(get('data/source-registry.json')).artifacts[1], unrelated);
  assert.deepEqual(JSON.parse(get('data/artifact-hydration-manifest.json')).results[0], prior);
  await assert.rejects(hydrateArtifacts({ root, only: 'unknown', resolutions }), /No artifact resolutions/);
});

test('workbooks count identified publisher rows after hashing, independent of tab order and supporting pages', async () => {
  const bytes = Buffer.from('fixture');
  await assert.rejects(readWorkbookInventory(bytes, 'olir', async input => {
    assert.equal(input, bytes, 'read directly from the hashed bytes without a temporary file');
    throw new Error('invalid workbook');
  }), /invalid workbook/);
  const supporting = { sheet: 'Introduction', data: [['Header'], ['Text']] };
  const comparison = { sheet: 'Rev4 Rev5 Compared', data: [['Title page'], ['TITLE', 'ID'], ['First', 'AC-1'], ['Second', 'AC-2']] };
  assert.equal(worksheetInventory([supporting, comparison], 'comparison').records, 2);
  comparison.data.pop();
  assert.equal(worksheetInventory([comparison, supporting], 'comparison').records, 1);
  const csf = { sheet: 'CSF to SP 800-53r5', data: [['Function', 'Subcategory'], ['Identify', 'ID.AM-1']] };
  const pf = { sheet: 'PF to SP 800-53r5', data: [['Notes'], ['Subcategory'], ['PR.PT-P4'], ['PR.PT-P5']] };
  assert.equal(worksheetInventory([pf, supporting, csf], 'supplement').records, 3);
  assert.throws(() => worksheetInventory([pf], 'supplement'), /Missing/);
  assert.throws(() => worksheetInventory([csf, pf, csf], 'supplement'), /ambiguous/);
  const sheet = { sheet: 'Relationships', data: [['Reference Document Element', 'Focal Document\r\nElement'], [null, 'GV'], ['AC-1', 'GV.PO']] };
  assert.equal(worksheetInventory([sheet], 'olir').records, 2);
  sheet.data.push(['Reference without a focal element']);
  assert.throws(() => worksheetInventory([sheet], 'olir'), /row-4/);
  const source = { source_artifact: 'https://example.org/file', checksum: checksum(bytes), relationships: [{}] };
  assert.equal(admittedRelationships(source, source.source_artifact, source.checksum), 1);
  assert.throws(() => admittedRelationships(source, source.source_artifact, checksum('other')), /publisher bytes/);
  assert.throws(() => admittedRelationships(source, 'https://example.org/different', source.checksum), /publisher bytes/);
});

test('transition workbook and output are one source transaction, with a real no-parse hit and damage recovery', async t => {
  const { root, put, get } = setup(t);
  const target = hydrationResolutions().find(row => row.id === CSF_TRANSITION);
  const task = { id: 'hydrate-artifacts', isolation: 'quarantinable', remote_fetch: true };
  const units = sourceUnitsForTask(task, { hydration: [target, { id: 'different' }] });
  assert.deepEqual(units.filter(item => item.paths.includes(TRANSITION_FILE)).map(item => item.sourceId), [target.id]);
  const bytes = readFileSync('tests/fixtures/csf-transition.xlsx');
  put('data/source-registry.json', { artifacts: [{ id: target.id, publication_source_id: 'nist-csf11-csf20-crosswalk' }] });
  for (const file of CSF_CATALOGS) put(file, JSON.parse(readFileSync(file)));
  let prior = [];
  const run = async (buf = bytes) => {
    put('receipt', { input_reuse: { context: 'a'.repeat(64), prior } });
    await hydrateArtifacts({ root, only: target.id, resolutions: [target], receiptPath: join(root, 'receipt'),
      fetchImpl: async url => { assert.equal(url, target.url); return { status: 200, buf }; } });
    const receipt = JSON.parse(get('receipt'));
    prior = receipt.input_proofs;
    return receipt.reused_inputs;
  };
  assert.equal(await run(), 0);
  const first = get(TRANSITION_FILE);
  const accepted = JSON.parse(first);
  assert.equal(accepted.source.sha256, checksum(bytes));
  const artifact = JSON.parse(get('data/source-registry.json')).artifacts[0];
  assert.equal(artifact.record_count, accepted.rows.length);
  assert.equal(artifact.relationship_count, accepted.rows.filter(row => row.previous_id).length);
  assert.equal(await run(), 1);
  accepted.rows.splice(-5);
  put(TRANSITION_FILE, accepted);
  assert.equal(await run(), 0, 'a damaged projection cannot be reused');
  assert.equal(get(TRANSITION_FILE), first);
  assert.equal(await run(), 1);
  await assert.rejects(run(Buffer.from('not a workbook')), /Hydration/);
  assert.equal(get(TRANSITION_FILE), first);
  const previous = JSON.parse(get(CSF_CATALOGS[1]));
  put(CSF_CATALOGS[1], { records: [] });
  await assert.rejects(run(), /Unresolved CSF transition scope/);
  assert.equal(get(TRANSITION_FILE), first);
  put(CSF_CATALOGS[1], previous);
  assert.equal(await run(), 1);
});

const resources = () => ({ resources: [
  { id: 'a', name: 'A', summary: 'A summary', resourceType: 'tool', canonicalUrl: 'https://github.com/example/a' },
  { id: 'b', name: 'B', summary: 'B summary', resourceType: 'tool', canonicalUrl: 'https://github.com/example/b', currentVersion: 'Current' },
] });

test('single Commons resource refresh preserves every nonselected field and rejects unknown selection', async () => {
  const dataset = resources();
  const untouched = JSON.stringify(dataset.resources[1]);
  const seen = [];
  await enrichCommonsDataset(dataset, { refresh: true, id: 'a', fetchEvidence: (identity) => {
    seen.push(identity.repo);
    return { sections: {}, media: [], facts: {} };
  } });
  assert.deepEqual(seen, ['a']);
  assert.equal(JSON.stringify(dataset.resources[1]), untouched);
  await assert.rejects(enrichCommonsDataset(dataset, { id: 'unknown' }), /Unknown repository resource/);
});

test('run-start source selections remain stable after later dataset mutation', (t) => {
  const { root, put } = setup(t);
  const dataset = resources();
  put('data/commons-resource-dataset.json', dataset);
  const task = { id: 'enrich-commons-resources', script: 'enrich-commons-resources.mjs', remote_fetch: true, isolation: 'quarantinable', retries: 2 };
  const inventory = loadSourceUnitInventory(root, [task]);
  put('data/commons-resource-dataset.json', { resources: [{ ...dataset.resources[0], id: 'new' }] });
  assert.deepEqual(sourceUnitsForTask(task, inventory).map((unit) => unit.args), [['--refresh', '--id=a'], ['--refresh', '--id=b']]);
  assert.deepEqual(repositoryResourceIds(dataset), ['a', 'b']);
  const hydrationTask = { ...task, id: 'hydrate-artifacts', script: 'hydrate-artifacts.mjs' };
  const units = sourceUnitsForTask(hydrationTask, { hydration: [{ id: 'artifact-a' }, { id: 'artifact-a-child' }] });
  assert.deepEqual(units.map((unit) => unit.args), [['--only', 'artifact-a'], ['--only', 'artifact-a-child']]);
  assert.equal(new Set(hydrationResolutions().map((entry) => entry.id)).size, hydrationResolutions().length);
});


test('DISA source transaction explicitly owns cache, raw/native evidence and accepted outputs', () => {
  const task = { id: 'fetch-disa-library', script: 'fetch-disa-stigs.mjs', remote_fetch: true, isolation: 'quarantinable', retries: 1 };
  const [unit] = sourceUnitsForTask(task, {});
  for (const path of ['tmp/disa-cache', 'data/disa-artifact-manifest.json',
    'data/stig-rules.json', 'data/srg-requirements.json', 'maps/stig-srg-to-cci.json']) assert.ok(unit.paths.includes(path), path);
  assert.ok(!unit.paths.includes('data/curated/dod-rai'));
});


test('53A hydration admits the exact procedure publication only after PDF and official edition identity succeed', async t => {
  const {root,put,get}=setup(t);
  const r=hydrationResolutions().find(row=>row.id==='artifact-nist-800-53a-procedure-pdf');
  const publication='nist-800-53a-assessment-procedures';
  put('data/source-registry.json',{publications:[{id:publication}],artifacts:[],catalog_source_bundles:[{catalog_id:'nist-800-53a',primary_artifact_ids:['artifact-nist-800-53'],reconciliation_source_ids:[]}]});
  const before=get('data/source-registry.json');
  const pdf=Buffer.from('%PDF-1.7 synthetic reference-only bytes');
  const page=Buffer.from('<meta name="citation_technical_report_number" content="NIST Special Publication (SP) 800-53A Rev. 5"><a href="https://doi.org/10.6028/NIST.SP.800-53Ar5">Publication</a>');
  for(const bad of ['html-instead-of-pdf','wrong-edition','unavailable']) {
    await assert.rejects(hydrateArtifacts({root,only:r.id,resolutions:[r],fetchImpl:async url=>{
      if(bad==='unavailable') throw Error('HTTP403');
      return {status:200,buf:url===r.url?(bad==='html-instead-of-pdf'?Buffer.from('<html>blocked</html>'):pdf):(bad==='wrong-edition'?Buffer.from('SP800-53A Rev4'):page)};
    }}));
    assert.equal(get('data/source-registry.json'),before);
  }
  const fetchImpl=async url=>({status:200,buf:url===r.url?pdf:page});
  await hydrateArtifacts({root,only:r.id,resolutions:[r],fetchImpl});
  const registry=JSON.parse(get('data/source-registry.json'));
  const artifact=registry.artifacts[0];
  assert.equal(artifact.publication_source_id,publication);assert.equal(artifact.sha256,checksum(pdf));assert.equal(artifact.byte_length,pdf.length);
  assert.equal(artifact.record_count,0);assert.equal(artifact.parser,'publication-reference-only');
  assert.deepEqual(registry.catalog_source_bundles[0].primary_artifact_ids,['artifact-nist-800-53']);
  assert.deepEqual(registry.catalog_source_bundles[0].reconciliation_source_ids,[r.id]);
  const receipt=JSON.parse(get('data/artifact-hydration-manifest.json')).results[0];
  assert.equal(receipt.publisher_identity.sha256,checksum(page));assert.equal(receipt.publisher_identity.url,r.publisher_page);
  const retrieved=artifact.retrieved_at;await hydrateArtifacts({root,only:r.id,resolutions:[r],fetchImpl});
  assert.equal(JSON.parse(get('data/source-registry.json')).artifacts.length,1);
  assert.equal(JSON.parse(get('data/source-registry.json')).artifacts[0].retrieved_at,retrieved);
});

test('live fragment verification preserves old extraction on403 or changed bytes and preserves acquisition dates when unchanged', async t=>{
  const {root,put,get}=setup(t);
  const id='artifact-dod-zt-capabilities',publication='dod-zt-capabilities',url='https://dowcio.war.gov/Portals/0/Documents/Library/ZT-CapabilitiesActivities.pdf';
  const bytes=Buffer.from('%PDF synthetic previously captured source');
  const r={id,url,format:'pdf',parser:'pdfplumber-located-lines',parser_version:'1.0.0',fragmentManifest:'data/capture.json'};
  put('data/source-registry.json',{artifacts:[{id,publication_source_id:publication,sha256:checksum(bytes),record_count:3,relationship_count:0}],catalog_source_bundles:[]});
  put(r.fragmentManifest,{document_key:publication,source:{sha256:checksum(bytes),byte_length:bytes.length,retrieved_at:'2026-06-15',pages:1},reconciliation:{pages_discovered:1,pages_extracted:1}});
  const before=get('data/source-registry.json');
  for(const fetchImpl of [async()=>{throw Error('HTTP403');},async()=>({status:200,buf:Buffer.from('changed publisher bytes')})]){
    await assert.rejects(hydrateArtifacts({root,only:id,resolutions:[r],verifyPublisherBytes:true,fetchImpl}));assert.equal(get('data/source-registry.json'),before);
  }
  await hydrateArtifacts({root,only:id,resolutions:[r],verifyPublisherBytes:true,fetchImpl:async()=>({status:200,buf:bytes})});
  const artifact=JSON.parse(get('data/source-registry.json')).artifacts[0];
  const receipt=JSON.parse(get('data/artifact-hydration-manifest.json')).results[0];
  assert.equal(artifact.sha256,checksum(bytes));assert.equal(artifact.retrieved_at,'2026-06-15');assert.equal(receipt.http,200);assert.equal(receipt.check_scope,'publisher_artifact_retrieval');
  await hydrateArtifacts({root,only:id,resolutions:[r],verifyPublisherBytes:false,fetchImpl:()=>assert.fail('offline extraction must not fetch')});
  assert.equal(JSON.parse(get('data/artifact-hydration-manifest.json')).results[0].http,'committed-extraction');
});


test('CFR hydration counts the complete fixture and binds changed bytes even with the same units', async (t) => {
  for (const [id, part, expected] of [['artifact-dod-cmmc-rule', '170', 25], ['artifact-isoo-cui-regulation', '2002', 26]]) {
    const { root, put, get } = setup(t);
    const bytes = readFileSync(`tests/fixtures/ecfr/title-32-part-${part}-2026-08-01.xml`);
    const url = `https://www.ecfr.gov/api/versioner/v1/full/2026-08-01/title-32.xml?part=${part}`;
    const retrieved = '2026-08-07';
    put('data/source-registry.json', { artifacts: [{ id, artifact_url: url, sha256: checksum(bytes),
      byte_length: bytes.length, retrieved_at: retrieved }], catalog_source_bundles: [] });
    const load = async buf => {
      await hydrateArtifacts({ root, only: id, resolutions: [{ id, url, format: 'xml', parser: 'ecfr-xml', parser_version: '1.0.0' }],
        fetchImpl: async destination => {
          if (destination !== url) throw new Error('Metadata unavailable');
          return { status: 200, buf };
        } });
      const actual = JSON.parse(get('data/source-registry.json')).artifacts[0];
      const receipt = JSON.parse(get('data/artifact-hydration-manifest.json')).results.find(row => row.id === id);
      assert.equal(receipt.check_scope, 'pinned_edition_retrieval');
      assert.equal(receipt.edition_discovery, undefined);
      assert.equal(receipt.retrieved_at, actual.retrieved_at);
      for (const item of [actual, receipt]) {
        assert.equal(item.record_count, expected);
        assert.equal(item.sha256, checksum(buf));
        assert.equal(item.byte_length, buf.length);
      }
      assert.ok(actual.metadata.record_count_basis.includes('Sections and appendices'));
      return actual;
    };
    assert.equal((await load(bytes)).retrieved_at, retrieved);
    const changed = await load(Buffer.concat([bytes, Buffer.from('\n')]));
    assert.notEqual(changed.sha256, checksum(bytes));
  }
});

test('the current regulation files match their own accepted retrievals independently of archived examples', () => {
  const { artifacts } = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const { results } = JSON.parse(readFileSync('data/artifact-hydration-manifest.json', 'utf8'));
  for (const { id, cfrPart, url } of loadHydrationResolutions().filter(entry => entry.cfrPart)) {
    const artifact = artifacts.find(row => row.id === id);
    const receipt = results.find(row => row.id === id);
    assert.equal(receipt?.status, 'OK', id);
    assert.equal(new URL(url).searchParams.get('part'), cfrPart);
    assert.equal(receipt.url, url);
    assert.equal(artifact.artifact_url, url);
    assert.match(receipt.sha256, /^sha256:[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(receipt.byte_length) && receipt.byte_length > 0);
    for (const field of ['sha256', 'byte_length', 'retrieved_at']) {
      assert.equal(artifact[field], receipt[field], `${id} ${field}`);
    }
    // Older receipts witnessed the bytes but did not yet count XML sections.
    if (receipt.record_count !== null) assert.equal(receipt.record_count, artifact.record_count);
    assert.ok(Number.isSafeInteger(artifact.record_count) && artifact.record_count > 0);
  }
});

test('eCFR metadata failure retains verified pinned bytes without claiming currentness', async t=>{
  const {root,put,get}=setup(t);
  const id='artifact-dod-cmmc-rule',url='https://www.ecfr.gov/api/versioner/v1/full/2026-08-01/title-32.xml?part=170';
  const r={id,url,format:'xml',parser:'ecfr-xml',parser_version:'1.0.0'};
  const xml=Buffer.from('<DIV1 TYPE="TITLE" N="32"><DIV5 TYPE="PART" N="170"><DIV8 TYPE="SECTION" N="170.1"></DIV8></DIV5></DIV1>');
  put('data/source-registry.json',{artifacts:[{id,sha256:checksum(xml),retrieved_at:'2026-08-07'}],catalog_source_bundles:[]});
  await hydrateArtifacts({root,only:id,resolutions:[r],fetchImpl:async destination=>{if(destination!==url)throw Error('HTTP403');return {status:200,buf:xml};}});
  assert.equal(JSON.parse(get('data/source-registry.json')).artifacts[0].retrieved_at,'2026-08-07');
  assert.equal(JSON.parse(get('data/artifact-hydration-manifest.json')).results[0].edition_discovery,undefined);
  const metadata=Buffer.from(JSON.stringify({content_versions:[{title:'32',part:'170',identifier:'170.1',type:'section',date:'2024-12-16',removed:false}]}));
  await hydrateArtifacts({root,only:id,resolutions:[r],fetchImpl:async destination=>({status:200,buf:destination===url?xml:metadata})});
  assert.equal(JSON.parse(get('data/artifact-hydration-manifest.json')).results[0].edition_discovery.matches_pinned_edition,true);
  const before=get('data/source-registry.json');
  await assert.rejects(hydrateArtifacts({root,only:id,resolutions:[r],fetchImpl:async()=>({status:200,buf:Buffer.from(xml.toString().replace('N="170"','N="2002"'))})}),/requested part/);
  assert.equal(get('data/source-registry.json'),before);
});


test('artifact hydration delegates retries to the strict client without multiplying requests', async (t) => {
  const { root } = setup(t);
  for (const status of [400, 403, 404]) {
    let attempts = 0;
    const client = createStrictConditionalFetch({
      cachePath: join(root, `cache-${status}`),
      fetchImpl: async () => { attempts += 1; return new Response('', { status }); },
      sleep: () => assert.fail('permanent response must not sleep'),
    });
    await assert.rejects(fetchBytes('https://www.nist.gov/example', { fetchImpl: client }), new RegExp(`HTTP ${status}`));
    assert.equal(attempts, 1);
  }
  let attempts = 0;
  const delays = [];
  const client = createStrictConditionalFetch({
    cachePath: join(root, 'transient-cache'),
    fetchImpl: async () => new Response(++attempts < 3 ? '' : 'retained bytes', { status: attempts < 3 ? 503 : 200 }),
    sleep: async delay => delays.push(delay),
  });
  const response = await fetchBytes('https://www.nist.gov/example', { fetchImpl: client });
  assert.equal(attempts, 3);
  assert.equal(delays.length, 2);
  assert.equal(response.buf.toString(), 'retained bytes');
});

test('reviewed DoD relocations bind exact source, original URL and accepted extraction bytes', (t) => {
  const f = setup(t);
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const recovered = row => row.metadata?.source_recovery?.status === 'verified_relocation';
  const artifacts = registry.artifacts.filter(row => row.publication_source_id?.startsWith('dod-zt-') && recovered(row));
  const relocated = registry.publications.filter(row => row.id.startsWith('dod-zt-') && recovered(row));
  assert.ok(relocated.length);
  assert.deepEqual(artifacts.map(row => row.publication_source_id).sort(), relocated.map(row => row.id).sort());
  f.put('data/source-registry.json', { artifacts });
  for (const resolution of hydrationResolutions().filter(row => row.fragmentManifest)) {
    f.put(resolution.fragmentManifest, JSON.parse(readFileSync(resolution.fragmentManifest, 'utf8')));
  }
  const selected = () => loadHydrationResolutions(f.root);
  for (const artifact of artifacts) {
    assert.equal(selected().find(row => row.id === artifact.id).url, artifact.metadata.source_recovery.accepted_url);
  }
  const artifact = artifacts[0];
  const original = structuredClone(artifact);
  const baseline = hydrationResolutions().find(row => row.id === artifact.id).url;
  for (const mutate of [
    row => { row.metadata.source_recovery.source_id = 'other-source'; },
    row => { row.metadata.source_recovery.prior_url = 'https://dodcio.defense.gov/other.pdf'; },
    row => { row.metadata.source_recovery.accepted_url = 'https://foreign.example/Portals/0/Documents/Library/example.pdf'; },
    row => { row.metadata.source_recovery.accepted_url += '?unbound=1'; },
    row => { row.metadata.source_recovery.byte_evidence.sha256 = 'sha256:' + '0'.repeat(64); },
    row => { row.byte_length += 1; },
  ]) {
    Object.assign(artifact, structuredClone(original));
    mutate(artifact);
    f.put('data/source-registry.json', { artifacts });
    assert.equal(selected().find(row => row.id === artifact.id).url, baseline);
  }
  assert.equal(selected().find(row => row.id === 'artifact-dod-zt-overlays-2024').url,
    hydrationResolutions().find(row => row.id === 'artifact-dod-zt-overlays-2024').url);
});


test('native Zero Trust registry sync preserves the reviewed locators on repeat', (t) => {
  const f = setup(t);
  const files = ['scripts/sync-zero-trust-source-registry.mjs', 'scripts/lib/source-url-policy.mjs',
    'scripts/lib/write-json-atomically.mjs', 'scripts/lib/nist-build-pages.mjs',
    'scripts/lib/publisher-native-proof.mjs', 'data/source-registry.json',
    'data/curated/nist-zt/nist-source-manifest.json', 'data/curated/nist-zt/structured-source-manifest.json',
    'data/curated/nist-structured-catalogs/source-manifest.json', 'data/curated/dod-zt/source-manifest.json',
    'maps/800-53-to-dod-zt-overlays.json'];
  for (const file of files) {
    mkdirSync(dirname(join(f.root, file)), { recursive: true });
    writeFileSync(join(f.root, file), readFileSync(file));
  }
  const before = JSON.parse(f.get('data/source-registry.json'));
  const script = join(f.root, 'scripts/sync-zero-trust-source-registry.mjs');
  execFileSync(process.execPath, [script], { cwd: f.root, timeout: 15000 });
  const first = JSON.parse(f.get('data/source-registry.json'));
  execFileSync(process.execPath, [script], { cwd: f.root, timeout: 15000 });
  assert.deepEqual(JSON.parse(f.get('data/source-registry.json')), first);
  for (const artifact of before.artifacts.filter(row => row.metadata?.source_recovery?.status === 'verified_relocation')) {
    const next = first.artifacts.find(row => row.id === artifact.id);
    assert.equal(next.artifact_url, artifact.metadata.source_recovery.accepted_url);
    assert.equal(next.sha256, artifact.sha256);
    assert.equal(next.byte_length, artifact.byte_length);
    assert.equal(next.retrieved_at, artifact.retrieved_at);
    assert.deepEqual(next.metadata.source_recovery, artifact.metadata.source_recovery);
    assert.equal(first.publications.find(row => row.id === artifact.publication_source_id).artifact_url, next.artifact_url);
  }
  assert.deepEqual(first.freshness, before.freshness);
  const overlay = first.artifacts.find((artifact) => artifact.id === 'artifact-dod-zt-overlays-2024');
  assert.equal(overlay.lifecycle_status, 'historical');
  assert.equal(overlay.metadata.source_recovery.status, 'archive_content_verified');
  assert.notEqual(overlay.artifact_url, overlay.metadata.source_recovery.archival_corroboration.url);
  const beforeChangedInput = f.get('data/source-registry.json');
  const manifest = JSON.parse(f.get('data/curated/dod-zt/source-manifest.json'));
  const changed = manifest.documents.find((entry) => entry.source_key === 'dod-zt-capabilities');
  const sameLocator = changed.source_url;
  changed.checksum = checksum(Buffer.from('Different publisher bytes at the same location'));
  changed.byte_length += 1;
  f.put('data/curated/dod-zt/source-manifest.json', manifest);
  assert.equal(changed.source_url, sameLocator);
  assert.throws(() => execFileSync(process.execPath, [script], { cwd: f.root, timeout: 15000, stdio: 'pipe' }), /Reviewed DoD source relocation no longer matches/);
  assert.equal(f.get('data/source-registry.json'), beforeChangedInput);
});


test('FedRAMP hydration cannot replace accepted artifact bytes while the catalog retains another edition', async (t) => {
  const { root, put, get } = setup(t);
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const resolution = hydrationResolutions().find((row) => row.id === 'artifact-fedramp-2026-rules');
  const priorArtifact = registry.artifacts.find((row) => row.id === resolution.id);
  const oldBytes = readFileSync('data/fedramp-2026-rules.json');
  const incoming = readFileSync('tests/fixtures/fedramp/cr26-v33.json');
  const conflicting = oldBytes.equals(incoming) ? readFileSync('tests/fixtures/fedramp/cr26-2026-11-02.json') : incoming;
  assert.notEqual(checksum(conflicting), checksum(oldBytes));
  put('data/source-registry.json', registry);
  put('data/fedramp-2026-catalog.json', JSON.parse(readFileSync('data/fedramp-2026-catalog.json', 'utf8')));
  const before = get('data/source-registry.json');
  await assert.rejects(hydrateArtifacts({ root, only: resolution.id, resolutions: [resolution], fetchImpl: async () => ({ buf: conflicting, status: 200 }) }), /do not match the admitted catalog input/);
  assert.equal(get('data/source-registry.json'), before);
  assert.equal(JSON.parse(before).artifacts.find((row) => row.id === resolution.id).sha256, priorArtifact.sha256);
  await hydrateArtifacts({ root, only: resolution.id, resolutions: [resolution], fetchImpl: async () => ({ buf: oldBytes, status: 200 }) });
  const accepted = JSON.parse(get('data/source-registry.json')).artifacts.find((row) => row.id === resolution.id);
  const catalog = JSON.parse(get('data/fedramp-2026-catalog.json'));
  assert.equal(accepted.sha256, catalog.publisher_inventory.source_sha256);
  assert.equal(accepted.byte_length, oldBytes.length);
  assert.equal(accepted.record_count, catalog.publisher_inventory.eligible_count);
  const receipt = JSON.parse(get('data/artifact-hydration-manifest.json')).results.find((row) => row.id === resolution.id);
  assert.equal(receipt.sha256, accepted.sha256);
  assert.equal(receipt.byte_length, oldBytes.length);
  assert.equal(receipt.record_count, catalog.publisher_inventory.eligible_count);
  const nextCatalog = buildFedramp2026FromBytes(incoming, { publisher_inventory: { source_sha256: checksum(incoming), source_byte_length: incoming.length } });
  put('data/fedramp-2026-catalog.json', nextCatalog);
  await hydrateArtifacts({ root, only: resolution.id, resolutions: [resolution], fetchImpl: async () => ({ buf: incoming, status: 200 }) });
  const next = JSON.parse(get('data/source-registry.json')).artifacts.find((row) => row.id === resolution.id);
  assert.equal(next.sha256, checksum(incoming));
  assert.equal(next.byte_length, incoming.length);
  assert.equal(next.version, String(nextCatalog.source_version));
  assert.equal(next.record_count, 779);
  assert.equal(nextCatalog.records.length, 784, 'five prior records remain outside the current artifact count');
});

test('OSCAL hydration follows the admitted source identity and refuses older pinned or changed bytes before writes', async (t) => {
  const { root, put, get } = setup(t);
  const id = 'artifact-nist-800-172-rev3';
  const url = 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/SP800-172/rev3/json/NIST_SP800-172_rev3_catalog.json';
  const previous = Buffer.from(JSON.stringify({ catalog: { metadata: { version: '1.0.0' }, groups: [{ controls: [{ id: '03.01.01E' }] }] } }));
  const incoming = Buffer.from(JSON.stringify({ catalog: { metadata: { version: '1.0.1' }, groups: [{ controls: [{ id: '03.01.01E', title: 'Current requirement' }] }] } }));
  put('data/source-registry.json', {
    publications: [{ id: 'nist-800-172-rev3' }], sources: [],
    artifacts: [{ id, publication_source_id: 'nist-800-172-rev3', source_role: 'primary_data', format: 'oscal_json',
      artifact_url: url.replace('/main/', '/v1.5.0/'), sha256: checksum(previous), byte_length: previous.length, version: '1.0.0', record_count: 1, retrieved_at: '2026-08-07' }],
    catalog_source_bundles: [{ catalog_id: 'nist-800-172', publication_source_id: 'nist-800-172-rev3', primary_artifact_ids: [id] }],
  });
  put('data/requirements-800-172.json', { records: [{ id: '3.1.1E' }],
    publisher_inventory: { source_url: url, source_sha256: checksum(incoming), source_byte_length: incoming.length, publisher_version: '1.0.1' } });
  const resolution = loadHydrationResolutions(root).find((entry) => entry.id === id);
  assert.equal(resolution.url, url);
  const before = get('data/source-registry.json');
  await assert.rejects(hydrateArtifacts({ root, only: id, fetchImpl: async (requested) => {
    assert.equal(requested, url); return { buf: previous, status: 200 };
  } }), /OSCAL publisher bytes differ/);
  assert.equal(get('data/source-registry.json'), before);
  await hydrateArtifacts({ root, only: id, fetchImpl: async () => ({ buf: incoming, status: 200 }) });
  const accepted = JSON.parse(get('data/source-registry.json')).artifacts[0];
  assert.equal(accepted.artifact_url, url);
  assert.equal(accepted.sha256, checksum(incoming));
  assert.equal(accepted.byte_length, incoming.length);
  assert.equal(accepted.version, '1.0.1');
  const acceptedBytes = get('data/source-registry.json');
  const damaged = Buffer.from(incoming); damaged[damaged.length - 2] ^= 1;
  await assert.rejects(hydrateArtifacts({ root, only: id, fetchImpl: async () => ({ buf: damaged, status: 200 }) }));
  assert.equal(get('data/source-registry.json'), acceptedBytes);
});

test('an ineligible screenshot can wait for a policy or license change, while a failed image retries', async t => {
  const { root, put, get } = setup(t);
  const dataset = resources();
  const resource = dataset.resources[0];
  resource.canonicalUrl = 'https://github.com/OpenSCAP/scap-workbench';
  const commit = 'f'.repeat(40);
  const pinned = `https://raw.githubusercontent.com/OpenSCAP/scap-workbench/${commit}/dashboard.svg`;
  const screenshots = [];
  let readmes = 0;
  let license = 'NOASSERTION';
  let prior = [];
  const fetchImpl = async url => {
    if (url.includes('/commits/')) return Response.json({ sha: commit });
    if (url.endsWith('/releases/latest')) return new Response('', { status: 404 });
    if (url.includes('/readme?')) {
      readmes++;
      const markdown = '![Dashboard](dashboard.svg)\n![Preview](https://screens.invalid/preview.png)';
      return Response.json({ content: Buffer.from(markdown).toString('base64') });
    }
    if (url === 'https://api.github.com/repos/OpenSCAP/scap-workbench') {
      return Response.json({ full_name: 'OpenSCAP/scap-workbench', default_branch: 'main', archived: false, license: { spdx_id: license } });
    }
    screenshots.push(url);
    if (screenshots.length === 1) return new Response('', { status: 503 });
    return new Response('<svg width="120" height="80"></svg>', { headers: { 'Content-Type': 'image/svg+xml' } });
  };
  const visit = async () => {
    put('receipt', { input_reuse: { context: 'b'.repeat(64), prior } });
    const result = await enrichCommonsDataset(dataset, { id: 'a', refresh: true, fetchImpl, receiptPath: join(root, 'receipt') });
    prior = JSON.parse(get('receipt')).input_proofs;
    migrateResourceDataset(dataset, []);
    return result;
  };
  await visit();
  assert.equal((await visit()).unchanged, true);
  assert.equal(readmes, 1);
  assert.deepEqual(screenshots, []);
  license = 'GPL-3.0';
  await visit();
  assert.equal(resource.media, undefined);
  assert.deepEqual(screenshots, [pinned]);
  await visit();
  assert.equal(resource.media.items[0].url, pinned);
  assert.equal((await visit()).unchanged, true);
  assert.equal(readmes, 3);
  assert.deepEqual(screenshots, [pinned, pinned]);
});

test('mismatched project, missing branch or invalid archive data keeps the previously accepted project intact', async () => {
  const dataset = resources();
  const before = structuredClone(dataset);
  const valid = { full_name: 'example/a', default_branch: 'trunk', archived: false };
  for (const invalid of [{ full_name: 'example/b' }, { default_branch: '' }, { archived: 'false' }, { archived: undefined }]) {
    const seen = [];
    const fetchImpl = async url => { seen.push(url); return Response.json({ ...valid, ...invalid }); };
    await assert.rejects(enrichCommonsDataset(dataset, { refresh: true, id: 'a', fetchImpl }),
      error => error.repositoryStage === 'metadata');
    assert.deepEqual(seen, ['https://api.github.com/repos/example/a']);
    assert.deepEqual(dataset, before);
  }
});

test('an unchanged commit skips README retrieval but still tracks releases, license and archival', async t => {
  const { root, put, get } = setup(t);
  const dataset = resources();
  dataset.resources[0].resourceLane = 'open_source';
  let readmes = 0;
  const parse = JSON.parse;
  let metadataReads = 0;
  t.mock.method(JSON, 'parse', (text, ...args) => {
    if (/^\{"(?:sha|default_branch|tag_name)":/.test(text)) metadataReads++;
    return parse(text, ...args);
  });
  let sha = 'a'.repeat(40);
  let archived = false;
  let release = 'v1';
  let license = 'MIT';
  const fetchImpl = async url => {
    if (url.includes('/commits/')) return Response.json({ sha });
    if (url.includes('/readme?')) {
      readmes++;
      return Response.json({ content: Buffer.from('# Project\nA useful tool').toString('base64') });
    }
    if (url.endsWith('/releases/latest')) return release ? Response.json({ tag_name: release,
      html_url: 'https://github.com/example/a/releases/' + release }) : new Response('', { status: 404 });
    return Response.json({ default_branch: 'trunk', full_name: 'Example/A', license: { spdx_id: license }, archived });
  };
  let prior = [];
  const refresh = async () => {
    put('receipt', { input_reuse: { context: 'a'.repeat(64), prior } });
    const result = await enrichCommonsDataset(dataset, { id: 'a', refresh: true, fetchImpl, receiptPath: join(root, 'receipt') });
    prior = JSON.parse(get('receipt')).input_proofs;
    migrateResourceDataset(dataset, [{ url: dataset.resources[0].canonicalUrl, lane: 'open_source' }]);
    return result;
  };
  const resource = dataset.resources[0];
  await refresh();
  assert.equal(resource.currentVersion, 'v1');
  assert.equal(metadataReads, 3);
  assert.equal((await refresh()).unchanged, true);
  assert.equal(metadataReads, 3, 'identical repository, commit and release responses skip parsing');
  assert.equal(readmes, 1);
  release = 'v2';
  archived = true;
  await refresh();
  assert.equal(readmes, 1);
  assert.equal(resource.currentVersion, 'v2');
  assert.equal(metadataReads, 5, 'only the updated release and repository changed');
  assert.equal(resource.maintenanceStatus, 'archived');
  assert.equal(resource.lifecycle.status, 'archived');
  assert.equal(resource.resourceLane, 'legacy');
  const notice = dataset.evidenceCatalog.find(entry => entry.id === resource.lifecycle.evidenceRefs[0]);
  assert.equal(notice.sourceUrl, resource.repositoryEvidence.repositoryApiUrl);
  assert.equal(notice.retrievedAt, resource.repositoryEvidence.capturedAt);
  assert.equal(notice.locator, 'archived');
  assert.equal((await refresh()).unchanged, true);
  assert.equal(resource.warnings.length, 1);
  const original = structuredClone(resource.overview);
  resource.overview = { text: 'wrong project' };
  assert.ok(!(await refresh()).unchanged);
  assert.deepEqual(resource.overview, original);
  assert.equal((await refresh()).unchanged, true);
  assert.equal(readmes, 1);
  assert.equal(metadataReads, 5, 'damage to the rendered overview only rebuilds the local profile');
  release = null;
  archived = false;
  license = 'NOASSERTION';
  await refresh();
  assert.equal(resource.currentVersion, undefined);
  assert.equal(resource.maintenanceStatus, undefined);
  assert.equal(resource.resourceLane, 'open_source');
  assert.notEqual(resource.lifecycle.status, 'archived');
  assert.equal(resource.officialStatus, undefined);
  assert.deepEqual(resource.warnings, []);
  assert.equal((await refresh()).unchanged, true);
  assert.ok(!resource.toolProfile.release);
  assert.equal(resource.license, undefined);
  assert.equal(resource.toolProfile.license, undefined);
  assert.equal(readmes, 2);
  sha = 'b'.repeat(40);
  await refresh();
  assert.equal(readmes, 3);
  resource.repositoryEvidence.overviewExcerpt = 'bad local copy';
  await refresh();
  assert.equal(readmes, 4);
  assert.notEqual(resource.repositoryEvidence.overviewExcerpt, 'bad local copy');
});

test('repository stage survives quarantine and only a transient failure retries the source', async t => {
  const { root, put, get } = setup(t);
  put('data/resource.json', resources());
  for (const [status, attempts] of [[404, 1], [403, 1], [503, 2]]) {
    let calls = 0;
    const outcome = await runSourceTransaction({ root, sourceId: 'example', paths: ['data/resource.json'], attempts: 2,
      operation: () => enrichCommonsDataset(JSON.parse(get('data/resource.json')), { id: 'a', refresh: true,
        fetchImpl: async () => {
          calls++;
          return new Response('private publisher error', { status });
        } }),
    });
    assert.equal(calls, attempts);
    assert.equal(outcome.status, 'quarantined');
    assert.equal(outcome.error, `Repository metadata failed (HTTP ${status})`);
    assert.deepEqual(JSON.parse(get('data/resource.json')), resources());
  }
  let calls = 0;
  const recovered = await runSourceTransaction({ root, sourceId: 'example', paths: ['data/resource.json'], attempts: 2,
    operation: () => enrichCommonsDataset(JSON.parse(get('data/resource.json')), { id: 'a', refresh: true,
      fetchEvidence: () => {
        if (++calls === 1) throw Object.assign(new Error('private details'), { code: 'ECONNRESET' });
        return { sections: {}, facts: {}, media: [] };
      } }),
  });
  assert.equal(recovered.status, 'accepted');
  assert.equal(recovered.attempts, 2);
});

test('hydration follows each reviewed eCFR date and never guesses a missing or unrelated edition', async t => {
  const { root, put } = setup(t);
  const id = 'artifact-dod-cmmc-rule';
  const url = 'https://www.ecfr.gov/api/versioner/v1/full/2026-12-02/title-32.xml?part=170';
  const resolve = artifact_url => {
    put('data/source-registry.json', { artifacts: [{ id, artifact_url }], catalog_source_bundles: [] });
    return loadHydrationResolutions(root).find(row => row.id === id);
  };
  assert.equal(resolve(url).url, url);
  for (const rejected of [undefined, url.replace('170', '2002'), url.replace('12-02', '02-31'), url.replace('www.', 'other.')]) {
    const entry = resolve(rejected);
    assert.equal(entry.url, undefined);
    let calls = 0;
    await assert.rejects(hydrateArtifacts({ root, only: id, resolutions: [entry], fetchImpl: () => { calls++; } }), /reviewed Title 32 edition/);
    assert.equal(calls, 0);
  }
});

test('retained PDF revalidation reuses only matching output and still checks the publisher each time', async t => {
  const { root, put, get } = setup(t);
  const target = hydrationResolutions().find(row => row.id === 'artifact-dod-zt-capabilities');
  const bytes = Buffer.from('%PDF synthetic retained input');
  const publication = 'dod-zt-capabilities';
  const url = target.url.replace('dodcio.defense.gov', 'dowcio.war.gov');
  const digest = checksum(bytes);
  const recovery = { source_id: publication, status: 'verified_relocation', prior_url: target.url,
    accepted_url: url, inventory_url: 'https://dowcio.war.gov/Library/',
    byte_evidence: { sha256: digest, bytes: bytes.length } };
  const artifact = { id: target.id, publication_source_id: publication, artifact_url: url,
    sha256: digest, byte_length: bytes.length, record_count: 2, metadata: { source_recovery: recovery } };
  put('data/source-registry.json', { artifacts: [artifact], catalog_source_bundles: [] });
  const capture = { document_key: publication,
    source: { url: target.url, sha256: digest, byte_length: bytes.length, retrieved_at: '2026-06-15', pages: 1 },
    reconciliation: { pages_discovered: 1, pages_extracted: 1 } };
  put(target.fragmentManifest, capture);
  let calls = 0;
  let plan = { context: 'a'.repeat(64), prior: [] };
  const run = async (body = bytes) => {
    const resolutions = loadHydrationResolutions(root, () => plan);
    put('receipt', { input_reuse: plan });
    await hydrateArtifacts({ root, only: target.id, resolutions, receiptPath: join(root, 'receipt'),
      verifyPublisherBytes: true, fetchImpl: async requested => {
        calls++;
        assert.equal(requested, url);
        return { status: 200, buf: body };
      } });
    const receipt = JSON.parse(get('receipt'));
    plan = { ...plan, prior: receipt.input_proofs };
    return receipt.reused_inputs;
  };
  assert.equal(await run(), 0);
  assert.equal(await run(), 1);
  assert.equal(calls, 2);
  const manifestPath = 'data/artifact-hydration-manifest.json';
  const saved = get(manifestPath);
  await assert.rejects(run(Buffer.alloc(bytes.length, 1)), /differs/);
  assert.equal(get(manifestPath), saved);
  const damaged = JSON.parse(saved);
  damaged.results[0].pages_discovered = 4;
  put(manifestPath, damaged);
  assert.equal(await run(), 0);
  const corrected = JSON.parse(get(manifestPath)).results[0];
  assert.equal(corrected.retrieved_at, '2026-06-15');
  assert.equal(corrected.pages_discovered, 1);
  assert.equal(await run(), 1);
  capture.reconciliation.pages_extracted = 0;
  put(target.fragmentManifest, capture);
  await assert.rejects(run(), /reconciliation mismatch/);
  capture.source.url = 'https://unrelated.example/';
  put(target.fragmentManifest, capture);
  assert.equal(loadHydrationResolutions(root, () => plan).find(row => row.id === target.id).url, target.url);
});

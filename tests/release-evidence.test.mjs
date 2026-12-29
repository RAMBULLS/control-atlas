import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { parse, stringify } from 'yaml';
import { runInNewContext } from 'node:vm';
import test from "node:test";
import { classifyChangedPaths } from '../tools/classify-change-scope.mjs';
import { methodChanged, integrationReceipt, verifyGateEvidence, verifyMethodComparison, verifyNoSuppression, verifyEnforcementWorkflow, externalPaths, verifyChangedMethods, verifyCandidateMap } from '../tools/verify-change-evidence.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');

const candidate = 'a'.repeat(40);
function fixture(paths = ['src/ui/App.tsx']) {
  const map = { ...classifyChangedPaths(paths), candidateSha: candidate };
  const results = Object.fromEntries(['changes', 'prepush', 'generated', 'fast', 'unit', 'build', 'browser',
    'accessibility', 'lighthouse', 'contracts', 'windows-process', 'visual', 'automation', 'content', 'workflow-lint', 'evidence']
    .map(name => [name, { result: 'success' }]));
  results.changes.outputs = { ui_review_required: 'false' };
  return { map, results };
}

test('changed behavior requires actual selected hosted job results for the exact candidate', () => {
  const { map, results } = fixture();
  assert.ok(verifyGateEvidence(map, results, candidate).includes('browser'));
  for (const flag of [undefined, '', 'unknown', true]) {
    const changes = { result: 'success', outputs: { ui_review_required: flag } };
    assert.throws(() => verifyGateEvidence(map, { ...results, changes }, candidate), /ui-review/);
  }
  assert.throws(() => verifyGateEvidence(map, results, 'b'.repeat(40)), /Stale/);
  for (const state of ['skipped', 'cancelled', 'failure', undefined]) {
    assert.throws(() => verifyGateEvidence(map, { ...results, browser: { result: state } }, candidate), /browser/);
  }
  assert.throws(() => verifyGateEvidence({ ...map, unitRequired: undefined }, results, candidate), /Missing change-map/);
  assert.throws(() => verifyGateEvidence(map, { ...results, unrelated: { result: 'failure' } }, candidate), /Contradictory/);
  assert.throws(() => verifyGateEvidence(map, { ...results, changes: { result: 'success', outputs: { ui_review_required: 'true' } } }, candidate), /ui-review/);
});

test('documentation and source-data paths retain their existing selected gates', () => {
  for (const paths of [['docs/README.md'], ['data/frameworks.json'], ['artifacts/audits/result.md']]) {
    const { map, results } = fixture(paths);
    assert.doesNotThrow(() => verifyGateEvidence(map, results, candidate));
  }
});

test('the named analytics candidate cannot skip its independent evidence', () => {
  const before = [process.env.GITHUB_EVENT_NAME, process.env.GITHUB_HEAD_REF];
  try {
    process.env.GITHUB_EVENT_NAME = 'pull_request'; process.env.GITHUB_HEAD_REF = 'chore/rb-domain-t16-analytics';
    const { map, results } = fixture();
    assert.throws(() => verifyGateEvidence(map, results, candidate), /analytics-candidate/);
    assert.doesNotThrow(() => verifyGateEvidence(map, { ...results, 'analytics-candidate': { result: 'success' } }, candidate));
  } finally {
    for (const [index, key] of ['GITHUB_EVENT_NAME', 'GITHUB_HEAD_REF'].entries()) {
      if (before[index] === undefined) delete process.env[key]; else process.env[key] = before[index];
    }
  }
});

test('integration choices reject missing, stale, contradictory or self-declared green evidence', () => {
  const path = 'scripts/fetch-example.mjs';
  const changes = { [path]: 'digest' };
  const proof = 'reviewed endpoint response fixture';
  const evidence = [{ path: 'tests/fixtures/method.json', sha256: sha(proof) }];
  const integration = { path, owner: 'Rivet', diffSha256: 'digest',
    directRead: { result: 'selected', evidence },
    directCall: { result: 'unavailable', evidence },
    scriptedUi: { result: 'rejected', evidence } };
  const record = item => ({ version: 1, integrations: [item] });
  const verify = item => verifyMethodComparison([path], changes, record(item), {}, [], () => proof);
  assert.doesNotThrow(() => verify(integration));
  assert.throws(() => verifyMethodComparison([path], changes), /Missing/);
  assert.throws(() => verify({ ...integration, diffSha256: 'old' }), /stale/);
  assert.throws(() => verify({ ...integration, directCall: undefined }), /Missing method/);
  assert.throws(() => verify({ ...integration, scriptedUi: integration.directRead }), /Contradictory/);
  for (const key of ['passed', 'accepted', 'qualified']) assert.throws(() => verify({ ...integration, [key]: true }), /assert acceptance/);
  assert.throws(() => verify({ ...integration, owner: 'x' }), /owner/);
  assert.throws(() => verify({ ...integration, directRead: { result: 'selected', evidence: 'abcdefghijkl' } }), /Missing method/);
  assert.throws(() => verify({ ...integration, directRead: { result: 'selected', evidence: [{ path: 'package.json', sha256: sha(proof) }] } }), /fixture/);
  assert.throws(() => verifyMethodComparison([path], changes, record(integration), {}, [], () => 'changed'), /Stale method fixture/);
});

test('integration ownership follows SDK, fetch, endpoint configuration and renamed boundaries', () => {
  const sources = {
    'src/shared/service.ts': 'export const read = () => fetch(path);',
    'src/shared/telemetry.ts': 'import Vendor from "@vendor/sdk"; Vendor.init({ option: false });',
    'config/vendor.json': '{"address":"https://publisher.example/api"}',
    'src/shared/settings.ts': 'export const endpoint = "next";',
    'src/ui/Help.tsx': 'const link = "https://official.example/guide";',
    'docs/README.md': 'fetch("endpoint")',
    'tests/example.test.mjs': 'fetch("test fixture")',
  };
  assert.deepEqual(externalPaths(Object.keys(sources), sources), [
    'src/shared/service.ts', 'src/shared/telemetry.ts', 'config/vendor.json', 'src/shared/settings.ts',
  ]);
  const renamed = { 'src/shared/old.ts': 'fetch(url)', 'src/shared/new.ts': 'fetch(url)' };
  assert.deepEqual(externalPaths(Object.keys(renamed), renamed), Object.keys(renamed));
  assert.deepEqual(externalPaths(['src/shared/owned.ts'], {}, ['src/shared/owned.ts']), ['src/shared/owned.ts']);
  assert.throws(() => verifyMethodComparison(['src/shared/service.ts'], { 'src/shared/service.ts': 'digest' }, undefined, sources), /Missing external/);
});


test('integration decisions follow changed methods, including options and referenced endpoints', () => {
  const path = 'scripts/fetch-example.mjs';
  const before = `const root = 'https://publisher.example';
    const part = '/current';
    const uri = new URL(part, root);
    const options = {method: 'GET', redirect: 'error'};
    const read = async () => fetch(uri, options);
    console.log('working');`;
  assert.equal(methodChanged(path, before, before.replace('working', 'loading')), false);
  assert.equal(methodChanged(path, before, '// reviewed\n' + before.replace('uri, options', 'uri,options')), false);
  for (const [a, b] of [['/current', '/previous'], ['GET', 'POST'], ['error', 'follow'], ['publisher', 'other'], ['fetch(', 'client.get(']]) {
    assert.equal(methodChanged(path, before, before.replace(a, b)), true, a);
  }
  assert.equal(methodChanged(path, before, ''), true);
  assert.equal(methodChanged(path, '', before), true);
  const a = 'import SDK from "@vendor/sdk"; SDK.init({timeout: 20}); const label = "x"';
  assert.equal(methodChanged('src/client.ts', a, a.replace('20', '50')), true);
  assert.equal(methodChanged('src/client.ts', a, a.replace('"x"', '"y"')), false);
  assert.equal(methodChanged('src/reader.ts', 'const read = () => fetch("/a")', 'const read = () => fetch("/b")'), true);
  assert.equal(methodChanged('src/widget.tsx', 'const title = "A";', 'const title = "B";'), false);
  assert.equal(methodChanged('tools/snapshot.mjs', 'const a = readFileSync("input-1")', 'const a = readFileSync("input-2")'), true);
  assert.equal(methodChanged('config/client.json', '{"endpoint":"v1","title":"old"}', '{"endpoint":"v1","title":"new"}'), false);
  assert.equal(methodChanged('config/client.json', '{"endpoint":"v1"}', '{"endpoint":"v2"}'), true);
  assert.equal(methodChanged('package.json', '{"scripts":{"test":"one"}}', '{"scripts":{"test":"two"}}'), false);
  assert.equal(methodChanged('package.json', '{"dependencies":{"vendor-sdk":"1"}}', '{"dependencies":{"vendor-sdk":"2"}}'), true);
  assert.equal(methodChanged('.github/workflows/example.yml', 'run: curl https://example.org/a', 'run: curl https://example.org/b'), true);
  assert.equal(methodChanged('.github/workflows/example.yml', 'run: npm test', 'run: npm run lint'), false);
  assert.equal(methodChanged('src/App.ts', 'const x = fetch("a")', 'const x = fetch('), true);
});

test('publisher requests through the shared fetch helper retain endpoint and option evidence', () => {
  const path = 'scripts/fetch-example.mjs';
  for (const source of [
    "import { strictConditionalFetch } from './lib/strict-conditional-fetch.mjs';",
    "import { strictConditionalFetch as requestPage } from './lib/strict-conditional-fetch.mjs';",
    "import { createStrictConditionalFetch } from './lib/strict-conditional-fetch.mjs'; const requestPage = createStrictConditionalFetch({});",
    "import { createStrictConditionalFetch as build } from './lib/strict-conditional-fetch.mjs'; const requestPage = build({});",
  ]) {
    const get = source.includes('requestPage') ? 'requestPage' : 'strictConditionalFetch';
    const code = source + `
      const CHANGE_LOG_URL = 'https://publisher.example/current';
      async function fetchText(url, label) { console.log(label); return ${get}(url, { redirect: 'error' }); }
      fetchText(CHANGE_LOG_URL, 'loading');`;
    assert.equal(methodChanged(path, code, code.replace('/current', '/archived')), true, source);
    assert.equal(methodChanged(path, code, code.replace('error', 'follow')), true, source);
    assert.equal(methodChanged(path, code, code.replace('loading', 'received')), false, source);
  }
});

test('only inputs that feed the integration affect a source comparison', () => {
  const path = 'src/client.ts';
  for (const body of [
    'function load(url, label) { console.log(label); return fetch(url); }',
    'const load = (url, label) => { console.log(label); return fetch(url); };',
  ]) {
    const code = body + ' load("/current", "waiting");';
    assert.equal(methodChanged(path, code, code.replace('current', 'next')), true);
    assert.equal(methodChanged(path, code, code.replace('waiting', 'started')), false);
  }
  const headers = 'const h = new Headers(); h.set("Accept", "text/plain"); fetch("/a", { headers: h })';
  assert.equal(methodChanged(path, headers, headers.replace('text/plain', 'application/json')), true);
  const options = 'const opts: RequestInit = {cache:"no-store"}; fetch("/a",opts)';
  assert.equal(methodChanged(path, options, options.replace(': RequestInit', '')), false);
  assert.equal(methodChanged(path, 'window.scrollTo(0,10)', 'window.scrollTo(0,20)'), false);
  assert.equal(methodChanged(path, 'const card = {url:"/help"}', 'const card = {url:"/about"}'), false);
  assert.equal(methodChanged('.github/ISSUE_TEMPLATE/correction.yml',
    'placeholder: Category: Example', 'placeholder: "Category: Example"'), false);
  const config = '{"endpoint":"/a","timeout":1000}';
  assert.equal(methodChanged('config/client.json', config, config.replace('1000', '5000')), true);
  assert.equal(methodChanged('config/client.json', config, '{"timeout":1000,"endpoint":"/a"}'), false);
  assert.equal(methodChanged('config/client.yml', 'endpoint: /a\n', '# updated\nendpoint: /a\n'), false);
});

test('a publisher locator and an unrelated inventory Set can both be called raw', () => {
  const path = 'scripts/lib/publisher-inventory.mjs';
  const before = `
    function category(entry) {
      const raw = entry.authority_url;
      return new URL(raw, entry.detail_url).href;
    }
    function inventory() {
      const raw = new Set();
      for (const levelId of ['LEVEL-2', 'LEVEL-3']) raw.add(levelId);
    }`;
  assert.equal(methodChanged(path, before, before.replace("['LEVEL-2', 'LEVEL-3']", "['LEVEL-1', 'LEVEL-2']")), false);
  const changed = before.replace('const levelId of', 'const [levelId, dependencies] of');
  assert.equal(methodChanged(path, before, changed), false);
  assert.equal(methodChanged(path, before, before.replace('raw.add(levelId)', 'raw.add(levelId.trim())')), false);
  assert.equal(methodChanged(path, before, before.replace('authority_url', 'replacement_url')), true);
  assert.equal(methodChanged(path, before, before.replace('entry.detail_url', 'entry.fallback_url')), true);
});

test('transitive request arguments and mutations follow the binding visible at each use', () => {
  const path = 'src/read.ts';
  const code = `
    function load(input: string) { return fetch(input); }
    function display() {
      const headers = new Headers();
      headers.set("Accept", "unused");
      function load(input: string) { return input.trim(); }
      load("label");
    }
    const path = "/active";
    load(path);
    const headers = new Headers();
    function setHeaders() { headers.set("Accept", "application/json"); }
    const options = { headers };
    options.redirect = "error";
    fetch("/read", options);`;
  for (const word of ['label', 'unused']) assert.equal(methodChanged(path, code, code.replace(word, 'updated')), false, word);
  for (const word of ['/active', 'application/json', 'error']) assert.equal(methodChanged(path, code, code.replace(word, 'changed')), true, word);
});

test('different callbacks can reuse a parameter name without sharing method evidence', () => {
  const path = 'scripts/read.mjs';
  const code = `
    const read = ({path}) => fetch(path);
    const label = (path) => path.toUpperCase();
    read({path: "/published"});
    label("instructions");`;
  assert.equal(methodChanged(path, code, code.replace('instructions', 'guidance')), false);
  assert.equal(methodChanged(path, code, code.replace('/published', '/held')), true);
});

test('imported workers, HTTP clients and aliases stay in their own scope', () => {
  for (const [declaration, use] of [
    ['import { strictConditionalFetch as read } from "./request.mjs";', 'read("/current");'],
    ['import { createStrictConditionalFetch as make } from "./request.mjs"; const read = make();', 'read("/current");'],
    ['import read from "@vendor/sdk";', 'read.query("/current");'],
    ['import * as read from "@vendor/sdk";', 'read.query("/current");'],
  ]) {
    const code = `${declaration} ${use} function text(read) { return read("label"); }`;
    const path = 'src/service.ts';
    assert.equal(methodChanged(path, code, code.replace('label', 'message')), false, declaration);
    assert.equal(methodChanged(path, code, code.replace('current', 'next')), true, declaration);
    assert.equal(methodChanged(path, code, code.replace('./request', './new-request').replace('@vendor', '@other')), true, declaration);
  }
});

test('endpoint inputs survive loop bindings, destructuring and nested calls', () => {
  const examples = [
    'const urls = ["/current"]; for (const address of urls) fetch(address);',
    'const [address] = ["/current"]; fetch(address);',
    'const {links: {current: address}} = {links: {current: "/current"}}; fetch(address);',
    'const options = {}; options["base"] = "/current"; fetch(options.base);',
    'function load() { if (ok) { var address = "/current"; } fetch(address); }',
    'const address = "/current"; function load(){ items.forEach(() => fetch(address)); }',
  ];
  for (const example of examples) {
    const code = example + ' function label() { const address = "help"; return address; }';
    assert.equal(methodChanged('src/source.mjs', code, code.replace('help', 'other')), false, example);
    assert.equal(methodChanged('src/source.mjs', code, code.replace('/current', '/next')), true, example);
  }
});

test('the selected destructured property, index and default affect a request independently of siblings', () => {
  const path = 'src/request.ts';
  for (const [source, from, to] of [
    ['const {current: addr} = options; fetch(addr)', 'current', 'prior'],
    ['function read({current: addr}) { fetch(addr) }', 'current', 'prior'],
    ['const {current: {link: addr}} = options; fetch(addr)', 'current', 'prior'],
    ['for (const {current: addr} of options) fetch(addr)', 'current', 'prior'],
    ['const [addr] = options; fetch(addr)', '[addr]', '[,addr]'],
    ['const fallback = "/a"; const {addr = fallback} = options; fetch(addr)', '"/a"', '"/b"'],
    ['function read({addr = "/a"}) { fetch(addr) }', '"/a"', '"/b"'],
    ['const key = "current"; const {[key]: addr} = options; fetch(addr)', 'current', 'prior'],
  ]) assert.equal(methodChanged(path, source, source.replace(from, to)), true, source);
  const unused = 'const {current: addr, label = "help"} = options; fetch(addr)';
  assert.equal(methodChanged(path, unused, unused.replace('help', 'loading')), false);
});

test('only actual hosted job conclusions enter the receipt for the exact candidate', () => {
  const { map, results } = fixture(['docs/README.md']);
  map.comparisonBase = 'c'.repeat(40);
  results.generated.result = 'skipped';
  const receipt = integrationReceipt(map, results, candidate, []);
  assert.equal(receipt.candidateSha, candidate);
  assert.equal(receipt.comparisonBase, map.comparisonBase);
  assert.equal(receipt.gates.generated, 'skipped');
  assert.equal(receipt.gates.content, 'success');
  assert.deepEqual(receipt.integrations, []);
  assert.ok(!JSON.stringify(receipt).includes('outputs'));
  assert.throws(() => integrationReceipt(map, results, 'd'.repeat(40), []), /Stale/);
  assert.throws(() => integrationReceipt(map, { ...results, content: { result: 'skipped' } }, candidate, []), /content/);
  const built = fixture(['data/catalog.json']);
  assert.throws(() => verifyGateEvidence(built.map, { ...built.results, generated: { result: 'skipped' } }, candidate), /generated/);
});

test('new skipped tests and ignored workflow failures cannot supply acceptance', () => {
  for (const line of ['+test.skip("missing proof", () => {})', '+it.only("one case", () => {})', '+  continue-on-error: true',
    '+test.describe.skip("x", () => {})', '+test.fixme("x")', '+test.todo("x")', '+xit("x")',
    '+test("x", { skip: true }, () => {})', '+continue-on-error: "true"', '+continue-on-error: ${{ true }}',
    '+run: npm test || true', '+if: false', '-test("coverage", () => {})', '-assert.equal(actual, expected)']) {
    assert.throws(() => verifyNoSuppression(line), /weaken|Removed/);
  }
  assert.doesNotThrow(() => verifyNoSuppression('-test.skip("removed skip", () => {})\n+test("real test", () => {})'));
});

test('required workflow retains unconditional validation and actual result binding', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  assert.doesNotThrow(() => verifyEnforcementWorkflow(workflow));
  for (const job of ['changes', 'required']) for (const mutate of [
    step => { step.run += ' || true'; }, step => { step.if = false; },
    step => { step['continue-on-error'] = '${{ true }}'; }, step => { step.env = { BASE_SHA: '${{ github.sha }}' }; },
  ]) {
    const document = parse(workflow);
    mutate(document.jobs[job].steps.find(step => step.name === (job === 'changes' ? 'Validate changed integration evidence and verification integrity' : 'Require actual evidence for every selected gate')));
    assert.throws(() => verifyEnforcementWorkflow(stringify(document)), /enforcement/);
  }
  for (const job of ['changes', 'required', 'checks']) {
    const document = parse(workflow); document.jobs[job].if = false;
    assert.throws(() => verifyEnforcementWorkflow(stringify(document)), /enforcement/);
  }
  const document = parse(workflow);
  const unbound = parse(workflow);
  unbound.jobs.required.needs = unbound.jobs.required.needs.filter(job => job !== 'ui-review');
  assert.throws(() => verifyEnforcementWorkflow(stringify(unbound)), /enforcement/);
  delete document.jobs.changes.outputs.ui_review_required;
  assert.throws(() => verifyEnforcementWorkflow(stringify(document)), /enforcement/);
  document.jobs.changes.outputs.ui_review_required = parse(workflow).jobs.changes.outputs.ui_review_required;
  const drifted = parse(workflow);
  drifted.jobs.required.steps.find(step => step.id === 'base').env = { EVENT_BASE_SHA: '${{ github.event.pull_request.base.sha || github.event.before }}' };
  assert.throws(() => verifyEnforcementWorkflow(stringify(drifted)), /enforcement/);
  document.jobs.changes.steps.find(step => step.id === 'base').env = { EVENT_BASE_SHA: '${{ github.sha }}' };
  assert.throws(() => verifyEnforcementWorkflow(stringify(document)), /enforcement/);
  assert.throws(() => verifyEnforcementWorkflow(workflow + '\njobs: {}\n'), /unique|same|duplicate/i);
  for (const job of ['changes', 'required', 'checks']) for (const [task, expected] of [['standard', true], ['refresh', false], ['nightly', false]]) {
    assert.equal(runInNewContext(parse(workflow).jobs[job].if.slice(3, -2).trim(), {
      github: { event_name: 'workflow_dispatch' }, inputs: { task }, always: () => true,
    }), expected, `${job} preserves manual ${task} routing`);
  }
});

test('additional integration surfaces and misleading verifier names retain evidence requirements', () => {
  const sources = {
    'src/x/verify-change-evidence-client.ts': 'navigator.sendBeacon(url, data)',
    'src/a.ts': 'new Image().src = url', 'src/b.ts': 'https.request(url)',
    'src/c.ts': 'got(url)', 'src/d.ts': "import v from 'vendor-analytics'",
    'index.html': '<script src="https://vendor.example/sdk.js"></script>',
    'public/a.css': '@import url("https://vendor.example/style.css")',
    'src/a.vue': '<script src="https://vendor.example/sdk.js"></script>',
    '.github/workflows/ci.yml': 'run: curl https://publisher.example/api',
    'package.json': 'dependenciesChanged',
  };
  assert.deepEqual(externalPaths(Object.keys(sources), sources), Object.keys(sources));
});

test('git-backed validation binds renamed/deleted integrations, fixture bytes and classifier SHA', t => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-evidence-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (path, value) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), value); };
  const commit = () => { git('add', '.'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
  git('init', '-q');
  write('.github/workflows/ci.yml', readFileSync('.github/workflows/ci.yml', 'utf8'));
  write('src/old.ts', 'export const read = () => fetch("https://publisher.example/api");\n');
  write('tests/fixtures/method.json', '{"observed":"official payload"}\n');
  const base = commit();
  write('src/old.ts', readFileSync(join(root, 'src/old.ts'), 'utf8') + "const title = 'updated';\n");
  const cosmetic = commit();
  assert.match(verifyChangedMethods(base, cosmetic, { root }), /0 changed integrations/);
  write('src/old.ts', 'export const read = () => fetch("https://publisher.example/api");\n');
  write('src/new.ts', readFileSync(join(root, 'src/old.ts'), 'utf8'));
  rmSync(join(root, 'src/old.ts'));
  const changed = commit();
  assert.throws(() => verifyChangedMethods(base, changed, { root }), /external-methods/);
  const evidence = [{ path: 'tests/fixtures/method.json', sha256: sha(readFileSync(join(root, 'tests/fixtures/method.json'))) }];
  const integrations = ['src/old.ts', 'src/new.ts'].map(path => ({ path, owner: 'Rivet',
    diffSha256: sha(execFileSync('git', ['diff', '--no-ext-diff', '--raw', '--no-abbrev', '--no-renames', '-z', `${base}..${changed}`, '--', path], { cwd: root, encoding: 'utf8' })),
    directRead: { result: 'selected', evidence }, directCall: { result: 'unavailable', evidence }, scriptedUi: { result: 'rejected', evidence } }));
  write('.github/external-methods.json', JSON.stringify({ version: 1, integrations }));
  const proved = commit();
  assert.match(verifyChangedMethods(base, proved, { root }), /2 changed integrations/);
  // A shallow runner and the developer checkout need identical evidence identities.
  execFileSync('git', ['config', '--local', 'core.abbrev', '12'], { cwd: root });
  assert.match(verifyChangedMethods(base, proved, { root }), /2 changed integrations/);
  write('tests/fixtures/method.json', '{"observed":"changed fixture"}\n');
  const stale = commit();
  assert.throws(() => verifyChangedMethods(base, stale, { root }), /Stale method fixture/);
  assert.throws(() => verifyChangedMethods('', proved, { root }), /Missing comparison base/);
  const classifier = execFileSync(process.execPath, [join(process.cwd(), 'tools/classify-change-scope.mjs'), '--base', base, '--head', proved, '--json', join(root, 'map.json')], { cwd: root, encoding: 'utf8' });
  assert.match(classifier, /build_required=true/);
  const map = JSON.parse(readFileSync(join(root, 'map.json'), 'utf8'));
  assert.equal(map.candidateSha, proved);
  assert.doesNotThrow(() => verifyCandidateMap(map, base, proved, { root }));
  const { results } = fixture();
  const run = (baseSha, sha, jobs) => execFileSync(process.execPath, [
    join(process.cwd(), 'tools/verify-change-evidence.mjs'), '--results', '--map', 'map.json',
  ], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GITHUB_EVENT_NAME: 'push', BASE_SHA: baseSha, GITHUB_SHA: sha,
      GITHUB_RUN_ID: '101', GITHUB_RUN_ATTEMPT: '2', GATE_RESULTS: JSON.stringify(jobs) },
  });
  const receipt = JSON.parse(run(base, proved, results).split('Hosted integration evidence: ')[1]);
  assert.equal(receipt.candidateSha, proved);
  assert.equal(receipt.comparisonBase, base);
  assert.equal(receipt.run, '101');
  assert.equal(receipt.attempt, '2');
  assert.equal(receipt.integrations.length, 2);
  assert.equal(receipt.gates.browser, 'success');
  for (const args of [[proved, proved, results], [base, stale, results],
    [base, proved, { ...results, browser: { result: 'failure' } }]]) {
    assert.throws(() => run(...args), error => error.status !== 0 && !error.stdout.includes('Hosted integration evidence'));
  }
  assert.throws(() => verifyCandidateMap({ ...map, browserRequired: false }, base, proved, { root }), /Contradictory change map/);
  assert.throws(() => verifyCandidateMap(map, proved, proved, { root }), /provenance/);
  write('docs/README.md', 'A presentation-only example mentioning fetch(endpoint).\n');
  const documentation = commit();
  assert.match(verifyChangedMethods(stale, documentation, { root }), /0 changed integrations/);
  write('data/source.json', '{}\n');
  const refresh = commit();
  assert.match(verifyChangedMethods(documentation, refresh, { root }), /Source-data admission owns/);
});

test("release evidence is owned by executable gates and keeps external proof boundaries honest", () => {
  const operations = readFileSync("docs/OPERATIONS.md", "utf8");
  const packageManifest = JSON.parse(readFileSync("package.json", "utf8"));

  for (const script of ["precommit", "checks:wait", "ship:main", "test:e2e:live:smoke"]) {
    assert.ok(packageManifest.scripts[script], `missing ${script} release gate`);
  }
  assert.match(operations, /CI artifacts, the pull request, and the release/);
  assert.match(operations, /Automated browser emulation is not physical-device evidence/);
  assert.match(operations, /Automated axe is not hands-on NVDA, VoiceOver, or TalkBack evidence/);
  assert.doesNotMatch(operations, /docs\/audits/);
});

test("footer freshness separates product release from generated source data", () => {
  const footer = readFileSync("src/ui/components/SiteFooter.tsx", "utf8");
  const builder = readFileSync("tools/build-static-site.mjs", "utf8");

  assert.match(footer, /Product release \{PRODUCT_RELEASE_DATE\}/);
  assert.match(footer, /Source data built \{SOURCE_DATA_DATE\}/);
  assert.doesNotMatch(footer, /source-registry\.json|Last updated/);
  assert.match(builder, /data\/generated\/sources\.json/);
  assert.match(builder, /source_data_generated_at: sourceDataGeneratedAt/);
  assert.match(builder, /released_at: releaseDate/);
});

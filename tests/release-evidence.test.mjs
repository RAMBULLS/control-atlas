import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifyChangedPaths } from '../tools/classify-change-scope.mjs';
import { verifyGateEvidence, verifyMethodComparison, verifyNoSuppression, verifyEnforcementWorkflow, externalPaths } from '../tools/verify-change-evidence.mjs';

const candidate = 'a'.repeat(40);
function fixture(paths = ['src/ui/App.tsx']) {
  const map = { ...classifyChangedPaths(paths), candidateSha: candidate };
  const results = Object.fromEntries(['changes', 'prepush', 'generated', 'fast', 'unit', 'build', 'browser',
    'accessibility', 'lighthouse', 'contracts', 'windows-process', 'visual', 'automation', 'content', 'workflow-lint', 'evidence']
    .map(name => [name, { result: 'success' }]));
  return { map, results };
}

test('changed behavior requires actual selected hosted job results for the exact candidate', () => {
  const { map, results } = fixture();
  assert.ok(verifyGateEvidence(map, results, candidate).includes('browser'));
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

test('integration choices reject missing, stale, contradictory or self-declared green evidence', () => {
  const path = 'scripts/fetch-example.mjs';
  const changes = { [path]: 'digest' };
  const integration = { path, owner: 'Rivet', diffSha256: 'digest',
    directRead: { result: 'selected', evidence: 'Official endpoint response fixture' },
    directCall: { result: 'unavailable', evidence: 'Publisher declares no callable interface' },
    scriptedUi: { result: 'rejected', evidence: 'Structured endpoint provides required fields' } };
  const record = item => ({ version: 1, integrations: [item] });
  assert.doesNotThrow(() => verifyMethodComparison([path], changes, record(integration)));
  assert.throws(() => verifyMethodComparison([path], changes), /Missing/);
  assert.throws(() => verifyMethodComparison([path], changes, record({ ...integration, diffSha256: 'old' })), /stale/);
  assert.throws(() => verifyMethodComparison([path], changes, record({ ...integration, directCall: undefined })), /Missing method/);
  assert.throws(() => verifyMethodComparison([path], changes, record({ ...integration, scriptedUi: integration.directRead })), /Contradictory/);
  assert.throws(() => verifyMethodComparison([path], changes, record({ ...integration, passed: true })), /assert acceptance/);
  assert.throws(() => verifyMethodComparison([path], changes, record({ ...integration, owner: '' })), /owner/);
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

test('new skipped tests and ignored workflow failures cannot supply acceptance', () => {
  for (const line of ['+test.skip("missing proof", () => {})', '+it.only("one case", () => {})', '+  continue-on-error: true']) {
    assert.throws(() => verifyNoSuppression(line), /weaken/);
  }
  assert.doesNotThrow(() => verifyNoSuppression('-test.skip("removed skip", () => {})\n+test("real test", () => {})'));
});

test('required workflow retains unconditional validation and actual result binding', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  assert.doesNotThrow(() => verifyEnforcementWorkflow(workflow));
  assert.throws(() => verifyEnforcementWorkflow(workflow.replace('run: node tools/verify-change-evidence.mjs --results', 'run: echo --results')), /Removed/);
  assert.throws(() => verifyEnforcementWorkflow(workflow.replace('      - name: Require actual evidence', '        if: false\n      - name: Require actual evidence')), /skipped/);
  assert.throws(() => verifyEnforcementWorkflow(workflow.replace('      - name: Validate changed integration evidence and verification integrity', '      - name: Validate changed integration evidence and verification integrity\n        if: false')), /Skipped/);
  const changes = workflow.split('  changes:')[1].split('\n  evidence:')[0];
  assert.match(changes, /run: node tools\/verify-change-evidence\.mjs --base "\$BASE_SHA" --head "\$GITHUB_SHA"/);
  const required = workflow.split('\n  required:')[1].split('\n  checks:')[0];
  assert.match(required, /GATE_RESULTS: \$\{\{ toJSON\(needs\) \}\}/);
  assert.match(required, /run: node tools\/verify-change-evidence\.mjs --results --map \.ci\/ci-change-map\.json/);
  assert.doesNotMatch(required, /continue-on-error|\n {8}if:/);
  assert.match(required, /name: ci-change-map/);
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

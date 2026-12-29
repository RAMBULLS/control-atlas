import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyChangedPaths, classifyNameStatus } from '../tools/classify-change-scope.mjs';

test('refresh reporter-only edits run the existing recovery and quarantine unit coverage', () => {
  const result = classifyChangedPaths(['tools/report-refresh-alerts.mjs']);
  assert.equal(result.automationChanged, true);
  assert.equal(result.unitRequired, true);
  assert.equal(result.buildRequired, false);
  assert.equal(result.browserRequired, false);
});

test('audit evidence uses the narrow integrity path', () => {
  const result = classifyChangedPaths(['artifacts/audits/control-atlas/results.md']);
  assert.equal(result.scope, 'evidence-only');
  assert.equal(result.evidenceOnly, true);
  assert.equal(result.buildRequired, false);
  assert.equal(result.browserRequired, false);
  assert.equal(result.securityRequired, false);
  const productResearch = classifyChangedPaths(['visual-audit-findings.md']);
  assert.equal(productResearch.contentChanged, true);
  assert.equal(productResearch.buildRequired, false);
  assert.equal(productResearch.browserRequired, false);
});

test('styles trigger build, browser, accessibility, and Lighthouse without unit tests', () => {
  const result = classifyChangedPaths(['src/styles/orbital.css']);
  assert.equal(result.stylesChanged, true);
  assert.equal(result.buildMode, 'incremental');
  assert.equal(result.buildRequired, true);
  assert.equal(result.browserRequired, true);
  assert.equal(result.accessibilityRequired, true);
  assert.equal(result.lighthouseRequired, true);
  assert.equal(result.unitRequired, false);
});

test('data and dependency changes select the conservative build and relevant gates', () => {
  for (const path of ['data/source-registry.json', 'scripts/build-framework-data.mjs', 'package-lock.json', 'requirements-data.txt']) {
    const result = classifyChangedPaths([path]);
    assert.equal(result.buildMode, 'full', path);
    assert.equal(result.buildRequired, true, path);
    assert.equal(result.unitRequired, true, path);
    assert.equal(result.browserRequired, true, path);
  }
  assert.equal(classifyChangedPaths(['data/source-registry.json']).dataRequired, true);
  assert.equal(classifyChangedPaths(['package-lock.json']).securityRequired, true);
  const python = classifyChangedPaths(['requirements-data.txt']);
  assert.equal(python.dependenciesChanged, true);
  assert.equal(python.dataRequired, true);
  assert.equal(python.securityRequired, true);
});

test('workflow-only changes run automation contracts and actionlint without product gates', () => {
  const result = classifyChangedPaths(['.github/workflows/ci.yml']);
  assert.equal(result.workflowsChanged, true);
  assert.equal(result.automationOnly, true);
  assert.equal(result.workflowLintRequired, true);
  assert.equal(result.securityRequired, false);
  assert.equal(result.buildRequired, false);
  assert.equal(result.browserRequired, false);
});

test('automation-only changes select the sub-second contract path', () => {
  const result = classifyChangedPaths([
    'package.json',
    'tools/wait-for-checks.mjs',
    'tests/wait-for-checks.test.mjs',
  ]);
  assert.equal(result.automationChanged, true);
  assert.equal(result.automationOnly, true);
  assert.equal(result.dependenciesChanged, false);
  assert.equal(result.buildRequired, false);
  assert.equal(result.unitRequired, false);
  assert.equal(result.browserRequired, false);
});

test('repository text policy is classified as automation', () => {
  const result = classifyChangedPaths(['.gitattributes']);
  assert.equal(result.automationChanged, true);
  assert.equal(result.automationOnly, true);
  assert.equal(result.buildRequired, false);
});

test('automation mixed with runtime changes keeps the affected runtime gates', () => {
  const result = classifyChangedPaths(['package.json', 'src/ui/App.tsx']);
  assert.equal(result.automationChanged, true);
  assert.equal(result.automationOnly, false);
  assert.equal(result.buildRequired, true);
  assert.equal(result.unitRequired, true);
  assert.equal(result.browserRequired, true);
});

test('browser-test changes build a fixture artifact but do not run unrelated unit tests', () => {
  const result = classifyChangedPaths(['tests/e2e/navigation-fidelity.spec.mjs']);
  assert.equal(result.testsChanged, true);
  assert.equal(result.buildRequired, true);
  assert.equal(result.browserRequired, true);
  assert.equal(result.unitRequired, false);
});

test('deletes and renames are classified instead of forcing complete history', () => {
  const deleted = classifyNameStatus('D\0src/retired.ts\0');
  assert.equal(deleted.codeChanged, true);
  assert.equal(deleted.buildRequired, true);

  const renamed = classifyNameStatus('R100\0src/old.css\0src/new.css\0');
  assert.equal(renamed.stylesChanged, true);
  assert.deepEqual(renamed.changedPaths, ['src/old.css', 'src/new.css']);
});

test('empty and malformed diffs fail closed', () => {
  for (const diff of ['', 'X-invalid\0src/app.ts\0', 'M\0']) {
    const result = classifyNameStatus(diff);
    assert.equal(result.scope, 'full');
    assert.equal(result.buildMode, 'full');
    assert.equal(result.buildRequired, true);
    assert.equal(result.securityRequired, true);
  }
});

test('brand corpus proof follows generated inputs, dependencies and the actual proof code', () => {
  for (const file of ['data/source-registry.json', 'src/shared/brand-signals.mjs', 'tools/generated-data-cache-key.mjs',
    'scripts/build-framework-data.mjs', 'package-lock.json', 'tests/graph/brandRotation.test.ts']) {
    assert.equal(classifyChangedPaths([file]).dataRequired, true, file);
  }
  for (const file of ['docs/PRD.md', 'src/ui/Thing.tsx', 'src/app.css', 'tools/verify-affected.mjs', '.github/ISSUE_TEMPLATE/bug_report.md']) {
    assert.equal(classifyChangedPaths([file]).dataRequired, false, file);
  }
});

test('unit and browser coverage both survive mixed test edits in either order', () => {
  const paths = ['tests/e2e/navigation-fidelity.spec.mjs', 'tests/graph/pulseRendering.test.ts'];
  for (const changes of [paths, [...paths].reverse()]) {
    const result = classifyChangedPaths(changes);
    assert.equal(result.unitRequired, true);
    assert.equal(result.browserRequired, true);
  }
});

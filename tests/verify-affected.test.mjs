import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyChangedPaths } from '../tools/classify-change-scope.mjs';
import { boundedLocalCommands } from '../tools/run-local-validation.mjs';
import { createVerificationPlan, mappedSubset } from '../tools/verify-affected.mjs';

test('a reviewed Resources tile selects the owning visual suite even when removed', () => {
  const spec = 'tests/e2e/visual-regression.spec.mjs';
  const tile = name => `${spec}-snapshots/resources-${name}-chromium-linux.png`;
  for (const paths of [[tile('desktop-01')], [tile('mobile')], [tile('desktop-105'), tile('desktop-04'), spec]]) {
    const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
    assert.equal(plan.blocked, false);
    assert.deepEqual(plan.paths, paths);
    assert.deepEqual(plan.steps.filter(step => step.command.includes(spec)).map(step => step.command),
      [['npm', 'run', 'test:visual', '--', spec]]);
  }
  const unknown = tile('unregistered');
  const paths = [tile('desktop-02'), unknown];
  assert.deepEqual(mappedSubset(createVerificationPlan(paths, classifyChangedPaths(paths))).unmapped, [unknown]);
});

test('reader components and shared styles select complete, deduplicated route checks on their own', () => {
  for (const [input, spec] of [
    ['src/ui/lib/searchDestinations.mjs', 'publication-trust'],
    ['src/ui/lib/publicationIdentity.ts', 'library-entrance'],
    ['src/ui/pages/ExplorePage.tsx', 'library-search-recovery'],
    ['src/ui/components/SearchOverlay.tsx', 'publication-trust'],
    ['src/ui/components/OrbitalContextBar.tsx', 'commons-filter-history'],
    ['src/ui/lib/canonicalBreadcrumb.ts', 'record-acceptance-actions'],
    ['src/ui/components/RecordDetailSupport.tsx', 'epic14-ws2-record-template'],
    ['src/ui/components/ResourcePurpose.tsx', 'contextual-commons-handoffs'],
    ['src/ui/components/ToolRegistryDetail.tsx', 'resource-discovery'],
    ['src/ui/components/atlas-territory/TerritoryMap.tsx', 'atlas-map-focused-control'],
    ['styles/atlas-territory.css', 'atlas-territory-polish'],
    ['styles/resources.css', 'commons-filter-history'],
    ['styles/record-detail.css', 'record-acceptance-actions'],
    ['styles/surfaces.css', 'layout-guardrails'],
    ['styles/publication-trust.css', 'sources-inspector-state'],
    ['src/ui/components/PublicationOverview.tsx', 'publication-identity'],
    ['styles/orbital.css', 'epic14-ws5-home-guides'],
    ['src/public/analytics-consent.css', 'analytics-consent-delivery'],
    ['styles/orbital.css', 'analytics-consent-delivery'],
    ['styles/compare.css', 'compare-results-layout'],
    ['src/ui/pages/ContentComparison.tsx', 'compare-results-layout'],
    ['src/ui/pages/TemplatesPage.tsx', 'template-factory'],
    ['scripts/generate-template-qa.mjs', 'template-factory'],
    ['src/app/template-engine.mjs', 'template-factory'],
    ['data/template-registry.json', 'template-factory'],
    ['src/ui/components/ResourceDetailHeader.tsx', 'commons-filter-history'],
    ['src/ui/lib/resourceSearch.mjs', 'resource-discovery'],
    ['src/ui/lib/commonsTypes.ts', 'commons-filter-history'],
    ['scripts/build-commons-index.mjs', 'commons-filter-history'],
    ['src/app/atlas-neighborhood.mjs', 'record-source-fidelity'],
    ['src/ui/components/RecordPublishedText.tsx', 'record-source-fidelity'],
    ['src/shared/published-reference-destinations.mjs', 'record-source-fidelity'],
  ]) {
    const file = 'tests/e2e/' + spec + '.spec.mjs';
    for (const paths of [[input], [input, file]]) {
      const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
      assert.equal(plan.blocked, false, input);
      const selected = plan.steps.filter(step => step.command.includes(file));
      assert.equal(selected.length, 1, input);
      assert.equal(selected[0].command[2], 'test:e2e:run');
      assert.ok(!selected[0].command.includes('--grep'));
    }
  }
  const cohort = ['src/app/atlas-neighborhood.mjs'];
  const record = createVerificationPlan(cohort, classifyChangedPaths(cohort));
  assert.ok(record.steps.some(step => step.command.includes('tests/record-delivery.test.mjs')));
  const producer = ['scripts/build-commons-index.mjs'];
  const checks = createVerificationPlan(producer, classifyChangedPaths(producer));
  assert.ok(checks.steps.some(step => step.id === 'full-site-build'));
  for (const name of ['commons-quality', 'resource-membership', 'resources-directory', 'resource-search']) {
    assert.ok(checks.steps.some(step => step.command.includes('tests/' + name + '.test.mjs')));
  }
  const unknown = ['src/ui/components/UnmappedReader.tsx'];
  assert.equal(createVerificationPlan(unknown, classifyChangedPaths(unknown)).blocked, true);
});

test('delivery and resource preview changes select their production and browser cases in isolation', () => {
  for (const [path, suite] of [
    ['src/shared/resource-membership.mjs', 'resource-membership'],
    ['src/ui/lib/contextualResourceRecommendations.mjs', 'contextual-resource-eligibility'],
    ['src/ui/lib/runtimeLoader.ts', 'record-delivery'],
    ['tools/build-static-site.mjs', 'record-delivery'],
  ]) {
    const plan = createVerificationPlan([path], classifyChangedPaths([path]));
    assert.deepEqual(mappedSubset(plan).unmapped, [], path);
    assert.ok(plan.steps.some(step => step.command.includes('tests/' + suite + '.test.mjs')), path);
    assert.ok(plan.steps.some(step => step.command.includes('tests/e2e/bootstrap-payload.spec.mjs')), path);
  }
});

test('mixed route changes keep other edited browser specs in their own configurations', () => {
  const named = 'tests/e2e/compare-pagination.spec.mjs';
  const additional = [
    'tests/e2e/compare-zero-trust.spec.mjs', 'tests/e2e/commons-filter-history.spec.mjs',
    'tests/e2e/comparison-handoffs.spec.ts',
  ];
  const accessibility = 'tests/e2e/accessibility.spec.mjs';
  const visual = 'tests/e2e/visual-regression.spec.mjs';
  const paths = [named, ...additional, accessibility, visual];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  const scripts = file => plan.steps.filter(step => step.command.includes(file)).map(step => step.command[2]);
  for (const file of [named, ...additional]) assert.deepEqual(scripts(file), ['test:e2e:run'], file);
  assert.ok(plan.steps.some(step => step.command.includes(named) && !step.command.includes('--grep')));
  assert.deepEqual(scripts(accessibility), ['test:a11y:run']);
  assert.deepEqual(scripts(visual), ['test:visual']);
  const helper = ['tests/e2e/support.mjs'];
  const harness = createVerificationPlan(helper, classifyChangedPaths(helper));
  const selected = harness.steps.find(step => step.command[2] === 'test:e2e:run');
  assert.ok(selected.command.includes('tests/e2e/navigation-fidelity.spec.mjs'));
  assert.ok(selected.expectedTests > 0);
  assert.ok(!harness.steps.some(step => step.command.includes(helper[0])));
});

test('edited specs run in full even when their title filter selects only one case', () => {
  const navigation = 'tests/e2e/navigation-fidelity.spec.mjs';
  const home = 'tests/e2e/home-atlas-pulse.spec.mjs';
  const paths = ['src/ui/lib/homeDisclosure.ts', navigation, home, 'tests/e2e/support.mjs'];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  for (const file of [navigation, home]) {
    const selected = plan.steps.filter(step => step.command.includes(file));
    assert.equal(selected.length, 1, file);
    assert.ok(!selected[0].command.includes('--grep'), file);
  }
  const filtered = plan.steps.find(step => step.id === 'native-navigation-browser');
  assert.ok(filtered.command.includes('tests/e2e/record-source-fidelity.spec.mjs'));
  assert.ok(filtered.command.includes('@cross-browser'));
  const all = [...paths, ...filtered.command.filter(arg => arg.endsWith('.spec.mjs'))];
  const complete = createVerificationPlan(all, classifyChangedPaths(all));
  assert.equal(complete.blocked, false);
  for (const step of complete.steps.filter(step => step.command[2] === 'test:e2e:run')) {
    assert.ok(step.command.some(arg => arg.endsWith('.spec.mjs')), 'no empty filter can launch the whole suite');
  }
});

test('source registry and coverage owners select the cheap actual identity completeness regression', () => {
  for (const path of ['data/source-registry.json', 'data/source-coverage-manifest.json', 'scripts/verify-manifests.mjs']) {
    const plan = createVerificationPlan([path], classifyChangedPaths([path]));
    assert.deepEqual(plan.steps.find((step) => step.id === 'source-coverage-completeness').command,
      ['node', '--test', 'tests/completeness-gate.test.mjs']);
  }
});

test('refresh safety maps affected contracts without a build and rejects unknown modules', () => {
  const paths = ['scripts/lib/source-baseline.mjs'];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.deepEqual(plan.steps.map((step) => step.id), ['refresh-safety-lint', 'refresh-safety-contracts']);
  assert.deepEqual(plan.steps[1].command, ['node', '--test', 'tests/source-baseline.test.mjs', 'tests/refresh-candidate-gate.test.mjs', 'tests/mitre-release-admission.test.mjs', 'tests/source-health-harness.test.mjs']);
  assert.equal(plan.steps[1].workers, 4);
  assert.ok(plan.totalBudgetSeconds <= 40);
  const unknown = [...paths, 'scripts/lib/new-unmapped-refresh.mjs'];
  assert.equal(createVerificationPlan(unknown, classifyChangedPaths(unknown)).blocked, true);
});

test('catalog bundle changes always run clean and populated runner reconciliation', () => {
  for (const paths of [['scripts/sync-catalog-source-bundles.mjs'],
    ['scripts/sync-catalog-source-bundles.mjs', 'tests/source-refresh-reconciliation.test.mjs', 'docs/OPERATIONS.md']]) {
    const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
    assert.equal(plan.blocked, false);
    const commands = plan.steps.flatMap((step) => step.command);
    assert.equal(commands.filter((arg) => arg === 'tests/source-refresh-reconciliation.test.mjs').length, 1);
  }
});

test('refresh probe and cache changes use offline fixtures and unknown inputs fail closed', () => {
  const paths = ['scripts/check-commons-health.mjs', 'tools/generated-data-cache-key.mjs'];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.deepEqual(plan.steps.map((step) => step.id), ['refresh-runtime-contracts']);
  assert.equal(plan.totalExpectedTests, 12);
  assert.equal(plan.steps[0].workers, 2);
  const unknown = [...paths, 'scripts/unknown-refresh-operation.mjs'];
  assert.equal(createVerificationPlan(unknown, classifyChangedPaths(unknown)).blocked, true);
});

test('automation-only changes stay on the automation contract path', () => {
  const paths = [
    '.gitignore',
    'config/experience-guardian/route-matrix.json',
    'package.json',
    'tools/wait-for-checks.mjs',
    'tests/wait-for-checks.test.mjs',
  ];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.deepEqual(plan.steps.map((step) => step.id), [
    'automation-lint',
    'automation-contracts',
  ]);
  assert.equal(plan.steps.some((step) => step.id === 'incremental-site-build'), false);
  assert.equal(plan.steps.some((step) => step.id === 'source-trust-browser'), false);
});

test('trust and workbench changes select bounded route families and the incremental build', () => {
  const paths = ['src/ui/pages/SourcesPage.tsx'];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.deepEqual(plan.steps.map((step) => step.id), [
    'typecheck',
    'incremental-site-build',
    'source-truth-contract',
    'source-trust-browser',
    'source-identity-compatibility-browser',
    // A public surface changed, so the rendered copy is checked too.
    'public-copy-browser',
  ]);
  assert.equal(plan.steps.find((step) => step.id === 'source-trust-browser').expectedTests, 21);
  assert.equal(plan.steps.find((step) => step.id === 'source-trust-browser').workers, 2);
  const sharedPaths = [
    'src/ui/lib/sourcePresentation.ts',
    'src/ui/pages/CatalogDetailPage.tsx',
    'src/ui/pages/ObjectDetailPage.tsx',
  ];
  const sharedPlan = createVerificationPlan(sharedPaths, classifyChangedPaths(sharedPaths));
  assert.equal(sharedPlan.blocked, false);
  assert.equal(sharedPlan.steps.some((step) => step.id === 'source-trust-browser'), true);
  assert.deepEqual(
    sharedPlan.steps.find((step) => step.id === 'source-trust-browser')?.command.slice(-3),
    [
      'tests/e2e/sources-inspector-state.spec.mjs',
      'tests/e2e/source-truth-presentation.spec.mjs',
      'tests/e2e/source-trust-surfaces.spec.mjs',
    ],
  );
  assert.deepEqual(
    sharedPlan.steps.find((step) => step.id === 'source-identity-compatibility-browser')?.command.slice(-4),
    [
      'tests/e2e/publication-identity.spec.mjs',
      'tests/e2e/epic14-ws2-record-template.spec.mjs',
      '--grep',
      'publication pages use|OSCAL-fed records|WS2 exposes governed',
    ],
  );

  const comparePaths = [
    'src/ui/pages/ComparePage.tsx',
    'src/ui/lib/comparePagination.ts',
    'tests/e2e/compare-pagination.spec.mjs',
  ];
  const comparePlan = createVerificationPlan(comparePaths, classifyChangedPaths(comparePaths));
  assert.equal(comparePlan.blocked, false);
  assert.deepEqual(comparePlan.steps.map((step) => step.id), [
    'typecheck',
    'incremental-site-build',
    'public-copy-browser',
    'compare-workbench-browser',
    'changed-browser-tests',
  ]);
  const workbench = comparePlan.steps.find(step => step.id === 'compare-workbench-browser');
  assert.equal(workbench.expectedTests, 4);
  assert.equal(workbench.workers, 2);
  assert.equal(workbench.budgetSeconds, 45);
  assert.deepEqual(comparePlan.steps.at(-1).command, ['npm', 'run', 'test:e2e:run', '--', 'tests/e2e/compare-pagination.spec.mjs']);

  const boundedPlan = createVerificationPlan([
    'src/ui/pages/AtlasTerritoryPage.tsx',
    'src/ui/pages/ExplorePage.tsx',
    'src/ui/pages/CommonsPage.tsx',
  ], classifyChangedPaths([
    'src/ui/pages/AtlasTerritoryPage.tsx',
    'src/ui/pages/ExplorePage.tsx',
    'src/ui/pages/CommonsPage.tsx',
  ]));
  assert.equal(boundedPlan.blocked, false);
  assert.equal(boundedPlan.steps.some((step) => step.id === 'bounded-workbench-browser'), true);
  assert.equal(boundedPlan.steps.find((step) => step.id === 'bounded-workbench-browser')?.expectedTests, 4);

  const phase4Paths = [
    'data/template-registry.json',
    'src/app/learn-content.mjs',
    'src/ui/pages/TemplatesPage.tsx',
    'tests/e2e/phase4-content-coherence.spec.mjs',
  ];
  const phase4Plan = createVerificationPlan(phase4Paths, classifyChangedPaths(phase4Paths));
  assert.equal(phase4Plan.blocked, false);
  const phase4Browser = phase4Plan.steps.find((step) => step.id === 'phase4-surface-browser');
  assert.ok(phase4Browser);
  assert.equal(phase4Browser.expectedTests, 7);
  assert.equal(phase4Browser.workers, 2);
  assert.equal(phase4Browser.budgetSeconds, 60);
});

test('dependency changes select bounded supply-chain and product proof', () => {
  const paths = ['package-lock.json', 'artifacts/sbom.cdx.json'];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.deepEqual(plan.steps.map((step) => step.id), [
    'lockfile-integrity',
    'dependency-audit',
    'dependency-licenses',
    'dependency-sbom',
    'typecheck',
    'full-site-build',
    'dependency-runtime-contracts',
    'dependency-office-contracts',
    'dependency-browser-smoke',
  ]);
  assert.equal(plan.steps.find((step) => step.id === 'dependency-runtime-contracts').expectedTests, 33);
  assert.equal(plan.steps.find((step) => step.id === 'dependency-office-contracts').expectedTests, 14);
  assert.equal(plan.steps.find((step) => step.id === 'dependency-browser-smoke').expectedTests, 2);
  assert.equal(plan.steps.every((step) => step.expectedTests <= 50), true);
  assert.equal(plan.steps.every((step) => step.budgetSeconds <= 120), true);
});

test('navigation and its Python contract select the hosted entrypoint suite once', () => {
  const contract = 'tests/test_sprint_entrypoints.py';
  const runner = 'tests/navigation-entrypoints.test.mjs';
  for (const paths of [[contract], ['src/ui/lib/routeOrientation.ts'], [runner, contract, 'src/ui/App.tsx']]) {
    const { local, unmapped } = mappedSubset(createVerificationPlan(paths, classifyChangedPaths(paths)));
    assert.deepEqual(unmapped, []);
    const selected = boundedLocalCommands(local, {}).commands.filter(step =>
      step.args.includes('--test') && step.args.includes(runner));
    assert.equal(selected.length, 1);
    assert.equal(selected[0].args.at(-1), runner);
  }
});

test('route and comparison edits select their own behavior checks in isolation and together', () => {
  const navigation = ['src/main.tsx', 'src/ui/App.tsx', 'src/ui/components/AppLink.tsx',
    'src/ui/components/LibraryEntrance.tsx', 'src/ui/pages/PulsePage.tsx', 'src/ui/pages/HomePage.tsx',
    'src/ui/components/TopNav.tsx', 'src/shared/navigation-events.ts',
    'src/ui/lib/homeDisclosure.ts', 'src/ui/lib/routeOrientation.ts', 'src/ui/lib/runtimeDelivery.ts'];
  const comparison = ['src/ui/lib/compareInventory.ts', 'src/ui/lib/compareExport.ts', 'src/shared/content-comparison.mjs'];
  for (const path of [...navigation, ...comparison]) {
    const plan = createVerificationPlan([path], classifyChangedPaths([path]));
    assert.equal(plan.blocked, false, path);
    const required = navigation.includes(path)
      ? ['tests/navigation-entrypoints.test.mjs', 'tests/graph/uiStateContracts.test.ts', 'tests/e2e/record-source-fidelity.spec.mjs',
        'tests/e2e/record-acceptance-actions.spec.mjs', 'tests/e2e/navigation-fidelity.spec.mjs',
        'tests/e2e/home-atlas-pulse.spec.mjs', 'tests/e2e/library-entrance.spec.mjs', '@cross-browser']
      : ['tests/graph/compareInventory.test.ts', 'tests/graph/compareExport.test.ts', 'tests/e2e/compare-pagination.spec.mjs'];
    const commands = plan.steps.flatMap(step => step.command);
    for (const file of required) assert.equal(commands.filter(name => name === file).length, 1, path + ' ' + file);
  }
  const paths = [...navigation, ...comparison, 'tests/graph/uiStateContracts.test.ts', 'data/unmapped-public-source.json'];
  const { local, unmapped } = mappedSubset(createVerificationPlan(paths, classifyChangedPaths(paths)));
  assert.deepEqual(unmapped, ['data/unmapped-public-source.json']);
  const commands = local.steps.flatMap(step => step.command);
  assert.equal(commands.filter(name => name === 'tests/graph/uiStateContracts.test.ts').length, 1);
  assert.ok(commands.includes('tests/graph/compareInventory.test.ts'));
  assert.ok(commands.includes('tests/compare-capability.test.mjs'));
  assert.ok(commands.includes('build:site'));
});

test('unmapped runtime and data changes fail before an expensive fallback', () => {
  for (const paths of [['src/ui/pages/UnknownPage.tsx'], ['data/unmapped-public-source.json']]) {
    const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
    assert.equal(plan.blocked, true, paths[0]);
    assert.ok(plan.reasons.length > 0, paths[0]);
  }
});

test('publisher meaning and registry changes select native semantics, transaction isolation and actual reader components', () => {
  const paths = ['data/source-registry.json', 'data/curated/nist-final-publications.json'];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  for (const id of ['publisher-semantic-contracts', 'source-admission-contracts', 'curated-source-contracts', 'native-source-readers', 'source-coverage-completeness']) {
    assert.ok(plan.steps.some((step) => step.id === id), id);
  }
  assert.ok(plan.steps.find((step) => step.id === 'native-source-readers').command.includes('tests/graph/destinationRendering.test.ts'));
});

test('public shell metadata and static assets use the focused browser contract', () => {
  const paths = ['src/index.html', 'src/public/robots.txt', 'src/public/og-image.png'];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.ok(plan.steps.some((step) => step.id === 'incremental-site-build'));
  const shell = plan.steps.find((step) => step.id === 'public-shell-contract');
  assert.ok(shell);
  assert.deepEqual(shell.command, ['node', '--test', 'tests/browser-contract.test.mjs']);
  assert.equal(shell.expectedTests, 28);
  assert.equal(shell.workers, 1);
});

test('known STIG observation changes use the source-specific refresh contract', () => {
  const paths = [
    'scripts/fetch-stig-source-observations.mjs',
    'tests/stig-source-observer.test.mjs',
  ];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.deepEqual(
    plan.steps.filter((step) => step.id.startsWith('stig-observer')).map((step) => step.id),
    ['stig-observer-lint', 'stig-observer-contracts'],
  );
  assert.equal(plan.reasons.includes('data changes require a source-specific refresh plan'), false);
});

test('incremental fetch and writer changes use their focused data contracts', () => {
  const paths = [
    'scripts/lib/strict-conditional-fetch.mjs',
    'scripts/lib/write-json-atomically.mjs',
    'tests/strict-conditional-fetch.test.mjs',
    'tests/write-json-atomically.test.mjs',
  ];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.deepEqual(
    plan.steps.filter((step) => step.id.startsWith('incremental-data')).map((step) => step.id),
    ['incremental-data-lint', 'incremental-data-contracts'],
  );

  const operatorPaths = [
    'scripts/apply-commons-operator-ecosystem.mjs',
    'scripts/lib/url-classification.mjs',
    'tests/commons-operator-ecosystem.test.mjs',
  ];
  const operatorPlan = createVerificationPlan(operatorPaths, classifyChangedPaths(operatorPaths));
  assert.equal(operatorPlan.blocked, false);
  assert.deepEqual(
    operatorPlan.steps.filter((step) => step.id.startsWith('operator-ecosystem')).map((step) => step.id),
    ['operator-ecosystem-lint', 'operator-ecosystem-contracts'],
  );
});

test('source refresh adapters and cadence metadata use one bounded contract path', () => {
  const paths = [
    'data/source-refresh-contract.json',
    'scripts/fetch-ccis.mjs',
    'scripts/lib/source-refresh-contract.mjs',
    'tests/source-refresh-contract.test.mjs',
    'tools/relationship-builders/olir-retrieval.mjs',
  ];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.deepEqual(
    plan.steps.filter((step) => step.id.startsWith('source-refresh')).map((step) => step.id),
    ['source-refresh-lint', 'source-refresh-contracts'],
  );
});

test('repository EOL policy uses automation and executable hygiene contracts', () => {
  const paths = ['.gitattributes', 'src/ui/components/ExpandableRelationshipGroup.tsx'];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.ok(plan.steps.some((step) => step.id === 'eol-contracts'));
});


test('canonical producer edits get the exact cheap repeat-stability check without a corpus command', () => {
  const paths = ['scripts/build-fedramp-2026-catalog.mjs', 'scripts/migrate-source-truth-profiles.mjs', 'data/fedramp-2026-catalog.json', 'data/commons-resource-dataset.json'];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  const unknown = [...paths, 'data/unmapped-publisher-input.json'];
  assert.equal(createVerificationPlan(unknown, classifyChangedPaths(unknown)).blocked, true);
  const check = plan.steps.find(step => step.id === 'canonical-normalizers');
  assert.ok(check);
  assert.deepEqual(check.command, ['node', 'tools/run-local-validation.mjs', '--canonical-normalizers']);
  assert.equal(check.workers, 1);
  assert.ok(check.budgetSeconds <= 60);
  assert.ok(!check.command.some(value => /build:data|generate:data/.test(value)));
  const review = ['data/source-review-manifest.json'];
  assert.ok(createVerificationPlan(review, classifyChangedPaths(review)).steps.some(step => step.id === 'canonical-normalizers'));
});


test('native record title changes use their existing model and record browser checks', () => {
  for (const paths of [
    ['src/ui/lib/recordTitle.ts'],
    ['src/ui/lib/recordTitle.ts', 'tests/graph/recordTitle.test.ts'],
  ]) {
    const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
    assert.equal(plan.blocked, false);
    const browser = plan.steps.find(step => step.id === 'record-page-browser');
    assert.deepEqual(browser.command, ['npm', 'run', 'test:e2e:run', '--', 'tests/e2e/record-acceptance-actions.spec.mjs']);
    if (paths.length > 1) {
      assert.deepEqual(plan.steps.find(step => step.id === 'changed-graph-tests').command,
        ['npm', 'run', 'test:affected:graph', '--', 'tests/graph/recordTitle.test.ts']);
    }
  }
  const unknown = ['src/ui/lib/UnmappedIdentity.ts'];
  assert.equal(createVerificationPlan(unknown, classifyChangedPaths(unknown)).blocked, true);
});


test('lifecycle changes reconcile generated comparisons once, including mixed plans', () => {
  const sources = ['scripts/build-framework-data.mjs', 'scripts/lib/compare-artifacts.mjs',
    'scripts/lib/disa-edition-history.mjs', 'scripts/lib/benchmark-editions.mjs',
    'src/shared/compare-capability.mjs', 'src/shared/content-comparison.mjs', 'src/shared/record-acceptance.mjs'];
  const file = 'tests/compare-artifacts.test.mjs';
  for (const paths of [...sources.map(path => [path]), sources, [...sources, file]]) {
    const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
    assert.equal(plan.blocked, false, paths.join(', '));
    assert.equal(plan.steps.flatMap(step => step.command).filter(arg => arg === file).length, 1, paths.join(', '));
  }
});

test('record search generation includes its structural copy contract in bounded local verification', () => {
  const paths=['scripts/build-framework-data.mjs'];
  const plan=createVerificationPlan(paths,classifyChangedPaths(paths));
  assert.equal(plan.blocked,false);
  assert.equal(plan.steps.find(step=>step.id==='search-document-contracts').command[2],'tests/copy-contract.test.mjs');
});


test('reviewed reference projections select their actual native and source regression clauses', () => {
  for (const path of ['data/curated/reference-catalogs/csf-transition.json', 'tools/relationship-builders/olir-native-context.mjs', 'data/curated/cisa-cpg-goals.json']) {
    const paths = [path];
    const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
    assert.equal(plan.blocked, false, path);
    const source = plan.steps.find(step => step.id === 'curated-source-contracts');
    assert.ok(source.command.includes('tests/csf-transition.test.mjs'));
    assert.ok(source.command.includes('tests/olir-discovery.test.mjs'));
    assert.ok(plan.steps.some(step => step.id === 'native-source-readers'));
  }
});


test('changed Node test groups preserve every selected file within the existing fifty-file bound', () => {
  const paths = Array.from({ length: 51 }, (_, index) => `tests/affected-fixture-${index}.test.mjs`);
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  const groups = plan.steps.filter(step => step.id.startsWith('changed-node-tests'));
  assert.deepEqual(groups.map(step => step.expectedTests), [50, 1]);
  assert.deepEqual(groups.flatMap(step => step.command.slice(2)).sort(), [...paths].sort());
  assert.equal(new Set(groups.flatMap(step => step.command.slice(2))).size, paths.length);
  assert.ok(groups.every(step => step.expectedTests <= 50 && step.workers === 1 && step.budgetSeconds === 10));
});


test('public projection owners select the cheap contracts missed by the first consolidated candidate', () => {
  for (const path of ['scripts/build-framework-data.mjs', 'src/app/runtime.mjs', 'data/curated/identity-registry.json', 'data/official-artifact-registry.json']) {
    const paths = [path];
    const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
    assert.equal(plan.blocked, false, path);
    const command = plan.steps.find(step => step.id === 'public-projection-contracts').command;
    for (const file of ['a11y-contract', 'display-names', 'explore-resource-search', 'taxonomy-coverage', 'csf-transition'])
      assert.ok(command.includes(`tests/${file}.test.mjs`), `${path}: ${file}`);
  }
});


test('existing journey, geography and record-loader owners select their direct graph regressions', () => {
  for (const [source, regression] of [
    ['data/commons-resource-dataset.json', 'tests/graph/atlasJourneys.test.ts'],
    ['data/curated/atlas-territory-geography.json', 'tests/graph/atlasTerritoryGeography.test.ts'],
    ['src/ui/lib/runtimeLoader.ts', 'tests/graph/runtimeLoader.test.ts'],
    ['src/ui/lib/runtimeDelivery.ts', 'tests/graph/runtimeLoader.test.ts'],
  ]) {
    const plan = createVerificationPlan([source], classifyChangedPaths([source]));
    assert.ok(plan.steps.some(step => step.id === 'changed-graph-tests' && step.command.includes(regression)), source);
  }
});

test('mapped work survives an unknown change without silently covering its input', () => {
  for (const paths of [['docs/PRD.md', 'src/ui/pages/UnknownPage.tsx'], ['package-lock.json', 'data/unmapped-public-source.json']]) {
    const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
    const { local, unmapped } = mappedSubset(plan);
    assert.deepEqual(unmapped, paths.slice(1));
    assert.deepEqual(local.paths, paths.slice(0, 1));
    assert.equal(local.blocked, false);
    assert.ok(local.steps.length > 0);
    assert.ok(!local.steps.some(step => step.command.includes(paths[1])));
  }
  const paths = ['src/ui/pages/UnknownPage.tsx'];
  const result = mappedSubset(createVerificationPlan(paths, classifyChangedPaths(paths)));
  assert.equal(result.local, null);
  assert.deepEqual(result.unmapped, paths);
});

test('mixed refresh and runtime inputs retain both offline suites without a build', () => {
  const paths = ['scripts/lib/source-baseline.mjs', 'tools/generated-data-cache-key.mjs'];
  const plan = createVerificationPlan(paths, classifyChangedPaths(paths));
  assert.equal(plan.blocked, false);
  assert.deepEqual(mappedSubset(plan).unmapped, []);
  const commands = plan.steps.flatMap(step => step.command);
  assert.ok(commands.includes('tests/source-baseline.test.mjs'));
  assert.ok(commands.includes('tests/generated-data-cache.test.mjs'));
  assert.ok(commands.includes('tests/resource-ecosystem-contract.test.mjs'));
  assert.ok(!commands.some(command => command.startsWith('build:')));
});

test('accepted-input reuse, acquisition and delivery select their own tests even in isolation', () => {
  for (const [path, suite] of [
    ['scripts/lib/accepted-inputs.mjs', 'tests/refresh-isolation.test.mjs'],
    ['data/artifact-hydration-manifest.json', 'tests/source-unit-selection.test.mjs'],
    ['data/source-review-manifest.json', 'tests/source-freshness-ownership.test.mjs'],
    ['data/schemas/source-review-manifest.schema.json', 'tests/source-freshness-ownership.test.mjs'],
    ['scripts/lib/csv-records.mjs', 'tests/source-unit-selection.test.mjs'],
    ['tools/importers/nist-structured-catalog-adapter.mjs', 'tests/nist-structured-catalog-adapter.test.mjs'],
    ['scripts/lib/nist-build-pages.mjs', 'tests/nist-zero-trust-adapter.test.mjs'],
    ['scripts/lib/disa-refresh.mjs', 'tests/disa-record-history.test.mjs'],
    ['scripts/lib/disa-source-acceptance.mjs', 'tests/disa-public-inventory-receipts.test.mjs'],
    ['scripts/build-pulse-artifact.mjs', 'tests/pulse.test.mjs'],
    ['data/curated/cui-revision-evidence.json', 'tests/source-change-evidence.test.mjs'],
    ['scripts/sync-catalog-inventory-contracts.mjs', 'tests/catalog-source-inventory.test.mjs'],
    ['scripts/reconcile-source-freshness.mjs', 'tests/source-refresh-reconciliation.test.mjs'],
    ['vite.config.ts', 'tests/record-delivery.test.mjs'],
    ['src/shared/runtime-cache-version.mjs', 'tests/graph/runtimeLoader.test.ts'],
  ]) {
    const plan = createVerificationPlan([path], classifyChangedPaths([path]));
    assert.deepEqual(mappedSubset(plan).unmapped, [], path);
    assert.ok(plan.steps.some(step => step.command.includes(suite)), path);
  }
});

test('an edition, reader or evidence helper change selects the consuming journey on its own', () => {
  for (const [path, suite] of [
    ['scripts/lib/benchmark-editions.mjs', 'tests/benchmark-editions.test.mjs'],
    ['scripts/lib/benchmark-editions.mjs', 'tests/e2e/publication-trust.spec.mjs'],
    ['src/ui/components/RecordPreview.tsx', 'tests/e2e/navigation-fidelity.spec.mjs'],
    ['src/ui/lib/officialText.ts', 'tests/graph/destinationRendering.test.ts'],
    ['src/ui/lib/catalogInventory.ts', 'tests/graph/catalogInventory.test.ts'],
    ['src/ui/lib/publicationAcceptance.ts', 'tests/graph/publicationAcceptance.test.ts'],
    ['tools/publication-acceptance-matrix.mjs', 'tests/graph/publicationAcceptance.test.ts'],
    ['tools/publication-acceptance-matrix.mjs', 'tests/e2e/publication-trust.spec.mjs'],
    ['src/ui/lib/publicationActions.ts', 'tests/e2e/publication-identity.spec.mjs'],
    ['tests/e2e/stig-evidence.mjs', 'tests/e2e/record-acceptance-actions.spec.mjs'],
    ['tests/e2e/fedramp-evidence.mjs', 'tests/e2e/compare-results-layout.spec.mjs'],
  ]) {
    const plan = createVerificationPlan([path], classifyChangedPaths([path]));
    assert.deepEqual(mappedSubset(plan).unmapped, [], path);
    assert.ok(plan.steps.some(step => step.command.includes(suite)), path);
  }
});

#!/usr/bin/env node

import { execFileSync, spawnSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

import { classifyChangedPaths, classifyNameStatus } from './classify-change-scope.mjs';
import { isHostedRunner, isHostedRunnerContainer, LOCAL_LIMITS, requireHostedLocation, verifyCheckoutContents } from './validation-location.mjs';
import { reviewSelection } from './ui-review-routes.mjs';

const AUTOMATION_TESTS = new Set([
  'tests/port-cleanup.test.mjs',
  'tests/recover-refresh-pr.test.mjs',
  'tests/build-layout-contract.test.mjs',
  'tests/change-scope.test.mjs',
  'tests/experience-guardian.test.mjs',
  'tests/package-scripts.test.mjs',
  'tests/process-runner.test.mjs',
  'tests/release-evidence.test.mjs',
  'tests/verification-topology.test.mjs',
  'tests/verify-affected.test.mjs',
  'tests/vale-extraction.test.mjs',
  'tests/wait-for-checks.test.mjs',
]);

// A shared component must select its owning browser checks even when a
// repair does not also touch the route or the corresponding test file.
const TEMPLATE_INPUTS = ['data/template-registry.json', 'scripts/generate-template-qa.mjs', 'src/app/template-engine.mjs', 'src/ui/pages/TemplatesPage.tsx'];
const RECORD_DELIVERY_INPUTS = [
  'src/shared/runtime-cache-version.mjs', 'src/ui/lib/runtimeLoader.ts',
  'tools/build-static-site.mjs', 'vite.config.ts',
];
const RESOURCE_PREVIEW_INPUTS = ['src/shared/resource-membership.mjs', 'src/ui/lib/contextualResourceRecommendations.mjs'];
const BENCHMARK_EDITIONS = 'scripts/lib/benchmark-editions.mjs';
const ATLAS_RESEARCH_INPUTS = ['src/ui/lib/atlasResearch.ts', 'src/ui/lib/atlasResearchIndex.ts',
  'src/ui/lib/atlasTerritoryIndex.ts', 'src/ui/pages/AtlasTerritoryPage.tsx'];
const READER_BROWSER_CHECKS = [
  { inputs: ['src/ui/components/ContextualTaxonomyLinks.tsx'], specs: ['taxonomy-discovery'] },
  { inputs: ATLAS_RESEARCH_INPUTS, specs: ['atlas-territory', 'atlas-territory-polish', 'library-search-recovery'] },
  { inputs: [BENCHMARK_EDITIONS, 'scripts/lib/disa-edition-history.mjs', 'tests/e2e/stig-evidence.mjs'],
    specs: ['publication-trust', 'record-acceptance-actions', 'record-source-fidelity', 'source-trust-surfaces', 'atlas-territory'] },
  { inputs: ['tests/e2e/fedramp-evidence.mjs'],
    specs: ['bootstrap-payload', 'record-source-fidelity', 'compare-results-layout'] },
  { inputs: ['src/ui/components/RecordPreview.tsx', 'src/ui/lib/officialText.ts'],
    specs: ['navigation-fidelity', 'epic12-phase2-search-answers'] },
  { inputs: ['src/ui/lib/catalogInventory.ts', 'src/ui/lib/publicationAcceptance.ts', 'src/ui/lib/publicationActions.ts', 'tools/publication-acceptance-matrix.mjs'],
    specs: ['publication-identity', 'publication-trust'] },
  { inputs: RECORD_DELIVERY_INPUTS, specs: ['bootstrap-payload', 'record-source-fidelity'] },
  { inputs: RESOURCE_PREVIEW_INPUTS, specs: ['bootstrap-payload', 'contextual-commons-handoffs'] },
  { inputs: TEMPLATE_INPUTS, specs: ['template-factory'] },
  {
    inputs: ['src/app/atlas-neighborhood.mjs', 'src/ui/components/RecordPublishedText.tsx', 'src/shared/published-reference-destinations.mjs'],
    specs: ['record-source-fidelity'],
  },
  {
    inputs: ['src/ui/lib/searchDestinations.mjs', 'src/ui/lib/publicationIdentity.ts',
      'src/ui/components/SearchOverlay.tsx', 'src/ui/pages/ExplorePage.tsx'],
    specs: ['publication-trust', 'library-search-recovery', 'library-entrance'],
  },
  {
    inputs: ['src/ui/components/RecordDetailSupport.tsx', 'src/ui/lib/canonicalBreadcrumb.ts',
      'src/ui/lib/recordPrimitives.tsx', 'styles/record-detail.css'],
    specs: ['record-acceptance-actions', 'epic14-ws2-record-template', 'contextual-commons-handoffs'],
  },
  {
    inputs: ['scripts/build-commons-index.mjs', 'src/ui/lib/commonsTypes.ts', 'src/ui/lib/resourceSearch.mjs', 'src/ui/components/ResourceDetailHeader.tsx',
      'src/ui/components/CommonsResourceCard.tsx', 'src/ui/components/ContextualCommonsModule.tsx',
      'src/ui/components/ResourcePurpose.tsx', 'src/ui/components/ToolRegistryDetail.tsx', 'src/ui/components/OrbitalContextBar.tsx',
      'src/ui/pages/CommonsDetailPage.tsx', 'styles/resources.css'],
    specs: ['contextual-commons-handoffs', 'commons-filter-history', 'resource-discovery'],
  },
  {
    inputs: ['src/ui/components/atlas-territory/Panels.tsx', 'src/ui/components/atlas-territory/RecordPanels.tsx',
      'src/ui/components/atlas-territory/TerritoryMap.tsx', 'styles/atlas-territory.css'],
    specs: ['atlas-map-focused-control', 'atlas-territory', 'atlas-territory-polish'],
  },
  { inputs: ['src/ui/pages/ContentComparison.tsx', 'styles/compare.css'], specs: ['compare-results-layout', 'compare-pagination'] },
  { inputs: ['styles/publication-trust.css', 'src/ui/components/PublicationOverview.tsx'], specs: ['publication-trust', 'publication-identity', 'sources-inspector-state'] },
  { inputs: ['styles/orbital.css'], specs: ['epic14-ws5-home-guides', 'navigation-fidelity'] },
  { inputs: ['src/public/analytics-consent.css', 'styles/orbital.css'], specs: ['analytics-consent-delivery'] },
  { inputs: ['styles/surfaces.css'], specs: ['layout-guardrails', 'contextual-commons-handoffs', 'epic14-ws5-home-guides'] },
];

const RECORD_ACCEPTANCE_PATHS = new Set([
  'src/shared/record-acceptance.mjs',
  'src/shared/record-control-context.mjs',
  'src/shared/record-fact-labels.mjs',
  'src/shared/published-reference-destinations.mjs',
  'src/shared/record-presentation.mjs',
  'src/shared/microsoft-zt-category-labels.mjs',
  'src/ui/lib/sourcePresentation.ts',
  'scripts/build-framework-data.mjs',
  'tests/graph/recordActionPolicy.test.ts',
  'tests/record-acceptance.test.mjs',
  'tests/record-control-context.test.mjs',
  'tests/microsoft-zt-category-labels.test.mjs',
  'tools/record-acceptance-matrix.mjs',
]);

// Files that change what a record page renders. Their behavior is proven in a
// browser, not only by contract tests.
const RECORD_PAGE_PATHS = new Set([
  'src/ui/pages/ObjectDetailPage.tsx',
  'src/ui/components/RecordPublishedText.tsx',
  'src/shared/published-reference-destinations.mjs',
  'src/ui/lib/recordTitle.ts',
  'src/ui/App.tsx',
  'src/shared/record-acceptance.mjs',
  'src/shared/record-control-context.mjs',
  'src/shared/microsoft-zt-category-labels.mjs',
  'src/ui/lib/sourcePresentation.ts',
  'tests/e2e/record-acceptance-actions.spec.mjs',
]);

const SOURCE_REFRESH_PATHS = new Set([
  'data/source-refresh-contract.json',
  'scripts/discover-nist-pages.mjs',
  'scripts/discover-nist-structured-assets.mjs',
  'scripts/enrich-commons-resources.mjs', 'scripts/lib/resource-profiles.mjs',
  'scripts/fetch-800-53-rev4-rev5-crosswalk.mjs',
  'scripts/fetch-ccis.mjs',
  'scripts/fetch-fedramp-2026-rules.mjs',
  'scripts/fetch-framework-catalogs.mjs',
  'scripts/fetch-mitre-data.mjs',
  'scripts/fetch-nara-cui-registry.mjs',
  'scripts/fetch-nist-structured-catalogs.mjs',
  'scripts/fetch-nist-zero-trust-pages.mjs',
  'scripts/fetch-olir-catalog.mjs',
  'scripts/fetch-zero-trust-workbooks.mjs',
  'scripts/hydrate-artifacts.mjs',
  'scripts/lib/ingestion-pipeline.mjs',
  'scripts/lib/source-refresh-contract.mjs',
  'scripts/refresh-data.mjs',
  'tests/olir-retrieval.test.mjs',
  'tests/source-refresh-contract.test.mjs',
  'tools/importers/catalog-adapters-ext.mjs',
  'tools/relationship-builders/800-171-mapping-adapter.mjs',
  'tools/relationship-builders/olir-adapter.mjs',
  'tools/relationship-builders/olir-retrieval.mjs',
  'tools/relationship-builders/olir-html.mjs',
]);

function addStep(steps, step) {
  if (!steps.some((candidate) => candidate.id === step.id)) steps.push(step);
}

const CANONICAL_PROJECTION_OWNERS = new Set([
  'scripts/lib/resource-profiles.mjs', 'data/commons-candidate-manifest.json',
  'scripts/build-fedramp-2026-catalog.mjs', 'scripts/migrate-source-truth-profiles.mjs',
  'scripts/lib/write-json-atomically.mjs', 'data/fedramp-2026-rules.json', 'data/fedramp-2026-catalog.json',
  'data/commons-resource-dataset.json', 'data/source-review-manifest.json', 'tests/canonical-normalizers.test.mjs',
]);
const COVERAGE_PROJECTION_OWNERS = new Set([
  'data/source-registry.json', 'data/source-coverage-manifest.json',
  'scripts/verify-manifests.mjs', 'scripts/reconcile-artifact-counts.mjs', 'tests/completeness-gate.test.mjs',
]);
const PUBLISHER_SEMANTIC_PATHS = new Set([
  "data/curated/rmf-tasks.json", "data/curated/cisa-cpg-goals.json", "data/curated/fips-199-impact.json",
  "data/curated/dod-rai-guidance.json", "data/curated/critical-software-clarifications.json",
  "data/curated/nist-structured-catalogs/mobile-bibliography.json", "data/curated/fedramp-legacy-tailoring.json",
  "data/curated/reference-catalogs/csf-transition.json", "tools/relationship-builders/csf-transition.mjs",
  "tools/relationship-builders/olir-native-context.mjs",
  'data/source-registry.json', 'data/source-coverage-manifest.json',
  'data/cmmc-practices.json', 'data/cui-policy.json', 'data/fips-200.json', 'data/nara-cui-registry-manifest.json',
  'data/requirements-800-171.json', 'data/requirements-800-172.json', 'data/csf-subcategories.json',
  'data/official-artifact-registry.json', 'data/compliance-workflows.json', 'data/curated/taxonomy-terms.json',
  'data/curated/cmmc-selected-requirements.json', 'data/curated/fips-200-requirements.json', 'data/curated/nist-final-publications.json',
  'tools/normalizers/oscal-normalize.mjs', 'tools/normalizers/nist-publication-reconciliation.mjs',
  'tools/importers/framework-adapters.mjs', 'tools/importers/cui-inventory.mjs',
  'scripts/fetch-nara-cui-registry.mjs', 'scripts/lib/publisher-inventory.mjs', 'scripts/lib/catalog-refresh-profiles.mjs',
]);

function baseVerificationPlan(paths, changeMap) {
  const steps = [];
  const pipelinePaths = new Set([
    'tools/collect-production-lighthouse.mjs', 'tools/lighthouse-metrics.mjs',
    'tools/summarize-lighthouse.mjs', 'tools/report-refresh-alerts.mjs',
    'tools/relationship-builders/olir-html.mjs', 'tools/relationship-builders/olir-retrieval.mjs',
    'scripts/fetch-olir-catalog.mjs', 'tests/pipeline-reliability.test.mjs',
    'tests/olir-retrieval.test.mjs', 'tests/refresh-alerts.test.mjs',
  ]);
  if (paths.length && paths.every((path) => pipelinePaths.has(path))) {
    return {
      blocked: false, reasons: [], paths, changeMap,
      steps: [
        { id: 'pipeline-lint', command: ['npm', 'run', 'lint:pipeline-reliability'], expectedTests: 0, workers: 1, budgetSeconds: 10 },
        { id: 'pipeline-source-lint', command: ['npm', 'run', 'lint:source-refresh'], expectedTests: 0, workers: 1, budgetSeconds: 10 },
        { id: 'pipeline-contracts', command: ['node', '--test', 'tests/pipeline-reliability.test.mjs', 'tests/olir-retrieval.test.mjs', 'tests/refresh-alerts.test.mjs'], expectedTests: 25, workers: 3, budgetSeconds: 40 },
      ], totalExpectedTests: 25, totalBudgetSeconds: 60,
    };
  }
  // Match exact owners. A similarly named new adapter must still declare its own coverage.
  const sourceSuites = new Map([
    ['data/source-review-manifest.json', ['source-freshness-ownership']],
    ['data/schemas/source-review-manifest.schema.json', ['source-freshness-ownership']],
    ['scripts/lib/artifact-workbooks.mjs', ['source-unit-selection', 'csf-transition']],
    ['scripts/lib/disa-record-history.mjs', ['disa-refresh', 'disa-record-history']],
    ['scripts/lib/csv-records.mjs', ['source-unit-selection', 'nist-structured-catalog-adapter', 'publisher-inventory']],
    ['tools/importers/nist-structured-catalog-adapter.mjs', ['nist-structured-catalog-adapter']],
    ['data/artifact-hydration-manifest.json', ['source-unit-selection', 'publisher-inventory-integration']],
    ['scripts/acquire-reference-inventory-evidence.mjs', ['nist-baseline-evidence', 'publisher-native-inventories']],
    ['scripts/build-catalog-source-inventory.mjs', ['catalog-source-inventory', 'publisher-inventory-integration']],
    ['scripts/export-reference-compact.mjs', ['reference-compact']],
    ['scripts/export-reference.mjs', ['reference-export']],
    ['scripts/lib/disa-publication-reconciliation.mjs', ['disa-publication-reconciliation', 'disa-public-inventory', 'disa-refresh']],
    ['scripts/lib/disa-edition-history.mjs', ['benchmark-editions', 'disa-public-inventory', 'library-search-index']],
    ['scripts/lib/disa-public-inventory.mjs', ['disa-public-inventory', 'disa-public-inventory-receipts', 'publisher-inventory-integration']],
    ['scripts/lib/disa-source-acceptance.mjs', ['disa-public-inventory-receipts', 'refresh-candidate-gate']],
    ['scripts/build-pulse-artifact.mjs', ['pulse', 'source-health-harness']],
    ['data/curated/cui-revision-evidence.json', ['pulse', 'source-change-evidence']],
    ['scripts/fetch-disa-stigs.mjs', ['disa-refresh', 'disa-public-inventory-receipts']],
    ['scripts/fetch-olir-mappings.mjs', ['olir-discovery', 'olir-retrieval']],
    ['scripts/lib/accepted-inputs.mjs', ['refresh-isolation', 'refresh-candidate-gate']],
    ['scripts/lib/compact-reference.mjs', ['reference-compact']],
    ['scripts/lib/disa-refresh.mjs', ['disa-refresh', 'disa-record-history']],
    ['scripts/lib/nist-baseline-profiles.mjs', ['nist-baseline-evidence', 'catalog-baseline-fetch']],
    ['scripts/lib/nist-build-pages.mjs', ['nist-zero-trust-adapter', 'refresh-candidate-gate']],
    ['scripts/lib/normalized-artifact-evidence.mjs', ['publisher-inventory-integration', 'source-unit-selection']],
    ['scripts/lib/publisher-native-proof.mjs', ['publisher-native-inventories', 'publisher-inventory-integration']],
    ['scripts/lib/source-check-receipts.mjs', ['source-refresh-reconciliation', 'source-freshness-ownership']],
    ['scripts/lib/source-recovery.mjs', ['source-recovery']],
    ['scripts/lib/source-editorial.mjs', ['source-recovery']],
    ['scripts/lib/editorial-providers.mjs', ['source-recovery']],
    ['scripts/reconcile-cui-publisher-inventory.mjs', ['reference-compact', 'reference-dispositions']],
    ['scripts/reconcile-source-freshness.mjs', ['source-refresh-reconciliation', 'source-freshness-ownership']],
    ['scripts/sync-catalog-inventory-contracts.mjs', ['catalog-source-inventory', 'publisher-native-inventories']],
    ['scripts/sync-reference-contracts.mjs', ['reference-catalogs', 'source-refresh-contract']],
    ['scripts/sync-reference-source-recovery.mjs', ['source-recovery', 'reference-compact']],
    ['scripts/sync-zero-trust-source-registry.mjs', ['nist-zero-trust-adapter', 'source-refresh-reconciliation']],
    ['tools/importers/csf-reference-tool-adapter.mjs', ['catalog-baseline-fetch', 'publisher-inventory-integration']],
    ['tools/importers/dod-zt-extract.mjs', ['dod-zt-extract']],
    ['tools/importers/native-unit-inventories.mjs', ['publisher-native-inventories']],
    ['tools/importers/nist-zero-trust-adapter.mjs', ['nist-zero-trust-adapter']],
  ]);
  const refreshSafetyPaths = new Set([
    ...sourceSuites.keys(),
    'scripts/sync-catalog-source-bundles.mjs', 'tests/source-refresh-reconciliation.test.mjs',
    'scripts/lib/catalog-refresh-profiles.mjs', 'scripts/lib/publisher-inventory.mjs', 'scripts/lib/cci-inventory.mjs',
    'scripts/lib/refresh-candidate-gate.mjs', 'scripts/lib/refresh-source-outputs.mjs',
    'scripts/lib/source-baseline.mjs', 'scripts/lib/source-transaction.mjs', 'scripts/lib/source-url-policy.mjs',
    'data/source-baselines.json', 'data/source-refresh-policy.json',
    'data/schemas/source-baselines.schema.json', 'data/schemas/source-refresh-policy.schema.json',
    'tools/automerge-source-refresh.mjs', 'tools/report-refresh-alerts.mjs', 'tools/verify-refresh-admission.mjs',
    'scripts/lib/retry-policy.mjs', 'scripts/lib/source-change-evidence.mjs', 'scripts/lib/pulse.mjs', 'scripts/lib/product-history.mjs',
    'tools/classify-refresh-outcome.mjs', 'tools/report-sweep-alert.mjs', 'tools/sweep-due.mjs',
    'tests/helpers/publisher-volume.mjs',
    ...['automerge-source-refresh', 'catalog-source-inventory', 'catalog-baseline-fetch', 'cci-inventory',
      'publisher-inventory', 'publisher-inventory-integration', 'publisher-volume', 'refresh-alerts',
      'refresh-candidate-gate', 'refresh-isolation', 'source-baseline', 'source-freshness-ownership',
      'source-partial-failure', 'source-transaction', 'source-unit-selection', 'source-url-policy',
      'mitre-release-admission', 'source-health-harness', 'retry-policy', 'sweep-alert', 'refresh-outcome',
      'source-change-evidence', 'pulse', 'sweep-due'].map((name) => `tests/${name}.test.mjs`),
  ]);
  if (paths.length && paths.every((path) => refreshSafetyPaths.has(path))) {
    const suites = new Set();
    const byModule = {
      'publisher-inventory': ['publisher-inventory', 'publisher-inventory-integration'],
      'cci-inventory': ['cci-inventory', 'publisher-inventory-integration'],
      'catalog-refresh-profiles': ['refresh-candidate-gate', 'catalog-source-inventory', 'pulse'],
      'refresh-candidate-gate': ['refresh-candidate-gate', 'source-health-harness'],
      'retry-policy': ['retry-policy', 'source-transaction', 'source-health-harness'],
      'source-change-evidence': ['source-change-evidence', 'refresh-candidate-gate', 'source-health-harness', 'pulse'],
      pulse: ['pulse', 'source-health-harness'],
      'product-history': ['pulse'],
      'classify-refresh-outcome': ['refresh-outcome'],
      'sync-catalog-source-bundles': ['source-refresh-reconciliation'],
      'report-sweep-alert': ['sweep-alert'],
      'sweep-due': ['sweep-due'],
      'refresh-source-outputs': ['refresh-isolation', 'source-unit-selection'],
      'source-baseline': ['source-baseline', 'refresh-candidate-gate', 'mitre-release-admission', 'source-health-harness'],
      'source-transaction': ['source-transaction'],
      'source-url-policy': ['source-url-policy', 'strict-conditional-fetch'],
      'automerge-source-refresh': ['automerge-source-refresh'],
      'report-refresh-alerts': ['refresh-alerts'],
      'verify-refresh-admission': ['refresh-candidate-gate', 'automerge-source-refresh'],
      'publisher-volume': ['publisher-volume'],
    };
    for (const path of paths) {
      if (sourceSuites.has(path)) {
        for (const suite of sourceSuites.get(path)) suites.add(`tests/${suite}.test.mjs`);
      } else if (path.endsWith('.test.mjs')) suites.add(path);
      else if (path.startsWith('data/')) {
        for (const name of ['source-baseline', 'refresh-candidate-gate', 'catalog-source-inventory']) suites.add(`tests/${name}.test.mjs`);
      } else {
        const name = path.split('/').at(-1).replace('.mjs', '');
        for (const suite of byModule[name] || []) suites.add(`tests/${suite}.test.mjs`);
      }
    }
    if (!suites.size) return { blocked: true, reasons: ['Missing refresh safety test mapping'], paths, changeMap, steps: [], totalExpectedTests: 0, totalBudgetSeconds: 0 };
    const expectedTests = suites.size * 7;
    return {
      blocked: false, reasons: [], paths, changeMap,
      steps: [
        { id: 'refresh-safety-lint', command: ['npm', 'run', 'lint:refresh-safety'], expectedTests: 0, workers: 1, budgetSeconds: 10 },
        { id: 'refresh-safety-contracts', command: ['node', '--test', ...suites], expectedTests, workers: suites.size, budgetSeconds: 30 },
      ],
      totalExpectedTests: expectedTests, totalBudgetSeconds: 40,
    };
  }
  const refreshRuntimePaths = new Set([
    'scripts/check-commons-health.mjs',
    'tools/generated-data-cache-key.mjs',
    'tests/generated-data-cache.test.mjs',
    'tests/resource-ecosystem-contract.test.mjs',
  ]);
  // These input/probe contracts have deterministic fixtures and need neither
  // publisher requests nor a regenerated site to exercise their behavior.
  if (paths.length > 0 && paths.every((path) => refreshRuntimePaths.has(path))) {
    return {
      blocked: false, reasons: [], paths, changeMap,
      steps: [{
        id: 'refresh-runtime-contracts',
        command: ['node', '--test', 'tests/generated-data-cache.test.mjs', 'tests/resource-ecosystem-contract.test.mjs'],
        expectedTests: 12, workers: 2, budgetSeconds: 10,
      }],
      totalExpectedTests: 12, totalBudgetSeconds: 10,
    };
  }
  // A mixed change keeps each mapped family, including the fast offline
  // cases above. Plan only the remainder with the general runtime rules.
  const families = [pipelinePaths, refreshSafetyPaths, refreshRuntimePaths];
  if (paths.some(path => families.some(group => group.has(path)))) {
    let remaining = [...paths];
    const parts = [];
    for (const group of families) {
      const selected = remaining.filter(path => group.has(path));
      if (selected.length) parts.push(baseVerificationPlan(selected, classifyChangedPaths(selected)));
      remaining = remaining.filter(path => !group.has(path));
    }
    if (remaining.length) parts.push(baseVerificationPlan(remaining, classifyChangedPaths(remaining)));
    const reasons = parts.flatMap(part => part.reasons);
    for (const part of parts) for (const step of part.steps) addStep(steps, step);
    return {
      paths, changeMap, steps, reasons, blocked: parts.some(part => part.blocked),
      totalExpectedTests: steps.reduce((sum, step) => sum + step.expectedTests, 0),
      totalBudgetSeconds: steps.reduce((sum, step) => sum + step.budgetSeconds, 0),
    };
  }
  const e2ePaths = paths.filter(path => path.startsWith('tests/e2e/') && /\.(?:mjs|ts)$/.test(path));
  // A reviewed tile can be replaced or removed without changing the spec.
  // Keep the actual file in the receipt and select the suite that reads it.
  const baseline = /^tests\/e2e\/visual-regression\.spec\.mjs-snapshots\/resources-(?:desktop-\d{2,}|mobile)-chromium-linux\.png$/;
  if (paths.some(path => baseline.test(path))) e2ePaths.push('tests/e2e/visual-regression.spec.mjs');
  for (const { inputs, specs } of READER_BROWSER_CHECKS) {
    if (inputs.some(input => paths.includes(input))) {
      for (const spec of specs) e2ePaths.push('tests/e2e/' + spec + '.spec.mjs');
    }
  }
  const nodeTests = paths.filter((path) =>
    path.startsWith('tests/') && path.endsWith('.test.mjs') &&
    !AUTOMATION_TESTS.has(path) &&
    !path.startsWith('tests/e2e/') &&
    path !== 'tests/federal-graph-contract.test.mjs' &&
    path !== 'tests/stig-source-observer.test.mjs' &&
    path !== 'tests/strict-conditional-fetch.test.mjs' &&
    path !== 'tests/write-json-atomically.test.mjs');
  const graphTests = paths.filter((path) => path.startsWith('tests/graph/') && path.endsWith('.test.ts'));
  if (paths.some(path => TEMPLATE_INPUTS.includes(path))) {
    for (const file of ['tests/template-professionalism.test.mjs', 'tests/template-registry.test.mjs', 'tests/artifact-nexus-registry.test.mjs']) {
      if (!nodeTests.includes(file)) nodeTests.push(file);
    }
  }
  if (paths.includes('src/shared/published-reference-destinations.mjs')) {
    for (const test of ['tests/source-text-presentation.test.mjs', 'tests/olir-retrieval.test.mjs']) {
      if (!nodeTests.includes(test)) nodeTests.push(test);
    }
  }
  const recordCohortChanged = paths.some(path => path === 'src/app/atlas-neighborhood.mjs' || RECORD_DELIVERY_INPUTS.includes(path));
  if (recordCohortChanged && !nodeTests.includes('tests/record-delivery.test.mjs')) {
    nodeTests.push('tests/record-delivery.test.mjs');
  }
  const previewChanged = paths.some(path => RESOURCE_PREVIEW_INPUTS.includes(path));
  const resourceProjectionChanged = paths.includes('scripts/build-commons-index.mjs') || previewChanged;
  if (previewChanged && !nodeTests.includes('tests/contextual-resource-eligibility.test.mjs')) {
    nodeTests.push('tests/contextual-resource-eligibility.test.mjs');
  }
  const resourceChecks = resourceProjectionChanged
    ? ['commons-quality', 'resource-membership', 'resources-directory', 'resource-search']
    : paths.includes('src/ui/lib/resourceSearch.mjs') ? ['resource-search', 'resources-directory'] : [];
  for (const name of resourceChecks) {
    const file = 'tests/' + name + '.test.mjs';
    if (!nodeTests.includes(file)) nodeTests.push(file);
  }
  const navigationSources = ['src/main.tsx', 'src/ui/App.tsx', 'src/ui/components/AppLink.tsx',
    'src/ui/components/LibraryEntrance.tsx', 'src/ui/pages/PulsePage.tsx', 'src/ui/pages/HomePage.tsx',
    'src/ui/components/TopNav.tsx', 'src/shared/navigation-events.ts',
    'src/ui/lib/homeDisclosure.ts', 'src/ui/lib/routeOrientation.ts', 'src/ui/lib/runtimeDelivery.ts', 'src/ui/lib/routeIdentity.ts', 'src/ui/lib/viewState.ts'];
  const navigationChanged = paths.some(path => navigationSources.includes(path));
  // Local verification accepts bounded Node tests. The hosted data job runs
  // these Python contracts directly and can fail before the browser jobs.
  const entrypoints = 'tests/navigation-entrypoints.test.mjs';
  if ((navigationChanged || paths.includes('tests/test_sprint_entrypoints.py')) && !nodeTests.includes(entrypoints)) {
    nodeTests.push(entrypoints);
  }
  const comparisonSources = ['src/shared/content-comparison.mjs', 'src/ui/lib/compareInventory.ts',
    'src/ui/lib/compareExport.ts'];
  const comparisonProjectionChanged = paths.some(path => [
    'src/shared/content-comparison.mjs', 'src/shared/compare-capability.mjs', 'scripts/lib/compare-artifacts.mjs',
  ].includes(path));
  if (comparisonProjectionChanged && !nodeTests.includes('tests/compare-capability.test.mjs')) {
    nodeTests.push('tests/compare-capability.test.mjs');
  }
  if (paths.includes(BENCHMARK_EDITIONS) && !nodeTests.includes('tests/benchmark-editions.test.mjs')) {
    nodeTests.push('tests/benchmark-editions.test.mjs');
  }
  const graphDependencies = [
    ...['atlasResearch', 'atlasResearchIndex', 'atlasTerritoryContext', 'atlasTerritoryIndex', 'atlasTerritoryResearch']
      .map(name => ({ sources: ATLAS_RESEARCH_INPUTS, test: `tests/graph/${name}.test.ts` })),
    { sources: ['src/ui/lib/officialText.ts', 'src/shared/published-reference-destinations.mjs'], test: 'tests/graph/destinationRendering.test.ts' },
    { sources: ['src/ui/lib/catalogInventory.ts'], test: 'tests/graph/catalogInventory.test.ts' },
    { sources: ['src/ui/lib/publicationAcceptance.ts', 'src/ui/lib/publicationActions.ts', 'tools/publication-acceptance-matrix.mjs'], test: 'tests/graph/publicationAcceptance.test.ts' },
    { sources: navigationSources, test: 'tests/graph/uiStateContracts.test.ts' },
    { sources: comparisonSources, test: 'tests/graph/compareInventory.test.ts' },
    { sources: comparisonSources, test: 'tests/graph/compareExport.test.ts' },
    { sources: ['src/ui/lib/atlasJourneys.ts', 'data/commons-resource-dataset.json', 'data/compliance-workflows.json', 'data/template-registry.json'], test: 'tests/graph/atlasJourneys.test.ts' },
    { sources: ['src/ui/lib/atlasTerritoryGeography.ts', 'data/curated/atlas-territory-geography.json', 'data/curated/tree-spine.json'], test: 'tests/graph/atlasTerritoryGeography.test.ts' },
    { sources: ['src/shared/runtime-cache-version.mjs', 'src/ui/lib/runtimeLoader.ts', 'src/ui/lib/recordRouteModule.ts', 'src/ui/lib/runtimeDelivery.ts'], test: 'tests/graph/runtimeLoader.test.ts' },
  ];
  for (const entry of graphDependencies) {
    if (entry.sources.some(source => paths.includes(source)) && !graphTests.includes(entry.test)) graphTests.push(entry.test);
  }
  const sourceTrustChanged = paths.some((path) =>
    path === 'src/ui/pages/SourcesPage.tsx' ||
    path === 'src/ui/pages/CatalogDetailPage.tsx' ||
    path === 'src/ui/pages/ObjectDetailPage.tsx' ||
    path === 'src/ui/lib/sourceRegister.ts' ||
    path === 'src/ui/lib/sourcePresentation.ts' ||
    path === 'src/shared/source-text-presentation.mjs' ||
    path.includes('source-truth') ||
    path === 'tests/e2e/source-trust-surfaces.spec.mjs');
  // Any change that can move a public layout or rewrite a visible string
  // re-runs the product-level guardrails. This is the same question the CI
  // ui-review gate asks, answered by the same module so the two cannot drift.
  const publicUiChanged = reviewSelection(paths).material;
  const compareWorkbenchChanged = paths.some((path) =>
    comparisonSources.includes(path) ||
    path === 'src/ui/pages/ComparePage.tsx' ||
    path === 'src/ui/lib/comparePagination.ts' ||
    path === 'tests/graph/comparePagination.test.ts' ||
    path === 'tests/e2e/compare-map.spec.mjs' ||
    path === 'tests/e2e/compare-pagination.spec.mjs' ||
    path === 'tests/e2e/compare-cross-route-corruption.spec.mjs');
  const boundedWorkbenchesChanged = paths.some((path) =>
    path === 'src/ui/pages/AtlasTerritoryPage.tsx' ||
    path === 'src/ui/pages/ExplorePage.tsx' ||
    path === 'src/ui/pages/CommonsPage.tsx' ||
    path === 'src/ui/components/LibraryAtlasMap.tsx' ||
    path === 'tests/e2e/atlas-map-focused-control.spec.mjs' ||
    path === 'tests/e2e/load-resilience.spec.mjs' ||
    path === 'tests/e2e/epic14-ws3-workspace-template.spec.mjs');
  const phase4SurfacesChanged = paths.some((path) =>
    path === 'data/template-registry.json' ||
    path === 'src/app/learn-content.mjs' ||
    path === 'src/app/template-engine.mjs' ||
    path === 'src/ui/components/LoadStatusPanel.tsx' ||
    path === 'src/ui/components/QuickIntentCard.tsx' ||
    path === 'src/ui/components/SearchOverlay.tsx' ||
    path === 'src/ui/pages/PlaybooksPage.tsx' ||
    path === 'src/ui/pages/TemplatesPage.tsx' ||
    path === 'tests/e2e/phase4-content-coherence.spec.mjs');
  const publicShellChanged = paths.some((path) =>
    path === 'src/index.html' ||
    path === 'src/public/404.html' ||
    path === 'src/public/apple-touch-icon.png' ||
    path === 'src/public/og-image.png' ||
    path === 'src/public/robots.txt' ||
    path === 'src/public/sitemap.xml');
  const stigObservationChanged = paths.some((path) =>
    path === 'scripts/fetch-stig-source-observations.mjs' ||
    path === 'tests/stig-source-observer.test.mjs');
  const incrementalDataChanged = paths.some((path) =>
    path === 'scripts/lib/strict-conditional-fetch.mjs' ||
    path === 'scripts/lib/write-json-atomically.mjs' ||
    path === 'tests/strict-conditional-fetch.test.mjs' ||
    path === 'tests/write-json-atomically.test.mjs');
  const sourceRefreshChanged = paths.some((path) => SOURCE_REFRESH_PATHS.has(path));
  const eolPolicyChanged = paths.includes('.gitattributes');
  const operatorEcosystemChanged = paths.some((path) =>
    path === 'scripts/apply-commons-operator-ecosystem.mjs' ||
    path === 'scripts/verify-resource-ingestion.mjs' ||
    path === 'scripts/lib/url-classification.mjs' ||
    path === 'tests/commons-operator-ecosystem.test.mjs');
  const phase4DataChanged = paths.some((path) => path === 'data/template-registry.json' || path === 'scripts/generate-template-qa.mjs');
  // The record acceptance gate (issue #279): registry, labels, dispositions and
  // the generator. Deterministic contract tests need no publisher requests.
  const recordAcceptanceChanged = paths.some((path) => RECORD_ACCEPTANCE_PATHS.has(path));
  const sourceSemanticChanged = paths.some((path) => PUBLISHER_SEMANTIC_PATHS.has(path));
  const recordPageChanged = paths.some((path) => RECORD_PAGE_PATHS.has(path));
  const canonicalProjectionMapped = paths.some(path => CANONICAL_PROJECTION_OWNERS.has(path))
    && paths.filter(path => /^(?:data|maps)\//.test(path)).every(path => ['data/fedramp-2026-catalog.json', 'data/commons-resource-dataset.json', 'data/commons-candidate-manifest.json'].includes(path));
  const publicProjectionChanged = paths.some(path => [BENCHMARK_EDITIONS, 'scripts/build-framework-data.mjs', 'src/app/runtime.mjs',
    'src/shared/record-presentation.mjs', 'src/ui/lib/searchPresentation.tsx',
    'data/curated/identity-registry.json', 'data/curated/taxonomy-terms.json',
    'data/official-artifact-registry.json'].includes(path));
  // The build classifies all of src/shared as data. The navigation event
  // module is exercised by the shell and history tests and has no publisher.
  const mappedData = recordCohortChanged || resourceProjectionChanged || paths.includes('src/shared/navigation-events.ts') || comparisonProjectionChanged || publicProjectionChanged || sourceSemanticChanged || canonicalProjectionMapped || stigObservationChanged || incrementalDataChanged || sourceRefreshChanged || operatorEcosystemChanged || phase4DataChanged || recordAcceptanceChanged;
  const staticServer = paths.includes('tools/serve-static-site.mjs') || paths.includes('tests/route-style-build.test.mjs');
  if (staticServer) addStep(steps, {
    id: 'static-server-contracts', command: ['node', '--test', 'tests/build-layout-contract.test.mjs', 'tests/port-cleanup.test.mjs', 'tests/route-style-scope.test.mjs'],
    expectedTests: 30, workers: 1, budgetSeconds: 20,
  });
  const mappedRuntime = navigationChanged || staticServer || changeMap.dependenciesChanged || sourceTrustChanged || compareWorkbenchChanged || boundedWorkbenchesChanged || phase4SurfacesChanged || publicShellChanged || mappedData || recordPageChanged || eolPolicyChanged || e2ePaths.length > 0;

  if (changeMap.evidenceOnly) {
    addStep(steps, {
      id: 'evidence-contracts',
      command: ['node', '--test', 'tests/change-scope.test.mjs', 'tests/release-evidence.test.mjs'],
      expectedTests: 10,
      workers: 1,
      budgetSeconds: 3,
    });
  }

  if (changeMap.automationChanged) {
    if (paths.includes('tools/recover-refresh-pr.mjs') || paths.includes('tests/recover-refresh-pr.test.mjs')) {
      addStep(steps, { id: 'refresh-recovery-contracts', command: ['node', '--test', 'tests/recover-refresh-pr.test.mjs'], expectedTests: 2, workers: 1, budgetSeconds: 5 });
    }
    addStep(steps, {
      id: 'automation-lint', command: ['npm', 'run', 'lint:automation'],
      expectedTests: 0, workers: 1, budgetSeconds: 5,
    });
    addStep(steps, {
      id: 'automation-contracts', command: ['npm', 'run', 'test:ci-contracts'],
      expectedTests: 50, workers: 1, budgetSeconds: 5,
    });
  }
  if (changeMap.dependenciesChanged) {
    addStep(steps, {
      id: 'lockfile-integrity', command: ['npm', 'run', 'verify:lockfile'],
      expectedTests: 0, workers: 1, budgetSeconds: 10,
    });
    addStep(steps, {
      id: 'dependency-audit', command: ['npm', 'run', 'audit:deps'],
      expectedTests: 0, workers: 1, budgetSeconds: 20,
    });
    addStep(steps, {
      id: 'dependency-licenses', command: ['npm', 'run', 'license:check'],
      expectedTests: 0, workers: 1, budgetSeconds: 10,
    });
    addStep(steps, {
      id: 'dependency-sbom', command: ['npm', 'run', 'sbom:generate'],
      expectedTests: 0, workers: 1, budgetSeconds: 30,
    });
  }

  if (operatorEcosystemChanged) {
    addStep(steps, {
      id: 'operator-ecosystem-lint', command: ['npm', 'run', 'lint:operator-ecosystem'],
      expectedTests: 0, workers: 1, budgetSeconds: 5,
    });
    addStep(steps, {
      id: 'operator-ecosystem-contracts', command: ['npm', 'run', 'test:operator-ecosystem'],
      expectedTests: 11, workers: 1, budgetSeconds: 5,
    });
  }

  if (changeMap.contentChanged) {
    addStep(steps, {
      id: 'documentation-contracts', command: ['npm', 'run', 'test:documentation-contracts'],
      expectedTests: 3, workers: 1, budgetSeconds: 5,
    });
  }

  if (changeMap.buildRequired) {
    addStep(steps, {
      id: 'typecheck', command: ['npm', 'run', 'typecheck'],
      expectedTests: 0, workers: 1, budgetSeconds: 20,
    });
    const fullBuild = changeMap.buildMode === 'full';
    addStep(steps, {
      id: fullBuild ? 'full-site-build' : 'incremental-site-build',
      command: ['npm', 'run', fullBuild ? 'build:site' : 'build:site:incremental'],
      expectedTests: 0, workers: 1, budgetSeconds: fullBuild ? 120 : 10,
    });
  }

  if (changeMap.dependenciesChanged) {
    addStep(steps, {
      id: 'dependency-runtime-contracts',
      command: ['node', '--test', 'tests/graph-layout.test.mjs', 'tests/browser-contract.test.mjs'],
      expectedTests: 33,
      workers: 1,
      budgetSeconds: 15,
    });
    addStep(steps, {
      id: 'dependency-office-contracts',
      command: ['npm', 'run', 'test:affected:graph', '--',
        'tests/template-office-export.test.mjs',
        'tests/graph/compareExport.test.ts'],
      expectedTests: 14,
      workers: 1,
      budgetSeconds: 30,
    });
    addStep(steps, {
      id: 'dependency-browser-smoke',
      command: ['npm', 'run', 'test:e2e:run', '--',
        'tests/e2e/v1-practitioner-workflows.spec.mjs',
        'tests/e2e/atlas-map-focused-control.spec.mjs',
        '--grep',
        'V1 workflow 01|focused Atlas opens straight'],
      expectedTests: 2,
      workers: 2,
      budgetSeconds: 45,
    });
  }

  for (let offset = 0; offset < nodeTests.length; offset += LOCAL_LIMITS.files) {
    const files = nodeTests.slice(offset, offset + LOCAL_LIMITS.files);
    addStep(steps, {
      id: offset ? `changed-node-tests-${offset / LOCAL_LIMITS.files + 1}` : 'changed-node-tests',
      command: ['node', '--test', ...files],
      expectedTests: files.length, workers: 1, budgetSeconds: 10,
    });
  }
  if (graphTests.length > 0) {
    addStep(steps, {
      id: 'changed-graph-tests', command: ['npm', 'run', 'test:affected:graph', '--', ...graphTests],
      expectedTests: graphTests.length, workers: 1, budgetSeconds: 30,
    });
  }
  if (paths.includes('tests/federal-graph-contract.test.mjs')) {
    addStep(steps, {
      id: 'federal-graph-contract',
      command: ['node', '--test', '--test-concurrency=1', 'tests/federal-graph-contract.test.mjs'],
      expectedTests: 36, workers: 1, budgetSeconds: 15,
    });
  }
  if (stigObservationChanged) {
    addStep(steps, {
      id: 'stig-observer-lint', command: ['npm', 'run', 'lint:stig-observer'],
      expectedTests: 0, workers: 1, budgetSeconds: 5,
    });
    addStep(steps, {
      id: 'stig-observer-contracts', command: ['npm', 'run', 'test:stig-observer'],
      expectedTests: 7, workers: 1, budgetSeconds: 5,
    });
  }
  if (incrementalDataChanged) {
    addStep(steps, {
      id: 'incremental-data-lint', command: ['npm', 'run', 'lint:incremental-data'],
      expectedTests: 0, workers: 1, budgetSeconds: 5,
    });
    addStep(steps, {
      id: 'incremental-data-contracts', command: ['npm', 'run', 'test:incremental-data'],
      expectedTests: 7, workers: 1, budgetSeconds: 5,
    });
  }
  if (sourceRefreshChanged) {
    addStep(steps, {
      id: 'source-refresh-lint', command: ['npm', 'run', 'lint:source-refresh'],
      expectedTests: 0, workers: 1, budgetSeconds: 10,
    });
    addStep(steps, {
      id: 'source-refresh-contracts', command: ['npm', 'run', 'test:source-refresh'],
      expectedTests: 13, workers: 1, budgetSeconds: 10,
    });
  }
  if (eolPolicyChanged) {
    addStep(steps, {
      id: 'eol-contracts', command: ['node', '--test', 'tests/hygiene-check.test.mjs'],
      expectedTests: 4, workers: 1, budgetSeconds: 5,
    });
  }

  if (sourceTrustChanged) {
    addStep(steps, {
      id: 'source-truth-contract', command: ['npm', 'run', 'verify:source-truth'],
      expectedTests: 0, workers: 1, budgetSeconds: 10,
    });
    addStep(steps, {
      id: 'source-trust-browser',
      command: ['npm', 'run', 'test:e2e:run', '--',
        'tests/e2e/sources-inspector-state.spec.mjs',
        'tests/e2e/source-truth-presentation.spec.mjs',
        'tests/e2e/source-trust-surfaces.spec.mjs'],
      expectedTests: 21, workers: 2, budgetSeconds: 60,
    });
    addStep(steps, {
      id: 'source-identity-compatibility-browser',
      command: ['npm', 'run', 'test:e2e:run', '--',
        'tests/e2e/publication-identity.spec.mjs',
        'tests/e2e/epic14-ws2-record-template.spec.mjs',
        '--grep',
        'publication pages use|OSCAL-fed records|WS2 exposes governed'],
      expectedTests: 3, workers: 2, budgetSeconds: 30,
    });
  }
  if (sourceSemanticChanged) {
    addStep(steps, { id: 'publisher-semantic-contracts', command: ['node', '--test', 'tests/oscal-normalize.test.mjs', 'tests/publisher-inventory.test.mjs', 'tests/publisher-inventory-integration.test.mjs'], expectedTests: 43, workers: 1, budgetSeconds: 30 });
    addStep(steps, { id: 'source-admission-contracts', command: ['node', '--test', 'tests/source-unit-selection.test.mjs', 'tests/source-freshness-ownership.test.mjs', 'tests/refresh-candidate-gate.test.mjs'], expectedTests: 38, workers: 1, budgetSeconds: 30 });
    addStep(steps, { id: 'curated-source-contracts', command: ['node', '--test', 'tests/artifact-nexus-registry.test.mjs', 'tests/reference-dispositions.test.mjs', 'tests/record-taxonomy.test.mjs', 'tests/completeness-gate.test.mjs', 'tests/reference-catalogs.test.mjs', 'tests/csf-transition.test.mjs', 'tests/olir-discovery.test.mjs'], expectedTests: 38, workers: 1, budgetSeconds: 15 });
    addStep(steps, { id: 'native-source-readers', command: ['npm', 'run', 'test:affected:graph', '--', 'tests/graph/destinationRendering.test.ts'], expectedTests: 40, workers: 1, budgetSeconds: 30 });
  }
  if (publicUiChanged) {
    // The rendered-copy check is the cheap half and catches the class of
    // failure we actually shipped, so it belongs in the inner loop. The full
    // layout sweep walks every route at six widths and costs minutes; it runs
    // in the full hosted Chromium suite.
    addStep(steps, {
      id: 'public-copy-browser',
      command: ['npm', 'run', 'test:e2e:run', '--', 'tests/e2e/public-copy.spec.mjs'],
      expectedTests: 23, workers: 2, budgetSeconds: 60,
    });
  }
  if (navigationChanged) {
    addStep(steps, {
      id: 'native-navigation-browser',
      command: ['npm', 'run', 'test:e2e:run', '--',
        'tests/e2e/record-source-fidelity.spec.mjs', 'tests/e2e/navigation-fidelity.spec.mjs',
        'tests/e2e/home-atlas-pulse.spec.mjs', 'tests/e2e/phase4-content-coherence.spec.mjs',
        'tests/e2e/record-acceptance-actions.spec.mjs', 'tests/e2e/library-entrance.spec.mjs',
        '--grep', '@cross-browser'],
      expectedTests: 15, workers: 2, budgetSeconds: 60,
    });
  }
  if (compareWorkbenchChanged) {
    addStep(steps, {
      id: 'compare-workbench-browser',
        command: ['npm', 'run', 'test:e2e:run', '--',
          'tests/e2e/compare-map.spec.mjs',
          'tests/e2e/compare-pagination.spec.mjs',
          'tests/e2e/compare-cross-route-corruption.spec.mjs',
          '--grep',
          'Frameworks reveals|large Compare results|Templates shows cards|evidence section content'],
        expectedTests: 4, workers: 2, budgetSeconds: 45,
      });
  }
  if (boundedWorkbenchesChanged) {
    addStep(steps, {
      id: 'bounded-workbench-browser',
      command: ['npm', 'run', 'test:e2e:run', '--',
        'tests/e2e/atlas-map-focused-control.spec.mjs',
        'tests/e2e/load-resilience.spec.mjs',
        'tests/e2e/epic14-ws3-workspace-template.spec.mjs',
        '--grep',
        'focused Atlas opens straight|Atlas search waits|WS3 Library communicates|WS3 Resources shares'],
      expectedTests: 4, workers: 2, budgetSeconds: 45,
    });
  }
  if (recordAcceptanceChanged) {
    addStep(steps, {
      id: 'record-acceptance-contracts', command: ['npm', 'run', 'test:record-presentation'],
      expectedTests: 24, workers: 2, budgetSeconds: 30,
    });
  }
  if (publicProjectionChanged) {
    addStep(steps, {
      id: 'public-projection-contracts',
      command: ['node', '--test', 'tests/a11y-contract.test.mjs', 'tests/display-names.test.mjs',
        'tests/explore-resource-search.test.mjs', 'tests/taxonomy-coverage.test.mjs', 'tests/csf-transition.test.mjs'],
      expectedTests: 5, workers: 1, budgetSeconds: 30,
    });
    addStep(steps, {
      id: 'public-projection-browser',
      command: ['npm', 'run', 'test:e2e:run', '--', 'tests/e2e/library-entrance.spec.mjs',
        'tests/e2e/publication-trust.spec.mjs', '--grep', 'References and search keep|publication identity, search and source details: nist-zt'],
      expectedTests: 2, workers: 1, budgetSeconds: 60,
    });
  }
  if (paths.includes('scripts/build-framework-data.mjs')) {
    addStep(steps, {
      id: 'search-document-contracts',
      command: ['node', '--test', 'tests/copy-contract.test.mjs', 'tests/framework-data.test.mjs', 'tests/library-search-index.test.mjs'],
      expectedTests: 40, workers: 2, budgetSeconds: 60,
    });
  }
  if (recordPageChanged) {
    addStep(steps, {
      id: 'record-page-browser',
      command: ['npm', 'run', 'test:e2e:run', '--', 'tests/e2e/record-acceptance-actions.spec.mjs'],
      expectedTests: 6, workers: 2, budgetSeconds: 30,
    });
  }
  if (phase4SurfacesChanged) {
    addStep(steps, {
      id: 'phase4-surface-browser',
      command: ['npm', 'run', 'test:e2e:run', '--',
        'tests/e2e/phase4-content-coherence.spec.mjs',
        'tests/e2e/load-resilience.spec.mjs',
        'tests/e2e/complete-search-artifact.spec.mjs',
        '--grep',
        'Phase 4|load resilience surfaces retry|a failed complete search artifact'],
      expectedTests: 7,
      workers: 2,
      budgetSeconds: 60,
    });
  }
  if (publicShellChanged && !nodeTests.includes('tests/browser-contract.test.mjs')) {
    addStep(steps, {
      id: 'public-shell-contract',
      command: ['node', '--test', 'tests/browser-contract.test.mjs'],
      expectedTests: 28,
      workers: 1,
      budgetSeconds: 10,
    });
  }
  // A named route group does not cover unrelated edited specs in the same PR.
  // The functional configuration explicitly excludes these two suites.
  for (const [file, script] of [
    ['tests/e2e/accessibility.spec.mjs', 'test:a11y:run'],
    ['tests/e2e/visual-regression.spec.mjs', 'test:visual'],
  ]) {
    if (e2ePaths.includes(file)) addStep(steps, {
      id: script, command: ['npm', 'run', script, '--', file],
      expectedTests: 1, workers: 1, budgetSeconds: 60,
    });
  }
  // A title filter can select just one test in an edited file. Run the
  // entire file once and keep the filtered checks for untouched siblings.
  const isSpec = path => /^tests\/e2e\/.*\.spec\.(?:mjs|ts)$/.test(path);
  const requested = new Set(e2ePaths.filter(isSpec));
  const navigation = 'tests/e2e/navigation-fidelity.spec.mjs';
  if (e2ePaths.includes('tests/e2e/support.mjs')) requested.add(navigation);
  const unfiltered = new Set(steps.filter(step => !step.command.includes('--grep'))
    .flatMap(step => step.command.filter(isSpec)));
  for (const step of [...steps]) {
    if (step.command[2] !== 'test:e2e:run' || !step.command.includes('--grep')) continue;
    const retained = step.command.filter(arg => !requested.has(arg) && !unfiltered.has(arg));
    if (retained.length === step.command.length) continue;
    // A filter without a file list would silently expand to the whole suite.
    if (retained.some(isSpec)) step.command = retained;
    else steps.splice(steps.indexOf(step), 1);
  }
  const remaining = [...requested].filter(path => !unfiltered.has(path));
  if (remaining.length) {
    addStep(steps, {
      id: 'changed-browser-tests',
      command: ['npm', 'run', 'test:e2e:run', '--', ...remaining],
      expectedTests: remaining.reduce((count, file) => count + (file === navigation ? 30 : 1), 0),
      workers: 2, budgetSeconds: 60,
    });
  }

  const reasons = [];
  if (changeMap.reason.includes('unknown')) reasons.push('unmapped changed path');
  if (changeMap.dataChanged && !mappedData) {
    reasons.push('data changes require a source-specific refresh plan');
  }
  if (changeMap.browserRequired && !mappedRuntime && e2ePaths.length === 0) {
    reasons.push('runtime browser surface is not mapped to a bounded route-family check');
  }
  return {
    blocked: reasons.length > 0,
    reasons,
    paths,
    changeMap,
    steps,
    totalExpectedTests: steps.reduce((total, step) => total + step.expectedTests, 0),
    totalBudgetSeconds: steps.reduce((total, step) => total + step.budgetSeconds, 0),
  };
}

export function createVerificationPlan(paths, changeMap) {
  const plan = baseVerificationPlan(paths, changeMap);
  // Changes to record status can change a pair even without editing Compare.
  // Keep the independent all-pairs check when plans combine data and UI work.
  const pairs = 'tests/compare-artifacts.test.mjs';
  if (paths.some(path => [
    'scripts/build-framework-data.mjs', 'scripts/lib/compare-artifacts.mjs',
    'scripts/lib/disa-edition-history.mjs', 'scripts/lib/benchmark-editions.mjs',
    'src/shared/compare-capability.mjs', 'src/shared/content-comparison.mjs', 'src/shared/record-acceptance.mjs',
  ].includes(path)) && !plan.steps.some(step => step.command.includes(pairs))) {
    addStep(plan.steps, { id: 'comparison-artifacts', command: ['node', '--test', pairs], expectedTests: 6, workers: 1, budgetSeconds: 30 });
    plan.totalExpectedTests += 6;
    plan.totalBudgetSeconds += 30;
  }
  if (paths.some((path) => COVERAGE_PROJECTION_OWNERS.has(path))) {
    addStep(plan.steps, { id: 'source-coverage-completeness', command: ['node', '--test', 'tests/completeness-gate.test.mjs'], expectedTests: 15, workers: 1, budgetSeconds: 5 });
    plan.totalExpectedTests += 15;
    plan.totalBudgetSeconds += 5;
  }
  if (paths.some(path => CANONICAL_PROJECTION_OWNERS.has(path))) {
    plan.steps.unshift({ id: 'canonical-normalizers', command: ['node', 'tools/run-local-validation.mjs', '--canonical-normalizers'], expectedTests: 2, workers: 1, budgetSeconds: 60 });
    plan.totalExpectedTests += 2;
    plan.totalBudgetSeconds += 60;
  }
  return plan;
}

// Unknown paths stay visible even when another input independently selects a build.
export function mappedSubset(plan) {
  const mapped = [], unmapped = [];
  for (const path of plan.paths) {
    const check = createVerificationPlan([path], classifyChangedPaths([path]));
    (check.blocked ? unmapped : mapped).push(path);
  }
  if (!unmapped.length && !plan.blocked) return { local: plan, unmapped };
  if (!mapped.length) return { local: null, unmapped };
  const local = createVerificationPlan(mapped, classifyChangedPaths(mapped));
  if (local.blocked) return { local: null, unmapped: plan.paths };
  return { local, unmapped };
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? '' : process.argv[index + 1] ?? '';
}

function resolveBase() {
  const requested = argumentValue('--base');
  if (requested) return requested;
  return execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' }).trim();
}

function commandLabel(command) {
  return command.map((part) => part.includes(' ') ? JSON.stringify(part) : part).join(' ');
}

function runStep(step) {
  const [command, ...args] = step.command;
  const executable = command === 'npm'
    ? process.execPath
    : command === 'node'
      ? process.execPath
      : command;
  const effectiveArgs = command === 'npm'
    ? [process.env.npm_execpath, ...args]
    : args;
  if (command === 'npm' && !process.env.npm_execpath) {
    throw new Error('Run this verification path through npm so npm_execpath is available.');
  }
  const result = spawnSync(executable, effectiveArgs, { stdio: 'inherit', shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${step.id} failed with exit ${result.status}`);
}

async function runCli() {
  let base;
  try {
    base = resolveBase();
  } catch {
    console.error('Affected verification could not resolve a comparison base.');
    process.exitCode = 2;
    return;
  }
  const trackedDiff = execFileSync('git', ['diff', '--name-status', '-z', base, '--'], {
    encoding: 'utf8',
  });
  const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
    encoding: 'utf8',
  }).split('\0').filter(Boolean);
  const untrackedDiff = untracked.map((path) => `A\0${path}\0`).join('');
  const changeMap = classifyNameStatus(`${trackedDiff}${untrackedDiff}`);
  const plan = createVerificationPlan(changeMap.changedPaths, changeMap);

  console.log(`Affected verification base: ${base}`);
  console.log(`Changed paths (${plan.paths.length}):`);
  for (const path of plan.paths) console.log(`  - ${path}`);
  console.log(`Selected checks (${plan.steps.length}, tests~${plan.totalExpectedTests}, budget ${plan.totalBudgetSeconds}s):`);
  for (const step of plan.steps) {
    console.log(`  - ${step.id}: ${commandLabel(step.command)} [tests~${step.expectedTests}; workers=${step.workers}; budget=${step.budgetSeconds}s]`);
  }

  const executeLocally = process.argv.includes('--local') ||
    (process.argv.includes('--run') && !isHostedRunner() && !isHostedRunnerContainer());
  const { local, unmapped } = mappedSubset(plan);
  if (unmapped.length) {
    console.error('Coverage pending for unmapped paths:', ...unmapped);
    process.exitCode = 2;
  }
  if (executeLocally) {
    if (local) {
      const { runBoundedLocalProof } = await import('./run-local-validation.mjs');
      await runBoundedLocalProof(local);
    }
    return;
  }
  if (plan.blocked) {
    console.error('Affected verification still needs mapping:', ...plan.reasons);
    process.exitCode = 2;
    return;
  }
  if (unmapped.length || !process.argv.includes('--run')) return;
  await requireHostedLocation();
  verifyCheckoutContents();
  for (const step of plan.steps) runStep(step);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) runCli().catch(error=>{console.error(error.message);process.exitCode=1;});

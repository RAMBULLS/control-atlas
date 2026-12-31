import { buildAtlasNeighborhoodShards, atlasNeighborhoodShardId } from "../../src/app/atlas-neighborhood.mjs";
import { recordSearchPatch } from "../../src/ui/lib/searchDestinations.mjs";
import { clearRuntimeArtifactCache, loadAtlasNeighborhood } from "../../src/ui/lib/runtimeLoader";
import { controlContextTargetId } from "../../src/shared/record-control-context.mjs";
import { compareItemPresentation, sourceRefPresentation, SourceRefList } from '../../src/ui/lib/compareHelpers';
import { connectionSummary, crossPublicationCoverageNote } from '../../src/ui/lib/searchPresentation';
import { createRequire } from 'node:module';
import cuiRegulationContext from '../../data/curated/cui-regulation-context.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { TemplatesPage } from '../../src/ui/pages/TemplatesPage';
import { searchPreviewText } from '../../src/ui/lib/searchPresentation';
import { attachNistControlReferences, attachWithdrawalDestinations } from '../../src/shared/nist-control-references.mjs';
import { structurePathIsAllowed } from '../../src/shared/catalog-structure.mjs';
import { programComparisonContext } from '../../src/shared/compare-scope.mjs';
import type { CommonsResource } from '../../src/ui/lib/commonsTypes';
import { SourceSummaryCard } from '../../src/ui/lib/pagePrimitives';
import { readGeneratedCollection } from '../../scripts/lib/generated-graph-artifacts.mjs';
import { buildCmmcPublicCatalog, buildFips200Catalog, projectNativeCatalogRecord } from '../../tools/importers/framework-adapters.mjs';
import cmmcSelection from '../../data/curated/cmmc-selected-requirements.json' with { type: 'json' };
import nistPublications from '../../data/curated/nist-final-publications.json' with { type: 'json' };
import { assertCategoryProjection } from '../helpers/cui-evidence.mjs';
import naraManifest from '../../data/nara-cui-registry-manifest.json' with { type: 'json' };
import fips200Selection from '../../data/curated/fips-200-requirements.json' with { type: 'json' };
import rmfPublication from '../../data/curated/rmf-tasks.json' with { type: 'json' };
import { PSSCRM_WORKBOOK } from '../../src/shared/published-reference-destinations.mjs';
import { buildOlirNativeContext } from '../../tools/relationship-builders/olir-native-context.mjs';
import { CATALOGS } from '../../scripts/build-framework-data.mjs';
import { validateGraphArtifacts } from '../../tools/validators/federal-graph.mjs';
import cisaGoals from '../../data/curated/cisa-cpg-goals.json' with { type: 'json' };
import fips199Publication from '../../data/curated/fips-199-impact.json' with { type: 'json' };
import dodRaiGuidance from '../../data/curated/dod-rai-guidance.json' with { type: 'json' };
import csfTransition from '../../data/curated/reference-catalogs/csf-transition.json' with { type: 'json' };
import { projectCsfTransition } from '../../tools/relationship-builders/csf-transition.mjs';
import { parse800171Catalog, parse800172Catalog } from '../../tools/normalizers/oscal-normalize.mjs';
import { recordPresentationContract, missingRequiredRecordFields } from '../../src/shared/record-presentation.mjs';
import { BaselineComparison } from "../../src/ui/pages/BaselineComparison";
import { EvidenceCard } from "../../src/ui/components/atlas-territory/RecordPanels";
import { buildFedramp2026FromBytes } from '../../scripts/build-fedramp-2026-catalog.mjs';
import { addControlContextEdges, addDocumentRelationshipEdges, addCuiPolicyEdges, addCmmcProgramEdges, addFedrampMembershipEdges, addBaselineMembershipEdges, buildNodes, buildLibrarySearch, validateRecordPresentation, validatePublisherNativeContainment } from '../../scripts/build-framework-data.mjs';
import { buildComparisonArtifacts } from '../../scripts/lib/compare-artifacts.mjs';
import { buildBaselineExportData } from '../../src/ui/lib/compareExport';
import { loadSourceRegistry } from '../../tools/validators/source-registry.mjs';
import { RecordPreview } from "../../src/ui/components/RecordPreview";
import { PublicationOverview } from "../../src/ui/components/PublicationOverview";
import { publicationTrustFor } from "../../src/ui/lib/publicationIdentity";
import { ConnectionList } from "../../src/ui/components/atlas-territory/ConnectionList";
import { PulsePointerLink } from "../../src/ui/components/PulsePointerLink";
import { ExplorePage } from "../../src/ui/pages/ExplorePage";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { CommonsPage } from "../../src/ui/pages/CommonsPage";
import { CommonsDetailPage } from "../../src/ui/pages/CommonsDetailPage";
import { JourneyCard } from "../../src/ui/components/atlas-territory/JourneyPanels";
import { CatalogDetailPage } from "../../src/ui/pages/CatalogDetailPage";
import { SourcesPage, PublicationInspectorContent } from "../../src/ui/pages/SourcesPage";
import { buildPublicationRegister } from "../../src/ui/lib/sourceRegister";
import { ComparePage } from "../../src/ui/pages/ComparePage";
import { ContentComparison } from "../../src/ui/pages/ContentComparison";
import { AtlasTerritoryPage } from "../../src/ui/pages/AtlasTerritoryPage";
import { createFederalGraphRuntime } from "../../src/app/runtime.mjs";
import { HomePage } from "../../src/ui/pages/HomePage";
import { CategoryButtons } from "../../src/ui/components/CategoryButtons";
import { LibraryEntrance } from "../../src/ui/components/LibraryEntrance";
import { OrbitalContextBar } from "../../src/ui/components/OrbitalContextBar";
import { CanonicalBreadcrumb } from "../../src/ui/components/CanonicalBreadcrumb";
import { ObjectDetailPage } from "../../src/ui/pages/ObjectDetailPage";
import { isBrowsableRecord } from "../../src/shared/record-acceptance.mjs";
import { ToolRegistryDetail } from "../../src/ui/components/ToolRegistryDetail";
import { RecordPublishedText, SourceSectionContent } from "../../src/ui/components/RecordPublishedText";
import { TopNav } from "../../src/ui/components/TopNav";
import { CheckboxFacet, WorkspaceTemplate } from "../../src/ui/components/WorkspaceTemplate";
import { HOME_SURFACE } from "../../src/shared/home-surface";
import { JOURNEYS } from "../../src/ui/lib/atlasJourneys";
import { homeMap } from "../../src/shared/home-surface-build";
import { normalizeViewState } from "../../src/ui/lib/viewState";
import { mergeResourceMembership, applyResourceAccessObservations } from "../../src/shared/resource-membership.mjs";

const require = createRequire(import.meta.url);
const cmmcCatalogFixtureData: unknown = require('../../data/cmmc-practices.json');
const nist171FixtureData: unknown = require('../../data/requirements-800-171.json');
const nist172FixtureData: unknown = require('../../data/requirements-800-172.json');
const cuiCatalogFixtureData: unknown = require('../../data/cui-policy.json');
const fips200CatalogFixtureData: unknown = require('../../data/fips-200.json');
const retainedFedrampCatalogFixtureData: unknown = require('../../data/fedramp-2026-catalog.json');
const rmfCatalogFixtureData: unknown = require('../../data/tasks-800-37.json');
const fips199CatalogFixtureData: unknown = require('../../data/fips-199.json');
const dodRaiCatalogFixtureData: unknown = require('../../data/dod-rai.json');
const mobileThreatCatalogFixtureData: unknown = require('../../data/nist-mobile-threats.json');
const criticalSoftwareCatalogFixtureData: unknown = require('../../data/critical-software.json');
const fedrampLegacyFixtureData: unknown = require('../../data/fedramp-baselines.json');
const aiRmfCatalogFixtureData: unknown = require('../../data/ai-rmf.json');
const ssdfCatalogFixtureData: unknown = require('../../data/ssdf.json');
const dodZtCatalogFixtureData: unknown = require('../../data/dod-zt.json');
const cisaGoalsCatalogFixtureData: unknown = require('../../data/cisa-cpg.json');
const retained171Rev2FixtureData: unknown = require('../../data/requirements-800-171-rev2.json');
const dodZtActivities: { pillars: Array<Record<string, any>>; [field: string]: any } = require('../../data/curated/dod-zt/activities.json');

// Edition-specific fields remain covered by the exact runtime assertions below.
// Give heterogeneous publisher fixtures their common contract instead of inferring unions of every paragraph.
type CatalogFixture = {
  schema_version: string;
  source_key?: string;
  records: Array<{ id: string; type?: string; title?: string; description?: string; source?: Record<string, any>; metadata?: Record<string, any>; [field: string]: any }>;
  [field: string]: any;
};
function verifiedCatalogFixture(value: unknown): CatalogFixture {
  assert.ok(value && typeof value === 'object', 'Catalog fixture is an object');
  const document = value as Record<string, unknown>;
  assert.equal(typeof document.schema_version, 'string', 'Catalog schema version is recorded');
  assert.ok(Array.isArray(document.records), 'Catalog records remain an array');
  for (const record of document.records) {
    assert.ok(record && typeof record === 'object' && typeof record.id === 'string', 'Every fixture record has its actual native identity');
    for (const field of ['title', 'description', 'type']) if (record[field] !== undefined && record[field] !== null) assert.equal(typeof record[field], 'string', `Record ${field} remains text`);
    for (const field of ['source', 'metadata']) if (record[field] !== undefined && record[field] !== null) assert.equal(typeof record[field], 'object', `Record ${field} remains structured`);
  }
  return document as CatalogFixture;
}
const cmmcCatalog = verifiedCatalogFixture(cmmcCatalogFixtureData);
const nist171 = verifiedCatalogFixture(nist171FixtureData);
const nist172 = verifiedCatalogFixture(nist172FixtureData);
const cuiCatalog = verifiedCatalogFixture(cuiCatalogFixtureData);
const fips200Catalog = verifiedCatalogFixture(fips200CatalogFixtureData);
const retainedFedrampCatalog = verifiedCatalogFixture(retainedFedrampCatalogFixtureData);
const rmfCatalog = verifiedCatalogFixture(rmfCatalogFixtureData);
const fips199Catalog = verifiedCatalogFixture(fips199CatalogFixtureData);
const dodRaiCatalog = verifiedCatalogFixture(dodRaiCatalogFixtureData);
const mobileThreatCatalog = verifiedCatalogFixture(mobileThreatCatalogFixtureData);
const criticalSoftwareCatalog = verifiedCatalogFixture(criticalSoftwareCatalogFixtureData);
const fedrampLegacy = verifiedCatalogFixture(fedrampLegacyFixtureData);
const aiRmfCatalog = verifiedCatalogFixture(aiRmfCatalogFixtureData);
const ssdfCatalog = verifiedCatalogFixture(ssdfCatalogFixtureData);
const dodZtCatalog = verifiedCatalogFixture(dodZtCatalogFixtureData);
const cisaGoalsCatalog = verifiedCatalogFixture(cisaGoalsCatalogFixtureData);
const retained171Rev2 = verifiedCatalogFixture(retained171Rev2FixtureData);

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const render = (element: React.ReactElement) => parse(renderToStaticMarkup(element));
const navigate = () => {};
const registry = read("../../data/compliance-tool-registry.json");
const dataset = read("../../data/commons-resource-dataset.json");
const geometry = read("../../data/curated/atlas-territory-geography.json");

// Read the same publication files as the browser. Finding one long rule should
// not require parsing every record and keeping unrelated publications in RAM.
const nativePublicationIds = ['nist-800-171-rev2', 'nist-800-53a'];
function readDestinationNodes(id: string, matches: (node: any) => boolean, first = false): any[] {
  const records = (file: string) => read(`../../data/generated/catalog-records/${file}`).catalog_records;
  const catalog = records(`${id}.json`);
  const result = catalog.nodes.filter(matches);
  for (const group of catalog.published_groups ?? []) {
    if (first && result.length) break;
    result.push(...records(group.path).nodes.filter(matches));
  }
  return result;
}

test("HomePage renders the actual Atlas geography with native discovery links and a search form", () => {
  const previous = { ...HOME_SURFACE };
  try {
    const tokens = Object.fromEntries(geometry.territories.map((area: any) => [area.id, "--ca-area-" + area.key]));
    Object.assign(HOME_SURFACE, { map: homeMap(geometry, tokens),
      topics: JOURNEYS.map(topic => ({ ...topic, href: `#/atlas?atlasJourney=${topic.id}` })),
      topicsHint: "", pulse: { changes: [], recent: null } });
    const root = render(React.createElement(HomePage, { onNavigate: navigate, onOpenSearch: navigate }));
    // The introduction is hidden in SSR; each independently active reading surface has one heading.
    assert.equal(root.querySelectorAll(".home-curated h1").length, 1);
    assert.equal(root.querySelectorAll("[data-signal-cover][hidden] h1").length, 1);
    assert.equal(root.querySelectorAll("h1").length, 2);
    assert.equal(root.querySelectorAll('svg[aria-label="Atlas topics"] g[role="button"]').length, geometry.territories.length);
    assert.ok(root.querySelector('form[role="search"] input[type="search"][name="query"]'));
    assert.ok(root.querySelector('form[role="search"] button[type="submit"]'));
    assert.ok(root.querySelector('a[href="#/library?q=AC-2"]'));
    assert.ok(root.querySelector('a[href="#/library?q=MySQL"]'));
    assert.ok(root.querySelector('a[href="#/resources?q=STIG"]'));
    assert.ok(root.querySelector('a[href="#/pulse"]'));
    assert.equal(root.querySelectorAll(".home-topic-list a[data-route-return-focus]").length, JOURNEYS.length);
  } finally { Object.assign(HOME_SURFACE, previous); }
});

test("CategoryButtons preserves a Library query while making the selected collection a native link", () => {
  const root = render(React.createElement(CategoryButtons, { label: "Library categories", selected: "controls", onNavigate: navigate,
    items: [{ value: "", label: "All", view: "search", patch: { query: "AC-2", collection: "" }, id: "test-library-all" },
      { value: "controls", label: "Controls", view: "search", patch: { query: "AC-2", collection: "controls" }, id: "test-library-controls" }] }));
  const selected = root.querySelector('#test-library-controls')!;
  const params = new URLSearchParams(selected.getAttribute("href")!.split("?")[1]);
  assert.equal(selected.tagName, "A");
  assert.equal(selected.getAttribute("aria-current"), "page");
  assert.equal(params.get("q"), "AC-2");
  assert.equal(params.get("collection"), "controls");
  assert.ok(selected.hasAttribute("data-route-return-focus"));
  assert.equal(root.querySelector('#test-library-all')!.getAttribute("aria-current"), undefined);
});

test("CategoryButtons keeps AC-2 control and assessment procedure destinations distinct", () => {
  const root = render(React.createElement(CategoryButtons, { label: "Namesake requirements", selected: "", onNavigate: navigate,
    items: [{ value: "control", label: "AC-2 control", view: "library-detail", patch: { node: "nist-800-53:AC-2" } },
      { value: "procedure", label: "AC-2 assessment procedure", view: "library-detail", patch: { node: "nist-800-53a:AC-2" } }] }));
  const links = root.querySelectorAll("a");
  assert.deepEqual(links.map(link => link.getAttribute("href")), ["#/record/nist-800-53/AC-2", "#/record/nist-800-53a/AC-2"]);
  assert.match(links[1].textContent, /assessment procedure/);
  assert.notEqual(links[0].getAttribute("href"), links[1].getAttribute("href"));
});

test("LibraryEntrance renders grouped publications and truthful direct destinations without a browser canvas", () => {
  const ids = ["disa-stig", "disa-srg", "nist-800-53", "nist-800-53a", "csf-2"];
  const catalogs = ids.map(id => ({ id, name: geometry.presentation[id].alias }));
  const root = render(React.createElement(LibraryEntrance, { catalogs, projection: { terms: [] }, category: "", hidden: false,
    state: normalizeViewState("search", {}) as any, references: [], onNavigate: navigate }));
  const directory = root.querySelector('nav[aria-label="Publications"]')!;
  assert.ok(directory);
  for (const id of ids) {
    const link = directory.querySelector(`[data-publication-card="${id}"]`)!;
    assert.ok(link, id);
    assert.equal(link.tagName, "A");
    assert.equal(link.getAttribute("href"), "#/library/publication/" + id);
    assert.ok(link.hasAttribute("data-route-return-focus"));
  }
  assert.match(directory.textContent, /Configuration guidance/);
  assert.match(directory.textContent, /Assessment & baselines/);
  assert.equal(directory.querySelectorAll(".library-publication-cover").length, 3);
  assert.equal(root.querySelectorAll(".library-star").length, 0);
});

test("ToolRegistryDetail keeps historical and restricted tool provenance separate from verified claims", () => {
  const { additions } = mergeResourceMembership(dataset.resources, registry);
  assert.equal(additions.length, 4);
  for (const resource of additions) {
    const root = render(React.createElement(ToolRegistryDetail, { resource,
      state: normalizeViewState("commons-detail", { id: resource.id, query: "STIG", collection: "tools" }) as any, onNavigate: navigate }));
    assert.equal(root.querySelector("h1")!.textContent, resource.name);
    assert.ok(root.querySelectorAll("a").some(link => link.getAttribute("href") === resource.canonicalUrl));
    assert.match(root.textContent, /Tool information retrieved/);
    assert.equal(root.querySelector("time")!.getAttribute("datetime"), resource.toolRegistry.retrievedOn);
    assert.ok(root.textContent.includes(resource.toolRegistry.statusLabel));
    assert.doesNotMatch(root.textContent, /Last checked|Verified on|Verification passed/);
    assert.equal(root.querySelectorAll("a").filter(link => /Back to Resources/i.test(link.textContent)).length, 0);
    const back = render(React.createElement(OrbitalContextBar, {state: normalizeViewState("commons-detail", {id:resource.id, query:"STIG", context:"disa-stig"}), onNavigate:navigate})).querySelector("a.orbital-context-return")!;
    assert.equal(new URLSearchParams(back.getAttribute("href")!.split("?")[1]).get("q"), "STIG");
    assert.equal(resource.lastCheckedAt, null, "Registration is separate from a publisher check.");
  }
});

test("RecordPublishedText preserves actual SP 800-171 wording in readable paragraphs with assignments", () => {
  const publication = read("../../data/requirements-800-171.json");
  const record = publication.records.find((item: any) => item.id === "3.1.1");
  assert.ok(record);
  const root = render(React.createElement(RecordPublishedText, { sections: [{ field: "description", heading: "Requirement", kind: "text" }],
    metadata: { description: record.description }, claimOrigin: "publisher" }));
  const paragraphs = root.querySelectorAll('[data-source-field="description"] .source-text-blocks p');
  assert.ok(paragraphs.length > 1);
  assert.equal(paragraphs.map(item => item.textContent).join(" ").replace(/\s+/g, " "), record.description.replace(/\s+/g, " "));
  assert.equal(root.querySelector('[data-claim-origin="publisher"]')!.getAttribute("data-source-text"), "published");
  assert.match(root.textContent, /\[Assignment: organization-defined time period\]/);
  assert.equal(root.querySelectorAll("h2").length, 1);
});

test("TopNav provides all six destination links and one current page without opening saved-record UI", () => {
  const root = render(React.createElement(TopNav, { viewState: normalizeViewState("search", {}), onNavigate: navigate, onOpenSearch: navigate }));
  const links = root.querySelectorAll('nav[aria-label="Primary navigation"] a');
  for (const title of ["Home", "Atlas", "Library", "Compare", "Resources", "Pulse"]) assert.ok(links.some(link => link.textContent === title), title);
  const selected = links.filter(link => link.getAttribute("aria-current") === "page");
  assert.equal(selected.length, 1);
  assert.equal(selected[0].textContent, "Library");
  assert.ok(links.every(link => link.getAttribute("href")?.startsWith("#/")));
  assert.equal(root.querySelectorAll('[role="dialog"]').length, 0);
});

test("WorkspaceTemplate renders one shared Library heading and keeps the search query and results accessible", () => {
  const root = render(React.createElement(WorkspaceTemplate, { title: "Library", purpose: "Browse publications or search by title, technology or control ID.",
    queryDraft: "MySQL", resultCountLabel: "Matching requirements", resultsId: "test-library-results", searchLabel: "Search by ID, title or technology",
    searchPlaceholder: "Search", facetLabel: "Library filters", showResultBar: true, sortLabel: "Sort Library results", sortOptions: [{ label: "Relevance", value: "relevance" }], sortValue: "relevance",
    onClearQuery: navigate, onQueryDraftChange: navigate, onSearch: navigate, onSortChange: navigate,
    renderFacets: () => React.createElement("p", null, "Publication filter"), children: React.createElement("p", null, "MySQL requirements") }));
  assert.equal(root.querySelectorAll("h1").length, 1);
  assert.equal(root.querySelector("h1")!.textContent, "Library");
  assert.equal(root.querySelector('form[role="search"] input[type="search"]')!.getAttribute("value"), "MySQL");
  assert.equal(root.querySelector('#test-library-results')!.getAttribute("tabindex"), "-1");
  assert.match(root.querySelector('#test-library-results')!.textContent, /MySQL requirements/);
  assert.ok(root.querySelector('aside[aria-label="Library filters"]'));
  const filters = root.querySelectorAll('form[role="search"] button.workspace-mobile-filter-button.workspace-filter-button');
  assert.equal(filters.length, 1);
  assert.equal(filters[0].getAttribute("aria-label"), "Filters");
  assert.equal(filters[0].getAttribute("aria-expanded"), "false");
  assert.equal(filters[0].getAttribute("type"), "button");
});


function sourceBootstrapFixture() {
  const bootstrap = read("../../data/generated/catalog-bootstrap.json").catalog_bootstrap;
  const sources = read("../../data/generated/sources.json").sources;
  const runtime = createFederalGraphRuntime({ catalogs: bootstrap.catalogs, sources, nodes: [], edges: [], evidence: [], findings: [] });
  return { runtime, catalogSummaries: bootstrap.catalogs, mappingSources: bootstrap.mapping_sources,
    comparisonPairs: bootstrap.comparison_pairs, graphReady: false, comparisonStatus: "idle" } as any;
}

test("CommonsPage renders historical tool membership with a native scoped detail destination", () => {
  const membership = mergeResourceMembership(dataset.resources, registry);
  const resource = membership.additions.find((item: any) => item.toolRegistry.toolId === "vulnerator");
  assert.ok(resource);
  const state = normalizeViewState("commons", { query: "Vulnerator", resourceType: "tool", showAll: "true" });
  const root = render(React.createElement(CommonsPage, { bundle: { commonsSearchIndex: { documents: membership.resources, collections: dataset.collections } } as any,
    viewState: state, onNavigate: navigate }));
  const row = root.querySelector(`[data-resource-id="${resource.id}"]`)!;
  assert.ok(row);
  assert.match(row.textContent, /Historical reference/);
  const link = row.querySelector("a")!;
  assert.ok(link.getAttribute("href")!.startsWith("#/resources/" + resource.id));
  const params = new URLSearchParams(link.getAttribute("href")!.split("?")[1]);
  assert.equal(params.get("q"), "Vulnerator");
  assert.equal(params.get("resourceType"), "tool");
  assert.doesNotMatch(row.textContent, /Last checked|Verified on|actively maintained/i);
});

test("CommonsPage distinguishes a loaded empty search from an invented available resource", () => {
  const root = render(React.createElement(CommonsPage, { bundle: { commonsDataset: dataset } as any,
    viewState: normalizeViewState("commons", { query: "zzqxv983401zzqxv", showAll: "true" }), onNavigate: navigate }));
  assert.match(root.textContent, /No resources match/);
  assert.equal(root.querySelectorAll("[data-resource-id]").length, 0);
  assert.ok(root.querySelectorAll("button").some(button => button.textContent === "Clear filters"));
  assert.equal(root.querySelectorAll("h1").length, 1);
});

test("CommonsDetailPage resolves registry-only tools and preserves the Resources return query", () => {
  const membership = mergeResourceMembership(dataset.resources, registry);
  const resource = membership.additions.find((item: any) => item.toolRegistry.toolId === "disa-evaluate-stig");
  assert.ok(resource);
  const root = render(React.createElement(CommonsDetailPage, { bundle: { commonsDataset: dataset,
    commonsSearchIndex: { documents: membership.resources } } as any,
    viewState: normalizeViewState("commons-detail", { id: resource.id, query: "Evaluate-STIG" }) as any, onNavigate: navigate }));
  assert.equal(root.querySelector("h1")!.textContent, resource.name);
  assert.match(root.textContent, /Restricted access/);
  assert.match(root.textContent, /Tool information retrieved/);
  assert.ok(root.querySelectorAll("a").some(link => link.getAttribute("href") === resource.canonicalUrl));
  assert.equal(root.querySelectorAll("a").filter(link => /Back to Resources/i.test(link.textContent)).length, 0);
  const back = render(React.createElement(OrbitalContextBar, {state: normalizeViewState("commons-detail", {id:resource.id, query:"Evaluate-STIG", context:"disa-stig"}), onNavigate:navigate})).querySelector("a.orbital-context-return")!;
  assert.equal(new URLSearchParams(back.getAttribute("href")!.split("?")[1]).get("q"), "Evaluate-STIG");
  assert.doesNotMatch(root.textContent, /Last checked|Verified on/);
});

test("CommonsDetailPage renders an existing Commons source without replacing it with registry claims", () => {
  const resource: CommonsResource | undefined = dataset.resources.find((item: any) => item.id === "tool-disa-stig-viewer");
  assert.ok(resource);
  const membership = mergeResourceMembership(dataset.resources, registry);
  const root = render(React.createElement(CommonsDetailPage, { bundle: { commonsDataset: dataset,
    commonsSearchIndex: { documents: membership.resources } } as any,
    viewState: normalizeViewState("commons-detail", { id: resource.id }) as any, onNavigate: navigate }));
  assert.equal(root.querySelector("h1")!.textContent, resource.name);
  assert.equal(root.querySelector("a.resource-primary-link")!.getAttribute("href"), "#/library/publication/disa-stig");
  assert.ok(root.querySelectorAll(".resource-detail-actions a").some(link => link.getAttribute("href") === resource.canonicalUrl));
  assert.match(root.textContent, /Tool information retrieved/);
  const facts = membership.resources.find((item: any) => item.id === resource.id).toolRegistry;
  for (const value of [...facts.supportedInputs, ...facts.supportedOutputs, ...facts.limitations]) assert.ok(root.textContent.includes(value));
  assert.ok(root.querySelector('#tool-compatibility'));
});

test("CommonsDetailPage not-found state does not borrow a different tool or external destination", () => {
  const root = render(React.createElement(CommonsDetailPage, { bundle: { commonsDataset: dataset,
    commonsSearchIndex: { documents: [] } } as any,
    viewState: normalizeViewState("commons-detail", { id: "unknown-resource-983401" }) as any, onNavigate: navigate }));
  assert.equal(root.querySelector("h1")!.textContent, "Resource not found");
  assert.match(root.textContent, /unknown-resource-983401/);
  assert.equal(root.querySelectorAll("a.resource-primary-link").length, 0);
  assert.doesNotMatch(root.textContent, /Evaluate-STIG|Vulnerator/);
});

test("SourcesPage filtered-empty register keeps its search and recovery controls", () => {
  const root = render(React.createElement(SourcesPage, { bundle: sourceBootstrapFixture(),
    state: normalizeViewState("sources", { query: "__no_matching_publication_983401__" }) as any, onNavigate: navigate }));
  assert.match(root.textContent, /No publications match these filters/);
  assert.equal(root.querySelector('input[aria-label="Search publications"]')!.getAttribute("value"), "__no_matching_publication_983401__");
  assert.ok(root.querySelectorAll("button").some(button => /Clear/.test(button.textContent)));
});

test("SourcesPage renders the actual SP 800-53 publication identity in its register", () => {
  const root = render(React.createElement(SourcesPage, { bundle: sourceBootstrapFixture(),
    state: normalizeViewState("sources", { query: "nist-800-53" }) as any, onNavigate: navigate }));
  const publication = root.querySelector('[id="source-trigger-nist-800-53"]')!;
  assert.ok(publication);
  assert.match(publication.textContent, /800-53/);
  assert.equal(publication.tagName, "BUTTON");
  assert.equal(publication.getAttribute("aria-expanded"), "false");
  assert.doesNotMatch(root.textContent, /No publications match these filters/);
});

test("ComparePage renders supported default-pair controls without reporting false zeros while data loads", () => {
  const bundle = sourceBootstrapFixture();
  const state = normalizeViewState("matrix", {}) as Extract<ReturnType<typeof normalizeViewState>, { view: "matrix" }>;
  assert.equal(state.source, "nist-800-171");
  assert.equal(state.target, "nist-800-53");
  assert.ok(bundle.mappingSources[state.source + "|" + state.target]?.length);
  const root = render(React.createElement(ComparePage, { bundle, state, onNavigate: navigate, onOpenNode: navigate }));
  const selects = root.querySelectorAll(".compare-pair-selectors select");
  assert.equal(selects.length, 2);
  assert.equal(selects[0].querySelector('option[selected]')!.getAttribute("value"), state.source);
  assert.equal(selects[1].querySelector('option[selected]')!.getAttribute("value"), state.target);
  assert.ok(root.querySelector('button[aria-label="Swap frameworks"]'));
  assert.match(root.textContent, /Loading the selected published mappings/);
  assert.equal(root.querySelectorAll(".compare-mapping-total").length, 0);
  assert.equal(root.querySelectorAll("h1").length, 1);
});

test("ContentComparison preserves withdrawn identities and exposes their distinct result scope", () => {
  const sourceRegistry = loadSourceRegistry(read("../../data/source-registry.json"));
  const requirement = read("../../data/requirements-800-171.json");
  const selected = requirement.records.find((record: any) => record.id === "3.1.13");
  const projected = buildNodes(sourceRegistry, { catalogs: [["requirements-800-171.json", "nist-800-171", requirement.source_key, "requirement"]],
    readCatalog: () => ({ ...requirement, records: [selected] }) });
  const nodes = projected.nodes.filter((node: any) => node.node_type === "requirement");
  const bundle: any = { ...sourceBootstrapFixture(), comparisonStatus: "ready", comparisonContent: { "nist-800-171": true, "nist-800-53": true },
    runtime: { getCatalogs: () => [{ id: "nist-800-171", name: "SP 800-171 Rev. 3", source_id: "nist-800-171" }, { id: "nist-800-53", name: "SP 800-53 Rev. 5", source_id: "nist-800-53" }],
      getSource: (id: string) => sourceRegistry.sources.find((source: any) => source.id === id),
      getNodes: ({ catalog_id }: { catalog_id: string }) => nodes.filter((node: any) => node.metadata.catalog_id === catalog_id) } };
  const state = normalizeViewState("matrix", { source: "nist-800-171", target: "nist-800-53", compareRun: "true", intent: "content" }) as any;
  const root = render(React.createElement(ContentComparison, { bundle, state, onNavigate: navigate, onOpenNode: navigate }));
  assert.ok(root.querySelectorAll("option").some((option) => option.textContent === "Withdrawn in this edition"));
  assert.ok(root.querySelectorAll("[data-content-result]").some((row) => row.textContent.includes("3.1.13")));
});

test("AtlasTerritoryPage initial render reports loading without fabricating a cached map or retry error", () => {
  const root = render(React.createElement(AtlasTerritoryPage, { bundle: sourceBootstrapFixture(),
    state: normalizeViewState("atlas-map", {}) as any, onNavigate: navigate, onOpenNode: navigate }));
  assert.equal(root.querySelector('[role="status"]')!.getAttribute("aria-busy"), "true");
  assert.equal(root.querySelector("h1")!.textContent, "Loading the Atlas");
  assert.equal(root.querySelectorAll('[role="alert"]').length, 0);
  assert.equal(root.querySelectorAll("button").filter(button => button.textContent === "Try again").length, 0);
});

test("ExplorePage renders a direct complete publication directory and one page search", () => {
  const bundle=sourceBootstrapFixture();
  const root=render(React.createElement(ExplorePage,{bundle,state:normalizeViewState("search",{}) as any,
    graphReady:false,onNavigate:navigate,onOpenNode:navigate,onRequestFullGraph:navigate,onOpenGlossary:navigate}));
  assert.equal(root.querySelectorAll('h1').length,1);
  assert.equal(root.querySelector('h1')!.textContent,'Library');
  assert.equal(root.querySelectorAll('form.workspace-search input[type="search"]').length,1);
  const directory=root.querySelector('nav[aria-label="Publications"]')!;
  assert.ok(directory);
  for(const catalog of bundle.runtime.getCatalogs())assert.ok(directory.querySelector(`a[data-publication-card="${catalog.id}"]`),catalog.id);
  const ids=directory.querySelectorAll('[id]').map(item=>item.id);
  assert.equal(new Set(ids).size,ids.length);
  assert.ok(root.querySelector('nav[aria-label="Library categories"]'));
  const stig = directory.querySelector('[data-publication-card="disa-stig"]')!;
  assert.equal(stig.getAttribute("aria-label"), stig.querySelector("strong")!.textContent);
  assert.equal(stig.getAttribute("title"), "DISA Public STIG Library");
});

test("LibraryEntrance exposes the actual CISA publisher reference for a typed CPG query", () => {
  const previous = globalThis.__LIBRARY_REFERENCE_DESTINATIONS__;
  const disposition = read('../../data/resource-ecosystem-disposition.json').candidates.find((item: any) => item.candidate === 'CISA Cross-Sector Cybersecurity Performance Goals (CPGs)');
  try {
    globalThis.__LIBRARY_REFERENCE_DESTINATIONS__ = [{ name: disposition.candidate, href: disposition.canonicalUrl }];
    const root = render(React.createElement(LibraryEntrance, { catalogs: [], projection: null, category: '', hidden: true,
      state: normalizeViewState('search', { query: 'CISA CPG' }) as any, references: [], onNavigate: navigate }));
    const link = root.querySelector('nav[aria-label="Matching references"] a')!;
    assert.equal(link.getAttribute('href'), disposition.canonicalUrl);
    assert.match(link.textContent, /Publisher website/);
    assert.ok(link.hasAttribute('data-route-return-focus'));
    assert.equal(root.querySelectorAll('.library-constellation').length, 0);
    assert.equal(root.querySelectorAll('a[href*="/record/cisa-cpg/"]').length, 0);
  } finally { globalThis.__LIBRARY_REFERENCE_DESTINATIONS__ = previous; }
});

test("SourcesPage derives all register-view counts from the actual same register", () => {
  const root = render(React.createElement(SourcesPage, { bundle: sourceBootstrapFixture(),
    state: normalizeViewState('sources', {}) as any, onNavigate: navigate }));
  const buttons = root.querySelectorAll('nav[aria-label="Source register views"] button');
  assert.equal(buttons.length, 3);
  const values = buttons.map(button => Number(button.querySelector('small')!.textContent.replaceAll(',', '')));
  assert.ok(values.every(value => Number.isSafeInteger(value) && value >= 0));
  assert.ok(values[0] > 0);
  assert.equal(values[0], values[1] + values[2]);
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');
});

test("WorkspaceTemplate puts direct browsing before optional controls without reserving a sidebar", () => {
  for (const advancedMode of ["hidden", "disclosure"] as const) {
    const root = render(React.createElement(WorkspaceTemplate, {
      title: "Resources", purpose: "Find tools, official sites and practitioner communities.",
      queryDraft: "", resultCountLabel: "Resources", resultsId: "direct-results", searchLabel: "Search Resources",
      searchPlaceholder: "ID, title or technology", facetLabel: "Resource filters", showResultBar: true,
      sortLabel: "Sort resources", sortOptions: [{label: "Name", value: "name"}], sortValue: "name",
      onClearQuery: navigate, onQueryDraftChange: navigate, onSearch: navigate, onSortChange: navigate,
      advancedMode, entrance: React.createElement("nav", {id: "direct-categories"}, "Resource categories"),
      secondaryControls: React.createElement("button", {type: "button", id: "group-results"}, "Group by publication"),
      activeFilters: React.createElement("button", {type: "button", id: "active-choice"}, "Remove selected filter"),
      renderFacets: () => React.createElement("p", null, "Type and owner"),
      children: React.createElement("a", {href: "#/resources/tool-disa-stig-viewer"}, "STIG Viewer")
    }));
    const markup = root.toString();
    assert.equal(root.querySelectorAll("h1").length, 1);
    assert.equal(root.querySelectorAll(".workspace-facet-rail").length, 0);
    assert.equal(root.querySelectorAll('form[role="search"] button.workspace-mobile-filter-button[aria-label="Filters"]').length, 1);
    assert.ok(root.querySelector('form[role="search"] button[aria-label="Filters"]'), "advanced filters remain reachable beside search before a query");
    assert.ok(markup.indexOf('role="search"') < markup.indexOf('id="direct-categories"'));
    assert.ok(markup.indexOf('id="direct-categories"') < markup.indexOf('id="direct-results"'));
    assert.ok(root.querySelector('a[href="#/resources/tool-disa-stig-viewer"]'));
    const options = root.querySelector("details.workspace-advanced-controls");
    if (advancedMode === "hidden") assert.equal(options, null);
    else {
      assert.ok(options);
      assert.equal(options.hasAttribute("open"), false);
      assert.equal(options.querySelector("summary")!.textContent, "Sort, filter or compare");
      assert.ok(options.querySelector("#group-results"));
      assert.equal(options.querySelector("#active-choice"), null);
      assert.ok(root.querySelector("#active-choice"));
      assert.equal(root.querySelector("#direct-results #group-results"), null);
      assert.ok(markup.indexOf('id="direct-categories"') < markup.indexOf('class="workspace-advanced-controls"'));
    }
  }
});

test("ObjectDetailPage puts technical source text before facts and supplies exact-context resources", () => {
  // Deliberately small synthetic publisher fixture tests layout, not any real publisher claim.
  const id="disa-stig:fixture-rule";
  const source={id:"fixture-stig",title:"Fixture security guide",owner:"Fixture publisher",catalog_browse_url:"https://example.org/guide"};
  const metadata={catalog_id:"disa-stig",item_id:"fixture-rule",publisher_item_id:"fixture-rule",title:"Fixture technical requirement",description:"Fixture rationale.",check_text:"Check fixture state.\n  preserve indentation",fix_text:"Set fixture state.",severity:"high",rule_id:"fixture-rule-id",family:"fixture-benchmark",benchmark_title:"Fixture benchmark",benchmark_version:"V1R1"};
  const node={id,node_type:"stig_rule",source_id:source.id,metadata};
  const catalog={id:"disa-stig",name:"DISA STIG"};
  const document={id,catalog_id:catalog.id,item_id:metadata.item_id,source_id:source.id,object_type:"stig_rule",title:metadata.title,description:metadata.description};
  const runtime=createFederalGraphRuntime({nodes:[node],sources:[source],catalogs:[catalog],edges:[],evidence:[],findings:[],librarySearch:{documents:[document]}});
  const membership=mergeResourceMembership(dataset.resources,registry);
  const root=render(React.createElement(ObjectDetailPage,{bundle:{runtime,catalogSummaries:[catalog],commonsSearchIndex:{documents:membership.resources}} as any,state:normalizeViewState("library-detail",{node:id}) as any,onNavigate:navigate,onOpenGlossary:navigate,onOpenNode:navigate}));
  const main=root.querySelector("article.record-template-main")!;
  assert.ok(main.querySelector('[data-source-field="check_text"]'));
  assert.ok(main.querySelector('[data-source-field="fix_text"]'));
  assert.equal(main.querySelectorAll("#section-overview").length,0);
  assert.equal(root.querySelectorAll("header .record-discovery-tags").length,0);
  assert.match(root.querySelector("aside.record-template-sidebar")!.textContent,/Overview/);
  assert.ok(root.querySelector('[data-context-resource-id="tool-disa-stig-viewer"]'));
  assert.equal(root.querySelectorAll(".record-title-actions > a").length,1);
  // This isolated fixture has no children or evidenced connections. The
  // action policy keeps its share action usable without inventing comparisons.
  const menu=root.querySelector("details.record-actions-menu");
  assert.equal(menu,null);
  assert.ok(root.querySelector(".record-title-actions")!.querySelectorAll("button").some(button=>button.textContent==='Copy link'));
  const facts=root.querySelector('#section-overview');
  assert.ok(facts);
  assert.ok(root.toString().indexOf('data-source-field="check_text"') < root.toString().indexOf(facts.toString()));
  const breadcrumb=render(React.createElement(CanonicalBreadcrumb,{bundle:{runtime,catalogSummaries:[catalog]} as any,nodeId:id,recordLabel:"fixture-rule",currentLabelHidden:true,publication:{view:"catalog-detail",patch:{catalog:"disa-stig"}},onNavigate:navigate}));
  assert.ok(breadcrumb.querySelector('[aria-current="page"]')!.classList.contains("visually-hidden"));
  assert.match(breadcrumb.querySelector('[data-canonical-breadcrumb]')!.getAttribute("data-canonical-breadcrumb")!,/fixture-rule/);
  const context=render(React.createElement(OrbitalContextBar,{state:normalizeViewState("library-detail",{node:id}),entityName:metadata.title,onNavigate:navigate}));
  assert.equal(context.querySelectorAll('[aria-label="Page context"]').length,0);
});

test("CommonsDetailPage shows the observed CIO access failure without a retirement claim", () => {
  const observations=read("../../data/resource-ecosystem-disposition.json").accessObservations;
  const root=render(React.createElement(CommonsDetailPage,{bundle:{commonsDataset:dataset,commonsSearchIndex:{documents:applyResourceAccessObservations(dataset.resources,observations)}} as any,viewState:normalizeViewState("commons-detail",{id:"portal-dod-cio-library"}) as any,onNavigate:navigate}));
  assert.match(root.querySelector(".resource-detail-warning")!.textContent,/Access Denied \(HTTP 403\)/);
  assert.equal(root.querySelector("a.resource-primary-link")!.getAttribute("href"),"https://dowcio.war.gov/Library/");
  assert.doesNotMatch(root.querySelector(".resource-detail-hero")!.textContent,/Retired|Verified on/);
});

test("CatalogDetailPage reserves visible resource space only for explicit publication coverage", () => {
  const membership=mergeResourceMembership(dataset.resources,registry);
  const bundle={...sourceBootstrapFixture(),commonsSearchIndex:{documents:membership.resources}};
  const root=render(React.createElement(CatalogDetailPage,{bundle,state:normalizeViewState("catalog-detail",{catalog:"nist-800-53"}) as any,onNavigate:navigate,onOpenNode:navigate}));
  assert.equal(root.querySelectorAll('aside[aria-label="Related resources"]').length,1);
  assert.ok(root.querySelector('[data-context-resource-id="community-reddit-nistcontrols"]'));
  assert.match(root.querySelector(".catalog-reading-layout")!.classNames,/grid/);
  const unrelated=render(React.createElement(CatalogDetailPage,{bundle,state:normalizeViewState("catalog-detail",{catalog:"nist-iot-cybersecurity"}) as any,onNavigate:navigate,onOpenNode:navigate}));
  assert.equal(unrelated.querySelectorAll('aside[aria-label="Related resources"]').length,0);
  assert.doesNotMatch(unrelated.querySelector(".catalog-reading-layout")!.classNames,/grid/);
  assert.equal(unrelated.querySelectorAll("h1").length,1);
});

test("JourneyPanels assessment handoff opens the exact reviewed resource scope",()=>{
 const journey=JOURNEYS.find(item=>item.id==='assessment')!;
 const model={publicationById:new Map(),routeByKey:new Map(),alias:(id:string)=>id} as any;
 const root=render(React.createElement(JourneyCard,{journey,model,policy:()=>null,onNavigate:navigate,onPublication:navigate,onRecord:navigate}));
 for(const resource of journey.resources) assert.ok(root.querySelectorAll('a').some(link=>link.getAttribute('href')==='#/resources/'+resource.id));
 const scoped=root.querySelectorAll('a').find(link=>link.textContent==='View assessment resources')!;
 assert.equal(new URLSearchParams(scoped.getAttribute('href')!.split('?')[1]).get('context'),'task:assessment');
 assert.equal(root.querySelectorAll('[role="dialog"]').length,0);
});

test("SourcesPage search exposes missing recorded files without promoting them to publications",()=>{
 const artifacts=read('../../data/official-artifact-registry.json');
 const artifact=artifacts.artifacts.find((row:any)=>row.artifact_id==='dcsa-mobility-system-plan-2020');
 const bundle={...sourceBootstrapFixture(),officialArtifactRegistry:artifacts};
 const root=render(React.createElement(SourcesPage,{bundle,state:normalizeViewState('sources',{query:artifact.title}) as any,onNavigate:navigate}));
 const row=root.querySelector('[data-supporting-source-id="registry-artifact:'+artifact.artifact_id+'"]')!;
 assert.ok(row);
 assert.ok(row.querySelectorAll('a').some(link=>link.getAttribute('href')===artifact.download_url));
 assert.match(row.textContent,/Retrieved/);
 assert.doesNotMatch(row.textContent,/Checked|Verified/);
 assert.equal(root.querySelectorAll('.source-register-row').length,0);
 assert.ok(root.querySelector('#supporting-source-inventory')!.hasAttribute('open'));
});

test("SourcesPage distinguishes unavailable linked-file data from a valid empty inventory",()=>{
 const root=render(React.createElement(SourcesPage,{bundle:{...sourceBootstrapFixture(),sourceFilesStatus:"unavailable"},state:normalizeViewState('sources',{query:'Mobility System Plan'}) as any,onNavigate:navigate}));
 assert.match(root.querySelector('[role="alert"]')!.textContent,/linked-file registry could not load/);
 assert.ok(root.querySelectorAll('button').some(button=>button.textContent==='Reload Sources'));
 assert.equal(root.querySelectorAll('[data-supporting-source-id^="registry-artifact:"]').length,0);
});


test("PulsePointerLink exposes only exact same-event native destinations", () => {
  const pointer = { id: "posted-test", date: "2026-11-30", title: "Publisher posting" };
  const index = { schema_version: "1.0", bySource: { "disa-stig-library": pointer }, byFile: {}, byBenchmark: {} };
  const link = render(React.createElement(PulsePointerLink, { index, scope: { sourceId: "disa-stig-library" }, label: "Latest in Pulse", onNavigate: navigate })).querySelector("a")!;
  assert.equal(link.getAttribute("href"), "#/pulse?event=posted-test");
  assert.equal(link.getAttribute("data-pulse-event"), pointer.id);
  assert.equal(link.getAttribute("id"), "pulse-pointer-source-disa-stig-library");
  assert.ok(link.hasAttribute("data-route-return-focus"));
  assert.equal(link.getAttribute("title"), pointer.title);
  assert.match(link.textContent, /Latest in Pulse/);
  assert.equal(render(React.createElement(PulsePointerLink, { index, scope: { sourceId: "isoo-cui" }, label: "Latest in Pulse", onNavigate: navigate })).querySelector("a"), null);
});


test("RecordPublishedText gives each real CCI-000185 citation its own edition and purpose", () => {
  const record = read('../../data/ccis.json').records.find((row: any) => row.id === 'CCI-000185');
  const root = render(React.createElement(RecordPublishedText, { sections: [{ field: 'references', title: 'Publisher References', kind: 'references' }] as any,
    metadata: { references: record.references }, onNavigate: navigate, hasRecord: (id: string) => id === 'nist-800-53:IA-5.2' }));
  const entries = root.querySelectorAll('li');
  assert.equal(entries.length, 4);
  for (const [position, reference] of record.references.entries()) {
    const entry = entries[position];
    assert.ok(entry.textContent.includes(reference.title));
    assert.ok(entry.textContent.includes(reference.index));
    assert.ok(entry.textContent.includes('Version ' + reference.version));
    assert.equal(entry.getAttribute('data-publisher-location'), reference.location);
    assert.match(entry.textContent, reference.title.includes('53A') ? /Assessment procedure/ : /Control requirement/);
  }
  assert.equal(entries[3].querySelector('a')!.getAttribute('href'), '#/record/nist-800-53/IA-5.2');
  assert.deepEqual(entries.slice(0, 3).map(entry => entry.querySelector('a')!.getAttribute('href')), [
    'https://csrc.nist.gov/pubs/sp/800/53/r3/upd3/final', 'https://csrc.nist.gov/pubs/sp/800/53/a/r1/final', 'https://csrc.nist.gov/pubs/sp/800/53/r4/upd3/final']);
});


test("ObjectDetailPage passes retained-record availability into the real CCI citation renderer", () => {
  const raw = read('../../data/ccis.json').records.find((row: any) => row.id === 'CCI-000185');
  const mapping = read('../../maps/cci-to-800-53.json').relationships.find((row: any) => row.source_id === raw.id);
  assert.equal(mapping.target_id, 'IA-5.2');
  const id = 'disa-cci:' + raw.id;
  const source = { id: raw.source.key, title: 'CCI List', owner: 'DISA' };
  const metadata = { ...raw, catalog_id: 'disa-cci', item_id: raw.id };
  const node = { id, node_type: 'requirement', source_id: source.id, metadata };
  const target = { id: 'nist-800-53:' + mapping.target_id, node_type: 'control', metadata: { catalog_id: 'nist-800-53', item_id: mapping.target_id } };
  const catalog = { id: 'disa-cci', name: 'DISA CCI' };
  const document = { id, catalog_id: catalog.id, item_id: raw.id, source_id: source.id, object_type: 'requirement', title: raw.id, description: raw.description };
  const runtime = createFederalGraphRuntime({ nodes: [node, target], sources: [source], catalogs: [catalog], edges: [], evidence: [], findings: [], librarySearch: { documents: [document] } });
  const root = render(React.createElement(ObjectDetailPage, { bundle: { runtime, catalogSummaries: [catalog] } as any,
    state: normalizeViewState('library-detail', { node: id }) as any, onNavigate: navigate, onOpenGlossary: navigate, onOpenNode: navigate }));
  const references = root.querySelector('[data-source-field="references"]')!;
  assert.ok(references);
  assert.equal(references.querySelectorAll('li').length, 4);
  assert.equal(references.querySelectorAll('a[href="#/record/nist-800-53/IA-5.2"]').length, 1);
  assert.match(references.textContent, /Assessment procedure/);
  assert.match(references.textContent, /Control requirement/);
});

test("ConnectionList renders one clear heading and its native return without a redundant overline", () => {
  const root = render(React.createElement(ConnectionList, { mapCount: null, nodeId: "nist-800-53:AC-2", label: "AC-2", type: "",
    onType: navigate, onBack: navigate, onOpenNode: navigate }));
  assert.equal(root.querySelector('h2')!.textContent, "All connections · AC-2");
  assert.equal(root.querySelector('button')!.textContent, "Back to the map");
  assert.equal(root.querySelector('.atl-eyebrow'), null);
  assert.equal(root.querySelector('section')!.getAttribute('aria-labelledby'), "atl-conn-h");
});

test("PublicationOverview keeps the exact source destination visible before opening publication details", () => {
  const bundle = sourceBootstrapFixture();
  const catalog = bundle.catalogSummaries.find((item: any) => item.id === "nist-800-53");
  assert.ok(catalog);
  const source = bundle.runtime.getSource(catalog.source_id);
  assert.ok(source);
  const trust = publicationTrustFor({ source, catalogId: catalog.id });
  const root = render(React.createElement(PublicationOverview, { bundle, catalog, trust, records: [], recordLabel: "controls",
    tierCount: 0, tierLabelPlural: "families", catalogAtlasTagIds: [], onNavigate: navigate }));
  const direct = root.querySelector(".catalog-source-actions a.catalog-source-details")!;
  assert.ok(direct);
  assert.equal(direct.textContent.trim(), "Source details");
  assert.equal(new URLSearchParams(direct.getAttribute("href")!.split("?")[1]).get("source"), source.id);
  assert.equal(root.querySelectorAll(".catalog-source-details").length, 1);
  assert.equal(root.querySelectorAll("[role=dialog]").length, 0);
  assert.equal(root.querySelector('button[aria-label="About this publication"]')?.textContent, 'About');
  assert.equal(root.querySelector('header')!.hasAttribute('data-publication-composite'), false);
  const compositeCatalog = bundle.catalogSummaries.find((item: any) => item.id === 'nist-zt')!;
  const compositeRecords = readDestinationNodes('nist-zt', node => node.metadata?.catalog_id === 'nist-zt'
    && isBrowsableRecord(node))
    .map(node => ({ source_id: node.source_id }));
  const compositeTrust = publicationTrustFor({ source: bundle.runtime.getSource(compositeCatalog.source_id), catalogId: compositeCatalog.id });
  const composite = render(React.createElement(PublicationOverview, { bundle, catalog: compositeCatalog, trust: compositeTrust,
    records: compositeRecords, recordLabel: 'principles, components, and builds', tierCount: 0, tierLabelPlural: 'sections', catalogAtlasTagIds: [], onNavigate: navigate }));
  assert.equal(composite.querySelector('header')!.getAttribute('data-publication-composite'), 'true');
  assert.equal(composite.querySelectorAll('.catalog-source-link').length, 3);
  assert.ok(composite.querySelector('.catalog-synopsis'));
  const collectionDetails = composite.querySelector('.catalog-source-details')!;
  assert.equal(collectionDetails.textContent.trim(), 'SP 800-207 source details');
  assert.equal(new URLSearchParams(collectionDetails.getAttribute('href')!.split('?')[1]).get('source'), 'nist-sp-800-207');
  const collectionPage = render(React.createElement(CatalogDetailPage, { bundle,
    state: normalizeViewState('catalog-detail', { catalog: 'nist-zt' }) as any, onNavigate: navigate, onOpenNode: navigate }));
  assert.ok(collectionPage.querySelector('[aria-label="Filter NIST zero trust architecture and implementations Principles, components, and builds"]'));
  assert.ok(collectionPage.querySelector('input[aria-label^="Search NIST zero trust architecture and implementations"]'));
});

test("CheckboxFacet preserves a selected native checkbox and its accessible text", () => {
  const root = render(React.createElement(CheckboxFacet, { label: "Type", value: "tool",
    options: [{ value: "tool", label: "Tool", textLabel: "Tool" }, { value: "community", label: "Community", textLabel: "Community" }], onChange: navigate }));
  assert.ok(root.querySelector('input[type="checkbox"][checked]'));
  assert.equal(root.querySelectorAll('input[type="checkbox"][checked]').length, 1);
  assert.equal(root.querySelector('details')!.hasAttribute("open"), true);
  assert.equal(root.querySelector('summary .workspace-facet-group__selection')!.textContent, "Tool");
  assert.equal(root.querySelectorAll('label').length, 2);
});

test("ComparePage gives completed framework results a pair-specific accessible region", () => {
  const bundle = sourceBootstrapFixture();
  // A completed empty comparison fixture tests the region identity without
  // inventing a publisher relationship. The browser suite scans actual rows.
  bundle.comparisonStatus = "ready";
  const state = normalizeViewState("matrix", {}) as Extract<ReturnType<typeof normalizeViewState>, { view: "matrix" }>;
  const root = render(React.createElement(ComparePage, { bundle, state, onNavigate: navigate, onOpenNode: navigate }));
  const results = root.querySelector("section#compare-results")!;
  assert.ok(results);
  assert.equal(results.getAttribute("aria-label"), "SP 800-171 Rev. 3 compared with SP 800-53 Rev. 5");
  assert.equal(root.querySelectorAll("h1").length, 1);
  assert.equal(root.querySelectorAll(".compare-pair-selectors select").length, 2);
});

test("RecordPreview does not read browser storage before the reader asks to open a preview", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let accessAttempts = 0;
  try {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() {
      accessAttempts += 1;
      throw new Error("Storage is unavailable in this rendering fixture");
    } });
    const root = render(React.createElement(RecordPreview, { id: "nist-800-53:AC-2", name: "AC-2",
      publication: "SP 800-53 Rev. 5", title: "Account Management", summary: "", connections: "", onNavigate: navigate }));
    assert.equal(accessAttempts, 0);
    const trigger = root.querySelector('button[aria-label="Preview AC-2 in SP 800-53 Rev. 5"]')!;
    assert.ok(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.ok(trigger.hasAttribute('data-route-return-focus'));
    assert.equal(trigger.id, `record-preview-${encodeURIComponent('nist-800-53:AC-2')}`);
    assert.equal(root.querySelectorAll('[role="alert"]').length, 0);
    assert.doesNotMatch(root.textContent, /No records saved yet|Remove from saved/);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("ComparePage separates a specific-item publication name from its explanatory hint", () => {
  const state = normalizeViewState("matrix", { crosswalk: "relationships", intent: "item-mapping", source: "", target: "", items: "" }) as any;
  const root = render(React.createElement(ComparePage, { bundle: sourceBootstrapFixture(), state, onNavigate: navigate, onOpenNode: navigate }));
  const publication = root.querySelector('input[aria-label="Publication"]')!;
  assert.ok(publication);
  assert.equal(publication.getAttribute("type"), "search");
  const hintId = publication.getAttribute("aria-describedby")!;
  assert.ok(hintId);
  assert.match(root.querySelector(`[id=${JSON.stringify(hintId)}]`)!.textContent, /publications are connected by.*crosswalks/);
  assert.ok(root.querySelector(`[id=${JSON.stringify(publication.getAttribute("list"))}]`)!.querySelectorAll("option").length > 0);
  assert.equal(root.querySelectorAll('[role="tab"][aria-selected="true"]').length, 1);
});


test("FedRAMP historical deep links render exact old text and source while current browse omits them", () => {
  const retained=loadSourceRegistry(read('../../data/source-registry.json'));
  const bytes=readFileSync(new URL('../fixtures/fedramp/cr26-v33.json',import.meta.url));
  const history=read('../../data/curated/fedramp-transition-mappings.json').historical_rules;
  const document=buildFedramp2026FromBytes(bytes,{publisher_inventory:{source_sha256:history.current.sha256,source_byte_length:history.current.byte_length}});
  const projected=buildNodes(retained,{catalogs:[['fedramp-2026-catalog.json','fedramp-2026','fedramp-2026-rules','rule']],readCatalog:()=>document});
  const source={...retained.byId.get('fedramp-2026-rules'),id:'fedramp-2026-rules',title:'FedRAMP',version:'33',last_checked:'2026-12-23'};
  const catalog={id:'fedramp-2026',name:'FedRAMP',source_id:source.id};
  const search=buildLibrarySearch({nodes:projected.nodes,sources:[source],edges:[]});
  const runtime=createFederalGraphRuntime({nodes:projected.nodes,sources:[source],catalogs:[catalog],edges:[],evidence:[],findings:[],librarySearch:search});
  const bundle={runtime,catalogSummaries:[catalog]} as any;
  const historical=projected.nodes.filter((node:any)=>node.lifecycle_status==='historical');
  assert.equal(historical.length,5);
  for(const node of historical){
    const root=render(React.createElement(ObjectDetailPage,{bundle,state:normalizeViewState('library-detail',{node:node.id}) as any,onNavigate:navigate,onOpenGlossary:navigate,onOpenNode:navigate}));
    assert.match(root.textContent,/Historical/i);
    assert.ok(root.querySelectorAll('a').some(link=>link.getAttribute('href')===node.metadata.historical_source.url));
    assert.ok(root.textContent.includes(node.metadata.title));
    assert.ok(root.textContent.includes(node.metadata.description.slice(0,30)));
    assert.ok(!root.textContent.includes('December 23, 2026'));
  }
  const root=render(React.createElement(CatalogDetailPage,{bundle,state:normalizeViewState('catalog-detail',{catalog:catalog.id,browseAll:'true'}) as any,onNavigate:navigate,onOpenNode:navigate}));
  for(const node of historical) assert.equal(root.querySelectorAll('a').some(link=>link.getAttribute('href')===`#/record/fedramp-2026/${node.metadata.item_id}`),false);
});


test("SourcesPage renders a direct archived overlay action under its real parent publication", () => {
  const registry = read("../../data/source-registry.json");
  const sources = loadSourceRegistry(registry).sources;
  const bundle = sourceBootstrapFixture();
  bundle.runtime = createFederalGraphRuntime({ catalogs: bundle.runtime.getCatalogs(), sources,
    nodes: [], edges: [], evidence: [], findings: [] });
  const root = render(React.createElement(SourcesPage, { bundle,
    state: normalizeViewState("sources", { source: "dod-zt-overlays-2024" }) as any, onNavigate: navigate }));
  const original = registry.artifacts.find((row: any) => row.id === "artifact-dod-zt-overlays-2024");
  const archive = original.metadata.source_recovery.archival_corroboration.url;
  const action = root.querySelectorAll("a").find(link => link.getAttribute("href") === archive && /Open archived copy \(PDF\)/.test(link.textContent));
  assert.ok(action, "the historical crosswalk needs its own explicit archival action");
  assert.match(root.textContent, /Original publisher file unavailable/);
  assert.equal(root.querySelectorAll("a").filter(link => link.getAttribute("href") === original.artifact_url).length, 0);
  assert.equal(action.getAttribute("target"), "_blank");
});


test("baseline evidence and Atlas evidence label the real overlay archive without claiming an official download", () => {
  const source = read("../../data/source-registry.json").publications.find((row: any) => row.id === "dod-zt-overlays-2024");
  const archive = source.metadata.source_recovery.archival_corroboration.url;
  const node = { id: "nist-800-53:AC-2", metadata: { item_id: "AC-2", title: "Account Management" } };
  const refs = [{ source_id: source.id }];
  const bundle = { comparisonStatus: "ready", comparisonBaselines: {
    a: { publication: "Fixture A", name: "A" }, b: { publication: "Fixture B", name: "B" },
  }, runtime: { getSource: () => source, buildBaselineComparison: () => ({ baseline_a: {}, baseline_b: {},
    only_a: [], only_b: [], shared: [{ control_node: node, source_refs: refs }] }) } } as any;
  const baseline = render(React.createElement(BaselineComparison, { bundle,
    state: normalizeViewState("matrix", { intent: "baselines", source: "a", target: "b", compareRun: "true" }) as any,
    onNavigate: navigate, onOpenNode: navigate }));
  const baselineLink = baseline.querySelectorAll("a").find(link => link.getAttribute("href") === archive)!;
  assert.ok(baselineLink);
  assert.match(baselineLink.textContent, /archived copy \(PDF\)/);
  assert.doesNotMatch(baselineLink.textContent, /official source/);
  const evidence = render(React.createElement(EvidenceCard, { records: new Map(), getSource: () => source,
    onNavigate: navigate, edge: { source_node_id: "fixture:a", target_node_id: "fixture:b", relationship_type: "references",
      source_refs: refs } as any }));
  const evidenceLink = evidence.querySelectorAll("a").find(link => link.getAttribute("href") === archive)!;
  assert.ok(evidenceLink);
  assert.match(evidenceLink.textContent, /Open archived copy \(PDF\)/);
  assert.doesNotMatch(evidenceLink.textContent, /official source/);
});


test("DoD AI opens the current reference toolkit while retaining the original issuer citation", () => {
  const loaded = loadSourceRegistry(read("../../data/source-registry.json"));
  const catalogs = read("../../data/generated/catalog-bootstrap.json").catalog_bootstrap.catalogs;
  const publication = buildPublicationRegister(loaded.sources, catalogs).find((row) => row.id === "dod-rai-toolkit")!;
  const reference = publication.sourceMaterials.reference.find((item) => item.id === "artifact-dod-rai-toolkit")!;
  assert.equal(reference.role, "reference");
  assert.equal(reference.isHistorical, false);
  const root = parse(renderToStaticMarkup(React.createElement(PublicationInspectorContent, {
    publication, heading: React.createElement("h1", null, "DoD AI"), onNavigate: navigate, policyNameFor: (id: string) => id,
  })));
  const primary = root.querySelector(".source-inspector-official-link")!;
  assert.equal(primary.getAttribute("href"), reference.url);
  assert.ok(primary.textContent.includes("Open AI Assurance Toolkit"));
  assert.ok(!primary.textContent.toLowerCase().includes("official"));
  assert.ok(publication.trust.official.url?.includes("ai.mil"));
  const historical = [...publication.sourceMaterials.primary, ...publication.sourceMaterials.supplemental]
    .find((item) => item.id === "artifact-ai-mil-responsible-ai")!;
  assert.equal(historical.isHistorical, true);
  assert.equal(historical.url, null);
  assert.equal(historical.archivalUrl, undefined);
  assert.ok(root.textContent.includes("Reference only"));
});

test("all 45 withdrawal notices survive native projection and render their exact destinations", () => {
  const fixture = JSON.parse(readFileSync("tests/fixtures/oscal/nist-rev3-withdrawals.json", "utf8"));
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  for (const [edition, parseCatalog] of [["171", parse800171Catalog], ["172", parse800172Catalog]] as const) {
    const catalog = `nist-800-${edition}`;
    const sourceKey = edition === "171" ? "nist-oscal" : "nist-800-172-rev3";
    const document = parseCatalog({ catalog: fixture[edition].catalog }, sourceKey);
    const projected = buildNodes(registry, { catalogs: [[`requirements-800-${edition}.json`, catalog, sourceKey, "requirement"]], readCatalog: () => document });
    assert.equal(projected.findings.length, 0);
    const nodes = projected.nodes.filter((node: any) => node.node_type === "requirement");
    assert.equal(nodes.length, edition === "171" ? 33 : 12);
    for (const node of nodes) {
      assert.equal(node.lifecycle_status, "withdrawn");
      const contract = recordPresentationContract(catalog, "requirement");
      assert.deepEqual(missingRequiredRecordFields(contract, node.metadata), []);
      const markup = renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata, hasRecord: (id: string) => [...nist171.records.map((record: any) => `nist-800-171:${record.id}`), ...nist172.records.map((record: any) => `nist-800-172:${record.id}`)].includes(id) }));
      assert.ok(markup.includes("NIST lists this requirement as withdrawn."));
      for (const reference of node.metadata.publisher_withdrawal.references) {
        if (reference.target_id) assert.ok(markup.includes(`#/record/${catalog}/${reference.target_id}`));
        for (const url of reference.locations || []) assert.ok(markup.includes(url.replaceAll("&", "&amp;")));
      }
    }
    assert.deepEqual(missingRequiredRecordFields(recordPresentationContract(catalog, "requirement"), { description: "" }), ["description"]);
  }
});


test('AI RMF, SSDF and Zero Trust retain separate guidance sections without repeating normative text', () => {
  const documents: Record<string, any> = { 'ai-rmf.json': aiRmfCatalog, 'ssdf.json': ssdfCatalog, 'dod-zt.json': dodZtCatalog };
  const catalogs = CATALOGS.filter(([file]: string[]) => documents[file]);
  const native = buildNodes(loadSourceRegistry(read('../../data/source-registry.json')), { catalogs, readCatalog: (path: string) => documents[path.split(/[\\/]/).at(-1)!] });
  assert.deepEqual(native.findings, []);
  assert.doesNotThrow(() => validateRecordPresentation(native.nodes));
  const renderNode = (node: any) => {
    const contract = recordPresentationContract(node.metadata.catalog_id, node.node_type);
    return parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata, onNavigate: () => {} })));
  };
  for (const record of aiRmfCatalog.records) {
    const node = native.nodes.find((entry: any) => entry.id === `nist-ai-rmf:${record.id}`)!;
    const root = renderNode(node);
    for (const field of ['background', 'suggested_actions', 'documentation_prompts', 'published_references']) assert.ok(root.querySelector(`[data-source-field="${field}"]`), `${record.id}: ${field}`);
    assert.equal(root.querySelectorAll('[data-source-field="description"]').length, 1);
    assert.ok(!root.textContent.includes('###'));
  }
  const governance = renderNode(native.nodes.find((node: any) => node.id === 'nist-ai-rmf:GOVERN 2.2'));
  assert.ok(governance.querySelector('a[href="#/record/nist-ai-rmf/MAP%203.4"]'));
  assert.ok(governance.querySelector('a[href="#/record/nist-ai-rmf/MAP%203.5"]'));
  assert.ok(!governance.textContent.includes('[MAP 3.4]()'));
  const map = renderNode(native.nodes.find((node: any) => node.id === 'nist-ai-rmf:MAP 3.4'));
  assert.ok(map.querySelectorAll('a').some((anchor) => anchor.getAttribute('href') === 'https://www.arlis.umd.edu/sites/default/files/2022-03/No_AI_In_Teams_FinalReport%20(1).pdf'));
  for (const record of ssdfCatalog.records) {
    const node = native.nodes.find((entry: any) => entry.id === `nist-ssdf:${record.id}`)!;
    const root = renderNode(node);
    assert.equal(root.querySelectorAll('[data-source-field="implementation_examples"] li').length, record.metadata.implementation_examples.length);
    for (const reference of record.metadata.informative_references) assert.ok(root.textContent.includes(reference.citation));
    assert.ok(root.textContent.includes('Practice context'));
    assert.equal(root.querySelector('[data-source-field="description"]')!.textContent.includes(record.metadata.implementation_examples[0]), false);
  }
  for (const activity of dodZtActivities.records) {
    const node = native.nodes.find((entry: any) => entry.id === `dod-zt:ACT-${activity.id.replace(/\./g, '-')}`)!;
    const root = renderNode(node);
    const body = root.querySelector('[data-source-field="description"]')!;
    assert.ok(body.textContent.includes(activity.description));
    assert.equal(body.textContent.includes(activity.outcomes), false);
    assert.equal(root.querySelectorAll('[data-source-field="outcomes"]').length, 1);
    assert.equal(root.querySelectorAll('[data-source-field="end_state"]').length, activity.end_state ? 1 : 0);
  }
});

test('CISA goals and FIPS 199 provide complete native guidance with explicit voluntary and categorization scope', () => {
  const documents: Record<string, any> = { 'cisa-cpg.json': cisaGoalsCatalog, 'fips-199.json': fips199Catalog };
  const native = buildNodes(loadSourceRegistry(read('../../data/source-registry.json')), { catalogs: CATALOGS.filter(([file]: string[]) => documents[file]), readCatalog: (path: string) => documents[path.split(/[\\/]/).at(-1)!] });
  assert.deepEqual(native.findings, []);
  assert.doesNotThrow(() => validateRecordPresentation(native.nodes));
  for (const goal of cisaGoals.goals) {
    const node = native.nodes.find((entry: any) => entry.id === `cisa-cpg:${goal.id}`)!;
    const contract = recordPresentationContract('cisa-cpg', 'requirement');
    const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata })));
    assert.ok(root.textContent.includes('voluntary and not comprehensive'));
    for (const section of goal.sections) for (const item of section.items) assert.ok(root.textContent.includes(item), `${goal.id}: ${section.heading}`);
    assert.ok(root.querySelectorAll('a').some((anchor) => anchor.getAttribute('href') === `${cisaGoals.source.url}#${goal.anchor}`));
  }
  for (const level of ['LOW', 'MODERATE', 'HIGH']) {
    const node = native.nodes.find((entry: any) => entry.id === `fips-199:FIPS-199-${level}`)!;
    const contract = recordPresentationContract('fips-199', 'impact_category');
    const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata })));
    for (const cell of Object.values(fips199Publication.cells)) assert.ok(root.textContent.includes(cell[level as 'LOW' | 'MODERATE' | 'HIGH']));
    assert.ok(root.textContent.includes(fips199Publication.system.aggregation));
    assert.ok(root.textContent.includes(fips199Publication.system.minimum));
    assert.ok(root.textContent.includes(fips199Publication.system.example_4));
  }
});

test('DoD AI practical examples, Mobile bibliography and NIST clarifications survive the native reader', () => {
  const documents: Record<string, any> = { 'dod-rai.json': dodRaiCatalog, 'nist-mobile-threats.json': mobileThreatCatalog, 'critical-software.json': criticalSoftwareCatalog };
  const native = buildNodes(loadSourceRegistry(read('../../data/source-registry.json')), { catalogs: CATALOGS.filter(([file]: string[]) => documents[file]), readCatalog: (path: string) => documents[path.split(/[\\/]/).at(-1)!] });
  assert.deepEqual(native.findings, []);
  assert.doesNotThrow(() => validateRecordPresentation(native.nodes));
  const renderNode = (id: string) => {
    const node = native.nodes.find((entry: any) => entry.id === id)!;
    const contract = recordPresentationContract(node.metadata.catalog_id, node.node_type);
    return parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata, onNavigate: navigate, hasRecord: (target: string) => native.nodes.some((entry: any) => entry.id === target) })));
  };
  for (const step of dodRaiGuidance.shield) {
    const root = renderNode(`dod-rai:${step.id}`);
    assert.ok(root.textContent.includes('Control Atlas example'));
    assert.ok(root.textContent.includes(step.atlas_example.text));
    assert.equal(root.querySelectorAll('a').filter((anchor) => /^#\/record\/dod-rai\/SHIELD-/.test(anchor.getAttribute('href') || '')).length, 6);
  }
  const mobile = renderNode('nist-mobile-threats:APP-7');
  assert.ok(!mobile.textContent.includes('[object Object]'));
  assert.ok(mobile.textContent.includes('[75]'));
  assert.ok(mobile.querySelectorAll('a').some((anchor) => anchor.getAttribute('href') === 'https://github.com/usnistgov/mobile-threat-catalogue/blob/nist-pages/_includes/references.md'));
  for (const [id, faq] of [['SM-1.1', '7'], ['SM-2.1', '6']]) {
    const root = renderNode(`nist-critical-software:${id}`);
    assert.ok(root.textContent.includes('NIST clarifications'));
    assert.ok(root.querySelectorAll('a').some((anchor) => anchor.getAttribute('href')?.endsWith(`#Ref_FAQ${faq}`)));
  }
});

test('CSF mixed-scope transition links and legacy FedRAMP tailoring remain usable in their native readers', () => {
  const registry = loadSourceRegistry(read('../../data/source-registry.json'));
  const native = buildNodes(registry, { catalogs: CATALOGS.filter(([, id]: string[]) => ['csf-2', 'nist-csf-1.1', 'fedramp-rev5'].includes(id)), readCatalog: (path: string) => JSON.parse(readFileSync(path, 'utf8')) });
  const projection = projectCsfTransition(native.nodes, csfTransition, registry);
  const node = native.nodes.find((entry: any) => entry.id === 'csf-2:CATEGORY-GV.PO')!;
  const context = projection.contexts.get(node.id)!;
  node.metadata.csf_transition = context;
  node.metadata.publisher_control_references = Object.fromEntries(context.rows.filter((row: any) => row.id).map((row: any) => [row.id.toLowerCase(), row.id]));
  const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: recordPresentationContract('csf-2', node.node_type).sections, metadata: node.metadata, onNavigate: navigate })));
  assert.ok(root.querySelectorAll('a').some(anchor => anchor.getAttribute('href') === '#/record/nist-csf-1.1/ID.GV-1'));
  for (const record of fedrampLegacy.records) {
    const projected = native.nodes.find((entry: any) => entry.id === `fedramp-rev5:${record.id}`)!;
    const rendered = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: recordPresentationContract('fedramp-rev5', 'baseline').sections, metadata: projected.metadata })));
    assert.ok(rendered.textContent.includes('LEGACY NOTICE'));
    for (const section of record.metadata.document_sections) for (const block of section.structured_content) {
      for (const item of 'items' in block ? block.items : []) assert.ok(rendered.structuredText.replace(/\s+/g, ' ').includes(item.replace(/\s+/g, ' ')), `${record.id}: ${section.id}`);
    }
  }
});

test('all eight baseline choices retain per-control legacy tailoring through chunks, runtime, reader and CSV', () => {
  const registry = loadSourceRegistry(read('../../data/source-registry.json'));
  const native = buildNodes(registry, { catalogs: CATALOGS.filter(([, id]: string[]) => ['nist-800-53', 'nist-800-53b', 'fedramp-rev5'].includes(id)), readCatalog: (path: string) => JSON.parse(readFileSync(path, 'utf8')) });
  validateRecordPresentation(native.nodes);
  const ids = new Set(native.nodes.map((node: any) => node.id));
  const edges = { edges: [], evidence: [], findings: [] };
  addBaselineMembershipEdges(edges, registry, ids);
  addFedrampMembershipEdges(edges, registry, ids);
  const graph = { ...edges, nodes: native.nodes, sources: registry.sources };
  const artifacts = buildComparisonArtifacts(graph);
  assert.equal(Object.keys(artifacts.baselineManifest).length, 8);
  const runtime = createFederalGraphRuntime(graph);
  const comparison = runtime.buildBaselineComparison({ baseline_a: 'fedramp-rev5:LI-SAAS', baseline_b: 'nist-800-53b:LOW' });
  const row = [...comparison.shared, ...comparison.only_a].find((entry: any) => entry.control_node.metadata.item_id === 'AC-7')!;
  assert.ok(row);
  const tailoring = row.baseline_tailoring.find((entry: any) => entry.baseline === 'LI-SAAS');
  assert.match(tailoring.comments, /non-privileged/i);
  assert.match(tailoring.comments, /privileged/i);
  const compactNodes = [...artifacts.files.values()].flatMap((text: string) => JSON.parse(text).nodes || []);
  assert.ok(compactNodes.some((node: any) => node.id === row.control_node.id && node.metadata.baseline_tailoring?.['fedramp-rev5:LI-SAAS']?.comments === tailoring.comments));
  const bundle = { comparisonStatus: 'ready', comparisonBaselines: artifacts.baselineManifest, runtime: {
    getSource: runtime.getSource, buildBaselineComparison: () => ({ ...comparison, shared: [row], only_a: [], only_b: [] }),
  } } as any;
  const root = parse(renderToStaticMarkup(React.createElement(BaselineComparison, { bundle,
    state: normalizeViewState('matrix', { intent: 'baselines', source: 'fedramp-rev5:LI-SAAS', target: 'nist-800-53b:LOW', compareRun: 'true', query: 'AC-7', baselineGroup: 'shared' }) as any,
    onNavigate: navigate, onOpenNode: navigate })));
  const visible = root.querySelector('[data-baseline-result="shared"]')!;
  assert.equal(root.querySelector('input[type="search"]')!.getAttribute('value'), 'AC-7');
  assert.ok(root.querySelector('select option[value="shared"]')!.hasAttribute('selected'));
  assert.ok(visible.structuredText.replace(/\s+/g, ' ').includes(tailoring.comments.replace(/\s+/g, ' ')));
  const csv = buildBaselineExportData({ rows: [{ ...row, group: 'shared' }], labelA: 'Legacy LI-SaaS', labelB: 'NIST Low', resolveSource: runtime.getSource });
  assert.ok(csv.crosswalk[1].some((cell: string) => cell.includes(tailoring.comments)));
});

test('OLIR source context renders each submission with its cited edition and preserves negative statements', () => {
  const manifest = read('../../data/olir-catalog-manifest.json');
  const catalogs = new Set(manifest.processed_items.filter((item: any) => item.ingested).map((item: any) => item.resolved_catalog_id));
  catalogs.add('nist-800-171-rev2');
  const registry = loadSourceRegistry(read('../../data/source-registry.json'));
  const native = buildNodes(registry, { catalogs: CATALOGS.filter(([, id]: string[]) => catalogs.has(id)), readCatalog: (path: string) => JSON.parse(readFileSync(path, 'utf8')) });
  const context = buildOlirNativeContext(native.nodes, manifest, (path: string) => JSON.parse(readFileSync(path, 'utf8')));
  const seen = new Set<number>();
  for (const node of native.nodes) {
    const groups = context.byNode.get(node.id) || [];
    for (const group of groups) {
      if (seen.has(group.source.id)) continue;
      seen.add(group.source.id);
      const contract = recordPresentationContract(node.metadata.catalog_id, node.node_type);
      const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: { ...node.metadata, olir_references: [group] } })));
      assert.ok(root.textContent.includes(group.source.developer));
      assert.ok(root.textContent.includes(group.source.cited_edition));
      const citation = manifest.processed_items.find((item: any) => item.id === group.source.id).artifact;
      assert.equal(group.source.artifact_url, citation.artifact_url);
      assert.equal(group.source.sha256, citation.checksum);
      const reviewedCopy = group.source.id === PSSCRM_WORKBOOK.submission &&
        [PSSCRM_WORKBOOK.original, PSSCRM_WORKBOOK.url].includes(citation.artifact_url);
      const accessUrl = reviewedCopy ? PSSCRM_WORKBOOK.url : citation.artifact_url;
      assert.ok(root.querySelectorAll('a').some((anchor) => anchor.getAttribute('href') === accessUrl));
      if (reviewedCopy) {
        assert.match(root.textContent, /publisher repository/);
        const damaged = { ...group, source: { ...group.source, sha256: 'sha256:' + '0'.repeat(64) } };
        const rejected = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: { ...node.metadata, olir_references: [damaged] } })));
        assert.ok(!rejected.querySelectorAll('a').some((anchor) => anchor.getAttribute('href') === accessUrl));
      }
      for (const row of group.relationships) {
        assert.ok(root.textContent.includes(row.focal_id));
        assert.ok(root.textContent.includes(row.reference_id));
        assert.ok(root.textContent.includes(row.relationship));
      }
      assert.equal(root.querySelectorAll('a[href^="#/record/"]').length, 0, 'external statements do not invent internal counterparts');
    }
  }
  assert.equal(seen.size, manifest.ingested_count);
  const negative = [...context.byNode.values()].flat().find((group: any) => group.relationships.some((row: any) => row.negative));
  assert.ok(negative);
  assert.ok(negative.relationships.some((row: any) => /not related|n\/?a/i.test(row.relationship) || /n\/?a/i.test(row.reference_id)));
});

test('all 47 RMF tasks retain outcomes, inputs, outputs and responsibility under their existing steps', () => {
  const registry = loadSourceRegistry(read('../../data/source-registry.json'));
  const projected = buildNodes(registry, { catalogs: [['tasks-800-37.json', 'nist-800-37', 'nist-800-37-rev2', 'rmf_step']], readCatalog: () => rmfCatalog });
  assert.deepEqual(projected.findings, []);
  assert.doesNotThrow(() => validateRecordPresentation(projected.nodes));
  const tasks = projected.nodes.filter((node: any) => node.node_type === 'rmf_task');
  assert.equal(tasks.length, 47);
  assert.equal(rmfPublication.tasks.reduce((count, task) => count + task.outcomes.length, 0), 59);
  for (const task of rmfPublication.tasks) {
    const node = tasks.find((entry: any) => entry.metadata.item_id === task.id)!;
    assert.ok(node, task.id);
    const contract = recordPresentationContract('nist-800-37', 'rmf_task');
    const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata })));
    for (const value of [task.task, task.inputs, task.outputs, task.primary, ...task.outcomes]) assert.ok(root.textContent.includes(value), task.id);
    assert.equal(root.textContent.includes('NIST identifies this task as optional.'), task.optional);
    assert.ok(root.querySelector(`a[href="${rmfPublication.publication.url}#page=${task.page}"]`));
  }
  const assess = projected.nodes.find((node: any) => node.id === 'nist-800-37:RMF-ASSESS')!;
  const contract = recordPresentationContract('nist-800-37', 'rmf_step');
  const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: assess.metadata, onNavigate: () => {} })));
  const links = root.querySelectorAll('a').map((anchor) => anchor.getAttribute('href'));
  for (let index = 1; index <= 6; index++) assert.ok(links.includes(`#/record/nist-800-37/A-${index}`));
  assert.ok(tasks.find((node: any) => node.metadata.item_id === 'A-2')!.metadata.document_sections.find((section: any) => section.id === 'outputs').structured_content[0].text.includes('assessment plans'));
  assert.ok(tasks.find((node: any) => node.metadata.item_id === 'A-6')!.metadata.document_sections.find((section: any) => section.id === 'outputs').structured_content[0].text.includes('plan of action and milestones'));
});

test("all 200 NIST requirements retain final clauses, stated assessment methods and separate adversary context", () => {
  const publications: any = nistPublications.publications;
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  for (const family of ["171", "172"]) {
    const document: any = family === "171" ? nist171 : nist172;
    const catalog = `nist-800-${family}`;
    const projected = buildNodes(registry, { catalogs: [[`requirements-800-${family}.json`, catalog, document.source_key, "requirement"]], readCatalog: () => document });
    assert.deepEqual(projected.findings, []);
    assert.doesNotThrow(() => validateRecordPresentation(projected.nodes));
    const active = projected.nodes.filter((node: any) => node.node_type === "requirement" && node.lifecycle_status !== "withdrawn");
    assert.equal(active.length, family === "171" ? 97 : 103);
    for (const node of active) {
      const expected = publications[family].active[node.metadata.item_id];
      const comparable = (text: string) => text.toLowerCase().replace(/\u00ad/g, "").replace(/[^a-z0-9]/g, "");
      assert.equal(comparable(node.metadata.description), comparable(expected.description));
      const contract = recordPresentationContract(catalog, "requirement");
      const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata })));
      for (const method of node.metadata.assessment_method_details || []) {
        assert.ok(root.querySelectorAll(".assessment-methods strong").some((element) => element.textContent === method.method));
        for (const object of method.objects) assert.ok(root.textContent.includes(object));
      }
      assert.ok(root.querySelectorAll("a").some((anchor) => anchor.getAttribute("href") === publications[family].assessment.document));
      for (const effect of node.metadata.adversary_effects?.items || []) {
        assert.ok(!node.metadata.description.includes(effect.description));
        assert.ok(root.textContent.includes(effect.description));
      }
    }
    const objectives = active.find((node: any) => node.metadata.item_id === "3.5.7E")?.metadata.assessment_objectives;
    if (family === "172") {
      assert.equal(objectives.length, 4);
      assert.equal(objectives[3].label, "A.03.05.07E[02]");
      assert.equal(objectives[3].id, undefined);
      assert.match(objectives[3].prose, /authorization servers.*authorization decisions/);
    }
  }
});

test("CMMC uses all 24 assigned 2021 selections, the 15 FAR clauses and exactly 110 Rev. 2 requirements", () => {
  const selected = cmmcSelection;
  assert.equal(structurePathIsAllowed("cmmc-2", ["catalog", "program", "requirement"]), true);
  assert.equal(structurePathIsAllowed("cmmc-2", ["catalog", "requirement"]), false);
  const xml = parse(readFileSync("tests/fixtures/ecfr/title-32-part-170-2026-08-01.xml", "utf8"));
  const table = xml.querySelector('div8[n="170.14"] table')!;
  const rows = table.querySelectorAll("tbody tr");
  const compact = (text: string) => text.replace(/\s+/g, " ").trim();
  assert.equal(rows.length, 24);
  rows.forEach((row, index) => {
    const cells = row.querySelectorAll("td");
    const expected = selected.level_3.requirements[index];
    assert.ok(compact(cells[0].textContent).endsWith(expected.id));
    assert.equal(compact(cells[1].textContent), expected.description);
    const parameters = cells[1].querySelectorAll('e[t="03"]').map((entry) => compact(entry.textContent)).filter((text) => /\w/.test(text));
    assert.deepEqual(parameters, expected.dod_parameters);
  });
  const far = parse(readFileSync("tests/fixtures/ecfr/far-52.204-21-b-1.html", "utf8")).querySelectorAll("p");
  assert.equal(far.length, 15);
  far.forEach((paragraph, index) => assert.equal(compact(paragraph.textContent).replace(/^\([ivx]+\) /, ""), selected.level_1.requirements[index].description));
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const document = buildCmmcPublicCatalog("2026-08-01");
  assert.deepEqual(document.records.map(({ id, description, metadata }: any) => ({ id, description, metadata })), cmmcCatalog.records.map(({ id, description, metadata }: any) => ({ id, description, metadata })));
  const projected = buildNodes(registry, { catalogs: [
    ["cmmc-practices.json", "cmmc-2", "dod-cmmc-rule", "program"],
    ["requirements-800-171-rev2.json", "nist-800-171-rev2", "nist-800-171-rev2", "requirement"],
  ], readCatalog: (path: string) => path.endsWith("cmmc-practices.json") ? document : JSON.parse(readFileSync(path, "utf8")) });
  assert.deepEqual(projected.findings, []);
  const state = { edges: [], evidence: [], findings: [] } as any;
  addCmmcProgramEdges(state, registry, new Set(projected.nodes.map((node: any) => node.id)), projected.nodes);
  assert.deepEqual(state.findings, []);
  const cmmcNodes = projected.nodes.filter((node: any) => node.metadata.catalog_id === "cmmc-2");
  const containmentFailures = validatePublisherNativeContainment(cmmcNodes, state.edges).filter((message: string) => message.startsWith("cmmc-2:"));
  assert.deepEqual(containmentFailures, []);
  for (const [level, count] of [[1, 15], [3, 24]]) {
    const owned = state.edges.filter((edge: any) => edge.source_node_id === `cmmc-2:LEVEL-${level}` && edge.relationship_type === "contains");
    assert.equal(owned.length, count);
    for (const edge of owned) assert.equal(state.edges.filter((other: any) => other.relationship_type === "contains" && other.target_node_id === edge.target_node_id).length, 1);
  }
  const wrongParent = { ...state.edges.find((edge: any) => edge.source_node_id === "cmmc-2:LEVEL-3" && edge.relationship_type === "contains"), source_node_id: "cmmc-2:CATALOG" };
  assert.ok(validatePublisherNativeContainment(cmmcNodes, [...state.edges, wrongParent]).some((message: string) => /expected one containment parent/.test(message)));
  for (const [level, count] of [[1, 15], [2, 110], [3, 134]]) {
    assert.equal(state.edges.filter((edge: any) => edge.source_node_id === `cmmc-2:LEVEL-${level}` && edge.relationship_type === "requires").length, count);
  }
  assert.equal(state.edges.some((edge: any) => edge.source_node_id === "cmmc-2:LEVEL-3" && edge.target_node_id.startsWith("nist-800-172:")), false);
  for (const expected of [...selected.level_1.requirements, ...selected.level_3.requirements]) {
    const node = projected.nodes.find((entry: any) => entry.id === `cmmc-2:${expected.id}`)!;
    const contract = recordPresentationContract("cmmc-2", node.node_type);
    const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata })));
    assert.equal(compact(root.querySelector('[data-source-field="description"]')!.querySelector('p')!.textContent), expected.description);
    const parameters = 'dod_parameters' in expected && Array.isArray(expected.dod_parameters) ? expected.dod_parameters : [];
    for (const parameter of parameters) assert.ok(root.textContent.includes(parameter));
    if ('selected_requirement' in expected && expected.selected_requirement) {
      assert.ok(root.textContent.includes("February 2021"));
      assert.equal(node.metadata.selected_requirement, expected.selected_requirement);
    }
  }
  const noParameters = projected.nodes.find((entry: any) => entry.id === "cmmc-2:AC.L3-3.1.2e")!;
  assert.deepEqual(noParameters.metadata.dod_parameters, []);
});


test("each published NARA category retains its own authorities and markings through the reader projection", () => {
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const document: any = cuiCatalog;
  const projected = buildNodes(registry, { catalogs: [["cui-policy.json", "cui-policy", "isoo-cui-regulation", "policy"]], readCatalog: () => document });
  assert.deepEqual(projected.findings, []);
  const categories = projected.nodes.filter((node: any) => node.metadata.cui_registry);
  assertCategoryProjection(naraManifest, categories);
  for (const node of categories) {
    const original = document.records.find((entry: any) => entry.id === node.metadata.item_id);
    const detail = node.metadata.cui_registry;
    assert.deepEqual(detail.authorities, original.metadata.authorities);
    assert.equal(detail.banner_marking, original.metadata.banner_marking);
    const contract = recordPresentationContract("cui-policy", "policy");
    const markup = renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata }));
    const root = parse(markup);
    for (const authority of detail.authorities) assert.ok(root.textContent.includes(authority.authority_citation));
    for (const authority of detail.authorities.filter((entry: any) => entry.publisher_authority_url)) {
      assert.ok(root.querySelectorAll("a").some((anchor) => anchor.getAttribute("href") === authority.authority_url));
      assert.equal(new URL(authority.authority_url).origin, "https://www.archives.gov");
    }
    assert.ok(root.textContent.includes(detail.category_marking || "Not stated"), node.metadata.item_id);
    assert.equal(root.querySelector('a[href="' + detail.detail_url + '"]')?.textContent, "Open this NARA category");
    assert.equal(root.querySelector('a[href="#/sources?source=isoo-cui-regulation"]')?.textContent, "CUI program rule: 32 CFR Part 2002");
    if (detail.designation === "MIXED") {
      assert.equal(original.metadata.parent_designation, "CUI-PROGRAM");
      assert.ok(root.textContent.includes("depending on the authority"));
    }
    for (const marking of [detail.banner_marking, ...Object.values(detail.alternative_banner_markings || {})]) {
      if (marking) assert.ok(root.textContent.includes(String(marking)), node.metadata.item_id);
    }
    const warning = detail.authorities.some((entry: any) => entry.banner_marking?.startsWith("CU//"));
    assert.equal(root.textContent.includes("table entry differs"), warning, node.metadata.item_id);
  }
});


test("FIPS 200 retains every complete publisher obligation without asserting a family crosswalk", () => {
  const selected = fips200Selection;
  const paper = readFileSync("tests/fixtures/fips-200-section-3.txt", "utf8").replace(/\s+/g, " ");
  const document = buildFips200Catalog("2026-08-01");
  assert.deepEqual(document.records.map(({ id, description }: any) => ({ id, description })), fips200Catalog.records.map(({ id, description }: any) => ({ id, description })));
  assert.equal(document.records.length, 17);
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const projected = buildNodes(registry, { catalogs: [["fips-200.json", "fips-200", "nist-fips-200", "requirement"]], readCatalog: () => document });
  assert.deepEqual(projected.findings, []);
  for (const expected of selected.requirements) {
    assert.ok(paper.includes(expected.requirement), expected.id);
    const node = projected.nodes.find((entry: any) => entry.id === `fips-200:${expected.id}`)!;
    assert.equal(node.metadata.description, expected.requirement);
    const contract = recordPresentationContract("fips-200", "requirement");
    const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata })));
    assert.ok(root.textContent.includes(expected.requirement));
    const relationship = document.records.find((entry: any) => entry.id === expected.id)!.metadata.relationships[0];
    assert.equal(relationship.publication_status, "editorial");
    assert.equal(relationship.confidence, "derived");
  }
  assert.ok(document.records.find((entry: any) => entry.id === "AC")!.description.includes("transactions and functions"));
  assert.ok(document.records.find((entry: any) => entry.id === "CA")!.description.includes("(iv)"));
});


test("every critical software measure renders its ordered reference objects and named links", () => {
  const document = read("../../data/critical-software.json");
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const projected = buildNodes(registry, { catalogs: [["critical-software.json", "nist-critical-software", "nist-critical-software", "requirement"]], readCatalog: () => document });
  const measures = projected.nodes.filter((node: any) => node.node_type === "requirement");
  const sourceIds = read("../../data/curated/reference-catalogs/source-manifest.json").catalogs.critical_software.record_ids;
  assert.deepEqual(measures.map((node: any) => node.metadata.item_id).sort(), [...sourceIds].sort());
  let count = 0;
  for (const node of measures) {
    const contract = recordPresentationContract("nist-critical-software", "requirement");
    const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata })));
    const section = root.querySelector('[data-source-field="informative_references"]')!;
    const entries = section.querySelector('ul')!.childNodes.filter((entry: any) => entry.tagName === "LI") as any[];
    assert.equal(entries.length, node.metadata.informative_references.length);
    entries.forEach((entry, index) => {
      const reference = node.metadata.informative_references[index];
      assert.ok(entry.textContent.includes(reference.text));
      for (const link of reference.links) assert.equal(entry.querySelector(`a[href="${link.url}"]`)?.textContent, link.title);
    });
    count += entries.length;
  }
  assert.equal(count, document.records.flatMap((record: any) => record.metadata.informative_references).length);
  const contract = recordPresentationContract("nist-critical-software", "requirement");
  const references = [
    { text: "Two links", links: [{ title: "One", url: "https://example.com/one" }, { title: "Two", url: "https://example.com/two" }] },
    { text: "Text only" }, { text: "Missing link", links: [{ title: "Unlinked title" }] }, { text: {}, links: [null] }, null,
  ];
  const root = parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: { informative_references: references } })));
  assert.equal(root.querySelectorAll("a").length, 2);
  assert.ok(root.textContent.includes("Text only"));
  assert.ok(root.textContent.includes("Unlinked title"));
  assert.ok(root.textContent.includes("Reference text is unavailable"));
  for (const catalog of ["nist-csf-1.1", "csf-2"]) {
    const simple = recordPresentationContract(catalog, "requirement");
    const markup = renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: simple.sections, metadata: { informative_references: ["Plain reference"] } }));
    assert.ok(markup.includes("Plain reference"));
  }
});


test("v33 native readers retain class force, annual flags, guidance, parameters and historical routes", () => {
  const accepted = buildNodes(loadSourceRegistry(read("../../data/source-registry.json")), { catalogs: [["fedramp-2026-catalog.json", "fedramp-2026", "fedramp-2026-rules", "rule"]], readCatalog: () => retainedFedrampCatalog });
  assert.deepEqual(accepted.findings, []);
  assert.doesNotThrow(() => validateRecordPresentation(accepted.nodes));
  const bytes = readFileSync("tests/fixtures/fedramp/cr26-v33.json");
  const history = read("../../data/curated/fedramp-transition-mappings.json").historical_rules;
  const document = buildFedramp2026FromBytes(bytes, { publisher_inventory: { source_sha256: history.current.sha256, source_byte_length: history.current.byte_length } });
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const projected = buildNodes(registry, { catalogs: [["fedramp-2026-catalog.json", "fedramp-2026", "fedramp-2026-rules", "rule"]], readCatalog: () => document });
  assert.deepEqual(projected.findings, []);
  assert.doesNotThrow(() => validateRecordPresentation(projected.nodes));
  assert.equal(projected.nodes.filter((node: any) => node.lifecycle_status === "historical").length, 5);
  const render = (id: string) => {
    const node = projected.nodes.find((entry: any) => entry.metadata.item_id === id)!;
    assert.ok(node, id);
    const contract = recordPresentationContract("fedramp-2026", node.node_type);
    return parse(renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata })));
  };
  const ac = render("CTL-AC-02-01");
  const classSections = ac.querySelector('[data-source-field="fedramp_scope"]')!.querySelectorAll("section");
  const b = classSections.find((section) => section.querySelector("h3")?.textContent === "Class B")!;
  const c = classSections.find((section) => section.querySelector("h3")?.textContent === "Class C")!;
  assert.ok(b.textContent.includes("MAY")); assert.ok(b.textContent.includes("Not included"));
  assert.ok(c.textContent.includes("MUST")); assert.ok(c.textContent.includes("Included"));
  const ia = render("CTL-IA-05");
  for (const level of [1, 2, 3]) assert.ok(ia.textContent.includes(`level ${level}`));
  const sa = render("CTL-SA-09-05");
  assert.ok(sa.textContent.includes("sa-09.05_odp.01"));
  assert.ok(sa.textContent.includes("all federal customer data"));
  const ksi = render("KSI-CED-RAT");
  assert.ok(ksi.textContent.includes("Class A")); assert.ok(ksi.textContent.includes("MAY"));
  const raw = JSON.parse(bytes.toString("utf8"));
  const indicator = raw.KSI.CED.indicators["KSI-CED-RAT"].statement;
  assert.equal(ksi.textContent.split(indicator).length - 1, 1);
  const rule = document.records.find((record: any) => record.type === "rule" && record.description && record.metadata.fedramp_scope.common.statement === record.description)!;
  assert.equal(render(rule.id).textContent.split(rule.description).length - 1, 1);
  const control = document.records.find((record: any) => record.type === "control_context" && record.metadata.fedramp_scope.common.guidance?.length)!;
  const firstGuidance = control.metadata.fedramp_scope.common.guidance[0];
  assert.equal(render(control.id).textContent.split(firstGuidance).length - 1, 1);
});


test("a matched tool index cannot impersonate a registry-only detail while Commons is unavailable", () => {
  const membership = mergeResourceMembership(dataset.resources, registry);
  const root = render(React.createElement(CommonsDetailPage, { bundle: { commonsSearchIndex: { documents: membership.resources } } as any,
    viewState: normalizeViewState("commons-detail", { id: "tool-disa-stig-viewer" }) as any, onNavigate: navigate }));
  assert.match(root.textContent, /Resource not found/);
  assert.doesNotMatch(root.textContent, /Recorded tool compatibility/);
});


test("RMF and FIPS convenience jumps use the real final graph provenance vocabulary", () => {
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const included = new Set(['nist-800-37', 'fips-199', 'fips-200', 'nist-800-53b', 'nist-800-53']);
  const catalogs = CATALOGS.filter(([, id]: string[]) => included.has(id));
  const projected = buildNodes(registry, { catalogs });
  assert.equal(projected.nodes.find((node: any) => node.id === 'nist-800-37:P-4')?.source_id, 'nist-800-37-rev2');
  const state = { edges: [], evidence: [], findings: [] } as any;
  addDocumentRelationshipEdges(state, registry, new Set(projected.nodes.map((node: any) => node.id)));
  // Exercise the FIPS 200 links in this same projection, with the actual
  // destination families, instead of scanning every input again for synthetic IDs.
  const edges = state.edges.filter((edge: any) => edge.source_node_id.startsWith("fips-200:"));
  assert.deepEqual(edges.map((edge: any) => [edge.source_node_id, edge.target_node_id]).sort(),
    fips200Selection.requirements.map((entry: any) => [`fips-200:${entry.id}`, `nist-800-53:FAMILY-${entry.id}`]).sort());
  assert.ok(edges.every((edge: any) => edge.publication_status === "editorial" && edge.confidence === "derived"));
  const jumps = state.edges.filter((edge: any) => /^(?:fips-199|nist-800-37):/.test(edge.source_node_id) && edge.publication_status === "editorial");
  assert.ok(jumps.length >= 17);
  assert.ok(jumps.every((edge: any) => edge.provenance_class === "control_atlas_derived" && edge.confidence === "derived"));
  const invalidProvenance = (edges: any[]) => validateGraphArtifacts({ nodes: projected.nodes, edges, evidence: state.evidence }).filter((message: string) => message.includes("invalid provenance_class"));
  assert.deepEqual(invalidProvenance(jumps), []);
  assert.equal(invalidProvenance([{ ...jumps[0], provenance_class: "editorial" }]).length, 1);
});


test("CUI program pointers stay in the graph without becoming framework artifacts or active gaps", () => {
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const catalogs: any = [["cui-policy.json", "cui-policy", "isoo-cui-regulation", "policy"],
    ["requirements-800-171.json", "nist-800-171", "nist-800-171", "requirement"],
    ["requirements-800-171-rev2.json", "nist-800-171-rev2", "nist-800-171-rev2", "requirement"],
    ["requirements-800-172.json", "nist-800-172", "nist-800-172-rev3", "requirement"]];
  const projected = buildNodes(registry, { catalogs });
  const state = { edges: [], evidence: [], findings: [] } as any;
  addCuiPolicyEdges(state, registry, new Set(projected.nodes.map((node: any) => node.id)));
  const pointers = state.edges.filter((edge: any) => edge.id.includes("issue12-"));
  assert.equal(pointers.length, 3);
  assert.ok(pointers.every((edge: any) => edge.relationship_class === "applicability"));
  const artifacts = buildComparisonArtifacts({ nodes: projected.nodes, edges: pointers, evidence: state.evidence, sources: [...registry.byId.values()] });
  assert.deepEqual(Object.keys(artifacts.manifest), []);
  for (const other of ["nist-800-171", "nist-800-171-rev2", "nist-800-172", "cmmc-2"]) {
    for (const [source, target] of [["cui-policy", other], [other, "cui-policy"]]) {
      if (other === "cmmc-2") continue;
      for (const intent of ["frameworks", "content"]) {
        const bundle = { ...sourceBootstrapFixture(), comparisonStatus: "unsupported" };
        const state = normalizeViewState("matrix", { source, target, compareRun: "true", intent }) as any;
        const root = render(React.createElement(ComparePage, { bundle, state, onNavigate: navigate, onOpenNode: navigate }));
        assert.match(root.textContent, /CUI program context/);
        assert.equal(root.querySelectorAll(".compare-mapping-total").length, 0);
        assert.ok(root.querySelectorAll("a").some(link => link.getAttribute("href")?.startsWith(`#/library/publication/${source}`)));
      }
    }
  }
});


test("legacy CMMC comparison directions preserve Level 2 and all 110 Rev. 2 requirements without crosswalk totals", () => {
  for (const [source, target] of [["cmmc-2", "nist-800-171-rev2"], ["nist-800-171-rev2", "cmmc-2"], ["cmmc-2", "nist-800-171"]]) {
    const bundle = { ...sourceBootstrapFixture(), comparisonStatus: "ready" };
    const state = normalizeViewState("matrix", { source, target, compareRun: "true" }) as any;
    const root = render(React.createElement(ComparePage, { bundle, state, onNavigate: navigate, onOpenNode: navigate }));
    assert.equal(programComparisonContext(source, target)?.kind, "cmmc");
    assert.match(root.textContent, /24 selected requirements from the February 2021 edition of SP 800-172/);
    assert.match(root.textContent, /110 requirements in SP 800-171 Rev. 2/);
    assert.ok(root.querySelector('a[href="#/record/cmmc-2/LEVEL-2"]'));
    assert.ok(root.querySelector('a[href="#/record/cmmc-2/LEVEL-3"]'));
    assert.ok(root.querySelectorAll('a').some(link => link.getAttribute('href')?.startsWith('#/library/publication/nist-800-171-rev2?') && link.getAttribute('href')?.includes('browseAll=true')));
    assert.equal(root.querySelectorAll('.compare-mapping-total').length, 0);
  }
});


test("SourceSummaryCard states actual retrieval once and keeps unknown publisher currentness explicit", () => {
  const source = readGeneratedCollection('.', 'sources').sources.find((entry: any) => entry.id === 'cisa-cpg');
  assert.ok(source);
  const root = render(React.createElement(SourceSummaryCard, { source }));
  assert.match(root.textContent, /No publisher currentness check is recorded/);
  assert.doesNotMatch(root.textContent, /Version not recorded/);
  const date = source.retrieved_at?.slice(0, 10);
  if (date) assert.equal(root.textContent.split(date).length - 1, 1);
});


test("RMF catalog ownership preserves every source identity, locator and citation and rejects conflicting ownership", () => {
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const catalogs: any = [["tasks-800-37.json", "nist-800-37", "nist-800-37-rev2", "rmf_step"]];
  const expanded = structuredClone(rmfCatalog);
  for (const record of expanded.records) record.source = { ...record.source, key: expanded.source_key } as any;
  const project = (document: any) => buildNodes(registry, { catalogs, readCatalog: () => document });
  const inherited = project(rmfCatalog);
  assert.deepEqual(inherited, project(expanded));
  assert.equal(inherited.nodes.filter((node: any) => node.node_type === "rmf_task").length, 47);
  assert.ok(rmfCatalog.records.every((record: any) => record.source.locator && record.source.snapshot_date && !record.source.key));
  const wrong = structuredClone(rmfCatalog);
  wrong.source_key = "wrong-publication";
  assert.throws(() => project(wrong), /Conflicting RMF catalog publication identity/);
  const foreign = structuredClone(expanded);
  (foreign.records[0].source as any).key = "wrong-publication";
  assert.throws(() => project(foreign), /Conflicting RMF record publication identity/);
});


test("cold lazy NIST readers use only full-native verified withdrawal destinations including cross-publication citations", () => {
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const documents: Record<string, any> = { 'requirements-800-171.json': nist171, 'requirements-800-172.json': nist172 };
  const native = buildNodes(registry, { catalogs: CATALOGS.filter(([file]: string[]) => documents[file]), readCatalog: (path: string) => documents[path.split(/[\\/]/).at(-1)!] });
  attachWithdrawalDestinations(native.nodes);
  const ids = new Set(native.nodes.map((node: any) => node.id));
  let notices = 0, destinations = 0;
  for (const node of native.nodes.filter((item: any) => item.lifecycle_status === 'withdrawn')) {
    const contract = recordPresentationContract(node.metadata.catalog_id, node.node_type);
    const markup = render(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata,
      onNavigate: navigate, hasRecord: () => false }));
    notices++;
    for (const reference of node.metadata.publisher_withdrawal.references) {
      const catalog = reference.target_catalog || reference.cited_catalog, item = reference.target_id || reference.cited_id;
      if (catalog && item && ids.has(`${catalog}:${item}`)) {
        assert.ok(markup.querySelectorAll('a').some(link => link.getAttribute('href') === `#/record/${catalog}/${item}`));
        destinations++;
      }
    }
    assert.ok(!markup.textContent.includes('SP_800_171_3_0_0'));
    assert.ok(!markup.textContent.includes('This requirement is not available here'));
  }
  assert.equal(notices, 45);
  assert.equal(destinations, 85);
  const missing = structuredClone(native.nodes.find((node: any) => node.id === 'nist-800-171:3.1.13'));
  missing.metadata.publisher_control_references = {};
  const contract = recordPresentationContract('nist-800-171', 'requirement');
  const root = render(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: missing.metadata, onNavigate: navigate, hasRecord: () => false }));
  assert.ok(root.textContent.includes('This requirement is not available here'));
});


test("real record pages keep RMF, FedRAMP, CMMC applicability and categorization context in their actual scopes", () => {
  const registry = loadSourceRegistry(read('../../data/source-registry.json'));
  const documents: Record<string, any> = {
    'tasks-800-37.json': rmfCatalog, 'cmmc-practices.json': cmmcCatalog,
    'requirements-800-171-rev2.json': retained171Rev2,
    'controls-800-53.json': { ...read('../../data/controls-800-53.json'), records: read('../../data/controls-800-53.json').records.slice(0, 140) },
    '800-53b-baselines.json': read('../../data/800-53b-baselines.json'),
    'fedramp-2026-catalog.json': { ...retainedFedrampCatalog, records: retainedFedrampCatalog.records.filter((record: any) => record.type === 'control_context') }, 'fips-199.json': fips199Catalog,
    'critical-software.json': criticalSoftwareCatalog,
  };
  const native = buildNodes(registry, { catalogs: CATALOGS.filter(([file]: string[]) => documents[file]), readCatalog: (path: string) => documents[path.split(/[\\/]/).at(-1)!] });
  const ids = new Set(native.nodes.map((node: any) => node.id));
  const edges: any[] = [];
  for (const shard of read('../../data/generated/edges.json').sharded_collection.shards) {
    const chunk = JSON.parse(readFileSync(`data/generated/${shard.path}`, 'utf8'));
    edges.push(...chunk.edges.filter((edge: any) => ids.has(edge.source_node_id) && ids.has(edge.target_node_id)));
  }
  const catalogs = read('../../data/generated/catalog-bootstrap.json').catalog_bootstrap.catalogs;
  const search = buildLibrarySearch({ nodes: native.nodes, edges, sources: registry.sources });
  const runtime = createFederalGraphRuntime({ nodes: native.nodes, sources: registry.sources, catalogs, edges, evidence: [], findings: [], librarySearch: search });
  const page = (id: string) => render(React.createElement(ObjectDetailPage, { bundle: { runtime, catalogSummaries: catalogs } as any,
    state: normalizeViewState('library-detail', { node: id }) as any, onNavigate: navigate, onOpenGlossary: navigate, onOpenNode: navigate }));
  for (const id of ['A-2', 'P-4']) {
    const root = page(`nist-800-37:${id}`);
    assert.equal(root.querySelectorAll('[data-record-section="fedramp-context"]').length, 0);
    assert.ok(root.querySelector('[data-record-section="rmf-step"] a'), "Reader boundary assertion at line 1422");
  }
  const rev2 = page('nist-800-171-rev2:3.1.13');
  const levels = rev2.querySelector('[data-record-section="program-applicability"]')!;
  assert.ok(levels, "Rev2 requirement exposes its actual CMMC levels");
  for (const level of [2, 3]) assert.ok(levels.querySelector(`a[href="#/record/cmmc-2/LEVEL-${level}"]`), "Reader boundary assertion at line 1427");
  assert.ok(rev2.querySelector('[data-source-field="discussion"]'), 'Separate publisher discussion is visible');
  assert.ok(!rev2.querySelector('[data-source-field="description"]')!.textContent.includes('Cryptographic standards include'), "Reader boundary assertion at line 1429");
  const assessment = page('nist-800-53a:AC-2');
  assert.equal(assessment.querySelectorAll('[data-source-field="procedure_text"]').length, 0);
  assert.ok(assessment.querySelectorAll('[data-source-field="assessment_objectives"] li').length > 0, "Reader boundary assertion at line 1432");
  const moderate = page('fips-199:FIPS-199-MODERATE');
  assert.ok(moderate.querySelector('a[href="#/library/publication/nist-800-53b"]'), "Reader boundary assertion at line 1434");
  const critical = page('nist-critical-software:SM-1.1');
  assert.equal(critical.querySelectorAll('.record-official-name').length, 0);
  for (const level of [2, 3]) {
    const root = page(`cmmc-2:LEVEL-${level}`);
    assert.equal(root.querySelectorAll('[data-selection-type="requires"] li a').length, 110);
    assert.equal(root.querySelector('[data-selection-type="requires"] h2')!.textContent, 'Level 2 requirements');
    assert.ok(!root.textContent.includes('more in Atlas'), "Reader boundary assertion at line 1440");
    for (const internal of ['Publisher-derived projection', 'Publisher hierarchy', 'Objects published directly beneath']) assert.ok(!root.textContent.includes(internal));
    if (level === 3) {
      assert.equal(root.querySelectorAll('[data-record-section="child-inventory"] li a').length, 24);
      assert.equal(root.querySelector('[data-record-section="child-inventory"] h2')!.textContent, 'Additional Level 3 requirements');
      const headings = root.querySelectorAll('article h2').map(heading => heading.textContent);
      assert.ok(headings.indexOf('Additional Level 3 requirements') < headings.indexOf('Level 2 requirements'));
      const jumps = root.querySelectorAll('nav[aria-label="Record sections"] button').map(link => link.textContent);
      assert.ok(jumps.includes('Additional Level 3 requirements') && jumps.includes('Level 2 requirements'));
      assert.ok(jumps.indexOf('Additional Level 3 requirements') < jumps.indexOf('Level 2 requirements'));
      assert.match(root.querySelector('[data-record-section="child-inventory"] li a')!.textContent, /AC\.L3-/);
    }
  }
  const firstLevel = page('cmmc-2:LEVEL-1');
  assert.equal(firstLevel.querySelector('[data-record-section="child-inventory"] h2')!.textContent, 'FAR safeguards');
  assert.equal(firstLevel.querySelectorAll('[data-record-section="child-inventory"] li a').length, 15);
  const high = page('nist-800-53b:HIGH');
  assert.ok(high.querySelectorAll('[data-selection-type="selects"] li a').length > 25, "Reader boundary assertion at line 1444");
});

test("withdrawn search previews disclose status and never substitute an identifier for the publisher notice", () => {
  const registry = loadSourceRegistry(read('../../data/source-registry.json'));
  const native = buildNodes(registry, { catalogs: [['requirements-800-171.json', 'nist-800-171', 'nist-oscal', 'requirement']], readCatalog: () => nist171 });
  const search = buildLibrarySearch({ nodes: native.nodes, edges: [], sources: registry.sources });
  const row = search.documents.find((document: any) => document.id === 'nist-800-171:3.1.13');
  assert.equal(row.lifecycle_status, 'withdrawn');
  assert.match(searchPreviewText(row), /Withdrawn/);
  assert.match(searchPreviewText(row), /03\.13\.08/);
  assert.equal(searchPreviewText(row, row.lifecycle_summary), row.lifecycle_summary.trim());
});

test("search previews keep distinct information and omit a second copy of the displayed text", () => {
  const title = "Authorize access\n  to the system";
  const compact = "Authorize access to the system";
  assert.equal(searchPreviewText({ description: compact }, "AC-2", title), "");
  assert.equal(searchPreviewText({ official_text_preview: compact }, title, ""), "");
  assert.equal(searchPreviewText({ official_text_preview: "Authorize access…" }, title), "");
  assert.equal(searchPreviewText({ official_text_preview: "Authorize access elsewhere…" }, title), "Authorize access elsewhere…");
  assert.equal(searchPreviewText({ description: "Authorize access" }, title), "Authorize access");
  assert.equal(searchPreviewText({ description: compact }, "AC-2"), compact);
});

test("CSF workbooks retain three distinct source labels and restricted service access never renders an empty section", () => {
  const publications = buildPublicationRegister(read("../../data/generated/sources.json").sources, read('../../data/generated/catalog-bootstrap.json').catalog_bootstrap.catalogs);
  const csf = publications.find((publication: any) => publication.id === 'nist-csf-2')!;
  const materials = csf.connectionEvidence;
  const selected = materials.filter(material => ['artifact-nist-csf11-csf20-crosswalk', 'artifact-nist-olir-csf2-to-sp800-171', 'artifact-nist-olir-csf2-to-sp800-53'].includes(material.id));
  assert.equal(selected.length, 3);
  assert.equal(new Set(selected.map(material => material.displayTitle)).size, 3);
  const root = render(React.createElement(CommonsDetailPage, { bundle: { commonsDataset: dataset } as any,
    viewState: normalizeViewState('commons-detail', { id: 'service-dcsa-nisp-emass' }) as any, onNavigate: navigate }));
  const access = root.querySelector('#access');
  assert.ok(!access || access.textContent.replace('How to use or access', '').trim(), "Reader boundary assertion at line 1468");
});


test("SP 800-53 withdrawn readers retain the exact relationships and destinations in their own input", () => {
  const registry = loadSourceRegistry(read('../../data/source-registry.json'));
  const document = read('../../data/controls-800-53.json');
  const supplement = read('../../data/curated/nist-800-53-withdrawals.json');
  const native = buildNodes(registry, {
    catalogs: CATALOGS.filter(([file]: string[]) => file === 'controls-800-53.json'), readCatalog: () => document,
  });
  attachWithdrawalDestinations(native.nodes);
  const expected = new Map<string, any>();
  for (const record of document.records) {
    if (record.status !== 'withdrawn') continue;
    let references = record.metadata?.publisher_withdrawal?.references;
    if (!references) {
      assert.equal(document.publisher_inventory.source_sha256, `sha256:${supplement.source.sha256}`);
      assert.equal(document.publisher_inventory.source_byte_length, supplement.source.bytes);
      references = supplement.withdrawals[record.id];
    }
    assert.ok(Array.isArray(references), `Missing withdrawal evidence for ${record.id}`);
    expected.set(`nist-800-53:${record.id}`, references);
  }
  const withdrawn = native.nodes.filter((item: any) => item.lifecycle_status === 'withdrawn');
  assert.deepEqual(withdrawn.map((node: any) => node.id).sort(), [...expected.keys()].sort());
  const citation = ({ relationship, source_href }: any) => [relationship, source_href];
  for (const node of withdrawn) {
    const contract = recordPresentationContract('nist-800-53', node.node_type);
    const root = render(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata, onNavigate: navigate, hasRecord: () => false }));
    assert.ok(!root.querySelector('[data-source-field="description"]'), `No repeated title for ${node.id}`);
    const references = node.metadata.publisher_withdrawal.references;
    assert.deepEqual(references.map(citation), expected.get(node.id).map(citation), node.id);
    for (const reference of references) {
      assert.ok(root.querySelector(`a[href="#/record/nist-800-53/${reference.target_id}"]`), `Verified destination for ${node.id}: ${reference.href}`);
    }
  }
});

test("SP 800-53 withdrawal evidence falls back only for the exact reviewed input and only when native evidence is absent", () => {
  const { source } = read('../../data/curated/nist-800-53-withdrawals.json');
  const reviewed = { publisher_inventory: { source_sha256: `sha256:${source.sha256}`, source_byte_length: source.bytes } };
  const other = { publisher_inventory: { ...reviewed.publisher_inventory, source_sha256: 'sha256:' + '0'.repeat(64) } };
  const missing = { id: 'AC-2.10', status: 'withdrawn', metadata: {} };
  const native = projectNativeCatalogRecord(missing, 'nist-800-53', reviewed);
  const notice = native.metadata.publisher_withdrawal;
  assert.equal(notice.references[0].clause_id, 'ac-2_smt.k');
  assert.throws(() => projectNativeCatalogRecord(missing, 'nist-800-53', other), /Unreviewed NIST withdrawal input/);
  assert.throws(() => projectNativeCatalogRecord(missing, 'nist-800-53', {
    publisher_inventory: { ...reviewed.publisher_inventory, source_byte_length: source.bytes + 1 },
  }), /Unreviewed NIST withdrawal input/);
  assert.equal(projectNativeCatalogRecord(native, 'nist-800-53', other), native);
  const revised = { ...native, metadata: { publisher_withdrawal: { ...notice, references: [] } } };
  assert.equal(projectNativeCatalogRecord(revised, 'nist-800-53', reviewed), revised);

  const rejected = render(React.createElement(RecordPublishedText, {
    sections: recordPresentationContract('nist-800-53', 'control_enhancement').sections,
    metadata: { ...native.metadata, catalog_id: 'nist-800-53', item_id: missing.id, publisher_control_references: {} },
    onNavigate: navigate, hasRecord: () => true,
  }));
  assert.equal(rejected.querySelectorAll('a[href="#/record/nist-800-53/AC-2"]').length, 0, 'A loaded parent control never proves its missing cited clause');
  assert.ok(rejected.textContent.includes('not available here'), 'Unbound clause keeps its unavailable disposition');
  assert.ok(rejected.querySelector(`a[href="${notice.publication_url}"]`), 'Official publication remains the fallback');
});

test("CUI definitions and handling use only seven exact retained Part 2002 paragraphs with working section links", () => {
  const context = cuiRegulationContext;
  const xml = readFileSync('tests/fixtures/ecfr/title-32-part-2002-2026-08-01.xml');
  assert.equal(`sha256:${createHash('sha256').update(xml).digest('hex')}`, context.source.sha256);
  assert.equal(xml.length, context.source.byte_length);
  const text = parse(xml.toString()).textContent.replace(/\s+/g, ' ');
  assert.equal(context.sections.flatMap((section: any) => section.paragraphs).length, 7);
  for (const section of context.sections) for (const paragraph of section.paragraphs) {
    assert.ok(text.includes(paragraph.text), `Exact paragraph ${section.id} ${paragraph.label}`);
  }
  const registry = loadSourceRegistry(read('../../data/source-registry.json'));
  const native = buildNodes(registry, { catalogs: CATALOGS.filter(([file]: string[]) => file === 'cui-policy.json') });
  for (const item of ['CUI-PROGRAM', 'CUI-BASIC', 'CUI-SPECIFIED']) {
    const node = native.nodes.find((row: any) => row.id === `cui-policy:${item}`)!;
    const root = render(React.createElement(RecordPublishedText, { sections: recordPresentationContract('cui-policy', node.node_type).sections, metadata: node.metadata, onNavigate: navigate }));
    for (const section of context.sections) assert.ok(root.querySelector(`a[href="${section.url}"]`), `Official section link for ${item}`);
    assert.ok(root.textContent.includes('CUI safeguarding standards'), `Actual handling standards for ${item}`);
  }
});

test("template reference disclosures distinguish HTML release and documentation pages from downloads and label retrieval", () => {
  const root = render(React.createElement(TemplatesPage, { bundle: { ...sourceBootstrapFixture(), templateRegistry: read('../../data/template-registry.json'), officialArtifactRegistry: read('../../data/official-artifact-registry.json') } as any, state: normalizeViewState('templates', { templateType: 'implementation_statement_worksheet' }) as any, onNavigate: navigate }));
  const release = root.querySelector('a[href="https://github.com/usnistgov/OSCAL/releases/tag/v1.2.2"]');
  assert.ok(release, 'Supported OSCAL release page remains reachable');
  assert.ok(root.querySelectorAll('a').some(link => link.textContent.includes('Open supported OSCAL release')), 'Release is not called a document download');
  assert.ok(root.querySelectorAll('a').some(link => link.textContent.includes('Open client documentation')), 'Client documentation is named before activation');
  assert.ok(root.textContent.includes('Retrieved'), 'Retrieval is distinguished from publisher verification');
  const oscal = root.querySelectorAll('article.nexus-card').find(card => card.querySelector('h3')?.textContent.includes('OSCAL'))!;
  assert.ok(oscal.textContent.includes('Supported edition'), 'The supported edition is explicit');
  assert.ok(!/Official current|Current release/.test(oscal.textContent), 'The dated release is never presented as latest');
});


test("combined NIST zero trust publication names every admitted document and preserves exact constituent sources", () => {
  const bundle = sourceBootstrapFixture();
  const catalog = bundle.catalogSummaries.find((item: any) => item.id === 'nist-zt');
  const source = bundle.runtime.getSource(catalog.source_id);
  const native = buildNodes(loadSourceRegistry(read('../../data/source-registry.json')), { catalogs: CATALOGS.filter(([file]: string[]) => file === 'nist-zt.json') });
  const records = native.nodes.filter((node: any) => !['catalog', 'family'].includes(node.node_type));
  const root = render(React.createElement(PublicationOverview, { bundle, catalog, trust: publicationTrustFor({ source, catalogId: catalog.id }), records, recordLabel: 'records', tierCount: 0, tierLabelPlural: 'groups', catalogAtlasTagIds: [], onNavigate: navigate }));
  for (const name of ['SP 800-207', 'SP 800-207A', 'SP 1800-35']) assert.ok(root.textContent.includes(name), `Combined scope includes ${name}`);
  const sources = [...new Set(records.map((record: any) => record.source_id))].map(id => bundle.runtime.getSource(id));
  assert.ok(sources.length >= 3, 'Three admitted publications remain distinct');
  for (const item of sources) assert.ok(root.querySelectorAll('a').some(link => link.getAttribute('href') === item.artifact_url), `Exact source ${item.id}`);
});


test("runtime publisher fixtures reject malformed records without weakening their edition-specific assertions", () => {
  assert.throws(() => verifiedCatalogFixture(null), /Catalog fixture is an object/);
  assert.throws(() => verifiedCatalogFixture({ schema_version: '1.0', records: [{}] }), /native identity/);
  assert.throws(() => verifiedCatalogFixture({ schema_version: '1.0', records: [{ id: 'X', title: 12 }] }), /remains text/);
  assert.throws(() => verifiedCatalogFixture({ schema_version: '1.0', records: [{ id: 'X', source: false }] }), /remains structured/);
  assert.equal(verifiedCatalogFixture(cmmcCatalog), cmmcCatalog);
});

test("generated component identities and workbook evidence stay human-readable without changing native routing or provenance", () => {
  const registry = loadSourceRegistry(read('../../data/source-registry.json'));
  const native = buildNodes(registry, { catalogs: CATALOGS.filter(([file]: string[]) => file === 'nist-zt.json') });
  const node = native.nodes.find((item: any) => item.node_type === 'zt_product_component' && item.id.includes('BROADCOM'))!;
  assert.ok(node, 'Real admitted product component exists');
  const before = JSON.stringify(node);
  const identity = compareItemPresentation(node, node.metadata.item_id, node.metadata.title, 'nist-zt');
  assert.equal(identity.primary, node.metadata.title);
  assert.equal(identity.secondary, '');
  assert.equal(compareItemPresentation(null, node.metadata.item_id, node.metadata.title, 'nist-zt').primary, node.metadata.title);
  assert.equal(JSON.stringify(node), before);
  const source = registry.byId.get(node.source_id)!;
  const ref = { source_id: node.source_id, source_version: source.version, locator: node.metadata.source_locator, evidence_quality: 'primary' };
  const snapshot = JSON.stringify(ref);
  const value = sourceRefPresentation(ref);
  const root = render(React.createElement(SourceRefList, { refs: [ref], resolveSourceName: () => source.name }));
  assert.ok(root.querySelector('a'), 'Evidence retains its actual publisher locator');
  assert.equal(root.querySelector('a')!.getAttribute('href'), value.url);
  assert.ok(root.textContent.includes(source.name), 'Evidence is named');
  assert.ok(root.textContent.includes('Sheet '), 'Workbook sheet is decoded and identified');
  assert.ok(root.textContent.includes('Row '), 'Workbook row remains explicit');
  assert.ok(!root.textContent.includes(' @ https://'), 'Raw locator syntax is not the presentation');
  assert.equal(JSON.stringify(ref), snapshot);
  assert.equal(sourceRefPresentation({ locator: 'https://example.org/file.xlsx#sheet=%GG&row=12' }).sheet, '%GG');
  assert.equal(sourceRefPresentation({ locator: 'javascript:invalid' }).url, null);
});

test("shared search summaries describe connections and never imply completeness from catalog connectivity", () => {
  assert.equal(connectionSummary(2, 1), '2 published connections');
  assert.equal(connectionSummary(1, 1), '1 published connection');
  assert.equal(connectionSummary(0, 0), '');
  assert.equal(connectionSummary(2, 2), '2 published connections across 2 publications');
  assert.equal(crossPublicationCoverageNote(2, true), '');
  assert.equal(crossPublicationCoverageNote(0, true), 'Few cross-publication connections');
  assert.equal(crossPublicationCoverageNote(0, false), '');
});


test("typed CISA CPG searches retain the whole native publication in References", () => {
  const catalogs = [{ id: 'cisa-cpg', name: 'CISA Cross-Sector Cybersecurity Performance Goals', source_id: 'cisa-cpg', leaf_record_count: 34 }];
  for (const query of ['CISA CPG', 'CPG']) {
    const root = render(React.createElement(LibraryEntrance, { catalogs, projection: null, category: 'references', hidden: true,
      state: normalizeViewState('search', { query, collection: 'references' }) as any, references: [], onNavigate: navigate }));
    const link = root.querySelector('a[data-publication-card="cisa-cpg"]');
    assert.ok(link, query);
    assert.equal(link.getAttribute('href'), '#/library/publication/cisa-cpg');
  }
});


test("native publication rows render evidenced concise requirements and bounded assessment previews", () => {
  for (const id of nativePublicationIds) {
    const nodes = readDestinationNodes(id, node => node.metadata?.catalog_id === id);
    const bundle = sourceBootstrapFixture();
    bundle.runtime = createFederalGraphRuntime({ catalogs: bundle.catalogSummaries, sources: bundle.runtime.dataset.sources,
      nodes, edges: [], evidence: [], findings: [] });
    bundle.catalogRecordsReady = true;
    const root = render(React.createElement(CatalogDetailPage, { bundle, state: normalizeViewState('catalog-detail', { catalog: id, browseAll: 'true' }) as any,
      onNavigate: navigate, onOpenNode: navigate }));
    const rows = root.querySelectorAll('.catalog-record-row');
    assert.ok(rows.length > 0, id);
    const previews = rows.map(row => row.querySelector('p')?.textContent || '').filter(Boolean);
    assert.ok(previews.length > 0, id);
    assert.ok(previews.every(text => text.length <= 240), `${id} previews stay compact`);
    if (id === 'nist-800-171-rev2') {
      assert.match(rows[0].textContent, /Limit system access to authorized users/);
      assert.deepEqual(rows.slice(0, 3).map(row => row.querySelector('.catalog-record-title strong')!.textContent), ['3.1.1', '3.1.2', '3.1.3']);
    }
  }
});


test("STIG publication rows keep the compact rule layout and the full reader destination", () => {
  const bundle = sourceBootstrapFixture();
  const [record] = readDestinationNodes('disa-stig', node => node.node_type === 'stig_rule' && isBrowsableRecord(node)
    && String(node.metadata?.description || node.description).length > 240, true);
  assert.ok(record);
  bundle.runtime = createFederalGraphRuntime({ catalogs: bundle.catalogSummaries, sources: bundle.runtime.dataset.sources,
    nodes: [record], edges: [], evidence: [], findings: [] });
  bundle.catalogRecordsReady = true;
  const root = render(React.createElement(CatalogDetailPage, { bundle,
    state: normalizeViewState('catalog-detail', { catalog: 'disa-stig', browseAll: 'true' }) as any,
    onNavigate: navigate, onOpenNode: navigate }));
  const row = root.querySelector('.stig-rule-row');
  assert.ok(row);
  assert.equal(row.querySelector('p'), null, 'benchmark rows do not print the long record description');
  assert.ok(row.querySelector(`a[href="#/record/disa-stig/${encodeURIComponent(record.metadata.item_id)}"]`));
  assert.ok(String(record.metadata?.description || record.description).length > 240, 'the complete source statement stays in the record');
});


test("all accepted and v33 FedRAMP contexts survive compact target delivery with exact classes and sources", async () => {
  const registry = loadSourceRegistry(read('../../data/source-registry.json'));
  const bytes = readFileSync('tests/fixtures/fedramp/cr26-v33.json');
  const history = read('../../data/curated/fedramp-transition-mappings.json').historical_rules;
  const prior = buildFedramp2026FromBytes(readFileSync('tests/fixtures/fedramp/cr26-2026-11-02.json'), { publisher_inventory: {
    source_sha256: history.prior.sha256, source_byte_length: history.prior.byte_length,
  } });
  const next = buildFedramp2026FromBytes(bytes, { publisher_inventory: {
    source_sha256: history.current.sha256, source_byte_length: history.current.byte_length,
  } });
  assert.equal(prior.publisher_inventory.source_sha256, history.prior.sha256);
  assert.equal(next.publisher_inventory.source_sha256, history.current.sha256);
  const active = retainedFedrampCatalog.publisher_inventory.source_sha256;
  const editions = [
    [active === history.prior.sha256 ? retainedFedrampCatalog : prior, 79],
    [active === history.current.sha256 ? retainedFedrampCatalog : next, 409],
    ...(![history.prior.sha256, history.current.sha256].includes(active)
      ? [[retainedFedrampCatalog, retainedFedrampCatalog.source_inventory.control_context] as const]
      : []),
  ] as const;
  const catalogs = read('../../data/generated/catalog-bootstrap.json').catalog_bootstrap.catalogs;
  const originalFetch = globalThis.fetch;
  try {
    for (const [document, expectedCount] of editions) {
      const native = buildNodes(registry, { catalogs: [['fedramp-2026-catalog.json', 'fedramp-2026', 'fedramp-2026-rules', 'rule']], readCatalog: () => document });
      const contexts = native.nodes.filter((node: any) => node.node_type === 'control_context');
      assert.equal(contexts.length, expectedCount);
      const expectedIds = document.records.filter((record: any) => record.type === 'control_context').map((record: any) => record.id).sort();
      assert.deepEqual(contexts.map((node: any) => node.metadata.item_id).sort(), expectedIds);
      const targetIds = new Set(contexts.map((node: any) => controlContextTargetId(node.metadata.item_id)));
      const targets = readDestinationNodes('nist-800-53', node => targetIds.has(node.id));
      assert.equal(targets.length, targetIds.size);
      const nodes = [...contexts, ...targets];
      const state = { edges: [], evidence: [], findings: [] } as any;
      addControlContextEdges(state, registry, new Set(nodes.map((node: any) => node.id)), document);
      assert.deepEqual(state.findings, []);
      assert.equal(state.edges.length, expectedCount);
      const shards = buildAtlasNeighborhoodShards({ nodes, edges: state.edges });
      const byShard = new Map(shards.map((shard: any) => [shard.shard_id, shard]));
      let damaged = false;
      globalThis.fetch = (async input => {
        const url = String(input);
        if (url.includes('.json.gz')) return new Response('', { status: 404 });
        const match = /atlas-neighborhood\/([a-f0-9]+)\.json/.exec(url);
        assert.ok(match, url);
        const shard = structuredClone(byShard.get(match[1]));
        if (!shard) return new Response('', { status: 404 });
        if (damaged) for (const record of Object.values(shard.records) as any[]) {
          const context = record.nodes.find((node: any[]) => node[11]);
          if (context) context[11].id = 'fedramp-2026:CTL-WRONG';
        }
        return new Response(JSON.stringify({ atlas_neighborhood_shard: shard }));
      }) as typeof fetch;
      const topology = Promise.resolve({ catalog_bootstrap: { atlas_neighborhood: { shard_count: 8192, hash_algorithm: 'fnv1a-32' } } });
      for (const context of contexts) {
        clearRuntimeArtifactCache();
        const targetId = controlContextTargetId(context.metadata.item_id)!;
        const record = await loadAtlasNeighborhood(targetId, topology);
        assert.ok(record, targetId);
        const delivered = record.nodes.find(node => node.id === context.id)!;
        assert.ok(delivered, context.id);
        assert.deepEqual(delivered.metadata?.fedramp_scope, context.metadata.fedramp_scope, context.id);
        assert.equal(delivered.metadata?.source_locator, context.metadata.source_locator, context.id);
        assert.deepEqual(delivered.source_refs, context.source_refs, context.id);
        const raw = byShard.get(atlasNeighborhoodShardId(targetId))!.records[targetId];
        assert.equal(raw.nodes.find((node: any[]) => node[0] === context.id)[11].id, context.id);
        if (expectedCount === 79 || ['CTL-IA-05', 'CTL-SA-09-05', 'CTL-AC-02', 'CTL-AC-02-01', 'CTL-MA-04'].includes(context.metadata.item_id)) {
          const runtime = createFederalGraphRuntime({ nodes: record.nodes, edges: record.edges, evidence: state.evidence, findings: [], sources: registry.sources, catalogs,
            librarySearch: buildLibrarySearch({ nodes: record.nodes, edges: record.edges, sources: registry.sources }) });
          const root = render(React.createElement(ObjectDetailPage, { bundle: { runtime, catalogSummaries: catalogs } as any,
            state: normalizeViewState('library-detail', { node: targetId }) as any, onNavigate: navigate, onOpenGlossary: navigate, onOpenNode: navigate }));
          const folded = root.querySelector('[data-record-section="fedramp-context"]');
          assert.ok(folded, context.id);
          assert.ok(folded.querySelector('a[href="#/sources?source=fedramp-2026-rules"]'), context.id);
          assert.ok(folded.textContent.includes(context.metadata.item_id));
          if (!context.metadata.description) assert.ok(folded.querySelectorAll('h3').some(heading => /^Class /.test(heading.textContent)), context.id);
          for (const [classId, fields] of Object.entries(context.metadata.fedramp_scope.classes) as Array<[string, any]>) {
            const section = folded.querySelectorAll('section').find(section => section.querySelector('h3')?.textContent === `Class ${classId.toUpperCase()}`);
            if (fields.force !== undefined) assert.ok(section?.textContent.includes(fields.force), context.id);
          }
          const guidance = context.metadata.fedramp_scope.common.guidance?.[0];
          if (typeof guidance === 'string' && guidance.length > 30) {
            const compact = (value: string) => value.replace(/\s+/g, ' ').trim();
            assert.equal(compact(folded.textContent).split(compact(guidance)).length - 1, 1, `${context.id} guidance is not duplicated`);
          }
          assert.ok(!folded.textContent.includes('[object Object]'));
        }
      }
      damaged = true;
      clearRuntimeArtifactCache();
      await assert.rejects(loadAtlasNeighborhood(controlContextTargetId(contexts[0].metadata.item_id)!, topology), /does not match its record/);
    }
  } finally { globalThis.fetch = originalFetch; clearRuntimeArtifactCache(); }
});

test('the native SP1800-35 search projection keeps exact roster destinations sparse and scoped', () => {
  const catalog = read('../../data/nist-zt.json');
  const native = buildNodes(loadSourceRegistry(read('../../data/source-registry.json')), {
    catalogs: [['nist-zt.json', 'nist-zt', 'nist-sp-800-207', 'zt_publication']], readCatalog: () => catalog,
  });
  const search = buildLibrarySearch({ nodes: native.nodes, sources: [], edges: [] });
  const guide = search.documents.find((row: any) => row.id === 'nist-zt:SP1800-35');
  const roster = native.nodes.find((row: any) => row.id === guide.id).metadata.participation.participants;
  assert.equal(roster.length, catalog.records.filter((row: any) => row.type === 'zt_collaborator').length);
  assert.ok(roster.length > 0);
  assert.deepEqual(Object.keys(search.record_sections), [guide.id]);
  assert.deepEqual(guide.record_sections, roster.map(({ id, name }: any) => ({ id, name })));
  assert.ok(search.documents.filter((row: any) => row.id !== guide.id).every((row: any) => !Object.hasOwn(row, 'record_sections')));
  const participation = native.nodes.find((row: any) => row.id === guide.id).metadata.participation;
  const rendered = render(React.createElement(SourceSectionContent, { kind: 'participation', value: participation }));
  for (const participant of roster) {
    const entry = rendered.querySelector(`#participation-${participant.id}`);
    assert.ok(entry?.hasAttribute('data-route-return-focus'), participant.name);
    assert.equal(entry?.querySelector('h3')?.textContent, participant.name);
  }
  const fields = ['id', 'item_id', 'catalog_id', 'title', 'object_type', 'search_aliases'];
  const runtime = createFederalGraphRuntime({ nodes: [], sources: [], edges: [], evidence: [],
    librarySearch: { ...search, documents: [], indexed_transport: { format: 'columns-v1', fields,
      columns: fields.map(field => search.documents.map((row: any) => row[field])) } },
  });
  for (const participant of roster) {
    const result = runtime.searchLibrary(participant.name).find((row: any) => row.id === guide.id);
    assert.ok(result, participant.name);
    assert.deepEqual(recordSearchPatch(result, participant.name), { node: guide.id, recordSection: participant.id });
    assert.deepEqual(recordSearchPatch(native.nodes.find((row: any) => row.id === guide.id), participant.name), { node: guide.id, recordSection: participant.id });
  }
  for (const query of ['', 'Zero Trust', 'Trellix products', 'Trellix unknown']) {
    assert.deepEqual(recordSearchPatch(guide, query), { node: guide.id });
  }
  assert.deepEqual(recordSearchPatch({ ...guide, catalog_id: 'other' }, 'Trellix'), { node: guide.id });
  assert.deepEqual(recordSearchPatch({ ...guide, id: 'other:SP1800-35' }, 'Trellix'), { node: 'other:SP1800-35' });
  assert.deepEqual(recordSearchPatch({ ...guide, record_sections: [] }, 'Trellix'), { node: guide.id });
});

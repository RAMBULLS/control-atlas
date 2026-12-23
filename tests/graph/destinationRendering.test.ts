import { buildCmmcPublicCatalog, buildFips200Catalog } from '../../tools/importers/framework-adapters.mjs';
import cmmcSelection from '../../data/curated/cmmc-selected-requirements.json' with { type: 'json' };
import cmmcCatalog from '../../data/cmmc-practices.json' with { type: 'json' };
import nistPublications from '../../data/curated/nist-final-publications.json' with { type: 'json' };
import nist171 from '../../data/requirements-800-171.json' with { type: 'json' };
import nist172 from '../../data/requirements-800-172.json' with { type: 'json' };
import cuiCatalog from '../../data/cui-policy.json' with { type: 'json' };
import naraManifest from '../../data/nara-cui-registry-manifest.json' with { type: 'json' };
import fips200Selection from '../../data/curated/fips-200-requirements.json' with { type: 'json' };
import fips200Catalog from '../../data/fips-200.json' with { type: 'json' };
import retainedFedrampCatalog from '../../data/fedramp-2026-catalog.json' with { type: 'json' };
import { parse800171Catalog, parse800172Catalog } from '../../tools/normalizers/oscal-normalize.mjs';
import { recordPresentationContract, missingRequiredRecordFields } from '../../src/shared/record-presentation.mjs';
import { BaselineComparison } from "../../src/ui/pages/BaselineComparison";
import { EvidenceCard } from "../../src/ui/components/atlas-territory/RecordPanels";
import { buildFedramp2026FromBytes } from '../../scripts/build-fedramp-2026-catalog.mjs';
import { addDocumentRelationshipEdges, addCmmcProgramEdges, buildNodes, buildLibrarySearch, validateRecordPresentation } from '../../scripts/build-framework-data.mjs';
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
import { ToolRegistryDetail } from "../../src/ui/components/ToolRegistryDetail";
import { RecordPublishedText } from "../../src/ui/components/RecordPublishedText";
import { TopNav } from "../../src/ui/components/TopNav";
import { CheckboxFacet, WorkspaceTemplate } from "../../src/ui/components/WorkspaceTemplate";
import { HOME_SURFACE } from "../../src/shared/home-surface";
import { JOURNEYS } from "../../src/ui/lib/atlasJourneys";
import { homeMap } from "../../src/shared/home-surface-build";
import { normalizeViewState } from "../../src/ui/lib/viewState";
import { mergeResourceMembership, applyResourceAccessObservations } from "../../src/shared/resource-membership.mjs";

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const render = (element: React.ReactElement) => parse(renderToStaticMarkup(element));
const navigate = () => {};
const registry = read("../../data/compliance-tool-registry.json");
const dataset = read("../../data/commons-resource-dataset.json");
const geometry = read("../../data/curated/atlas-territory-geography.json");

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
    assert.ok(!Object.hasOwn(resource, "lastCheckedAt"));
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
  assert.match(root.textContent, /\[Assignment: time period\]/);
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
  const resource = dataset.resources.find((item: any) => item.id === "tool-disa-stig-viewer");
  assert.ok(resource);
  const membership = mergeResourceMembership(dataset.resources, registry);
  const root = render(React.createElement(CommonsDetailPage, { bundle: { commonsDataset: dataset,
    commonsSearchIndex: { documents: membership.resources } } as any,
    viewState: normalizeViewState("commons-detail", { id: resource.id }) as any, onNavigate: navigate }));
  assert.equal(root.querySelector("h1")!.textContent, resource.name);
  assert.equal(root.querySelector("a.resource-primary-link")!.getAttribute("href"), resource.canonicalUrl);
  assert.doesNotMatch(root.textContent, /Tool information retrieved/);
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
  assert.ok(root.querySelector('button[aria-label="Details for this publication"]'));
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
      const markup = renderToStaticMarkup(React.createElement(RecordPublishedText, { sections: contract.sections, metadata: node.metadata }));
      assert.ok(markup.includes("NIST lists this requirement as withdrawn."));
      for (const reference of node.metadata.publisher_withdrawal.references) {
        if (reference.target_id) assert.ok(markup.includes(`#/record/${catalog}/${reference.target_id}`));
        for (const url of reference.locations || []) assert.ok(markup.includes(url.replaceAll("&", "&amp;")));
      }
    }
    assert.deepEqual(missingRequiredRecordFields(recordPresentationContract(catalog, "requirement"), { description: "" }), ["description"]);
  }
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


test("all 126 NARA categories retain every authority and marking through the reader projection", () => {
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const document: any = cuiCatalog;
  assert.equal(naraManifest.results.length, document.records.filter((row: any) => row.metadata?.authorities).length);
  const projected = buildNodes(registry, { catalogs: [["cui-policy.json", "cui-policy", "isoo-cui-regulation", "policy"]], readCatalog: () => document });
  assert.deepEqual(projected.findings, []);
  const categories = projected.nodes.filter((node: any) => node.metadata.cui_registry);
  assert.equal(categories.length, 126);
  assert.equal(categories.reduce((total: number, node: any) => total + node.metadata.cui_registry.authorities.length, 0), 438);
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
      assert.ok(authority.authority_url.startsWith("https://www.archives.gov/files/cui/documents/"));
    }
    assert.ok(root.textContent.includes(detail.category_marking || "Not stated"), node.metadata.item_id);
    assert.equal(root.querySelector('a[href="' + detail.detail_url + '"]')?.textContent, "Open this NARA category");
    if (detail.designation === "MIXED") {
      assert.equal(original.metadata.parent_designation, "CUI-PROGRAM");
      assert.ok(root.textContent.includes("depending on the authority"));
    }
    if (node.metadata.item_id === "CATEGORY-AMMONIUM-NITRATE") {
      assert.ok(root.textContent.includes("CUI//SP-CRITAN"));
      assert.ok(root.textContent.includes("6 USC 488a(h)"));
    }
    if (node.metadata.item_id === "CATEGORY-CONTROLLED-SUBSTANCES") assert.ok(root.textContent.includes("table entry differs"));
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
  const state = { edges: [], evidence: [], findings: [] } as any;
  const ids = new Set(projected.nodes.map((node: any) => node.id));
  selected.requirements.forEach((entry: any) => ids.add(`nist-800-53:FAMILY-${entry.id}`));
  addDocumentRelationshipEdges(state, registry, ids);
  const edges = state.edges.filter((edge: any) => edge.source_node_id.startsWith("fips-200:"));
  assert.equal(edges.length, 17);
  assert.ok(edges.every((edge: any) => edge.publication_status === "editorial" && edge.confidence === "derived"));
});


test("all 20 critical software measures render all 148 ordered reference objects and named links", () => {
  const document = read("../../data/critical-software.json");
  const registry = loadSourceRegistry(read("../../data/source-registry.json"));
  const projected = buildNodes(registry, { catalogs: [["critical-software.json", "nist-critical-software", "nist-critical-software", "requirement"]], readCatalog: () => document });
  const measures = projected.nodes.filter((node: any) => node.node_type === "requirement");
  assert.equal(measures.length, 20);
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
  assert.equal(count, 148);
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

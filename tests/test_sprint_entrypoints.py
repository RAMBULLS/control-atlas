"""Structural contracts for side-effect entrypoints, paired with rendered/browser tests.

These checks inspect the real integration surfaces. They do not claim browser,
layout, source availability, or publisher-content verification.
"""
import json
import hashlib
import re
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def source(path):
    return (ROOT / path).read_text(encoding="utf-8")

class PrimaryLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.inside = False
        self.links = []
    def handle_starttag(self, tag, attributes):
        fields = dict(attributes)
        if tag == "nav" and fields.get("aria-label") == "Primary navigation":
            self.inside = True
        if self.inside and tag == "a":
            self.links.append(fields.get("href"))
    def handle_endtag(self, tag):
        if tag == "nav":
            self.inside = False

class SprintEntrypoints(unittest.TestCase):
    def test_static_entrypoints_keep_native_routes_and_shared_facts(self):
        html = source("src/index.html")
        links = PrimaryLinks()
        links.feed(html)
        self.assertEqual(links.links, ["#/", "#/atlas", "#/library", "#/compare", "#/resources", "#/pulse"])
        self.assertNotIn('popovertarget="initial-kit"', html)
        self.assertIn('data-static-route-summary', html)
        bootstrap = source("src/main.tsx")
        self.assertIn("../styles/home-entry.css", bootstrap)
        self.assertIn("await import('../styles/home-entry.css')", bootstrap)
        self.assertNotIn("import '../styles/home-entry.css';", bootstrap)
        self.assertIn("if (!isHomeHash() || reactBoot) return;", bootstrap)
        self.assertIn("staticRoutePersistent", bootstrap)
        self.assertIn("rememberStaticHome();", bootstrap)
        self.assertIn("const queryIndex = hashRoute.indexOf('?')", bootstrap)
        self.assertNotIn("new URL(hashRoute, window.location.origin)", bootstrap)
        self.assertIn("homeAreaLabel(area.name.lines)", source("src/ui/pages/HomePage.tsx"))
        self.assertIn("homeAreaLabel(a.name.lines)", source("vite.config.ts"))
        static_navigation = bootstrap[bootstrap.index("function navigateFromStaticHome("):bootstrap.index("function focusSearchResultsWhenReady(")]
        self.assertLess(static_navigation.index("saveScrollPosition();"), static_navigation.index("window.history.pushState("))
        self.assertIn("caNavKey: nextNavigationKey()", static_navigation)
        self.assertIn("notifyRouteCommitted();", static_navigation)
        home_memory = source("src/ui/lib/homeDisclosure.ts")
        self.assertIn("const homeAreaSelections = new Map<number, string>()", home_memory)
        self.assertIn("homeAreaSelections.set(navigationKey, value)", home_memory)
        shell = source("src/public/progressive-shell.js")
        self.assertIn("sharedCopy(\"pulse\")", shell)
        self.assertIn("aria-pressed", shell)
        self.assertIn("data-home-reset", shell)
        self.assertNotIn("window.location.hash = '/atlas?atlasLimb='", shell)
        build = source("vite.config.ts")
        self.assertIn("homeSurface.pulse.changes", build)
        self.assertIn('<div class="home-briefing-actions">', build)
        self.assertIn('data-route-return-focus data-route=', build)
        self.assertIn('id="home-topic-${escapeHtml(topic.id)}"', build)
        self.assertIn("change.download.href", build)
        self.assertIn("JSON.stringify(homeSurface)", build)
        self.assertIn("data/resource-ecosystem-disposition.json", build)

    def test_routes_preserve_scope_and_human_control_of_arrival(self):
        app = source("src/ui/App.tsx")
        self.assertLess(app.index("saveScrollPosition();"), app.index("window.history.pushState("))
        self.assertIn('if (changesWorkspace) scrollToTop();', app)
        self.assertIn('if (event.type === "popstate")', app)
        self.assertIn('window.addEventListener(ROUTE_COMMITTED_EVENT, syncLocation)', app)
        self.assertIn('window.removeEventListener(ROUTE_COMMITTED_EVENT, syncLocation)', app)
        self.assertIn('syncLocation(new Event(ROUTE_COMMITTED_EVENT))', app)
        self.assertIn('serializeHashLocation(latestNavStateRef.current)', app)
        self.assertIn("[readyState, routeScopePending, viewState, bundle, location.restorationAttempt]", app)
        self.assertIn('if (readyState !== "true") return;', app)
        orientation = source("src/ui/lib/routeOrientation.ts")
        self.assertIn('element.focus({ preventScroll: true })', orientation)
        self.assertIn("routeRestoration.interrupted", orientation)
        # uiStateContracts.test.ts executes both viewport edges, including
        # fractional and one-pixel clipping. Only check the integration here.
        restore = orientation.split("export function restoreSavedRouteFocus()", 1)[1].split("\n}", 1)[0]
        self.assertIn("visibleHeaderBottom()", restore)
        self.assertIn("window.innerHeight", restore)
        self.assertIn("window.scrollBy(", restore)
        self.assertIn('scrollPositions.set(getNavigationKey(), window.scrollY)', orientation)
        self.assertIn('window.addEventListener("scroll", remember, { passive: true })', orientation)
        self.assertIn('useEffect(trackRouteScroll, [])', app)
        self.assertIn('restoreReadyRoutePosition();', app)
        self.assertIn('const restorationKey = getNavigationKey();', app)
        self.assertIn('const restorationRoute = serializeHashLocation(viewState);', app)
        self.assertIn('isRouteRestorationPending(restorationKey, location.restorationAttempt)', app)
        self.assertIn('serializeHashLocation(parseHashLocation(current.pathname, current.search)) === restorationRoute', app)
        self.assertIn('if (!ownsRestoration()) return;', app)
        self.assertIn('if (!ownsRestoration()) { observer.disconnect(); return; }', app)
        self.assertIn('getNavigationKey() === expectedKey', orientation)
        # The history and input cases execute in uiStateContracts.test.ts.
        self.assertIn('scheduleRouteHeadingFocus(', app)
        self.assertIn('export function scheduleRouteHeadingFocus(', orientation)
        self.assertIn('routeRestoration.interrupted || returnFocusTargets.has(key)', orientation)
        self.assertIn('const y = scrollPositions.get(key);', orientation)
        home = source("src/ui/pages/HomePage.tsx")
        self.assertIn('selectedHomeArea(navigationKey)', home)
        self.assertIn('rememberHomeArea(navigationKey, value)', home)
        library = source("src/ui/components/LibraryEntrance.tsx")
        self.assertIn('arrivalFor(navigationKey)', library)
        self.assertIn('seed: previous.seed, turn: previous.turn + 1', library)
        self.assertIn('const turn = arrival.seed + arrival.turn', library)
        self.assertIn('rememberedTurns.set(navigationKey, next)', library)
        self.assertIn('useEffect(scheduleSavedRouteFocus,', library)
        self.assertIn('if (isRouteRestorationPending(key, attempt)) restoreSavedRouteFocus()', orientation)
        self.assertIn('[terms, navigationKey]', library)
        self.assertNotIn('let rememberedTurn =', library)
        self.assertIn('"wheel", "touchstart", "pointerdown", "keydown"', source("src/ui/lib/homeDisclosure.ts"))
        self.assertIn("window.addEventListener('popstate', beginRouteRestoration)", source("src/main.tsx"))
        bootstrap = source("src/main.tsx")
        self.assertIn("connectRouteRestoration();", bootstrap)
        focus_request = bootstrap[bootstrap.index("function focusSearchResultsWhenReady()"):bootstrap.index("function connectStaticSearch()")]
        self.assertIn("cancelSearchResultsFocus();", focus_request)
        self.assertIn("if (canceled) return false", focus_request)
        self.assertIn("window.location.hash !== requestedHash", focus_request)
        self.assertIn('if (event.isTrusted) cleanup()', focus_request)
        self.assertIn('"pointerdown", "keydown", "wheel", "touchstart"', focus_request)
        self.assertNotIn("beginRouteRestoration();", app)
        history_owner = source("src/ui/lib/homeDisclosure.ts")
        self.assertIn('window.history.scrollRestoration = "manual"', history_owner)
        self.assertIn('window.addEventListener("pagehide"', history_owner)
        persisted = history_owner[history_owner.index("function persistEntryScrollPosition("):]
        self.assertRegex(persisted, r"(?s)const (\w+) = window\.scrollY;.*?caScrollY: \1\b.*?window\.history\.replaceState\(next,")
        self.assertIn('if (routeRestoration.key !== null) return;', persisted)
        anchors = source("styles/orbital.css")
        self.assertIn('#root:has(.catalog-detail-page[data-records-loading="true"])', anchors)
        self.assertIn('#root[data-route-transition="pending"]', anchors)
        catalog = source("src/ui/pages/CatalogDetailPage.tsx")
        self.assertIn('data-records-loading={!recordsLayoutSettled', catalog)
        self.assertIn('requestAnimationFrame(() => setRecordsLayoutSettled(true))', catalog)
        self.assertIn('window.addEventListener("scrollend", settled', history_owner)
        self.assertIn('if (routeRestoration.key !== null) return;', history_owner)
        self.assertIn('persistEntryScrollPosition();', history_owner)
        self.assertIn('activeEntryKey !== null && activeEntryKey !== nextKey && routeRestoration.key === null', history_owner)
        self.assertIn('routeScrollPositions.set(activeEntryKey, window.scrollY)', history_owner)
        boundary = history_owner[history_owner.index('export function beginRouteRestoration('):history_owner.index('export function connectRouteRestoration()')]
        self.assertLess(boundary.index('routeScrollPositions.set(activeEntryKey, window.scrollY)'), boundary.index('routeRestoration.key = nextKey'))
        self.assertIn('routeBundle.catalogRecordsReady !== false', app)
        self.assertIn('reader.dataset.recordsLoading === "true"', app)
        self.assertIn('new MutationObserver(() => restoreReadyRoute())', app)
        self.assertIn('if (y !== undefined && y > available + 1) return;', orientation)

        self.assertIn('behavior: "instant"', orientation)
        self.assertNotIn('behavior: "auto"', orientation)
        self.assertIn('active.matches("[data-route-return-focus][id]")', source("src/ui/lib/homeDisclosure.ts"))
        self.assertNotIn("from './ui/lib/routeOrientation'", source("src/main.tsx"))
        self.assertIn('routeReturnFocusTargets as returnFocusTargets', orientation)
        self.assertIn('getAttribute("href") === target.href', orientation)
        state = source("src/ui/lib/viewState.ts")
        self.assertIn('libraryCollection(incoming.collection || "")', state)
        self.assertIn('setIfValue(params, "collection", state.collection)', state)
        self.assertIn('setIfValue(params, "q", state.query)', state)
        self.assertIn('referencePresence', state)
        hashes = source("src/ui/lib/hashRoutes.ts")
        self.assertIn('"/pulse": "pulse"', hashes)
        identity = source("src/ui/lib/routeIdentity.ts")
        for parser in (state, identity):
            self.assertIn('from "../../shared/resource-categories.mjs"', parser)
            self.assertNotIn('from "./resourcesDirectory.mjs"', parser)
        categories = source("src/shared/resource-categories.mjs")
        self.assertNotRegex(categories, r"(?m)^\s*import\b")
        self.assertIn("export function resourceCategoryId(value)", categories)
        self.assertIn("export function resourceCategoryFor(resource)", categories)
        self.assertIn('new Set(["category", "event", "page"])', identity)
        self.assertIn("return canonicalizeReadableHashLocation(input)", identity)
        self.assertIn("if (!(error instanceof URIError)) throw error", identity)
        self.assertIn('const decoded = decodeURIComponent(initialPath)', identity)
        navigation = source("src/ui/lib/navigation.ts")
        self.assertIn('view: "pulse"', navigation)
        self.assertIn('view: "commons"', navigation)
        readiness = source("src/ui/lib/navigationState.ts")
        self.assertIn('view === "pulse"', readiness)

    def test_reader_news_uses_existing_admitted_evidence_not_processing_counts(self):
        producer = source("scripts/build-pulse-artifact.mjs")
        self.assertIn('"data/disa-artifact-manifest.json"', producer)
        self.assertIn("benchmarks,", producer)
        self.assertIn("[...pulse.events, ...pulse.briefing]", producer)
        news = source("scripts/lib/pulse.mjs")
        self.assertIn("publisher_upload_date", news)
        self.assertIn("accepted_filename_coverage", news)
        self.assertIn("row.disposition !== 'active_manual_candidate'", news)
        self.assertIn("buildPulseBenchmarkScopes", producer)
        self.assertIn("current_snapshot_presence", news)
        self.assertIn("const briefing = pulseBriefing([...found.values()].filter(readerVisible), disaManifest, benchmarks)", news)
        self.assertIn("earliest_retained_date: briefing.at(-1)?.date ?? null", news)
        self.assertIn("complete_publisher_history: false", news)
        home = source("src/shared/home-surface-build.ts")
        self.assertIn("const ordered = pulse.briefing ?? [...pulse.events].sort", home)
        self.assertIn("event.download", home)
        model = source("src/shared/home-surface.ts")
        self.assertIn("download?:", model)
        checks = source("scripts/verify-source-truth.mjs")
        self.assertEqual(checks.count("checkedAt: sourceCheckedAt("), 4)
        self.assertNotRegex(checks, r"checkedAt: (?:source|publication|artifact)\.retrieved_at")

    def test_source_truth_checks_keep_all_original_rows_in_bounded_shard_traversal(self):
        checks = source("scripts/verify-source-truth.mjs")
        self.assertIn("function* readShards(kind)", checks)
        self.assertIn("yield* JSON.parse", checks)
        for kind in ["nodes", "edges", "evidence"]:
            self.assertIn(f"readShards('{kind}')", checks)
            self.assertIn(f"verifiedRows.{kind}", checks)
        for validation in ["validateAssertion(", "validateClaimEvidence(", "validateEntity("]:
            self.assertIn(validation, checks)
        self.assertNotIn("readShards('nodes').map", checks)

    def test_resource_membership_does_not_promote_registry_claims(self):
        index = source("scripts/build-commons-index.mjs")
        self.assertIn("mergeResourceMembership(dataset.resources, toolRegistry)", index)
        self.assertIn("membershipAudit: membership.audit", index)
        self.assertIn("accessObservation: res.accessObservation", index)
        self.assertIn("applyResourceAccessObservations(membership.resources, accessObservations)", index)
        detail = source("src/ui/pages/CommonsDetailPage.tsx")
        self.assertIn('registryResource?.membershipKind === "tool_registry_projection"', detail)
        self.assertIn("registryResource?.toolRegistry ? <ToolRegistryFacts", detail)
        self.assertIn("<ToolRegistryDetail", detail)
        directory = source("src/ui/pages/CommonsPage.tsx")
        self.assertIn("toolRegistry.statusLabel", directory)
        self.assertIn("resource.publicAccessNotes", directory)
        self.assertIn('label="Resource categories"', directory)

    def test_comparison_requires_validated_inventory_and_keeps_unmapped_records(self):
        loader = source("src/ui/lib/runtimeLoader.ts")
        self.assertIn("loadInventories([state.source])", loader)
        self.assertIn("Invalid content inventory", loader)
        self.assertIn('Invalid comparison artifact path', loader)
        export = source("src/ui/lib/compareExport.ts")
        self.assertIn("if (!row.targets?.length)", export)
        self.assertIn("No documented reference in this crosswalk", export)
        page = source("src/ui/pages/ComparePage.tsx")
        self.assertIn('summary={SITE_COPY.routes.compare.purpose}', page)
        self.assertIn("completeCompareInventory", page)
        self.assertIn('referencePresence: "all"', page)
        self.assertIn('targets.includes(state.target) ? state.target : ""', page)
        self.assertNotIn('setResultQuery', page)

    def test_main_destinations_consume_shared_copy_and_keep_search_on_the_page(self):
        copy = source("src/shared/site-copy.mjs")
        self.assertRegex(copy, r'resources: Object.freeze\(\{\s*title: "Resources",\s*purpose:\s*"Find tools, official sites and practitioner communities\."')
        self.assertRegex(copy, r'sources: Object.freeze\(\{\s*title: "Sources",\s*purpose:\s*"Browse the original publications and source files\."')
        library = source("src/ui/pages/ExplorePage.tsx")
        self.assertIn("libraryEntranceDocuments(bundle.runtime.dataset.librarySearch)", library)
        self.assertIn("state.collection", library)
        self.assertNotIn("requestAnimationFrame", library[library.index("onSearch={() => {"):library.index("onSortChange=")])
        register = source("src/ui/pages/SourcesPage.tsx")
        self.assertIn("summary={SITE_COPY.routes.sources.purpose}", register)
        self.assertNotIn('eyebrow={eyebrow}', register)
        atlas = source("src/ui/pages/AtlasTerritoryPage.tsx")
        self.assertIn("summary={SITE_COPY.routes.atlas.purpose}", atlas)
        workspace = source("src/ui/components/WorkspaceTemplate.tsx")
        self.assertNotIn("createPortal", workspace)
        self.assertIn('value={props.queryDraft}', workspace)
        context = source("src/ui/components/OrbitalContextBar.tsx")
        self.assertIn('case "pulse":', context)

    def test_wide_resources_keeps_every_entry_legible_without_changing_phone_layout(self):
        styles = source("styles/resources.css")
        directory = source("src/ui/pages/CommonsPage.tsx")
        self.assertIn("@media (min-width: 80rem)", styles)
        self.assertIn("#app .resource-catalog-grid.workspace-result-list", styles)
        self.assertIn("grid-template-columns: repeat(2, minmax(0, 1fr))", styles)
        self.assertIn("{filtered.map((resource)", directory)
        self.assertNotIn("RESOURCE_PAGE_SIZE", directory)
        self.assertNotIn("pageResources", directory)

        self.assertIn(".resource-catalog-grid .workspace-result-row__content", styles)
        self.assertIn("grid-auto-rows: max-content", styles)
        self.assertIn("align-self: start", styles)

    def test_supporting_directory_parse_uses_the_existing_off_thread_transport(self):
        loader = source("src/ui/lib/runtimeLoader.ts")
        self.assertIn('path.includes("library-search") || path.includes("commons-search-index")', loader)
        self.assertIn("await handlers.onRecordRendered?.(officialPhase.bundle)", loader)
        self.assertLess(loader.index("await handlers.onRecordRendered?.(officialPhase.bundle)"), loader.index("const [spineArtifact, commonsIndex"))
        self.assertIn("await parseJsonResponseOffThread(decompressedResponse)", loader)
        self.assertIn("await parseJsonResponseOffThread(fallbackResponse)", loader)

    def test_record_context_uses_existing_producer_without_a_whole_directory(self):
        producer = source("scripts/build-commons-index.mjs")
        loader = source("src/ui/lib/runtimeLoader.ts")
        self.assertIn("contextualResourceProjection(indexDocuments, context)", producer)
        self.assertIn("resourceContextFile(context)", producer)
        self.assertIn("for (const context of RESOURCE_CONTEXT_IDS)", producer)
        self.assertIn("artifactPath(resourceContextFile(plan.recordNodeId))", loader)
        self.assertIn('handlers.searchOverlayOpen\n            ? "./data/generated/commons-search-index.json"', loader)

    def test_pulse_pointers_use_one_producer_and_never_join_record_requests(self):
        producer = source("scripts/build-pulse-artifact.mjs")
        loader = source("src/ui/lib/runtimeLoader.ts")
        self.assertIn('buildPulsePointers(pulse.briefing, registry)', producer)
        self.assertIn('join(directory, "pulse-links.json")', producer)
        self.assertIn('plan.catalogId || plan.officialFiles', loader)
        self.assertIn('routePhase.bundle.pulsePointers,', loader)
        self.assertIn('optionalArtifact<unknown>(artifactPath("pulse-links.json"), null)', loader)
        sources = source("src/ui/pages/SourcesPage.tsx")
        catalog = source("src/ui/pages/CatalogDetailPage.tsx")
        self.assertIn('scope={{ sourceId: row.id }}', sources)
        self.assertIn('scope={{ fileUrl: row.artifactLink || row.officialLink }}', sources)
        self.assertIn('family: benchmark?.name, edition: release?.version', catalog)

    def test_home_uses_one_full_width_container_and_native_readable_footer_links(self):
        style = source("styles/home-entry.css")
        shell = source("src/index.html")
        self.assertIn(".home-entry.home-curated > .home-wrap", style)
        self.assertIn("display: block", style)
        self.assertIn("max-width: 1200px", style)
        self.assertIn('aria-label="Footer navigation"', shell)
        self.assertIn('href="#/guides" data-route="#/guides" data-route-return-focus', shell)
        self.assertIn(".home-entry.home-curated .home-briefing li a", style)
        self.assertIn("min-height: 44px", style)

    def test_immediate_resource_selection_preserves_native_input_and_route_state(self):
        page = source("src/ui/pages/CommonsPage.tsx")
        styles = source("styles/resources.css")
        self.assertIn("const [selectionDraft, setSelectionDraft]", page)
        self.assertIn("event.currentTarget.checked", page)
        self.assertLess(page.index("setSelectionDraft(next)"), page.index("update({ selectedResources: next })"))
        self.assertIn("setSelectionDraft(state.selectedResources", page)
        self.assertIn(".workspace-template:has(#resources-results) .compare-tray", styles)
        self.assertIn("position: static", styles)
        self.assertIn('aria-describedby={accessNoteId} href={resource.canonicalUrl}', page)

    def test_reused_site_artifacts_deliver_the_current_small_projections(self):
        builder = source("tools/build-static-site.mjs")
        self.assertIn('cpSync(join(ROOT, "data/generated/pulse-links.json"), join(DIST, "data/generated/pulse-links.json"))', builder)
        self.assertIn('cpSync(join(ROOT, "data/generated/resource-context"), join(DIST, "data/generated/resource-context"), { recursive: true })', builder)
        self.assertLess(builder.index('data/generated/pulse-links.json'), builder.index('Compressing changed JSON files'))

    def test_stig_density_preserves_native_targets_without_redundant_row_padding(self):
        styles = source("styles/publication-trust.css")
        self.assertIn("#app .catalog-record-list .catalog-record-row.stig-rule-row", styles)
        self.assertIn("padding: 0 8px", styles)
        self.assertIn("min-height: 44px", styles)
        self.assertIn(".catalog-record-title", styles)
        actions = styles[styles.index('#app .catalog-source-actions :is('):]
        actions = actions[:actions.index('}')]
        self.assertIn('min-height: 44px', actions)
        self.assertNotIn('min-height: 36px', actions)

    def test_record_fit_uses_one_initial_observer_measurement_and_retains_resize_recovery(self):
        page = source("src/ui/pages/ObjectDetailPage.tsx")
        fit = page[page.index("const evaluateFit ="):page.index("}, [hasActiveRecord, state.node])")]
        self.assertNotIn("    evaluateFit();", fit)
        self.assertIn("new ResizeObserver(evaluateFit)", fit)
        self.assertIn("resizeObserver.observe(sidebar)", fit)
        self.assertIn("resizeObserver.observe(header)", fit)
        self.assertIn('window.addEventListener("resize", evaluateFit)', fit)
        self.assertIn('window.visualViewport?.addEventListener("resize", evaluateFit)', fit)
        self.assertIn("resizeObserver.disconnect()", fit)
        self.assertIn('window.removeEventListener("resize", evaluateFit)', fit)

    def test_component_tests_use_the_real_app_jsx_transform(self):
        scripts = json.loads(source("package.json"))["scripts"]
        app = json.loads(source("tsconfig.app.json"))
        self.assertEqual(app["compilerOptions"]["jsx"], "react-jsx")
        self.assertEqual(scripts["test:graph"].count("--tsconfig tsconfig.app.json"), 2)
        self.assertIn("register-ssr-css.mjs", scripts["test:graph"])
        self.assertIn("--tsconfig tsconfig.app.json", scripts["test:record-presentation"])

    def test_resource_desktop_tiles_cover_the_complete_unscaled_composition(self):
        visual = source("tests/e2e/visual-regression.spec.mjs")
        self.assertIn("top < bottom; part += 1", visual)
        self.assertIn("Math.min(viewport.height - clipTop, bottom - top)", visual)
        self.assertIn("expect(top).toBe(coveredThrough)", visual)
        self.assertIn("expect(coveredThrough).toBe(bottom)", visual)
        self.assertIn("width: right - x", visual)
        self.assertIn("expect(baselineTiles).toEqual(expectedTiles.sort())", visual)
        self.assertLess(visual.index("const baselineTiles ="), visual.index("await expect.soft(page).toHaveScreenshot(name"))
        self.assertNotIn("maxDiffPixelRatio", visual)
        self.assertIn("fullPage: false, clip: { x, y: clipTop", visual)
        self.assertIn("expect(clipTop).toBeGreaterThanOrEqual(viewport.obstruction)", visual)
        self.assertIn("top = coveredThrough", visual)

    def test_running_suites_include_actual_rendering_and_source_contracts(self):
        scripts = json.loads(source("package.json"))["scripts"]
        self.assertIn("test_sprint_entrypoints.py", scripts["test:data"])
        self.assertIn("tests/graph/destinationRendering.test.ts", scripts["test:graph"])
        self.assertIn("tests/graph/pulseRendering.test.ts", scripts["test:graph"])
        self.assertIn("tests/graph/compareInventory.test.ts", scripts["test:graph"])
        self.assertIn("tests/e2e/destination-headers.spec.mjs", scripts["test:e2e:smoke"])
        self.assertIn("tests/e2e/library-entrance.spec.mjs", scripts["test:e2e:smoke"])
        self.assertIn("tests/e2e/navigation-fidelity.spec.mjs", scripts["test:e2e:smoke"])
        self.assertIn("tests/e2e/template-factory.spec.mjs", scripts["test:e2e:smoke"])
        self.assertIn("tests/e2e/analytics-consent-delivery.spec.mjs", scripts["test:e2e:smoke"])
        self.assertIn("tests/e2e/analytics-consent-delivery.spec.mjs", scripts["lint"])
        self.assertNotIn("||", scripts["test:graph"])

    def test_cio_library_access_warning_does_not_claim_retirement_or_a_new_verification(self):
        resources = json.loads(source("data/commons-resource-dataset.json"))["resources"]
        cio = next(row for row in resources if row["id"] == "portal-dod-cio-library")
        observations = json.loads(source("data/resource-ecosystem-disposition.json"))["accessObservations"]
        observation = next(row for row in observations if row["resourceId"] == cio["id"])
        self.assertIn("HTTP 403", observation["note"])
        self.assertEqual(observation["observedOn"], "2026-12-17")
        self.assertEqual(observation["outcome"], "access_denied")
        self.assertEqual(cio["lifecycle"]["status"], "unknown")
        self.assertEqual(cio["lastCheckedAt"], "2026-08-03")
        self.assertEqual(cio["canonicalUrl"], "https://dowcio.war.gov/Library/")
        self.assertEqual(cio["alternateUrls"], ["https://dodcio.defense.gov/Library/DoD/"])

    def test_record_overview_stays_navigable_in_the_visible_single_column_rail(self):
        styles = source("styles/record-detail.css")
        self.assertRegex(styles, r"record-template-sidebar #section-overview \.record-source-facts\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)")
        detail = source("src/ui/pages/ObjectDetailPage.tsx")
        self.assertIn('id: "section-overview", label: "Overview"', detail)
        self.assertIn('<div id="section-overview">', detail)
        self.assertLess(detail.index('<RecordPublishedText'), detail.index('<div id="section-overview">'))

    def test_reference_dispositions_preserve_the_unadmitted_statute_boundary(self):
        registry = json.loads(source("data/resource-ecosystem-disposition.json"))
        fisma = next(row for row in registry["candidates"] if row["candidate"] == "Federal Information Security Modernization Act (FISMA 2014)")
        self.assertEqual(fisma["disposition"], "rejected")
        self.assertIn("supporting material only", fisma["actionTaken"])
        self.assertIn("Not ingested as a statute reader", fisma["actionTaken"])
        self.assertNotIn("routed to Library", fisma["actionTaken"])
        self.assertEqual(fisma["canonicalUrl"], fisma["evidence"])

    def test_withdrawn_product_announcement_keeps_dates_in_the_derived_audit(self):
        presentation = json.loads(source("data/pulse-presentation.json"))
        rows = presentation.get("features", presentation.get("entries", []))
        omitted = [row for row in rows if row.get("reader_visibility") == "omit"]
        self.assertEqual(len(omitted), 1)
        self.assertNotIn("shipped_at", omitted[0])
        self.assertNotIn("checked_at", omitted[0])
        producer = source("scripts/lib/pulse.mjs")
        self.assertIn('reader_visibility', producer)
        self.assertIn('readerVisible', producer)

    def test_shared_headers_and_browse_entrances_use_the_actual_orbital_system(self):
        workspace = source("src/ui/components/WorkspaceTemplate.tsx")
        self.assertLess(workspace.index("{props.entrance}"), workspace.index('advancedMode === "disclosure"'))
        self.assertIn('advancedMode === "visible" ? controls : null', workspace)
        self.assertIn('className="workspace-disclosed-facets"', workspace)
        research = source("styles/research.css")
        self.assertNotIn('body #app .page-header h1,', research)
        self.assertNotIn('grid-template-rows: 46px 44px 46px', research)
        self.assertIn('grid-template-rows: 46px 44px', research)
        self.assertIn('#root .global-query:not([hidden]),', research)
        self.assertNotIn('#root .global-query,', research)
        orbital = source("styles/orbital.css")
        self.assertRegex(orbital, r'\.mission-page-header h1[^}]*var\(--ca-font-display\)')
        layout = source("styles/library-workspace.css")
        self.assertIn('data-advanced-mode="visible"', layout)
        self.assertIn('.workspace-disclosed-facets', layout)
        self.assertIn('grid-template-columns: repeat(2, minmax(0, 1fr))', layout)
        self.assertIn('nav[aria-label="Matching publications"]', layout)
        self.assertIn('min-width: 0;', layout)
        self.assertIn('className="button button--secondary workspace-mobile-filter-button workspace-filter-button"', workspace)
        self.assertIn('preserveWorkspaceFilters', workspace)
        self.assertIn('onEscapeKeyDown={(event)', workspace)
        self.assertIn('details.workspace-facet-group[open]', workspace)
        self.assertIn('facet.open = false', workspace)
        self.assertRegex(workspace, r'workspace-mobile-filter-button[\s\S]*workspace-filter-sheet[\s\S]*workspace-facet-rail')
        atlas = source("styles/atlas-territory.css")
        self.assertIn('.atl--mobile .atl-journeys__list { display: grid;', atlas)
        self.assertIn('grid-template-columns: repeat(3,minmax(0,1fr))', atlas)
        self.assertIn('min-height: 44px', atlas)
        self.assertIn('white-space: normal', atlas)
        self.assertNotIn('#app .workspace-template:has(#library-results) .page-header h1', layout)

    def test_guardian_includes_the_actual_pulse_route_and_filter_recovery(self):
        matrix = json.loads(source("config/experience-guardian/route-matrix.json"))
        self.assertIn("pulse", matrix["activeRoutes"])
        states = {row["id"]: row for row in matrix["states"] if row["route"] == "pulse"}
        self.assertEqual(states["pulse"]["path"], "/#/pulse")
        self.assertEqual(states["pulse-databases"]["path"], "/#/pulse?category=Databases")
        self.assertEqual(states["pulse-empty"]["path"], "/#/pulse?category=not-a-category")
        for row in states.values():
            self.assertEqual(row["viewports"], ["desktop", "mobile"])
            self.assertIn(row["recoveryContract"], matrix["recoveryContracts"])

    def test_production_entrypoints_have_executable_native_route_checks(self):
        scripts = json.loads(source("package.json"))["scripts"]
        workflow = source(".github/workflows/ci.yml")
        self.assertIn("npm run test:graph", scripts["test"])
        self.assertIn("npm run test:data", scripts["test"])
        self.assertRegex(workflow, r"(?m)^ +-[ ]run: npm test$")
        self.assertIn("run: npm run test:e2e:run -- --shard=", workflow)
        expected = {
            "src/index.html": "tests/e2e/home-atlas-pulse.spec.mjs",
            "src/main.tsx": "tests/e2e/home-atlas-pulse.spec.mjs",
            "src/ui/lib/runtimeLoader.ts": "tests/e2e/compare-publication-entrance.spec.mjs",
            "src/ui/pages/PulsePage.tsx": "tests/graph/pulseRendering.test.ts",
        }
        for path, proof in expected.items():
            with self.subTest(path=path):
                self.assertTrue(source(path).strip())
                self.assertTrue(source(proof).strip())
                suite = "test:graph" if "/graph/" in proof else "test:e2e:smoke"
                self.assertIn(proof, [item.removeprefix("./") for item in scripts[suite].split()])
                self.assertNotIn("||", scripts[suite])
        pulse = source("src/ui/pages/PulsePage.tsx")
        self.assertIn('fetch("./data/generated/pulse.json", { signal: controller.signal })', pulse)
        self.assertNotIn("https://", pulse)

    def test_styles_keep_shared_targets_and_orbital_type_without_white_reading_panels(self):
        paths = ("styles/category-buttons.css", "styles/home-entry.css", "styles/library-entrance.css", "styles/pulse.css", "styles/compare.css", "styles/orbital.css")
        styles = {path: source(path) for path in paths}
        self.assertRegex(styles["styles/category-buttons.css"], r"min-height:\s*44px")
        self.assertIn("aria-current=page", styles["styles/category-buttons.css"])
        self.assertIn("prefers-reduced-motion", styles["styles/library-entrance.css"])
        self.assertIn("--ca-font-display", styles["styles/home-entry.css"])
        self.assertNotIn("#ffffff", styles["styles/pulse.css"].lower())
        self.assertIn("primary-nav", styles["styles/orbital.css"])
        self.assertIn('grid-template-columns:repeat(2,minmax(0,1fr))', styles["styles/compare.css"])

class FullSweepReaderIntegration(unittest.TestCase):
    def test_library_secondary_controls_leave_actual_results_direct(self):
        page = source("src/ui/pages/ExplorePage.tsx")
        self.assertIn('secondaryControls={<>', page)
        self.assertIn('? "disclosure" : "hidden"', page)
        self.assertLess(page.index('secondaryControls={<>'), page.index('resultsId="library-results"'))
        self.assertIn('aria-label="Group results by publication"', page)
        self.assertIn('aria-label="Result kinds"', page)
        self.assertIn('aria-label="Matching publications"', page)

    def test_library_family_links_consume_exact_destinations_and_the_existing_page_scopes_all_catalogs(self):
        component = source("src/ui/components/LibraryEntrance.tsx")
        self.assertIn('libraryEntranceDestination(term, catalogs)', component)
        self.assertIn('view={destination.view}', component)
        self.assertIn('patch={destination.patch}', component)
        page = source("src/ui/pages/CatalogDetailPage.tsx")
        self.assertIn('(!state.family || record.metadata?.family === state.family)', page)
        loader = source("src/ui/lib/runtimeLoader.ts")
        self.assertIn('(group) => group.name === plan.catalogFamily', loader)
        self.assertIn('catalog-records/${selectedPublishedGroup.path}', loader)

    def test_constellation_motion_uses_stationary_targets_and_locks_only_engaged_labels(self):
        styles = source("styles/library-entrance.css")
        component = source("src/ui/components/LibraryEntrance.tsx")
        self.assertIn('.library-star {position:absolute;min-height:44px;', styles)
        self.assertIn(".library-star[data-engaged='true'] .library-star-drift", styles)
        self.assertNotIn('.library-constellation:hover', styles)
        self.assertNotIn('.library-constellation:focus-within', styles)
        self.assertIn('data-paused={paused || reduced}', component)
        self.assertIn('if (paused || engaged || reduced || hidden || category)', component)
        self.assertIn('calc(var(--term-sway-x,8px) * -1)', styles)
        self.assertIn('var(--term-sway-y,7px)', styles)
        self.assertIn("'--term-sway-x'", component)
        self.assertIn("'--term-sway-y'", component)
        self.assertIn('translate(0,var(--term-sway-y,7px))', styles)
        self.assertIn('@media(prefers-reduced-motion:reduce){.library-star-drift,.library-passing-trace {animation:none}}', styles)

    def test_compact_rmf_inspector_changes_spacing_without_reducing_action_targets(self):
        styles = source("styles/atlas-territory.css")
        self.assertIn('.atl .atl-journey__steps button { min-height: 44px;', styles)
        self.assertIn('.atl-plain a, .atl-policy__links a, .atl-pop--other a { display: inline-flex; align-items: center; min-height: 44px; }', styles)
        desktop = styles[styles.index('@media (min-width: 761px) {'):]
        self.assertIn('.atl-journey--steps { padding-top: var(--ca-space-3); }', desktop)
        self.assertIn('.atl-journey--steps h2 { margin-top: 0; margin-bottom: var(--ca-space-1); }', desktop)
        self.assertIn('.atl-journey--steps > .atl-journey__sec { margin-top: var(--ca-space-2); }', desktop)
        self.assertIn('.atl-journey--steps > .atl-journey__sec > h3 { margin-bottom: var(--ca-space-1); }', desktop)
        self.assertIn('max-height: calc(100% - 80px); overflow: auto;', styles)

    def test_rmf_select_uses_the_existing_evidenced_empty_baseline_handoff(self):
        page = source("src/ui/pages/AtlasTerritoryPage.tsx")
        select = next(row for row in json.loads(source("data/tasks-800-37.json"))["records"] if row["id"] == "RMF-SELECT")
        baselines = [row["target_id"] for row in select["metadata"]["relationships"] if row["target_catalog"] == "nist-800-53b"]
        self.assertIn("LOW", baselines)
        self.assertIn("MODERATE", baselines)
        self.assertIn('focusRecord === "nist-800-37:RMF-SELECT"', page)
        self.assertIn('model.routeByKey.has("nist-800-53|nist-800-53b")', page)
        self.assertIn('atlasComparison("nist-800-53", "nist-800-53b")', page)
        self.assertIn('patch={selectBaselineComparison.patch} view="matrix"', page)
        self.assertIn('selectBaselineComparison.label', page)
        chooser = source("src/ui/pages/BaselineComparison.tsx")
        self.assertIn('label="Baseline A" emptyLabel="Choose a baseline" options={options} value={state.source}', chooser)

    def test_atlas_list_reclaims_map_control_space_without_losing_evidence(self):
        page = source("src/ui/pages/AtlasTerritoryPage.tsx")
        styles = source("styles/atlas-territory.css")
        self.assertIn('listOpen ? " atl--connections" : ""', page)
        self.assertIn('!listOpen && <div className="atlas-sidebar">', page)
        self.assertIn('!listOpen && !inlineOverview && (zoomed || clear.path || clear.layer)', page)
        self.assertIn('!dockControls && !listOpen ? " atl--rail" : ""', page)
        self.assertNotIn('.atl--connections > :is(.atlas-sidebar', styles)
        self.assertIn('.atl--connections .atl-map { flex: 1; min-height: 0; }', styles)
        self.assertIn('listOpen ? connectionList', page)
        self.assertNotIn('.atl--connections .atl-connections > .atl-note { display: none; }', styles)

    def test_native_checkbox_feedback_precedes_url_transition(self):
        source_text = source("src/ui/components/WorkspaceTemplate.tsx")
        self.assertIn('useEffect(() => setDraftValue(props.value), [props.value]);', source_text)
        self.assertIn('checked={draftValue === option.value}', source_text)
        self.assertLess(source_text.index('setDraftValue(nextValue);'), source_text.index('props.onChange(nextValue);'))


class SavedRecordStorageTruth(unittest.TestCase):
    def test_saved_records_keep_unknown_storage_distinct_from_an_empty_list(self):
        text = source("src/ui/components/RecordPreview.tsx")
        self.assertIn('return { items: [], error: true };', text)
        self.assertIn('loaded && !unavailable && !items.length', text)
        self.assertIn('!loaded && <p role="status">Loading saved records…</p>', text)
        self.assertIn('aria-pressed={unavailable ? undefined : saved}', text)
        toggle = text.split('function toggle(', 1)[1].split('const refresh =', 1)[0]
        guard = toggle.split('if (current.error)', 1)[1].split('const next =', 1)[0]
        self.assertIn('return;', guard)
        self.assertNotIn('localStorage.setItem', guard)
        self.assertLess(toggle.index('if (current.error)'), toggle.index('localStorage.setItem'))


class CommittedWorkspaceInteractivity(unittest.TestCase):
    def test_committed_controls_release_inert_before_deferred_heading_focus(self):
        app = source("src/ui/App.tsx")
        self.assertEqual(app.count('completeRouteTransition();'), 1)
        self.assertLess(app.index('completeRouteTransition();'), app.index('scheduleRouteHeadingFocus('))
        self.assertRegex(app, r'scheduleRouteHeadingFocus\(\s*pushNavigationRef,\s*serializeHashLocation\(viewState\),\s*readyState')

    def test_hover_cannot_duplicate_the_selected_compare_mode(self):
        styles = source("styles/compare.css")
        self.assertNotIn('.compare-mode-tab:is([aria-selected="true"], [aria-pressed="true"], :hover)', styles)
        self.assertIn('.compare-mode-tab:hover:not([aria-selected="true"]):not([aria-pressed="true"])', styles)
        self.assertIn('background: var(--ca-research-hover)', styles)



    def test_current_publication_structures_and_reviews_share_the_governed_catalog_identity(self):
        registry = json.loads(source("data/source-registry.json"))
        authority = json.loads(source("data/curated/authority-spine.json"))
        tree = json.loads(source("data/curated/tree-spine.json"))
        geometry = json.loads(source("data/curated/atlas-territory-geography.json"))
        reviews = json.loads(source("data/source-review-manifest.json"))
        catalogs = {row["catalog_id"] for row in registry["catalog_source_bundles"]}
        self.assertEqual({row["catalog_id"] for row in authority["publications"]}, catalogs)
        self.assertTrue(set(tree["catalogLimbs"]).issubset(catalogs))
        self.assertEqual(set(geometry["assignments"]), catalogs)
        self.assertEqual({row["catalog_id"] for row in reviews["catalogs"]}, catalogs)
        cisa = next(row for row in authority["publications"] if row["catalog_id"] == "cisa-cpg")
        self.assertIsNone(cisa["primary_authority"])
        review = next(row for row in reviews["catalogs"] if row["catalog_id"] == "cisa-cpg")
        self.assertNotEqual(review["upstream_currentness_review"], "verified")

    def test_canonical_entity_outputs_resolve_every_declared_profile(self):
        profiles = json.loads(source("data/profiles/profile-registry.json"))
        adapters = json.loads(source("data/profiles/source-adapter-registry.json"))
        migration = json.loads(source("data/profiles/source-truth-migration-manifest.json"))
        organizations = json.loads(source("data/organizations.json"))["organizations"]
        profile_ids = {row["profile_id"] for row in profiles["profiles"]}
        self.assertEqual(len(profile_ids), len(profiles["profiles"]))
        self.assertTrue(organizations)
        self.assertEqual(len({row["id"] for row in organizations}), len(organizations))
        for row in organizations:
            self.assertEqual(row["entity_kind"], "organization")
            self.assertIn(row["profile_id"], profile_ids)
        for adapter in adapters["adapters"]:
            self.assertTrue(set(adapter["produced_profile_ids"]).issubset(profile_ids))
        for row in migration["mappings"]:
            self.assertIn(row["profile_id"], profile_ids)

    def test_taxonomy_side_effect_producer_uses_the_same_tracked_assembly_as_cold_runtime(self):
        producer = source("scripts/build-taxonomy-registry.mjs")
        contract = source("src/shared/taxonomy-contract.mjs")
        factory = source("src/shared/taxonomy-registry.mjs")
        self.assertIn("assembleTaxonomyRegistry", producer)
        self.assertIn("taxonomy-registry.mjs", producer)
        self.assertIn("taxonomy-registry.mjs", contract)
        self.assertNotRegex(contract, r"(?m)^\s*import[^\n]*data/generated/taxonomy-registry\.json")
        for path in ["taxonomy-terms.json", "taxonomy-relationships.json", "identity-registry.json"]:
            self.assertIn(path, factory)

    def test_static_library_fallback_distinguishes_native_cisa_from_an_unadmitted_reference(self):
        config = source("vite.config.ts")
        registry = json.loads(source("data/source-registry.json"))
        self.assertEqual(sum(row["catalog_id"] == "cisa-cpg" for row in registry["catalog_source_bundles"]), 1)
        self.assertIn("bundle.catalog_id === 'cisa-cpg'", config)
        self.assertIn("cisaReference && !nativeCisa", config)
        self.assertIn("libraryReferenceDestinations", config)


    def test_withdrawn_status_reaches_both_library_and_global_search_cards(self):
        overlay = source("src/ui/components/SearchOverlay.tsx")
        library = source("src/ui/pages/ExplorePage.tsx")
        builder = source("scripts/build-framework-data.mjs")
        self.assertIn('lifecycle_status', overlay)
        self.assertIn('Withdrawn', overlay)
        self.assertIn('row.document.lifecycle_status === "withdrawn"', library)
        self.assertIn("document.lifecycle_status === 'withdrawn'", library)
        self.assertIn("crossPublicationCoverageNote", library)
        self.assertIn('lifecycle_summary', builder)

    def test_named_guide_search_actions_share_the_native_section_destination(self):
        for path in ["src/ui/components/SearchOverlay.tsx", "src/ui/pages/ExplorePage.tsx", "src/ui/pages/CatalogDetailPage.tsx"]:
            self.assertIn("recordSearchPatch(", source(path), path)
        preview = source("src/ui/components/RecordPreview.tsx")
        self.assertIn("recordSection: props.recordSection", preview)
        app = source("src/ui/App.tsx")
        self.assertIn('if (nextState.view === "library-detail" && nextState.recordSection) notifyRouteCommitted();', app)
        self.assertIn('navigate("library-detail", { node: nodeId, recordSection: "" })', app)
        reader = source("src/ui/pages/ObjectDetailPage.tsx")
        self.assertIn("window.addEventListener(ROUTE_COMMITTED_EVENT, orient)", reader)
        self.assertIn('window.location.hash !== hash || isRouteRestorationPending()', reader)


if __name__ == "__main__":
    unittest.main()


class RestoredHomeCoverIntegration(unittest.TestCase):
    def test_cold_and_hydrated_home_share_the_original_cover_and_cleanup(self):
        main = source("src/main.tsx")
        home = source("src/ui/pages/HomePage.tsx")
        renderer = source("src/shared/signal-cover.mjs")
        controller = source("src/shared/signal-cover-controller.ts")
        vite = source("vite.config.ts")
        self.assertIn('connectSignalCover(rootElement.querySelector', main)
        self.assertIn('disconnectSignalCover();', main)
        self.assertIn('connectSignalCover(container.querySelector', home)
        self.assertIn('renderSignalCover', home)
        self.assertIn('renderSignalCover({metrics:atlasScopeMetrics', vite)
        self.assertIn('signal-cover__flightplan', renderer)
        self.assertIn('data-signal-cover-enter', renderer)
        self.assertIn("window.addEventListener('keydown',key,true)", controller)
        self.assertIn('event.stopImmediatePropagation()', controller)
        self.assertIn('root.inert=wasInert', controller)
        self.assertIn("word?.classList.remove('signal-cover__brand-word--exit','signal-cover__brand-word--enter')", controller)
        self.assertNotIn('fetch(', controller)
        self.assertNotIn('localStorage', controller)
        delivery = source("tools/record-delivery.mjs")
        presentation = source("src/shared/atlas-presentation.ts")
        copy = source("src/shared/site-copy.mjs")
        self.assertIn("'src/shared/signal-cover-controller.ts'", delivery)
        self.assertIn('__SIGNAL_COVER_SOURCE_DATE__', presentation)
        self.assertIn('cover: Object.freeze({', copy)
        self.assertIn('Enter the Atlas', copy)
        app = source("src/ui/App.tsx")
        self.assertIn('import "../../../styles/home-entry.css";', home)
        self.assertIn('import("./pages/HomePage").then(module => ({ default: module.HomePage }))', app)

    def test_restored_cover_styles_keep_original_geometry_and_reduced_motion(self):
        styles = source("styles/components.css")
        self.assertIn('.signal-cover {', styles)
        self.assertIn('z-index: 2000;', styles)
        self.assertIn('.signal-cover__flightplan', styles)
        self.assertIn('.signal-cover__brand-signature', styles)
        self.assertIn('signal-cover-brand-word-in', styles)
        self.assertIn('.signal-cover--exiting', styles)
        self.assertIn('@media (prefers-reduced-motion: reduce)', styles)
        self.assertIn('animation: none !important;', styles)


    def test_static_navigation_preserves_the_activated_anchor_before_synchronous_save(self):
        bootstrap = source("src/main.tsx")
        for start, end in [("async function connectStaticHome(", "function connectStaticHeader("), ("function connectStaticHeader(", "function onStaticSearchShortcut(")]:
            self.assertIn(start, bootstrap)
            block = bootstrap[bootstrap.index(start):]
            if end in block:
                block = block[:block.index(end)]
            self.assertIn("isPlainPrimaryNavigation(event)", block)
            self.assertIn("control instanceof HTMLAnchorElement", block)
            self.assertLess(block.index("rememberActivatedNavigationOrigin(control)"), block.index("navigateFromStaticHome(target)"))
        origin = source("src/ui/lib/homeDisclosure.ts")
        self.assertIn("activatedNavigationOrigin?.isConnected", origin)
        self.assertIn("activatedNavigationOrigin = null", origin)
        self.assertNotIn("origin.focus(", origin)

    def test_resource_producer_keeps_verified_canonical_moves_on_rebuild(self):
        producer = source("scripts/apply-commons-operator-ecosystem.mjs")
        self.assertIn("https://community.f5.com/c/forums/12", producer)
        self.assertIn("https://gtfobins.org/", producer)
        self.assertIn("https://securityonionsolutions.com/", producer)
        self.assertNotIn("https://gtfobins.github.io/", producer)
        self.assertNotIn("https://securityonion.net/", producer)

    def test_local_incremental_config_loader_does_not_write_into_shared_dependencies(self):
        builder = source("tools/build-static-site.mjs")
        self.assertIn('process.env.ATLAS_LOCAL_PREFLIGHT ? ["--configLoader", "runner"] : []', builder)
        self.assertIn('join(ROOT, "node_modules/vite/bin/vite.js"), "build"', builder)
        self.assertIn("verifyPublishedSite(DIST)", builder)
        self.assertIn("compactPublishedJson(DIST)", builder)


    def test_resource_identity_manifests_preserve_verified_destinations_and_native_serialization(self):
        for path in ["data/commons-resource-dataset.json", "data/commons-candidate-manifest.json", "data/curated/commons-operator-ecosystem-master.json", "data/resource-ecosystem-disposition.json"]:
            document = json.loads(source(path))
            serialized = json.dumps(document)
            self.assertIn("https://gtfobins.org/", serialized)
            self.assertNotIn("https://gtfobins.github.io/", serialized)
        for path in ["scripts/apply-commons-operator-ecosystem.mjs", "scripts/enrich-commons-resources.mjs", "scripts/migrate-source-truth-profiles.mjs"]:
            self.assertIn('recordArrays: ["collections", "resources", "evidenceCatalog"]', source(path))


    def test_canonical_projection_failure_is_wired_into_the_running_ci_contract(self):
        scripts = json.loads(source("package.json"))["scripts"]
        self.assertIn("tests/canonical-normalizers.test.mjs", scripts["test:ci-contracts"])
        self.assertIn("tests/validation-location.test.mjs", scripts["test:ci-contracts"])
        self.assertIn("tests/verify-affected.test.mjs", scripts["test:ci-contracts"])

    def test_retained_fedramp_projection_uses_the_same_publisher_edition_and_bytes(self):
        catalog = json.loads(source("data/fedramp-2026-catalog.json"))
        raw = json.loads(source("data/fedramp-2026-rules.json"))
        self.assertEqual(catalog["source_version"], raw["info"]["version"])
        self.assertEqual(catalog["snapshot_date"], raw["info"]["last_updated"])
        self.assertEqual(catalog["record_count"], len(catalog["records"]))
        self.assertEqual(len({record["id"] for record in catalog["records"]}), catalog["record_count"])
        self.assertTrue(any(record.get("metadata", {}).get("fedramp_scope", {}).get("classes") for record in catalog["records"]))


    def test_reviewed_fedramp_history_binds_exact_current_bytes_and_explicit_prior_subset(self):
        history = json.loads(source("data/curated/fedramp-transition-mappings.json"))["historical_rules"]
        current = (ROOT / "tests/fixtures/fedramp/cr26-v33.json").read_bytes()
        self.assertEqual("sha256:" + hashlib.sha256(current).hexdigest(), history["current"]["sha256"])
        self.assertEqual(len(current), history["current"]["byte_length"])
        self.assertEqual(json.loads(current)["info"]["version"], history["current"]["version"])
        subset = json.loads(source("tests/fixtures/fedramp/cr26-prior-removed-rules-subset.json"))
        self.assertEqual(subset["fixture_scope"]["kind"], "publisher_rule_subset")
        self.assertEqual(subset["fixture_scope"]["whole_document"], history["prior"])
        self.assertEqual(len(history["records"]), 5)
        self.assertEqual(len({row["id"] for row in history["records"]}), 5)
        self.assertIn("/43e916b3ad2c2a82b1bc682df894ec10de25f195/", history["publisher_change"]["url"])
        self.assertIn("/64fa769510416fa75fd00a4689466094265b8083/", history["prior"]["url"])


    def test_reviewed_fedramp_history_runs_in_the_existing_pr_and_refresh_safety_path(self):
        scripts = json.loads(source("package.json"))["scripts"]
        self.assertIn("tests/fedramp-history.test.mjs", scripts["test:refresh-safety"])
        self.assertIn("npm run test:refresh-safety", scripts["test"])
        self.assertTrue(scripts["test:refresh-safety"].startswith("node --test "))


    def test_reviewed_dod_capture_observations_preserve_native_source_identity_and_unknown_http(self):
        registry = json.loads(source("data/source-registry.json"))
        manifest = json.loads(source("data/curated/dod-zt/source-manifest.json"))
        hydration = json.loads(source("data/artifact-hydration-manifest.json"))
        recovered = [row for row in registry["artifacts"] if
                     row.get("metadata", {}).get("source_recovery", {}).get("status") == "verified_relocation"]
        self.assertEqual(len(recovered), 7)
        for artifact in recovered:
            recovery = artifact["metadata"]["source_recovery"]
            document = next(row for row in manifest["documents"] if row["source_key"] == artifact["publication_source_id"])
            self.assertEqual(document["checksum"], artifact["sha256"])
            self.assertEqual(document["byte_length"], artifact["byte_length"])
            self.assertEqual(document["source_url"], recovery["prior_url"])
            self.assertEqual(artifact["artifact_url"], recovery["accepted_url"])
            for observation in recovery["official_access_observations"]:
                self.assertIsNone(observation["status"])
                self.assertEqual(observation["outcome"], "retrieved")
                self.assertIn("not HTTP status", observation["http_status_reason"])
                self.assertEqual(observation["sha256"], artifact["sha256"])
                self.assertEqual(observation["byte_length"], artifact["byte_length"])
                self.assertRegex(observation["captured_at"], r"^2026-12-23T[0-9:.]+Z$")
            attestation = next(row for row in hydration["results"] if row["id"] == artifact["id"])
            self.assertEqual(attestation["url"], recovery["accepted_url"])
            self.assertEqual(attestation["sha256"], artifact["sha256"])


    def test_implicit_scroll_is_native_while_reduced_motion_controls_remain(self):
        for path in ("styles/base.css", "styles/surfaces.css"):
            css = source(path)
            for block in re.findall(r"html\s*\{([^}]+)\}", css):
                self.assertNotRegex(block, r"scroll-behavior\s*:\s*smooth")
        self.assertIn("prefers-reduced-motion", source("styles/base.css"))

    def test_composite_publication_layout_stays_scoped_to_its_header(self):
        css = source("styles/publication-trust.css")
        selectors = [selector.strip() for selector in re.findall(r"([^{}]+)\{", css)
                     if "[data-publication-composite]" in selector]
        self.assertTrue(selectors, "The composite publication has an owned layout")
        for selector in selectors:
            self.assertTrue(all(".catalog-detail-hero[data-publication-composite]" in part
                                for part in selector.split(",")), selector)

    def test_zero_trust_locator_sync_uses_the_bound_recovery_for_publication_and_artifact(self):
        sync = source("scripts/sync-zero-trust-source-registry.mjs")
        self.assertIn("verifiedDodRelocationUrl", sync)
        self.assertEqual(sync.count("url: dodDocumentUrl(entry)"), 2)
        self.assertIn("publication_source_id: entry.key", sync)
        self.assertIn("sha256: entry.document.checksum", sync)
        self.assertIn("byte_length: entry.document.byte_length", sync)
        self.assertIn("return recovered || entry.url || entry.document.source_url", sync)


    def test_reviewed_actions_groups_preserve_existing_weekly_version_and_security_scopes(self):
        configuration = source(".github/dependabot.yml")
        self.assertIn('package-ecosystem: "github-actions"', configuration)
        self.assertRegex(configuration, r"github-actions:\s*patterns:\s*- \"\*\"")
        self.assertRegex(configuration, r"codeql-security:\s*applies-to: security-updates\s*patterns:\s*- \"github/codeql-action/\*\"")

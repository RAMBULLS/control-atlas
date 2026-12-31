import { ContextualCommonsModule } from "../components/ContextualCommonsModule";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { displayNameFor } from "../../app/display-names.mjs";
import { retiresIntoAtlas } from "../../shared/record-acceptance.mjs";
import { parseResearchPins } from "../lib/atlasResearchState";
import { buildTerritoryModel, searchPublications, type TerritoryModel } from "../lib/atlasTerritoryModel";
import type { TerritoryIndex } from "../lib/atlasTerritoryIndex";
import { loadTerritoryIndex } from "../lib/atlasTerritoryLoader";
import { revealRoutes } from "../lib/atlasTerritoryRoutes";
import { MAX_PINS, addPin, compareHandoff, removePin, sharedGround } from "../lib/atlasTerritoryShared";
import { clearContextTarget, clearLayerTarget, clearPathTarget, clearPinsTarget, overviewTarget, territoryClearActions, territoryFocusOf, territoryHasWork, territoryModeOf, territoryPatch, territoryTargetOf, type TerritoryTarget } from "../lib/atlasTerritoryState";
import { resolveAtlasSearchTransition } from "../lib/atlasSearch";
import { evaluateContext, normalizeContextIds, orderedSelection, toggleContext } from "../lib/atlasTerritoryContext";
import { catalogDisplayNameFor } from "../lib/catalogProfiles";
import { recordIdentityPresentationFor } from "../lib/recordTitle";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import { useTerritoryResearch, type ResearchRequest } from "../lib/useTerritoryResearch";
import { serializeHashUrl } from "../lib/hashRoutes";
import { normalizeViewState, type ViewState } from "../lib/viewState";
import { SITE_COPY } from "../../shared/site-copy.mjs";
import { MissionPage, MissionPageHeader } from "../lib/pagePrimitives";
import { AppLink } from "../components/AppLink";
import { MiniMap, TerritoryMap, type MapActions, type MapHop, type MapRecord } from "../components/atlas-territory/TerritoryMap";
import {
  Breadcrumb, HelpPanel, LayersMenu, OtherPanel, PinButton, PinTray, PublicationCard, RouteCard, SearchBox, SharedCard, TerritoryCard,
  type AnyHit,
} from "../components/atlas-territory/Panels";
import { ContextBar, ContextMatchSection, ContextMenu, ContextResultsCard } from "../components/atlas-territory/ContextPanels";
import { EvidenceCard, RecordCard, RecordSharedCard, ResearchNotice, TrailCard, recordLabel } from "../components/atlas-territory/RecordPanels";
import { JourneyBar, JourneyCard, PolicyPanel } from "../components/atlas-territory/JourneyPanels";
import { ConnectionList } from "../components/atlas-territory/ConnectionList";
import { journeyById, searchJourneys } from "../lib/atlasJourneys";
import { atlasComparison } from "../lib/compareModeState";
import "../../../styles/atlas-territory.css";

type AtlasState = Extract<ViewState, { view: "atlas-map" }>;
type Navigate = (view: ViewState["view"], patch?: Partial<ViewState>) => void;
type Menu = "layers" | "context" | "policy" | "other" | "help" | "";
type Described = { label: string; title: string; publication: string; catalogId: string };

const MAX_TRAIL_HOPS = 4;
const relationName = (type: string) => displayNameFor("relationship_type", type) || type.replace(/_/g, " ");
const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

function useNarrow(maxWidth: number) {
  const query = `(max-width: ${maxWidth - 1}px)`;
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useLayoutEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setNarrow(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return narrow;
}

function useTerritoryIndex() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ index: TerritoryIndex | null; error: boolean }>({ index: null, error: false });
  useEffect(() => {
    let live = true;
    setState({ index: null, error: false });
    loadTerritoryIndex().then((index) => live && setState({ index, error: false }), () => live && setState({ index: null, error: true }));
    return () => { live = false; };
  }, [attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

export function AtlasTerritoryPage(props: { state: AtlasState; bundle: RuntimeBundle; onNavigate: Navigate; onOpenNode: (nodeId: string) => void }) {
  const { state, bundle, onNavigate } = props;
  const { index, error, retry } = useTerritoryIndex();
  const model = useMemo(() => (index ? buildTerritoryModel(index) : null), [index]);
  if (error) return <section className="atl-status" role="alert"><h1>The Atlas could not load</h1><p>The map data did not arrive. Check your connection and try again.</p><button onClick={retry} type="button">Try again</button></section>;
  if (!index || !model) return <section aria-busy="true" className="atl-status" role="status"><h1>Loading the Atlas</h1></section>;
  return <MissionPage maxWidth="workspace"><MissionPageHeader primary title={<span id="atl-title">Atlas</span>} summary={SITE_COPY.routes.atlas.purpose} /><TerritorySheet bundle={bundle} index={index} model={model} onNavigate={onNavigate} onOpenNode={props.onOpenNode} state={state} /></MissionPage>;
}

function TerritorySheet(props: { state: AtlasState; bundle: RuntimeBundle; index: TerritoryIndex; model: TerritoryModel; onNavigate: Navigate; onOpenNode: (nodeId: string) => void }) {
  const { state, bundle, index, model, onNavigate } = props;
  const narrow = useNarrow(761);
  const tablet = useNarrow(1024);
  const singlePanel = useNarrow(1500);
  const wrapRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const [offset, setOffset] = useState(122);
  const [size, setSize] = useState({ w: 1200, h: 640 });
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) setSize({ w: el.clientWidth, h: el.clientHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [narrow]);

  // Fit the sheet to whatever chrome sits above it, so the map never scrolls the page.
  useLayoutEffect(() => {
    const fit = () => { const el = sheetRef.current; if (el && !narrow) setOffset(Math.round(el.getBoundingClientRect().top + window.scrollY + 12)); };
    fit();
    window.addEventListener("resize", fit);
    const raf = requestAnimationFrame(fit);
    return () => { window.removeEventListener("resize", fit); cancelAnimationFrame(raf); };
  });

  const [menu, setMenu] = useState<Menu>("");
  const [query, setQuery] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [closedFor, setClosedFor] = useState("");
  const [notice, setNotice] = useState("");
  const [pathIndex, setPathIndex] = useState(0);
  const [edgeId, setEdgeId] = useState("");
  const [noMatch, setNoMatch] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(""); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const [shareStatus, setShareStatus] = useState<"idle" | "copied" | "error">("idle");
  const shareTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusRef = useRef<HTMLElement>(null);
  // On a phone the evidence sits below the list; bring it into view and move focus to it.
  useEffect(() => { if (narrow && edgeId) { focusRef.current?.focus({ preventScroll: true }); focusRef.current?.scrollIntoView({ block: "start" }); } }, [narrow, edgeId]);

  const focus = territoryFocusOf(state);
  const mode = territoryModeOf(state);
  const target = territoryTargetOf(state);
  const pins = parseResearchPins(state.atlasPins);
  const publisher = model.publishers.includes(target.publisher || "") ? target.publisher || "" : "";
  const work = territoryHasWork(state);
  const isPublication = (id: string) => model.publicationById.has(id);
  const knownTerms = useMemo(() => new Set(index.context.terms.map((t) => t.id)), [index]);
  const selectedContext = useMemo(() => normalizeContextIds(state.atlasContext || "", knownTerms), [state.atlasContext, knownTerms]);
  const contextResult = useMemo(() => evaluateContext(index.context, selectedContext), [index, selectedContext]);
  const contextTerms = useMemo(() => orderedSelection(index.context, selectedContext), [index, selectedContext]);
  const contextOn = contextResult.active;
  // A different data version is stated as such. Nothing here knows or claims which one is newer.
  const differentData = !!state.atlasDataset && state.atlasDataset !== index.datasetId;
  const direction: "forward" | "either" = state.atlasDirection === "either" ? "either" : "forward";
  const journey = journeyById.get(state.atlasJourney || "") || null;
  const policyById = useMemo(() => new Map(index.authority.map((a) => [a.id, a])), [index]);

  const go = useCallback((next: TerritoryTarget & { direction?: "forward" | "either" }, keepMenuOpen = false) => {
    if (!keepMenuOpen) setMenu("");
    // Context and the source dataset ride along with every move unless a move says otherwise.
    const current = territoryTargetOf(state);
    const merged = { ...next, context: next.context ?? current.context, dataset: next.dataset ?? current.dataset, journey: next.journey ?? current.journey };
    onNavigate("atlas-map", { ...territoryPatch(merged), atlasDirection: next.direction === "either" ? "either" : "" });
  }, [onNavigate, state]);
  const keep = (change: TerritoryTarget & { direction?: "forward" | "either" }) => ({ ...target, direction, ...change });

  // ---- publication level (answered from the published-route index) ----
  const focusPublication = focus.kind === "publication" && isPublication(focus.id) ? focus.id : null;
  const pubPath = mode === "path" && !!target.from && !!target.to && isPublication(target.from) && isPublication(target.to);
  const selectedRoute = pubPath ? model.routeByKey.get(target.from! < target.to! ? `${target.from}|${target.to}` : `${target.to}|${target.from}`) || null : null;
  const pubPins = pins.filter(isPublication);
  const recordPins = pins.filter((p) => !isPublication(p));
  const ground = useMemo(() => sharedGround(model.routes, pubPins), [model, pubPins.join("|")]);
  const sharing = mode === "shared" && pubPins.length >= 2 && recordPins.length === 0;

  const reveal = useMemo(() => revealRoutes(focusPublication ? model.routesFor(focusPublication) : [], { types, showAll }), [model, focusPublication, types, showAll]);
  useEffect(() => { setTypes([]); setShowAll(false); }, [focusPublication]);

  // ---- record level (answered by the lazily loaded research worker) ----
  const focusRecord = focus.kind === "record" ? focus.id : "";
  const controlCatalogs = useMemo(() => model.publications.filter((p) => p.kind === "Control catalog").map((p) => p.id), [model]);
  const recordShared = mode === "shared" && recordPins.length >= 2 && pubPins.length === 0;
  const request: ResearchRequest | null = useMemo(() => {
    if (mode === "upstream" && target.from && !isPublication(target.from)) return { kind: "upstream", from: target.from, catalogs: controlCatalogs, maxHops: MAX_TRAIL_HOPS };
    if (mode === "path" && !pubPath && target.from && target.to) return { kind: "path", from: target.from, to: target.to, direction, maxHops: MAX_TRAIL_HOPS };
    if (recordShared) return { kind: "shared", pins: recordPins };
    return null;
  }, [mode, target.from, target.to, pubPath, direction, controlCatalogs, recordShared, recordPins.join("|")]);
  const recordIds = [...new Set([focusRecord, target.from || "", target.to || "", ...recordPins].filter((id) => id && !isPublication(id)))];
  const research = useTerritoryResearch(!!focusRecord || !!request || recordPins.length > 0, request, recordIds);
  const answer = research.answer;
  const requestKey = request ? JSON.stringify(request) : "";
  useEffect(() => { setPathIndex(0); setEdgeId(""); }, [requestKey]);

  const describe = useCallback((id: string): Described | null => {
    const known = research.records.get(id);
    if (known) return { label: known.identity.label, title: known.identity.title, publication: known.identity.publication, catalogId: known.identity.catalogId };
    const node = bundle.runtime.getNode(id);
    if (!node) return null;
    const md = node.metadata || {}; const catalogId = md.catalog_id || "";
    const ident = recordIdentityPresentationFor({ publisher: "", catalogId, publicationName: catalogDisplayNameFor(catalogId), family: md.family || "", itemId: md.item_id || node.label || "", title: md.title || "", objectType: node.node_type || "", metadata: md });
    return { label: ident.stableIdIsGenerated ? ident.primary : md.publisher_item_id || md.item_id || ident.primary, title: ident.secondary || "", publication: (node.lifecycle_status === "historical" ? "Historical · " : "") + catalogDisplayNameFor(catalogId), catalogId };
  }, [research.records, bundle]);
  const label = (id: string) => (isPublication(id) ? model.alias(id) : describe(id)?.label || recordLabel(research.records, id));
  const catalogOfRecord = (id: string) => describe(id)?.catalogId || "";

  const paths = answer && (answer.kind === "upstream" || answer.kind === "path") ? answer.result?.paths || [] : [];
  const trail = paths[Math.min(pathIndex, Math.max(0, paths.length - 1))] || [];
  const selectedHop = edgeId ? trail.findIndex((h) => h.edge.id === edgeId) : -1;
  const evidenceEdge = edgeId ? answer?.edges.find((e) => e.id === edgeId) || null : null;

  const mapRecords: MapRecord[] = useMemo(() => {
    const ids: string[] = [];
    if (focusRecord) ids.push(focusRecord);
    if (trail.length) ids.push(trail[0].from, ...trail.map((h) => h.to));
    ids.push(...recordPins);
    if (recordShared && answer?.kind === "shared") ids.push(...(answer.shared || []).slice(0, 8).map((r) => r.nodeId), ...(answer.some || []).slice(0, 4).map((r) => r.nodeId));
    return [...new Set(ids)].flatMap((id) => {
      const catalogId = catalogOfRecord(id);
      return model.publicationById.has(catalogId) ? [{ id, code: label(id), catalogId, pinned: recordPins.includes(id), focused: id === focusRecord }] : [];
    });
  }, [focusRecord, trail, recordPins.join("|"), recordShared, answer, model, describe]);
  const hops: MapHop[] = useMemo(() => trail.flatMap((h, i) => {
    const a = catalogOfRecord(h.from); const b = catalogOfRecord(h.to);
    return a && b && a !== b && model.publicationById.has(a) && model.publicationById.has(b)
      ? [{ key: h.edge.id, from: h.from, to: h.to, fromCatalog: a, toCatalog: b, label: relationName(String(h.edge.relationship_type || "")), selected: selectedHop === i }] : [];
  }), [trail, selectedHop, model, describe]);

  const focusPublicationOfRecord = focusRecord ? catalogOfRecord(focusRecord) : "";
  const focusAreaId = focus.kind === "territory" && model.areaById.has(focus.id) ? focus.id
    : focusPublication ? model.areaOf(focusPublication).id
      : focusPublicationOfRecord && isPublication(focusPublicationOfRecord) ? model.areaOf(focusPublicationOfRecord).id : null;

  const tracing = (mode === "upstream" || (mode === "path" && !pubPath)) && !!target.from;
  // Where the reader is, for the breadcrumb and the phone layout. The map itself keeps its own focus rules.
  const contextCatalog = focusPublication || (tracing || recordShared ? catalogOfRecord(target.from || recordPins[0] || "") : "") || (selectedRoute ? selectedRoute.a : "") || (sharing ? pubPins[0] : "");
  const contextAreaId = focusAreaId || (contextCatalog && isPublication(contextCatalog) ? model.areaOf(contextCatalog).id : null);

  const active = useMemo(() => {
    const s = new Set<string>();
    if (selectedRoute) { s.add(selectedRoute.a); s.add(selectedRoute.b); }
    if (sharing) { pubPins.forEach((p) => s.add(p)); ground.all.forEach((p) => s.add(p)); ground.some.forEach((x) => s.add(x.id)); }
    if (trail.length || (recordShared && mapRecords.length)) mapRecords.forEach((r) => s.add(r.catalogId));
    // An open journey marks where its publications sit. Styling and framing only: it draws no line.
    if (!s.size && journey && focus.kind === "overview") journey.publications.forEach((p) => { if (model.publicationById.has(p.id)) s.add(p.id); });
    return s;
  }, [selectedRoute, sharing, ground, pubPins.join("|"), trail, recordShared, mapRecords, journey, focus.kind, model]);
  const sharedLines = useMemo(() => (sharing
    ? [...ground.all, ...ground.some.map((x) => x.id)].flatMap((id) => pubPins.filter((p) => model.routeByKey.has(p < id ? `${p}|${id}` : `${id}|${p}`)).map((p) => [p, id] as const))
      .concat(ground.direct.map((r) => [r.a, r.b] as const))
    : []), [sharing, ground, model, pubPins.join("|")]);

  // ---- what the details panel shows ----
  const showJourneyCard = !!journey && !evidenceEdge && !selectedRoute && !sharing && !recordShared && !tracing && focus.kind === "overview";
  const showContextCard = !showJourneyCard && contextOn && !evidenceEdge && !selectedRoute && !sharing && !recordShared && !tracing && !focusRecord && !focusPublication;
  const cardKey = showJourneyCard ? `journey:${journey!.id}` : showContextCard ? `context:${selectedContext.join(",")}` : evidenceEdge ? `edge:${evidenceEdge.id}` : selectedRoute ? `route:${selectedRoute.key}` : sharing ? "shared" : recordShared ? "rshared"
    : tracing ? `trail:${target.from}` : focusRecord ? `rec:${focusRecord}` : focusPublication ? `pub:${focusPublication}` : focusAreaId ? `area:${focusAreaId}` : "";
  const inspectorOpen = !!cardKey && closedFor !== cardKey;
  // Keep the full map width on portrait tablets, even before a territory is selected.
  const dockControls = tablet || (singlePanel && inspectorOpen);
  useEffect(() => { setClosedFor(""); }, [cardKey]);

  const handoff = compareHandoff(recordPins.length === 0 ? pubPins : [], new Set(model.publicationById.keys()));
  const directRoute = pubPins.length === 2 && recordPins.length === 0 ? ground.direct[0] || null : null;

  const [hits, setHits] = useState<AnyHit[]>([]);
  const libraryReady = Boolean(bundle.librarySearchReady);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setHits([]); return; }
    const publications = searchPublications(model, q, 4);
    let records: AnyHit[] = [];
    if (libraryReady) {
      records = bundle.runtime.searchLibrary(q, { disa_scope: "search" }).slice(0, 5).map((doc: any) => {
        const id = recordIdentityPresentationFor({ publisher: "", catalogId: doc.catalog_id || "", publicationName: doc.catalog_name || "", family: doc.family || "", itemId: doc.item_id || "", title: doc.title || "", objectType: doc.object_type || "", metadata: doc });
        return { type: "record" as const, id: doc.id, label: doc.item_id || id.primary, sub: `${doc.lifecycle_summary || "Record"} · ${model.publicationById.has(doc.catalog_id) ? model.alias(doc.catalog_id) : doc.catalog_name || "Publication"}${doc.title ? ` · ${doc.title}` : ""}` };
      });
    }
    // A name the query matches at a word boundary is a publication lookup; anything else leads with the best record.
    // Practitioner words ("RMF", "STIGs", "ATO") open a journey; an exact publication name still wins.
    const journeys = searchJourneys(q);
    const byName = publications.length > 0 && publications[0].strong;
    const journeyFirst = !byName && journeys.some((j) => j.exact);
    setHits((byName ? [...publications, ...journeys, ...records] : journeyFirst ? [...journeys, ...records.slice(0, 1), ...publications, ...records.slice(1)]
      : [...records.slice(0, 1), ...publications, ...journeys, ...records.slice(1)]).slice(0, 7));
  }, [query, model, libraryReady, bundle]);

  const pick = (hit: AnyHit) => {
    setQuery(""); setMenu("");
    if (hit.type === "publication") go({ limb: model.areaOf(hit.id).id, framework: hit.id, pins, publisher });
    else if (hit.type === "journey") openJourney(hit.id);
    else go({ node: hit.id, pins, publisher });
  };
  const togglePin = (id: string) => {
    if (pins.includes(id)) {
      const next = removePin(pins, id);
      go(keep({ pins: next, mode: next.length < 2 && mode === "shared" ? "explore" : target.mode }));
      return;
    }
    if (pins.length && isPublication(pins[0]) !== isPublication(id)) { setNotice("Pin publications together or records together. Clear the pins to switch."); return; }
    const next = addPin(pins, id);
    if (!next) { setNotice("Six pins is the limit. Unpin one to add another."); return; }
    setNotice(`Pinned ${label(id)}.`);
    go(keep({ pins: next }));
  };

  const [pendingSearch, setPendingSearch] = useState("");
  const submitSearch = (raw = query) => {
    const q = raw.trim();
    if (q.length < 2) return;
    const found = searchPublications(model, q, 4);
    const exact = found.find((h) => model.alias(h.id).toLowerCase() === q.toLowerCase() || model.publicationById.get(h.id)!.name.toLowerCase() === q.toLowerCase());
    if (exact) { pick(exact); return; }
    const journeyHit = searchJourneys(q).find((j) => j.exact);
    if (journeyHit && !found.some((h) => h.strong)) { setQuery(""); openJourney(journeyHit.id); return; }
    if (!libraryReady) {
      // Record search files are fetched when the box is reached for; answer as soon as they arrive.
      setPendingSearch(q);
      setNotice("Searching records…");
      window.dispatchEvent(new Event("control-atlas:request-search-index"));
      return;
    }
    const transition = resolveAtlasSearchTransition(bundle.runtime, q);
    setNotice(transition.announcement);
    if (transition.kind === "focus") { setQuery(""); go({ node: transition.nodeId, pins, publisher }); return; }
    if (transition.kind === "search") {
      if (found.length) { pick(found[0]); return; }
      onNavigate("search", { query: q });
      return;
    }
    if (found.length) { pick(found[0]); return; }
    setNoMatch(q);
  };
  useEffect(() => {
    if (libraryReady && pendingSearch) { const q = pendingSearch; setPendingSearch(""); submitSearch(q); }
  }, [libraryReady, pendingSearch]);
  const goRecord = (id: string) => {
    setClosedFor("");
    go({ node: id, pins, publisher });
  };
  // A journey opens on the overview; the map frames its publications without drawing anything new.
  function openJourney(id: string) { go({ ...overviewTarget(keep({})), journey: id, pins, publisher }); }
  const leaveJourney = () => go({ ...keep({}), journey: "" });
  const actions: MapActions = {
    selectDistrict: (id) => go({ limb: id, pins, publisher }),
    selectPublication: (id) => go({ limb: model.areaOf(id).id, framework: id, pins, publisher }),
    selectRoute: (key) => { const r = model.routeByKey.get(key)!; go({ pins, publisher, mode: "path", from: r.from, to: r.to }); },
    selectRecord: goRecord,
    selectHop: (i) => { const h = hops[i]; if (h) setEdgeId(h.key); },
    closeInspector: () => { setClosedFor(cardKey); setMenu(""); },
  };

  const clear = territoryClearActions(state);
  const overview = () => go(overviewTarget(keep({})));
  const clearPath = () => go(clearPathTarget(keep({})));
  const clearPins = () => go(clearPinsTarget(keep({})));
  const clearLayer = () => go(clearLayerTarget(keep({})));
  const setContext = (ids: string[]) => go(ids.length ? keep({ context: ids }) : clearContextTarget(keep({})), true);
  const viewRecords = (catalogId: string | null) => (
    <AppLink onNavigate={onNavigate} patch={{ filter: catalogId || "", tags: selectedContext } as Partial<ViewState>} view="search">View matching records</AppLink>
  );
  const shareUrl = () => `${window.location.origin}${window.location.pathname}${serializeHashUrl(normalizeViewState("atlas-map", { ...state, atlasDataset: index.datasetId }))}`;
  const share = async () => {
    if (shareTimer.current) clearTimeout(shareTimer.current);
    try {
      await navigator.clipboard.writeText(shareUrl());
      setShareStatus("copied");
      shareTimer.current = setTimeout(() => setShareStatus("idle"), 2400);
    } catch { setShareStatus("error"); }
  };
  const inspectorInset = inspectorOpen && !narrow ? 372 : 0;
  const toggleMenu = (m: Menu) => setMenu((cur) => (cur === m ? "" : m));
  const zoomed = focus.kind !== "overview" || !!journey || !!selectedRoute || sharing || recordShared || tracing;

  const pinControl = (id: string) => <PinButton full={pins.length >= MAX_PINS} label={label(id)} onToggle={() => togglePin(id)} pinned={pins.includes(id)} />;
  const getSource = (id: string) => bundle.runtime.getSource(id);
  const focusInfo = focusRecord ? describe(focusRecord) : null;
  const recordMissing = !!focusRecord && !focusInfo && libraryReady && research.status === "ready";
  const listOpen = !!focusRecord && state.relationshipView === "list";
  const previousListOpen = useRef(false);
  useLayoutEffect(() => {
    const wasOpen = previousListOpen.current;
    previousListOpen.current = listOpen;
    if (narrow || wasOpen === listOpen) return;
    const selector = listOpen ? "#atl-conn-h" : "[data-atlas-list-trigger]";
    sheetRef.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [listOpen, narrow]);
  const recordName = focusRecord ? focusInfo?.label || recordLabel(research.records, focusRecord) : "";
  const connectionList = listOpen ? (
    <ConnectionList key={focusRecord} label={recordName} mapCount={research.degree.get(focusRecord) ?? null} nodeId={focusRecord} onBack={() => go(keep({ list: false, listType: "" }))} onOpenNode={props.onOpenNode}
      onType={(t) => go(keep({ list: true, listType: t }))} type={state.relationshipType || ""} />
  ) : null;
  const journeyCard = journey ? (
    <JourneyCard journey={journey} model={model} onNavigate={onNavigate} onPublication={(id) => go({ limb: model.areaOf(id).id, framework: id, pins, publisher })}
      onRecord={(id) => go({ node: id, pins, publisher })} policy={(id) => policyById.get(id)} />
  ) : null;
  const selectBaselineComparison = focusRecord === "nist-800-37:RMF-SELECT" &&
    model.routeByKey.has("nist-800-53|nist-800-53b") ? atlasComparison("nist-800-53", "nist-800-53b") : null;
  const inspector = showJourneyCard ? journeyCard : evidenceEdge ? (
    <EvidenceCard edge={evidenceEdge} getSource={getSource} onBack={() => setEdgeId("")} onNavigate={onNavigate} records={research.records} />
  ) : selectedRoute ? <RouteCard model={model} route={selectedRoute} />
    : sharing ? <SharedCard ground={ground} model={model} onRoute={(key) => actions.selectRoute(key)} onSelect={actions.selectPublication} pins={pubPins} />
    : recordShared ? <RecordSharedCard answer={answer} onEdge={setEdgeId} onRecord={goRecord} pins={recordPins} research={research} />
    : tracing ? (
      <TrailCard direction={direction} from={target.from!} kind={mode === "upstream" ? "upstream" : "path"} onDirection={(d) => go(keep({ direction: d }))} onHop={(i) => setEdgeId(trail[i].edge.id)} onPath={setPathIndex}
        onRecord={goRecord} pathIndex={pathIndex} research={research} selectedHop={selectedHop >= 0 ? selectedHop : null} to={target.to} />
    ) : focusRecord ? (
      <RecordCard areaLabel={focusInfo && isPublication(focusInfo.catalogId) ? model.areaOf(focusInfo.catalogId).label : ""} canTrace={!!focusInfo && research.status !== "error"} degree={research.degree.get(focusRecord) ?? null}
        openRecord={<>
          {retiresIntoAtlas(String(bundle.runtime.getNode(focusRecord)?.node_type || "")) ? null : <AppLink onNavigate={onNavigate} patch={{ node: focusRecord }} view="library-detail">Open the full record</AppLink>}
          {selectBaselineComparison ? <AppLink onNavigate={onNavigate} patch={selectBaselineComparison.patch} view="matrix">{selectBaselineComparison.label}</AppLink> : null}
        </>}
        notice={research.failed ? <ResearchNotice research={research} what="Connection data" /> : null}
        resources={focusInfo && !recordMissing ? <ContextualCommonsModule bundle={bundle} contextType={focusInfo.catalogId === "disa-stig" ? "stig" : "control"}
            contextId={focusRecord} framework={focusInfo.publication} onNavigate={onNavigate} /> : null}
        fullList={<AppLink data-atlas-list-trigger onNavigate={onNavigate} patch={territoryPatch({ ...target, list: true, listType: "" })} view="atlas-map">Full connection list</AppLink>}
        label={focusInfo?.label || recordLabel(research.records, focusRecord)} loading={!focusInfo && !recordMissing} missing={recordMissing} onTrace={() => go({ node: focusRecord, pins, publisher, mode: "upstream", from: focusRecord })}
        pin={pinControl(focusRecord)} publication={focusInfo?.publication || ""} title={focusInfo?.title || ""} tracing={false} />
    ) : focusPublication ? (
      <PublicationCard id={focusPublication} model={model} onNavigate={onNavigate} onRoute={actions.selectRoute} onShowAll={() => setShowAll(true)}
        onToggleType={(t) => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]))} pin={pinControl(focusPublication)} reveal={reveal} types={types}
        extra={<>{contextOn ? <ContextMatchSection match={contextResult.publications.get(focusPublication)} terms={contextTerms} viewRecords={viewRecords(focusPublication)} /> : null}
          <ContextualCommonsModule bundle={bundle} contextType={focusPublication === "disa-stig" ? "stig" : "catalog"}
            contextId={focusPublication} framework={model.alias(focusPublication)} onNavigate={onNavigate} /></>} />
    ) : contextOn ? (
      <ContextResultsCard model={model} onClear={() => setContext([])} onRemove={(id) => setContext(toggleContext(selectedContext, id))} onSelect={actions.selectPublication} result={contextResult} terms={contextTerms} viewRecords={viewRecords} />
    ) : focusAreaId ? <TerritoryCard areaId={focusAreaId} model={model} onSelect={actions.selectPublication} /> : null;

  const comparison = handoff && atlasComparison(handoff.source, handoff.target);
  const compare = handoff && comparison ? (
    <AppLink className="atl-linkbtn" onNavigate={onNavigate} patch={comparison.patch} view="matrix">
      {comparison.label ?? `Compare ${model.alias(handoff.source)} and ${model.alias(handoff.target)}`}
    </AppLink>
  ) : null;
  const tray = (
    <PinTray
      canShare={pins.length >= 2} canTrace={!!directRoute || (recordPins.length === 2 && pubPins.length === 0)} compare={compare} label={label}
      onClear={clearPins}
      onShare={() => go(keep({ mode: "shared" }))}
      onTrace={() => { if (directRoute) actions.selectRoute(directRoute.key); else go({ pins, publisher, mode: "path", from: recordPins[0], to: recordPins[1], direction }); }}
      onUnpin={togglePin} pins={pins} traceLabel={directRoute ? "Open route evidence" : "Trace path"}
    />
  );
  const status = <p aria-live="polite" className={notice.startsWith("Pin publications") || notice.startsWith("Six") ? "atl-warn" : "atl-sr"} role="status">{notice}</p>;
  const contextMenu = <ContextMenu context={index.context} onClear={() => setContext([])} onToggle={(id) => setContext(toggleContext(selectedContext, id))} selected={selectedContext} />;
  const contextBar = <ContextBar differentData={differentData} onClear={() => setContext([])} onRemove={(id) => setContext(toggleContext(selectedContext, id))} terms={contextTerms} />;
  const shareButton = (
    <>
      <button onClick={() => { void share(); }} type="button">Share this view</button>
      <span aria-live="polite" className={shareStatus === "error" ? "atl-warn" : shareStatus === "copied" ? "atl-copied" : "atl-sr"}>{shareStatus === "copied" ? "Link copied" : shareStatus === "error" ? "Copy failed. Use your browser’s share menu." : ""}</span>
    </>
  );
  const menus = (
    <>
      {menu === "context" ? contextMenu : null}
      {menu === "layers" ? <LayersMenu onPublisher={(value) => go(keep({ publisher: value }))} publisher={publisher} publishers={model.publishers} /> : null}
      {menu === "policy" ? <PolicyPanel items={index.authority} model={model} onNavigate={onNavigate} onPublication={(id) => actions.selectPublication(id)} /> : null}
      {menu === "other" ? <OtherPanel items={index.other} onNavigate={onNavigate} /> : null}
      {menu === "help" ? <HelpPanel /> : null}
    </>
  );
  const crumbLabel = evidenceEdge ? "Why connected" : selectedRoute ? "Published connection" : sharing || recordShared ? "Shared ground" : tracing ? "Research path" : focusRecord ? label(focusRecord) : undefined;
  const crumbPublication = focusPublication || (focusRecord && isPublication(focusPublicationOfRecord) ? focusPublicationOfRecord : null);
  const inlineOverview = !narrow && zoomed && !!focusRecord && !clear.path && !clear.layer;
  const crumb = <Breadcrumb areaId={contextAreaId} label={crumbLabel} model={model} onOverview={inlineOverview ? overview : undefined} publicationId={crumbPublication} />;
  const search = <SearchBox placeholder={narrow ? "Search, e.g. V-205646" : "Find on map"} hits={hits} noMatch={noMatch} onClose={() => { setQuery(""); setNoMatch(""); }} onNavigate={onNavigate} onPick={pick} onQuery={(value) => { setNoMatch(""); setQuery(value); }} onSubmit={() => submitSearch()} open={query.trim().length >= 2} query={query} ready={libraryReady} />;

  const backToJourney = journey && !showJourneyCard ? <button className="atl-back" onClick={() => openJourney(journey.id)} type="button">‹ Back to {journey.label}</button> : null;
  const journeyBar = <JourneyBar active={journey?.id || ""} onPick={(id) => { if (id) openJourney(id); else if (showJourneyCard && !inspectorOpen && !narrow) setClosedFor(""); else leaveJourney(); }} onPolicy={() => toggleMenu("policy")} phone={narrow} policyOpen={menu === "policy"} />;
  const focusedSection = inspector ? <section aria-labelledby="atl-focus-h" className="atl-m-sec" id="atl-focus" ref={focusRef} tabIndex={-1}><h2 id="atl-focus-h">{showJourneyCard ? "Journey" : showContextCard ? "Context results" : "Focused"}</h2>{backToJourney}{inspector}</section> : null;

  if (narrow) {
    const area = contextAreaId ? model.areaById.get(contextAreaId)! : null;
    return (
      <section aria-labelledby="atl-title" className="atl atl--mobile" data-route-content-ready="true">
        {search}
        {listOpen ? null : journeyBar}
        <details className="atlas-tools" onToggle={(event) => {
          if (!event.currentTarget.open) setMenu("");
        }}>
          <summary>Layers &amp; context</summary>
          <div className="atl-m-row">
            <button aria-expanded={menu === "context"} onClick={() => toggleMenu("context")} type="button">Context{contextOn ? ` · ${selectedContext.length}` : ""}</button>
            <button aria-expanded={menu === "layers"} onClick={() => toggleMenu("layers")} type="button">Layers</button>
            <button aria-expanded={menu === "other"} onClick={() => toggleMenu("other")} type="button">Other · {index.other.length}</button>
            <button aria-expanded={menu === "policy"} onClick={() => toggleMenu("policy")} type="button">Policy &amp; directives</button>
            {shareButton}
          </div>
          {menus}
        </details>
        {zoomed || clear.path || clear.layer ? (
          <div className="atl-m-row atl-m-actions">
            {zoomed ? <button onClick={overview} type="button">Atlas overview</button> : null}
            {clear.path ? <button onClick={clearPath} type="button">Clear path</button> : null}
            {clear.layer ? <button onClick={clearLayer} type="button">Clear layer</button> : null}
          </div>
        ) : null}
        {contextBar}
        {listOpen ? connectionList : null}
        {inspector && !listOpen ? focusedSection : null}
        <section aria-labelledby="atl-where" className="atl-m-sec">
          <h2 id="atl-where">{area ? `Current area · ${area.label}` : "Territories"}</h2>
          <div className={`atl-m-district${area ? "" : " atl-m-district--rest"}`}>
            <MiniMap active={active} focusAreaId={contextAreaId} large={!area} model={model} onPick={(id) => actions.selectDistrict(id)} />
            <div>{area ? <p>{area.blurb}</p> : <p>Choose a territory to see its publications.</p>}{crumb}</div>
          </div>
          {!area ? <ul className="atl-list">{model.areas.map((a) => <li key={a.id}><button onClick={() => actions.selectDistrict(a.id)} type="button"><b>{a.label}</b><small>{a.empty ? "No publications placed yet" : a.blurb}</small></button></li>)}</ul> : null}
        </section>
        {pins.length ? <section aria-labelledby="atl-pins" className="atl-m-sec"><h2 id="atl-pins">Pinned</h2>{tray}</section> : null}
        {area && !focusPublication && !focusRecord && !selectedRoute && !sharing && !tracing ? (
          <section aria-labelledby="atl-near" className="atl-m-sec">
            <h2 id="atl-near">In {area.label}</h2>
            <ul className="atl-list">{area.publicationIds.map((id) => { const n = model.routesFor(id).length; return <li key={id}><button onClick={() => actions.selectPublication(id)} type="button"><b>{model.alias(id)}</b><small>{model.publicationById.get(id)!.kind} · {n ? plural(n, "published connection") : "no published connection to other mapped publications"}</small></button></li>; })}</ul>
          </section>
        ) : null}
        {status}
      </section>
    );
  }

  return (
    <section aria-labelledby="atl-title" className={`atl${!dockControls && !listOpen ? " atl--rail" : ""}${listOpen ? " atl--connections" : ""}`} data-route-content-ready="true" ref={sheetRef} style={{ ["--atl-offset" as string]: `${offset}px` }}>
      {!listOpen && <div className="atlas-sidebar">
      <header className="atl-top">
        {search}
        {crumb}
        <div className="atl-top__right">
          <button aria-expanded={menu === "context"} onClick={() => toggleMenu("context")} type="button">Context{contextOn ? ` · ${selectedContext.length}` : ""}</button>
          <button aria-expanded={menu === "layers"} onClick={() => toggleMenu("layers")} type="button">Layers{work.layer ? " · on" : ""}</button>
          {shareButton}
          <button aria-expanded={menu === "help"} aria-label="About this map" className="atl-icon" onClick={() => toggleMenu("help")} type="button">i</button>
        </div>
        {menu === "layers" || menu === "help" || menu === "context" ? menus : null}
      </header>
      {journeyBar}
      </div>}
      {!listOpen ? contextBar : null}
      {!listOpen && !inlineOverview && (zoomed || clear.path || clear.layer) ? (
        <div className="atl-map__actions">
          {zoomed ? <button className="atl-pill" onClick={overview} type="button">◂ Atlas overview</button> : null}
          {clear.path ? <button className="atl-pill" onClick={clearPath} type="button">Clear path</button> : null}
          {clear.layer ? <button className="atl-pill" onClick={clearLayer} type="button">Clear layer</button> : null}
        </div>
      ) : null}
      <div className="atl-map" ref={wrapRef}>
        {listOpen ? connectionList : (
          <>
            <TerritoryMap
              actions={actions} active={active} focusAreaId={focusAreaId} focusPublication={focusPublication} hops={hops} inspectorInset={inspectorInset} model={model}
              context={contextOn ? contextResult.publications : null} pins={pubPins} publisher={publisher} records={mapRecords} revealed={sharing || selectedRoute || tracing ? [] : reveal.visible} selectedRouteKey={selectedRoute?.key || null} sharedLines={sharedLines} size={size}
            />
            {menu === "policy" || menu === "other" ? menus : null}
            <button aria-expanded={menu === "other"} className="atl-pill atl-pill--other" onClick={() => toggleMenu("other")} type="button">Other publications · {index.other.length}</button>
            {inspectorOpen && inspector ? (
              <aside aria-label="Details" className="atl-inspector">
                <button aria-label="Close details" className="atl-inspector__close" onClick={actions.closeInspector} type="button">×</button>
                {backToJourney}
                {inspector}
              </aside>
            ) : null}
            {tray}
          </>
        )}
        {status}
      </div>
    </section>
  );
}

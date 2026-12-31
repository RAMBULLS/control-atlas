import { resourceCategoryId } from "../../shared/resource-categories.mjs";
import { normalizeResearchState } from "./atlasResearchState";
import { normalizeJourneyId } from "./atlasJourneyIds";
import { normalizeContextIds } from "./atlasTerritoryContext";

export type AppView =
  | "home"
  | "pulse"
  | "atlas-map"
  | "search"
  | "catalog-detail"
  | "library-detail"
  | "matrix"
  | "patterns"
  | "templates"
  | "sources"
  | "commons"
  | "commons-detail"
  | "start-here"
  | "about"
  | "retired"
  | "not-found";

export type CompareCrosswalk =
  | "intent"
  | "relationships"
  | "stig-chain"
  | "baseline-compare"
  | "threat-chain";

export type CompareViewMode = "map" | "list";

export type SourceLayerMode =
  | "all"
  | "publication"
  /** Policy & directives: statutes, regulations, orders and directives in the register. */
  | "policy"
  | "connection"
  | "ingestion"
  | "organization";

const LIBRARY_COLLECTIONS = new Set(["configuration", "controls", "frameworks", "assessment", "risk", "architecture", "threats", "references"]);
const normalizeResourcePage = (value: unknown) => {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? String(page) : "1";
};
const libraryCollection = (value: string) => LIBRARY_COLLECTIONS.has(value) ? value : "";

const SOURCE_LAYER_MODES = new Set<SourceLayerMode>([
  "all",
  "publication",
  "policy",
  "connection",
  "ingestion",
  "organization",
]);

/** A layer is a publisher choice only: "publisher:<name>". Anything else is dropped. */
export function normalizeAtlasLayer(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  return text.startsWith("publisher:") && text.length > 10 && text.length <= 130 && ![...text].some((c) => c.charCodeAt(0) < 32) ? text : "";
}

/** Context choices: bounded governed tag ids, sorted so equal choices give equal URLs. */
export function normalizeAtlasContext(value: unknown): string {
  return normalizeContextIds(value).sort().join(",");
}

/** A dataset identity is 12 hex characters or nothing. */
export function normalizeAtlasDataset(value: unknown): string {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[a-f0-9]{12}$/.test(text) ? text : "";
}

function sourceLayerMode(value: unknown): SourceLayerMode {
  return SOURCE_LAYER_MODES.has(value as SourceLayerMode)
    ? (value as SourceLayerMode)
    : "all";
}

export type ViewState =
  | { view: "home" }
  | { view: "pulse"; category: string; event: string; page?: string }
  | {
      view: "atlas-map";
      atlasResearch?: string;
      atlasPins?: string;
      atlasFrom?: string;
      atlasTo?: string;
      atlasDirection?: string;
      atlasHops?: string;
      node: string;
      atlasLimb: string;
      atlasFramework: string;
      /**
       * Practitioner journey (an Atlas topic shortcut): an id from atlasJourneys.ts or
       * "". A journey is Control Atlas navigation, never a publisher relationship.
       */
      atlasJourney: string;
      /** Territory map layer: "" or "publisher:<publisher name>". */
      atlasLayer: string;
      /** Territory context: comma-separated governed tag ids (program, product, asset). */
      atlasContext: string;
      /** The accepted dataset a shared view was made from; kept so a later comparison is possible. */
      atlasDataset: string;
      /** "list" opens the focused record's full connection list. */
      relationshipView: string;
      /** Relationship type filter for the full connection list. */
      relationshipType: string;
    }
  | {
      view: "search";
      query: string;
      filter: string;
      publisher: string;
      kind: string;
      objectType: string;
      sourceClass: string;
      controlFamily: string;
      severity: string;
      connectedOnly: string;
      disaHistory?: string;
      sort: string;
      viewMode: "list" | "map";
      groupBy?: "publication";
      publicationGroup?: string;
      collection: string;
      area: string;
      tags: string[];
    }
  | {
      view: "catalog-detail";
      catalog: string;
      fromGuide?: string;
      edition?: string;
      benchmarkQuery?: string;
      disaHistory?: string;
      query: string;
      family: string;
      browseAll: string;
      type: string;
      area: string;
      publisher: string;
      lifecycle: string;
      page: string;
    }
  | {
      view: "library-detail";
      node: string;
      recordSection?: string;
      relationshipView?: string;
      relationshipType?: string;
      provenance?: string;
      confidence?: string;
      nodeType?: string;
      includeCandidates?: string;
      relationshipSearch?: string;
    }
  | {
      view: "matrix";
      query: string;
      referencePresence: string;
      baselineGroup?: string;
      crosswalk: CompareCrosswalk;
      source: string;
      target: string;
      items: string;
      relationshipType: string;
      provenance: string;
      confidence: string;
      includeCandidates: string;
      chainCatalog: string;
      chainBenchmark: string;
      chainItem: string;
      baselineA: string;
      baselineB: string;
      intent: string;
      compareView: string;
      mappingSource: string;
      compareRun: string;
      page: string;
    }
  | {
      view: "patterns";
      pattern: string;
    }
  | {
      view: "templates";
      buildSection: "tasks" | "documents";
      task: string;
      templateType: string;
      framework: string;
      format: string;
      environment: string;
      baseline: string;
      controlFamily: string;
      category: string;
      query: string;
    }
  | {
      view: "sources";
      layer: SourceLayerMode;
      query: string;
      source: string;
      publisher: string;
      provenance: string;
      eligibility: string;
      lifecycle: string;
      access: string;
    }
  | {
      view: "commons";
      page?: string;
      selectedResources?: string;
      compareResources?: string;
      context?: string;
      query: string;
      lane: string;
      framework: string;
      lifecycle: string;
      audience: string;
      accessType: string;
      resourceType: string;
      category: string;
      collection: string;
      owner: string;
      costType: string;
      sort: string;
      showAll: string;
      viewMode: "list" | "map";
    }
  | {
      view: "commons-detail";
      page?: string;
      selectedResources?: string;
      compareResources?: string;
      context?: string;
      category?: string;
      id: string;
      query: string;
      resourceType: string;
      collection: string;
      owner: string;
      sort: string;
      showAll: string;
      viewMode: "list" | "map";
    }
  | { view: "start-here"; goal: string; context: string }
  | {
      view: "about";
    }
  | {
      view: "retired";
      query: string;
    }
  | {
      view: "not-found";
    };

function searchState(): ViewState {
  return {
    view: "search",
    query: "",
    filter: "",
    publisher: "",
    kind: "",
    objectType: "",
    sourceClass: "",
    controlFamily: "",
    severity: "",
    connectedOnly: "",
    sort: "relevance",
    viewMode: "list",
    collection: "",
    area: "",
    tags: [],
  };
}

function atlasMapState(): Extract<ViewState, { view: "atlas-map" }> {
  return {
    view: "atlas-map",
    ...normalizeResearchState({}),
    node: "",
    atlasLimb: "",
    atlasFramework: "",
    atlasJourney: "",
    atlasLayer: "",
    atlasContext: "",
    atlasDataset: "",
    relationshipView: "",
    relationshipType: "",
  };
}

function compareState(): Extract<ViewState, { view: "matrix" }> {
  return {
    view: "matrix",
    query: "",
    referencePresence: "all",
    baselineGroup: "",
    crosswalk: "intent",
    source: "",
    target: "",
    items: "",
    relationshipType: "",
    provenance: "",
    confidence: "",
    includeCandidates: "",
    chainCatalog: "",
    chainBenchmark: "",
    chainItem: "",
    baselineA: "",
    baselineB: "",
    intent: "",
    compareView: "list",
    mappingSource: "",
    compareRun: "",
    page: "",
  };
}

function normalizeCompareView(value: string): CompareViewMode | "" {
  if (value === "map") return "map";
  if (value === "list") return "list";
  return "";
}

function canonicalViewParam(view: string): AppView {
  if (view === "explore") return "search";
  if (view === "playbooks") return "patterns";
  return view as AppView;
}

export function parseViewState(search: string): ViewState {
  const params = new URLSearchParams(search);
  const query = params.get("q") || "";

  const rawView = params.get("view");
  const view = rawView ? canonicalViewParam(rawView) : "home";

  if (view === "retired" || (!rawView && /^[A-Z]{3}-\d{4}-\d+$/i.test(query))) {
    return { view: "retired", query };
  }

  if (view === "home") {
    return { view: "home" };
  }
  if (view === "pulse") {
    return { view, category: params.get("category") || "", event: params.get("event") || "", page: params.get("page") || "1" };
  }

  if (view === "atlas-map") {
    return {
      view,
      ...normalizeResearchState(Object.fromEntries(params)),
      node: params.get("node") || "",
      atlasLimb: params.get("atlasLimb") || "",
      atlasFramework: params.get("atlasFramework") || "",
      atlasJourney: normalizeJourneyId(params.get("atlasJourney")),
      atlasLayer: normalizeAtlasLayer(params.get("atlasLayer") || ""),
      atlasContext: normalizeAtlasContext(params.get("atlasContext") || ""),
      atlasDataset: normalizeAtlasDataset(params.get("atlasDataset") || ""),
      // Only a focused record has a connection list to open.
      relationshipView: params.get("node") && params.get("relationshipView") === "list" ? "list" : "",
      relationshipType: params.get("node") && params.get("relationshipView") === "list" ? params.get("relationshipType") || "" : "",
    };
  }

  if (view === "library-detail") {
    return {
      view,
      node: params.get("node") || "",
      ...(params.get("node") === "nist-zt:SP1800-35" && /^COLLABORATOR-[A-Z0-9-]+$/.test(params.get("section") || "") ? { recordSection: params.get("section")! } : {}),
      relationshipView: params.get("relationshipView") || "",
      relationshipType: params.get("relationshipType") || "",
      provenance: params.get("provenance") || "",
      confidence: params.get("confidence") || "",
      nodeType: params.get("nodeType") || "",
      includeCandidates: params.get("includeCandidates") || "",
      relationshipSearch: params.get("relationshipSearch") || "",
    };
  }

  if (view === "catalog-detail") {
    const fromGuide = params.get("fromGuide");
    const edition = params.get("edition");
    const benchmarkQuery = params.get("benchmarkQ");
    return {
      view,
      catalog: params.get("catalog") || params.get("framework") || "",
      ...(fromGuide ? { fromGuide } : {}),
      ...(edition ? { edition } : {}),
      ...(benchmarkQuery ? { benchmarkQuery } : {}),
      ...(params.get("disaHistory") === "true" ? { disaHistory: "true" } : {}),
      query: params.get("q") || "",
      family: params.get("family") || "",
      browseAll: params.get("browseAll") === "true" ? "true" : "",
      type: params.get("type") || "",
      area: params.get("area") || "",
      publisher: params.get("publisher") || "",
      lifecycle: params.get("lifecycle") || "",
      page: params.get("page") || "",
    };
  }

  if (view === "matrix") {
    if (!["source", "target", "items", "intent", "crosswalk", "workbench"].some(key => params.has(key))) {
      return { ...compareState(), crosswalk: "relationships", source: "nist-800-171", target: "nist-800-53", intent: "frameworks", compareRun: "true", query, referencePresence: ["mapped", "unmapped", "withdrawn"].includes(params.get("referencePresence") || "") ? params.get("referencePresence")! : "all" };
    }
    const state = compareState();
    return {
      ...state,
      crosswalk:
        ((params.get("crosswalk") || params.get("workbench")) as CompareCrosswalk) ||
        "intent",
      source: params.get("source") || "",
      target: params.get("target") || "",
      items: params.get("items") || "",
      query,
      referencePresence: ["mapped", "unmapped", "withdrawn"].includes(params.get("referencePresence") || "") ? params.get("referencePresence")! : "all",
      baselineGroup: ["only_a", "shared", "only_b"].includes(params.get("baselineGroup") || "") ? params.get("baselineGroup")! : "",
      relationshipType: params.get("relationshipType") || "",
      provenance: params.get("provenance") || "",
      confidence: params.get("confidence") || "",
      includeCandidates: params.get("includeCandidates") || "",
      chainCatalog: params.get("chainCatalog") || "",
      chainBenchmark: params.get("chainBenchmark") || "",
      chainItem: params.get("chainItem") || "",
      baselineA: params.get("baselineA") || "",
      baselineB: params.get("baselineB") || "",
      intent: params.get("intent") || "",
      compareView:
        normalizeCompareView(params.get("compareView") || "") || "list",
      mappingSource: params.get("mappingSource") || "",
      compareRun: params.get("compareRun") === "true" ? "true" : "",
      page: params.get("page") || "",
    };
  }

  if (view === "patterns") {
    return { view, pattern: params.get("pattern") || "" };
  }

  if (view === "templates") {
    return {
      view,
      buildSection:
        params.get("buildSection") === "tasks" ? "tasks" : "documents",
      task: params.get("task") || "",
      templateType: params.get("templateType") || "",
      framework: params.get("framework") || "",
      format: params.get("format") || "",
      environment: params.get("environment") || "",
      baseline: params.get("baseline") || "",
      controlFamily: params.get("controlFamily") || "",
      category: params.get("category") || "",
      query: params.get("q") || "",
    };
  }

  if (view === "sources") {
    return {
      view,
      layer: sourceLayerMode(params.get("layer")),
      query: params.get("q") || "",
      source: params.get("source") || "",
      publisher: params.get("publisher") || "",
      provenance: params.get("provenance") || "",
      eligibility: params.get("eligibility") || "",
      lifecycle: params.get("lifecycle") || "",
      access: params.get("access") || "",
    };
  }

  if (view === "commons") {
    return {
      view,
      query: params.get("q") || params.get("query") || "",
      lane: "all",
      framework: "",
      lifecycle: "",
      audience: "",
      accessType: "",
      resourceType: params.get("resourceType") || "",
      page: normalizeResourcePage(params.get("page")),
      ...(params.get("selectedResources") ? { selectedResources: params.get("selectedResources")! } : {}),
      ...(params.get("compareResources") === "true" ? { compareResources: "true" } : {}),
      category: resourceCategoryId(params.get("category") || ""),
      context: params.get("context") || "",
      collection: params.get("collection") || "",
      owner: params.get("owner") || "",
      costType: "",
      sort: params.get("sort") || "relevance",
      showAll: params.get("showAll") === "true" ? "true" : "",
      viewMode: params.get("viewMode") === "map" ? "map" : "list",
    };
  }

  if (view === "commons-detail") {
    return {
      view,
      id: params.get("id") || "",
      page: normalizeResourcePage(params.get("page")),
      ...(params.get("selectedResources") ? { selectedResources: params.get("selectedResources")! } : {}),
      ...(params.get("compareResources") === "true" ? { compareResources: "true" } : {}),
      category: resourceCategoryId(params.get("category") || ""),
      context: params.get("context") || "",
      query: params.get("q") || params.get("query") || "",
      resourceType: params.get("resourceType") || "",
      collection: params.get("collection") || "",
      owner: params.get("owner") || "",
      sort: params.get("sort") || "relevance",
      showAll: params.get("showAll") === "true" ? "true" : "",
      viewMode: params.get("viewMode") === "map" ? "map" : "list",
    };
  }

  if (view === "start-here") {
    return {
      view,
      goal: params.get("goal") || "",
      context: params.get("context") || "",
    };
  }

  if (view === "about") {
    return { view: "about" };
  }

  if (view === "not-found") {
    return { view: "not-found" };
  }

  return {
    view: "search",
    query,
    filter: params.get("filter") || "",
    publisher: params.get("publisher") || "",
    kind: params.get("kind") || "",
    objectType: "",
    sourceClass: "",
    controlFamily: "",
    severity: "",
    ...(params.get("disaHistory") === "true" ? { disaHistory: "true" } : {}),
    connectedOnly: params.get("connectedOnly") === "true" ? "true" : "",
    sort: ["relevance", "identifier", "title", "publication"].includes(params.get("sort") || "")
      ? params.get("sort") || "relevance"
      : "relevance",
    viewMode: params.get("view") === "map" ? "map" : "list",
    collection: libraryCollection(params.get("collection") || ""),
    groupBy: params.get("group") === "publication" ? "publication" : undefined,
    publicationGroup: params.get("group") === "publication" ? params.get("publicationGroup") || "" : "",
    area: params.get("area") || "",
    tags: [...new Set(params.getAll("tag").filter(Boolean))].sort(),
  };
}

export function normalizeViewState(
  view: AppView,
  state: Partial<ViewState> = {},
): ViewState {
  if (view === "home") {
    return { view: "home" };
  }

  if (view === "pulse") {
    const incoming = state as Extract<ViewState, { view: "pulse" }>;
    return { view, category: String(incoming.category || "").slice(0, 240), event: String(incoming.event || "").slice(0, 240), page: String(Math.max(1, Math.floor(Number(incoming.page) || 1))) };
  }

  if (view === "atlas-map") {
    const incoming = state as Extract<ViewState, { view: "atlas-map" }>;
    return {
      ...atlasMapState(),
      ...incoming,
      ...normalizeResearchState(incoming),
      view,
    };
  }

  if (view === "library-detail") {
    return {
      view,
      node:
        (state as Extract<ViewState, { view: "library-detail" }>).node || "",
      ...((state as Extract<ViewState, { view: "library-detail" }>).node === "nist-zt:SP1800-35" && /^COLLABORATOR-[A-Z0-9-]+$/.test((state as Extract<ViewState, { view: "library-detail" }>).recordSection || "")
        ? { recordSection: (state as Extract<ViewState, { view: "library-detail" }>).recordSection } : {}),
      relationshipView:
        (state as Extract<ViewState, { view: "library-detail" }>)
          .relationshipView || "",
      relationshipType:
        (state as Extract<ViewState, { view: "library-detail" }>)
          .relationshipType || "",
      provenance:
        (state as Extract<ViewState, { view: "library-detail" }>).provenance ||
        "",
      confidence:
        (state as Extract<ViewState, { view: "library-detail" }>).confidence ||
        "",
      nodeType:
        (state as Extract<ViewState, { view: "library-detail" }>).nodeType ||
        "",
      includeCandidates:
        (state as Extract<ViewState, { view: "library-detail" }>)
          .includeCandidates || "",
      relationshipSearch:
        (state as Extract<ViewState, { view: "library-detail" }>)
          .relationshipSearch || "",
    };
  }

  if (view === "catalog-detail") {
    const incoming = state as Extract<ViewState, { view: "catalog-detail" }>;
    return {
      view,
      catalog: incoming.catalog || "",
      ...(incoming.fromGuide ? { fromGuide: incoming.fromGuide } : {}),
      ...(incoming.edition ? { edition: incoming.edition } : {}),
      ...(incoming.disaHistory === "true" ? { disaHistory: "true" } : {}),
      ...(incoming.benchmarkQuery ? { benchmarkQuery: incoming.benchmarkQuery } : {}),
      query: incoming.query || "",
      family: incoming.family || "",
      browseAll: incoming.browseAll === "true" ? "true" : "",
      type: incoming.type || "",
      area: incoming.area || "",
      publisher: incoming.publisher || "",
      lifecycle: incoming.lifecycle || "",
      page: incoming.page || "",
    };
  }

  if (view === "matrix") {
    const incoming = state as Extract<ViewState, { view: "matrix" }>;
    if (!Object.keys(incoming).length) return { ...compareState(), crosswalk: "relationships", source: "nist-800-171", target: "nist-800-53", intent: "frameworks", compareRun: "true" };
    return {
      ...compareState(),
      ...incoming,
      view,
      crosswalk: incoming.crosswalk || (incoming as any).workbench || "intent",
      referencePresence: ["mapped", "unmapped", "withdrawn"].includes(incoming.referencePresence) ? incoming.referencePresence : "all",
      baselineGroup: ["only_a", "shared", "only_b"].includes(incoming.baselineGroup || "") ? incoming.baselineGroup : "",
    };
  }

  if (view === "patterns") {
    return {
      view,
      pattern:
        (state as Extract<ViewState, { view: "patterns" }>).pattern || "",
    };
  }

  if (view === "templates") {
    const incoming = state as Extract<ViewState, { view: "templates" }>;
    return {
      view,
      buildSection:
        incoming.buildSection === "tasks" ? "tasks" : "documents",
      task: incoming.task || "",
      templateType: incoming.templateType || "",
      framework: incoming.framework || "",
      format: incoming.format || "",
      environment: incoming.environment || "",
      baseline: incoming.baseline || "",
      controlFamily: incoming.controlFamily || "",
      category: incoming.category || "",
      query: incoming.query || "",
    };
  }

  if (view === "sources") {
    const incoming = state as Extract<ViewState, { view: "sources" }>;
    return {
      view,
      layer: sourceLayerMode(incoming.layer),
      query: incoming.query || "",
      source: incoming.source || "",
      publisher: incoming.publisher || "",
      provenance: incoming.provenance || "",
      eligibility: incoming.eligibility || "",
      lifecycle: incoming.lifecycle || "",
      access: incoming.access || "",
    };
  }

  if (view === "commons") {
    const incoming = state as Extract<ViewState, { view: "commons" }>;
    return {
      view,
      query: incoming.query || "",
      lane: "all",
      framework: "",
      lifecycle: "",
      audience: "",
      accessType: "",
      resourceType: incoming.resourceType || "",
      page: normalizeResourcePage(incoming.page),
      ...(incoming.selectedResources ? { selectedResources: incoming.selectedResources } : {}),
      ...(incoming.compareResources === "true" ? { compareResources: "true" } : {}),
      category: resourceCategoryId(incoming.category || ""),
      context: incoming.context || "",
      collection: incoming.collection || "",
      owner: incoming.owner || "",
      costType: "",
      sort: incoming.sort || "relevance",
      showAll: incoming.showAll === "true" ? "true" : "",
      viewMode: incoming.viewMode === "map" ? "map" : "list",
    };
  }

  if (view === "commons-detail") {
    const incoming = state as Extract<ViewState, { view: "commons-detail" }>;
    return {
      view,
      id: incoming.id || "",
      page: normalizeResourcePage(incoming.page),
      ...(incoming.selectedResources ? { selectedResources: incoming.selectedResources } : {}),
      ...(incoming.compareResources === "true" ? { compareResources: "true" } : {}),
      category: resourceCategoryId(incoming.category || ""),
      context: incoming.context || "",
      query: incoming.query || "",
      resourceType: incoming.resourceType || "",
      collection: incoming.collection || "",
      owner: incoming.owner || "",
      sort: incoming.sort || "relevance",
      showAll: incoming.showAll === "true" ? "true" : "",
      viewMode: incoming.viewMode === "map" ? "map" : "list",
    };
  }

  if (view === "start-here") {
    const incoming = state as Extract<ViewState, { view: "start-here" }>;
    return {
      view,
      goal: incoming.goal || "",
      context: incoming.context || "",
    };
  }

  if (view === "about") {
    return { view: "about" };
  }

  if (view === "not-found") {
    return { view: "not-found" };
  }

  if (view === "retired") {
    return {
      view,
      query: (state as Extract<ViewState, { view: "retired" }>).query || "",
    };
  }

  const base = searchState();
  const incoming = state as Extract<ViewState, { view: "search" }>;
  return {
    ...base,
    ...incoming,
    view: "search",
    objectType: "",
    sourceClass: "",
    controlFamily: "",
    severity: "",
    collection: libraryCollection(incoming.collection || ""),
    tags: Array.isArray(incoming.tags) ? [...new Set(incoming.tags.filter(Boolean))].sort() : [],
  };
}

function setIfValue(params: URLSearchParams, key: string, value: string) {
  if (value) {
    params.set(key, value);
  }
}

export function serializeViewState(state: ViewState): string {
  const params = new URLSearchParams();

  if (state.view === "home") {
    setIfValue(params, "view", "home");
  } else if (state.view === "pulse") {
    params.set("view", "pulse");
    setIfValue(params, "category", state.category);
    setIfValue(params, "event", state.event);
    if (state.page && state.page !== "1") setIfValue(params, "page", state.page);
  } else if (state.view === "atlas-map") {
    params.set("view", "atlas-map");
    const research = normalizeResearchState(state);
    setIfValue(params, "atlasResearch", research.atlasResearch);
    setIfValue(params, "atlasPins", research.atlasPins);
    setIfValue(params, "atlasFrom", research.atlasFrom);
    setIfValue(params, "atlasTo", research.atlasTo);
    if (research.atlasDirection === "either") params.set("atlasDirection", "either");
    if (research.atlasHops !== "4") params.set("atlasHops", research.atlasHops);
    setIfValue(params, "node", state.node);
    setIfValue(params, "atlasLimb", state.atlasLimb);
    setIfValue(params, "atlasFramework", state.atlasFramework);
    setIfValue(params, "atlasJourney", normalizeJourneyId(state.atlasJourney));
    setIfValue(params, "atlasLayer", normalizeAtlasLayer(state.atlasLayer));
    setIfValue(params, "atlasContext", normalizeAtlasContext(state.atlasContext));
    setIfValue(params, "atlasDataset", normalizeAtlasDataset(state.atlasDataset));
    if (state.node && state.relationshipView === "list") {
      params.set("relationshipView", "list");
      setIfValue(params, "relationshipType", state.relationshipType);
    }
  } else if (state.view === "search") {
    setIfValue(params, "view", "search");
    setIfValue(params, "q", state.query);
    setIfValue(params, "filter", state.filter);
    setIfValue(params, "publisher", state.publisher);
    setIfValue(params, "kind", state.kind);
    setIfValue(params, "connectedOnly", state.connectedOnly);
    if (state.disaHistory === "true") params.set("disaHistory", "true");
    if (state.sort !== "relevance") setIfValue(params, "sort", state.sort);
    if (state.viewMode === "map") setIfValue(params, "view", "map");
    if (state.groupBy === "publication") {
      params.set("group", state.groupBy);
      setIfValue(params, "publicationGroup", state.publicationGroup || "");
    }
    setIfValue(params, "area", state.area);
    setIfValue(params, "collection", state.collection);
    for (const tag of [...new Set(state.tags)].sort()) params.append("tag", tag);
  } else if (state.view === "catalog-detail") {
    params.set("view", state.view);
    setIfValue(params, "catalog", state.catalog);
    setIfValue(params, "fromGuide", state.fromGuide || "");
    setIfValue(params, "edition", state.edition || "");
    setIfValue(params, "benchmarkQ", state.benchmarkQuery || "");
    if (state.disaHistory === "true") params.set("disaHistory", "true");
    setIfValue(params, "q", state.query);
    setIfValue(params, "family", state.family);
    setIfValue(params, "browseAll", state.browseAll);
    setIfValue(params, "type", state.type);
    setIfValue(params, "area", state.area);
    setIfValue(params, "publisher", state.publisher);
    setIfValue(params, "lifecycle", state.lifecycle);
    setIfValue(params, "page", state.page);
  } else if (state.view === "library-detail") {
    params.set("view", state.view);
    setIfValue(params, "node", state.node);
    setIfValue(params, "section", state.recordSection || "");
    if (state.relationshipView === "map") {
      params.set("relationshipView", "map");
    } else if (
      state.relationshipView === "list" ||
      state.relationshipView === "table"
    ) {
      params.set("relationshipView", "list");
    }
    setIfValue(params, "relationshipType", state.relationshipType || "");
    setIfValue(params, "provenance", state.provenance || "");
    setIfValue(params, "confidence", state.confidence || "");
    setIfValue(params, "nodeType", state.nodeType || "");
    setIfValue(params, "includeCandidates", state.includeCandidates || "");
    setIfValue(params, "relationshipSearch", state.relationshipSearch || "");
  } else if (state.view === "matrix") {
    params.set("view", state.view);
    setIfValue(params, "q", state.query);
    if (state.referencePresence !== "all") setIfValue(params, "referencePresence", state.referencePresence);
    setIfValue(params, "baselineGroup", state.baselineGroup);
    setIfValue(params, "crosswalk", state.crosswalk);
    setIfValue(params, "source", state.source);
    setIfValue(params, "target", state.target);
    setIfValue(params, "items", state.items);
    setIfValue(params, "relationshipType", state.relationshipType);
    setIfValue(params, "intent", state.intent);
    setIfValue(params, "mappingSource", state.mappingSource);
    setIfValue(params, "compareRun", state.compareRun);
    setIfValue(params, "page", state.page);
  } else if (state.view === "patterns") {
    params.set("view", "patterns");
    setIfValue(params, "pattern", state.pattern);
  } else if (state.view === "templates") {
    params.set("view", state.view);
    setIfValue(
      params,
      "buildSection",
      state.buildSection === "documents" ? "" : state.buildSection,
    );
    setIfValue(params, "task", state.task);
    setIfValue(params, "templateType", state.templateType);
    setIfValue(params, "framework", state.framework);
    setIfValue(params, "format", state.format);
    setIfValue(params, "environment", state.environment);
    setIfValue(params, "baseline", state.baseline);
    setIfValue(params, "controlFamily", state.controlFamily);
    setIfValue(params, "category", state.category);
    setIfValue(params, "q", state.query);
  } else if (state.view === "sources") {
    params.set("view", state.view);
    if (state.layer !== "all") setIfValue(params, "layer", state.layer);
    setIfValue(params, "q", state.query);
    setIfValue(params, "source", state.source);
    setIfValue(params, "publisher", state.publisher);
    setIfValue(params, "provenance", state.provenance);
    setIfValue(params, "eligibility", state.eligibility);
    setIfValue(params, "lifecycle", state.lifecycle);
    setIfValue(params, "access", state.access);
  } else if (state.view === "commons") {
    params.set("view", state.view);
    setIfValue(params, "q", state.query);
    setIfValue(params, "resourceType", state.resourceType);
    if (state.page && state.page !== "1") setIfValue(params, "page", normalizeResourcePage(state.page));
    setIfValue(params, "selectedResources", state.selectedResources || "");
    if (state.compareResources === "true") setIfValue(params, "compareResources", "true");
    setIfValue(params, "category", state.category || "");
    setIfValue(params, "context", state.context || "");
    setIfValue(params, "collection", state.collection);
    setIfValue(params, "owner", state.owner);
    if (state.sort && state.sort !== "relevance") setIfValue(params, "sort", state.sort);
    setIfValue(params, "showAll", state.showAll);
    if (state.viewMode === "map") setIfValue(params, "viewMode", "map");
  } else if (state.view === "commons-detail") {
    params.set("view", state.view);
    setIfValue(params, "id", state.id);
    setIfValue(params, "q", state.query);
    setIfValue(params, "resourceType", state.resourceType);
    if (state.page && state.page !== "1") setIfValue(params, "page", normalizeResourcePage(state.page));
    setIfValue(params, "selectedResources", state.selectedResources || "");
    if (state.compareResources === "true") setIfValue(params, "compareResources", "true");
    setIfValue(params, "category", state.category || "");
    setIfValue(params, "context", state.context || "");
    setIfValue(params, "collection", state.collection);
    setIfValue(params, "owner", state.owner);
    if (state.sort && state.sort !== "relevance") setIfValue(params, "sort", state.sort);
    setIfValue(params, "showAll", state.showAll);
    if (state.viewMode === "map") setIfValue(params, "viewMode", "map");
  } else if (state.view === "start-here") {
    params.set("view", state.view);
    setIfValue(params, "goal", state.goal);
    setIfValue(params, "context", state.context);
  } else if (state.view === "about") {
    params.set("view", state.view);
  } else if (state.view === "retired") {
    params.set("view", state.view);
    setIfValue(params, "q", state.query);
  }

  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

export type AtlasMapUrlOptions = {
  node?: string;
  atlasLimb?: string;
  atlasFramework?: string;
  atlasJourney?: string;
  atlasLayer?: string;
  atlasContext?: string;
  atlasDataset?: string;
  relationshipView?: "list" | "";
  relationshipType?: string;
};

export type CompareUrlOptions = Partial<
  Extract<ViewState, { view: "matrix" }>
> & {
  compareView?: CompareViewMode;
};

export function buildCompareUrl(options: CompareUrlOptions = {}): string {
  const state = normalizeViewState("matrix", {
    ...compareState(),
    ...options,
    view: "matrix",
    compareView: options.compareView || "list",
  }) as Extract<ViewState, { view: "matrix" }>;
  return serializeViewState(state);
}

export function buildAtlasMapUrl(options: AtlasMapUrlOptions = {}): string {
  const state = normalizeViewState("atlas-map", {
    ...atlasMapState(),
    ...options,
    view: "atlas-map",
    atlasJourney: normalizeJourneyId(options.atlasJourney),
    atlasLayer: normalizeAtlasLayer(options.atlasLayer || ""),
    atlasContext: normalizeAtlasContext(options.atlasContext || ""),
    atlasDataset: normalizeAtlasDataset(options.atlasDataset || ""),
  }) as Extract<ViewState, { view: "atlas-map" }>;
  return serializeViewState(state);
}

export function nodeIdFromItemId(
  runtime: { searchLibrary: (query: string) => Array<{ id: string; item_id?: string }> },
  itemId: string,
): string | null {
  const match =
    runtime
      .searchLibrary(itemId)
      .find((entry) => entry.item_id === itemId) ||
    runtime.searchLibrary(itemId)[0];
  return match?.id ?? null;
}

import { resourceContextFile, resourceContextId } from "./contextualResourceRecommendations.mjs";
import { isComparisonRecord } from "../../shared/content-comparison.mjs";
import { comparisonPairKey, comparisonScopeAllowed } from "../../shared/compare-scope.mjs";
import { isBaselineSelection, isComparisonCapableEdge, mappingSourceIdsForEdge } from "../../shared/compare-capability.mjs";
import { createFederalGraphRuntime } from "../../app/runtime.mjs";
import { ATLAS_NEIGHBORHOOD_SHARD_COUNT, atlasNeighborhoodShardId, atlasNeighborhoodSourceIds } from "../../app/atlas-neighborhood.mjs";
import { RUNTIME_CACHE_VERSION } from "../../shared/runtime-cache-version.mjs";
import { takeRouteResponse } from "../../shared/route-prefetch.mjs";
import { recordBootstrapSources } from "../../shared/record-source-bootstrap.mjs";
import { decompressArtifactResponse } from "../../shared/gzip-response.mjs";
import type { PublisherClause } from "../../shared/source-text-presentation.mjs";
import type {
  CommonsResourceDataset,
  CommonsSearchIndex,
} from "./commonsTypes";
import type { ViewState } from "./viewState";
import type { AtlasSpine } from "./atlasSpine";
import { expandLibrarySearchTransport } from "./librarySearchTransport";

const CACHE_VERSION = RUNTIME_CACHE_VERSION;
const artifactCache = new Map<string, Promise<unknown>>();
function fetchRouteArtifact(path: string, signal: AbortSignal): Promise<Response> {
  const pending = (globalThis as typeof globalThis & {
    __ATLAS_ROUTE_PREFETCH__?: Map<string, Promise<Response>>;
  }).__ATLAS_ROUTE_PREFETCH__;
  const url = typeof document === "undefined" ? path : new URL(path, document.baseURI).href;
  const prefetched = takeRouteResponse(pending, url, signal);
  if (!prefetched) return fetch(path, { signal });
  return prefetched;
}
// A cold CDN fetch of a multi-megabyte artifact regularly needs more than four
// seconds, and the uncompressed fallback is strictly larger than the
// compressed file it replaces. The old budgets turned ordinary slow responses
// into "did not load" errors that a manual reload then fixed, because the
// second attempt hit a warm cache. Failing slowly is better than reporting a
// failure that is not real; the surface shows a loading state meanwhile.
const COMPRESSED_ARTIFACT_TIMEOUT_MS = 12_000;
const FALLBACK_ARTIFACT_TIMEOUT_MS = 25_000;
const JSON_WORKER_TIMEOUT_MS = 10_000;
const TRANSIENT_RETRY_DELAY_MS = 750;

export function isTransientHostStatus(status: number) {
  return status === 408 || status === 429 || status >= 500;
}

export type RuntimeLoadErrorCode =
  | "artifact_timeout"
  | "artifact_unavailable"
  | "artifact_invalid"
  | "worker_timeout"
  | "worker_failure";

export class RuntimeLoadError extends Error {
  code: RuntimeLoadErrorCode;

  constructor(code: RuntimeLoadErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RuntimeLoadError";
    this.code = code;
  }
}

export type ArtifactFetchOptions = {
  bypassCache?: boolean;
  compressedTimeoutMs?: number;
  fallbackTimeoutMs?: number;
  preferNativeEncoding?: boolean;
};

export function clearRuntimeArtifactCache(path?: string) {
  if (path) artifactCache.delete(path);
  else artifactCache.clear();
}

async function optionalArtifact<T>(path: string, fallback: T): Promise<T> {
  try {
    return (await fetchArtifact(path)) as T;
  } catch (error) {
    console.warn(`Optional Control Atlas data did not load: ${path}`, error);
    return fallback;
  }
}

async function withDeadline<T>(
  timeoutMs: number,
  code: RuntimeLoadErrorCode,
  task: (signal: AbortSignal) => Promise<T>,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = globalThis.setTimeout(() => {
      controller.abort();
      reject(new RuntimeLoadError(code, "The requested data took too long to load."));
    }, timeoutMs);
  });
  try {
    const value = await Promise.race([task(controller.signal), timeout]);
    settled = true;
    return value;
  } finally {
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
    }
    // Cancel only when the request did not finish. Aborting unconditionally
    // also fired on the success path, cancelling a body that had already been
    // handed to the JSON worker and logging a spurious ERR_ABORTED.
    if (!settled) {
      controller.abort();
    }
  }
}

export type TemplateRegistry = {
  templates?: Array<Record<string, unknown>>;
};

export type OfficialArtifactRegistry = {
  retrieved_on?: string;
  compatibility_levels?: string[];
  artifacts?: Array<Record<string, unknown>>;
};

export type ComplianceWorkflowRegistry = {
  retrieved_on?: string;
  workflows?: Array<Record<string, unknown>>;
};

export type ComplianceToolRegistry = {
  retrieved_on?: string;
  tools?: Array<Record<string, unknown>>;
};

export type FedrampTransitionIndex = {
  retrieved_on?: string;
  source?: Record<string, unknown>;
  interpretation_notice?: string;
  official_links?: Record<string, string>;
  milestones?: Array<Record<string, unknown>>;
  process_statuses?: Array<Record<string, unknown>>;
  current_artifact_rules?: Record<string, string[]>;
  legacy_mappings?: Array<Record<string, unknown>>;
  resolved_rules?: Array<Record<string, unknown>>;
  legacy_assets?: Array<Record<string, unknown>>;
};

export type LibrarySearchArtifact = {
  document_count?: number;
  record_sections?: Record<string, Array<{ id: string; name: string }>>;
  identifier_aliases?: Record<string, string[]>;
  facets?: {
    objectTypes: string[];
    publishers: string[];
    sourceClasses: string[];
    controlFamilies: string[];
    severities: string[];
  };
  browse_counts?: {
    object_types?: Record<string, number>;
    tags?: Record<string, number>;
  };
  indexed_transport?: {
    columns: unknown[][];
    fields: string[];
    format: "columns-v1";
  };
  documents: Array<Record<string, unknown>>;
};


export type ComparisonPair = {
  scope: "frameworks" | "implementation";
  edge_count: number;
  path: string;
  bytes: number;
};

export type ComparisonBaseline = Omit<ComparisonPair, "scope"> & {
  scope: "baselines";
  name: string;
  source_id: string;
  publication: string;
  version: string;
  lifecycle_status: string;
};

export type ComparisonContent = { record_count: number; path: string; bytes: number };

export type CatalogPublishedEdition = {
  version: string;
  date: string | null;
  record_count: number;
  retained: boolean;
  historical_count?: number;
  sunset?: boolean;
};

export type CatalogPublishedGroup = {
  name: string;
  path: string;
  record_count: number;
  editions?: CatalogPublishedEdition[];
};

export type RuntimeBundle = {
  pulsePointers?: unknown;
  runtime: ReturnType<typeof createFederalGraphRuntime>;
  recordContextReady?: boolean;
  recordResourcePreview?: RecordResourcePreview;
  sourceFilesStatus?: "ready" | "unavailable";
  templateRegistry: TemplateRegistry;
  atlasSpine?: AtlasSpine;
  catalogSummaries?: Array<Record<string, any>>;
  catalogPublishedGroups?: CatalogPublishedGroup[];
  catalogRecordsReady?: boolean;
  officialArtifactRegistry?: OfficialArtifactRegistry;
  complianceWorkflowRegistry?: ComplianceWorkflowRegistry;
  complianceToolRegistry?: ComplianceToolRegistry;
  fedrampTransitionIndex?: FedrampTransitionIndex;
  commonsSearchIndex?: CommonsSearchIndex;
  commonsDataset?: CommonsResourceDataset;
  mappingSources?: Record<string, Array<{ value: string; label: string }>>;
  comparisonContent?: Record<string, ComparisonContent>;
  comparisonMappingAvailable?: boolean;
  comparisonInventoryMappings?: Array<Record<string, any>>;
  comparisonPairs?: Record<string, ComparisonPair>;
  comparisonBaselines?: Record<string, ComparisonBaseline>;
  comparisonItems?: Record<string, string>;
  comparisonItemTargets?: Record<string, string[]>;
  comparisonStatus?: "idle" | "ready" | "unsupported" | "scope-mismatch" | "error";
  comparisonError?: string;
  librarySearchReady: boolean;
  /** True only after the source ledger has loaded, even if it contains no rows. */
  sourcesReady?: boolean;
  routeReady: boolean;
  graphReady: boolean;
  /** The template dataset is loaded: enough for document templates, not the full graph. */
  templateDataReady?: boolean;
};

export type AtlasNeighborhoodNode = {
  id: string;
  node_type?: string;
  label?: string;
  parent_id?: string;
  source_id?: string;
  publication_source_id?: string;
  artifact_ids?: string[];
  source_refs?: string[];
  ancestor_path?: Array<{
    id: string;
    label: string;
    node_type: string;
    origin: "structural" | "organizing";
  }>;
  display_path?: Array<{
    id: string;
    label: string;
    node_type: string;
    origin: "structural" | "organizing" | "authority";
  }>;
  metadata?: {
    item_id?: string;
    publisher_item_id?: string;
    title?: string;
    description?: string;
    publication_date?: string;
    catalog_id?: string;
    family?: string;
    structural_child_count?: number;
    structural_descendant_record_count?: number;
    identity_category?: string;
    classification_provenance?: "publisher" | "referenced" | "inferred";
    related_categories?: Array<{
      code: string;
      label: string;
      provenance: "referenced" | "inferred";
      source_ref?: { locator?: string; source_id?: string };
    }>;
    fedramp_scope?: { common: Record<string, unknown>; classes: Record<string, Record<string, unknown>> };
    source_locator?: string;
    check_text?: string;
    fix_text?: string;
    discussion?: string;
    implementation_examples?: string[];
    assessment_objectives?: Array<Record<string, unknown>>;
    assessment_method_details?: Array<Record<string, unknown>>;
    publisher_control_references?: Record<string, string>;
    source_text_presentation?: Record<string, {
      version: 1;
      blocks: Array<
        | { kind: "paragraph" | "code"; start: number; end: number; language?: string }
        | { kind: "list"; ordered: boolean; items: Array<{ start: number; end: number }> }
        | { kind: "clauses"; roots: PublisherClause[] }
      >;
    }>;
  };
};

export type AtlasNeighborhoodEdge = {
  id: string;
  source_node_id: string;
  target_node_id: string;
  relationship_type: string;
  relationship_class: "structural" | "applicability" | "correlation";
  provenance_class: string;
  publication_status: string;
  confidence: string;
  evidence_ids?: string[];
  source_refs?: Array<{
    source_id?: string;
    ref_type?: string;
    locator?: string;
  }>;
  rationale?: string;
  navigation_note?: string;
};

export type AtlasNeighborhoodRecord = {
  source_register?: { source_ids?: string[]; expected_source_ids: string[]; sources?: Array<Record<string, unknown>> };
  center_node: AtlasNeighborhoodNode;
  nodes: AtlasNeighborhoodNode[];
  edges: AtlasNeighborhoodEdge[];
  structural_path: Array<{
    id: string;
    label: string;
    node_type: string;
    origin: "structural" | "organizing" | "authority";
  }>;
  structural_paths?: Array<Array<{
    id: string;
    label: string;
    node_type: string;
    origin: "structural" | "organizing" | "authority";
  }>>;
  published_connection_count: number;
  candidate_connection_count: number;
};

type AtlasNeighborhoodShardRecord = {
  center_node?: Record<string, unknown>;
  nodes: Array<[string, string, string, string, string, string, string, string, string, number, number, { id: string; source_id?: string; metadata: Pick<NonNullable<AtlasNeighborhoodNode["metadata"]>, "catalog_id" | "item_id" | "fedramp_scope" | "source_locator" | "source_text_presentation">; source_refs?: AtlasNeighborhoodNode["source_refs"]; publication_source_id?: string; artifact_ids?: string[] }?]>;
  edges: Array<[
    string,
    string,
    string,
    string,
    "structural" | "applicability" | "correlation",
    string,
    string,
    string,
    Array<[string, string, string]>,
  ]>;
  structural_path: string[];
  structural_paths?: string[][];
  published_connection_count: number;
  candidate_connection_count: number;
};

type LibrarySearchBootstrap = {
  librarySearch: LibrarySearchArtifact;
};

export type RuntimeArtifactPlan = {
  atlasSpine: boolean;
  catalogBootstrap: boolean;
  catalogFamily: string;
  catalogId: string;
  commons: boolean;
  commonsDirectory?: boolean;
  officialFiles?: boolean;
  fullGraph: boolean;
  librarySearch: boolean;
  recordNodeId: string;
  registries: boolean;
  sources: boolean;
  /** A chosen document reads the small template dataset, not the full graph. */
  templateDataset?: boolean;
};

export function runtimeArtifactPlan(
  state: ViewState,
  options: {
    graphRequested?: boolean;
    searchOverlayOpen?: boolean;
    /** The territory sheet asks for record search only when the reader reaches for it. */
    librarySearchRequested?: boolean;
  } = {},
): RuntimeArtifactPlan {
  // Templates now lands directly on the document browser, so every visit needs
  // the small template registries to render the list at all.
  const buildDetailRequested = state.view === "templates";
  // The contextual resource module is secondary material beside a chosen task
  // or document, so its index stays off the arrival path.
  const buildContextRequested =
    state.view === "templates" &&
    (state.buildSection === "tasks" ||
      Boolean(state.task) ||
      Boolean(state.templateType));
  // Compare uses content-addressed pair shards even when a previous view had
  // requested the full graph. That request must never leak across the boundary.
  const fullGraph = state.view !== "matrix" && Boolean(options.graphRequested);
  const templateDataset = state.view === "templates" && Boolean(state.templateType) && !fullGraph;
  // A real record is in focus on the Atlas route — not the landing board and
  // not one of the synthetic structural nodes the drill-down uses.
  const atlasRecordFocused =
    state.view === "atlas-map" &&
    Boolean(state.node) &&
    state.node !== "foundation" &&
    state.node !== "landscape" &&
    !state.node.startsWith("hierarchy:");
  // The territory sheet draws from its own small index. It needs neither the 11 MB relationship
  // network nor the hierarchy spine; a focused record adds only its own neighborhood shard.
  if (state.view === "atlas-map") {
    return { atlasSpine: false, catalogBootstrap: true, catalogId: "", catalogFamily: "",
      commons: atlasRecordFocused || Boolean(state.atlasFramework) || Boolean(options.searchOverlayOpen), commonsDirectory: !options.searchOverlayOpen, fullGraph: false, librarySearch: atlasRecordFocused || Boolean(state.atlasResearch) || Boolean(options.librarySearchRequested) || Boolean(options.searchOverlayOpen), recordNodeId: atlasRecordFocused ? state.node : "",
      registries: false, sources: atlasRecordFocused || Boolean(state.atlasResearch) || Boolean(options.searchOverlayOpen) };
  }
  return {
    atlasSpine: false,
    catalogBootstrap:
      state.view === "library-detail" ||
      state.view === "catalog-detail" ||
      state.view === "matrix" ||
      state.view === "search" ||
      buildDetailRequested,
    catalogId: state.view === "catalog-detail" ? state.catalog : "",
    catalogFamily:
      state.view === "catalog-detail" ? state.family : "",
    commons:
      state.view === "catalog-detail" ||
      state.view === "library-detail" ||
      state.view === "commons" ||
      state.view === "commons-detail" ||
      state.view === "search" ||
      buildContextRequested ||
      Boolean(options.searchOverlayOpen),
    commonsDirectory: ["commons", "catalog-detail", "library-detail"].includes(state.view) && !options.searchOverlayOpen,
    fullGraph,
    officialFiles: state.view === "sources",
    templateDataset,
    librarySearch:
      state.view === "search" ||
      state.view === "retired" ||
      Boolean(options.searchOverlayOpen),
    recordNodeId:
      state.view === "library-detail" || atlasRecordFocused ? state.node : "",
    registries:
      state.view === "search" ||
      buildDetailRequested ||
      Boolean(options.searchOverlayOpen),
    sources:
      state.view === "sources" ||
      state.view === "commons-detail" ||
      state.view === "catalog-detail" ||
      state.view === "library-detail" ||
      state.view === "matrix" ||
      state.view === "search" ||
      // A focused Atlas record shows the publisher's own source link, which
      // needs sources.json. The Atlas board (no focused record) still skips
      // it — the landing and drill-down columns never name a source.
      atlasRecordFocused ||
      buildDetailRequested ||
      Boolean(options.searchOverlayOpen),
  };
}

/**
 * Start route-scoped data requests while the React route modules are still
 * downloading. fetchArtifact owns the shared promise cache, so the staged
 * loader consumes these exact requests instead of starting a second fetch.
 */
export async function preloadRuntimeArtifacts(state: ViewState) {
  const completePlan = runtimeArtifactPlan(state);
  const plan = state.view === "library-detail"
    ? { ...completePlan, sources: false, atlasSpine: false, commons: false }
    : completePlan;
  const requests: Array<Promise<unknown>> = [];
  const add = (path: string) => requests.push(fetchArtifact(path));
  if (plan.librarySearch || plan.fullGraph) {
    add(artifactPath("library-search.json"));
  }
  if (plan.sources || plan.fullGraph) {
    add(artifactPath("sources.json"));
  }
  if (plan.catalogBootstrap) {
    requests.push(loadCatalogBootstrapArtifact(Boolean(plan.recordNodeId && !plan.sources && !plan.fullGraph)));
  }
  if (plan.atlasSpine) {
    add(artifactPath("atlas-spine.json"));
  }
  // A catalog route first paints from sources + catalog-bootstrap. Its larger
  // record shard starts after that shell is ready instead of competing with
  // the files needed for orientation.
  if (plan.recordNodeId) {
    const nodeId = plan.recordNodeId;
    const catalog = loadCatalogBootstrapArtifact(!plan.sources && !plan.fullGraph) as Promise<{ catalog_bootstrap?: CatalogBootstrap }>;
    const neighborhood = loadAtlasNeighborhood(nodeId, catalog);
    requests.push(neighborhood);
    requests.push(Promise.all([catalog, neighborhood]).then(([artifact, record]) => {
      const bootstrap = artifact.catalog_bootstrap || {};
      const publication = bootstrap.catalogs?.find(entry => entry.id === nodeId.split(":")[0]);
      return loadRecordSources(String(record?.center_node.source_id || publication?.source_id || ""), bootstrap, record);
    }));
  }
  if (plan.officialFiles && !plan.registries) add("./data/official-artifact-registry.json");
  if (plan.registries) {
    add("./data/template-registry.json");
    add("./data/official-artifact-registry.json");
    add("./data/compliance-workflows.json");
    add("./data/compliance-tool-registry.json");
    add("./data/fedramp-transition-index.json");
  }
  if (plan.commons && state.view !== "library-detail") {
    add("./data/generated/commons-search-index.json");
    if (!plan.commonsDirectory) add("./data/commons-resource-dataset.json");
  }
  if (plan.fullGraph) {
    add(artifactPath("nodes.json"));
    add(artifactPath("edges.json"));
    add(artifactPath("evidence.json"));
    add(artifactPath("graph-health.json"));
  }

  await Promise.allSettled(requests);
}

export async function fetchArtifact(path: string, options: ArtifactFetchOptions = {}) {
  const cached = options.bypassCache ? undefined : artifactCache.get(path);
  if (cached) {
    return cached;
  }

  const request = (async () => {
    // Only a rejected compressed fetch used to take the whole artifact down
    // with it: the .then() never ran, so the uncompressed fallback never got
    // its turn. Under load that intermittently left Resources reporting an
    // empty directory. Any failure of the compressed path now falls through.
    // Search payloads are intentionally handled off the main thread. The
    // columnar index avoids eager record expansion, and this keeps parsing its
    // bounded chunks from delaying route paint.
    // Supporting directory JSON must not occupy the record's rendering thread.
    const parseOffThread = path.includes("library-search") || path.includes("commons-search-index");
    if (!options.preferNativeEncoding) {
      try {
        return await withDeadline(
          options.compressedTimeoutMs ?? COMPRESSED_ARTIFACT_TIMEOUT_MS,
          "artifact_timeout",
          async (signal) => {
            const compressedPath = compressedArtifactPath(path);
            let response = await fetchRouteArtifact(compressedPath, signal);
            // A brief host error (seen as one 503 on a data shard just after a
            // deploy) is not a missing file. Ask again once before the
            // uncompressed fallback, which most sharded files do not publish.
            if (isTransientHostStatus(response.status)) {
              await new Promise((resolve) => globalThis.setTimeout(resolve, TRANSIENT_RETRY_DELAY_MS));
              response = await fetch(compressedPath, { signal });
            }
            if (!response.ok || !response.body) {
              throw new RuntimeLoadError("artifact_unavailable", "The compressed data is unavailable.");
            }
            const decompressedResponse = await decompressArtifactResponse(response);
            return parseOffThread
              ? await parseJsonResponseOffThread(decompressedResponse)
              : await decompressedResponse.json();
          },
        );
      } catch {
        // Compressed fetch or decompression failed; use the uncompressed file.
      }
    }
    try {
      return await withDeadline(
        options.fallbackTimeoutMs ?? FALLBACK_ARTIFACT_TIMEOUT_MS,
        "artifact_timeout",
        async (signal) => {
          const fallbackResponse = await fetch(path, { signal });
          if (!fallbackResponse.ok) {
            throw new RuntimeLoadError(
              "artifact_unavailable",
              "The requested public data is unavailable.",
            );
          }
          try {
            return parseOffThread
              ? await parseJsonResponseOffThread(fallbackResponse)
              : await fallbackResponse.json();
          } catch (error) {
            if (error instanceof RuntimeLoadError) throw error;
            throw new RuntimeLoadError(
              "artifact_invalid",
              "The requested public data could not be read.",
              { cause: error },
            );
          }
        },
      );
    } catch (error) {
      if (error instanceof RuntimeLoadError) throw error;
      throw new RuntimeLoadError(
        "artifact_unavailable",
        "The requested public data is unavailable.",
        { cause: error },
      );
    }
  })();
  artifactCache.set(path, request);

  try {
    return await request;
  } catch (error) {
    if (artifactCache.get(path) === request) artifactCache.delete(path);
    throw error;
  }
}

export async function parseJsonResponseOffThread(
  response: Response,
  timeoutMs = JSON_WORKER_TIMEOUT_MS,
) {
  const bytes = await response.arrayBuffer();
  if (typeof Worker === "undefined") {
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  const worker = new Worker(
    new URL("../workers/jsonParseWorker.ts", import.meta.url),
    { type: "module" },
  );
  return new Promise<unknown>((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timeout);
      worker.terminate();
      callback();
    };
    const timeout = globalThis.setTimeout(() => {
      finish(() => reject(new RuntimeLoadError(
        "worker_timeout",
        "The search index took too long to prepare.",
      )));
    }, timeoutMs);
    worker.addEventListener("message", async (event: MessageEvent<
      | { ok: true; value: unknown }
      | { message: string; ok: false }
    >) => {
      const result = event.data;
      if (result.ok === true) {
        try {
          const value = await expandLibrarySearchTransport(result.value);
          finish(() => resolve(value));
        } catch (error) {
          finish(() => reject(new RuntimeLoadError(
            "worker_failure",
            "The search index could not be prepared.",
            { cause: error },
          )));
        }
      } else {
        finish(() => reject(new RuntimeLoadError(
          "worker_failure",
          (result as { message: string; ok: false }).message
            || "The search index could not be prepared.",
        )));
      }
    }, { once: true });
    worker.addEventListener("error", (event) => {
      finish(() => reject(new RuntimeLoadError(
        "worker_failure",
        event.message || "The search index could not be prepared.",
      )));
    }, { once: true });
    worker.addEventListener("messageerror", () => {
      finish(() => reject(new RuntimeLoadError(
        "worker_failure",
        "The search index returned an unreadable response.",
      )));
    }, { once: true });
    worker.postMessage({ bytes }, [bytes]);
  });
}

export function compressedArtifactPath(path: string) {
  const queryIndex = path.indexOf("?");
  if (queryIndex === -1) {
    return `${path}.gz`;
  }
  return `${path.slice(0, queryIndex)}.gz${path.slice(queryIndex)}`;
}

async function fetchCollection(path: string, key: string) {
  const artifact = await fetchArtifact(path);
  if (artifact.schema_version !== "1.0" || !Array.isArray(artifact[key])) {
    throw new Error(`Invalid ${key} graph artifact.`);
  }
  const shards = artifact.sharded_collection?.shards;
  if (Array.isArray(shards)) {
    const chunks = await mapBounded(
      shards, async (shard: { path?: string }) => {
        if (!shard.path) throw new Error(`Invalid ${key} graph shard.`);
        return fetchArtifact(artifactPath(shard.path));
      },
    );
    return chunks.flatMap((chunk) => {
      if (!Array.isArray(chunk[key])) {
        throw new Error(`Invalid ${key} graph shard.`);
      }
      return chunk[key];
    });
  }
  return artifact[key];
}

function artifactPath(name: string) {
  return `./data/generated/${name}?v=${CACHE_VERSION}`;
}

export async function loadAtlasNeighborhood(
  nodeId: string,
  bootstrap?: Promise<{ catalog_bootstrap?: CatalogBootstrap }>,
): Promise<AtlasNeighborhoodRecord | null> {
  // The release's expected cohort can download while its manifest is read.
  // Only the manifest-selected cohort is admitted; a different publication
  // layout discards this bounded prediction and loads its authoritative path.
  const expectedShardId = atlasNeighborhoodShardId(nodeId);
  const expectedShard = fetchArtifact(
    artifactPath(`atlas-neighborhood/${expectedShardId}.json`),
  ).then(value => ({ value }), error => ({ error }));
  const topology = (await bootstrap)?.catalog_bootstrap?.atlas_neighborhood;
  if (topology && (!Number.isInteger(topology.shard_count) || topology.shard_count < 1 || topology.hash_algorithm !== "fnv1a-32")) {
    throw new Error("Record partition metadata is invalid.");
  }
  const manifestArtifact = topology
    ? { atlas_neighborhood_manifest: topology }
    : (await fetchArtifact(artifactPath("atlas-neighborhood-manifest.json"))) as { atlas_neighborhood_manifest?: { shard_count?: number } };
  const shardCount =
    manifestArtifact.atlas_neighborhood_manifest?.shard_count || ATLAS_NEIGHBORHOOD_SHARD_COUNT;
  const shardId = atlasNeighborhoodShardId(nodeId, shardCount);
  const selectedShard = shardId === expectedShardId
    ? await expectedShard
    : await fetchArtifact(artifactPath(`atlas-neighborhood/${shardId}.json`))
      .then(value => ({ value }), error => ({ error }));
  if ("error" in selectedShard) {
    if (!(selectedShard.error instanceof RuntimeLoadError) || selectedShard.error.code !== "artifact_unavailable") throw selectedShard.error;
    // Empty cohorts have no file. Only the complete publisher manifest can
    // distinguish that absence from a missing required delivery artifact.
    const fullManifest = topology
      ? await fetchArtifact(artifactPath("atlas-neighborhood-manifest.json"))
      : manifestArtifact;
    const manifest = fullManifest.atlas_neighborhood_manifest;
    const entries = manifest?.shards;
    if (!manifest || manifest.shard_count !== shardCount || manifest.hash_algorithm !== "fnv1a-32" ||
        !Number.isInteger(manifest.records) || manifest.records < 0 || !Array.isArray(entries)) throw selectedShard.error;
    const occupied = new Set<string>();
    let records = 0;
    for (const entry of entries) {
      const index = typeof entry.shard_id === "string" ? Number.parseInt(entry.shard_id, 16) : NaN;
      if (!Number.isInteger(index) || index < 0 || index >= shardCount ||
          entry.shard_id !== index.toString(16).padStart(2, "0") || occupied.has(entry.shard_id) ||
          entry.path !== `atlas-neighborhood/${entry.shard_id}.json` ||
          !Number.isInteger(entry.record_count) || entry.record_count < 1) throw selectedShard.error;
      occupied.add(entry.shard_id);
      records += entry.record_count;
    }
    if (records !== manifest.records || occupied.has(shardId)) throw selectedShard.error;
    return null;
  }
  const shardArtifact = selectedShard.value as {
    atlas_neighborhood_shard?: {
      records?: Record<string, AtlasNeighborhoodShardRecord>;
      source_ids?: string[];
      sources?: Array<Record<string, unknown>>;
    };
  };
  const shardRecord =
    shardArtifact.atlas_neighborhood_shard?.records?.[nodeId] || null;
  if (!shardRecord) return null;
  const nodeById = new Map<string, AtlasNeighborhoodNode>(
    (shardRecord.nodes || []).map(
      ([
        id,
        nodeType,
        itemId,
        title,
        catalogId,
        sourceId,
        family,
        parentId,
        description,
        structuralChildCount,
        structuralDescendantRecordCount,
        foldedContext,
      ]) => {
        const isFoldedContext = nodeType === "control_context" && catalogId === "fedramp-2026";
        if ((foldedContext && !isFoldedContext) || (isFoldedContext && (
          !foldedContext || foldedContext.id !== id || foldedContext.source_id !== sourceId ||
          foldedContext.metadata.catalog_id !== catalogId || foldedContext.metadata.item_id !== itemId ||
          !foldedContext.metadata.fedramp_scope || !foldedContext.metadata.source_locator
        ))) throw new Error("Folded FedRAMP context does not match its record.");
        return [id, {
          ...foldedContext,
          id,
          node_type: nodeType,
          source_id: sourceId,
          parent_id: parentId || undefined,
          metadata: {
            item_id: itemId,
            title,
            description,
            catalog_id: catalogId,
            family,
            structural_child_count: structuralChildCount,
            structural_descendant_record_count: structuralDescendantRecordCount,
            ...foldedContext?.metadata,
          },
        } satisfies AtlasNeighborhoodNode] as [string, AtlasNeighborhoodNode];
      },
    ),
  );
  const centerNode =
    (shardRecord.center_node as AtlasNeighborhoodNode | undefined) ||
    nodeById.get(nodeId);
  if (!centerNode) return null;
  const counterpartIds = new Set<string>();
  const edges = shardRecord.edges.map((compactEdge) => {
    const [
      id,
      sourceNodeId,
      targetNodeId,
      relationshipType,
      relationshipClass,
      provenanceClass,
      publicationStatus,
      confidence,
      compactSourceRefs,
    ] = compactEdge;
    const edge: AtlasNeighborhoodEdge = {
      id,
      source_node_id: sourceNodeId,
      target_node_id: targetNodeId,
      relationship_type: relationshipType,
      relationship_class: relationshipClass,
      provenance_class: provenanceClass,
      publication_status: publicationStatus,
      confidence,
      source_refs: compactSourceRefs.map(
        ([sourceId, refType, locator]) => ({
          source_id: sourceId,
          ref_type: refType,
          locator,
        }),
      ),
    };
    counterpartIds.add(
      edge.source_node_id === nodeId
        ? edge.target_node_id
        : edge.source_node_id,
    );
    return edge;
  });
  const decodeStructuralPath = (path: string[]) => path.flatMap((id) => {
    const node = nodeById.get(id);
    if (!node) return [];
    const origin =
      node.node_type === "statute" ||
      node.node_type === "regulation" ||
      node.node_type === "policy_directive"
        ? "authority"
        : node.node_type === "trunk" || node.node_type === "limb"
          ? "organizing"
          : "structural";
    return [{
      id,
      label: node.metadata?.title || id,
      node_type: node.node_type || "",
      origin,
    }];
  }) satisfies AtlasNeighborhoodRecord["structural_path"];
  const structuralPath = decodeStructuralPath(shardRecord.structural_path || []);
  const structuralPaths = (shardRecord.structural_paths?.length
    ? shardRecord.structural_paths
    : [shardRecord.structural_path || []])
    .map(decodeStructuralPath)
    .filter((path) => path.length > 0);
  centerNode.display_path = structuralPath.slice(0, -1);
  const nodes = [
    centerNode,
    ...[...counterpartIds]
      .flatMap((id) => {
        const node = nodeById.get(id);
        return node ? [node] : [];
      }),
  ];
  return {
    center_node: centerNode,
    ...(shardArtifact.atlas_neighborhood_shard?.source_ids !== undefined || shardArtifact.atlas_neighborhood_shard?.sources !== undefined ? {
      source_register: {
        source_ids: shardArtifact.atlas_neighborhood_shard.source_ids,
        expected_source_ids: atlasNeighborhoodSourceIds(shardArtifact.atlas_neighborhood_shard.records),
        sources: shardArtifact.atlas_neighborhood_shard.sources,
      },
    } : {}),
    nodes,
    edges,
    // Trunk/limb hops in this chain are Control Atlas's own organizing
    // scaffold (applyOrganizingSpine in build-framework-data.mjs), never
    // publisher-declared containment — every other hop (catalog/family/...)
    // is genuine structural parentage. The shard only stores bare ids here,
    // so origin is derived from node_type rather than carried from the
    // build-time ancestor_path (which isn't present on shard nodes).
    structural_path: structuralPath,
    structural_paths: structuralPaths,
    published_connection_count: shardRecord.published_connection_count,
    candidate_connection_count: shardRecord.candidate_connection_count,
  };
}

type LibrarySearchIndexChunk = {
  library_search_index?: { columns?: unknown[][]; format?: string };
};

export async function loadIndexedLibrarySearchColumns(
  fields: string[],
  shards: Array<{ path?: string }>,
  loadChunk: (path: string) => Promise<LibrarySearchIndexChunk>,
  fallbackColumns: unknown[][],
): Promise<unknown[][]> {
  if (!shards.length) return fallbackColumns;
  const chunks = await Promise.all(shards.map(async (shard) => {
    if (!shard.path) throw new Error("Invalid library search index shard.");
    const chunk = await loadChunk(shard.path);
    if (chunk.library_search_index?.format !== "columns-v1" || !Array.isArray(chunk.library_search_index.columns)) {
      throw new Error("Invalid library search index shard.");
    }
    return chunk.library_search_index.columns;
  }));
  return fields.map((_, fieldIndex) =>
    chunks.flatMap((columns) => columns[fieldIndex] || []),
  );
}

async function loadLibrarySearchBootstrap(): Promise<LibrarySearchBootstrap> {
  try {
    const [artifact, indexArtifact] = await Promise.all([
      fetchArtifact(artifactPath("library-search.json")),
      fetchArtifact(artifactPath("library-search-index.json"), {
        // Browser-native HTTP decoding is substantially cheaper than
        // DecompressionStream for this multi-megabyte columnar index.
        fallbackTimeoutMs: 20_000,
        preferNativeEncoding: true,
      }),
    ]) as [{
      library_search: LibrarySearchArtifact;
    }, {
      library_search_index?: {
        columns?: unknown[][];
        fields?: string[];
        format?: string;
      };
      sharded_collection?: {
        shards?: Array<{ path?: string }>;
      };
    }];
    const index = indexArtifact.library_search_index;
    if (index?.format !== "columns-v1" || !Array.isArray(index.columns) || !Array.isArray(index.fields)) {
      throw new Error("Invalid library search index.");
    }
    const indexColumns = await loadIndexedLibrarySearchColumns(
      index.fields,
      indexArtifact.sharded_collection?.shards || [],
      (path) => fetchArtifact(artifactPath(path), {
        fallbackTimeoutMs: 20_000,
        preferNativeEncoding: true,
      }) as Promise<LibrarySearchIndexChunk>,
      index.columns,
    );
    return {
      librarySearch: {
        ...artifact.library_search,
        documents: artifact.library_search.documents || [],
        indexed_transport: {
          columns: indexColumns,
          fields: index.fields,
          format: "columns-v1",
        },
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to load the library search artifact: ${message}`, {
      cause: error,
    });
  }
}

function createSearchRuntime(libraryBootstrap: LibrarySearchBootstrap) {
  const runtime = createFederalGraphRuntime({
    sources: [],
    nodes: [],
    edges: [],
    evidence: [],
    findings: [],
    librarySearch: libraryBootstrap.librarySearch,
  });
  return runtime;
}

export async function loadLibrarySearchPhase(): Promise<RuntimeBundle> {
  const [
    libraryBootstrap,
    templateRegistryRaw,
    officialArtifactRegistryRaw,
    complianceWorkflowRegistryRaw,
    complianceToolRegistryRaw,
    fedrampTransitionIndexRaw,
    commonsSearchIndexRaw,
    commonsDatasetRaw,
  ] = await Promise.all([
    loadLibrarySearchBootstrap(),
    optionalArtifact<TemplateRegistry>("./data/template-registry.json", { templates: [] }),
    optionalArtifact<OfficialArtifactRegistry>("./data/official-artifact-registry.json", { artifacts: [] }),
    optionalArtifact<ComplianceWorkflowRegistry>("./data/compliance-workflows.json", { workflows: [] }),
    optionalArtifact<ComplianceToolRegistry>("./data/compliance-tool-registry.json", { tools: [] }),
    optionalArtifact<FedrampTransitionIndex>("./data/fedramp-transition-index.json", {}),
    optionalArtifact<CommonsSearchIndex | null>("./data/generated/commons-search-index.json", null),
    optionalArtifact<CommonsResourceDataset | null>("./data/commons-resource-dataset.json", null),
  ]);
  const templateRegistry = templateRegistryRaw as TemplateRegistry;
  const runtime = createSearchRuntime(libraryBootstrap);

  return {
    runtime,
    templateRegistry,
    officialArtifactRegistry:
      officialArtifactRegistryRaw as OfficialArtifactRegistry,
    complianceWorkflowRegistry:
      complianceWorkflowRegistryRaw as ComplianceWorkflowRegistry,
    complianceToolRegistry: complianceToolRegistryRaw as ComplianceToolRegistry,
    fedrampTransitionIndex:
      fedrampTransitionIndexRaw as FedrampTransitionIndex,
    commonsSearchIndex: (commonsSearchIndexRaw as CommonsSearchIndex) || undefined,
    commonsDataset: (commonsDatasetRaw as CommonsResourceDataset) || undefined,
    librarySearchReady: true,
    sourcesReady: false,
    routeReady: true,
    graphReady: false,
  };
}

export async function loadFullGraphPhase(
  libraryBootstrap: LibrarySearchBootstrap,
  templateRegistry: TemplateRegistry,
  officialArtifactRegistry: OfficialArtifactRegistry,
  complianceWorkflowRegistry: ComplianceWorkflowRegistry,
  complianceToolRegistry: ComplianceToolRegistry,
  fedrampTransitionIndex: FedrampTransitionIndex,
  commonsSearchIndex?: CommonsSearchIndex,
  commonsDataset?: CommonsResourceDataset,
  catalogSummaries: Array<Record<string, any>> = [],
  mappingSources: Record<string, Array<{ value: string; label: string }>> = {},
  atlasSpine?: AtlasSpine,
  sourceFilesStatus?: RuntimeBundle["sourceFilesStatus"],
  pulsePointers?: RuntimeBundle["pulsePointers"],
): Promise<RuntimeBundle> {
  const [sources, nodes, edges, evidence, findings] = await Promise.all([
    fetchCollection(artifactPath("sources.json"), "sources"),
    fetchCollection(artifactPath("nodes.json"), "nodes"),
    fetchCollection(artifactPath("edges.json"), "edges"),
    fetchCollection(artifactPath("evidence.json"), "evidence"),
    fetchCollection(artifactPath("graph-health.json"), "findings"),
  ]);

  const runtime = createFederalGraphRuntime({
    sources,
    nodes,
    edges,
    evidence,
    findings,
    librarySearch: libraryBootstrap.librarySearch,
  });

  return {
    runtime,
    templateRegistry,
    officialArtifactRegistry,
    sourceFilesStatus,
    pulsePointers,
    complianceWorkflowRegistry,
    complianceToolRegistry,
    fedrampTransitionIndex,
    commonsSearchIndex,
    commonsDataset,
    catalogSummaries,
    mappingSources,
    atlasSpine,
    librarySearchReady: true,
    sourcesReady: true,
    routeReady: true,
    graphReady: true,
  };
}

/**
 * A chosen document needs only the template dataset, a build-time slice of the
 * graph that yields identical documents at a fraction of the download.
 */
async function loadTemplateDatasetPhase(
  routePhase: Awaited<ReturnType<typeof loadRouteScopedPhase>>,
): Promise<RuntimeBundle> {
  const [sources, nodes, edges] = await Promise.all([
    fetchCollection(artifactPath("sources.json"), "sources"),
    fetchCollection(artifactPath("template-nodes.json"), "nodes"),
    fetchCollection(artifactPath("template-edges.json"), "edges"),
  ]);
  const runtime = createFederalGraphRuntime({
    sources,
    nodes,
    edges,
    evidence: [],
    findings: [],
    catalogs: routePhase.bundle.runtime.getCatalogs(),
    librarySearch: routePhase.libraryBootstrap?.librarySearch,
  });
  return { ...routePhase.bundle, runtime, routeReady: true, templateDataReady: true };
}

export async function loadRuntimeDataset(): Promise<RuntimeBundle> {
  const [
    libraryBootstrap,
    templateRegistryRaw,
    officialArtifactRegistryRaw,
    complianceWorkflowRegistryRaw,
    complianceToolRegistryRaw,
    fedrampTransitionIndexRaw,
    commonsSearchIndexRaw,
    commonsDatasetRaw,
  ] = await Promise.all([
    loadLibrarySearchBootstrap(),
    optionalArtifact<TemplateRegistry>("./data/template-registry.json", { templates: [] }),
    optionalArtifact<OfficialArtifactRegistry>("./data/official-artifact-registry.json", { artifacts: [] }),
    optionalArtifact<ComplianceWorkflowRegistry>("./data/compliance-workflows.json", { workflows: [] }),
    optionalArtifact<ComplianceToolRegistry>("./data/compliance-tool-registry.json", { tools: [] }),
    optionalArtifact<FedrampTransitionIndex>("./data/fedramp-transition-index.json", {}),
    optionalArtifact<CommonsSearchIndex | null>("./data/generated/commons-search-index.json", null),
    optionalArtifact<CommonsResourceDataset | null>("./data/commons-resource-dataset.json", null),
  ]);

  return loadFullGraphPhase(
    libraryBootstrap,
    templateRegistryRaw as TemplateRegistry,
    officialArtifactRegistryRaw as OfficialArtifactRegistry,
    complianceWorkflowRegistryRaw as ComplianceWorkflowRegistry,
    complianceToolRegistryRaw as ComplianceToolRegistry,
    fedrampTransitionIndexRaw as FedrampTransitionIndex,
    (commonsSearchIndexRaw as CommonsSearchIndex) || undefined,
    (commonsDatasetRaw as CommonsResourceDataset) || undefined,
  );
}

type RecordResourcePreview = {
  context: string;
  totalCount: number;
  items: Array<{ id: string; name: string; canonicalUrl: string; purpose: string; label: string }>;
};

type CatalogBootstrap = {
  record_resources?: Record<string, RecordResourcePreview>;
  record_source_delivery?: "neighborhood-v1";
  record_bootstrap?: string;
  sources?: Array<Record<string, unknown>>;
  atlas_neighborhood?: { shard_count: number; hash_algorithm: string };
  source_records?: Record<string, string>;
  source_ids?: string[];
  comparison_content?: Record<string, ComparisonContent>;
  comparison_baselines?: Record<string, ComparisonBaseline>;
  comparison_pairs?: Record<string, ComparisonPair>;
  comparison_items?: Record<string, string>;
  catalogs?: Array<Record<string, unknown>>;
  mapping_sources?: Record<
    string,
    Array<{ value: string; label: string }>
  >;
};

async function loadCatalogBootstrapArtifact(record = false) {
  if (!record) return fetchArtifact(artifactPath("catalog-bootstrap.json"));
  const path = artifactPath("catalog-bootstrap-record.json");
  const primary = fetchArtifact(path);
  const compatible: Promise<unknown> = primary.catch(async error => {
    if (!(error instanceof RuntimeLoadError) || error.code !== "artifact_unavailable") throw error;
    // An older published layout can lack this file. A current layout declaring
    // it cannot hide a missing required register behind that compatibility path.
    const legacy = await fetchArtifact(artifactPath("catalog-bootstrap.json"), { bypassCache: true }) as { catalog_bootstrap?: CatalogBootstrap };
    if (!legacy.catalog_bootstrap || legacy.catalog_bootstrap.record_bootstrap !== undefined) throw error;
    return legacy;
  }).catch(error => {
    if (artifactCache.get(path) === compatible) artifactCache.delete(path);
    throw error;
  });
  artifactCache.set(path, compatible);
  return compatible;
}

async function loadRecordSources(sourceId: string, bootstrap: CatalogBootstrap, record?: AtlasNeighborhoodRecord | null) {
  const register = record === null ? { source_ids: [], expected_source_ids: [], sources: [] } : record?.source_register;
  const complete = recordBootstrapSources(bootstrap, bootstrap.record_source_delivery && record === null ? "" : sourceId, register);
  if (complete) return { sources: complete, complete: true };
  if (!bootstrap.source_records) {
    return { sources: await fetchCollection(artifactPath("sources.json"), "sources"), complete: true };
  }
  if (!sourceId) return { sources: [], complete: false };
  const path = bootstrap.source_records[sourceId];
  if (!path || !/^source-records\/[A-Za-z0-9_-]+\.json$/.test(path)) throw new Error("Record source has no admitted source artifact.");
  const sources = await fetchCollection(artifactPath(path), "sources");
  if (sources.length !== 1 || sources[0]?.id !== sourceId) throw new Error("Record source artifact identity does not match.");
  return { sources, complete: false };
}

type AtlasSpineArtifact = {
  atlas_spine?: AtlasSpine;
};

function emptyLibraryBootstrap(): LibrarySearchBootstrap {
  return {
    librarySearch: {
      document_count: 0,
      documents: [],
    },
  };
}

function libraryFromNodes(nodes: Array<Record<string, any>>): LibrarySearchArtifact {
  return {
    document_count: nodes.length,
    documents: nodes.map((node) => ({
      id: node.id,
      item_id: node.metadata?.item_id || node.id,
      title: node.metadata?.title || node.label || node.id,
      description: node.metadata?.description || "",
      description_available: Boolean(node.metadata?.description),
      object_type: node.node_type || "",
      source_id: node.source_id || "",
      catalog_id: node.metadata?.catalog_id || "",
      control_family: node.metadata?.family || "",
      severity: node.metadata?.severity || "",
    })),
  };
}

async function loadRouteScopedPhase(
  plan: RuntimeArtifactPlan,
): Promise<{
  bundle: RuntimeBundle;
  libraryBootstrap: LibrarySearchBootstrap;
  templateRegistry: TemplateRegistry;
  officialArtifactRegistry: OfficialArtifactRegistry;
  complianceWorkflowRegistry: ComplianceWorkflowRegistry;
  complianceToolRegistry: ComplianceToolRegistry;
  fedrampTransitionIndex: FedrampTransitionIndex;
}> {
  const bootstrapArtifact = plan.catalogBootstrap || plan.recordNodeId
    ? loadCatalogBootstrapArtifact(Boolean(plan.recordNodeId && !plan.sources && !plan.fullGraph))
    : Promise.resolve(null);
  const [
    libraryBootstrap,
    sourcesArtifact,
    catalogArtifact,
    atlasSpineArtifact,
    catalogRecordsArtifact,
    record,
    templateRegistryRaw,
    officialArtifactRegistryRaw,
    complianceWorkflowRegistryRaw,
    complianceToolRegistryRaw,
    fedrampTransitionIndexRaw,
    commonsSearchIndexRaw,
    commonsDatasetRaw,
    pulsePointersRaw,
  ] = await Promise.all([
    plan.librarySearch
      ? loadLibrarySearchBootstrap()
      : Promise.resolve(emptyLibraryBootstrap()),
    plan.sources || plan.fullGraph
      ? fetchArtifact(artifactPath("sources.json"))
      : Promise.resolve(null),
    plan.catalogBootstrap
      ? bootstrapArtifact
      : Promise.resolve(null),
    plan.atlasSpine
      ? fetchArtifact(artifactPath("atlas-spine.json"))
      : Promise.resolve(null),
    plan.catalogId
      ? fetchArtifact(
          artifactPath(`catalog-records/${encodeURIComponent(plan.catalogId)}.json`),
        )
      : Promise.resolve(null),
    plan.recordNodeId
      ? loadAtlasNeighborhood(plan.recordNodeId, bootstrapArtifact as Promise<{ catalog_bootstrap?: CatalogBootstrap }>)
      : Promise.resolve(null),
    plan.registries || (plan.librarySearch && plan.commons)
      ? optionalArtifact<TemplateRegistry>("./data/template-registry.json", { templates: [] })
      : Promise.resolve({ templates: [] }),
    plan.officialFiles
      ? optionalArtifact<OfficialArtifactRegistry | null>("./data/official-artifact-registry.json", null)
      : plan.registries ? optionalArtifact<OfficialArtifactRegistry>("./data/official-artifact-registry.json", { artifacts: [] })
      : Promise.resolve({ artifacts: [] }),
    plan.registries
      ? optionalArtifact<ComplianceWorkflowRegistry>("./data/compliance-workflows.json", { workflows: [] })
      : Promise.resolve({ workflows: [] }),
    plan.registries
      ? optionalArtifact<ComplianceToolRegistry>("./data/compliance-tool-registry.json", { tools: [] })
      : Promise.resolve({ tools: [] }),
    plan.registries
      ? optionalArtifact<FedrampTransitionIndex>("./data/fedramp-transition-index.json", {})
      : Promise.resolve({}),
    plan.commons
      ? optionalArtifact<CommonsSearchIndex | null>("./data/generated/commons-search-index.json", null)
      : Promise.resolve(null),
    plan.commons && !plan.commonsDirectory
      ? optionalArtifact<CommonsResourceDataset | null>("./data/commons-resource-dataset.json", null)
      : Promise.resolve(null),
    plan.catalogId || plan.officialFiles
      ? optionalArtifact<unknown>(artifactPath("pulse-links.json"), null)
      : Promise.resolve(null),
  ]);

  let sources =
    (sourcesArtifact as { sources?: Array<Record<string, unknown>> } | null)
      ?.sources || [];
  const catalogBootstrap =
    (
      catalogArtifact as
        | { catalog_bootstrap?: CatalogBootstrap }
        | null
    )?.catalog_bootstrap || {};
  const context = plan.recordNodeId && resourceContextId(plan.recordNodeId);
  const preview = context ? catalogBootstrap.record_resources?.[context] : undefined;
  let completeSources = Boolean(sourcesArtifact);
  if (plan.recordNodeId && !sourcesArtifact) {
    const recordSources = await loadRecordSources(record?.center_node.source_id || "", catalogBootstrap, record);
    sources = recordSources.sources;
    completeSources = recordSources.complete;
  }
  const atlasSpine = (atlasSpineArtifact as AtlasSpineArtifact | null)
    ?.atlas_spine;
  if (plan.atlasSpine && !atlasSpine?.entries?.length) {
    throw new Error("Atlas spine artifact has no entries.");
  }
  const catalogRecords =
    (
      catalogRecordsArtifact as
        | {
            catalog_records?: {
              nodes?: Array<Record<string, any>>;
              published_groups?: CatalogPublishedGroup[];
              sharded_by?: string;
            };
          }
        | null
    )?.catalog_records;
  const catalogPublishedGroups = catalogRecords?.published_groups || [];
  const selectedPublishedGroup = catalogPublishedGroups.find(
    (group) => group.name === plan.catalogFamily,
  );
  const selectedCatalogRecordsArtifact = selectedPublishedGroup
    ? ((await fetchArtifact(
        artifactPath(`catalog-records/${selectedPublishedGroup.path}`),
      )) as { catalog_records?: { nodes?: Array<Record<string, any>> } })
    : null;
  const catalogNodes =
    selectedCatalogRecordsArtifact?.catalog_records?.nodes ||
    catalogRecords?.nodes ||
    [];
  const recordNodes = record?.nodes || [];
  const nodes = catalogNodes.length
    ? catalogNodes
    : recordNodes;
  const edges = record?.edges || [];
  const effectiveLibrary =
    plan.librarySearch || !nodes.length
      ? libraryBootstrap
      : { librarySearch: libraryFromNodes(nodes) };
  const runtime = createFederalGraphRuntime({
    sources,
    nodes,
    edges,
    evidence: [],
    findings: [],
    catalogs: catalogBootstrap.catalogs || [],
    librarySearch: effectiveLibrary.librarySearch,
  });
  const templateRegistry = templateRegistryRaw as TemplateRegistry;
  const officialArtifactRegistry =
    (officialArtifactRegistryRaw || { artifacts: [] }) as OfficialArtifactRegistry;
  const complianceWorkflowRegistry =
    complianceWorkflowRegistryRaw as ComplianceWorkflowRegistry;
  const complianceToolRegistry =
    complianceToolRegistryRaw as ComplianceToolRegistry;
  const fedrampTransitionIndex =
    fedrampTransitionIndexRaw as FedrampTransitionIndex;

  return {
    bundle: {
      runtime,
      pulsePointers: pulsePointersRaw,
      templateRegistry,
      officialArtifactRegistry,
      sourceFilesStatus: plan.officialFiles ? officialArtifactRegistryRaw && Array.isArray((officialArtifactRegistryRaw as OfficialArtifactRegistry).artifacts) ? "ready" : "unavailable" : undefined,
      complianceWorkflowRegistry,
      complianceToolRegistry,
      fedrampTransitionIndex,
      commonsSearchIndex:
        (commonsSearchIndexRaw as CommonsSearchIndex) || undefined,
      commonsDataset:
        (commonsDatasetRaw as CommonsResourceDataset) || undefined,
      mappingSources: catalogBootstrap.mapping_sources || {},
      comparisonPairs: catalogBootstrap.comparison_pairs,
      comparisonBaselines: catalogBootstrap.comparison_baselines || {},
      comparisonContent: catalogBootstrap.comparison_content || {},
      comparisonItems: catalogBootstrap.comparison_items || {},
      catalogSummaries: catalogBootstrap.catalogs || [],
      atlasSpine,
      catalogPublishedGroups,
      catalogRecordsReady: plan.catalogId ? true : undefined,
      sourcesReady: Boolean(sourcesArtifact) || (completeSources && catalogBootstrap.record_source_delivery !== "neighborhood-v1"),
      recordContextReady: plan.recordNodeId ? completeSources : undefined,
      recordResourcePreview: preview?.context === context && Array.isArray(preview?.items)
        && Number.isSafeInteger(preview.totalCount) && preview.totalCount >= preview.items.length
        && preview.items.every(item => item?.id && item.name && /^https?:\/\//i.test(item.canonicalUrl)) ? preview : undefined,
      librarySearchReady: plan.librarySearch,
      routeReady: true,
      graphReady: false,
    },
    libraryBootstrap: effectiveLibrary,
    templateRegistry,
    officialArtifactRegistry,
    complianceWorkflowRegistry,
    complianceToolRegistry,
    fedrampTransitionIndex,
  };
}

async function loadCatalogShellPhase(
  plan: RuntimeArtifactPlan,
): Promise<RuntimeBundle> {
  const [sourcesArtifact, catalogArtifact, atlasSpineArtifact] = await Promise.all([
    fetchArtifact(artifactPath("sources.json")),
    fetchArtifact(artifactPath("catalog-bootstrap.json")),
    plan.atlasSpine
      ? fetchArtifact(artifactPath("atlas-spine.json"))
      : Promise.resolve(null),
  ]);
  const sources =
    (sourcesArtifact as { sources?: Array<Record<string, unknown>> }).sources ||
    [];
  const catalogBootstrap =
    (
      catalogArtifact as {
        catalog_bootstrap?: CatalogBootstrap;
      }
    ).catalog_bootstrap || {};
  const atlasSpine = (atlasSpineArtifact as AtlasSpineArtifact | null)
    ?.atlas_spine;
  if (plan.atlasSpine && !atlasSpine?.entries?.length) {
    throw new Error("Atlas spine artifact has no entries.");
  }

  return {
    runtime: createFederalGraphRuntime({
      sources,
      nodes: [],
      edges: [],
      evidence: [],
    }),
    templateRegistry: { templates: [] },
    mappingSources: catalogBootstrap.mapping_sources || {},
    comparisonPairs: catalogBootstrap.comparison_pairs,
    comparisonBaselines: catalogBootstrap.comparison_baselines || {},
      comparisonContent: catalogBootstrap.comparison_content || {},
    comparisonItems: catalogBootstrap.comparison_items || {},
    catalogSummaries: catalogBootstrap.catalogs || [],
    atlasSpine,
    catalogRecordsReady: false,
    sourcesReady: true,
    librarySearchReady: false,
    routeReady: true,
    graphReady: false,
  };
}

export async function loadRuntimeDatasetStaged(handlers: {
  onSearchReady: (bundle: RuntimeBundle) => unknown;
  onRecordRendered?: (bundle: RuntimeBundle) => Promise<void>;
  onFullReady: (bundle: RuntimeBundle) => void;
  onError: (error: unknown) => void;
  state: ViewState;
  graphRequested?: boolean;
  searchOverlayOpen?: boolean;
  librarySearchRequested?: boolean;
  signal?: AbortSignal;
}) {
  try {
    if (handlers.signal?.aborted) return;
    const plan = runtimeArtifactPlan(handlers.state, {
      graphRequested: handlers.graphRequested,
      searchOverlayOpen: handlers.searchOverlayOpen,
      librarySearchRequested: handlers.librarySearchRequested,
    });
    if (plan.catalogId) {
      await handlers.onSearchReady(await loadCatalogShellPhase(plan));
      if (handlers.signal?.aborted) return;
      const catalogPhase = await loadRouteScopedPhase(plan);
      if (handlers.signal?.aborted) return;
      handlers.onFullReady(catalogPhase.bundle);
      return;
    }
    if (handlers.state.view === "library-detail") {
      const officialPhase = await loadRouteScopedPhase({
        ...plan,
        sources: false,
        atlasSpine: false,
        commons: false,
      });
      if (handlers.signal?.aborted) return;
      await handlers.onSearchReady(officialPhase.bundle);
      if (handlers.signal?.aborted) return;
      // setState does not prove the lazy record committed. Let its renderer
      // acknowledge the matching content before competing supporting requests.
      await handlers.onRecordRendered?.(officialPhase.bundle);
      if (handlers.signal?.aborted) return;
      const [spineArtifact, commonsIndex, commonsDataset, supportingPhase] = await Promise.all([
        plan.atlasSpine ? fetchArtifact(artifactPath("atlas-spine.json")) : Promise.resolve(null),
        // Older releases have no embedded cards. Retain the scoped fallback
        // and always load the full search index when requested.
        plan.commons && (handlers.searchOverlayOpen || (!officialPhase.bundle.recordResourcePreview && resourceContextFile(plan.recordNodeId)))
          ? optionalArtifact<CommonsSearchIndex | null>(handlers.searchOverlayOpen
            ? "./data/generated/commons-search-index.json"
            : artifactPath(resourceContextFile(plan.recordNodeId)), null)
          : Promise.resolve(null),
        plan.commons && !plan.commonsDirectory
          ? optionalArtifact<CommonsResourceDataset | null>("./data/commons-resource-dataset.json", null)
          : Promise.resolve(null),
        officialPhase.bundle.sourcesReady || (officialPhase.bundle.recordContextReady && !handlers.searchOverlayOpen)
          ? Promise.resolve(officialPhase)
          : loadRouteScopedPhase({ ...plan, sources: true, atlasSpine: false, commons: false }),
      ]);
      if (handlers.signal?.aborted) return;
      const atlasSpine = (spineArtifact as AtlasSpineArtifact | null)?.atlas_spine;
      if (plan.atlasSpine && !atlasSpine?.entries?.length) {
        throw new Error("Atlas spine artifact has no entries.");
      }
      handlers.onFullReady({
        ...supportingPhase.bundle,
        recordContextReady: true,
        atlasSpine,
        commonsSearchIndex: commonsIndex || undefined,
        commonsDataset: commonsDataset || undefined,
      });
      return;
    }
    const routePhase = await loadRouteScopedPhase(plan);
    if (handlers.signal?.aborted) return;
    await handlers.onSearchReady(routePhase.bundle);
    if (handlers.state.view === "matrix") {
      const comparison = await loadComparePhase(handlers.state, routePhase.bundle, handlers.signal);
      if (!handlers.signal?.aborted) handlers.onFullReady(comparison);
      return;
    }
    if (plan.templateDataset) {
      const templateBundle = await loadTemplateDatasetPhase(routePhase);
      if (!handlers.signal?.aborted) handlers.onFullReady(templateBundle);
      return;
    }
    if (!plan.fullGraph) {
      return;
    }
    const libraryBootstrap = plan.librarySearch
      ? routePhase.libraryBootstrap
      : await loadLibrarySearchBootstrap();
    const fullBundle = await loadFullGraphPhase(
      libraryBootstrap,
      routePhase.templateRegistry,
      routePhase.officialArtifactRegistry,
      routePhase.complianceWorkflowRegistry,
      routePhase.complianceToolRegistry,
      routePhase.fedrampTransitionIndex,
      routePhase.bundle.commonsSearchIndex,
      routePhase.bundle.commonsDataset,
      routePhase.bundle.catalogSummaries || [],
      routePhase.bundle.mappingSources || {},
      routePhase.bundle.atlasSpine,
      routePhase.bundle.sourceFilesStatus,
      routePhase.bundle.pulsePointers,
    );
    if (handlers.signal?.aborted) return;
    handlers.onFullReady(fullBundle);
  } catch (error) {
    if (handlers.signal?.aborted) return;
    handlers.onError(error);
  }
}


/** A small concurrency window prevents all graph/pair shards competing at once. */
export async function mapBounded<T, R>(items: T[], task: (item: T) => Promise<R>, concurrency = 4): Promise<R[]> {
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error("Invalid concurrency limit");
  const out: R[] = new Array(items.length);
  let cursor = 0;
  let failed = false;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!failed) {
      const index = cursor++;
      if (index >= items.length) return;
      try { out[index] = await task(items[index]); }
      catch (error) { failed = true; throw error; }
    }
  }));
  return out;
}

/** Load only an admitted pair; failures leave the selection controls usable. */
export async function loadComparePhase(
  state: Extract<ViewState, { view: "matrix" }>,
  bundle: RuntimeBundle,
  signal?: AbortSignal,
  load: (path: string) => Promise<any> = (path) => fetchArtifact(artifactPath(path)),
): Promise<RuntimeBundle> {
  const base: RuntimeBundle = { ...bundle, comparisonStatus: "idle", comparisonError: "", graphReady: false };
  const checkedLoad = async (path: string) => {
    if (signal?.aborted) throw new Error("Comparison cancelled");
    if (!/^compare-data\/[a-zA-Z0-9_.-]+\.json$/.test(path) || path.includes("..")) {
      throw new Error("Invalid comparison artifact path");
    }
    return load(path);
  };
  const loadInventories = async (ids: string[]) => mapBounded(ids, async (catalog) => {
        const entry = bundle.comparisonContent?.[catalog];
        if (!entry) throw new Error("Publication inventory unavailable");
        const header = await checkedLoad(entry.path);
        if (header.schema_version !== 1 || header.catalog !== catalog || header.record_count !== entry.record_count ||
          !Array.isArray(header.chunks) || !header.chunks.length) throw new Error("Invalid content inventory");
        const chunks = await mapBounded(header.chunks as Array<{ path: string; record_count: number }>, async (part) => {
          const chunk = await checkedLoad(part.path);
          if (chunk.catalog !== catalog || !Array.isArray(chunk.records) || chunk.records.length !== part.record_count) {
            throw new Error("Incomplete content chunk");
          }
          return chunk.records;
        });
        const records = chunks.flat();
        const unique = new Set(records.map((node) => node.id));
        if (records.length !== entry.record_count || unique.size !== records.length || records.some((node) =>
          !isComparisonRecord(node) || node.metadata.catalog_id !== catalog || !bundle.runtime.getSource(node.source_id))) {
          throw new Error("Incomplete or unrelated content inventory");
        }
        return records;
      }, 1);
  try {
    // Exact-item target choices have their own small index. Merely typing an
    // item must not download all crosswalks to discover eligible destinations.
    if (state.intent === "item-mapping" && state.source && state.items.trim()) {
      const path = bundle.comparisonItems?.[state.source];
      if (path) {
        const index = await checkedLoad(path);
        if (index.catalog !== state.source || !index.items || typeof index.items !== "object") throw new Error("Invalid item mapping index");
        base.comparisonItemTargets = index.items;
      } else base.comparisonItemTargets = {};
    }
    if (state.compareRun !== "true" || !state.source || !state.target) return base;
    if (state.intent === "content") {
      const ids = [...new Set([state.source, state.target])];
      if (ids.some((id) => !bundle.comparisonContent?.[id])) return { ...base, comparisonStatus: "unsupported" };
      const inventories = await loadInventories(ids);
      const pair = bundle.comparisonPairs?.[comparisonPairKey(state.source, state.target)];
      const mapped = pair ? await loadComparePhase({ ...state, intent: pair.scope }, bundle, signal, load) : null;
      if (mapped && mapped.comparisonStatus !== "ready") throw new Error("Published mappings unavailable");
      if (signal?.aborted) throw new Error("Comparison cancelled");
      const records = inventories.flat();
      const runtime = createFederalGraphRuntime({ sources: bundle.runtime.getSources(), catalogs: bundle.catalogSummaries || [],
        nodes: records, edges: [], evidence: [], findings: [] });
      const mappings = mapped?.runtime.buildRelationshipRows({ source_catalog: state.source, target_catalog: state.target,
        comparisons_only: true, include_candidates: false }).rows || [];
      return { ...base, runtime, comparisonStatus: "ready", comparisonMappingAvailable: Boolean(pair), comparisonInventoryMappings: mappings };
    }
    const baselineMode = state.intent === "baselines";
    if (!baselineMode && !bundle.comparisonPairs) throw new Error("Missing comparison capability metadata");
    const key = comparisonPairKey(state.source, state.target);
    const requests: Array<{ key: string; entry: ComparisonPair | ComparisonBaseline | undefined }> = baselineMode
      ? [...new Set([state.source, state.target])].map((id) => ({ key: id, entry: bundle.comparisonBaselines?.[id] }))
      : [{ key, entry: bundle.comparisonPairs?.[key] }];
    if (requests.some(({ entry }) => !entry || entry.edge_count < 1)) return { ...base, comparisonStatus: "unsupported" };
    if (!baselineMode && !comparisonScopeAllowed(requests[0].entry!.scope, state.intent)) return { ...base, comparisonStatus: "scope-mismatch" };
    const selections = await mapBounded(requests, async ({ key, entry: requestedEntry }) => {
      const entry = requestedEntry!;
      const header = await checkedLoad(entry.path);
      if (header.schema_version !== 1 || header.pair?.join("|") !== key || header.scope !== entry.scope
        || header.edge_count !== entry.edge_count || !Array.isArray(header.chunks) || !header.chunks.length) {
        throw new Error("Invalid comparison header");
      }
      const chunks = await mapBounded(header.chunks as Array<{ path: string; edge_count: number }>, async (part) => {
        const chunk = await checkedLoad(part.path);
        if (chunk.pair?.join("|") !== key || chunk.scope !== entry.scope || !Array.isArray(chunk.edges)
          || chunk.edges.length !== part.edge_count || !Array.isArray(chunk.nodes) || !Array.isArray(chunk.evidence)) {
          throw new Error("Invalid comparison chunk");
        }
        return chunk;
      });
      const nodes = new Map<string, any>(), edges = new Map<string, any>(), evidence = new Map<string, any>();
      for (const chunk of chunks) {
        for (const node of chunk.nodes) nodes.set(node.id, node);
        for (const item of chunk.evidence) evidence.set(item.id, item);
        for (const edge of chunk.edges) {
          if (edges.has(edge.id)) throw new Error("Duplicate comparison relationship");
          edges.set(edge.id, edge);
        }
      }
      if (edges.size !== entry.edge_count || nodes.size !== header.node_count) throw new Error("Incomplete comparison");
      const sourceIds = new Set(bundle.runtime.getSources().map((source: any) => source.id));
      for (const edge of edges.values()) {
        const refs = mappingSourceIdsForEdge(edge);
        if (!refs.length || refs.some((id: string) => !sourceIds.has(id))) throw new Error("Unresolved comparison source");
        const a = nodes.get(edge.source_node_id)?.metadata?.catalog_id;
        const b = nodes.get(edge.target_node_id)?.metadata?.catalog_id;
        if (baselineMode
          ? edge.source_node_id !== key || !isBaselineSelection(edge, nodes.get(edge.source_node_id), nodes.get(edge.target_node_id))
          : comparisonPairKey(a, b) !== key || !isComparisonCapableEdge(edge, nodes.get(edge.source_node_id), nodes.get(edge.target_node_id))) throw new Error("Unrelated comparison relationship");
        for (const id of edge.evidence_ids || [`evidence:${edge.id.slice(5)}`]) {
          if (!evidence.has(id)) throw new Error("Comparison source evidence missing");
          if (baselineMode && (!evidence.get(id).locator || !refs.includes(evidence.get(id).source_id))) {
            throw new Error("Baseline selection citation missing");
          }
        }
        if (baselineMode && edge.evidence_ids?.length === 0) throw new Error("Baseline selection evidence missing");
      }
      if (signal?.aborted) throw new Error("Comparison cancelled");
      return { nodes, edges, evidence };
    }, 1);
    const nodes = new Map<string, any>(), edges = new Map<string, any>(), evidence = new Map<string, any>();
    for (const selection of selections) {
      for (const [id, node] of selection.nodes) nodes.set(id, node);
      for (const [id, edge] of selection.edges) edges.set(id, edge);
      for (const [id, item] of selection.evidence) evidence.set(id, item);
    }
    if (!baselineMode && (!state.intent || state.intent === "frameworks")) {
      const [inventory] = await loadInventories([state.source]);
      for (const node of inventory) if (!nodes.has(node.id)) nodes.set(node.id, node);
    }
    const runtime = createFederalGraphRuntime({
      sources: bundle.runtime.getSources(), catalogs: bundle.catalogSummaries || [],
      nodes: [...nodes.values()], edges: [...edges.values()], evidence: [...evidence.values()], findings: [],
    });
    return { ...base, runtime, comparisonStatus: "ready" };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { ...base, comparisonStatus: "error", comparisonError: "This comparison could not be loaded. Try again, or choose another publication." };
  }
}

import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";

import {
  clearRuntimeArtifactCache,
  compressedArtifactPath,
  fetchArtifact,
  isTransientHostStatus,
  loadRuntimeDatasetStaged,
  loadAtlasNeighborhood,
  preloadRuntimeArtifacts,
  loadIndexedLibrarySearchColumns,
  parseJsonResponseOffThread,
  runtimeArtifactPlan,
  loadFullGraphPhase,
} from "../../src/ui/lib/runtimeLoader";
import type { RuntimeBundle } from "../../src/ui/lib/runtimeLoader";
import { ATLAS_NEIGHBORHOOD_SHARD_COUNT, atlasNeighborhoodShardId, atlasNeighborhoodSourceIds, buildAtlasNeighborhoodShards } from "../../src/app/atlas-neighborhood.mjs";
import { RUNTIME_CACHE_VERSION } from "../../src/shared/runtime-cache-version.mjs";
import { requiresFullGraph } from "../../src/ui/lib/navigationState";
import { normalizeViewState } from "../../src/ui/lib/viewState";
import { recordCommitToken, waitForRecordPaint } from "../../src/ui/lib/waitForRecordPaint";
import { createRecordRouteModuleCache } from "../../src/ui/lib/recordRouteModule";
import { runtimeDelivery } from "../../src/ui/lib/runtimeDelivery";

test("Back keeps the committed record when a pending Compare update replays before or after it", () => {
  const record = { view: "library-detail", scopeKey: "library-detail:AC-2" } as const;
  const compare = { view: "matrix", scopeKey: "matrix:AC-2" } as const;
  const snapshot = { loadedScopeKey: record.scopeKey, recordContextReady: true } as RuntimeBundle & { loadedScopeKey: string };
  const away = { request: compare, bundle: snapshot };
  const back = { phase: "begin", request: { ...record }, snapshot } as const;
  const pending = { phase: "full", request: compare, result: { graphReady: true } as RuntimeBundle } as const;
  const replay = runtimeDelivery(away, pending);
  assert.equal(replay.bundle?.loadedScopeKey, compare.scopeKey);
  const restored = runtimeDelivery(replay, back);
  assert.equal(restored.bundle, snapshot);
  assert.equal(runtimeDelivery(restored, pending), restored);
  // A late response from the first visit has the right key but the wrong owner.
  assert.equal(runtimeDelivery(restored, { ...pending, request: record }), restored);
  assert.equal(runtimeDelivery(restored, { ...pending, request: back.request }).bundle?.graphReady, true);
});

test("a partial load keeps a complete graph only in its own scope and preserves the shared spine", () => {
  const atlasSpine = {} as RuntimeBundle["atlasSpine"];
  const result = { graphReady: false } as RuntimeBundle;
  for (const view of ["matrix", "catalog-detail", "library-detail"] as const) {
    const request = { view, scopeKey: view };
    const bundle = { loadedScopeKey: view, graphReady: true, atlasSpine } as RuntimeBundle & { loadedScopeKey: string };
    const current = { request, bundle };
    const partial = runtimeDelivery(current, { phase: "search", request, result });
    assert.equal(partial.bundle?.graphReady, view === "matrix");
    assert.equal(partial.bundle?.atlasSpine, atlasSpine);
    const other = { view, scopeKey: "other" };
    const changed = runtimeDelivery({ request: other, bundle }, { phase: "search", request: other, result });
    assert.equal(changed.bundle?.loadedScopeKey, other.scopeKey);
    assert.equal(changed.bundle?.graphReady, false);
    assert.equal(changed.bundle?.atlasSpine, atlasSpine);
  }
});

test("record module warm-up shares pending and fulfilled imports with rendering", async () => {
  let resolveModule = (_module: object) => {};
  let loads = 0;
  const module = { ObjectDetailPage: () => null };
  const cache = createRecordRouteModuleCache(() => {
    loads += 1;
    return new Promise<object>(resolve => { resolveModule = resolve; });
  });
  assert.equal(cache.ready(), null);
  const preload = cache.load();
  assert.equal(cache.load(), preload);
  assert.equal(cache.ready(), null, "pending modules cannot bypass Suspense");
  resolveModule(module);
  assert.equal(await preload, module);
  assert.equal(cache.ready(), module, "a fulfilled module can render directly");
  assert.equal(cache.load(), preload);
  assert.equal(loads, 1);
});

test("a failed record module warm-up does not poison its recovery request", async () => {
  let loads = 0;
  const module = { ObjectDetailPage: () => null };
  const cache = createRecordRouteModuleCache(async () => {
    if (++loads === 1) throw new Error("Synthetic module failure");
    return module;
  });
  await assert.rejects(cache.load(), /Synthetic module failure/);
  assert.equal(cache.ready(), null);
  assert.equal(await cache.load(), module);
  assert.equal(cache.ready(), module);
  assert.equal(loads, 2);
});

test("record rendering acknowledgment binds visible runtime identity and bounds cleanup", async () => {
  const names = ["document", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle"];
  const originals = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  const runtime = {};
  const token = recordCommitToken(runtime);
  let visible = false;
  let failed = false;
  let disconnected = false;
  let notify = () => {};
  let nextFrame = 0;
  const frames = new Map<number, (time: number) => void>();
  const content = { dataset: { recordContent: "fixture:record", recordCommit: "stale" }, getClientRects: () => visible ? [{}] : [] };
  const workspace = { querySelector: (selector: string) => selector.includes("render-error") ? failed ? {} : null : content };
  const replacements = [
    { body: {}, getElementById: () => workspace },
    class { constructor(callback: () => void) { notify = callback; } observe() {} disconnect() { disconnected = true; } },
    (callback: (time: number) => void) => { const id = ++nextFrame; frames.set(id, callback); return id; },
    (id: number) => frames.delete(id),
    () => ({ visibility: visible ? "visible" : "hidden" }),
  ];
  names.forEach((name, index) => Object.defineProperty(globalThis, name, { configurable: true, value: replacements[index] }));
  const advanceFrame = () => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach(callback => callback(0));
  };
  try {
    const controller = new AbortController();
    const pending = waitForRecordPaint("fixture:record", runtime, controller.signal);
    visible = true;
    notify();
    assert.equal(frames.size, 0, "a previous runtime cannot release supporting work");
    content.dataset.recordCommit = token;
    visible = false;
    notify();
    assert.equal(frames.size, 0, "hidden content is not a rendering acknowledgment");
    visible = true;
    notify();
    advanceFrame();
    content.dataset.recordCommit = "navigated-away";
    advanceFrame();
    assert.equal(disconnected, false, "runtime identity is rechecked after the paint opportunity");
    controller.abort();
    await pending;
    assert.equal(disconnected, true);
    assert.equal(frames.size, 0);

    disconnected = false;
    content.dataset.recordCommit = token;
    const committed = waitForRecordPaint("fixture:record", runtime, new AbortController().signal);
    advanceFrame();
    advanceFrame();
    await committed;
    assert.equal(disconnected, true);
    assert.equal(frames.size, 0);

    disconnected = false;
    failed = true;
    await assert.rejects(waitForRecordPaint("fixture:record", runtime, new AbortController().signal), /renderer could not load/);
    assert.equal(disconnected, true);
    assert.equal(frames.size, 0);

    disconnected = false;
    failed = false;
    await assert.rejects(waitForRecordPaint("fixture:record", runtime, new AbortController().signal, 10), /took too long/);
    assert.equal(disconnected, true, "a stalled lazy renderer or background frame is bounded");
    assert.equal(frames.size, 0);
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    await waitForRecordPaint("fixture:record", runtime, alreadyAborted.signal);
    assert.equal(frames.size, 0);
  } finally {
    names.forEach((name, index) => {
      const original = originals[index];
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
});

// Synthetic publisher fixtures exercise staging without network or generated data.
function recordStageFixture(compact = false, atomic = false, scoped = false, previews?: Record<string, unknown>) {
  const id = "nist-800-53:AC-2";
  const source = { id: "fixture-source", owner: "Fixture publisher", title: "Fixture publication" };
  const nodes = [
    { id, node_type: "control", source_id: source.id, metadata: { catalog_id: "nist-800-53", item_id: "AC-2", title: "Account management", description: "Complete fixture publisher text." } },
    { id: "fixture:baseline", node_type: "baseline", source_id: source.id, metadata: { item_id: "Fixture baseline" } },
  ];
  const edge = { id: "fixture:selection", source_node_id: nodes[1].id, target_node_id: id,
    relationship_type: "selects", relationship_class: "applicability", publication_status: "published",
    provenance_class: "federal_published", confidence: "direct",
    source_refs: [{ source_id: source.id, ref_type: "primary", locator: "Fixture row 1" }] };
  const shards = buildAtlasNeighborhoodShards({ nodes, edges: [edge] }, 8);
  const manifest = { shard_count: 8, hash_algorithm: "fnv1a-32", records: nodes.length,
    shards: shards.map(shard => ({ shard_id: shard.shard_id, record_count: shard.record_count, path: `atlas-neighborhood/${shard.shard_id}.json` })) };
  const requests: string[] = [];
  const fetchFixture = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    requests.push(url);
    if (url.includes(".json.gz")) return new Response("", { status: 404 });
    let body: unknown;
    if (url.includes("atlas-neighborhood-manifest")) body = { atlas_neighborhood_manifest: manifest };
    else if (url.includes("atlas-neighborhood/")) {
      if (!url.includes(`atlas-neighborhood/${atlasNeighborhoodShardId(id, 8)}.json`)) {
        return new Response("", { status: 404 });
      }
      const shard = shards.find(shard => shard.shard_id === atlasNeighborhoodShardId(id, 8))!;
      body = { atlas_neighborhood_shard: { ...shard, ...(scoped ? { source_ids: atlasNeighborhoodSourceIds(shard.records), sources: [source] } : {}) } };
    }
    else if (url.includes("catalog-bootstrap")) body = { catalog_bootstrap: {
      record_resources: previews,
      catalogs: [{ id: "nist-800-53", name: "Fixture publication", source_id: source.id }],
      ...(compact ? { source_records: { [source.id]: "source-records/000.json" }, atlas_neighborhood: { shard_count: 8, hash_algorithm: "fnv1a-32" } } : {}),
      ...(atomic ? { sources: [source], source_ids: [source.id], source_records: undefined } : {}),
      ...(scoped ? { sources: undefined, source_ids: [source.id], record_source_delivery: "neighborhood-v1", record_bootstrap: "catalog-bootstrap-record.json" } : {}),
    } };
    else if (url.includes("source-records/000.json")) body = { schema_version: "1.0", sources: [source] };
    else if (url.includes("sources.json")) body = { schema_version: "1.0", sources: [source] };
    else if (url.includes("library-search-index")) body = { library_search_index: { format: "columns-v1", fields: ["id"], columns: [] } };
    else if (url.includes("library-search.json")) body = { library_search: { documents: [] } };
    else if (url.includes("commons-search-index") || url.includes("resource-context/")) body = { documents: [], resources: [] };
    else if (url.includes("commons-resource-dataset")) body = { resources: [] };
    else throw new Error(`Unexpected fixture request: ${url}`);
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { id, edge, source, requests, fetchFixture, manifest, state: normalizeViewState("library-detail", { node: id }) };
}

test("unoccupied record cohorts require a complete manifest; missing registered cohorts stay unavailable", async () => {
  const originalFetch = globalThis.fetch;
  const fixture = recordStageFixture(true);
  const occupied = new Set(fixture.manifest.shards.map(shard => shard.shard_id));
  const unknown = Array.from({ length: 64 }, (_, index) => `fixture:missing-${index}`)
    .find(id => !occupied.has(atlasNeighborhoodShardId(id, 8)))!;
  const bootstrap = Promise.resolve({ catalog_bootstrap: { atlas_neighborhood: { shard_count: 8, hash_algorithm: "fnv1a-32" } } });
  let manifest = fixture.manifest;
  globalThis.fetch = (async input => String(input).includes("atlas-neighborhood-manifest.json?")
    ? new Response(JSON.stringify({ atlas_neighborhood_manifest: manifest }))
    : new Response("", { status: 404 })) as typeof fetch;
  try {
    clearRuntimeArtifactCache();
    assert.equal(await loadAtlasNeighborhood(unknown, bootstrap), null);
    clearRuntimeArtifactCache();
    await assert.rejects(loadAtlasNeighborhood(fixture.id, bootstrap), { code: "artifact_unavailable" });
    for (const invalid of [
      { ...fixture.manifest, records: fixture.manifest.records + 1 },
      { ...fixture.manifest, shards: [...fixture.manifest.shards, fixture.manifest.shards[0]] },
      { ...fixture.manifest, shards: fixture.manifest.shards.map(shard => ({ ...shard, path: "wrong.json" })) },
    ]) {
      clearRuntimeArtifactCache();
      manifest = invalid;
      await assert.rejects(loadAtlasNeighborhood(unknown, bootstrap), { code: "artifact_unavailable" });
    }
  } finally { globalThis.fetch = originalFetch; clearRuntimeArtifactCache(); }
});

test("cohort record arrival shares complete source context with warm-up and its full stage", async () => {
  const originalFetch = globalThis.fetch;
  const fixture = recordStageFixture(true, true, true);
  globalThis.fetch = fixture.fetchFixture;
  clearRuntimeArtifactCache();
  const stages: RuntimeBundle[] = [];
  try {
    await preloadRuntimeArtifacts(fixture.state);
    await loadRuntimeDatasetStaged({ state: fixture.state,
      onSearchReady: bundle => { stages.push(bundle); },
      onRecordRendered: async bundle => { assert.equal(bundle.sourcesReady, false); assert.equal(bundle.recordContextReady, true); },
      onFullReady: bundle => { stages.push(bundle); }, onError: error => { throw error; },
    });
    assert.equal(stages.length, 2);
    assert.equal(stages[0].runtime, stages[1].runtime);
    assert.deepEqual(stages[0].runtime.getSource(fixture.source.id), fixture.source);
    assert.equal(fixture.requests.some(url => /sources\.json|source-records\//.test(url)), false);
    assert.equal(fixture.requests.some(url => /catalog-bootstrap\.json/.test(url)), false);
  } finally { globalThis.fetch = originalFetch; clearRuntimeArtifactCache(); }
});

test("opening global search from a cohort record loads the full source ledger", async () => {
  const originalFetch = globalThis.fetch;
  const fixture = recordStageFixture(true, true, true);
  const unrelated = { id: "unrelated-source", title: "Outside the record cohort" };
  globalThis.fetch = (async input => String(input).includes("/sources.json?")
    ? (fixture.requests.push(String(input)), new Response(JSON.stringify({ sources: [fixture.source, unrelated] })))
    : fixture.fetchFixture(input)) as typeof fetch;
  clearRuntimeArtifactCache();
  const stages: RuntimeBundle[] = [];
  try {
    await loadRuntimeDatasetStaged({ state: fixture.state, searchOverlayOpen: true,
      onSearchReady: bundle => { stages.push(bundle); assert.equal(bundle.sourcesReady, false); },
      onFullReady: bundle => { stages.push(bundle); }, onError: error => { throw error; },
    });
    assert.equal(stages.length, 2);
    assert.equal(stages[1].sourcesReady, true);
    assert.equal(stages[1].recordContextReady, true);
    assert.deepEqual(stages[1].runtime.getSource(unrelated.id), unrelated);
    assert.ok(fixture.requests.some(url => url.includes("/sources.json?")));
    assert.ok(fixture.requests.some(url => url.includes("commons-resource-dataset")));
  } finally { globalThis.fetch = originalFetch; clearRuntimeArtifactCache(); }
});

test("atomic record arrival shares its complete admitted register and runtime with the full stage", async () => {
  const originalFetch = globalThis.fetch;
  const fixture = recordStageFixture(true, true);
  globalThis.fetch = fixture.fetchFixture;
  clearRuntimeArtifactCache();
  const stages: RuntimeBundle[] = [];
  try {
    await preloadRuntimeArtifacts(fixture.state);
    await loadRuntimeDatasetStaged({ state: fixture.state,
      onSearchReady: bundle => { stages.push(bundle); },
      onRecordRendered: async bundle => {
        assert.equal(bundle.sourcesReady, true);
        assert.equal(bundle.recordContextReady, true);
        assert.deepEqual(bundle.runtime.getSource(fixture.source.id), fixture.source);
      },
      onFullReady: bundle => { stages.push(bundle); }, onError: error => { throw error; },
    });
    assert.equal(stages.length, 2);
    assert.equal(stages[0].runtime, stages[1].runtime);
    assert.equal(fixture.requests.some(url => /\/sources\.json|\/source-records\//.test(url)), false);
    assert.equal(fixture.requests.some(url => /\/catalog-bootstrap\.json/.test(url)), false);
  } finally { globalThis.fetch = originalFetch; clearRuntimeArtifactCache(); }
});

test("record first paint uses its exact source artifact and defers the full register until paint acknowledgement", async () => {
  const originalFetch = globalThis.fetch;
  const fixture = recordStageFixture(true);
  globalThis.fetch = fixture.fetchFixture;
  clearRuntimeArtifactCache();
  const stages: RuntimeBundle[] = [];
  try {
    await loadRuntimeDatasetStaged({
      state: fixture.state,
      onSearchReady: bundle => { stages.push(bundle); },
      onRecordRendered: async bundle => {
        assert.deepEqual(bundle.runtime.getSource(fixture.source.id), fixture.source);
        assert.equal(bundle.sourcesReady, false);
        assert.ok(fixture.requests.some(url => url.includes("source-records/000.json")));
        assert.equal(fixture.requests.some(url => url.includes("sources.json")), false);
        assert.equal(fixture.requests.some(url => url.includes("atlas-neighborhood-manifest")), false);
      },
      onFullReady: bundle => { stages.push(bundle); },
      onError: error => { throw error; },
    });
    assert.equal(stages.length, 2);
    assert.equal(stages[1].sourcesReady, true);
    assert.equal(stages[1].recordContextReady, true);
    assert.ok(fixture.requests.some(url => url.includes("sources.json")));
  } finally {
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});

test("missing atomic file reuses an admitted legacy bootstrap without repeated failed requests", async () => {
  const originalFetch = globalThis.fetch;
  const fixture = recordStageFixture(true);
  let missingRequests = 0;
  globalThis.fetch = (async input => {
    if (String(input).includes("catalog-bootstrap-record")) {
      missingRequests += 1;
      return new Response("", { status: 404 });
    }
    return fixture.fetchFixture(input);
  }) as typeof fetch;
  clearRuntimeArtifactCache();
  try {
    await preloadRuntimeArtifacts(fixture.state);
    await preloadRuntimeArtifacts(fixture.state);
    let delivered = false;
    await loadRuntimeDatasetStaged({ state: fixture.state,
      onSearchReady: () => {},
      onFullReady: () => { delivered = true; }, onError: error => { throw error; } });
    assert.equal(delivered, true);
    assert.equal(missingRequests, 2, "only the initial compressed and raw attempts are needed");
  } finally { globalThis.fetch = originalFetch; clearRuntimeArtifactCache(); }
});

test("a declared atomic file cannot silently fall back when missing and can recover after retry", async () => {
  const originalFetch = globalThis.fetch;
  const fixture = recordStageFixture(true, true);
  let missing = true;
  globalThis.fetch = (async input => {
    const url = String(input);
    if (missing && url.includes("catalog-bootstrap-record")) return new Response("", { status: 404 });
    const response = await fixture.fetchFixture(input);
    if (!url.includes("catalog-bootstrap") || !response.ok) return response;
    const body = await response.json();
    body.catalog_bootstrap.record_bootstrap = "catalog-bootstrap-record.json";
    return new Response(JSON.stringify(body));
  }) as typeof fetch;
  clearRuntimeArtifactCache();
  try {
    const errors: unknown[] = [];
    let deliveries = 0;
    const options = { state: fixture.state, onSearchReady: () => {}, onFullReady: () => { deliveries += 1; },
      onError: (error: unknown) => { errors.push(error); } };
    await loadRuntimeDatasetStaged(options);
    assert.equal(deliveries, 0);
    assert.equal(errors.length, 1);
    missing = false;
    await loadRuntimeDatasetStaged(options);
    assert.equal(deliveries, 1);
    assert.equal(errors.length, 1, "the rejected compatibility request must not poison retry");
  } finally { globalThis.fetch = originalFetch; clearRuntimeArtifactCache(); }
});

test("record source artifact mismatch cannot become official content or a silent full-register fallback", async () => {
  const originalFetch = globalThis.fetch;
  const fixture = recordStageFixture(true);
  globalThis.fetch = (async input => {
    if (String(input).includes("source-records/000.json") && !String(input).includes(".json.gz")) {
      return new Response(JSON.stringify({ schema_version: "1.0", sources: [{ ...fixture.source, id: "wrong-source" }] }));
    }
    return fixture.fetchFixture(input);
  }) as typeof fetch;
  clearRuntimeArtifactCache();
  const errors: unknown[] = [];
  let delivered = false;
  try {
    await loadRuntimeDatasetStaged({ state: fixture.state,
      onSearchReady: () => { delivered = true; }, onFullReady: () => { delivered = true; },
      onError: error => { errors.push(error); } });
    assert.equal(delivered, false);
    assert.match(String(errors[0]), /identity does not match/);
    assert.equal(fixture.requests.some(url => url.includes("sources.json")), false);
  } finally {
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});

for (const earlyFailure of [false, true]) {
test(`record cohort overlaps its manifest without premature admission (${earlyFailure ? "early rejection and retry" : "shared request"})`, async () => {
  const originalFetch = globalThis.fetch;
  const id = "nist-800-53:AC-2";
  const node = { id, node_type: "control", source_id: "fixture-source", metadata: {
    catalog_id: "nist-800-53", item_id: "AC-2", title: "Fixture account management",
    description: "Complete fixture publisher text.",
  } };
  const shardId = atlasNeighborhoodShardId(id);
  const shards = buildAtlasNeighborhoodShards({ nodes: [node], edges: [] });
  let releaseManifest = () => {};
  const manifestReady = new Promise<void>(resolve => { releaseManifest = resolve; });
  let cohortStarted = () => {};
  const cohortReady = new Promise<void>(resolve => { cohortStarted = resolve; });
  let rejectCohort = earlyFailure;
  let cohortRequests = 0;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    if (url.includes(".json.gz")) return new Response("", { status: 404 });
    if (url.includes("atlas-neighborhood-manifest")) {
      await manifestReady;
      return new Response(JSON.stringify({ atlas_neighborhood_manifest: { shard_count: ATLAS_NEIGHBORHOOD_SHARD_COUNT } }));
    }
    assert.ok(url.includes(`atlas-neighborhood/${shardId}.json`));
    cohortRequests += 1;
    cohortStarted();
    return rejectCohort ? new Response("", { status: 503 }) : new Response(JSON.stringify({
      atlas_neighborhood_shard: shards.find(shard => shard.shard_id === shardId),
    }));
  }) as typeof fetch;
  clearRuntimeArtifactCache();
  try {
    let settled = false;
    const record = loadAtlasNeighborhood(id);
    // Observe rejection immediately, as a real staged-loader caller does.
    const outcome = record.then(value => ({ value }), error => ({ error })).finally(() => { settled = true; });
    await cohortReady;
    assert.equal(settled, false, "downloaded bytes are not admitted before the manifest");
    releaseManifest();
    const result = await outcome;
    if (earlyFailure) {
      assert.ok("error" in result);
      rejectCohort = false;
      const retry = await loadAtlasNeighborhood(id);
      assert.equal(retry?.center_node.metadata.description, node.metadata.description);
      assert.equal(cohortRequests, 2, "the rejected request is evicted for a fresh retry");
    } else {
      assert.ok("value" in result);
      assert.equal(result.value?.center_node.metadata.description, node.metadata.description);
      const again = await loadAtlasNeighborhood(id);
      assert.equal(again?.center_node.id, id);
      assert.equal(cohortRequests, 1, "matched cohort bytes are consumed from the shared cache");
    }
  } finally {
    releaseManifest();
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});
}

test("new record cohorts bypass a cached manifest from the previous deployment", async () => {
  const originalFetch = globalThis.fetch;
  const oldVersion = "20260928-compare-scope-1";
  const id = "nist-800-53:AC-2";
  const node = { id, node_type: "control", source_id: "fixture-source", metadata: {
    catalog_id: "nist-800-53", item_id: "AC-2", title: "Fixture account management",
    description: "Complete fixture publisher text.",
  } };
  const shards = buildAtlasNeighborhoodShards({ nodes: [node], edges: [] }, 512);
  const currentShardId = atlasNeighborhoodShardId(id, 512);
  assert.notEqual(currentShardId, atlasNeighborhoodShardId(id, 128));
  const manifestPath = "./data/generated/atlas-neighborhood-manifest.json";
  const staleCache = new Map([[`${manifestPath}?v=${oldVersion}`,
    { atlas_neighborhood_manifest: { shard_count: 128 } }]]);
  const requests: string[] = [];
  globalThis.fetch = (async input => {
    const url = String(input);
    requests.push(url);
    if (url.includes(".json.gz")) return new Response("", { status: 404 });
    const body = staleCache.get(url) ?? (url.includes("atlas-neighborhood-manifest")
      ? { atlas_neighborhood_manifest: { shard_count: 512 } }
      : { atlas_neighborhood_shard: shards.find(shard => url.includes(`/${shard.shard_id}.json`)) });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  clearRuntimeArtifactCache();
  try {
    const cached = await fetchArtifact(`${manifestPath}?v=${oldVersion}`);
    assert.equal(cached.atlas_neighborhood_manifest.shard_count, 128);
    const record = await loadAtlasNeighborhood(id);
    assert.equal(record?.center_node.metadata.description, node.metadata.description);
    assert.ok(requests.includes(`${manifestPath}?v=${RUNTIME_CACHE_VERSION}`));
    assert.ok(requests.includes(`./data/generated/atlas-neighborhood/${currentShardId}.json?v=${RUNTIME_CACHE_VERSION}`));
  } finally {
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});

test("record rendering acknowledgement waits for asynchronous renderer preparation", async () => {
  const originalFetch = globalThis.fetch;
  const fixture = recordStageFixture();
  globalThis.fetch = fixture.fetchFixture;
  clearRuntimeArtifactCache();
  let release = () => {};
  const prepared = new Promise<void>(resolve => { release = resolve; });
  let delivered = false, rendered = false, completed = false;
  try {
    const staging = loadRuntimeDatasetStaged({ state: fixture.state,
      onSearchReady: async () => { delivered = true; await prepared; },
      onRecordRendered: async () => { rendered = true; },
      onFullReady: () => { completed = true; }, onError: error => { throw error; } });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(delivered, true);
    assert.equal(rendered, false);
    assert.equal(completed, false);
    release();
    await staging;
    assert.equal(rendered, true);
    assert.equal(completed, true);
  } finally { release(); globalThis.fetch = originalFetch; clearRuntimeArtifactCache(); }
});

test("record first delivery preserves publisher content and edges through rendering", async () => {
  const originalFetch = globalThis.fetch;
  let releaseContext = (_value: unknown) => {};
  const context = new Promise(resolve => { releaseContext = resolve; });
  const fixture = recordStageFixture();
  clearRuntimeArtifactCache();
  globalThis.fetch = fixture.fetchFixture;
  const first: RuntimeBundle[] = [];
  const final: RuntimeBundle[] = [];
  const errors: unknown[] = [];
  try {
    await preloadRuntimeArtifacts(fixture.state);
    assert.ok(!fixture.requests.some(url => /atlas-spine|commons/.test(url)));
    const staged = loadRuntimeDatasetStaged({ state: fixture.state, onSearchReady: bundle => first.push(bundle),
      onRecordRendered: async () => { await context; },
      onFullReady: bundle => final.push(bundle), onError: error => errors.push(error) });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(first.length, 1);
    assert.equal(final.length, 0);
    assert.equal(first[0].atlasSpine, undefined);
    assert.equal(first[0].runtime.getNode(fixture.id).metadata.description, "Complete fixture publisher text.");
    assert.equal(first[0].runtime.getSource(fixture.source.id).owner, fixture.source.owner);
    assert.equal(first[0].runtime.getEdgesForNode(fixture.id)[0].id, fixture.edge.id);
    releaseContext(undefined);
    await staged;
    assert.equal(final.length, 1);
    assert.equal(final[0].atlasSpine, undefined);
    assert.equal(final[0].recordContextReady, true);
    assert.ok(!fixture.requests.some(url => /atlas-spine/.test(url)), "record authority uses its existing curated data");
    assert.ok(fixture.requests.some(url => /resource-context\/nist-800-53/.test(url)), "contextual help consumes only its matching projection after record paint acknowledgment");
    assert.ok(!fixture.requests.some(url => /commons-search-index/.test(url)), "a closed search never needs the full directory index");
    assert.ok(!fixture.requests.some(url => /commons-resource-dataset/.test(url)), "the merged index avoids downloading the raw resource dataset twice");
    assert.ok(final[0].commonsSearchIndex);
    assert.deepEqual(final[0].runtime.getNode(fixture.id), first[0].runtime.getNode(fixture.id));
    assert.deepEqual(final[0].runtime.getEdgesForNode(fixture.id), first[0].runtime.getEdgesForNode(fixture.id));
    assert.deepEqual(errors, []);
    clearRuntimeArtifactCache();
    fixture.requests.length = 0;
    let acknowledge = () => {};
    const acknowledgment = new Promise<void>(resolve => { acknowledge = resolve; });
    const searchedFirst: RuntimeBundle[] = [];
    const searchedFull: RuntimeBundle[] = [];
    const searched = loadRuntimeDatasetStaged({ state: fixture.state, searchOverlayOpen: true,
      onSearchReady: bundle => searchedFirst.push(bundle),
      onRecordRendered: () => acknowledgment,
      onFullReady: bundle => searchedFull.push(bundle), onError: error => errors.push(error) });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(searchedFirst.length, 1);
    assert.equal(searchedFull.length, 0);
    assert.ok(!fixture.requests.some(url => /commons/.test(url)), "optional search context waits for matching record rendering");
    acknowledge();
    await searched;
    assert.equal(searchedFull.length, 1);
    assert.ok(fixture.requests.some(url => /commons-search-index/.test(url)));
    assert.ok(fixture.requests.some(url => /commons-resource-dataset/.test(url)));
    assert.equal(searchedFull[0].runtime, searchedFirst[0].runtime, "supporting context retains the accepted runtime identity");
    assert.deepEqual(searchedFull[0].runtime.getNode(fixture.id), searchedFirst[0].runtime.getNode(fixture.id));
    assert.deepEqual(searchedFull[0].runtime.getEdgesForNode(fixture.id), searchedFirst[0].runtime.getEdgesForNode(fixture.id));
    assert.deepEqual(errors, []);
  } finally {
    releaseContext({});
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});

test("scoped record cards avoid a directory request and incompatible cards use the scoped fallback", async () => {
  const previous = globalThis.fetch;
  const card = { id: "tool", name: "Example", purpose: "Read the instructions", label: "Official publisher", canonicalUrl: "https://example.org/" };
  const preview = { context: "nist-800-53", items: [card], totalCount: 3 };
  try {
    for (const delivered of [preview, { ...preview, context: "disa-stig" }]) {
      clearRuntimeArtifactCache();
      const fixture = recordStageFixture(true, true, true, { "nist-800-53": delivered });
      globalThis.fetch = fixture.fetchFixture;
      const ready: RuntimeBundle[] = [];
      await loadRuntimeDatasetStaged({ state: fixture.state, onSearchReady: () => {},
        onRecordRendered: async () => {}, onFullReady: bundle => ready.push(bundle),
        onError: error => { throw error; } });
      assert.equal(ready.length, 1);
      assert.deepEqual(ready[0].recordResourcePreview, delivered === preview ? preview : undefined);
      assert.equal(fixture.requests.some(url => url.includes("resource-context/")), delivered !== preview);
      assert.ok(!fixture.requests.some(url => url.includes("commons-search-index")));
    }
  } finally {
    globalThis.fetch = previous;
    clearRuntimeArtifactCache();
  }
});

test("failed record render acknowledgment retains first content and a fresh retry recovers", async () => {
  const originalFetch = globalThis.fetch;
  let rendered = false;
  const fixture = recordStageFixture();
  clearRuntimeArtifactCache();
  globalThis.fetch = fixture.fetchFixture;
  const first: RuntimeBundle[] = [];
  const final: RuntimeBundle[] = [];
  const errors: unknown[] = [];
  const handlers = { state: fixture.state, onSearchReady: (bundle: RuntimeBundle) => first.push(bundle),
    onRecordRendered: async () => { if (!rendered) throw new Error("Fixture record rendering failed"); },
    onFullReady: (bundle: RuntimeBundle) => final.push(bundle), onError: (error: unknown) => errors.push(error) };
  try {
    await loadRuntimeDatasetStaged(handlers);
    assert.equal(first.length, 1);
    assert.equal(final.length, 0);
    assert.equal(errors.length, 1);
    assert.match(String(errors[0]), /Fixture record rendering failed/);
    assert.equal(first[0].runtime.getNode(fixture.id).metadata.description, "Complete fixture publisher text.");
    rendered = true;
    clearRuntimeArtifactCache();
    await loadRuntimeDatasetStaged(handlers);
    assert.equal(first.length, 2);
    assert.equal(final.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});

test("aborted record context emits no stale completion or recovery", async () => {
  const originalFetch = globalThis.fetch;
  const fixture = recordStageFixture();
  clearRuntimeArtifactCache();
  globalThis.fetch = fixture.fetchFixture;
  const controller = new AbortController();
  const final: unknown[] = [];
  const errors: unknown[] = [];
  try {
    await loadRuntimeDatasetStaged({ state: fixture.state, signal: controller.signal,
      onSearchReady: () => controller.abort(), onFullReady: bundle => final.push(bundle), onError: error => errors.push(error) });
    assert.deepEqual(final, []);
    assert.deepEqual(errors, []);
    assert.ok(!fixture.requests.some(url => /atlas-spine|commons/.test(url)));
  } finally {
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});

test("compressed artifacts keep cache-busting parameters after the gzip extension", () => {
  assert.equal(
    compressedArtifactPath("./data/generated/nodes.json?v=2026-07-29"),
    "./data/generated/nodes.json.gz?v=2026-07-29",
  );
});

test("compressed artifacts without parameters append the gzip extension", () => {
  assert.equal(
    compressedArtifactPath("./data/template-registry.json"),
    "./data/template-registry.json.gz",
  );
});

test("Library index shards begin together and preserve manifest order", async () => {
  const started: string[] = [];
  const resolvers = new Map<string, (value: unknown) => void>();
  const result = loadIndexedLibrarySearchColumns(
    ["id", "title"],
    [{ path: "first.json" }, { path: "second.json" }],
    (path) => new Promise((resolve) => {
      started.push(path);
      resolvers.set(path, resolve);
    }) as Promise<any>,
    [],
  );
  await Promise.resolve();
  assert.deepEqual(started, ["first.json", "second.json"]);
  resolvers.get("second.json")?.({
    library_search_index: { format: "columns-v1", columns: [["second"], ["Second title"]] },
  });
  resolvers.get("first.json")?.({
    library_search_index: { format: "columns-v1", columns: [["first"], ["First title"]] },
  });
  assert.deepEqual(await result, [["first", "second"], ["First title", "Second title"]]);
});

test("Atlas global search includes resources and source publications only on request", () => {
  const state = normalizeViewState("atlas-map");
  const closed = runtimeArtifactPlan(state);
  assert.equal(closed.commons, false);
  assert.equal(closed.sources, false);
  const open = runtimeArtifactPlan(state, { searchOverlayOpen: true });
  assert.equal(open.commons, true);
  assert.equal(open.sources, true);
  assert.equal(open.librarySearch, true);
  assert.equal(open.fullGraph, false);
  assert.equal(open.atlasSpine, false);
  assert.equal(open.registries, false);
});

test("route bootstrap loads only the smallest faithful artifact scope", () => {
  const resources = runtimeArtifactPlan(normalizeViewState("commons"));
  assert.equal(resources.commons, true);
  assert.equal(resources.commonsDirectory, true);
  assert.equal(runtimeArtifactPlan(normalizeViewState("commons"), { searchOverlayOpen: true }).commonsDirectory, false);
  assert.equal(resources.librarySearch, false);
  assert.equal(resources.fullGraph, false);

  const resourceDetail = runtimeArtifactPlan(
    normalizeViewState("commons-detail", { id: "legacy-diacap-transition" }),
  );
  assert.equal(
    resourceDetail.sources,
    true,
    "resource replacement links resolve publication targets from the source register",
  );
  assert.equal(resourceDetail.fullGraph, false);
  assert.equal(resourceDetail.commonsDirectory, false);

  const recordDetail = runtimeArtifactPlan(
    normalizeViewState("library-detail"),
  );
  assert.equal(
    recordDetail.commons,
    true,
    "record pages request the merged Resources index for supported contextual help after text paints",
  );
  assert.equal(
    recordDetail.catalogBootstrap,
    true,
    "record breadcrumbs use the same canonical publication identity as Atlas",
  );
  assert.equal(
    recordDetail.atlasSpine,
    false,
    "record rails resolve complete authority from existing curated data",
  );

  const globalSearch = runtimeArtifactPlan(normalizeViewState("search"));
  assert.equal(globalSearch.librarySearch, true);
  assert.equal(
    globalSearch.catalogBootstrap,
    true,
    "the results page needs catalog mapping coverage without the full graph",
  );
  assert.equal(
    globalSearch.commons,
    true,
    "the full results page includes the Resources directory",
  );

  const overlaySearch = runtimeArtifactPlan(normalizeViewState("home"), {
    searchOverlayOpen: true,
  });
  assert.equal(overlaySearch.librarySearch, true);
  assert.equal(
    overlaySearch.commons,
    true,
    "the global search overlay includes the Resources directory",
  );

  const sources = runtimeArtifactPlan(normalizeViewState("sources"));
  assert.equal(sources.sources, true);
  assert.equal(sources.librarySearch, false);
  assert.equal(sources.fullGraph, false);

  const catalog = runtimeArtifactPlan(normalizeViewState("catalog-detail"));
  assert.equal(catalog.catalogBootstrap, true);
  assert.equal(catalog.librarySearch, false);
  assert.equal(catalog.fullGraph, false);

  const record = runtimeArtifactPlan(
    normalizeViewState("library-detail", { node: "nist-800-53:AC-2" }),
  );
  assert.equal(record.recordNodeId, "nist-800-53:AC-2");
  assert.equal(record.fullGraph, false);
  assert.equal(runtimeArtifactPlan(
    normalizeViewState("library-detail", { node: "nist-800-53:AC-2" }),
    { searchOverlayOpen: true },
  ).commons, true, "explicit record search still loads Resources results");

  const atlasLanding = runtimeArtifactPlan(normalizeViewState("atlas-map"));
  assert.equal(atlasLanding.recordNodeId, "");
  assert.equal(atlasLanding.atlasSpine, false, "the territory sheet draws from its own small index, not the hierarchy spine");
  assert.equal(
    atlasLanding.librarySearch,
    false,
    "the territory sheet loads record search only when the reader reaches for the search box",
  );
  assert.equal(atlasLanding.fullGraph, false);

  // Every Atlas state is the territory sheet now: publications, journeys and records read its own small
  // index or one neighborhood shard, never the monolithic graph.
  for (const atlasState of [
    normalizeViewState("atlas-map", { atlasLimb: "atlas:LIMB-COMPLIANCE" }),
    normalizeViewState("atlas-map", { atlasFramework: "nist-800-53" }),
    normalizeViewState("atlas-map", { atlasJourney: "rmf" }),
    normalizeViewState("atlas-map", { node: "nist-800-53:AC-2", relationshipView: "list" }),
  ]) {
    assert.equal(runtimeArtifactPlan(atlasState).fullGraph, false);
    assert.equal(requiresFullGraph(atlasState), false);
    assert.equal(runtimeArtifactPlan(atlasState).atlasSpine, false);
  }
  const selectedFramework = runtimeArtifactPlan(
    normalizeViewState("atlas-map", { atlasFramework: "nist-800-53" }),
  );
  assert.equal(selectedFramework.catalogId, "", "the territory sheet reads publication facts from its own index");
});

test("expensive graph scope begins only after an explicit graph-dependent action", () => {
  const configuredCompare = normalizeViewState("matrix", {
    crosswalk: "relationships",
    source: "nist-800-53",
    target: "csf-2",
  });
  assert.equal(configuredCompare.view, "matrix");
  assert.equal(runtimeArtifactPlan(configuredCompare).fullGraph, false);
  assert.equal(
    runtimeArtifactPlan({ ...configuredCompare, compareRun: "true" }).fullGraph,
    false,
  );
  const configuredItemCompare = normalizeViewState("matrix", {
    crosswalk: "relationships",
    intent: "item-mapping",
    source: "nist-800-171",
    items: "3.1.1",
  });
  assert.equal(
    runtimeArtifactPlan(configuredItemCompare).fullGraph,
    false,
    "specific-item target choices use their small catalog index",
  );
  assert.equal(requiresFullGraph(configuredItemCompare), false);

  const build = normalizeViewState("templates");
  assert.equal(build.view, "templates");
  // Templates lands on the document browser rather than an interstitial, so
  // the small template registries are needed on arrival. The expensive graph
  // still waits for a chosen document.
  assert.equal(runtimeArtifactPlan(build).fullGraph, false);
  assert.equal(runtimeArtifactPlan(build).registries, true);
  assert.equal(runtimeArtifactPlan(build).commons, false);
  assert.equal(
    runtimeArtifactPlan({
      ...build,
      buildSection: "tasks",
    }).registries,
    true,
  );
  // A chosen document reads the template dataset, a small slice of the graph,
  // instead of downloading the whole graph.
  const chosenDocument = runtimeArtifactPlan({
    ...build,
    buildSection: "documents",
    templateType: "security_plan_starter",
  });
  assert.equal(chosenDocument.fullGraph, false);
  assert.equal(chosenDocument.templateDataset, true);
  assert.equal(
    runtimeArtifactPlan({ ...build, templateType: "security_plan_starter" }, { graphRequested: true }).templateDataset,
    false,
  );
});

test("arrival response promises feed the validating loader without a second download", async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalPrefetch = Object.getOwnPropertyDescriptor(globalThis, "__ATLAS_ROUTE_PREFETCH__");
  const originalFetch = globalThis.fetch;
  const pending = new Map([["https://fixture.test/mirror/data/fixture.json.gz", Promise.resolve(new Response(new Uint8Array(gzipSync('{"ready":true}'))))]]);
  Object.defineProperty(globalThis, "document", { configurable: true, value: { baseURI: "https://fixture.test/mirror/" } });
  Object.defineProperty(globalThis, "__ATLAS_ROUTE_PREFETCH__", { configurable: true, value: pending });
  globalThis.fetch = async () => { throw new Error("duplicate network request"); };
  clearRuntimeArtifactCache();
  try {
    assert.deepEqual(await fetchArtifact("./data/fixture.json"), { ready: true });
    assert.equal(pending.size, 0);
    assert.deepEqual(await fetchArtifact("./data/fixture.json"), { ready: true });
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, descriptor] of [["document", originalDocument], ["__ATLAS_ROUTE_PREFETCH__", originalPrefetch]] as const) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    clearRuntimeArtifactCache();
  }
});

test("artifact loading needs no raw duplicate when native gzip decoding is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  const native = Object.getOwnPropertyDescriptor(globalThis, "DecompressionStream");
  const requests: string[] = [];
  clearRuntimeArtifactCache();
  Object.defineProperty(globalThis, "DecompressionStream", { configurable: true, value: undefined });
  globalThis.fetch = (async input => {
    requests.push(String(input));
    return new Response(new Uint8Array(gzipSync('{"fixture":"complete"}')));
  }) as typeof fetch;
  try {
    assert.deepEqual(await fetchArtifact("./no-native.json", { compressedTimeoutMs: 2000 }), { fixture: "complete" });
    assert.deepEqual(requests, ["./no-native.json.gz"]);
  } finally {
    globalThis.fetch = originalFetch;
    if (native) Object.defineProperty(globalThis, "DecompressionStream", native);
    else Reflect.deleteProperty(globalThis, "DecompressionStream");
    clearRuntimeArtifactCache();
  }
});

test("artifact loading falls back from compressed to uncompressed data", async () => {
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  clearRuntimeArtifactCache();
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith(".gz")) throw new TypeError("compressed fetch failed");
    return new Response(JSON.stringify({ ready: true }), { status: 200 });
  }) as typeof fetch;
  try {
    assert.deepEqual(
      await fetchArtifact("./fixture.json", {
        compressedTimeoutMs: 50,
        fallbackTimeoutMs: 50,
      }),
      { ready: true },
    );
    assert.deepEqual(requests, ["./fixture.json.gz", "./fixture.json"]);
  } finally {
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});

test("a brief host error on compressed data is asked again before the fallback", async () => {
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  let compressedCalls = 0;
  clearRuntimeArtifactCache();
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith(".gz")) {
      compressedCalls += 1;
      if (compressedCalls === 1) return new Response("", { status: 503 });
      return new Response(new Uint8Array(gzipSync('{"ready":true}')), { status: 200 });
    }
    return new Response("", { status: 404 });
  }) as typeof fetch;
  try {
    assert.deepEqual(
      await fetchArtifact("./shard.json", { compressedTimeoutMs: 5_000, fallbackTimeoutMs: 50 }),
      { ready: true },
    );
    assert.deepEqual(requests, ["./shard.json.gz", "./shard.json.gz"]);
    assert.equal(isTransientHostStatus(404), false, "a missing file still goes to the fallback at once");
  } finally {
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});

test("artifact timeouts reject and evict the pending cache entry", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  clearRuntimeArtifactCache();
  globalThis.fetch = (() => {
    requests += 1;
    return new Promise<Response>(() => undefined);
  }) as typeof fetch;
  try {
    await assert.rejects(
      fetchArtifact("./never.json", {
        compressedTimeoutMs: 15,
        fallbackTimeoutMs: 15,
      }),
      (error: any) => error?.code === "artifact_timeout",
    );
    await assert.rejects(
      fetchArtifact("./never.json", {
        compressedTimeoutMs: 15,
        fallbackTimeoutMs: 15,
      }),
      (error: any) => error?.code === "artifact_timeout",
    );
    assert.equal(requests, 4, "a second call starts compressed and fallback requests again");
  } finally {
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});

test("a rejected artifact request can succeed on a fresh retry", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  clearRuntimeArtifactCache();
  const urls: string[] = [];
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    requests += 1;
    urls.push(String(input));
    // The first call fails on all three of its requests: compressed, its one
    // retry after a host error, and the uncompressed fallback.
    if (requests <= 3) return new Response("unavailable", { status: 503 });
    return new Response(new Uint8Array(gzipSync(JSON.stringify({ recovered: true }))), { status: 200 });
  }) as typeof fetch;
  try {
    await assert.rejects(fetchArtifact("./retry.json"));
    assert.deepEqual(urls, ["./retry.json.gz", "./retry.json.gz", "./retry.json"]);
    assert.deepEqual(await fetchArtifact("./retry.json"), { recovered: true });
    assert.equal(requests, 4);
  } finally {
    globalThis.fetch = originalFetch;
    clearRuntimeArtifactCache();
  }
});

test("the JSON worker rejects and terminates when it never responds", async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  let terminated = false;
  class SilentWorker {
    addEventListener() {}
    postMessage() {}
    terminate() { terminated = true; }
  }
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    value: SilentWorker,
  });
  try {
    await assert.rejects(
      parseJsonResponseOffThread(new Response("{}"), 15),
      (error: any) => error?.code === "worker_timeout",
    );
    assert.equal(terminated, true);
  } finally {
    if (originalWorker) Object.defineProperty(globalThis, "Worker", originalWorker);
    else delete (globalThis as any).Worker;
  }
});

test("the JSON worker isolates unreadable cross-thread messages", async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  let terminated = false;
  class MessageErrorWorker {
    listeners = new Map<string, (event: any) => void>();
    addEventListener(type: string, listener: (event: any) => void) {
      this.listeners.set(type, listener);
    }
    postMessage() {
      queueMicrotask(() => this.listeners.get("messageerror")?.({}));
    }
    terminate() { terminated = true; }
  }
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    value: MessageErrorWorker,
  });
  try {
    await assert.rejects(
      parseJsonResponseOffThread(new Response("{}"), 100),
      (error: any) => error?.code === "worker_failure",
    );
    assert.equal(terminated, true);
  } finally {
    if (originalWorker) Object.defineProperty(globalThis, "Worker", originalWorker);
    else delete (globalThis as any).Worker;
  }
});

test("contextual resource loading is bounded to a publication or record rather than the Atlas overview", () => {
  const home=runtimeArtifactPlan(normalizeViewState("home"));
  const atlas=runtimeArtifactPlan(normalizeViewState("atlas-map"));
  assert.equal(home.commons,false);
  assert.equal(atlas.commons,false);
  for(const state of [normalizeViewState("catalog-detail",{catalog:"disa-stig"}),normalizeViewState("library-detail",{node:"nist-800-53:AC-2"}),normalizeViewState("atlas-map",{atlasFramework:"nist-800-53"}),normalizeViewState("atlas-map",{node:"nist-800-53:AC-2"})]) {
    const plan=runtimeArtifactPlan(state);
    assert.equal(plan.commons,true);
    assert.equal(plan.commonsDirectory,true);
    assert.equal(plan.fullGraph,false);
  }
});

test("Sources loads the existing linked-file registry without unrelated workflow registries",()=>{
 const plan=runtimeArtifactPlan(normalizeViewState('sources'));
 assert.equal(plan.officialFiles,true); assert.equal(plan.registries,false);
 assert.equal(plan.commons,false); assert.equal(plan.fullGraph,false);
 assert.equal(runtimeArtifactPlan(normalizeViewState('home')).officialFiles,false);
});

test("full graph completion retains the loaded linked-file registry disposition",async()=>{
 const originalFetch=globalThis.fetch;clearRuntimeArtifactCache();
 globalThis.fetch=(async(input)=>String(input).includes('.json.gz')
  ? new Response('',{status:404})
  : new Response(JSON.stringify({schema_version:'1.0',sources:[],nodes:[],edges:[],evidence:[],findings:[]}))) as typeof fetch;
 try{
  const pointers={schema_version:'1.0',bySource:{},byFile:{},byBenchmark:{}};
  const full=await loadFullGraphPhase({librarySearch:{documents:[]}} as any,{templates:[]},{artifacts:[]},{workflows:[]},{tools:[]},{},undefined,undefined,[],{},undefined,'unavailable',pointers);
  assert.equal(full.graphReady,true);assert.equal(full.sourceFilesStatus,'unavailable');
  assert.equal(full.pulsePointers,pointers);
  assert.deepEqual(full.officialArtifactRegistry,{artifacts:[]});
 }finally{globalThis.fetch=originalFetch;clearRuntimeArtifactCache();}
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from "node:assert/strict";
import test from "node:test";

import { activateCompareMode, atlasComparison, compareConfigurationReady, compareEmptyKind, COMPARE_MODES, getCompareCurrentStep, getCompareSteps, nextMissingCompareInput, resolveMappingSource } from "../../src/ui/lib/compareModeState";

test("Atlas uses the baseline chooser in both directions and runs real framework pairs", () => {
  const catalog = "nist-800-53";
  const baselines = "nist-800-53b";
  for (const [source, target] of [[catalog, baselines], [baselines, catalog]]) {
    const { patch } = atlasComparison(source, target);
    assert.equal(patch.intent, "baselines");
    assert.equal(patch.source, "");
    assert.equal(patch.target, "");
    assert.equal(patch.compareRun, "");
  }
  const { patch } = atlasComparison(catalog, "nist-800-53a");
  assert.equal(patch.intent, "frameworks");
  assert.equal(patch.source, catalog);
  assert.equal(patch.target, "nist-800-53a");
  assert.equal(patch.compareRun, "true");
});
import {
  buildCompareUrl,
  normalizeViewState,
  parseViewState,
  serializeViewState,
} from "../../src/ui/lib/viewState";
import { readGeneratedCollection } from "../../scripts/lib/generated-graph-artifacts.mjs";
import { createFederalGraphRuntime } from "../../src/app/runtime.mjs";

function sourceIdentity(value: unknown): value is string {
  if (!value) return false;
  assert.equal(typeof value, 'string', 'Native evidence carries an actual source identity');
  return true;
}

function matrixState(input: Parameters<typeof normalizeViewState>[1]) {
  const result = normalizeViewState('matrix', input);
  assert.ok(result.view === 'matrix', 'Compare fixtures normalize to their actual workspace');
  return result;
}

test("each Compare mode has distinct required input state after one activation", () => {
  assert.deepEqual(COMPARE_MODES.map((mode) => mode.id), ["frameworks", "implementation", "item-mapping", "baselines", "content"]);
  for (const mode of COMPARE_MODES) {
    const state = matrixState({
      view: "matrix",
      ...activateCompareMode(mode.id),
    });
    assert.equal(state.view, "matrix");
    assert.equal(state.intent, mode.id);
    assert.equal(compareConfigurationReady(state), false);
    assert.ok(nextMissingCompareInput(state));
  }
});

test("a pair with exactly one mapping source auto-resolves without a user choice", () => {
  const state = matrixState({
    view: "matrix",
    ...activateCompareMode("frameworks"),
    source: "nist-800-53",
    target: "csf-2",
  });
  assert.equal(state.view, "matrix");
  // Single eligible source: ready immediately, mappingSource left unset in
  // state (auto-resolution is a derived render-time fact, not a URL write).
  assert.equal(
    compareConfigurationReady(state, ["nist-olir-csf2-to-sp800-53"]),
    true,
  );
  assert.deepEqual(
    resolveMappingSource(["nist-olir-csf2-to-sp800-53"], ""),
    { status: "auto", value: "nist-olir-csf2-to-sp800-53" },
  );
});

test("a pair with zero mapping sources is never ready, even with source and target chosen", () => {
  const state = matrixState({
    view: "matrix",
    ...activateCompareMode("frameworks"),
    source: "nist-800-53",
    target: "csf-2",
  });
  assert.equal(compareConfigurationReady(state, []), false);
  assert.equal(
    nextMissingCompareInput(state, []),
    "a published mapping between these publications",
  );
  assert.deepEqual(resolveMappingSource([], ""), { status: "none" });
});

test("a pair with multiple mapping sources defaults to all without forcing a filter", () => {
  const eligible = ["source-a", "source-b"];
  const state = matrixState({
    view: "matrix",
    ...activateCompareMode("frameworks"),
    source: "nist-800-53",
    target: "csf-2",
  });
  assert.equal(compareConfigurationReady(state, eligible), true);
  assert.deepEqual(resolveMappingSource(eligible, ""), { status: "all" });
  assert.deepEqual(resolveMappingSource(eligible, "source-a"), {
    status: "filtered",
    value: "source-a",
  });
  assert.equal(
    compareConfigurationReady({ ...state, mappingSource: "source-a" }, eligible),
    true,
  );
});

test("a stale mapping-source deep link is never silently treated as ready", () => {
  const eligible = ["source-a", "source-b"];
  const state = matrixState({
    view: "matrix",
    ...activateCompareMode("frameworks"),
    source: "nist-800-53",
    target: "csf-2",
    mappingSource: "forged-source",
  });
  assert.equal(compareConfigurationReady(state, eligible), false);
  assert.equal(
    nextMissingCompareInput(state, eligible),
    "a valid published mapping source",
  );
  assert.deepEqual(resolveMappingSource(eligible, "forged-source"), {
    status: "invalid",
  });
});



test("item mappings require a named published structure before resolving an identifier", () => {
  const state = matrixState({
    view: "matrix",
    ...activateCompareMode("item-mapping"),
    items: "AC-2",
  });
  assert.equal(nextMissingCompareInput(state, ["nist-olir"]), "source");
  assert.equal(
    compareConfigurationReady(
      { ...state, source: "nist-800-53", target: "csf-2" },
      ["nist-olir"],
    ),
    true,
  );
});

test("T3.11: matrix URL state round-trips through parse/serialize for every field, single-source and multi-source alike", () => {
  const singleSourceUrl = buildCompareUrl({
    crosswalk: "relationships",
    intent: "frameworks",
    source: "nist-800-171",
    target: "csf-2",
    compareRun: "true",
  });
  // The auto-resolved single-source case never appears in the URL (T3.11) —
  // it is a deterministic function of source+target, not stored state.
  assert.ok(!singleSourceUrl.includes("mappingSource="));
  const parsedSingle = parseViewState(singleSourceUrl);
  assert.equal(parsedSingle.view, "matrix");
  assert.equal((parsedSingle as any).source, "nist-800-171");
  assert.equal((parsedSingle as any).target, "csf-2");
  assert.equal((parsedSingle as any).compareRun, "true");

  const multiSourceUrl = buildCompareUrl({
    crosswalk: "relationships",
    intent: "frameworks",
    source: "nist-800-53",
    target: "csf-2",
    mappingSource: "source-a",
    compareRun: "true",
    relationshipType: "maps_to",
    provenance: "federal_published",
    confidence: "direct",
    includeCandidates: "true",
  });
  const parsed = parseViewState(multiSourceUrl);
  assert.equal(parsed.view, "matrix");
  assert.ok(!multiSourceUrl.includes("provenance="));
  assert.ok(!multiSourceUrl.includes("confidence="));
  assert.ok(!multiSourceUrl.includes("includeCandidates="));
  const reserialized = serializeViewState(
    matrixState(parsed),
  );
  // A second parse/serialize pass changes nothing further — the URL is a
  // fixed point, so refresh/back/forward/shared links are stable.
  assert.equal(reserialized, multiSourceUrl);
});

test("T3.12/T3.14: real-graph capability feeds the state machine end to end — a zero-source pair never becomes ready, a real pair does", () => {
  const retain = (name: string, project: (value: any) => any) => {
    const manifest = JSON.parse(readFileSync(`data/generated/${name}.json`, 'utf8'));
    const result: any[] = [];
    let count = 0;
    const consume = (rows: any[]) => { for (const row of rows) { const selected = project(row); if (selected) result.push(selected); } count += rows.length; };
    if (manifest.sharded_collection) {
      for (const shard of manifest.sharded_collection.shards) {
        const rows = JSON.parse(readFileSync(join('data/generated', shard.path), 'utf8'))[name];
        assert.equal(rows.length, shard.record_count, `${name}: complete shard`);
        consume(rows);
      }
      assert.equal(count, manifest.sharded_collection.record_count, `${name}: complete collection`);
    } else consume(manifest[name]);
    return result;
  };
  const nodes = retain('nodes', node => ({ id: node.id, node_type: node.node_type, source_id: node.source_id, label: node.label, lifecycle_status: node.lifecycle_status,
    metadata: { catalog_id: node.metadata.catalog_id, item_id: node.metadata.item_id, publisher_item_id: node.metadata.publisher_item_id, title: node.metadata.title,
      ...(node.metadata.publisher_withdrawal ? { publisher_withdrawal: { status: node.metadata.publisher_withdrawal.status } } : {}) } }));
  const catalogs = new Map(nodes.map(node => [node.id, node.metadata.catalog_id]));
  const edges = retain('edges', edge => {
    const a = catalogs.get(edge.source_node_id), b = catalogs.get(edge.target_node_id);
    return a === 'cmmc-2' || b === 'cmmc-2' || new Set([a, b]).has('nist-800-171') && new Set([a, b]).has('nist-800-53') ? edge : null;
  });
  const evidenceIds = new Set(edges.flatMap(edge => edge.evidence_ids || [`evidence:${edge.id.slice('edge:'.length)}`]));
  const evidence = retain('evidence', entry => evidenceIds.has(entry.id) ? entry : null);
  assert.equal(evidence.length, evidenceIds.size, 'Every retained relationship keeps its actual evidence');
  const runtime = createFederalGraphRuntime({ sources: readGeneratedCollection('.', 'sources').sources,
    nodes, edges, evidence, findings: readGeneratedCollection('.', 'graph-health').findings });

  // Zero-source case: two catalogs with no published crosswalk between them
  // at all — verified disconnected via runtime.getConnectedCatalogs, not
  // assumed, since "no direct pair today" is a data fact that can shift.
  assert.equal(
    runtime
      .getConnectedCatalogs("cmmc-2")
      .some((target: any) => target.id === "csf-2"),
    false,
    "cmmc-2/csf-2 must stay disconnected for this fixture to test the zero-source path — if data changed, pick another genuinely disconnected pair",
  );
  const disconnectedRows = runtime.buildRelationshipRows({
    source_catalog: "cmmc-2",
    target_catalog: "csf-2",
    include_candidates: true,
  });
  const disconnectedSources = [
    ...new Set(
      disconnectedRows.rows.flatMap((row: any) =>
        (row.source_refs || []).map(
          (reference: any) => reference.source_id || reference.sourceId,
        ),
      ),
    ),
  ].filter(sourceIdentity);
  const disconnectedState = matrixState({
    view: "matrix",
    ...activateCompareMode("frameworks"),
    source: "cmmc-2",
    target: "csf-2",
  });
  assert.equal(
    compareConfigurationReady(disconnectedState, disconnectedSources),
    false,
  );

  // Real, evidenced pair: nist-800-171 -> nist-800-53 (T3.13's SP 800-171
  // regression target) has exactly one mapping source, so it must auto-ready.
  const realRows = runtime.buildRelationshipRows({
    source_catalog: "nist-800-171",
    target_catalog: "nist-800-53",
    include_candidates: false,
  });
  assert.ok(realRows.rows.length > 0);
  const realSources = [
    ...new Set(
      realRows.rows.flatMap((row: any) =>
        (row.source_refs || []).map(
          (reference: any) => reference.source_id || reference.sourceId,
        ),
      ),
    ),
  ].filter(sourceIdentity);
  assert.equal(realSources.length, 1);
  const realState = matrixState({
    view: "matrix",
    ...activateCompareMode("frameworks"),
    source: "nist-800-171",
    target: "nist-800-53",
  });
  assert.equal(compareConfigurationReady(realState, realSources), true);
  assert.deepEqual(resolveMappingSource(realSources, ""), {
    status: "auto",
    value: realSources[0],
  });
});

test("an empty result says whether the pair has no published mappings or a search or filter hides them", () => {
  assert.equal(compareEmptyKind({ pairRows: 746, searching: false, visibleRows: 25 }), null);
  assert.equal(compareEmptyKind({ pairRows: 0, searching: false, visibleRows: 0 }), "none");
  assert.equal(compareEmptyKind({ pairRows: 0, searching: true, visibleRows: 0 }), "none");
  assert.equal(compareEmptyKind({ pairRows: 746, searching: true, visibleRows: 0 }), "search");
  assert.equal(compareEmptyKind({ pairRows: 746, searching: false, visibleRows: 0 }), "filter");
});

test("results need an explicit run: a source-and-target link alone stays at the target step", () => {
  const fw = matrixState({ view: "matrix", ...activateCompareMode("frameworks") });
  const configured = { ...fw, source: "nist-800-53", target: "csf-2" };
  assert.equal(getCompareCurrentStep("frameworks", configured), 2);
  assert.equal(getCompareCurrentStep("frameworks", { ...configured, compareRun: "true" }), 3);
});

test("staged flow steps and current step index reflect progressive completion across framework crosswalk modes", () => {
  // 1. Frameworks mode
  const fwSteps = getCompareSteps("frameworks");
  assert.equal(fwSteps.length, 3);
  assert.equal(fwSteps[0].id, "source");
  assert.equal(fwSteps[1].id, "target");
  assert.equal(fwSteps[2].id, "results");

  const fwInit = matrixState({ view: "matrix", ...activateCompareMode("frameworks") });
  assert.equal(getCompareCurrentStep("frameworks", fwInit), 1);
  assert.equal(getCompareCurrentStep("frameworks", { ...fwInit, source: "nist-800-53" }), 2);
  assert.equal(getCompareCurrentStep("frameworks", { ...fwInit, source: "nist-800-53", target: "csf-2" }), 2);
  assert.equal(getCompareCurrentStep("frameworks", { ...fwInit, source: "nist-800-53", target: "csf-2", compareRun: "true" }), 3);

  // 2. Item mapping mode
  const itemSteps = getCompareSteps("item-mapping");
  assert.equal(itemSteps.length, 3);
  assert.equal(itemSteps[0].id, "item");
  assert.equal(itemSteps[1].id, "target");
  assert.equal(itemSteps[2].id, "results");
  const itemInit = matrixState({ view: "matrix", ...activateCompareMode("item-mapping") });
  assert.equal(getCompareCurrentStep("item-mapping", itemInit), 1);
  assert.equal(getCompareCurrentStep("item-mapping", { ...itemInit, source: "nist-800-53" }), 1);
  assert.equal(getCompareCurrentStep("item-mapping", { ...itemInit, source: "nist-800-53", items: "AC-2" }), 2);
  assert.equal(getCompareCurrentStep("item-mapping", { ...itemInit, source: "nist-800-53", items: "AC-2", target: "csf-2", compareRun: "true" }), 3);
});


test("a stale explicit mapping source cannot be replaced by the single available source", () => {
  assert.deepEqual(resolveMappingSource(["real-source"], "missing-source"), { status: "invalid" });
  assert.deepEqual(resolveMappingSource(["real-source"], "real-source"), { status: "auto", value: "real-source" });
});

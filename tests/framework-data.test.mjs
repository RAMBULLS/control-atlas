import assert from "node:assert/strict";
import { MIN_REVIEWED_RULE_DISCUSSIONS } from "../scripts/fetch-fedramp-2026-rules.mjs";
import { recordResourcePreviews } from "../src/ui/lib/contextualResourceRecommendations.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test, { after, before } from "node:test";
import { gzipSync } from "node:zlib";
import { fedrampRecordPartition } from "../scripts/build-fedramp-2026-catalog.mjs";
import { RETIRED_RECORD_TYPES } from "../src/shared/record-acceptance.mjs";
import { parseCciXml } from "../tools/importers/cci-adapter.mjs";
import {
  parseOlirCsv,
  parseOlirExcel,
} from "../tools/relationship-builders/olir-adapter.mjs";
import { attachRegulationChecks, attachRetainedRefreshes, buildFrameworkData, cciClassificationLabel, lifecycleStatus, validateRecordPresentation } from "../scripts/build-framework-data.mjs";
import { readGeneratedCollection } from "../scripts/lib/generated-graph-artifacts.mjs";
import { evaluateTrunkReachability } from "../scripts/hierarchy-derivation.mjs";
import { atlasNeighborhoodShardId } from "../src/app/atlas-neighborhood.mjs";

const fixtureParent = resolve(".local/framework-data-fixtures");
mkdirSync(fixtureParent, { recursive: true });
const fixtureRoot = mkdtempSync(join(fixtureParent, "run-"));
assert.equal(dirname(fixtureRoot), fixtureParent);
const generatedDirectory = join(fixtureRoot, "data", "generated");
const sharedManifestPath = "data/generated/build-manifest.json";
const sharedManifest = readFileSync(sharedManifestPath);
const generated = (name) => readGeneratedCollection(fixtureRoot, name);
const sourceRegistry = JSON.parse(readFileSync("data/source-registry.json", "utf8"));
let buildResult;

before(() => {
  buildResult = buildFrameworkData({ generatedDirectory });
});

after(() => {
  try {
    assert.deepEqual(readFileSync(sharedManifestPath), sharedManifest, "fixture rebuild must preserve the shared generated manifest");
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("dated regulation checks require the correct publication and accepted file bytes", () => {
  const { sources } = generated("sources");
  for (const id of ["isoo-cui-regulation", "dod-cmmc-rule"]) {
    const entry = sourceRegistry.freshness.sources.find((row) => row.source_id === id);
    const artifact = sourceRegistry.artifacts.find((file) => file.publication_source_id === id);
    const receipt = entry.retrieval_evidence;
    const project = (file, evidence) => {
      const source = { last_checked: entry.last_checked };
      attachRegulationChecks({
        registry: { artifacts: [file], freshness: { sources: [{ ...entry, retrieval_evidence: evidence }] } },
        byId: new Map([[id, source]]),
      });
      assert.equal(source.last_checked, entry.last_checked);
      return source.metadata?.regulation_file_check;
    };
    assert.equal(project(artifact, null), undefined);
    // The accepted XML may change while the old, dated retrieval remains
    // in history. Check that the display follows the bytes, even then.
    assert.equal(receipt.scope, "pinned_edition_retrieval");
    assert.equal(receipt.requests.length, 1);
    const [request] = receipt.requests;
    const part = id === "isoo-cui-regulation" ? "2002" : "170";
    assert.equal(new URL(request.url).searchParams.get("part"), part);
    const matching = { ...artifact, artifact_url: request.url, byte_length: request.byte_length, sha256: request.sha256 };
    const expected = { edition: request.url.split("/full/")[1].split("/")[0], checked_on: entry.last_retrieval_checked };
    assert.deepEqual(project(matching, receipt), expected);
    assert.equal(project({ ...matching, publication_source_id: "other" }, receipt), undefined);
    assert.equal(project({ ...matching, byte_length: request.byte_length + 1 }, receipt), undefined);
    assert.equal(project({ ...matching, sha256: "sha256:" + (request.sha256.endsWith("a") ? "b" : "a").repeat(64) }, receipt), undefined);
    assert.equal(project({ ...matching, artifact_url: request.url + "0" }, receipt), undefined);
    assert.equal(project(matching, { ...receipt, requests: [{ ...request, http: 404 }] }), undefined);
    const unchanged = artifact.artifact_url === request.url && artifact.byte_length === request.byte_length && artifact.sha256 === request.sha256;
    assert.deepEqual(project(artifact, receipt), unchanged ? expected : undefined);
    assert.deepEqual(sources.find(source => source.id === id).metadata.regulation_file_check, unchanged ? expected : undefined);
  }
});

test("retained file checks follow their publication and clear on a recovered build", () => {
  const artifacts = ["one", "two"].map((id) => ({ id, publication_source_id: "pub" }));
  const build = (quarantine) => {
    const byId = new Map([["pub", { last_checked: "2026-12-03", metadata: { identity_kind: "publication" } }], ["other", {}]]);
    attachRetainedRefreshes({ registry: { artifacts, quarantine }, byId });
    assert.deepEqual(byId.get("other"), {});
    return byId.get("pub");
  };
  const hold = { disposition: "retained_last_good", reason: "internal error" };
  const current = build([
    { ...hold, id: "one", attempted_at: "2026-12-09T22:28:56Z" },
    { ...hold, id: "two", attempted_at: "2026-12-05T10:00:00Z" },
    { ...hold, id: "other", disposition: "resolved" },
  ]);
  assert.deepEqual(current, {
    last_checked: "2026-12-03",
    metadata: { identity_kind: "publication", retained_refresh: { attempted_on: "2026-12-09" } },
  });
  assert.deepEqual(build([{ ...hold, id: "pub" }]).metadata.retained_refresh, { attempted_on: null });
  assert.equal(build([]).metadata.retained_refresh, undefined);
  const { sources } = generated("sources");
  for (const file of sourceRegistry.quarantine || []) {
    const parent = sourceRegistry.artifacts.find((artifact) => artifact.id === file.id)?.publication_source_id;
    if (!parent || file.disposition !== "retained_last_good") continue;
    assert.ok(sources.find((source) => source.id === parent)?.metadata?.retained_refresh);
  }
});

test("record source files are complete exact projections and share the admitted neighborhood layout", () => {
  const bootstrap = JSON.parse(readFileSync(join(generatedDirectory, "catalog-bootstrap.json"), "utf8")).catalog_bootstrap;
  const manifest = JSON.parse(readFileSync(join(generatedDirectory, "atlas-neighborhood-manifest.json"), "utf8")).atlas_neighborhood_manifest;
  const { sources } = generated("sources");
  const recordBootstrap = generated("catalog-bootstrap-record").catalog_bootstrap;
  const directory = JSON.parse(readFileSync("data/generated/commons-search-index.json", "utf8"));
  const expected = { ...bootstrap, source_ids: Object.keys(bootstrap.source_records), record_source_delivery: "neighborhood-v1",
    record_resources: recordResourcePreviews(directory.documents) };
  delete expected.source_records;
  for (const key of ["comparison_pairs", "comparison_items", "comparison_baselines", "comparison_content", "mapping_sources"]) delete expected[key];
  assert.deepEqual(recordBootstrap, expected);
  assert.equal(bootstrap.atlas_neighborhood.shard_count, manifest.shard_count);
  assert.equal(bootstrap.atlas_neighborhood.hash_algorithm, manifest.hash_algorithm);
  assert.deepEqual(Object.keys(bootstrap.source_records).sort(), sources.map(source => source.id).sort());
  for (const source of sources) {
    const path = bootstrap.source_records[source.id];
    assert.equal(path, `source-records/${Buffer.from(source.id, "utf8").toString("base64url")}.json`);
    const projection = JSON.parse(readFileSync(join(generatedDirectory, path), "utf8"));
    assert.deepEqual(projection.sources, [source]);
  }
});

test("CCI adapter preserves official bridge requirements and references", () => {
  const result = parseCciXml(
    readFileSync("tests/fixtures/cci/sample.xml", "utf8"),
  );
  assert.equal(result.records[0].id, "CCI-000015");
  assert.deepEqual(
    result.relationships.map((item) => item.target_id),
    ["AC-2.1"],
  );
  assert.ok(
    result.relationships.every(
      (item) => item.evidence_source === "disa-cci-nist-references",
    ),
  );
});

test("CCI classification is publisher-native and rejects unknown values", () => {
  assert.equal(cciClassificationLabel("policy"), "Policy");
  assert.equal(cciClassificationLabel("technical"), "Technical");
  assert.equal(
    cciClassificationLabel("policy,technical"),
    "Policy and Technical",
  );
  assert.throws(
    () => cciClassificationLabel("operational"),
    /Unsupported DISA CCI classification/,
  );
});

test("generated CCI records retain DISA classification and referenced NIST categories", () => {
  const nodes = generated("nodes").nodes;
  const expected = new Map([
    ["disa-cci:CCI-000001", "Policy"],
    ["disa-cci:CCI-000015", "Technical"],
    ["disa-cci:CCI-000099", "Policy and Technical"],
  ]);
  for (const [id, classification] of expected) {
    const node = nodes.find((entry) => entry.id === id);
    assert.equal(node?.metadata?.family, classification, id);
    assert.equal(node?.metadata?.classification_provenance, "publisher", id);
    assert.ok(node?.metadata?.description?.trim(), `${id} missing publisher text`);
    assert.ok(
      node?.metadata?.related_categories?.some(
        (category) =>
          category.code === "AC" &&
          category.label === "Access Control" &&
          category.provenance === "referenced",
      ),
      `${id} missing referenced Access Control category`,
    );
  }
});

test("every public record has an approved presentation profile and required source text", () => {
  assert.doesNotThrow(() => validateRecordPresentation(generated("nodes").nodes));
});

test("FedRAMP runtime preserves every rule discussion and optional publisher list", () => {
  const catalog = JSON.parse(readFileSync("data/fedramp-2026-catalog.json", "utf8"));
  const byId = new Map(generated("nodes").nodes.map((node) => [node.id, node]));
  const { current } = fedrampRecordPartition(catalog);
  const discussions = current.filter(record => record.type === "rule" && record.discussion);
  assert.ok(discussions.length >= MIN_REVIEWED_RULE_DISCUSSIONS, "retain the reviewed discussion inventory");
  for (const record of catalog.records.filter((entry) => entry.type === "rule")) {
    const node = byId.get(`fedramp-2026:${record.id}`);
    assert.ok(node, record.id);
    // The established runtime compaction omits null metadata fields.
    assert.equal(node.metadata.discussion, record.metadata?.discussion || record.discussion || undefined, record.id);
    assert.deepEqual(node.metadata.following_information_bullets, record.metadata?.following_information_bullets, record.id);
    assert.equal(node.metadata.source_locator, record.source.locator, record.id);
    assert.equal(node.metadata.benchmark_version, record.source.version, record.id);
    assert.equal(node.metadata.benchmark_status_date, record.source.snapshot_date, record.id);
  }
  // Catalogs that already use metadata.discussion keep that source and precedence.
  const controls = JSON.parse(readFileSync("data/controls-800-53.json", "utf8")).records;
  for (const record of controls) {
    const node = byId.get(`nist-800-53:${record.id}`);
    if (node) assert.equal(node.metadata.discussion, record.metadata?.discussion || undefined, record.id);
  }
});

test("NIST Mobile uses publisher fields instead of adapter-generated threat prose", () => {
  const record = generated("nodes").nodes.find(
    (node) => node.id === "nist-mobile-threats:APP-0",
  );
  assert.ok(record, "APP-0 must remain in the Mobile Threat Catalogue");
  assert.equal(record.metadata.description, "");
  assert.equal(record.metadata.title, "Eavesdropping on Unencrypted App Traffic");
  assert.ok(record.metadata.countermeasures.length > 0);
});

test("NIST Mobile title-only records disclose publisher field availability instead of rendering empty", () => {
  const record = generated("nodes").nodes.find((node) => node.id === "nist-mobile-threats:CEL-10");
  assert.ok(record);
  assert.equal(record.metadata.description, "");
  assert.match(record.metadata.publisher_field_availability, /publishes a title/i);
  assert.equal(
    record.metadata.title,
    "Use of weaker, nonstandard handset authentication mechanism for consumer-grade femtocells",
  );
});

test("OLIR adapter preserves source and target identifiers", () => {
  const relationships = parseOlirCsv(
    readFileSync("tests/fixtures/olir/sample-crosswalk.csv", "utf8"),
  );
  assert.equal(relationships[0].source_id, "nist-800-53:AC-2");
  assert.equal(relationships[0].target_id, "csf-2:PR.AA-01");
});

test("OLIR adapter parses workbook rows from official-style crosswalk sheets", async () => {
  const buffer = readFileSync("tests/fixtures/olir/sample-crosswalk.xlsx");
  const relationships = await parseOlirExcel(buffer);
  assert.equal(relationships.length, 1);
  assert.equal(relationships[0].source_id, "AC-2");
  assert.equal(relationships[0].target_id, "PR.AA-01");
  assert.match(relationships[0].why, /Sample comment/);
});

test("federal graph build emits graph contract counts", () => {
  assert.ok(buildResult.sources >= 51);
  assert.ok(buildResult.nodes > 9000);
  assert.ok(buildResult.edges > 12000);
  assert.ok(buildResult.evidence >= buildResult.edges);
  assert.equal(buildResult.findings, 0);
});

test("authority nodes and issued-under relationships emit outside canonical organizes", () => {
  const nodes = generated("nodes").nodes;
  const edges = generated("edges").edges;
  const authorityNodes = nodes.filter((node) =>
    ["statute", "regulation", "policy_directive"].includes(node.node_type),
  );
  const authority = JSON.parse(readFileSync("data/curated/authority-spine.json", "utf8"));
  assert.deepEqual(authorityNodes.map(node => [node.id, node.node_type, node.source_id]).sort(),
    authority.instruments.map(item => [item.id, item.node_type, item.source_id]).sort());
  const issuedUnder = edges.filter(
    (edge) => edge.relationship_type === "issued_under",
  );
  const requiredPairs = [
    ...authority.instruments.filter(item => item.parent).map(item => [item.id, item.parent]),
    ...authority.publications.flatMap(item =>
      [item.primary_authority, ...item.also_required_by].filter(Boolean).map(id => [`${item.catalog_id}:CATALOG`, id])),
  ];
  assert.deepEqual(issuedUnder.map(edge => [edge.source_node_id, edge.target_node_id]).sort(), requiredPairs.sort());
  assert.ok(
    issuedUnder.every(
      (edge) =>
        edge.relationship_class === "organizing" &&
        Array.isArray(edge.source_refs) &&
        edge.source_refs.length > 0,
    ),
  );
  assert.equal(
    edges.filter(
      (edge) =>
        edge.relationship_type === "organizes" &&
        (edge.source_node_id.startsWith("authority:") ||
          edge.target_node_id.startsWith("authority:")),
    ).length,
    0,
  );
  const incomingOrganizes = new Map();
  for (const edge of edges.filter(
    (entry) => entry.relationship_type === "organizes",
  )) {
    incomingOrganizes.set(
      edge.target_node_id,
      (incomingOrganizes.get(edge.target_node_id) || 0) + 1,
    );
  }
  assert.ok([...incomingOrganizes.values()].every((count) => count === 1));
});

test("runtime Atlas spine carries full L0-L3 structure and L4 summaries", () => {
  const artifact = generated("atlas-spine");
  const entries = artifact.atlas_spine.entries;
  assert.ok(entries.length > 0);
  for (const entry of entries) {
    for (const field of [
      "id",
      "node_type",
      "label",
      "blurb",
      "parent_id",
      "child_count",
      "descendant_record_count",
    ]) {
      assert.ok(field in entry, `${entry.id} missing ${field}`);
    }
  }
  const catalogEntries = entries.filter((entry) => entry.node_type === "catalog");
  const tree = JSON.parse(readFileSync("data/curated/tree-spine.json", "utf8"));
  const areas = new Map([...Object.entries(tree.catalogLimbs), ...tree.syntheticCatalogs.map(row => [row.catalog_id, row.limb])]);
  const registered = sourceRegistry.catalog_source_bundles.map(bundle => bundle.catalog_id).sort();
  assert.deepEqual(catalogEntries.map(entry => entry.id).sort(), registered.map(id => `${id}:CATALOG`).sort());
  for (const entry of catalogEntries) assert.equal(entry.area_id, areas.get(entry.id.split(":")[0]), entry.id);
  const publicationsByArea = new Map();
  for (const entry of catalogEntries) {
    publicationsByArea.set(
      entry.area_id,
      (publicationsByArea.get(entry.area_id) || 0) + 1,
    );
    assert.equal(typeof entry.mandate, "string");
    assert.ok("primary_authority" in entry);
    assert.ok(Array.isArray(entry.also_required_by));
    assert.ok(entry.publication_type);
    assert.ok(entry.mandate_note);
  }
  assert.ok(publicationsByArea.has("atlas:LIMB-COMPLIANCE"));
  assert.ok(catalogEntries.some(entry => entry.id === "cisa-cpg:CATALOG"), "The admitted CISA goals remain an actual publication");
  assert.ok(publicationsByArea.has("atlas:LIMB-GOVERNANCE"));
  assert.ok(publicationsByArea.has("atlas:LIMB-IMPLEMENTATION"));
  assert.ok((publicationsByArea.get("atlas:LIMB-RISK") || 0) > 0);
  assert.ok((publicationsByArea.get("atlas:LIMB-ASSESSMENT") || 0) > 0);
  const assessmentCatalog = catalogEntries.find(
    (entry) => entry.id === "nist-800-53a:CATALOG",
  );
  assert.ok(assessmentCatalog.child_count > 0);
  const assessmentFamilies = entries.filter(
    (entry) =>
      entry.parent_id === assessmentCatalog.id && entry.node_type === "family",
  );
  assert.equal(assessmentFamilies.length, assessmentCatalog.child_count);
  assert.ok(assessmentFamilies.every((entry) => entry.child_count > 0));
  assert.ok(
    entries.some(
      (entry) => entry.child_count !== entry.descendant_record_count,
    ),
    "child_count and descendant_record_count must remain distinct measures",
  );
  const buildManifest = generated("build-manifest");
  assert.ok(buildManifest.build_manifest.runtime_artifacts.includes("atlas-spine.json"));
  const catalogBootstrap = generated("catalog-bootstrap").catalog_bootstrap.catalogs;
  for (const catalog of catalogEntries) {
    const catalogId = catalog.id.slice(0, -":CATALOG".length);
    assert.equal(
      catalog.descendant_record_count,
      catalogBootstrap.find((entry) => entry.id === catalogId)?.leaf_record_count,
      `${catalogId} Atlas and bootstrap record counts must reconcile`,
    );
  }
});

test("catalog bootstrap reports actual cross-catalog mapping coverage", () => {
  const catalogs = generated("catalog-bootstrap").catalog_bootstrap.catalogs;
  for (const catalog of catalogs) {
    assert.equal(
      typeof catalog.cross_catalog_connected_count,
      "number",
      `${catalog.id} missing cross_catalog_connected_count`,
    );
    assert.ok(catalog.cross_catalog_connected_count >= 0);
    assert.ok(catalog.cross_catalog_connected_count <= catalog.node_count);
  }
  const expected = new Map([
    ["nist-ai-rmf", 0],
    ["nist-ssdf", 0],
    ["dod-rai", 0],
    ["nist-800-172", 0],
    ["cui-policy", 0],
  ]);
  for (const [catalogId, count] of expected) {
    assert.equal(
      catalogs.find((catalog) => catalog.id === catalogId)
        ?.cross_catalog_connected_count,
      count,
    );
  }
});

test("issue 10 graph build emits FIPS, RMF, family, and 800-53B context for AC-2", () => {
  const nodes = generated("nodes").nodes;
  const edges = generated("edges").edges;

  const nodeIds = new Set(nodes.map((node) => node.id));
  assert.ok(nodeIds.has("fips-199:FIPS-199-MODERATE"));
  assert.ok(nodeIds.has("fips-200:AC"));
  assert.ok(nodeIds.has("nist-800-37:RMF-SELECT"));
  assert.ok(nodeIds.has("nist-800-53b:MODERATE"));
  assert.ok(nodeIds.has("nist-800-53:FAMILY-AC"));

  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "nist-800-53b:MODERATE" &&
        edge.target_node_id === "nist-800-53:AC-2" &&
        edge.relationship_type === "selects" &&
        edge.relationship_class === "applicability",
    ),
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "fips-199:FIPS-199-MODERATE" &&
        edge.target_node_id === "nist-800-53b:MODERATE" &&
        edge.relationship_type === "selects",
    ),
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "fips-200:AC" &&
        edge.target_node_id === "nist-800-53:FAMILY-AC" &&
        edge.relationship_type === "references",
    ),
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "nist-800-37:RMF-SELECT" &&
        edge.target_node_id === "nist-800-53b:MODERATE" &&
        edge.relationship_type === "selects",
    ),
  );
});

test("issue 11 graph build emits assessment context and governance artifacts for AC-2", () => {
  const sources = generated("sources").sources;
  const nodes = generated("nodes").nodes;
  const edges = generated("edges").edges;
  const evidence = generated("evidence").evidence;
  const buildManifest = generated("build-manifest");
  const sourceManifests = generated("source-manifests");
  const diffSummary = generated("graph-diff-summary");

  assert.ok(
    sources.some(
      (source) => source.id === "nist-800-53a-assessment-procedures",
    ),
  );
  const assessmentNode = nodes.find((node) => node.id === "nist-800-53a:AC-2");
  assert.ok(assessmentNode, "missing AC-2 assessment node");
  assert.equal(assessmentNode.node_type, "assessment_procedure");
  assert.ok(Array.isArray(assessmentNode.metadata.assessment_methods));
  assert.ok(Array.isArray(assessmentNode.metadata.assessment_objectives));
  assert.ok(Array.isArray(assessmentNode.metadata.assessment_objects));
  assert.match(
    assessmentNode.metadata.procedure_text,
    /account managers are assigned/i,
  );

  const assessmentEdge = edges.find(
    (edge) =>
      edge.source_node_id === "nist-800-53a:AC-2" &&
      edge.target_node_id === "nist-800-53:AC-2" &&
      edge.relationship_type === "assesses",
  );
  assert.ok(assessmentEdge, "missing AC-2 assesses edge");
  // build-framework-data.mjs omits evidence_ids when it's the mechanical
  // `evidence:<edge-id-suffix>` pattern — derive it back for this check.
  const assessmentEvidenceIds = assessmentEdge.evidence_ids !== undefined
    ? assessmentEdge.evidence_ids
    : [`evidence:${assessmentEdge.id.slice("edge:".length)}`];
  assert.ok(
    evidence.some((entry) => assessmentEvidenceIds.includes(entry.id)),
  );

  assert.ok(existsSync(join(generatedDirectory, "build-manifest.json")));
  assert.ok(existsSync(join(generatedDirectory, "source-manifests.json")));
  assert.ok(existsSync(join(generatedDirectory, "graph-diff-summary.json")));
  assert.ok(
    buildManifest.build_manifest.runtime_artifacts.includes(
      "graph-health.json",
    ),
  );
  assert.ok(
    buildManifest.build_manifest.governance_artifacts.includes(
      "build-manifest.json",
    ),
  );
  assert.ok(
    sourceManifests.source_manifests.some(
      (entry) => entry.source_id === "nist-800-53a-assessment-procedures",
    ),
  );
  const oscalSource = sources.find((source) => source.id === "nist-oscal");
  const oscalFreshness = sourceRegistry.freshness.sources.find(
    (entry) => entry.source_id === "nist-oscal",
  );
  assert.equal(oscalSource.sync_model, "auto_synced");
  assert.equal(oscalSource.last_checked, oscalFreshness.last_checked);
  assert.equal(oscalSource.stale_after_days, 45);
  const oscalManifest = sourceManifests.source_manifests.find(
    (entry) => entry.source_id === "nist-oscal",
  );
  assert.equal(oscalManifest.sync_model, "auto_synced");
  assert.equal(oscalManifest.last_checked, oscalFreshness.last_checked);
  assert.equal(oscalManifest.stale_after_days, 45);
  assert.equal(diffSummary.graph_diff_summary.kind, "graph_diff_summary");
});

test("issue 12 graph build emits Release 2 program context without a synthetic revision bridge", () => {
  const sources = generated("sources").sources;
  const nodes = generated("nodes").nodes;
  const edges = generated("edges").edges;

  const sourceIds = new Set(sources.map((source) => source.id));
  const nodeIds = new Set(nodes.map((node) => node.id));

  for (const id of [
    "nist-800-171-rev2",
    "nist-800-172-rev3",
    "isoo-cui-regulation",
    "nara-cui-registry",
  ]) {
    assert.ok(sourceIds.has(id), `missing source ${id}`);
  }

  for (const id of [
    "nist-800-171-rev2:3.1.1",
    "nist-800-171-rev2:CATALOG",
    "nist-800-171:CATALOG",
    "nist-800-172:3.1.1E",
    "nist-800-172:CATALOG",
    "cui-policy:CUI-PROGRAM",
    "cui-policy:CUI-BASIC",
    "cui-policy:CUI-SPECIFIED",
  ]) {
    assert.ok(nodeIds.has(id), `missing node ${id}`);
  }

  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "fedramp-rev5:MODERATE" &&
        edge.target_node_id === "nist-800-53:AC-2" &&
        edge.relationship_type === "selects" &&
        edge.relationship_class === "applicability",
    ),
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "cmmc-2:LEVEL-2" &&
        edge.target_node_id === "nist-800-171-rev2:3.1.1" &&
        edge.relationship_type === "requires" && edge.relationship_class === "applicability",
    ),
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "cmmc-2:LEVEL-3" &&
        edge.target_node_id === "nist-800-171-rev2:3.1.1" &&
        edge.relationship_type === "requires" && edge.relationship_class === "applicability",
    ),
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "cmmc-2:LEVEL-3" &&
        edge.target_node_id === "cmmc-2:AC.L3-3.1.2e" &&
        edge.relationship_type === "requires",
    ),
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "nist-800-171-rev2:CATALOG" &&
        edge.target_node_id === "cui-policy:CUI-BASIC" &&
        edge.relationship_type === "protects" && edge.relationship_class === "applicability",
    ),
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "nist-800-172:CATALOG" &&
        edge.target_node_id === "cui-policy:CUI-PROGRAM" &&
        edge.relationship_type === "supports" && edge.relationship_class === "applicability",
    ),
  );
  assert.ok(
    !edges.some(
      (edge) =>
        edge.source_node_id === "cmmc-2:LEVEL-2" &&
        edge.target_node_id.startsWith("nist-800-171:") &&
        edge.relationship_type === "requires",
    ),
  );
  assert.ok(
    !edges.some(
      (edge) =>
        edge.source_node_id === "cmmc-2:LEVEL-2" &&
        edge.target_node_id === "nist-800-53:AC-2",
    ),
  );
});

test("epic 2 graph build emits DISA STIG and SRG nodes plus official CCI references", () => {
  const sources = generated("sources").sources;
  const nodes = generated("nodes").nodes;
  const edges = generated("edges").edges;

  const sourceIds = new Set(sources.map((source) => source.id));
  const nodeIds = new Set(nodes.map((node) => node.id));

  for (const id of [
    "disa-stig-library",
    "disa-srg-library",
    "disa-stig-srg-cci-references",
  ]) {
    assert.ok(sourceIds.has(id), `missing source ${id}`);
  }

  const stigNodes = nodes.filter((node) => node.id.startsWith("disa-stig:"));
  const srgNodes = nodes.filter((node) => node.id.startsWith("disa-srg:"));
  assert.ok(stigNodes.length > 0, "expected at least one disa-stig node");
  assert.ok(srgNodes.length > 0, "expected at least one disa-srg node");

  const stigCciEdge = edges.find(
    (edge) =>
      edge.source_node_id.startsWith("disa-stig:") &&
      edge.target_node_id.startsWith("disa-cci:") &&
      edge.relationship_type === "references",
  );
  assert.ok(
    stigCciEdge,
    "expected at least one disa-stig -> disa-cci references edge",
  );

  const srgCciEdge = edges.find(
    (edge) =>
      edge.source_node_id.startsWith("disa-srg:") &&
      edge.target_node_id.startsWith("disa-cci:") &&
      edge.relationship_type === "references",
  );
  assert.ok(
    srgCciEdge,
    "expected at least one disa-srg -> disa-cci references edge",
  );

  assert.ok(
    !edges.some(
      (edge) =>
        edge.source_node_id.startsWith("disa-stig:") &&
        edge.target_node_id === "nist-800-53:AC-2",
    ),
  );
});

test("epic 2 graph build emits a complete bounded library search artifact", () => {
  const artifact = generated("library-search");
  const edges = generated("edges").edges;
  const nodes = generated("nodes").nodes;
  const structuralTypes = new Set([
    "benchmark",
    "catalog",
    "category",
    "family",
    "function",
    "group",
    "limb",
    "policy_directive",
    "regulation",
    "statute",
    "tactic",
    "trunk",
  ]);
  // Retired record types (issue 279) stay in the graph but are not search records.
  const isSearchable = (type) => !structuralTypes.has(type) && !RETIRED_RECORD_TYPES.has(type);
  // The approved transition preserves the old URLs in the graph. Use
  // independently checked publisher identities to exclude only that history.
  const fedramp = JSON.parse(readFileSync("data/fedramp-2026-catalog.json", "utf8"));
  const history = new Set(fedrampRecordPartition(fedramp).historical.map(row => "fedramp-2026:" + row.id));
  const records = nodes.filter(node => isSearchable(node.node_type));
  const historical = records.filter(node => node.metadata?.catalog_id === "fedramp-2026" && node.lifecycle_status === "historical");
  assert.deepEqual(historical.map(node => node.id).sort(), [...history].sort());
  const publicRecordIds = records.filter(node => !history.has(node.id)).map(node => node.id).sort();
  const publicRecordCount = publicRecordIds.length;

  assert.equal(artifact.schema_version, "1.0");
  assert.equal(artifact.library_search.document_count, publicRecordCount);
  assert.deepEqual(artifact.library_search.documents.map(row => row.id).sort(), publicRecordIds);
  assert.ok(Array.isArray(artifact.library_search.documents));
  assert.ok(
    artifact.library_search.documents.every(
      (document) => isSearchable(document.object_type),
    ),
    "Library search must contain publisher records, not synthetic grouping nodes",
  );
  assert.ok(
    artifact.library_search.documents.every(
      (document) => !/^(?:Catalog summary for|Assessment procedures for)\b/i.test(document.official_text_preview || ""),
    ),
    "Library previews must come from publisher text, never generated filler",
  );
  assert.equal(
    artifact.library_search.serialized_index,
    undefined,
    "the complete document register is the search owner; a duplicate serialized index must not block startup",
  );
  assert.equal(
    existsSync(join(generatedDirectory, "library-search")),
    true,
    "full search records are delivered through bounded runtime shards",
  );
  const indexedSearchPath = join(generatedDirectory, "library-search-index.json");
  assert.equal(
    existsSync(indexedSearchPath),
    true,
    "the interactive search route has a result-only columnar index",
  );
  const indexedSearchArtifact = JSON.parse(readFileSync(indexedSearchPath, "utf8"));
  const indexedSearch = indexedSearchArtifact.library_search_index;
  assert.equal(indexedSearch.format, "columns-v1");
  assert.equal(indexedSearch.document_count, publicRecordCount);
  assert.equal(indexedSearch.columns.length, 0, "the manifest must not duplicate index columns");
  assert.equal(indexedSearchArtifact.sharded_collection.record_count, publicRecordCount);
  assert.equal(
    existsSync(join(generatedDirectory, "library-search-manifest.json")),
    false,
    "the shard scheduler manifest must not survive the global-index migration",
  );

  const ac2 = artifact.library_search.documents.find(
    (entry) => entry.id === "nist-800-53:AC-2",
  );
  assert.ok(ac2, "missing AC-2 library document");
  assert.equal(ac2.object_type, "control");
  assert.equal(ac2.source_id, "nist-800-53");
  assert.equal(
    ac2.source_name,
    "SP 800-53 Rev. 5",
    "library documents must carry a resolved source name so search-phase result cards can render it before sources.json loads",
  );
  assert.equal(
    ac2.publisher_name,
    "NIST",
    "every search document must carry the official publisher before sources.json loads",
  );
  assert.equal(
    ac2.published_connection_count,
    edges.filter((edge) =>
      edge.publication_status === "published" &&
      (edge.source_node_id === ac2.id || edge.target_node_id === ac2.id),
    ).length,
    "the search artifact must preserve the neighborhood's total published connection count",
  );
  const ac2Neighborhood = JSON.parse(readFileSync(
    join(generatedDirectory, "atlas-neighborhood", `${atlasNeighborhoodShardId(ac2.id)}.json`),
    "utf8",
  )).atlas_neighborhood_shard.records[ac2.id];
  assert.equal(
    ac2.published_connection_count,
    ac2Neighborhood.published_connection_count,
    "search and record-detail artifacts must keep the same total published connection count",
  );
  assert.equal(
    ac2.published_cross_catalog_connection_count,
    edges.filter((edge) => {
      if (
        edge.publication_status !== "published" ||
        !edge.relationship_type ||
        !edge.provenance_class
      ) return false;
      const counterpartId = edge.source_node_id === ac2.id
        ? edge.target_node_id
        : edge.target_node_id === ac2.id
          ? edge.source_node_id
          : "";
      if (!counterpartId) return false;
      const counterpart = nodes.find((node) => node.id === counterpartId);
      return Boolean(
        counterpart?.metadata?.catalog_id &&
        counterpart.metadata.catalog_id !== ac2.catalog_id,
      );
    }).length,
    "the search artifact must separately count only published cross-catalog mappings",
  );
  assert.equal(ac2.source_class, "federal_published");
  assert.equal(ac2.control_family, "Access Control");
  assert.ok(
    ac2.published_connection_catalog_count > 0,
    "search results with mappings must identify how many publications they connect to",
  );
  assert.equal(
    ac2.description_available,
    true,
    "search must disclose when published record text is available",
  );
  const officialDescription = nodes
    .find((entry) => entry.id === ac2.id)
    .metadata.description.replace(/\s+/g, " ")
    .trim();
  assert.ok(
    ac2.official_text_preview.length >= 120 &&
      ac2.official_text_preview.length <= 181,
    "search must carry a bounded excerpt of the official text",
  );
  assert.ok(
    officialDescription.startsWith(ac2.official_text_preview.replace(/…$/, "")),
    "the preview must be copied from the official record text",
  );
  assert.equal(
    ac2.description,
    undefined,
    "full published text belongs to the record payload, not the search bootstrap",
  );
  assert.equal(ac2.plain_language_summary, undefined);
  assert.ok(
    artifact.library_search.facets.publishers.includes("NIST"),
    "publisher must be available as a search facet",
  );
});

test("zero-padded OLIR mapping endpoints resolve to catalog nodes", () => {
  const edges = generated("edges").edges;
  const findings = generated("graph-health").findings;

  // maps/800-53-to-csf.json writes "AC-01"/"CM-07(02)"; ingested nodes use
  // "AC-1"/"CM-7.2". The build must normalize the notation, not block the
  // relationship.
  assert.ok(
    edges.some(
      (edge) =>
        edge.id.startsWith("edge:800-53-to-csf:") &&
        edge.source_node_id === "nist-800-53:AC-1" &&
        edge.target_node_id.startsWith("csf-2:"),
    ),
    "expected zero-padded AC-01 CSF mapping to resolve to nist-800-53:AC-1",
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.id.startsWith("edge:800-53-to-csf:") &&
        edge.source_node_id === "nist-800-53:CM-7.2",
    ),
    "expected paren enhancement CM-07(02) to resolve to nist-800-53:CM-7.2",
  );

  // Notation and publisher-native grouping IDs must both resolve. The OLIR
  // source includes bare 800-53 family IDs (CP/IR/PT) and CSF category IDs
  // (RC.RP/RS.MA); these map to genuine grouping nodes, not fabricated leaves.
  const blocked = findings.filter(
    (finding) => finding.finding_type === "blocked_relationship",
  );
  const p171Blocked = blocked.filter((finding) =>
    finding.subject_id.startsWith("800-53-to-800-171:"),
  );
  assert.equal(
    p171Blocked.length,
    0,
    "every SP 800-171 OLIR mapping was blocked only by control ID notation and must now resolve",
  );
  const csfBlocked = blocked.filter((finding) =>
    finding.subject_id.startsWith("800-53-to-csf:"),
  );
  assert.equal(
    csfBlocked.length,
    0,
    "every CSF OLIR endpoint must resolve to its leaf or publisher-native grouping node",
  );
  for (const [sourceNodeId, targetNodeId] of [
    ["nist-800-53:FAMILY-CP", "csf-2:PR.IR-03"],
    ["nist-800-53:FAMILY-IR", "csf-2:PR.IR-03"],
    ["nist-800-53:FAMILY-PT", "csf-2:GV.OC-03"],
    ["nist-800-53:CP-4", "csf-2:CATEGORY-RC.RP"],
    ["nist-800-53:CP-10", "csf-2:CATEGORY-RC.RP"],
    ["nist-800-53:IR-4", "csf-2:CATEGORY-RS.MA"],
    ["nist-800-53:IR-7", "csf-2:CATEGORY-RS.MA"],
    ["nist-800-53:IR-8", "csf-2:CATEGORY-RS.MA"],
    ["nist-800-53:IR-9", "csf-2:CATEGORY-RS.MA"],
  ]) {
    // spec §5: OLIR relationship models (Concept Crosswalk, Set Theory,
    // Supportive, Derived Relationship Mapping) are preserved as their real
    // type, not flattened to the generic "maps_to".
    assert.ok(
      edges.some(
        (edge) =>
          edge.source_node_id === sourceNodeId &&
          edge.target_node_id === targetNodeId &&
          edge.relationship_type !== "maps_to" &&
          edge.mapping_model === "correlation",
      ),
      `missing official OLIR grouping mapping ${sourceNodeId} -> ${targetNodeId}`,
    );
  }
});

test("complete library search bootstrap stays within its compressed transfer budget", () => {
  const artifactPath = join(generatedDirectory, "library-search.json");
  const compressedBytes = gzipSync(readFileSync(artifactPath), {
    level: 9,
  }).byteLength;

  assert.ok(
    compressedBytes <= 750_000,
    `complete search artifact exceeds 750 KB compressed: ${compressedBytes}`,
  );
});

test("dod-zt graph build emits pillars, capabilities, and overlay crosswalk edges", () => {
  const sources = generated("sources").sources;
  const nodes = generated("nodes").nodes;
  const edges = generated("edges").edges;

  const sourceIds = new Set(sources.map((source) => source.id));
  for (const id of [
    "dod-zt-reference-architecture-v2",
    "dod-zt-strategy",
    "dod-zt-overlays-2024",
    "dod-zt-capabilities",
    "dod-zt-execution-roadmap",
  ]) {
    assert.ok(sourceIds.has(id), `missing source ${id}`);
  }

  const nodeIds = new Set(nodes.map((node) => node.id));
  assert.ok(nodeIds.has("dod-zt:CATALOG"));
  assert.ok(nodeIds.has("dod-zt:TENET-1"));
  assert.ok(nodeIds.has("dod-zt:PILLAR-1"));
  const capabilityEdges = edges.filter((edge) =>
    edge.relationship_type === "contains" &&
    edge.source_node_id.startsWith("dod-zt:PILLAR-") &&
    edge.target_node_id.startsWith("dod-zt:CAP-"));
  const expectedPillars = ["1", "2", "4", "5", "3", "7", "6"];
  assert.equal(new Set(capabilityEdges.map((edge) => edge.target_node_id)).size, 45);
  for (const edge of capabilityEdges) {
    const group = Number(edge.target_node_id.split("-").at(-2));
    assert.equal(edge.source_node_id, `dod-zt:PILLAR-${expectedPillars[group - 1]}`, edge.target_node_id);
  }
  assert.ok(nodeIds.has("dod-zt:CAP-1-1"));
  assert.ok(nodeIds.has("dod-zt:ACT-1-1-1"));

  const ztNodes = nodes.filter(
    (node) => node.metadata?.catalog_id === "dod-zt",
  );
  assert.ok(
    ztNodes.filter((node) => node.node_type === "zt_tenet").length >= 5,
  );
  assert.ok(
    ztNodes.filter((node) => node.node_type === "zt_pillar").length >= 7,
  );
  assert.ok(
    ztNodes.filter((node) => node.node_type === "zt_capability").length >= 40,
  );

  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "dod-zt:PILLAR-1" &&
        edge.target_node_id === "dod-zt:CAP-1-1" &&
        edge.relationship_type === "contains" &&
        edge.relationship_class === "structural",
    ),
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "nist-800-53:AC-2" &&
        edge.target_node_id.startsWith("dod-zt:CAP-") &&
        edge.relationship_type === "supports",
    ),
  );
  assert.ok(
    edges.some(
      (edge) =>
        edge.source_node_id === "dod-zt:DOC-OVERLAYS" &&
        edge.target_node_id === "dod-zt:DOC-RA" &&
        edge.relationship_type === "references",
    ),
  );

  const overlayIds = [
    "APP",
    "AUTO",
    "DATA",
    "DEVICE",
    "ENABLER",
    "NET",
    "USER",
    "VIS",
  ].map((suffix) => `dod-zt:OVERLAY-${suffix}`);
  const residualOverlayEdges = edges.filter(
    (edge) =>
      edge.source_node_id === "dod-zt:CATALOG" &&
      overlayIds.includes(edge.target_node_id) &&
      edge.relationship_type === "contains" &&
      edge.relationship_class === "structural",
  );
  assert.equal(residualOverlayEdges.length, 0);
  assert.ok(overlayIds.every((id) => !nodeIds.has(id)), "overlay appendices must not survive as empty structural records");

  const reachability = evaluateTrunkReachability(nodes, edges, "atlas:TRUNK");
  assert.deepEqual(reachability.undirectedOrphans, []);
  assert.deepEqual(reachability.canonicalOrphans, []);
  assert.equal(
    reachability.eligibleNodeCount + reachability.exemptAuthorityNodeCount,
    reachability.totalNodeCount,
  );
  assert.equal(reachability.undirected.size, reachability.eligibleNodeCount);
  assert.equal(reachability.canonical.size, reachability.eligibleNodeCount);
});

test("lifecycleStatus maps withdrawn and deprecated record statuses to node lifecycle_status", () => {
  assert.equal(lifecycleStatus({ status: "withdrawn" }), "withdrawn");
  assert.equal(lifecycleStatus({ status: "deprecated" }), "deprecated");
  assert.equal(lifecycleStatus({ status: undefined }), "active");
  assert.equal(lifecycleStatus({}), "active");
});

test("graph build derives structural control-enhancement edges with derived confidence", () => {
  const nodes = generated("nodes").nodes;
  const edges = generated("edges").edges;

  const enhancementNode = nodes.find(
    (node) => node.id === "nist-800-53:AC-2.1",
  );
  assert.ok(enhancementNode, "expected AC-2.1 node to exist");
  assert.equal(enhancementNode.node_type, "control_enhancement");

  const enhancementEdge = edges.find(
    (edge) =>
      edge.source_node_id === "nist-800-53:AC-2" &&
      edge.target_node_id === "nist-800-53:AC-2.1" &&
      edge.relationship_type === "contains" &&
      edge.relationship_class === "structural",
  );
  assert.ok(enhancementEdge, "expected AC-2 -> AC-2.1 structural edge");
  assert.equal(enhancementEdge.confidence, "derived");
  assert.match(enhancementEdge.rationale, /control enhancement of AC-2/);

  // Family-membership edges are structural ID-parsing, the same kind of
  // derivation as enhancement membership above, so they carry the same
  // 'derived' confidence rather than being rubber-stamped 'direct' (CATL-23).
  const familyEdge = edges.find(
    (edge) =>
      edge.source_node_id === "nist-800-53:FAMILY-AC" &&
      edge.target_node_id === "nist-800-53:AC-2" &&
      edge.relationship_type === "contains" &&
      edge.relationship_class === "structural",
  );
  assert.ok(familyEdge);
  assert.equal(familyEdge.confidence, "derived");

  // No duplicate enhancement edges after two consecutive builds.
  const edgesAfterRebuild = generated("edges").edges;
  const enhancementEdgeCount = edgesAfterRebuild.filter(
    (edge) =>
      edge.source_node_id === "nist-800-53:AC-2" &&
      edge.target_node_id === "nist-800-53:AC-2.1" &&
      edge.relationship_type === "contains" &&
      edge.relationship_class === "structural",
  ).length;
  assert.equal(
    enhancementEdgeCount,
    1,
    "expected exactly one AC-2 -> AC-2.1 structural edge, no duplicates",
  );
});

test("graph build removes the retired curated translation path", () => {
  assert.equal(existsSync("data/curated/plain-language/controls-800-53.json"), false);
  const nodes = generated("nodes").nodes;
  assert.ok(nodes.every((node) => node.plain_language_summary === undefined && node.metadata?.plain_action === undefined));
});

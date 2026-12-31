import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { comparisonFields, projectComparisonRecord } from "../src/shared/content-comparison.mjs";
import { buildLibrarySearch, buildNodes } from "../scripts/build-framework-data.mjs";
import { loadSourceRegistry } from "../tools/validators/source-registry.mjs";
import { commonBenchmarkHistory, disaHistoryForCatalog } from "../scripts/lib/disa-edition-history.mjs";
import { disaCanonicalHash } from "../scripts/lib/disa-public-inventory.mjs";
import { benchmarkEditionsFor } from "../scripts/lib/benchmark-editions.mjs";

function record(version, date, current) {
  return { metadata: {
    benchmark_version: version,
    benchmark_status_date: date,
    ...(current === undefined ? {} : { current_snapshot_presence: current }),
  } };
}

test("edition counts keep current and retained rules distinct", () => {
  const editions = benchmarkEditionsFor([
    record("V2R9", "2026-08-06", false),
    record("V2R11", "2026-09-01", true),
    record("V2R9", "2026-08-06", false),
    record("V2R11", "2026-09-01", true),
  ]);
  assert.deepEqual(editions, [
    { version: "V2R11", date: "2026-09-01", record_count: 2, retained: false },
    { version: "V2R9", date: "2026-08-06", record_count: 2, retained: true },
  ]);
});

test("older inputs without a presence flag remain current and use natural release order", () => {
  assert.deepEqual(benchmarkEditionsFor([
    record("V1R9", null),
    record("V1R10", null),
    record("V1R9", null, false),
  ]), [
    { version: "V1R10", date: null, record_count: 1, retained: false },
    { version: "V1R9", date: null, record_count: 2, retained: false, historical_count: 1 },
  ]);
});

test("missing versions leave known editions intact without inventing an unknown version", () => {
  assert.deepEqual(benchmarkEditionsFor([record("V1R1", "2026-01-01", true), record(null, null)]), [
    { version: "V1R1", date: "2026-01-01", record_count: 1, retained: false },
  ]);
  assert.deepEqual(benchmarkEditionsFor([record(null, null)]), []);
  assert.deepEqual(benchmarkEditionsFor([]), []);
});

test("benchmark identity follows the current edition even when a retained rule sorts first", () => {
  const registry = loadSourceRegistry(JSON.parse(readFileSync("data/source-registry.json", "utf8")));
  const rule = (id, version, date, current, title, severity) => ({
    id, title: `Rule ${id}`, description: "Discussion", type: "stig_rule", severity,
    source: { key: "disa-stig-library", version, snapshot_date: date, locator: id },
    metadata: {
      benchmark_id: "Example_STIG", benchmark_title: title,
      benchmark_description: `Description for ${title}`, current_snapshot_presence: current,
    },
  });
  const rules = [
    rule("V-100000", "V3R1", "2026-10-10", false, "Retained", "low"),
    rule("V-100001", "V2R9", "2026-09-01", true, "Earlier", "medium"),
    rule("V-100002", "V2R10", "2026-09-01", true, "Current", "high"),
  ];
  for (const records of [rules, [...rules].reverse()]) {
    const { nodes, findings } = buildNodes(registry, {
      catalogs: [["stig-rules.json", "disa-stig", "disa-stig-library", "stig_rule"]],
      readCatalog: () => ({ records }),
    });
    assert.deepEqual(findings, []);
    const benchmark = nodes.find(node => node.node_type === "benchmark");
    assert.equal(benchmark.label, "Current");
    assert.equal(benchmark.metadata.title, "Current");
    assert.equal(benchmark.metadata.family, "Current");
    assert.equal(benchmark.metadata.description, "Description for Current");
    assert.equal(benchmark.metadata.benchmark_version, "V2R10");
    assert.equal(benchmark.metadata.benchmark_status_date, "2026-09-01");
    assert.equal(benchmark.metadata.child_count, rules.length);
    assert.deepEqual(benchmark.metadata.severity_distribution, { high: 1, medium: 1, low: 1 });
    const retained = nodes.find(node => node.metadata.item_id === "V-100000");
    assert.equal(retained.metadata.benchmark_version, "V3R1");
    const projected = projectComparisonRecord(retained);
    assert.equal(projected.metadata.current_snapshot_presence, false);
    assert.equal(projected.metadata.benchmark_version, retained.metadata.benchmark_version);
    assert.equal(benchmark.metadata.disa_history, undefined);
    assert.ok(!comparisonFields(projected).includes("current_snapshot_presence"));
    const { documents } = buildLibrarySearch({ nodes, edges: [], sources: registry.sources });
    assert.equal(projected.lifecycle_status, "historical");
    assert.match(documents.find(item => item.id === retained.id).lifecycle_summary, /Historical · V3R1/);
    assert.ok(documents.filter(item => item.id !== retained.id).every(item => !item.lifecycle_summary));
  }
});

test("a missing date on the current release cannot borrow the date from a retained rule", () => {
  const retained = record("V1R2", "2026-03-01", false);
  const current = record("V1R2", null, true);
  for (const records of [[retained, current], [current, retained]]) {
    assert.deepEqual(benchmarkEditionsFor(records), [
      { version: "V1R2", date: null, record_count: 2, retained: false, historical_count: 1 },
    ]);
  }
});

test("DISA history follows the package in the native citation, never a similar name or a neighboring revision", () => {
  const file = "U_Server%20Suite_Y26M10_STIG.zip";
  const url = "https://dl.dod.cyber.mil/wp-content/uploads/stigs/zip/" + file;
  const locator = "U_Server_Part_V1R1_Manual_STIG/history-xccdf.xml#V-1";
  const old = { id: "V-1", rule_id: "SV-111", source: { version: "V1R1", locator },
    metadata: { benchmark_id: "SERVER", current_snapshot_presence: false } };
  const current = { ...old, id: "V-2", source: { version: "V1R2" },
    metadata: { benchmark_id: "SERVER", current_snapshot_presence: true } };
  const download = { publisher_id: "File-001", filename: decodeURIComponent(file),
    publisher_download_types: "STIGs;Sunset", disposition: "excluded", reason: "publisher_sunset" };
  const unit = { id: "V-1", benchmark_id: "SERVER", edition: "V1R1", rule_id: old.rule_id, locator,
    source_url: url, source_checksum: "sha256:" + "a".repeat(64) };
  function resolve(records, dispositions, native = [unit]) {
    const reconciliation = { dispositions, observed_at: "2026-12-10T14:15:10Z" };
    const inventory = { reconciliation, receipt: { reconciliation_checksum: disaCanonicalHash(reconciliation) } };
    return disaHistoryForCatalog(records, { native_units: native,
      current_snapshot: { record_ids: records.filter(r => r.metadata.current_snapshot_presence).map(r => r.id) } }, inventory);
  }
  assert.deepEqual(resolve([old], [download]).get("V-1"), {
    kind: "sunset_package", filename: download.filename, publisher_id: "File-001", checked_on: "2026-12-10",
  });
  const different = { ...download, filename: "U_Server Suite_Y26M11_STIG.zip" };
  assert.equal(resolve([old], [different]).get("V-1").kind, "historical_benchmark");
  assert.equal(resolve([old], [download, { ...download, publisher_id: "File-002", disposition: "active_manual_candidate", reason: undefined }]).get("V-1").kind, "historical_benchmark");
  for (const change of [{ edition: "V1R2" }, { rule_id: "SV-112" }, { locator: "different" }, { benchmark_id: "OTHER" }]) {
    assert.equal(resolve([old], [download], [{ ...unit, ...change }]).get("V-1").kind, "historical_benchmark");
  }
  const inner = { ...unit, source_url: url.replace(file, "U_SRG-STIG_Library_October_2026.zip"),
    locator: download.filename + "/" + locator };
  assert.equal(resolve([{ ...old, source: { ...old.source, locator: inner.locator } }], [download], [inner]).get("V-1").kind, "sunset_package");
  const sameEdition = { ...current, source: { version: "V1R1" } };
  for (const newer of [current, sameEdition]) {
    const previous = resolve([old, newer], []);
    assert.equal(previous.get("V-1").kind, "earlier_rule");
    assert.equal(previous.get("V-1").current_version, newer.source.version);
    assert.ok(!previous.has("V-2"));
  }
  assert.equal(resolve([old], [{ ...download, reason: "automation_content", publisher_download_types: "STIGs" }]).get("V-1").kind, "listed_package");
  assert.equal(resolve([{ ...old, metadata: current.metadata }], [download]).size, 0);
  assert.throws(() => disaHistoryForCatalog([old], { native_units: [unit], current_snapshot: { record_ids: ["V-1"] } },
    { reconciliation: { dispositions: [download] }, receipt: {} }), /DISA/);
});

test("benchmark history cannot inherit a single package decision across conflicting manuals", () => {
  const shared = { checked_on: "2026-12-19" };
  const neutral = { ...shared, kind: "historical_benchmark" };
  const sunset = { ...shared, kind: "sunset_package", filename: "U_A_STIG.zip", publisher_id: "File-001" };
  assert.deepEqual(commonBenchmarkHistory(sunset, { ...sunset }), sunset);
  for (const different of [neutral, { ...sunset, kind: "listed_package" },
    { ...sunset, publisher_id: "File-002" }, { ...sunset, filename: "U_B_STIG.zip" }]) {
    assert.deepEqual(commonBenchmarkHistory(sunset, different), neutral);
    assert.deepEqual(commonBenchmarkHistory(different, sunset), neutral);
    assert.deepEqual(commonBenchmarkHistory(commonBenchmarkHistory(sunset, different), sunset), neutral);
  }
  assert.equal(commonBenchmarkHistory(sunset, undefined), undefined);
  assert.throws(() => commonBenchmarkHistory(sunset, { ...sunset, checked_on: "2026-11-01" }), /dates/);
});

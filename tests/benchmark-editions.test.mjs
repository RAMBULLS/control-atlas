import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { comparisonFields, projectComparisonRecord } from "../src/shared/content-comparison.mjs";
import { buildLibrarySearch, buildNodes } from "../scripts/build-framework-data.mjs";
import { loadSourceRegistry } from "../tools/validators/source-registry.mjs";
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
    { version: "V1R9", date: null, record_count: 2, retained: false },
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
    assert.ok(!comparisonFields(projected).includes("current_snapshot_presence"));
    const { documents } = buildLibrarySearch({ nodes, edges: [], sources: registry.sources });
    assert.match(documents.find(item => item.id === retained.id).lifecycle_summary, /Retained edition/);
    assert.ok(documents.filter(item => item.id !== retained.id).every(item => !item.lifecycle_summary));
  }
});

test("a missing date on the current release cannot borrow the date from a retained rule", () => {
  const retained = record("V1R2", "2026-03-01", false);
  const current = record("V1R2", null, true);
  for (const records of [[retained, current], [current, retained]]) {
    assert.deepEqual(benchmarkEditionsFor(records), [
      { version: "V1R2", date: null, record_count: 2, retained: false },
    ]);
  }
});

import assert from "node:assert/strict";
import test from "node:test";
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

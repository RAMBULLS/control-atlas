import { readFileSync } from "node:fs";

// Keep the expected UI independent of the generated catalog and its ordering.
// Retain only the fields these journeys use, never the entire publisher file.
let nativeRules;
export function stigEditions(benchmarkId) {
  nativeRules ??= JSON.parse(readFileSync("data/stig-rules.json", "utf8")).records.map(rule => ({
    id: rule.id, title: rule.title, severity: rule.severity,
    benchmarkId: rule.metadata.benchmark_id, name: rule.metadata.benchmark_title,
    version: rule.source.version, date: rule.source.snapshot_date,
    retained: rule.metadata.current_snapshot_presence === false,
  }));
  const records = nativeRules.filter(rule => rule.benchmarkId === benchmarkId);
  const versions = new Set(records.map(rule => rule.version).filter(Boolean));
  return [...versions].map(version => {
    const rules = records.filter(rule => rule.version === version);
    const current = rules.filter(rule => !rule.retained);
    const representative = (current.length ? current : rules).reduce((a, b) => a.date >= b.date ? a : b);
    return { ...representative, rules };
  }).sort((a, b) => Number(a.retained) - Number(b.retained) ||
    (b.date || "").localeCompare(a.date || "") || b.version.localeCompare(a.version, "en", { numeric: true }));
}

export function citedStigRule(edition) {
  const ids = new Set(edition.rules.filter(rule => !rule.retained).map(rule => rule.id));
  const citations = JSON.parse(readFileSync("maps/stig-srg-to-cci.json", "utf8")).relationships
    .filter(row => row.source_catalog === "disa-stig" && ids.has(row.source_id) &&
      row.target_catalog === "disa-cci" && row.current_snapshot_presence !== false);
  return citations.find(row => row.source_id === "V-253266" && row.target_id === "CCI-000366") || citations[0];
}

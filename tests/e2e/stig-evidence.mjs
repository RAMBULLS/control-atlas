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

// Follow two published references, independently of the generated research
// index. A retained bookmark can still be checked against its own evidence.
export function citedStigTrail(ruleId) {
  const targets = new Map();
  for (const row of JSON.parse(readFileSync("maps/cci-to-800-53.json", "utf8")).relationships) {
    if (!targets.has(row.source_id)) targets.set(row.source_id, []);
    targets.get(row.source_id).push(row.target_id);
  }
  const links = new Map();
  for (const row of JSON.parse(readFileSync("maps/stig-srg-to-cci.json", "utf8")).relationships) {
    if (row.source_catalog !== "disa-stig" || row.target_catalog !== "disa-cci") continue;
    if (ruleId ? row.source_id !== ruleId : row.current_snapshot_presence === false) continue;
    if (!links.has(row.source_id)) links.set(row.source_id, []);
    links.get(row.source_id).push(row);
  }
  for (const [id, citations] of links) {
    if (citations.length !== 1) continue;
    const [link] = citations;
    const controls = targets.get(link.target_id);
    if (controls?.length !== 1) continue;
    return { start: `disa-stig:${id}`, cci: link.target_id, control: controls[0], retained: link.current_snapshot_presence === false };
  }
  throw new Error(`No unambiguous published STIG to CCI to control trail for ${ruleId || "the current library"}`);
}

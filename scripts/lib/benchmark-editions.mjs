/** Current publisher evidence wins over retained evidence, even when a retained date is newer. */
export function compareBenchmarkEditions(left, right) {
  return Number(left.retained) - Number(right.retained) ||
    Number(!left.version) - Number(!right.version) ||
    (right.date || "").localeCompare(left.date || "") ||
    (right.version || "").localeCompare(left.version || "", "en", { numeric: true });
}

/** Summarize the editions actually represented in a benchmark's indexed rules. */
export function benchmarkEditionsFor(nodes) {
  const editions = new Map();
  for (const node of nodes) {
    const metadata = node.metadata || {};
    const version = typeof metadata.benchmark_version === "string"
      ? metadata.benchmark_version.trim()
      : "";
    // Unknown editions remain accounted for by the group's total record count.
    if (!version) continue;
    const date = typeof metadata.benchmark_status_date === "string"
      ? metadata.benchmark_status_date.trim() || null
      : null;
    const candidate = { version, date, retained: metadata.current_snapshot_presence === false };
    const prior = editions.get(version);
    const edition = prior && compareBenchmarkEditions(prior, candidate) <= 0 ? prior : candidate;
    edition.record_count = (prior?.record_count || 0) + 1;
    editions.set(version, edition);
  }
  return [...editions.values()].sort(compareBenchmarkEditions);
}

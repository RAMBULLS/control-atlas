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
    const edition = editions.get(version) || {
      version,
      date,
      record_count: 0,
      retained: true,
    };
    edition.record_count += 1;
    edition.retained = edition.retained && metadata.current_snapshot_presence === false;
    if (date && (!edition.date || date > edition.date)) edition.date = date;
    editions.set(version, edition);
  }
  return [...editions.values()].sort((left, right) =>
    Number(left.retained) - Number(right.retained) ||
    (right.date || "").localeCompare(left.date || "") ||
    right.version.localeCompare(left.version, "en", { numeric: true }),
  );
}

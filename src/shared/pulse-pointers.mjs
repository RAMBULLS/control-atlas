/** Small exact destinations derived only from the validated reader briefing. */
export function buildPulsePointers(briefing, registry) {
  const result = { schema_version: "1.0", bySource: {}, byFile: {}, byBenchmark: {} };
  for (const event of briefing) {
    if (!event.id || !event.date || !event.title || event.subject?.kind !== "publication") continue;
    const pointer = { id: event.id, date: event.date, title: event.title };
    for (const bundle of registry.catalog_source_bundles || []) {
      const id = bundle.publication_source_id;
      const publication = (registry.publications || []).find(source => source.id === id);
      if (publication && bundle.catalog_id === event.subject.id && bundle.primary_artifact_ids?.length && !Object.hasOwn(result.bySource, id))
        result.bySource[id] = pointer;
    }
    if (event.download?.href && !Object.hasOwn(result.byFile, event.download.href)) result.byFile[event.download.href] = pointer;
    for (const patch of [event.destination?.patch, ...(event.benchmark_targets || []).map((target) => target.patch)]) {
    if (patch?.catalog && patch.family && patch.edition) {
      const key = JSON.stringify([patch.catalog, patch.family, patch.edition]);
      if (!Object.hasOwn(result.byBenchmark, key)) result.byBenchmark[key] = pointer;
    }
    }
  }
  return result;
}
export function pulsePointerFor(index, scope) {
  if (index?.schema_version !== "1.0") return null;
  const [group, key] = scope.fileUrl ? ["byFile", scope.fileUrl]
    : scope.sourceId ? ["bySource", scope.sourceId]
      : scope.catalog && scope.family && scope.edition ? ["byBenchmark", JSON.stringify([scope.catalog, scope.family, scope.edition])] : [];
  if (!group || !Object.hasOwn(index[group] || {}, key)) return null;
  const pointer = index[group][key];
  return pointer?.id && pointer.title && /^\d{4}-\d{2}-\d{2}$/.test(pointer.date || "") ? pointer : null;
}

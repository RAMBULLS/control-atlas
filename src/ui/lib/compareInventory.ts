import { isComparisonRecord, isWithdrawnComparisonRecord } from "../../shared/content-comparison.mjs";
import type { AggregatedCompareRow } from "./compareExport";
/** Fill only from the admitted publication inventory, never inferred endpoints. */
export function completeCompareInventory(
  mapped: AggregatedCompareRow[], records: Array<any>, catalog: string, referencedBeforeFilters?: ReadonlySet<string>,
): AggregatedCompareRow[] {
  const rows = new Map(mapped.map((row) => [row.from_id, row]));
  for (const node of records) {
    if (node.metadata?.catalog_id !== catalog || !isComparisonRecord(node))
      continue;
    const withdrawal = node.metadata?.publisher_withdrawal;
    const withdrawn = isWithdrawnComparisonRecord(node);
    const existing = rows.get(node.id);
    rows.set(node.id, {
      ...existing,
      lifecycle_status: withdrawn ? "withdrawn" : node.lifecycle_status || "active",
      publisher_withdrawal: withdrawal,
      references_filtered: !withdrawn && !existing?.targets?.length && referencedBeforeFilters?.has(node.id),
      from_id: node.id, from_item_id: node.metadata.item_id,
      from_title: node.metadata.title || node.label, targets: withdrawn ? [] : existing?.targets || []
    });
  }
  return [...rows.values()].sort((a, b) => String(a.from_item_id).localeCompare(String(b.from_item_id), undefined, { numeric: true }));
}
export function filterReferencePresence(rows: AggregatedCompareRow[], presence: string) {
  if (presence === "withdrawn") return rows.filter((row) => row.lifecycle_status === "withdrawn");
  const current = rows.filter((row) => row.lifecycle_status !== "withdrawn");
  if (presence === "mapped")
    return current.filter((row) => Boolean(row.targets?.length));
  if (presence === "unmapped")
    return current.filter((row) => !row.targets?.length && !row.references_filtered);
  return rows;
}

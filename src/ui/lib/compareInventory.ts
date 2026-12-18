import { isComparisonRecord } from "../../shared/content-comparison.mjs";
import type { AggregatedCompareRow } from "./compareExport";
/** Fill only from the admitted publication inventory, never inferred endpoints. */
export function completeCompareInventory(mapped: AggregatedCompareRow[], records: Array<any>, catalog: string): AggregatedCompareRow[] {
  const rows = new Map(mapped.map((row) => [row.from_id, row]));
  for (const node of records) {
    if (node.metadata?.catalog_id !== catalog || !isComparisonRecord(node) || rows.has(node.id))
      continue;
    rows.set(node.id, {
      from_id: node.id, from_item_id: node.metadata.item_id,
      from_title: node.metadata.title || node.label, targets: []
    });
  }
  return [...rows.values()].sort((a, b) => String(a.from_item_id).localeCompare(String(b.from_item_id), undefined, { numeric: true }));
}
export function filterReferencePresence(rows: AggregatedCompareRow[], presence: string) {
  if (presence === "mapped")
    return rows.filter((row) => Boolean(row.targets?.length));
  if (presence === "unmapped")
    return rows.filter((row) => !row.targets?.length);
  return rows;
}

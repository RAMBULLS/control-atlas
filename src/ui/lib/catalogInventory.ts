import { repeatsDisplayedText } from "./officialText";

export function publicationSourceForCatalog(
  runtime: {
    getNodes: (filters?: Record<string, string>) => any[];
    getSource: (id: string) => any;
  },
  catalogId: string,
) {
  const catalogRoot = runtime
    .getNodes({ catalog_id: catalogId })
    .find(
      (node: any) =>
        node.node_type === "catalog" &&
        node.metadata?.catalog_id === catalogId &&
        node.source_id,
    );
  return catalogRoot?.source_id
    ? runtime.getSource(catalogRoot.source_id) || null
    : null;
}

export function paginateCatalogRecords<T>(
  records: readonly T[],
  requestedPage: number,
  pageSize: number,
) {
  const pageCount = Math.max(1, Math.ceil(records.length / pageSize));
  const valid =
    Number.isInteger(requestedPage) &&
    requestedPage >= 1 &&
    requestedPage <= pageCount;
  const start = valid ? (requestedPage - 1) * pageSize : 0;
  return {
    valid,
    pageCount,
    total: records.length,
    records: valid ? records.slice(start, start + pageSize) : [],
  };
}

/** A compact reading cue; the full publisher text remains searchable and in the record. */
export function catalogRecordPreview(record: { description?: string; label?: string; metadata?: { description?: string; procedure_text?: string; title?: string; item_id?: string }; claim_evidence?: Array<{ field_path: string }> }) {
  const text = (record.metadata?.procedure_text || record.description || record.metadata?.description || "").replace(/\s+/g, " ").trim();
  if (!text || repeatsDisplayedText(text, [record.label, record.metadata?.title, record.metadata?.item_id])) return "";
  if (text.length <= 240) return text;
  const boundary = text.lastIndexOf(" ", 239);
  return `${text.slice(0, boundary > 0 ? boundary : 239)}…`;
}

import { recordPresentationContract, missingRequiredRecordFields } from './record-presentation.mjs';
import { isBrowsableRecord, isRetainedDisaEntry } from './record-acceptance.mjs';

export function isComparisonRecord(node) {
  return Boolean(node.metadata?.catalog_id && node.metadata?.item_id) &&
    isBrowsableRecord(node) && node.metadata?.structural_group !== true;
}

export function hasComparisonValue(value) {
  if (value == null) return false;
  if (typeof value === 'string') return Boolean(value.trim());
  if (Array.isArray(value)) return value.length > 0;
  return typeof value !== 'object' || Object.keys(value).length > 0;
}

/** Same publisher fields used by record pages; never compare editorial notes. */
export function comparisonFields(node) {
  const contract = recordPresentationContract(node.metadata.catalog_id, node.node_type);
  return [...new Set(['title', ...contract.sections.map((entry) => entry.field), ...contract.metadata_facts])]
    .filter((field) => contract.field_dispositions[field]?.origin === 'publisher');
}

export function projectComparisonRecord(node) {
  const metadata = node.metadata;
  const fields = [...comparisonFields(node), 'catalog_id', 'item_id', 'publisher_item_id', 'family',
    // An invalid workbook identifier stays visible with the disposition
    // attached to it. The disposition itself is not a publisher claim.
    'current_snapshot_presence', 'disa_history', 'source_locator', 'field_absence_reasons', 'publisher_status',
    'unresolved_mappings', 'citations', 'source_text_presentation'];
  return { id: node.id, node_type: node.node_type, label: node.label, source_id: node.source_id,
    lifecycle_status: node.lifecycle_status,
    publication_source_id: node.publication_source_id, artifact_ids: node.artifact_ids,
    source_refs: node.source_refs,
    metadata: Object.fromEntries([...new Set(fields)].filter((field) => metadata[field] != null)
      .map((field) => [field, metadata[field]])) };
}

const canonical = (value) => JSON.stringify(value, (_, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
  ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b))) : entry);
export const contentIdentity = (node) => `${node.node_type}|${node.metadata.publisher_item_id || node.metadata.item_id}`;

export function compareRecordContent(a, b) {
  const fields = [...new Set([...comparisonFields(a), ...comparisonFields(b)])];
  const changed = fields.filter((field) => canonical(a.metadata[field] ?? null) !== canonical(b.metadata[field] ?? null));
  const missing = [a, b].some((node) => {
    const contract = recordPresentationContract(node.metadata.catalog_id, node.node_type);
    const primary = contract.sections.filter((entry) => entry.disposition === 'rendered_primary');
    return !primary.length || missingRequiredRecordFields(contract, node.metadata).length > 0;
  });
  return { group: missing ? 'unavailable' : changed.length ? 'different' : 'shared', changed };
}

/** Identifier alignment is literal, never a crosswalk or semantic continuity. */
export function buildContentRows(a, b, selectedA = '', selectedB = '') {
  if (selectedA || selectedB) {
    const left = a.find((node) => node.id === selectedA), right = b.find((node) => node.id === selectedB);
    return left && right ? [{ id: `${left.id}|${right.id}`, a: left, b: right, ...compareRecordContent(left, right), alignment: 'Explicit record selection' }] : [];
  }
  const byKey = (nodes) => {
    const map = new Map();
    for (const node of nodes) { const key = contentIdentity(node); map.set(key, [...(map.get(key) || []), node]); }
    return map;
  };
  const left = byKey(a), right = byKey(b);
  return [...new Set([...left.keys(), ...right.keys()])].sort().flatMap((key) => {
    const aa = left.get(key) || [], bb = right.get(key) || [];
    if (aa.length === 1 && bb.length === 1) return [{ id: `${aa[0].id}|${bb[0].id}`, a: aa[0], b: bb[0], ...compareRecordContent(aa[0], bb[0]), alignment: 'Matched by record type and publisher ID' }];
    const ambiguous = aa.length > 1 || bb.length > 1;
    return [...aa.map((node) => ({ id: `a:${node.id}`, a: node, b: null, group: ambiguous ? 'unavailable' : 'only_a', changed: [], alignment: ambiguous ? 'Repeated identifier; select exact records to compare' : 'Identifier only in A' })),
      ...bb.map((node) => ({ id: `b:${node.id}`, a: null, b: node, group: ambiguous ? 'unavailable' : 'only_b', changed: [], alignment: ambiguous ? 'Repeated identifier; select exact records to compare' : 'Identifier only in B' }))];
  });
}

export function isWithdrawnComparisonRecord(node) {
  return node.lifecycle_status === 'withdrawn' || node.metadata?.publisher_withdrawal?.status === 'withdrawn';
}

/** A current publication can retain withdrawn records. An active node cannot
 * make a historical or draft publication current. Keep both scopes in the file. */
export function comparisonCitation(node, source) {
  const recordStatus = isWithdrawnComparisonRecord(node) ? 'withdrawn'
    : isRetainedDisaEntry(node) ? 'historical' : node.lifecycle_status;
  const publicationStatus = source?.lifecycle_status;
  return {
    version: node.metadata?.benchmark_version || source?.version || '',
    status: recordStatus && recordStatus !== 'active' ? recordStatus : publicationStatus || recordStatus || '',
  };
}

/** Complete membership is assessed before display filters, across all pair sources. */
export function buildMappingInventoryRows(a, b, mappings) {
  const left = new Map(a.map((node) => [node.id, node])), right = new Map(b.map((node) => [node.id, node]));
  const mappedA = new Set(), mappedB = new Set();
  const rows = mappings.flatMap((mapping) => {
    const aa = left.get(mapping.from_id), bb = right.get(mapping.to_id);
    if (!aa || !bb || isWithdrawnComparisonRecord(aa) || isWithdrawnComparisonRecord(bb)) return [];
    mappedA.add(aa.id); mappedB.add(bb.id);
    return [{ id: mapping.edge_id, a: aa, b: bb, group: 'mapped', changed: [],
      alignment: mapping.relationship_type, source_refs: mapping.source_refs, mapping }];
  });
  function unmatched(node, side) {
    const withdrawn = isWithdrawnComparisonRecord(node);
    return {
      id: `${side}:${node.id}`, a: side === 'a' ? node : null, b: side === 'b' ? node : null,
      group: withdrawn ? 'withdrawn' : `only_${side}`, changed: [],
      alignment: withdrawn ? 'Withdrawn in this edition; no current mapping credit'
        : 'No published mapping to a public record in the other inventory',
    };
  }
  return [...rows,
    ...a.filter((node) => !mappedA.has(node.id)).map((node) => unmatched(node, 'a')),
    ...b.filter((node) => !mappedB.has(node.id)).map((node) => unmatched(node, 'b'))];
}

export function filterContentRows(rows, group, query) {
  const needle = query.trim().toLocaleLowerCase();
  return rows.filter((row) => (!group || row.group === group) && (!needle || [row.a, row.b].some((node) => node &&
    [node.metadata.item_id, node.metadata.publisher_item_id, node.metadata.title].some((value) => String(value || '').toLocaleLowerCase().includes(needle)))));
}

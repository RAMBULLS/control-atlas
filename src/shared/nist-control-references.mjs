import { publishedReferenceDestination } from './published-reference-destinations.mjs';
const CATALOG_ID = "nist-800-53";
const CONTROL_TYPES = new Set(["control", "control_enhancement"]);
const MARKDOWN_LOCAL_ANCHOR = /\[[^\]\n]+\]\(#([a-zA-Z0-9][a-zA-Z0-9.-]*)\)/g;

/** Keep the official text intact and carry only references to existing controls in this publication. */
export function attachNistControlReferences(nodes) {
  const nodeIds = new Set(nodes.map(node => node.id));
  const controls = nodes.filter((node) => node.metadata?.catalog_id === CATALOG_ID && CONTROL_TYPES.has(node.node_type));
  const targets = new Map();
  for (const { id, metadata } of controls) {
    if (!metadata.item_id) continue;
    const anchor = metadata.item_id.toLowerCase().replace(/\((\d+)\)/g, ".$1");
    targets.set(anchor, id);
  }

  for (const { metadata } of controls) {
    const references = [];
    for (const text of [metadata.description, metadata.discussion]) {
      if (typeof text !== "string") continue;
      for (const [, value] of text.matchAll(MARKDOWN_LOCAL_ANCHOR)) {
        const anchor = value.toLowerCase();
        const target = targets.get(anchor);
        if (target) references.push([anchor, target]);
      }
    }
    if (references.length) metadata.publisher_control_references = Object.fromEntries(references);
  }
  for (const { metadata } of nodes) {
    for (const reference of Array.isArray(metadata?.references) ? metadata.references : []) {
      const destination = publishedReferenceDestination(reference, id => nodeIds.has(id));
      if (destination?.node) metadata.publisher_control_references = {
        ...(metadata.publisher_control_references || {}), [String(reference.index).toLowerCase()]: destination.node,
      };
    }
  }
}


/** Bind only destinations present in the complete native graph, before lazy delivery. */
export function attachWithdrawalDestinations(nodes) {
  const nodeIds = new Set(nodes.map(node => node.id));
  const byId = new Map(nodes.map(node => [node.id, node]));
  const hasPart = (parts, id) => (parts || []).some(part => part.id === id || hasPart(part.children || part.parts, id));
  for (const { metadata } of nodes) {
    if (!['nist-800-53', 'nist-800-171', 'nist-800-172'].includes(metadata?.catalog_id)) continue;
    const references = metadata.publisher_withdrawal?.references || [];
    const bindings = { ...(metadata.publisher_control_references || {}) };
    for (const reference of references) {
      const catalog = reference.target_catalog || reference.cited_catalog;
      const item = reference.target_id || reference.cited_id;
      const target = catalog && item ? `${catalog}:${item}` : '';
      if (target && nodeIds.has(target) && (!reference.clause_id || hasPart(byId.get(target)?.metadata?.source_text_presentation?.description?.blocks?.flatMap(block => block.roots || []) || [], reference.clause_id))) bindings[String(reference.href).toLowerCase()] = target;
    }
    if (Object.keys(bindings).length) metadata.publisher_control_references = bindings;
  }
}

const CATALOG_ID = "nist-800-53";
const CONTROL_TYPES = new Set(["control", "control_enhancement"]);
const MARKDOWN_LOCAL_ANCHOR = /\[[^\]\n]+\]\(#([a-zA-Z0-9][a-zA-Z0-9.-]*)\)/g;

/** Keep the official text intact and carry only references to existing controls in this publication. */
export function attachNistControlReferences(nodes) {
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
}

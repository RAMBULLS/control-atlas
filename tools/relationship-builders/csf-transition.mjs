// NIST's submitted workbook pairs CSF 2.0 (column A) with 1.1 (column C).
// Group-to-leaf pairs keep their original scopes; blanks never become edges.
export function projectCsfTransition(nodes, reviewed, registry) {
  const artifact = registry.byId.get(reviewed.source.artifact_id);
  if (artifact?.sha256 !== reviewed.source.sha256 || artifact.byte_length !== reviewed.source.byte_length || artifact.artifact_url !== reviewed.source.url) throw new Error('CSF transition artifact no longer matches reviewed publisher rows');
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const resolve = (catalog, id) => {
    const item = /^[A-Z]{2}$/.test(id) ? `FUNCTION-${id}` : /^[A-Z]{2}\.[A-Z]{2}$/.test(id) ? `CATEGORY-${id}` : id;
    const key = `${catalog}:${item}`;
    if (!byId.has(key)) throw new Error(`Unresolved CSF transition scope: ${key}`);
    return key;
  };
  const contexts = new Map();
  const relationships = [];
  const add = (id, row) => {
    if (!contexts.has(id)) contexts.set(id, { source: reviewed.source, rows: [] });
    contexts.get(id).rows.push(row);
  };
  for (const row of reviewed.rows) {
    const current = resolve('csf-2', row.current_id);
    if (!row.previous_id) {
      if (row.comment !== 'Conceptually new in 2.0') throw new Error('CSF unpaired outcome lacks publisher disposition');
      add(current, { comment: row.comment, locator: row.locator });
      continue;
    }
    const previous = resolve('nist-csf-1.1', row.previous_id);
    relationships.push({ current, previous, locator: row.locator, comment: row.comment, strength: row.strength });
    add(current, { id: previous, label: `CSF 1.1 ${row.previous_id}`, comment: row.comment, locator: row.locator });
    add(previous, { id: current, label: `CSF 2.0 ${row.current_id}`, comment: row.comment, locator: row.locator });
  }
  for (const node of nodes.filter((entry) => entry.metadata?.catalog_id === 'nist-csf-1.1' && entry.metadata.item_id !== 'CATALOG')) {
    if (!contexts.has(node.id)) add(node.id, { comment: 'No counterpart is listed in this workbook.' });
  }
  return { contexts, relationships };
}

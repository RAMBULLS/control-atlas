export function resolveOlirFocal(item, focalId, nodeIds) {
  let catalog = item.resolved_catalog_id;
  if (catalog === 'nist-800-171') {
    const edition = item.reference_document_version?.match(/\bRev(?:ision)?\.?\s*([23])\b/i)?.[1];
    const identified = [...String(item.framework_version_identifier).matchAll(/800-171-R(?:ev-?)?([23])\b/gi)].at(-1)?.[1];
    if (!edition || (identified && identified !== edition)) return null;
    if (edition === '2') catalog = 'nist-800-171-rev2';
  }
  const raw = String(focalId || '').trim();
  const ids = [raw];
  if (catalog === 'nist-800-53') {
    const control = raw.match(/^([a-z]{2})-(\d+)(?:\((\d+)\)|\.(\d+))?$/i);
    if (control) ids.push(`${control[1].toUpperCase()}-${Number(control[2])}${control[3] || control[4] ? `.${Number(control[3] || control[4])}` : ''}`);
    if (/^[a-z]{2}$/i.test(raw)) ids.push(`FAMILY-${raw.toUpperCase()}`);
  }
  if (['nist-800-171', 'nist-800-171-rev2'].includes(catalog)) {
    const match = raw.match(/^(?:SR-)?(\d+)\.(\d+)\.(\d+)(?:[.\s].*)?$/i);
    if (match) ids.push(match.slice(1).map(Number).join('.'));
  }
  if (catalog === 'csf-2') {
    const normalized = raw.toUpperCase().replace(/\s+/g, '').replace(/^([A-Z]{2}\.[A-Z]{2})\.(\d+)$/, '$1-$2');
    ids.push(normalized, `CATEGORY-${normalized}`, `FUNCTION-${normalized}`);
  }
  if (catalog === 'nist-ai-rmf') ids.push(raw.replace(/^(GOVERN|MAP|MEASURE|MANAGE)-/, '$1 '), raw.replace(/^(GOVERN|MAP|MEASURE|MANAGE)-/, '$1'), `GROUP-${raw.replace(/\s+/g, '-')}`);
  const found = [...new Set(ids.filter(Boolean).map((id) => `${catalog}:${id}`))].filter((id) => nodeIds.has(id));
  if (found.length !== 1) return null;
  return found[0];
}

// Retained OLIR submissions provide attributed context, not new Atlas edges or
// proof that a third-party item implements the current NIST requirement.
export function buildOlirNativeContext(nodes, manifest, readMap) {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const byNode = new Map();
  const unresolved = [];
  let rows = 0;
  let negativeRows = 0;
  for (const item of manifest.processed_items.filter((entry) => entry.ingested)) {
    if (!Number.isSafeInteger(item.id) || item.map_file !== `maps/olir/${item.id}.json`) throw new Error('Invalid OLIR retained mapping path');
    const map = readMap(item.map_file);
    if (map.olir_id !== item.id || map.sha256 !== item.artifact.checksum
      || map.byte_length !== item.artifact.byte_length || map.relationships.length !== item.artifact.relationship_count) {
      throw new Error(`OLIR retained artifact identity mismatch: ${item.id}`);
    }
    const source = {
      id: item.id, title: item.name.trim(), developer: item.developer,
      version: item.version, cited_edition: item.reference_document_version,
      authority: item.authority_description, status: item.status,
      artifact_url: item.artifact.artifact_url,
      sha256: map.sha256,
      catalog_url: manifest.source,
      retained: item.refresh_status === 'retained_last_good',
    };
    const groups = new Map();
    for (const row of map.relationships) {
      rows++;
      const node = resolveOlirFocal(item, row.focal_id, nodeIds);
      if (!node) { unresolved.push({ submission: item.id, focal_id: row.focal_id, cited_edition: item.reference_document_version }); continue; }
      const negative = /not[ _-]*related|^n\/?a$/i.test(row.raw_relationship_type || row.relationship_type || '') || /^n\/?a$/i.test(row.reference_id);
      if (negative) negativeRows++;
      if (!groups.has(node)) groups.set(node, []);
      groups.get(node).push({ focal_id: row.focal_id, reference_id: row.reference_id,
        relationship: row.raw_relationship_type || row.relationship_type,
        property: row.relationship_property, direction: row.relationship_direction,
        strength: row.relationship_strength, explanation: row.relationship_explanation || row.rationale,
        locator: row.source_locator, negative });
    }
    for (const [node, relationships] of groups) {
      if (!byNode.has(node)) byNode.set(node, []);
      byNode.get(node).push({ source, relationships });
    }
  }
  return { byNode, unresolved, rows, negativeRows };
}

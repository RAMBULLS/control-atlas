export const LIBRARY_COLLECTIONS = [
  { id: 'configuration', name: 'STIGs & SRGs', heading: 'Configuration guidance', ids: ['disa-stig', 'disa-srg', 'disa-cci'] },
  { id: 'controls', name: 'Controls', heading: 'Controls & secure development', ids: ['nist-800-53', 'nist-800-171', 'nist-800-172', 'nist-ssdf', 'nist-critical-software', 'nist-800-171-rev2'] },
  { id: 'frameworks', name: 'Frameworks', heading: 'Frameworks & programs', ids: ['csf-2', 'cmmc-2', 'nist-ai-rmf', 'dod-rai', 'nist-csf-1.1'] },
  { id: 'assessment', name: 'Assessment', heading: 'Assessment & baselines', ids: ['nist-800-53a', 'nist-800-53b', 'microsoft-zt-maturity'] },
  { id: 'risk', name: 'Risk & FedRAMP', heading: 'Risk & FedRAMP', ids: ['fips-199', 'fips-200', 'nist-800-37', 'fedramp-2026', 'cui-policy', 'fedramp-rev5'] },
  { id: 'architecture', name: 'Architecture', heading: 'Architecture & devices', ids: ['nist-zt', 'dod-zt', 'nist-iot-cybersecurity', 'nist-mobile-threats'] },
  { id: 'threats', name: 'Threats', heading: 'Threats & defense', ids: ['mitre-attack', 'mitre-attack-ics', 'mitre-d3fend'] },
  { id: 'references', name: 'References', heading: 'Additional references', ids: ['cisa-cpg', 'fisma-reference'] }
];
/** Read the full Library-owned index. No new corpus or request. */
export function* libraryEntranceDocuments(librarySearch) {
  const index = librarySearch?.indexed_transport;
  if (index?.format === 'columns-v1' && index.fields?.length && index.columns?.length) {
    const fields = ['id', 'item_id', 'catalog_id', 'control_family', 'taxonomy_tags'];
    const columns = fields.map(field => index.columns[index.fields.indexOf(field)] || []);
    for (let i = 0;i < index.columns[0].length;i++)
      yield Object.fromEntries(fields.map((field, col) => [field, columns[col][i]]));
  }
  else
    yield* librarySearch?.documents || [];
}
/** Complete eligible term pool, with qualified record identities and distinct-record weights. */
export function buildLibraryEntrance(documents, catalogs, taxonomy = new Map()) {
  const names = new Map(catalogs.map(c => [c.id, c.name || c.id])), candidates = new Map();
  const add = (identity, label, category, view, patch, d, context) => {
    if (!label || !d.id)
      return;
    let e = candidates.get(identity);
    if (!e) {
      e = { identity, label, category, view, patch, context, records: new Set() };
      candidates.set(identity, e);
    }
    e.records.add(d.id);
  };
  for (const d of documents) {
    if (!d.catalog_id || !names.has(d.catalog_id))
      continue;
    const publication = names.get(d.catalog_id);
    add('publication:' + d.catalog_id, publication, 'publication', 'catalog-detail', { catalog: d.catalog_id }, d, publication);
    if (d.control_family)
      add('family:' + d.catalog_id + ':' + d.control_family, d.control_family, 'family', 'search', { query: d.control_family, filter: d.catalog_id }, d, d.control_family + ' in ' + publication);
    for (const tag of d.taxonomy_tags || []) {
      const def = taxonomy.get(tag.id) || tag, label = def.label || def.name;
      if (tag.id && label)
        add('topic:' + tag.id, label, ['technology', 'product', 'vendor_brand'].includes(def.dimension) ? 'technology' : 'topic', 'search', { tags: [tag.id] }, d, label);
    }
    if (d.item_id)
      add('item:' + d.id, d.item_id, 'item', 'library-detail', { node: d.id }, d, d.item_id + ' in ' + publication);
  }
  return { schema_version: 1, terms: [...candidates.values()].map(({ records, ...e }) => ({ ...e, count: records.size, weight: Math.min(1.35, .85 + Math.log2(records.size + 1) / 28) })) };
}
export function entranceCapacity(width, height) { const columns = Math.max(1, Math.floor(width / (width < 600 ? 145 : 190))), rows = Math.max(1, Math.floor((height - 50) / 76)); return { columns, rows, limit: columns * rows }; }
export function selectEntranceTerms(terms, turn = 0, limit = terms.length) {
  const groups = ['publication', 'technology', 'topic', 'family', 'item'].map(c => terms.filter(t => t.category === c)), chosen = [];
  for (let slot = 0;chosen.length < Math.min(limit, terms.length) && slot < limit;slot++)
    for (const group of groups) {
      if (!group.length || chosen.length >= limit)
        continue;
      const e = group[(Math.abs(turn) + slot) % group.length];
      if (!chosen.some(c => c.identity === e.identity))
        chosen.push(e);
    }
  return chosen;
}
/** Fit real term bounds along an irregular orbital field, with no overlapping targets. */
export function packEntranceTerms(terms, turn, width, height, measure = (label, size) => label.length * size * .55) {
  if (width < 80 || height < 80)
    return [];
  const capacity = entranceCapacity(width, height), candidates = selectEntranceTerms(terms, turn, capacity.limit * 5), placed = [];
  const availableHeight = height - 48, margin = 8;
  for (let i = 0;i < candidates.length;i++) {
    const term = candidates[i];
    const label = String(term.label).replace(/ Security Technical Implementation Guide$| Security Requirements Guide$/i, '');
    const size = Math.round((width < 600 ? 20 : 27) * (term.category === 'publication' ? 1.2 : term.category === 'item' ? .94 : 1) * term.weight);
    const maxWidth = Math.min(width < 600 ? width * .48 : width * .32, 310), natural = measure(label, size);
    const lines = Math.ceil(natural / Math.max(1, maxWidth - 16));
    const w = Math.min(maxWidth, Math.max(66, natural + 20)), h = Math.max(44, Math.min(3, lines) * size * 1.12 + 12);
    if (lines > 3 || w > width - margin * 2 || h > availableHeight - margin * 2)
      continue;
    for (let attempt = 0;attempt < 90;attempt++) {
      const angle = (i * 2.399963 + attempt * 1.618), radius = Math.sqrt((attempt + .5) / 90);
      const x = (width - w) / 2 + Math.cos(angle) * radius * (width - w - margin * 2) / 2;
      const y = (availableHeight - h) / 2 + Math.sin(angle) * radius * (availableHeight - h - margin * 2) / 2;
      const box = { x, y, w, h };
      if (placed.some(p => x < p.x + p.w + 10 && x + w + 10 > p.x && y < p.y + p.h + 8 && y + h + 8 > p.y))
        continue;
      placed.push({ ...term, label, ...box, fontSize: size });
      break;
    }
    if (placed.length >= capacity.limit)
      break;
  }
  return placed;
}

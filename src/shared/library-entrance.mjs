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
function exactFamilyDestination(catalog, family) {
  return { view: 'catalog-detail', patch: { catalog, family, browseAll: 'true' } };
}

/** Normalize older cached terms at use time, against the current admitted inventory. */
export function libraryEntranceDestination(term, catalogs = []) {
  if (term.category === 'family' && typeof term.identity === 'string' && term.identity.startsWith('family:')) {
    const separator = term.identity.indexOf(':', 'family:'.length);
    const catalog = term.identity.slice('family:'.length, separator);
    const family = separator < 0 ? '' : term.identity.slice(separator + 1);
    if (family && catalogs.some(entry => entry.id === catalog)) return exactFamilyDestination(catalog, family);
  }
  return { view: term.view, patch: term.patch };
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
    if (d.control_family) {
      const destination = exactFamilyDestination(d.catalog_id, d.control_family);
      add('family:' + d.catalog_id + ':' + d.control_family, d.control_family, 'family', destination.view, destination.patch, d, d.control_family + ' in ' + publication);
    }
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
export function entranceCapacity(width, height) {
  const columns = Math.max(1, Math.floor(width / (width < 600 ? 110 : 220)));
  const rows = Math.max(1, Math.floor((height - 48) / 80));
  return { columns, rows, limit: columns * rows };
}
const boundedWeight = term => Math.max(.85, Math.min(1.35, Number.isFinite(term.weight)
  ? term.weight : .85 + Math.log2(Math.max(0, Number(term.count) || 0) + 1) / 28));

/** Balanced types with bounded weighted turns. Every destination retains a turn. */
export function selectEntranceTerms(terms, turn = 0, limit = terms.length) {
  const categories = [...new Set(terms.map(term => term.category))];
  const groups = categories.map(category => {
    const entries = terms.filter(term => term.category === category);
    // More represented content receives more arrival turns, never exclusive access.
    return entries.flatMap(term => Array(1 + Math.floor((boundedWeight(term) - .85) * 4)).fill(term));
  });
  const chosen = [], seen = new Set();
  const wanted = Math.min(Math.max(0, limit), terms.length);
  const tick = Math.abs(Math.trunc(turn));
  const cursor = groups.map(group => Math.floor(tick / Math.max(1, groups.length)) % Math.max(1, group.length));
  const start = tick % Math.max(1, groups.length);
  const exhausted = new Set();
  while (chosen.length < wanted && exhausted.size < groups.length) {
    for (let step = 0; step < groups.length && chosen.length < wanted; step++) {
      const g = (start + step) % groups.length;
      const group = groups[g];
      let found = null;
      for (let attempt = 0; attempt < group.length; attempt++) {
        const term = group[cursor[g]++ % group.length];
        if (!seen.has(term.identity)) { found = term; break; }
      }
      if (!found) { exhausted.add(g); continue; }
      seen.add(found.identity); chosen.push(found);
    }
  }
  return chosen;
}
/** Match natural word wrapping without synchronous DOM reads. Long words can break anywhere. */
function entranceTextLines(label, available, size, category, measure) {
  const widthOf = text => Math.max(measure(text, size, category), category === 'item' ? text.length * size * .63 : 0);
  const space = widthOf(' ');
  let lines = 1, used = 0;
  for (const word of label.trim().split(/\s+/)) {
    const width = widthOf(word);
    if (width <= available) {
      if (used && used + space + width > available) { lines++; used = width; }
      else used += (used ? space : 0) + width;
      continue;
    }
    if (used) { lines++; used = 0; }
    const glyphs = [...word].map(widthOf);
    const total = glyphs.reduce((sum, glyph) => sum + glyph, 0);
    const scale = total ? Math.max(1, width / total) : 1;
    for (const glyph of glyphs) {
      const advance = glyph * scale;
      if (used && used + advance > available) { lines++; used = 0; }
      used += advance;
    }
  }
  return lines;
}

/** Fit real term bounds along an irregular orbital field, with no overlapping targets. */
export function packEntranceTerms(terms, turn, width, height, measure = (label, size, category) => label.length * size * (category === 'item' ? .62 : .55)) {
  if (width < 80 || height < 80)
    return [];
  const capacity = entranceCapacity(width, height), candidates = selectEntranceTerms(terms, turn, capacity.limit * 5), placed = [];
  const availableHeight = height - 48, margin = 8;
  const visibleLabels = new Set();
  const typeCount = new Set(candidates.map(candidate => candidate.category)).size;
  for (let i = 0;i < candidates.length;i++) {
    const term = candidates[i];
    const label = String(term.label).replace(/ Security Technical Implementation Guide$| Security Requirements Guide$/i, '');
    const identityLabel = label.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (visibleLabels.has(identityLabel)) continue;
    if (typeCount > 1 && term.category === 'item' && placed.filter(item => item.category === 'item').length >= Math.max(1, Math.ceil(placed.length / typeCount))) continue;
    const prominence = (boundedWeight(term) - .85) / .5;
    const size = term.category === 'item'
      ? (width < 600 ? 16 : 17) + prominence * 4
      : width < 600 ? 16 + prominence * 10 : 20 + prominence * 22;
    const maxWidth = Math.min(width < 600 ? width * .48 : width * .3, 340), inlinePadding = 24;
    const measured = measure(label, size, term.category);
    // Mono fonts can arrive after the first canvas measurement. Keep IDs wide
    // enough for their actual glyphs, without per-term synchronous layout reads.
    const natural = term.category === 'item' ? Math.max(measured, label.length * size * .63) : measured;
    const w = Math.min(maxWidth, Math.max(66, Math.ceil(natural + inlinePadding)));
    const lines = entranceTextLines(label, Math.max(1, w - inlinePadding), size, term.category, measure);
    const h = Math.max(44, Math.ceil(lines * size * 1.12 + 14));
    if (lines > 3 || w > width - margin * 2 || h > availableHeight - margin * 2)
      continue;
    const attempts = Math.min(360, Math.max(90, capacity.limit * 6));
    for (let attempt = 0;attempt < attempts;attempt++) {
      const angle = (i * 2.399963 + attempt * 1.618), radius = Math.sqrt((attempt + .5) / attempts);
      const x = (width - w) / 2 + Math.cos(angle) * radius * (width - w - margin * 2) / 2;
      const y = (availableHeight - h) / 2 + Math.sin(angle) * radius * (availableHeight - h - margin * 2) / 2;
      const box = { x, y, w, h };
      if (placed.some(p => x < p.x + p.w + 10 && x + w + 10 > p.x && y < p.y + p.h + 8 && y + h + 8 > p.y))
        continue;
      placed.push({ ...term, label, ...box, fontSize: size, singleLine: lines === 1 });
      visibleLabels.add(identityLabel);
      break;
    }
    if (placed.length >= capacity.limit)
      break;
  }
  return placed;
}

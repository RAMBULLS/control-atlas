// Publisher worksheets have different native units. A workbook reader
// returns sheets, and cover pages or legends never count as records.
import readXlsxFile from 'read-excel-file/node';

export const CSF_TRANSITION = 'artifact-nist-csf11-csf20-crosswalk';
export const TRANSITION_FILE = 'data/curated/reference-catalogs/csf-transition.json';
export const CSF_CATALOGS = ['data/csf-subcategories.json', 'data/csf-1.1.json'];

const value = cell => String(cell ?? '').trim();
const header = cell => value(cell).replace(/\s+/g, ' ').replace(/ \(Optional\)$/i, '').toLowerCase();

function table(sheets, name, fields) {
  const selected = sheets.filter(sheet => sheet.sheet === name);
  if (selected.length !== 1) throw new Error(`Missing or ambiguous workbook table: ${name}`);
  const data = selected[0].data;
  const rows = [];
  let positions;
  for (const [index, cells] of data.entries()) {
    if (!positions) {
      const names = cells.map(header);
      if (!fields.every(field => names.includes(field))) continue;
      positions = fields.map(field => names.indexOf(field));
      if (fields.some((field, i) => names.lastIndexOf(field) !== positions[i])) throw new Error(`Ambiguous column in ${name}`);
      continue;
    }
    if (!cells.some(value)) continue;
    const values = positions.map(position => value(cells[position]) || null);
    const locator = `${name}!row-${index + 1}`;
    if (!values[0] || header(values[0]) === fields[0]) throw new Error(`Missing or repeated publisher identity at ${locator}`);
    rows.push({ values, locator });
  }
  if (!rows.length) throw new Error(`Missing columns or empty publisher table: ${name}`);
  return rows;
}

export function worksheetInventory(sheets, profile) {
  if (profile === 'comparison') return {
    records: table(sheets, 'Rev4 Rev5 Compared', ['id', 'title']).length,
    basis: 'Control and enhancement rows in the Revision 4 to Revision 5 comparison worksheet.',
  };
  if (profile === 'supplement') return {
    records: ['CSF to SP 800-53r5', 'PF to SP 800-53r5'].reduce((n, sheet) =>
      n + table(sheets, sheet, ['subcategory']).length, 0),
    basis: 'Cybersecurity Framework and Privacy Framework subcategory rows in the two supplemental worksheets.',
  };
  if (profile !== 'olir' && profile !== 'transition') throw new Error('Unsupported workbook profile');
  const fields = ['focal document element', 'reference document element'];
  if (profile === 'transition') fields.push('comments', 'strength of relationship');
  const rows = table(sheets, 'Relationships', fields);
  return {
    records: rows.length,
    basis: 'Publisher relationship rows with a focal element, including rows without a reference.',
    ...(profile === 'transition' ? {
      relationships: rows.filter(row => row.values[1]).length,
      rows: rows.map(({ values: [current_id, previous_id, comment, strength], locator }) =>
        ({ current_id, previous_id, comment, strength, locator })),
    } : {}),
  };
}

export async function readWorkbookInventory(bytes, profile, readWorkbook = readXlsxFile) {
  if (profile === 'baseline') {
    const { fedrampInventory } = await import('../../tools/importers/native-unit-inventories.mjs');
    const { record_count, memberships } = await fedrampInventory(bytes);
    return {
      records: record_count,
      relationships: Object.values(memberships).reduce((n, ids) => n + ids.length, 0),
      basis: 'Native FedRAMP baselines. Memberships count the distinct controls listed within each baseline.',
    };
  }
  return worksheetInventory(await readWorkbook(bytes), profile);
}

// Resolve each side in the named edition, including group-to-leaf rows.
// An empty reference carries its publisher comment and produces no edge.
export function transitionDocument(rows, source, catalogs) {
  const [current, previous] = catalogs.map(({ records }) =>
    new Set(records.flatMap(row => [row.function_id, row.category_id, row.id]).filter(Boolean)));
  for (const row of rows) {
    if (!current.has(row.current_id) || (row.previous_id && !previous.has(row.previous_id))) {
      throw new Error(`Unresolved CSF transition scope at ${row.locator}`);
    }
    if (!row.previous_id && !row.comment) throw new Error(`Missing publisher disposition at ${row.locator}`);
  }
  return { source, rows };
}

export function admittedRelationships(map, url, sha256) {
  if (map.source_artifact !== url || map.checksum !== sha256 || !Array.isArray(map.relationships)) {
    throw new Error('Mapping does not match the admitted publisher bytes');
  }
  return map.relationships.length;
}

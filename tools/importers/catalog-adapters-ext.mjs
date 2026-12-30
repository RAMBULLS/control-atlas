import { normalize80053Id } from '../normalizers/oscal-normalize.mjs';
import readXlsxFile from 'read-excel-file/node';
import { strictConditionalFetch } from '../../scripts/lib/strict-conditional-fetch.mjs';
import { fetchBaselineProfiles } from '../../scripts/lib/nist-baseline-profiles.mjs';

export const FEDRAMP_BASELINE_WORKBOOK_URL = 'https://www.fedramp.gov/legacy/assets/LEGACY%20FedRAMP_Security_Controls_Baseline.xlsx';
const FEDRAMP_BASELINE_SHEETS = {
  LOW: 'Low Baseline',
  MODERATE: 'Moderate Baseline',
  HIGH: 'High Baseline',
  'LI-SAAS': 'LI-SaaS Baseline',
};

function normalizeWorkbookControlId(value) {
  return normalize80053Id(String(value || '').trim().replace(/\s*\((\d+)\)$/, '.$1'));
}

export function parseFedrampBaselineWorkbookSheets(sheets) {
  const byName = new Map(sheets.map((sheet) => [sheet.sheet, sheet.data]));
  return Object.fromEntries(
    Object.entries(FEDRAMP_BASELINE_SHEETS).map(([baseline, sheetName]) => {
      const rows = byName.get(sheetName);
      if (!rows) throw new Error(`FedRAMP baseline workbook is missing sheet: ${sheetName}`);
      const idColumn = baseline === 'LI-SAAS' ? 1 : 2;
      const controls = rows
        .map((row) => normalizeWorkbookControlId(row[idColumn]))
        .filter((id) => /^(AC|AT|AU|CA|CM|CP|IA|IR|MA|MP|PE|PL|PM|PS|PT|RA|SA|SC|SI|SR)-\d+(?:\.\d+)?$/.test(id));
      if (controls.length === 0) throw new Error(`FedRAMP baseline sheet has no control IDs: ${sheetName}`);
      return [baseline, [...new Set(controls)].sort()];
    }),
  );
}

export function parseFedrampBaselineWorkbookDetails(sheets) {
  const byName = new Map(sheets.map((sheet) => [sheet.sheet, sheet.data]));
  const details = {};
  for (const [baseline, name] of Object.entries(FEDRAMP_BASELINE_SHEETS)) {
    const rows = byName.get(name);
    if (!rows) throw new Error(`FedRAMP baseline workbook is missing sheet: ${name}`);
    const idColumn = baseline === 'LI-SAAS' ? 1 : 2;
    details[baseline] = rows.flatMap((row, index) => {
      const id = normalizeWorkbookControlId(row[idColumn]);
      if (!/^[A-Z]{2}-\d+(?:\.\d+)?$/.test(id)) return [];
      const value = (column) => row[column] == null ? null : String(row[column]).trim() || null;
      return [{ control_id: id, locator: `${name}!row-${index + 1}`,
        ...(baseline === 'LI-SAAS' ? { action: value(3), comments: value(4) }
          : { parameters: value(6), additional_requirements: value(7), parameter_marker: value(8), monitoring_periodicity: value(9) }) }];
    });
  }
  const key = byName.get('Key to LI-SaaS Baseline');
  if (!key) throw new Error('FedRAMP LI-SaaS tailoring key is missing');
  details.key = key.flatMap((row, index) => {
    const cells = row.filter((value) => value != null && String(value).trim()).map(String);
    return cells.length === 2 && ['FED', 'NSO', 'Document and Assess', 'Document and Assess (Conditional)', 'Attest'].includes(cells[0])
      ? [{ symbol: cells[0], meaning: cells[1], locator: `Key to LI-SaaS Baseline!row-${index + 1}` }] : [];
  });
  if (details.key.length !== 5) throw new Error('FedRAMP LI-SaaS tailoring key is incomplete');
  return details;
}

export async function retrieveFedrampBaselineWorkbook(fetchImpl = strictConditionalFetch) {
  const response = await fetchImpl(FEDRAMP_BASELINE_WORKBOOK_URL);
  if (!response.ok) {
    throw new Error(`FedRAMP baseline fetch returned status ${response.status} for ${FEDRAMP_BASELINE_WORKBOOK_URL}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function fetchFedrampBaselineMembership({ includeDetails = false, bytes } = {}) {
  const workbook = bytes ?? await retrieveFedrampBaselineWorkbook();
  const sheets = await readXlsxFile(workbook, { getSheets: true });
  const membership = parseFedrampBaselineWorkbookSheets(sheets);
  return includeDetails ? { membership, details: parseFedrampBaselineWorkbookDetails(sheets) } : membership;
}

export async function fetch80053BBaselines(fetchImpl = strictConditionalFetch) {
  return (await fetchBaselineProfiles(fetchImpl)).membership;
}

export function enrichCatalogMetadata(records, enrichment = {}) {
  return records.map((record) => ({
    ...record,
    metadata: {
      ...(record.metadata || {}),
      ...enrichment[record.id],
    },
  }));
}

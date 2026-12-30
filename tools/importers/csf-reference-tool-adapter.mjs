import readXlsxFile from 'read-excel-file/node';
import { createHash } from 'node:crypto';

const SUBCATEGORY_ID = /^([A-Z]{2}\.[A-Z]{2}-\d{2}):\s*(.+)$/;
const WITHDRAWN_SUBCATEGORY = /^\[Withdrawn:\s+[^\]]+\]$/;

function lines(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function parseCsfReferenceToolRows(rows, { requireHierarchy = false } = {}) {
  if (!Array.isArray(rows) || rows.length < 3) {
    throw new Error('CSF Reference Tool export is missing its Core worksheet rows');
  }
  const header = rows.findIndex((row) => row?.[0] === 'Function' && row?.[2] === 'Subcategory');
  if (header === -1) throw new Error('CSF Reference Tool export is missing the Core column headers');

  const records = new Map();
  const rawIds = new Set();
  const excluded = [];
  let functionId;
  let categoryId;
  for (const row of rows.slice(header + 1)) {
    if (row?.[0]) {
      functionId = String(row[0]).match(/\(([A-Z]{2})\)/)?.[1];
      categoryId = undefined;
    }
    if (row?.[1]) categoryId = String(row[1]).match(/\(([A-Z]{2}\.[A-Z]{2})\)/)?.[1];
    const subcategoryMatch = String(row?.[2] || '').match(SUBCATEGORY_ID);
    if (!subcategoryMatch) {
      if (String(row?.[2] || '').trim()) throw new Error('Invalid CSF Reference Tool subcategory row');
      continue;
    }
    const [, id, title] = subcategoryMatch;
    if (rawIds.has(id)) throw new Error(`CSF Reference Tool export repeats subcategory ${id}`);
    rawIds.add(id);
    // The publisher's CSF 2.0 worksheet also enumerates withdrawn legacy
    // subcategories. Their explicit status text, not imported IDs, sets scope.
    if (WITHDRAWN_SUBCATEGORY.test(title.trim())) {
      excluded.push({ id, reason: title.trim() });
      continue;
    }
    const category = id.split('-')[0];
    const fn = category.split('.')[0];
    if ((requireHierarchy || functionId || categoryId) && (functionId !== fn || categoryId !== category)) {
      throw new Error(`CSF Reference Tool parent mismatch for ${id}`);
    }
    records.set(id, {
      function_id: fn, category_id: category,
      title: title.trim(),
      implementation_examples: lines(row?.[3]),
      informative_references: lines(row?.[4]),
    });
  }

  if (!records.size) throw new Error('CSF Reference Tool export contains no active subcategories');
  return { records, raw_ids: [...rawIds], excluded };
}

export async function parseCsfReferenceToolWorkbook(buffer) {
  const workbook = await readXlsxFile(buffer);
  const core = workbook.find((sheet) => String(sheet.sheet).trim() === 'CSF 2.0');
  if (!core) throw new Error('CSF Reference Tool export is missing the "CSF 2.0" worksheet');
  return parseCsfReferenceToolRows(core.data, { requireHierarchy: true });
}

export function enrichCsfCatalogFromReferenceTool(records, referenceTool) {
  const rawIds = referenceTool.raw_ids || [...referenceTool.records.keys()];
  const sourceIds = new Set(records.map((record) => record.id));
  const missingFromExport = [...sourceIds].filter((id) => !referenceTool.records.has(id));
  const missingFromCatalog = [...referenceTool.records.keys()].filter((id) => !sourceIds.has(id));
  if (sourceIds.size !== records.length) throw new Error('CSF catalog repeats subcategory identifiers');
  if (missingFromCatalog.length) throw new Error(`CSF catalog is missing publisher subcategories: ${missingFromCatalog.join(', ')}.`);
  if (missingFromExport.length) {
    throw new Error(
      `CSF Reference Tool export is missing active OSCAL identifiers: ${missingFromExport.join(', ')}.`,
    );
  }

  const activeFunctions = new Set();
  const activeCategories = new Set();
  let implementationExamples = 0;
  let informativeReferences = 0;
  const enrichedRecords = records.map((record) => {
    const exportRecord = referenceTool.records.get(record.id);
    if (record.function_id !== exportRecord.function_id || record.category_id !== exportRecord.category_id) {
      throw new Error(`CSF Reference Tool and OSCAL parent identifiers disagree for ${record.id}`);
    }
    if (record.description !== exportRecord.title) {
      throw new Error(`CSF Reference Tool and OSCAL title disagree for ${record.id}`);
    }
    activeFunctions.add(record.function_id);
    activeCategories.add(record.category_id);
    implementationExamples += exportRecord.implementation_examples.length;
    informativeReferences += exportRecord.informative_references.length;
    return {
      ...record,
      metadata: {
        ...(record.metadata || {}),
        implementation_examples: exportRecord.implementation_examples,
        informative_references: exportRecord.informative_references,
        primary_artifact_id: 'artifact-nist-csf-reference-tool-export',
        contributing_artifact_ids: ['artifact-nist-csf-2'],
      },
    };
  });
  if (!enrichedRecords.length) throw new Error('No active CSF records to reconcile');
  return {
    records: enrichedRecords,
    publisher_inventory: {
      raw_count: rawIds.length,
      eligible_count: referenceTool.records.size,
      imported_count: enrichedRecords.length,
      excluded: referenceTool.excluded || [],
      raw_identity_sha256: `sha256:${createHash('sha256').update(JSON.stringify([...rawIds].sort())).digest('hex')}`,
      imported_identity_sha256: `sha256:${createHash('sha256').update(JSON.stringify([...sourceIds].sort())).digest('hex')}`,
    },
    reconciliation: {
      functions: activeFunctions.size,
      categories: activeCategories.size,
      subcategories: referenceTool.records.size,
      implementation_examples: implementationExamples,
      informative_references: informativeReferences,
    },
  };
}

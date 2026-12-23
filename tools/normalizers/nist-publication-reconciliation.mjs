import publications from '../../data/curated/nist-final-publications.json' with { type: 'json' };
import { isDeepStrictEqual } from 'node:util';

const comparable = (text) => String(text || '').toLowerCase().replace(/\u00ad/g, '').replace(/[^a-z0-9]/g, '');

export function reviewedNistPublication(catalog, family) {
  const publication = publications.publications[family];
  const declared = family === '172' ? /Enhanced Security Requirements for Protecting Controlled Unclassified Information/i
    : /Protecting Controlled Unclassified Information in Nonfederal Systems and Organizations/i;
  return publication && catalog && (catalog.uuid === publication.oscal_uuid || declared.test(catalog.metadata?.title || '')) ? publication : null;
}

export function reconcileNistPublication(catalog, records, family) {
  const publication = reviewedNistPublication(catalog, family);
  if (!publication) return;
  for (const record of records) {
    if (record.status !== 'withdrawn') reconcileAssessment(record, publication.assessment, family);
    const row = publication.active[record.id];
    if (row) {
      if (comparable(record.description) === comparable(row.description)) continue;
      if (catalog.uuid !== publication.oscal_uuid || catalog.metadata?.version !== publication.oscal_version
        || record.description !== row.reviewed_oscal_description) {
        throw new Error(`Unreviewed NIST electronic/final publication difference: ${family} ${record.id}`);
      }
      record.metadata ||= {};
      record.metadata.publisher_reconciliation = {
        electronic_description: record.description,
        document: publication.document,
        sha256: publication.sha256,
        bytes: publication.bytes,
        page: row.page,
        printed_page: row.printed,
      };
      record.description = row.description;
      // These offsets follow the final publication's actual clause labels.
      let offset = 0;
      const roots = [];
      for (const [index, clause] of row.clauses.entries()) {
        const label = clause.match(/^([a-z]|\d+)\.\s+/)?.[1];
        const text = clause.replace(/^(?:[a-z]|\d+)\.\s+/, '');
        const start = offset;
        const part = { id: `pdf-${record.id}-${index}`, ...(label ? { label } : {}), start, end: start + text.length, children: [] };
        offset = part.end + 1;
        if (label && /^\d+$/.test(label) && roots.length) roots.at(-1).children.push(part);
        else roots.push(part);
      }
      record.metadata.control_statement_parts = roots;
    }
    const withdrawal = publication.withdrawn[record.id];
    if (withdrawal) {
      assertWithdrawalDestinations(record, withdrawal, family);
      const metadata = record.metadata.publisher_withdrawal;
      metadata.published_notice = withdrawal.source;
      metadata.published_relationship = withdrawal.relationship;
      metadata.publication = {
        document: publication.document,
        sha256: publication.sha256,
        bytes: publication.bytes,
        page: withdrawal.page,
        printed_page: withdrawal.printed,
      };
    }
  }
}

function assertWithdrawalDestinations(record, withdrawal, family) {
  const metadata = record.metadata?.publisher_withdrawal;
  const normalize = (id) => id.replace(/\d+/g, (number) => String(Number(number)));
  const expected = withdrawal.targets.map((id) => ({
    id: normalize(id), catalog: id.endsWith('E') ? 'nist-800-172' : family === '172' ? 'nist-800-171' : 'nist-800-171',
  }));
  const actual = (metadata?.references || []).filter((reference) => reference.target_id || reference.cited_id)
    .map((reference) => ({ id: reference.target_id || reference.cited_id, catalog: reference.target_catalog || reference.cited_catalog }));
  const ordered = (items) => [...items].sort((a, b) => `${a.catalog}:${a.id}`.localeCompare(`${b.catalog}:${b.id}`));
  if (record.status !== 'withdrawn' || !isDeepStrictEqual(ordered(actual), ordered(expected))) {
    throw new Error(`Unreviewed NIST withdrawal destinations: ${family} ${record.id}`);
  }
}

function reconcileAssessment(record, assessment, family) {
  if (!assessment) return;
  record.metadata ||= {};
  record.metadata.assessment_references = [{ creator: 'NIST', title: `SP 800-${family}A Rev. 3`, location: assessment.document }];
  const row = assessment.rows[record.id];
  if (!row) return;
  const source = { document: assessment.document, sha256: assessment.sha256, bytes: assessment.bytes, page: row.page, printed_page: row.printed_page };
  const methods = record.metadata.assessment_method_details ||= [];
  for (const method of row.missing_methods || []) {
    // A future native method takes precedence over an attributed supplement.
    if (!methods.some((entry) => entry.method.toUpperCase() === method.method)) {
      methods.push({ method: method.method, objects: method.objects, selection_instruction: 'Select from', publisher_text: method.publisher_text, source });
    }
  }
  if (row.method) {
    const method = methods.find((entry) => entry.method.toUpperCase() === row.method);
    if (!method || !isDeepStrictEqual(method.objects, row.reviewed_objects) && !isDeepStrictEqual(method.objects, row.objects)) {
      throw new Error(`Unreviewed NIST assessment objects: ${family} ${record.id}`);
    }
    if (!isDeepStrictEqual(method.objects, row.objects)) {
      method.electronic_objects = method.objects;
      method.objects = row.objects;
      method.selection_instruction = 'Select from';
      method.publisher_text = row.publisher_text;
      method.source = source;
    }
  }
  if (row.printed_objectives) {
    const objectives = record.metadata.assessment_objectives || [];
    const expected = row.reviewed_objectives;
    const additional = {
      label: row.printed_objectives[3][0],
      prose: row.printed_objectives[3][1],
      source,
    };
    if (isDeepStrictEqual(objectives, expected)) objectives.push(additional);
    else if (!isDeepStrictEqual(objectives, [...expected, additional])) throw new Error(`Unreviewed NIST assessment objectives: ${family} ${record.id}`);
  }
}

export function assertReviewedNistDescription(catalog, record, family, electronicMatches = false) {
  const publication = reviewedNistPublication(catalog, family);
  if (!publication) return false;
  const row = publication.active[record.id];
  const withdrawal = publication.withdrawn[record.id];
  if (withdrawal) {
    assertWithdrawalDestinations(record, withdrawal, family);
    if (record.metadata.publisher_withdrawal.published_notice !== withdrawal.source
      || record.metadata.publisher_withdrawal.published_relationship !== withdrawal.relationship) {
      throw new Error(`Lost final NIST withdrawal wording: ${family} ${record.id}`);
    }
  }
  if (!row) return false;
  if (comparable(record.description) !== comparable(row.description)) {
    throw new Error(`Lost final NIST publication clause: ${family} ${record.id}`);
  }
  if (row.reviewed_oscal_description && !electronicMatches
    && record.metadata?.publisher_reconciliation?.electronic_description !== row.reviewed_oscal_description) {
    throw new Error(`Lost electronic publication provenance: ${family} ${record.id}`);
  }
  const assessment = publication.assessment?.rows[record.id];
  const methods = record.metadata?.assessment_method_details || [];
  for (const expected of assessment?.missing_methods || []) {
    const method = methods.find((entry) => entry.method.toUpperCase() === expected.method);
    if (!method || !isDeepStrictEqual(method.objects, expected.objects)) throw new Error(`Lost final NIST assessment method: ${family} ${record.id}`);
  }
  if (assessment?.method) {
    const method = methods.find((entry) => entry.method.toUpperCase() === assessment.method);
    if (!method || !isDeepStrictEqual(method.objects, assessment.objects)) throw new Error(`Lost final NIST assessment objects: ${family} ${record.id}`);
  }
  if (assessment?.printed_objectives) {
    const objectives = record.metadata?.assessment_objectives || [];
    if (objectives.length !== 4 || objectives[3].label !== assessment.printed_objectives[3][0]
      || objectives[3].prose !== assessment.printed_objectives[3][1]) {
      throw new Error(`Lost final NIST assessment objective: ${family} ${record.id}`);
    }
  }
  return true;
}

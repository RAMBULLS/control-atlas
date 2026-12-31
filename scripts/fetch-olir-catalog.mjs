#!/usr/bin/env node
// spec §5 — full OLIR discovery: retrieve each applicable Final record's
// NIST detail, then download and parse every deterministically reachable
// structured submission. Entries without an obtainable structured artifact
// remain quarantined with their exact retrieval evidence.
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRegisteredOlirFetch, olirAvailability, parseOlirStructuredArtifact, retrieveStructuredOlirArtifact } from '../tools/relationship-builders/olir-retrieval.mjs';
import { classifyFailure, isTransientStatus } from './lib/retry-policy.mjs';
import { strictConditionalFetch } from './lib/strict-conditional-fetch.mjs';
import { fileHashes, inputLedger, projectJson, registryIdentity } from './lib/accepted-inputs.mjs';
import { writeJsonAtomically } from './lib/write-json-atomically.mjs';
import { CATALOGS, buildNodes } from './build-framework-data.mjs';
import { loadSourceRegistry } from '../tools/validators/source-registry.mjs';
import { buildOlirNativeContext } from '../tools/relationship-builders/olir-native-context.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG_URL =
  'https://csrc.nist.gov/extensions/nudp/services/json/olir/informative-reference-catalog';
const OLIR_API_ROOT = 'https://csrc.nist.gov/extensions/nudp/services/json/olir';

// focusDocName (exact, as returned by the live API) -> Control Atlas catalog_id.
// Only current/2.0-era publication titles resolve; legacy titles (e.g. CSF 1.1's
// "Framework for Improving Critical Infrastructure Cybersecurity", or 800-53
// Rev 3/4's "...for Federal Information Systems and Organizations") are
// intentionally excluded — spec §4 rejects CSF-1.1-only identifiers from the
// active CSF 2.0 catalog, and the same "current publication only" rule applies
// to every other framework here.
const FOCAL_CATALOG_MAP = new Map([
  ['NIST Cybersecurity Framework', 'csf-2'],
  ['Security and Privacy Controls for Information Systems and Organizations', 'nist-800-53'],
  ['Protecting Controlled Unclassified Information in Nonfederal Systems and Organizations', 'nist-800-171'],
  ['Artificial Intelligence Risk Management Framework (AI RMF 1.0)', 'nist-ai-rmf'],
  ['Secure Software Development Framework (SSDF): Recommendations for Mitigating the Risk of Software Vulnerabilities', 'nist-ssdf'],
]);

// NIST's stated preference order (spec §5 / CSRC OLIR program guidance).
function authorityTier(entry) {
  const owner = entry.authorityDescription === 'Owner';
  const nist = /national institute of standards and technology|^nist\b/i.test(entry.developer || '');
  const govAdjacent = /nist|dod|cisa|omb|nara|gsa|department|agency|administration/i.test(entry.developer || '')
    && entry.submissionCategoryDescription === 'Public Sector';
  if (entry.statusDescription === 'Final') {
    if (owner && nist) return { tier: 1, label: 'NIST owner-authority Final' };
    if (owner && govAdjacent) return { tier: 2, label: 'Other government owner-authority Final' };
    if (govAdjacent) return { tier: 3, label: 'Other government Final' };
    if (owner) return { tier: 4, label: 'Validated third-party Final' };
    return { tier: 7, label: 'Community candidate Final' };
  }
  if (entry.statusDescription === 'Draft') return { tier: 5, label: 'Draft' };
  if (entry.statusDescription === 'Work-in-progress Draft') return { tier: 6, label: 'Derived non-authoritative (work-in-progress)' };
  return { tier: 7, label: `Community candidate (${entry.statusDescription || 'unknown status'})` };
}

function quarantineReason(entry, catalogId) {
  if (!catalogId) {
    return `focal document "${entry.focusDocName}" is not a Control Atlas catalog (current-publication scope only)`;
  }
  if (entry.statusDescription !== 'Final') {
    return `OLIR status is "${entry.statusDescription}", not Final — held out of the published graph pending NIST finalization`;
  }
  return 'no public relationship mapping discovered at the registered submission locations; see retrieval evidence';
}

async function mapWithConcurrency(items, limit, work) {
  const output = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        output[index] = await work(items[index]);
      }
    }),
  );
  return output;
}

// These publisher fields completely describe a submission before retrieval.
// The corresponding stored values may differ after a partial failure. In
// that case their proof will miss and the live catalog wins on the next run.
const entryFields = Object.entries({
  informativeReferenceFrameworkVersionId: 'id', frameworkVersionIdentifier: 'framework_version_identifier',
  referenceName: 'name', focusDocName: 'focal_document', shortName: 'reference_document_version',
  version: 'version', statusDescription: 'status', authorityDescription: 'authority_description',
  submissionCategoryDescription: 'submission_category', developer: 'developer', posted_date: 'posted_date',
  referenceDate: 'reference_date', referenceUrl: 'submission_artifact_url',
});

export async function catalogEntries(response, previousItems, ledger) {
  const previous = previousItems.map(item =>
    Object.fromEntries(entryFields.map(([field, key]) => [field, item[key]])));
  return projectJson(response, CATALOG_URL, {
    ledger, name: 'olir-inventory', previous,
    select(body) {
      const entries = body?.response?.searchResults;
      if (!Array.isArray(entries) || entries.length === 0) throw new Error('OLIR catalog API returned no entries');
      return entries.map(entry => Object.fromEntries(entryFields.map(([field]) => [field, entry[field]])));
    },
  });
}

async function retrieveDetail(id, { ledger, prior, detailFetch = strictConditionalFetch }) {
  const url = `${OLIR_API_ROOT}/informative-reference-catalog/details/${id}`;
  try {
    const response = await detailFetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`OLIR detail ${id} missing (${response.status})`);
    return await projectJson(response, url, {
      ledger, name: 'olir-detail',
      previous: (prior?.latest_retrieval_attempts || prior?.retrieval_attempts)?.[0],
      select(body) {
        const detail = body?.response?.[0];
        if (!detail) throw new Error(`OLIR detail ${id} missing (${response.status})`);
        return {
          kind: 'NIST catalog detail endpoint',
          url,
          status: response.status,
          final_url: response.url,
          json_file_url: detail.jsonFileUrl || null,
          publisher_sha256: detail.jsonSha256 ? `sha256:${String(detail.jsonSha256).toLowerCase()}` : null,
          submission_url: detail.webSite || null,
          reference_url: detail.referenceUrl || null,
          mapping_summary: detail.summary || null,
          mapping_comment: detail.comment || null,
        };
      },
    });
  } catch (error) {
    return { kind: 'NIST catalog detail endpoint', url, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function retrieveOlirEntry(entry, options = {}) {
  const id = entry.informativeReferenceFrameworkVersionId;
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid OLIR submission identity');
  const detail = options.retrieveDetail ? await options.retrieveDetail(id) : await retrieveDetail(id, options);
  // Reference URLs describe the publication being mapped. They are not
  // submission artifacts, even when that publication offers other workbooks.
  const candidates = [detail.json_file_url, detail.submission_url];
  const retrieved = await retrieveStructuredOlirArtifact(candidates, {
    focalCatalogId: FOCAL_CATALOG_MAP.get(entry.focusDocName),
    sourceIdentifier: entry.frameworkVersionIdentifier,
    ledger: options.ledger,
    // A checked page or listing can be identical while its child workbook
    // is missing or newly available. Reuse only the hash-bound discovery.
    // The downloader still checks the registered child on every run.
    previousAttempts: options.prior?.latest_retrieval_attempts ?? options.prior?.retrieval_attempts,
    fetchImpl: options.fetchImpl || createRegisteredOlirFetch(candidates),
  });
  const attempts = [detail, ...retrieved.attempted];
  if (!retrieved.artifact) return {
    attempts, mapping: null,
    unsupported: !detail.json_file_url && attempts.every((attempt) => !attempt.error && attempt.status >= 200 && attempt.status < 300),
    unavailable_reason: 'no public relationship mapping could be downloaded from the registered NIST submission locations',
  };
  const mapFile = `maps/olir/${id}.json`;
  const inputs = [id, entry.focusDocName, entry.frameworkVersionIdentifier, entry.shortName, entry.version,
    detail.publisher_sha256, retrieved.artifact.url, retrieved.artifact.content_type, retrieved.artifact.sha256];
  const output = mapping => [mapping, ...fileHashes([join(options.root || ROOT, mapFile)])];
  const prior = options.prior?.artifact;
  if (prior?.map_file === mapFile && options.ledger?.matches('submission', inputs, () => output(prior))) {
    return { attempts, mapping: prior, reused: true, unavailable_reason: null };
  }
  try {
    const parsed = await parseOlirStructuredArtifact(retrieved.artifact, { focalCatalogId: FOCAL_CATALOG_MAP.get(entry.focusDocName) });
    if (!parsed.relationships.length) {
      return { attempts, mapping: null, parse_failed: true, unavailable_reason: `downloaded structured artifact contains no parseable OLIR relationships (${parsed.parser})` };
    }
    const document = {
      schema_version: '1.0',
      olir_id: id,
      source_artifact: retrieved.artifact.url,
      sha256: retrieved.artifact.sha256,
      byte_length: retrieved.artifact.bytes.length,
      parser: parsed.parser,
      extraction_scope: parsed.parser === 'olir-html' ? 'published_html_relationships' : 'structured_artifact',
      relationships: parsed.relationships,
      ...(parsed.unpaired_focal_rows ? { unpaired_focal_rows: parsed.unpaired_focal_rows } : {}),
    };
    return {
      attempts,
      document,
      commit: mapping => options.ledger?.record('submission', inputs, () => output(mapping)),
      mapping: {
        map_file: mapFile,
        artifact_url: retrieved.artifact.url,
        checksum: retrieved.artifact.sha256,
        byte_length: retrieved.artifact.bytes.length,
        parser: parsed.parser,
        extraction_scope: parsed.parser === 'olir-html' ? 'published_html_relationships' : 'structured_artifact',
        relationship_count: parsed.relationships.length,
        relationship_semantics: [...new Set(parsed.relationships.map((relationship) => relationship.relationship_type))].sort(),
      },
      unavailable_reason: null,
    };
  } catch (error) {
    return { attempts, mapping: null, parse_failed: true, unavailable_reason: `downloaded artifact could not be parsed as an OLIR relationship mapping: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * Why a previously accepted submission could not be refreshed. Transient means
 * a later run may well succeed; publisher_unavailable means NIST answered and
 * no importable mapping is published there now.
 */
export function classifyOlirRetention(retrieval) {
  const transient = (retrieval?.attempts || []).some((attempt) =>
    (attempt.error && classifyFailure({ message: String(attempt.error) }) === 'transient') || isTransientStatus(attempt.status));
  return transient ? 'transient' : 'publisher_unavailable';
}

export function validateOlirCandidate(retrievalById, previousItems = []) {
  const previouslyIngested = new Set(previousItems.filter((item) => item.ingested).map((item) => item.id));
  for (const [id, retrieval] of retrievalById) {
    const detail = retrieval.attempts?.[0];
    const successful = (attempt) => !attempt.error && Number.isInteger(attempt.status) && attempt.status >= 200 && attempt.status < 300;
    // The catalog includes publisher pointers that never supplied an importable
    // mapping. Keep those entries and their failure evidence as quarantined;
    // they must not prevent unrelated mappings from refreshing. Existing
    // published mappings still cannot disappear or silently regress.
    if (!detail || !successful(detail)
      || (previouslyIngested.has(id) && (!retrieval.mapping || retrieval.parse_failed))) {
      throw new Error(`OLIR refresh incomplete for ${id}: ${retrieval.unavailable_reason || detail?.error || 'missing expected detail or artifact'}`);
    }
  }
}

export function retainOlirSubmissions(retrievalById, previousItems, readMap) {
  const result = new Map(retrievalById);
  for (const previous of previousItems.filter((item) => item.ingested)) {
    const retrieval = result.get(previous.id);
    if (!retrieval || (retrieval.mapping && !retrieval.parse_failed)) continue;
    const expectedPath = `maps/olir/${previous.id}.json`;
    if (!Number.isSafeInteger(previous.id) || previous.map_file !== expectedPath || previous.artifact?.map_file !== expectedPath) {
      throw new Error(`OLIR ${previous.id}: invalid retained mapping path`);
    }
    const bytes = readMap(expectedPath);
    const document = JSON.parse(bytes.toString('utf8'));
    if (document.olir_id !== previous.id || document.sha256 !== previous.artifact.checksum ||
      document.byte_length !== previous.artifact.byte_length ||
      !Array.isArray(document.relationships) || !document.relationships.length ||
      document.relationships.length !== previous.artifact.relationship_count) {
      throw new Error(`OLIR ${previous.id}: retained mapping evidence mismatch`);
    }
    result.set(previous.id, {
      ...retrieval, mapping: structuredClone(previous.artifact), parse_failed: false,
      retainedBytes: bytes, retainedItem: structuredClone(previous),
    });
  }
  return result;
}

export async function fetchOlirCatalog() {
  const response = await strictConditionalFetch(CATALOG_URL);
  if (!response.ok) throw new Error(`OLIR catalog fetch failed (${response.status})`);
  const manifestPath = join(ROOT, 'data', 'olir-catalog-manifest.json');
  const previousItems = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, 'utf8')).processed_items || [] : [];
  const ledger = inputLedger();
  const entries = await catalogEntries(response, previousItems, ledger);
  const applicableFinalEntries = entries.filter(
    (entry) =>
      entry.statusDescription === 'Final' &&
      FOCAL_CATALOG_MAP.has(entry.focusDocName),
  );
  const generatedAt = new Date().toISOString();
  const priorById = new Map(previousItems.map(item => [item.id, item]));
  if (new Set(entries.map(entry => entry.informativeReferenceFrameworkVersionId)).size !== entries.length) {
    throw new Error('Duplicate OLIR submission identity');
  }
  const retrievedById = new Map(
    (await mapWithConcurrency(applicableFinalEntries, 6, async (entry) => [
      entry.informativeReferenceFrameworkVersionId,
      await retrieveOlirEntry(entry, { ledger, prior: priorById.get(entry.informativeReferenceFrameworkVersionId) }),
    ])).map(([id, retrieval]) => [id, retrieval]),
  );
  const retrievalById = retainOlirSubmissions(retrievedById, previousItems,
    (path) => readFileSync(join(ROOT, path)));
  validateOlirCandidate(retrievalById, previousItems);

  const processed_items = entries.map((entry) => {
    const id = entry.informativeReferenceFrameworkVersionId;
    const catalogId = FOCAL_CATALOG_MAP.get(entry.focusDocName) || null;
    const authority = authorityTier(entry);
    const retrieval = retrievalById.get(id);
    const ingested = retrieval?.mapping || null;
    const retrieval_attempts = retrieval?.attempts || [];
    const attemptSummary = retrieval_attempts
      .map((attempt) => `${attempt.kind} ${attempt.status ?? attempt.error ?? 'not reached'}`)
      .join('; ');

    if (retrieval?.retainedItem) {
      const prior = retrieval.retainedItem.retention;
      return {
        ...retrieval.retainedItem,
        refresh_status: 'retained_last_good',
        availability: olirAvailability(retrievedById.get(id)),
        refresh_error: retrieval.unavailable_reason || 'Mapping could not be refreshed',
        latest_retrieval_attempts: retrieval_attempts,
        retention: {
          cause: classifyOlirRetention(retrievedById.get(id)),
          first_retained_at: prior?.first_retained_at || generatedAt,
          consecutive_refreshes: (prior?.consecutive_refreshes || 0) + 1,
        },
      };
    }

    return {
      ...Object.fromEntries(entryFields.map(([field, key]) => [key, entry[field]])),
      resolved_catalog_id: catalogId,
      authority_tier: authority.tier,
      authority_tier_label: authority.label,
      mapping_model: ingested?.relationship_semantics?.join(', ') || null,
      ingested: Boolean(ingested),
      availability: !catalogId ? 'outside_catalog_scope' : entry.statusDescription !== 'Final' ? 'not_final' : olirAvailability(retrieval),
      map_file: ingested?.map_file || null,
      artifact_id: null,
      artifact: ingested,
      quarantine_reason: ingested
        ? null
        : retrieval?.unavailable_reason
          ? `${retrieval.unavailable_reason}; retrieval evidence: ${attemptSummary}`
          : quarantineReason(entry, catalogId),
      retrieval_attempts,
    };
  });

  const manifest = {
    generated_at: generatedAt,
    source: 'https://csrc.nist.gov/projects/olir/informative-reference-catalog',
    api_endpoint: CATALOG_URL,
    total_entries: entries.length,
    final_count: processed_items.filter((item) => item.status === 'Final').length,
    applicable_final_count: processed_items.filter(
      (item) => item.status === 'Final' && item.resolved_catalog_id,
    ).length,
    ingested_count: processed_items.filter((item) => item.status === 'Final' && item.resolved_catalog_id && item.ingested).length,
    quarantined_count: processed_items.filter((item) => !item.ingested).length,
    unresolved_count: processed_items.filter(
      (item) => item.status === 'Final' && item.resolved_catalog_id && !item.ingested,
    ).length,
    retained_count: processed_items.filter((item) => item.refresh_status === 'retained_last_good').length,
    processed_items,
  };

  // The complete candidate is validated before replacing any last-good map.
  // The outer source transaction owns rollback if a filesystem write fails.
  const focalCatalogs = new Set(processed_items.filter((item) => item.ingested).map((item) => item.resolved_catalog_id));
  if (focalCatalogs.has('nist-800-171')) focalCatalogs.add('nist-800-171-rev2');
  const catalogs = CATALOGS.filter(([, id]) => focalCatalogs.has(id));
  const accepted = [...retrievalById.values()].filter(retrieval => retrieval.mapping);
  const manifestInputs = processed_items.filter(item => item.ingested)
    .map(({ retrieval_attempts, latest_retrieval_attempts, retention, refresh_error, ...item }) => item);
  const registryDocument = JSON.parse(readFileSync(join(ROOT, 'data/source-registry.json'), 'utf8'));
  const focalOutputs = () => fileHashes([
    ...catalogs.map(([file]) => join(ROOT, 'data', file)),
    ...accepted.map(row => join(ROOT, row.mapping.map_file)),
  ]).concat(registryIdentity(registryDocument));
  // The workbook can be identical while its target catalog has changed.
  // Skip focal resolution only if all the previously resolved inputs match.
  if (!accepted.every(row => row.reused) || !ledger.matches('focal', manifestInputs, focalOutputs)) {
    const registry = loadSourceRegistry(registryDocument);
    const projected = buildNodes(registry, { catalogs });
    const maps = new Map(accepted.map(row => [row.mapping.map_file, row.document ||
      JSON.parse(row.retainedBytes || readFileSync(join(ROOT, row.mapping.map_file)))]));
    const scoped = buildOlirNativeContext(projected.nodes, manifest, path => maps.get(path));
    if (scoped.unresolved.length) throw new Error(`OLIR focal edition or location is unresolved: ${JSON.stringify(scoped.unresolved.slice(0,5))}`);
  }
  mkdirSync(join(ROOT, 'maps', 'olir'), { recursive: true });
  for (const row of accepted) {
    if (!row.document) continue;
    writeJsonAtomically(join(ROOT, row.mapping.map_file), row.document);
    row.commit(row.mapping);
  }
  // Remove only previously owned files absent from the new inventory.
  const paths = new Set(accepted.map(row => row.mapping.map_file));
  for (const item of previousItems.filter(row => row.ingested)) {
    if (Number.isSafeInteger(item.id) && item.map_file === `maps/olir/${item.id}.json` && !paths.has(item.map_file)) {
      rmSync(join(ROOT, item.map_file), { force: true });
    }
  }
  ledger.record('focal', manifestInputs, focalOutputs);
  writeJsonAtomically(manifestPath, manifest);
  ledger.save();

  return manifest;
}

if (process.argv[1]?.includes('fetch-olir-catalog.mjs')) {
  fetchOlirCatalog()
    .then((manifest) =>
      console.log(
        `Wrote ${manifest.total_entries} OLIR catalog entries (${manifest.ingested_count} ingested, ${manifest.quarantined_count} quarantined) to data/olir-catalog-manifest.json`,
      ),
    )
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

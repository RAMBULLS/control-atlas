#!/usr/bin/env node
import { deepStrictEqual } from 'node:assert';
import { nativeFiles, publishedBytes, saveNativeInventory } from './lib/publisher-native-proof.mjs';
import { fileProjection } from './lib/accepted-inputs.mjs';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJsonAtomically } from './lib/write-json-atomically.mjs';
import { strictConditionalFetch } from './lib/strict-conditional-fetch.mjs';
import { assertPublisherInventory } from './lib/publisher-inventory.mjs';
import { BASELINE_NAMES, baselineUrls, byteEvidence, discoverBaselineProfiles, retrieveBaselineProfiles, normalizeBaselineProfiles, gitBlobSha, verifyBaselineManifest, verifyBaselineReconciliation } from './lib/nist-baseline-profiles.mjs';
import {
  buildCmmcPublicCatalog,
  buildCisaCpgCatalog,
  buildCuiPolicyCatalog,
  buildDodRaiPublicCatalog,
  buildDodZeroTrustCatalog,
  buildFedrampPublicCatalog,
  buildFips199Catalog,
  buildFips200Catalog,
  buildNist80053BBaselineCatalog,
  buildNistZeroTrustCatalog,
  buildNistIoTRequirementCatalog,
  buildNistMobileThreatCatalog,
  buildRmfCatalog,
  buildMicrosoftZeroTrustQuestionnaireCatalog,
  parseAiRmfPlaybook,
  parseSsdfCatalog,
} from '../tools/importers/framework-adapters.mjs';
import {
  enrichCatalogMetadata,
  fetchFedrampBaselineMembership,
  retrieveFedrampBaselineWorkbook, FEDRAMP_BASELINE_WORKBOOK_URL,
} from '../tools/importers/catalog-adapters-ext.mjs';
import {
  parse800171CsvCatalog,
  parse800172Catalog,
  parse80053Catalog,
  parse800171Catalog,
  parseCsfCatalog,
} from '../tools/normalizers/oscal-normalize.mjs';
import {
  enrichCsfCatalogFromReferenceTool,
  parseCsfReferenceToolWorkbook,
} from '../tools/importers/csf-reference-tool-adapter.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Coupled projections may be visited by two owners within one transaction
// sequence. A single run clock prevents either owner from invalidating the
// other solely because a second process started later.
const SNAPSHOT = process.env.CONTROL_ATLAS_REFRESH_STARTED_AT || new Date().toISOString();
const CSF_REFERENCE_TOOL_EXPORT_URL = 'https://csrc.nist.gov/extensions/nudp/services/json/csf/download?olirids=all';

// NIST publishes its OSCAL catalogs from usnistgov/oscal-content. The primary
// URLs below track `main`, which is a moving target: a retag, a path rename or
// a transient outage there stops the refresh dead. Every OSCAL catalog therefore
// carries the same path at the newest published release tag as a backup. It is
// the same first-party NIST repository, so no new publisher is trusted, and the
// tag is immutable so the backup cannot itself move underneath us.
//
// A backup is only reached when the primary is unavailable, and every fallback
// is logged and reported. Note the tagged bytes can lag `main`; the run report
// names which URL actually served so a fallback is never silent.
const OSCAL_BACKUP_TAG = 'v1.5.0';

function oscalBackup(path) {
  return `https://raw.githubusercontent.com/usnistgov/oscal-content/${OSCAL_BACKUP_TAG}/nist.gov/${path}`;
}

const REMOTE_CATALOGS = [
  {
    id: 'nist-800-53-rev5',
    sourceKey: 'nist-oscal',
    url: 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/SP800-53/rev5/json/NIST_SP-800-53_rev5_catalog.json',
    backupUrls: [oscalBackup('SP800-53/rev5/json/NIST_SP-800-53_rev5_catalog.json')],
    outfile: 'controls-800-53.json',
    parse: parse80053Catalog,
    manifest: 'nist-800-53b-profile-manifest.json',
    acquire: async (context) => {
      const discovery = await discoverBaselineProfiles(context.fetchImpl, {
        receiptPath: context.receiptPath, manifestPath: context.manifestPath,
      });
      if (context.catalogEvidence.git_blob_sha !== discovery.catalog.git_blob_sha) throw new Error('Fetched NIST catalog differs from discovered publisher edition');
      const urls = baselineUrls.map(url => url.replace('/main/', `/${discovery.publisher_commit}/`));
      const profiles = await retrieveBaselineProfiles(context.fetchImpl, urls);
      const workbook = await context.fedramp();
      context.baselines = { discovery, profiles, workbook };
      return [discovery, profiles.map(({ url, sha256 }) => [url, sha256]), workbook.identity];
    },
    enrich: async (records, context) => {
      const { discovery, profiles: inputs, workbook } = context.baselines;
      const { membership: baselines, profiles } = normalizeBaselineProfiles(inputs);
      const fedramp = await workbook.read();
      const enrichment = {};
      for (const record of records) {
        const fedrampBaselines = Object.entries(fedramp)
          .filter(([, controls]) => controls.includes(record.id))
          .map(([baseline]) => baseline);
        const nistBaselines = Object.entries(baselines)
          .filter(([, controls]) => controls.includes(record.id))
          .map(([baseline]) => baseline);
        if (fedrampBaselines.length || nistBaselines.length) {
          enrichment[record.id] = {
            fedramp_baselines: fedrampBaselines,
            nist_800_53b_baselines: nistBaselines,
          };
        }
      }
      const enriched = enrichCatalogMetadata(records, enrichment);
      const manifest = { schema_version: '1.0', retrieved_at: SNAPSHOT, discovery,
        catalog: { ...context.catalogEvidence, retrieved_url: context.catalogEvidence.url, url: discovery.catalog.url },
        profiles: profiles.map((profile) => ({ ...profile, reconciliation: {
          discovered: profile.control_ids.length,
          ingested: enriched.filter((record) => record.metadata?.nist_800_53b_baselines?.includes(profile.label)).length,
          missing: profile.control_ids.filter((id) => !enriched.some((record) => record.id === id)),
          extra: [],
        } })),
      };
      verifyBaselineReconciliation(manifest, enriched);
      context.pendingWrites.push(['nist-800-53b-profile-manifest.json', manifest]);
      return enriched;
    },
  },
  {
    id: 'nist-csf-2',
    sourceKey: 'nist-oscal',
    url: 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/CSF/v2.0/json/NIST_CSF_v2.0_catalog.json',
    backupUrls: [oscalBackup('CSF/v2.0/json/NIST_CSF_v2.0_catalog.json')],
    outfile: 'csf-subcategories.json',
    parse: parseCsfCatalog,
    manifest: 'csf-reference-tool-manifest.json',
    acquire: async (context) => {
      const response = await context.fetchImpl(CSF_REFERENCE_TOOL_EXPORT_URL);
      if (!response.ok) {
        throw new Error(`CSF Reference Tool export fetch failed: ${response.status} ${CSF_REFERENCE_TOOL_EXPORT_URL}`);
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      context.reference = { bytes, ...byteEvidence(bytes) };
      return [CSF_REFERENCE_TOOL_EXPORT_URL, context.reference.sha256];
    },
    enrich: async (records, context) => {
      const { bytes, sha256 } = context.reference;
      const referenceTool = await parseCsfReferenceToolWorkbook(bytes);
      const enriched = enrichCsfCatalogFromReferenceTool(records, referenceTool);
      context.pendingWrites.push(['csf-reference-tool-manifest.json', {
        source: CSF_REFERENCE_TOOL_EXPORT_URL,
        sha256,
        byte_length: bytes.length,
        retrieved_at: SNAPSHOT,
        reconciliation: {
          ...enriched.reconciliation,
        },
      }]);
      context.publisherInventory = {
        ...enriched.publisher_inventory,
        source_url: CSF_REFERENCE_TOOL_EXPORT_URL,
        source_sha256: sha256,
        source_byte_length: bytes.length,
        publisher_version: '2.0',
        context_artifacts: [{
          source_url: context.catalogEvidence.url,
          source_sha256: context.catalogEvidence.sha256,
          source_byte_length: context.catalogEvidence.byte_length,
          publisher_version: context.catalogEvidence.publisher_version,
          scope: 'OSCAL structure reconciled to the CSF Reference Tool export',
        }],
      };
      return enriched.records;
    },
  },
  {
    id: 'nist-800-171-rev3',
    sourceKey: 'nist-oscal',
    url: 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/SP800-171/rev3/json/NIST_SP800-171_rev3_catalog.json',
    backupUrls: [oscalBackup('SP800-171/rev3/json/NIST_SP800-171_rev3_catalog.json')],
    outfile: 'requirements-800-171.json',
    parse: parse800171Catalog,
  },
  {
    id: 'nist-800-171-rev2',
    url: 'https://csrc.nist.gov/files/pubs/sp/800/171/r2/upd1/final/docs/sp800-171r2-security-reqs.csv',
    outfile: 'requirements-800-171-rev2.json',
    parse: (csv) => parse800171CsvCatalog(csv, 'nist-800-171-rev2'),
    responseType: 'text',
  },
  {
    id: 'nist-800-172-rev3',
    url: 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/SP800-172/rev3/json/NIST_SP800-172_rev3_catalog.json',
    backupUrls: [oscalBackup('SP800-172/rev3/json/NIST_SP800-172_rev3_catalog.json')],
    outfile: 'requirements-800-172.json',
    parse: parse800172Catalog,
  },
  {
    id: 'nist-ai-rmf-playbook',
    url: 'https://airc.nist.gov/docs/playbook.json',
    outfile: 'ai-rmf.json',
    parse: (json) => parseAiRmfPlaybook(json, SNAPSHOT),
  },
  {
    id: 'nist-ssdf-oscal',
    url: 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/SP800-218/ver1/json/NIST_SP800-218_ver1_catalog.json',
    backupUrls: [oscalBackup('SP800-218/ver1/json/NIST_SP800-218_ver1_catalog.json')],
    outfile: 'ssdf.json',
    parse: (json) => parseSsdfCatalog(json, SNAPSHOT),
  },
];

const PUBLIC_CATALOGS = [
  ['cisa-cpg.json', buildCisaCpgCatalog],
  ['cmmc-practices.json', buildCmmcPublicCatalog],
  ['fips-199.json', buildFips199Catalog],
  ['fips-200.json', buildFips200Catalog],
  ['fedramp-baselines.json', buildFedrampPublicCatalog],
  ['800-53b-baselines.json', buildNist80053BBaselineCatalog],
  ['tasks-800-37.json', buildRmfCatalog],
  ['cui-policy.json', buildCuiPolicyCatalog],
  ['dod-rai.json', buildDodRaiPublicCatalog],
  ['dod-zt.json', (snapshotDate) => buildDodZeroTrustCatalog(snapshotDate, join(ROOT, 'data', 'curated', 'dod-zt'))],
  ['nist-zt.json', (snapshotDate) => buildNistZeroTrustCatalog(snapshotDate, join(ROOT, 'data', 'curated', 'nist-zt'))],
  ['microsoft-zt-maturity.json', (snapshotDate) => buildMicrosoftZeroTrustQuestionnaireCatalog(snapshotDate, join(ROOT, 'data', 'curated', 'nist-zt'))],
  ['nist-iot-cybersecurity.json', (snapshotDate) => buildNistIoTRequirementCatalog(snapshotDate, join(ROOT, 'data', 'curated', 'nist-structured-catalogs'))],
  ['nist-mobile-threats.json', (snapshotDate) => buildNistMobileThreatCatalog(snapshotDate, join(ROOT, 'data', 'curated', 'nist-structured-catalogs'))],
];

// The public projections may depend on a different unit's data. Bind those
// files too, particularly the two independently refreshed zero trust sources.
const projectionInputs = {
  'cisa-cpg': ['curated/cisa-cpg-goals.json'],
  'cmmc-practices': ['curated/cmmc-selected-requirements.json'],
  'fips-199': ['curated/fips-199-impact.json'],
  'fips-200': ['curated/fips-200-requirements.json'],
  'fedramp-baselines': ['curated/fedramp-legacy-tailoring.json'],
  '800-53b-baselines': ['nist-800-53b-profile-manifest.json', 'controls-800-53.json'],
  'tasks-800-37': ['curated/rmf-tasks.json'],
  'cui-policy': ['nara-cui-registry-manifest.json', 'curated/cui-regulation-context.json'],
  'dod-rai': ['curated/dod-rai-guidance.json'],
  'dod-zt': ['taxonomy', 'capabilities', 'activities'].map(key => `curated/dod-zt/${key}.json`),
  'nist-zt': ['sp800-207-core', 'sp800-207a-core', 'sp1800-35-overview', 'sp1800-35-builds',
    'mappings', 'structured-source-manifest'].map(key => `curated/nist-zt/${key}.json`),
  'microsoft-zt-maturity': ['curated/nist-zt/microsoft-questionnaire.json'],
  'nist-iot-cybersecurity': ['curated/nist-structured-catalogs/iot-requirements.json'],
  'nist-mobile-threats': ['curated/nist-structured-catalogs/mobile-threats.json'],
};

function writeCatalog(filename, document, writeJson = writeJsonAtomically, root = ROOT) {
  writeJson(join(root, 'data', filename), document, filename === 'nist-mobile-threats.json' ? { recordArrays: ['records'] } : undefined);
  return { filename, records: document.records.length };
}

// Try the primary source, then each declared backup in order. A backup is only
// reached when the one before it is unreachable or returns a non-OK status, so
// a healthy primary always wins and the backup path costs nothing. Returns the
// URL that actually served so the caller can report it: a fallback that nobody
// can see is indistinguishable from a source that quietly changed underneath us.
export async function fetchCatalogWithFallback(target, fetchImpl = strictConditionalFetch) {
  const candidates = [target.url, ...(target.backupUrls || [])];
  const failures = [];
  for (const url of candidates) {
    try {
      const response = await fetchImpl(url);
      if (!response.ok) {
        failures.push(`${url} -> HTTP ${response.status}`);
        continue;
      }
      return { response, url, usedBackup: url !== target.url, failures };
    } catch (error) {
      failures.push(`${url} -> ${error.message}`);
    }
  }
  throw new Error(
    `${target.id} fetch failed on all ${candidates.length} candidate source(s): ${failures.join('; ')}`,
  );
}

// Cross-check the projections using independent traversals of the exact
// retrieved edition. Never take the normalized row count as publisher truth.
async function saveOscalInventories(root, payload, document, context) {
  const { assessmentInventory, baselineProfileInventory } = await import('../tools/importers/native-unit-inventories.mjs');
  const owner = 'nist-800-53-rev5';
  const assessments = assessmentInventory(payload);
  const assessed = document.records.filter(record => record.metadata?.assessment).map(record => record.id).sort();
  deepStrictEqual(assessed, assessments.record_ids, 'SP 800-53A procedure identities differ from native assessment objectives');
  const source = context.catalogEvidence;
  const nativeProfiles = context.baselines.profiles.map(({ bytes, url }, i) =>
    ({ id: BASELINE_NAMES[i], payload: JSON.parse(bytes.toString('utf8')), url }));
  const baselines = baselineProfileInventory(nativeProfiles);
  const normalized = context.pendingWrites[0][1].profiles;
  for (const [i, name] of BASELINE_NAMES.entries()) {
    deepStrictEqual(normalized[i].control_ids, baselines.memberships[name], `${name} baseline members differ from publisher selection`);
  }
  saveNativeInventory(root, owner, 'nist-800-53a', assessments, [
    publishedBytes('artifact-nist-800-53', source.url, source.sha256, source.byte_length),
  ]);
  saveNativeInventory(root, owner, 'nist-800-53b', baselines, context.baselines.profiles.map((input, i) =>
    publishedBytes(`nist-80053b-${BASELINE_NAMES[i].toLowerCase()}-profile`, input.url, input.sha256, input.byte_length)));
}

async function saveFedrampInventory(root, document, workbook) {
  const { fedrampInventory } = await import('../tools/importers/native-unit-inventories.mjs');
  const native = await fedrampInventory(workbook.bytes);
  deepStrictEqual(document.records.map(record => record.id).sort(), native.record_ids, 'FedRAMP baseline worksheets differ');
  for (const row of document.records) {
    deepStrictEqual([...row.metadata.controls].sort(), native.memberships[row.id], `${row.id} FedRAMP selection differs`);
  }
  saveNativeInventory(root, 'fedramp-baselines', 'fedramp-rev5', native, [
    publishedBytes('artifact-fedramp-rev5', FEDRAMP_BASELINE_WORKBOOK_URL, workbook.identity.sha256, workbook.bytes.length),
  ]);
}

export async function fetchFrameworkCatalogs(options = {}) {
  const fetchImpl = options.fetchImpl || strictConditionalFetch;
  const writeJson = options.writeJson || writeJsonAtomically;
  const only = options.only ? new Set(options.only) : null;
  const onlyPublic = options.onlyPublic ? new Set(options.onlyPublic) : null;
  if (only && onlyPublic) throw new Error('Choose either --only or --public catalog selection');
  for (const [selected, known, label] of [
    [only, new Set(REMOTE_CATALOGS.map((target) => target.id)), '--only'],
    [onlyPublic, new Set(PUBLIC_CATALOGS.map(([filename]) => filename.replace(/\.json$/, ''))), '--public'],
  ]) {
    if (!selected) continue;
    if (!selected.size) throw new Error(`${label} requires at least one catalog ID`);
    const unknown = [...selected].filter((id) => !known.has(id));
    if (unknown.length) throw new Error(`Unknown ${label} catalog IDs: ${unknown.join(', ')}`);
  }
  const remoteTargets = onlyPublic ? [] : only ? REMOTE_CATALOGS.filter((target) => only.has(target.id)) : REMOTE_CATALOGS;
  const publicTargets = onlyPublic
    ? PUBLIC_CATALOGS.filter(([filename]) => onlyPublic.has(filename.replace(/\.json$/, '')))
    : only ? [] : PUBLIC_CATALOGS;
  const results = [];
  const root = options.root || ROOT;
  const pathFor = name => join(root, 'data', name);
  const fedramp = async (includeDetails = false) => {
    if (options.fetchFedrampMembership) {
      const supplied = await options.fetchFedrampMembership();
      return { identity: supplied, read: () => supplied };
    }
    const workbook = await retrieveFedrampBaselineWorkbook(fetchImpl);
    return { bytes: workbook, identity: byteEvidence(workbook), read: () => fetchFedrampBaselineMembership({ includeDetails, bytes: workbook }) };
  };
  const fallbacks = [];
  for (const target of remoteTargets) {
    const { response, url: servedUrl, usedBackup, failures } = await fetchCatalogWithFallback(target, fetchImpl);
    if (usedBackup) {
      fallbacks.push({ id: target.id, primary: target.url, served: servedUrl, failures });
      console.warn(
        `${target.id}: primary source unavailable, served from backup ${servedUrl} (${failures.join('; ')})`,
      );
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const context = { fetchImpl, pendingWrites: [], fedramp,
      receiptPath: options.receiptPath, manifestPath: target.manifest && pathFor(target.manifest),
      catalogEvidence: { url: servedUrl, ...byteEvidence(bytes), git_blob_sha: gitBlobSha(bytes) },
    };
    const extra = await target.acquire?.(context);
    const projection = fileProjection(target.id, [servedUrl, context.catalogEvidence.sha256, extra],
      [...[target.outfile, target.manifest].filter(Boolean).map(pathFor),
        ...nativeFiles(target.id).map(file => join(root, file))], { receiptPath: options.receiptPath });
    if (projection.reused) {
      results.push({ filename: target.outfile, reused: true });
      continue;
    }
    const payload = target.responseType === 'text' ? bytes.toString('utf8') : JSON.parse(bytes.toString('utf8'));
    context.catalogEvidence.publisher_version = payload?.catalog?.metadata?.version ?? null;
    let document = target.parse(payload, target.sourceKey || target.id);
    if (target.enrich) {
      document = { ...document, records: await target.enrich(document.records, context) };
    }
    if (target.id === 'nist-csf-2') {
      document = {
        ...document,
        reconciliation: { subcategories: document.records.length },
      };
    }
    const inventoryFormat = {
      'nist-800-53-rev5': 'oscal-800-53',
      'nist-800-171-rev3': 'oscal-800-171',
      'nist-800-172-rev3': 'oscal-800-172',
      'nist-ssdf-oscal': 'oscal-ssdf',
      'nist-ai-rmf-playbook': 'ai-rmf',
      'nist-800-171-rev2': 'csv-800-171-rev2',
    }[target.id];
    const publisherInventory = inventoryFormat
      ? assertPublisherInventory(inventoryFormat, payload, document.records)
      : context.publisherInventory;
    if (publisherInventory) document = {
      ...document,
      publisher_inventory: {
        ...publisherInventory,
        ...(inventoryFormat ? {
          source_url: servedUrl,
          source_sha256: context.catalogEvidence.sha256,
          source_byte_length: bytes.length,
          publisher_version: payload?.catalog?.metadata?.version || null,
          ...(!payload?.catalog?.metadata?.version ? { publisher_version_reason: 'Publisher payload does not declare a version field' } : {}),
        } : {}),
      },
    };
    if (projection.active && context.baselines) await saveOscalInventories(root, payload, document, context);
    for (const [file, manifest] of context.pendingWrites) writeJson(pathFor(file), manifest);
    results.push(writeCatalog(target.outfile, document, writeJson, root));
    projection.commit();
  }
  for (const [filename, build] of publicTargets) {
    const id = filename.replace(/\.json$/, '');
    const workbook = build === buildFedrampPublicCatalog ? await fedramp(true) : null;
    const projection = fileProjection(filename, [workbook?.identity], [pathFor(filename), ...nativeFiles(id).map(file => join(root, file))],
      { receiptPath: options.receiptPath, dependencies: projectionInputs[id].map(pathFor) });
    if (projection.reused) {
      results.push({ filename, reused: true });
      continue;
    }
    let doc;
    if (build === buildNist80053BBaselineCatalog) {
      const readJson = options.readJson || ((path) => JSON.parse(readFileSync(path, 'utf8')));
      const manifest = readJson(join(ROOT, 'data/nist-800-53b-profile-manifest.json'));
      verifyBaselineManifest(manifest, readJson(join(ROOT, 'data/controls-800-53.json')));
      doc = build(SNAPSHOT, manifest.profiles);
    } else doc = build === buildFedrampPublicCatalog
      ? build(SNAPSHOT, await workbook.read())
      : build === buildCuiPolicyCatalog
        ? build(SNAPSHOT, join(ROOT, 'data', 'nara-cui-registry-manifest.json'))
        : build(SNAPSHOT);
    if (projection.active && workbook?.bytes) await saveFedrampInventory(root, doc, workbook);
    results.push(writeCatalog(filename, doc, writeJson, root));
    projection.commit();
  }
  if (fallbacks.length) {
    console.warn(
      `${fallbacks.length} catalog source(s) served from a backup: ${fallbacks.map((entry) => entry.id).join(', ')}. `
        + 'The primary URLs above need review -- a backup is a bridge, not a destination.',
    );
  }
  return results;
}

export function frameworkCatalogOptions(args) {
  if (!args.length) return {};
  if (!['--only', '--public'].includes(args[0]) || args.slice(1).some((arg) => arg.startsWith('--'))) {
    throw new Error('Use --only <catalog IDs> or --public <catalog IDs>');
  }
  if (args.length < 2) throw new Error(`${args[0]} requires at least one catalog ID`);
  return args[0] === '--only' ? { only: args.slice(1) } : { onlyPublic: args.slice(1) };
}

if (process.argv[1]?.includes('fetch-framework-catalogs.mjs')) {
  Promise.resolve().then(() => fetchFrameworkCatalogs(frameworkCatalogOptions(process.argv.slice(2))))
    .then((results) => results.forEach((result) => console.log(result.reused ? `Reused ${result.filename}` : `Wrote ${result.filename}: ${result.records} records`)))
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

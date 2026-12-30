#!/usr/bin/env node
import { attestConsumedPublisherStream } from './lib/source-check-receipts.mjs';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileHashes, inputLedger, projectInput } from './lib/accepted-inputs.mjs';
import { writeJsonAtomically } from './lib/write-json-atomically.mjs';
import { strictConditionalFetch } from './lib/strict-conditional-fetch.mjs';
import { assertPublisherInventory } from './lib/publisher-inventory.mjs';
import { observeCatalog } from './lib/source-baseline.mjs';

import {
  parseEnterpriseAttackStix,
  parseIcsAttackStix,
} from '../tools/importers/mitre-attack-adapter.mjs';
import {
  buildAttackCatalogLookup,
  buildAttackToD3fendRelationships,
  buildD3fendCatalogDocument,
  buildD3fendToNistRelationships,
  buildMappingDocument,
  buildSlugToD3fendIdMap,
  parseD3fendTechniques,
  resolveD3fendDefinitions,
  resolveD3fendTactics,
} from '../tools/importers/mitre-d3fend-adapter.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COMMITTED = {
  enterprise: join(ROOT, 'data', 'attack-techniques-enterprise.json'),
  ics: join(ROOT, 'data', 'attack-techniques-ics.json'),
  d3fend: join(ROOT, 'data', 'd3fend-countermeasures.json'),
  attackMap: join(ROOT, 'maps', 'attack-to-d3fend.json'),
  nistMap: join(ROOT, 'maps', 'd3fend-to-800-53.json'),
};
const HYDRATION_MANIFEST = join(ROOT, 'data', 'artifact-hydration-manifest.json');

const ATTACK_API = 'https://api.github.com/repos/mitre-attack/attack-stix-data';

const REMOTE = {
  d3fendOntology: 'https://d3fend.mitre.org/ontologies/d3fend.json',
  d3fendVersion: 'https://d3fend.mitre.org/api/version.json',
};

function checksum(value) {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function hydrationEntry(id, document, recordCount) {
  return {
    id,
    status: 'OK',
    http: 200,
    url: document.source_artifact,
    sha256: document.checksum,
    byte_length: document.source_artifact_byte_length,
    record_count: recordCount,
    retrieved_at: document.snapshot_date,
  };
}

function updateHydrationManifest(result) {
  const manifest = readJson(HYDRATION_MANIFEST);
  const replacements = new Map([
    ['artifact-mitre-attack-enterprise', hydrationEntry(
      'artifact-mitre-attack-enterprise',
      result.enterprise,
      result.enterprise.records.length,
    )],
    ['artifact-mitre-attack-ics', hydrationEntry(
      'artifact-mitre-attack-ics',
      result.ics,
      result.ics.records.length,
    )],
    ['artifact-mitre-d3fend-ontology', hydrationEntry(
      'artifact-mitre-d3fend-ontology',
      result.d3fend,
      result.d3fend.records.length,
    )],
    ['artifact-mitre-d3fend-mappings', hydrationEntry(
      'artifact-mitre-d3fend-mappings',
      result.attackMap,
      result.attackMap.relationships.length,
    )],
  ]);
  if (result.unchanged?.attackMap) replacements.delete('artifact-mitre-d3fend-mappings');
  if (result.unchanged?.enterprise) replacements.delete('artifact-mitre-attack-enterprise');
  if (result.unchanged?.ics) replacements.delete('artifact-mitre-attack-ics');
  if (result.unchanged?.d3fend) replacements.delete('artifact-mitre-d3fend-ontology');
  const seen = new Set();
  const results = (manifest.results || []).map((entry) => {
    const replacement = replacements.get(entry.id);
    if (!replacement) return entry;
    seen.add(entry.id);
    return replacement;
  });
  for (const [id, entry] of replacements) {
    if (!seen.has(id)) results.push(entry);
  }
  writeJsonAtomically(HYDRATION_MANIFEST, {
    ...manifest,
    generated_at: new Date().toISOString(),
    hydrated: replacements.size,
    results,
  });
}

function snapshotDateFromStix(document) {
  const modified = (document.objects || [])
    .filter((object) => object.type === 'x-mitre-collection' || object.modified)
    .map((object) => object.modified || object.created)
    .sort()
    .pop();
  return modified ? String(modified).slice(0, 10) : new Date().toISOString().slice(0, 10);
}

function loadCommittedArtifacts() {
  return {
    enterprise: readJson(COMMITTED.enterprise),
    ics: readJson(COMMITTED.ics),
    d3fend: readJson(COMMITTED.d3fend),
    attackMap: readJson(COMMITTED.attackMap),
    nistMap: readJson(COMMITTED.nistMap),
    fallbackMode: 'committed-official-snapshot',
  };
}

function committedArtifactsPresent() {
  return Object.values(COMMITTED).every((path) => existsSync(path));
}

export function d3fendMappingsUrl(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) throw new Error('Invalid D3FEND mapping version');
  return `https://d3fend.mitre.org/ontologies/d3fend/${version}/d3fend-full-mappings.json`;
}

async function retrieveBounded(url, fetchImpl) {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Fetch failed (${response.status}) for ${url}`);
  }
  const limit = 96 * 1024 * 1024;
  const advertised = response.headers?.get('content-length');
  if (advertised !== null && advertised !== undefined && (!/^\d+$/.test(advertised) || Number(advertised) > limit)) throw new Error('MITRE response exceeds byte bound');
  const chunks = [];
  let length = 0;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > limit) throw new Error('MITRE response exceeds byte bound');
        chunks.push(Buffer.from(value));
      }
    } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  } else {
    const value = Buffer.from(await response.arrayBuffer());
    if (value.length > limit) throw new Error('MITRE response exceeds byte bound');
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  const sha256 = checksum(bytes);
  const attest = () => {
    if (response.body?.getReader) attestConsumedPublisherStream(response, bytes);
  };
  return { bytes, sha256, attest, parse() {
    const value = JSON.parse(bytes.toString('utf8'));
    attest();
    return value;
  } };
}

export async function fetchJson(url, fetchImpl = strictConditionalFetch) {
  const input = await retrieveBounded(url, fetchImpl);
  return { payload: input.parse(), bytes: input.bytes };
}

// The two STIX domains and the ontology are independently reusable. The
// relationship map depends on all three, including their publisher editions.
function mitreProjections(inputs, ledger) {
  const pending = new Map();
  const select = (name, files, artifact, binding) => {
    const outputs = () => [
      ...fileHashes(files.map(file => COMMITTED[file])),
      readJson(HYDRATION_MANIFEST).results.find(row => row.id === 'artifact-mitre-' + artifact),
    ];
    const reused = ledger.matches(name, binding, outputs);
    if (!reused) pending.set(name, () => ledger.record(name, binding, outputs));
    return reused;
  };
  return {
    enterprise: select('enterprise', ['enterprise'], 'attack-enterprise', inputs.enterprise),
    ics: select('ics', ['ics'], 'attack-ics', inputs.ics),
    d3fend: select('d3fend', ['d3fend', 'nistMap'], 'd3fend-ontology', inputs.d3fend),
    attackMap: Boolean(inputs.mapping) && select('attackMap', ['attackMap'], 'd3fend-mappings', inputs),
    commit(retainMapping = false) {
      // Failed or malformed bindings never certify the retained map. The
      // successful STIX domains and ontology still carry their own proof.
      if (retainMapping) pending.delete('attackMap');
      for (const record of pending.values()) record();
      ledger.save();
    },
  };
}

async function releaseField(url, fetchImpl, ledger, name, previous, select) {
  const input = await retrieveBounded(url, fetchImpl);
  const value = projectInput(ledger, name, [url, input.sha256], previous,
    () => select(JSON.parse(input.bytes.toString('utf8'))));
  input.attest();
  return value;
}

export async function resolveAttackRelease(fetchImpl = strictConditionalFetch, ledger, prior) {
  const version = await releaseField(`${ATTACK_API}/releases/latest`, fetchImpl, ledger, 'attack-release',
    prior?.version, release => {
      const tag = release?.tag_name;
      if (!/^v\d+\.\d+(?:\.\d+)?$/.test(tag || '') || release.draft !== false || release.prerelease !== false ||
          release.html_url !== `https://github.com/mitre-attack/attack-stix-data/releases/tag/${tag}`) {
        throw new Error('Invalid official ATT&CK publisher release metadata');
      }
      return tag.slice(1);
    });
  const previous = prior?.artifact_url?.match(/\/([a-f0-9]{40})\/enterprise-attack\//)?.[1];
  const sha = await releaseField(`${ATTACK_API}/commits/v${version}`, fetchImpl, ledger, 'attack-commit',
    previous, commit => {
      if (!/^[a-f0-9]{40}$/.test(commit?.sha || '') ||
          commit.url !== `${ATTACK_API}/commits/${commit.sha}`) throw new Error('Invalid official ATT&CK publisher commit metadata');
      return commit.sha;
    });
  const raw = `https://raw.githubusercontent.com/mitre-attack/attack-stix-data/${sha}`;
  return { version, commit: sha,
    enterpriseAttack: `${raw}/enterprise-attack/enterprise-attack-${version}.json`,
    icsAttack: `${raw}/ics-attack/ics-attack-${version}.json`,
  };
}

export function resolveD3fendVersion(payload) {
  const version = payload?.ontology_version;
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Missing or invalid D3FEND publisher version');
  return version;
}

export function assertAttackCollectionVersion(payload, version) {
  const collections = payload?.objects?.filter((entry) => entry.type === 'x-mitre-collection');
  if (collections?.length !== 1 || collections[0].x_mitre_version !== version) {
    throw new Error('ATT&CK publisher collection version differs from official release');
  }
}

// Shared admission check: current publisher metadata may advance, while source
// authority, independently reconciled bytes and accepted baseline remain binding.
export function validateMitreReleaseAdmission({ source, document, bytes, accepted, domain }) {
  const errors = [];
  const version = document?.source_version;
  const url = document?.source_artifact;
  if (domain === 'd3fend') {
    if (url !== REMOTE.d3fendOntology || !/^\d+\.\d+\.\d+$/.test(version || '')) errors.push('invalid D3FEND publisher source');
  } else {
    const match = /^https:\/\/raw\.githubusercontent\.com\/mitre-attack\/attack-stix-data\/([a-f0-9]{40})\/(enterprise|ics)-attack\/\2-attack-(\d+\.\d+(?:\.\d+)?)\.json$/.exec(url || '');
    if (!match || match[2] !== domain || match[3] !== version) errors.push('ATT&CK source must identify the official repository, immutable commit, domain and version');
  }
  if (!source || source.owner !== 'MITRE' || source.provenance_class !== 'mitre_published' ||
      source.artifact_url !== url || source.version !== version || source.checksum !== document.checksum) {
    errors.push('registry and MITRE catalog source evidence disagree');
  }
  try {
    const observed = observeCatalog(bytes);
    if (!accepted || observed.normalized_sha256 !== accepted.normalized_sha256 ||
        observed.record_count !== accepted.record_count || observed.identity_sha256 !== accepted.identity_sha256 ||
        (accepted.publisher_version != null && accepted.publisher_version !== version)) errors.push('MITRE catalog differs from accepted baseline');
    const inventory = document.publisher_inventory;
    if (Boolean(inventory) !== Boolean(accepted?.independent_inventory)) errors.push('MITRE inventory state differs from accepted baseline');
    if (inventory && (inventory.publisher_version !== version || inventory.source_url !== url ||
        inventory.source_sha256 !== document.checksum || inventory.source_byte_length !== document.source_artifact_byte_length ||
        document.checksum_basis !== 'raw_bytes' ||
        !/^sha256:[a-f0-9]{64}$/.test(inventory.source_sha256 || '') || !Number.isSafeInteger(inventory.source_byte_length) || inventory.source_byte_length <= 0)) {
      errors.push('MITRE publisher inventory and catalog release evidence disagree');
    }
  } catch (error) { errors.push(error.message); }
  return errors;
}

export async function fetchMitreData(options = {}) {
  const fetchImpl = options.fetchImpl || strictConditionalFetch;
  const useCommittedOnly = options.committedOnly === true;

  if (useCommittedOnly && committedArtifactsPresent()) {
    return loadCommittedArtifacts();
  }

  try {
    const ledger = inputLedger(options.receiptPath);
    const registry = ledger.active ? readJson(join(ROOT, 'data', 'source-registry.json')).artifacts : [];
    const attackRelease = await resolveAttackRelease(fetchImpl, ledger,
      registry.find(artifact => artifact.id === 'artifact-mitre-attack-enterprise'));
    const remote = { ...REMOTE, ...attackRelease };
    const readVersion = () => releaseField(REMOTE.d3fendVersion, fetchImpl, ledger, 'd3fend-version',
      registry.find(artifact => artifact.id === 'artifact-mitre-d3fend-ontology')?.version, resolveD3fendVersion);
    const d3fendVersion = await readVersion();
    const [
      enterpriseResponse,
      icsResponse,
      d3fendResponse,
    ] = await Promise.all([
      retrieveBounded(remote.enterpriseAttack, fetchImpl),
      retrieveBounded(remote.icsAttack, fetchImpl),
      retrieveBounded(REMOTE.d3fendOntology, fetchImpl),
    ]);
    const mappingsUrl = d3fendMappingsUrl(d3fendVersion);
    let mappingResponse;
    let mappingsFallback = '';
    try {
      mappingResponse = await retrieveBounded(mappingsUrl, fetchImpl);
    } catch (error) {
      if (!committedArtifactsPresent()) throw error;
      mappingsFallback = `attack-map:${error.message}`;
    }
    if (await readVersion() !== d3fendVersion) {
      throw new Error('D3FEND publisher version changed during retrieval');
    }
    const reuse = mitreProjections({
      enterprise: [remote.enterpriseAttack, enterpriseResponse.sha256],
      ics: [remote.icsAttack, icsResponse.sha256],
      d3fend: [d3fendVersion, d3fendResponse.sha256],
      mapping: mappingResponse && [mappingsUrl, mappingResponse.sha256],
    }, ledger);
    if (reuse.enterprise) enterpriseResponse.attest();
    if (reuse.ics) icsResponse.attest();
    if (reuse.d3fend) d3fendResponse.attest();
    if (reuse.attackMap) mappingResponse.attest();
    let d3fendMappings = null;
    let mappingsBytes = null;
    if (mappingResponse && !reuse.attackMap) {
      try {
        const payload = mappingResponse.parse();
        if (!Array.isArray(payload?.results?.bindings) || !payload.results.bindings.length ||
            payload.results.bindings.some(row => ['off_tech_id', 'def_tech', 'def_tech_label'].some(field => typeof row?.[field]?.value !== 'string' || !row[field].value.trim()))) throw new Error('D3FEND mappings missing or malformed publisher bindings');
        d3fendMappings = payload;
        mappingsBytes = mappingResponse.bytes;
      } catch (error) {
        if (!committedArtifactsPresent()) throw error;
        mappingsFallback = `attack-map:${error.message}`;
      }
    }

    if (reuse.enterprise && reuse.ics && reuse.d3fend && (reuse.attackMap || mappingsFallback)) {
      reuse.commit(Boolean(mappingsFallback));
      return { reused: true, partialFallback: Boolean(mappingsFallback), fallbackMode: mappingsFallback || null };
    }
    const snapshotDate = new Date().toISOString().slice(0, 10);
    const d3fendChecksum = d3fendResponse.sha256;
    const mappingsChecksum = mappingsBytes ? mappingResponse.sha256 : '';
    const inventory = (format, raw, records, url, input, publisherVersion = null) => ({
      ...assertPublisherInventory(format, raw, records),
      source_url: url,
      source_sha256: input.sha256,
      source_byte_length: input.bytes.length,
      publisher_version: publisherVersion,
      ...(publisherVersion ? {} : { publisher_version_reason: 'Publisher payload does not declare a release version' }),
    });
    const projectAttack = (domain, response, url, parse) => {
      if (reuse[domain]) return readJson(COMMITTED[domain]);
      const stix = response.parse();
      assertAttackCollectionVersion(stix, attackRelease.version);
      const doc = parse(stix, {
        artifactUrl: url, version: attackRelease.version, snapshotDate,
        checksum: response.sha256, byteLength: response.bytes.length, locatorPrefix: `${domain}-attack.json`,
      });
      const version = stix.objects?.find(entry => entry.type === 'x-mitre-collection')?.x_mitre_version || null;
      doc.publisher_inventory = inventory('attack-' + domain, stix, doc.records, url, response, version);
      doc.checksum_basis = 'raw_bytes';
      return doc;
    };
    const enterprise = projectAttack('enterprise', enterpriseResponse, remote.enterpriseAttack, parseEnterpriseAttackStix);
    const ics = projectAttack('ics', icsResponse, remote.icsAttack, parseIcsAttackStix);

    let d3fend, nistMap;
    if (reuse.d3fend) {
      d3fend = readJson(COMMITTED.d3fend);
      nistMap = readJson(COMMITTED.nistMap);
    } else {
      const d3fendOntology = d3fendResponse.parse();
      const d3fendTactics = resolveD3fendTactics(d3fendOntology);
      const d3fendRecords = parseD3fendTechniques(d3fendOntology)
        .filter((record) => d3fendTactics.has(record.id));
      const d3fendDefinitions = resolveD3fendDefinitions(d3fendOntology);
      for (const record of d3fendRecords) {
        record.source.snapshot_date = snapshotDate;
        record.source.version = String(d3fendVersion);
        const tactic = d3fendTactics.get(record.id);
        record.family = tactic?.title || '';
        record.metadata.tactic_id = tactic?.id || null;
        record.metadata.tactic_title = tactic?.title || null;
        // Keep the defensive-technique projection sourced from the versioned
        // ontology graph. Empty definitions remain absent rather than receiving
        // adapter-authored prose.
        if (!record.description) {
          record.description = d3fendDefinitions.get(record.id) || '';
        }
      }
      d3fend = buildD3fendCatalogDocument(d3fendRecords, {
        artifactUrl: REMOTE.d3fendOntology,
        version: String(d3fendVersion),
        snapshotDate,
        checksum: d3fendChecksum,
        byteLength: d3fendResponse.bytes.length,
      });
      d3fend.checksum_basis = 'raw_bytes';
      d3fend.publisher_inventory = inventory('d3fend', d3fendOntology, d3fend.records, REMOTE.d3fendOntology, d3fendResponse, d3fendVersion);

      const slugToD3fendId = buildSlugToD3fendIdMap(d3fendRecords);
      const nistRelationships = buildD3fendToNistRelationships(
        d3fendOntology,
        slugToD3fendId,
        {
          artifactUrl: REMOTE.d3fendOntology,
          version: String(d3fendVersion),
          snapshotDate,
          checksum: d3fendChecksum,
          byteLength: d3fendResponse.bytes.length,
        },
      );

      nistMap = buildMappingDocument(nistRelationships, {
        artifactUrl: REMOTE.d3fendOntology,
        version: String(d3fendVersion),
        snapshotDate,
        checksum: d3fendChecksum,
        byteLength: d3fendResponse.bytes.length,
        provenance: 'MITRE D3FEND NIST SP 800-53 Rev. 5 control to defensive technique mappings',
      });
      nistMap.checksum_basis = 'raw_bytes';
    }

    let attackRelationships;
    if (d3fendMappings) {
      const slugToD3fendId = buildSlugToD3fendIdMap(d3fend.records);
      const attackCatalogLookup = buildAttackCatalogLookup(
        enterprise.records,
        ics.records,
      );
      const bindings = d3fendMappings?.results?.bindings || [];
      attackRelationships = buildAttackToD3fendRelationships(
        bindings,
        slugToD3fendId,
        attackCatalogLookup,
        {
          artifactUrl: d3fendMappingsUrl(d3fendVersion),
          version: d3fendVersion,
          snapshotDate,
          checksum: mappingsChecksum,
          byteLength: mappingsBytes?.length || 0,
        },
      );
      if (!attackRelationships.length) throw new Error('Empty publisher D3FEND mapping inventory');
    }
    // Keep the committed mapping document verbatim when the inference endpoint
    // is unavailable, rather than publishing an empty one that would read as
    // "MITRE stopped mapping these".
    const attackMap = d3fendMappings
      ? buildMappingDocument(attackRelationships, {
          artifactUrl: d3fendMappingsUrl(d3fendVersion),
          version: d3fendVersion,
          snapshotDate,
          checksum: mappingsChecksum,
          byteLength: mappingsBytes.length,
          provenance: 'MITRE D3FEND inferred ATT&CK technique to defensive technique mappings',
        })
      : readJson(COMMITTED.attackMap);
    if (d3fendMappings) attackMap.checksum_basis = 'raw_bytes';

    return {
      enterprise,
      ics,
      d3fend,
      attackMap,
      nistMap,
      unchanged: { enterprise: reuse.enterprise, ics: reuse.ics, d3fend: reuse.d3fend,
        nistMap: reuse.d3fend, attackMap: reuse.attackMap || Boolean(mappingsFallback) },
      commit: () => reuse.commit(Boolean(mappingsFallback)),
      fallbackMode: mappingsFallback || null,
      // A dead mapping endpoint does not make the other four artifacts stale.
      // Flagging it as partial lets the hydration manifest record the fresh
      // checksums it just produced, while a full fallback still records none.
      partialFallback: Boolean(mappingsFallback),
    };
  } catch (error) {
    // A fetched payload that cannot reconcile must be quarantined, never relabeled a network fallback.
    if (options.requireFresh || process.env.CONTROL_ATLAS_REQUIRE_FRESH_FETCH === '1') throw error;
    if (/publisher|inventory|identity/i.test(error.message)) throw error;
    if (committedArtifactsPresent()) {
      const committed = loadCommittedArtifacts();
      return {
        ...committed,
        fallbackMode: `network-error:${error.message}`,
      };
    }
    throw error;
  }
}

async function main() {
  const result = await fetchMitreData();
  if (result.reused) {
    if (result.fallbackMode) console.log(`MITRE fetch fallback: ${result.fallbackMode}`);
    return;
  }
  // A *partial* fallback is the anticipated case documented above: MITRE's
  // inference API is 404 and only the ATT&CK-to-D3FEND map falls back to its
  // committed snapshot, while the other four artifacts were fetched fresh.
  // Failing the refresh for that freezes every remaining ingestion task over
  // one retired upstream endpoint. A whole-fetch fallback stays fatal, because
  // it means nothing fresh was retrieved at all.
  if (result.fallbackMode && !result.partialFallback && process.env.CONTROL_ATLAS_REQUIRE_FRESH_FETCH === '1') {
    throw new Error(`MITRE refresh required a live upstream fetch but used ${result.fallbackMode}`);
  }
  for (const [name, file] of Object.entries(COMMITTED)) {
    if (!result.unchanged?.[name]) writeJsonAtomically(file, result[name]);
  }
  // Record the retrieval evidence whenever something was actually retrieved.
  // Skipping this on a partial fallback left the freshly fetched D3FEND
  // ontology's checksum unrecorded, and verify:manifests rightly rejected the
  // disagreement between the artifact on disk and the manifest describing it.
  if (!result.fallbackMode || result.partialFallback) {
    updateHydrationManifest(result);
    result.commit?.();
  }

  if (result.fallbackMode) {
    console.log(`MITRE fetch fallback: ${result.fallbackMode}`);
  }
  console.log(
    `Wrote ${result.enterprise.records.length} enterprise techniques, ${result.ics.records.length} ICS techniques, ${result.d3fend.records.length} D3FEND countermeasures, ${result.attackMap.relationships.length} attack mappings, and ${result.nistMap.relationships.length} NIST mappings`,
  );
}

if (process.argv[1]?.includes('fetch-mitre-data.mjs')) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

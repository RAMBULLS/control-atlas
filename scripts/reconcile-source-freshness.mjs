#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSourceChecks } from './lib/source-check-receipts.mjs';
import { fileHashes, inputLedger } from './lib/accepted-inputs.mjs';
import { DISA_MAP_PATH, DISA_MAP_CITATION_DIRECTORY, readDisaMap } from './lib/disa-map-citations.mjs';
import { sourceCheckFreshness } from '../tools/validators/source-registry.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VOLATILE_KEYS = new Set(['generated_at', 'observed_at', 'retrieved_at', 'snapshot_date', 'checked_at']);

const ARTIFACTS = new Map([
  ['nist-oscal', ['data/controls-800-53.json', 'data/requirements-800-171.json', 'data/csf-subcategories.json']],
  ['nist-800-171-rev2', 'data/requirements-800-171-rev2.json'],
  ['nist-800-172-rev3', 'data/requirements-800-172.json'],
  ['disa-cci-list', 'data/ccis.json'],
  ['disa-stig-library', 'data/stig-rules.json'],
  ['disa-srg-library', 'data/srg-requirements.json'],
  ['disa-stig-srg-cci-references', 'maps/stig-srg-to-cci.json'],
  ['nist-ai-rmf-playbook', 'data/ai-rmf.json'],
  ['nist-ssdf-oscal', 'data/ssdf.json'],
  ['fedramp-rev5', 'data/fedramp-baselines.json'],
  ['fedramp-2026-rules', ['data/fedramp-2026-rules.json', 'data/fedramp-2026-rules.schema.json', 'data/fedramp-transition-index.json']],
  ['nist-800-53b-baselines', 'data/800-53b-baselines.json'],
  ['nist-800-53a-assessment-procedures', 'data/controls-800-53.json'],
  ['nist-800-171-oscal-mappings', 'maps/800-53-to-800-171.json'],
  ['disa-cci-nist-references', 'maps/cci-to-800-53.json'],
  ['mitre-attack-enterprise', 'data/attack-techniques-enterprise.json'],
  ['mitre-attack-ics', 'data/attack-techniques-ics.json'],
  ['mitre-d3fend-ontology', 'data/d3fend-countermeasures.json'],
  ['mitre-d3fend-mappings', ['maps/attack-to-d3fend.json', 'maps/d3fend-to-800-53.json']],
  ['nist-olir-csf2-to-sp800-53', 'maps/800-53-to-csf.json'],
]);

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => !VOLATILE_KEYS.has(key))
      .sort()
      .map((key) => [key, canonicalize(value[key])]),
  );
}

export function artifactHash(document) {
  const stable = JSON.stringify(canonicalize(document));
  return `sha256:${createHash('sha256').update(stable).digest('hex')}`;
}

function artifactVersion(document) {
  if (Array.isArray(document)) {
    return document.map(artifactVersion).find(Boolean) || null;
  }
  return document.source_version || document.version || document.info?.version || document.source?.version || document.records?.[0]?.source?.version || null;
}

// Keep receipt handling live even when the import did not change. Compare
// actual files first. The old semantic hash is reusable only with an accepted
// binding to all contributing bytes, the processor and the resulting versions.
export function freshnessDocuments(root, receiptPath) {
  const ledger = inputLedger(receiptPath);
  const hashes = new Map();
  const filesFor = id => {
    const entry = ARTIFACTS.get(id);
    if (!entry) throw new Error(`Missing refreshed artifact for ${id}`);
    return Array.isArray(entry) ? entry : [entry];
  };
  return {
    get(id) {
      return filesFor(id).map(path => path === DISA_MAP_PATH
        ? readDisaMap(root) : JSON.parse(readFileSync(join(root, path), 'utf8')));
    },
    reuse(freshness, sources, artifacts, quarantined) {
      if (!ledger.active) return null;
      const id = freshness.source_id;
      const paths = [...filesFor(id)];
      if (paths.includes(DISA_MAP_PATH)) {
        const directory = join(root, DISA_MAP_CITATION_DIRECTORY);
        // Enumerate the owned directory, including newly added or missing
        // shards, without decoding the large relationship map.
        if (existsSync(directory)) paths.push(...readdirSync(directory).filter(file => file.endsWith('.json'))
          .sort().map(file => `${DISA_MAP_CITATION_DIRECTORY}/${file}`));
      }
      const inputs = paths.map(path => {
        if (!hashes.has(path)) hashes.set(path, fileHashes([join(root, path)])[0]);
        if (!hashes.get(path)) throw new Error(`Missing freshness input ${path}`);
        return [path, hashes.get(path)];
      });
      const owned = artifacts.filter(artifact => artifact.publication_source_id === id);
      const outputs = () => [freshness.hash, quarantined,
        sources.map(item => item.version), owned.map(item => [item.id, item.version])];
      return { reused: ledger.matches(id, inputs, outputs), commit: () => ledger.record(id, inputs, outputs) };
    },
    save: () => ledger.save(),
  };
}

export function reconcileFreshness(registry, artifactDocuments, runDate, sourceChecks = new Map()) {
  const sourceRecordsById = new Map();
  for (const collection of [registry.publications || [], registry.sources || []]) {
    for (const source of collection) {
      const records = sourceRecordsById.get(source.id) || [];
      records.push(source);
      sourceRecordsById.set(source.id, records);
    }
  }
  // Missing evidence stays missing. Admission and synchronization mode are
  // unchanged; every admitted publication gets an explicit unknown check.
  const freshnessIds = new Set(registry.freshness.sources.map((entry) => entry.source_id));
  for (const sourceId of sourceRecordsById.keys()) {
    if (freshnessIds.has(sourceId)) continue;
    registry.freshness.sources.push({ source_id: sourceId, sync_model: 'curated',
      last_checked: null, last_imported: null, hash: null });
  }
  const quarantinedIds = new Set((registry.quarantine || [])
    .filter((entry) => entry.disposition === 'retained_last_good').map((entry) => entry.id));
  const quarantinedSources = new Set((registry.artifacts || [])
    .filter((artifact) => quarantinedIds.has(artifact.id)).map((artifact) => artifact.publication_source_id));
  // This verified primary-artifact alias supplies the Rev. 3 publication,
  // despite its historical mapping-oriented artifact ID.
  if (quarantinedIds.has('artifact-nist-800-171-oscal-mappings')) quarantinedSources.add('nist-800-171');
  for (const [alias, dependencies] of [
    ['nist-oscal', ['nist-800-53', 'nist-800-171', 'nist-csf-2']],
    ['nist-ssdf-oscal', ['nist-ssdf']],
    ['disa-cci-nist-references', ['disa-cci-list']],
  ]) {
    if (dependencies.some((id) => quarantinedIds.has(id) || quarantinedSources.has(id))) quarantinedSources.add(alias);
  }
  for (const freshness of registry.freshness.sources) {
    Object.assign(freshness, sourceCheckFreshness(freshness, registry.artifacts));
    const quarantined = quarantinedIds.has(freshness.source_id) || quarantinedSources.has(freshness.source_id);
    const check = sourceChecks.get(freshness.source_id);
    if (!quarantined && check) {
      const date = check.checked_at.slice(0, 10);
      if (check.scope === 'pinned_edition_retrieval') {
        if (!freshness.last_retrieval_checked || date >= freshness.last_retrieval_checked) {
          freshness.last_retrieval_checked = date;
          freshness.retrieval_evidence = check;
        }
      } else if (!freshness.last_checked || date >= freshness.last_checked) {
        freshness.last_checked = date;
        freshness.check_evidence = check;
      }
    }
    Object.assign(freshness, sourceCheckFreshness(freshness, registry.artifacts));
    if (freshness.sync_model !== 'auto_synced') continue;
    const binding = artifactDocuments.reuse?.(freshness, sourceRecordsById.get(freshness.source_id) || [],
      registry.artifacts || [], quarantined);
    if (binding?.reused) continue;
    const document = artifactDocuments.get(freshness.source_id);
    if (!document) throw new Error(`Missing refreshed artifact for ${freshness.source_id}`);
    const nextHash = artifactHash(document);
    const contentChanged = freshness.hash !== nextHash;
    if (contentChanged) freshness.last_imported = runDate;
    freshness.hash = nextHash;
    // This document is an SP 800-53 control-catalog proxy, not evidence for
    // the assessment publication's own edition or retrieval date.
    if (freshness.source_id === 'nist-800-53a-assessment-procedures' || quarantined) {
      binding?.commit();
      continue;
    }
    // DISA byte attestation owns acquisition dates. A normalized projection,
    // new public metadata selection or retained-archive reparse is not another
    // publisher retrieval. Keep import/check dates above independently scoped.
    const disaOwnedDates = ['disa-stig-library', 'disa-srg-library', 'disa-stig-srg-cci-references'].includes(freshness.source_id);
    const inputs = Array.isArray(document) ? document : [document];
    const nextVersion = artifactVersion(document);
    if (nextVersion) {
      for (const source of sourceRecordsById.get(freshness.source_id) || []) {
        source.version = freshness.source_id === 'nist-800-53b-baselines'
          ? `Revision 5, Release ${nextVersion}`
          : String(nextVersion);
        if (contentChanged && !disaOwnedDates) source.retrieved_at = runDate;
      }
      for (const artifact of registry.artifacts || []) {
        if (artifact.publication_source_id === freshness.source_id) {
          artifact.version = String(nextVersion);
          // A remapped relationship can change the import without changing
          // publisher bytes. Hydration owns the date for that exact artifact.
          const attested = artifact.sha256 && artifact.artifact_url &&
            inputs.some(input => input.checksum === artifact.sha256 && input.source_artifact === artifact.artifact_url);
          if (contentChanged && !disaOwnedDates && !attested) artifact.retrieved_at = runDate;
        }
      }
    }
    binding?.commit();
  }
  artifactDocuments.save?.();
  return registry;
}

export function reconcileSourceFreshness(runDate = new Date().toISOString().slice(0, 10), root = ROOT) {
  const REGISTRY_PATH = join(root, 'data', 'source-registry.json');
  const registry = JSON.parse(readFileSync(REGISTRY_PATH, 'utf8'));
  const documents = freshnessDocuments(root);
  const updated = reconcileFreshness(registry, documents, runDate, loadSourceChecks(root, registry));
  writeFileSync(REGISTRY_PATH, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
  return updated.freshness.sources;
}

if (process.argv[1]?.includes('reconcile-source-freshness.mjs')) {
  try {
    const entries = reconcileSourceFreshness();
    console.log(`Reconciled freshness metadata for ${entries.length} sources`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

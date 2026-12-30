import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomically } from './write-json-atomically.mjs';

export const PUBLISHER_UNIT_PROOF_PATH = 'data/curated/reference-catalogs/publisher-inventories.json';

export function resolvePublisherUnitProof(catalogId, manifest, path = PUBLISHER_UNIT_PROOF_PATH) {
  const proof = manifest?.catalogs?.[catalogId]; if (!proof) return null;
  if (typeof proof.scope !== 'string' || !proof.scope.trim() || !Number.isSafeInteger(proof.record_count) || proof.record_count < 1 ||
      !Array.isArray(proof.record_ids) || proof.record_ids.length !== proof.record_count || new Set(proof.record_ids).size !== proof.record_count ||
      proof.record_ids.some((id) => typeof id !== 'string' || !id) || !Array.isArray(proof.native_units) ||
      !Array.isArray(proof.source_evidence) || !proof.source_evidence.length) throw new Error(`Invalid independent publisher-unit proof: ${catalogId}`);
  const nativeSet = new Set(proof.native_units.map((unit) => unit.id));
  const nativeIds = [...nativeSet].sort();
  if (JSON.stringify(nativeIds) !== JSON.stringify([...proof.record_ids].sort())) throw new Error(`Native source units disagree with inventory identities: ${catalogId}`);
  if (proof.current_snapshot) {
    const current = proof.current_snapshot;
    if (!Array.isArray(current.record_ids) || current.record_ids.length !== current.record_count || new Set(current.record_ids).size !== current.record_count || current.record_ids.some((id) => !nativeSet.has(id)) || !proof.source_evidence.some((source) => source.url === current.compilation_url && source.sha256 === current.checksum)) throw new Error(`Current/retained inventory boundary is invalid: ${catalogId}`);
  }
  for (const source of proof.source_evidence) {
    if (!/^https:\/\//.test(source.url || '') || !/^sha256:[a-f0-9]{64}$/.test(source.sha256 || '') || !Number.isSafeInteger(source.byte_length) || source.byte_length < 1 ||
      !['downloaded_publisher_bytes', 'complete_retained_publisher_page_capture'].includes(source.evidence_kind)) throw new Error(`Invalid publisher byte/capture evidence: ${catalogId}`);
    if (source.evidence_kind === 'complete_retained_publisher_page_capture' && !source.binary_reverification?.startsWith('UNKNOWN:')) throw new Error(`Historical capture must expose its binary reverification limit: ${catalogId}`);
  }
  return { expected_count: proof.record_count, excluded_count: 0, record_ids: proof.record_ids,
    evidence_class: proof.evidence_class || 'publisher_inventory', ...(proof.primary_extraction_status ? { primary_extraction_status: proof.primary_extraction_status } : {}),
    scope: proof.scope, source_evidence_kinds: [...new Set(proof.source_evidence.map((entry) => entry.evidence_kind))],
    evidence_locator: `${path}#catalogs.${catalogId}.record_count` };
}

// One independently extracted inventory per changing source. The initial
// reviewed evidence remains intact, including scopes without live adapters.
// Both zero trust transactions own the joint inventory, in sequence.
const owners = new Map([
  ['nist-800-53-rev5', ['nist-800-53a', 'nist-800-53b']],
  ['fedramp-baselines', ['fedramp-rev5']],
  ['fetch-zero-trust-workbooks', ['microsoft-zt-maturity', 'nist-zt']],
  ['fetch-nist-zero-trust', ['nist-zt']],
  ['fetch-nist-structured-catalogs', ['nist-mobile-threats', 'nist-iot-cybersecurity']],
]);
const files = new Map([...owners.values()].flat().map(id =>
  [id, `data/curated/reference-catalogs/publisher-units/${id}.json`]));
export const nativeUnitPath = id => files.get(id);
export const nativeFiles = owner => (owners.get(owner) || []).map(id => files.get(id));

export function readLiveInventory(root, id) {
  const file = files.get(id);
  if (!file || !existsSync(join(root, file))) return null;
  const value = JSON.parse(readFileSync(join(root, file), 'utf8'));
  if (!resolvePublisherUnitProof(id, value, file)) throw new Error(`Missing current publisher inventory for ${id}`);
  return value;
}

export function publishedBytes(source_id, url, sha256, byte_length, retrieved_at = new Date().toISOString()) {
  return { source_id, url, sha256, byte_length, retrieved_at, evidence_kind: 'downloaded_publisher_bytes' };
}

export function saveNativeInventory(root, owner, id, inventory, evidence) {
  if (!owners.get(owner)?.includes(id)) throw new Error(`${owner} cannot update ${id}`);
  const previous = readLiveInventory(root, id)?.catalogs[id];
  const source_evidence = evidence.map(entry => {
    const prior = previous?.source_evidence.find(row => row.source_id === entry.source_id &&
      row.url === entry.url && row.sha256 === entry.sha256 && row.byte_length === entry.byte_length);
    return prior || entry;
  });
  const current = { schema_version: '1.0', catalogs: { [id]: { ...inventory, source_evidence } } };
  const file = files.get(id);
  resolvePublisherUnitProof(id, current, file);
  writeJsonAtomically(join(root, file), current);
}

export function livePublisherProof(root, id) {
  const file = files.get(id);
  if (!file || !existsSync(join(root, file))) return null;
  const proof = resolvePublisherUnitProof(id, JSON.parse(readFileSync(join(root, file), 'utf8')), file);
  if (!proof) throw new Error(`Missing current publisher inventory for ${id}`);
  return proof;
}

// These two sources feed the same projection. Replace only the independent
// units just inventoried. Keep the other publisher input and the reviewed
// PDF extracts at their actual editions, including during partial recovery.
export function saveZeroTrustUnits(root, owner, part, evidence, fragments = []) {
  const id = 'nist-zt';
  const current = readLiveInventory(root, id) ??
    JSON.parse(readFileSync(join(root, PUBLISHER_UNIT_PROOF_PATH), 'utf8'));
  const prior = current.catalogs[id];
  for (const fragment of fragments) {
    const source = prior.source_evidence.find(item => item.source_id === fragment.document_key);
    if (!source || source.sha256 !== fragment.source.sha256 || source.byte_length !== fragment.source.byte_length) {
      throw new Error(`Retained PDF inventory differs from ${fragment.document_key}`);
    }
  }
  const pages = owner === 'fetch-nist-zero-trust';
  const replaces = pages ? /^(?:SP180035|COLLABORATOR)-/ : /^(?:MAPPING-|PRODUCT-COMPONENT-|REFERENCE-COMPONENT-)/;
  const oldSource = pages ? /^(?:nist-sp-1800-35$|SP180035-)/ : /-mappings$/;
  if (!part.units.length || part.units.some(unit => !replaces.test(unit.id)) ||
      !evidence.length || evidence.some(row => !oldSource.test(row.source_id))) {
    throw new Error('Incorrect native zero trust evidence scope');
  }
  const native_units = [...prior.native_units.filter(item => !replaces.test(item.id)), ...part.units]
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const record_ids = [...new Set(native_units.map(unit => unit.id))].sort();
  const exclusions = [...prior.exclusions.filter(row => pages ? row.locator : !row.locator), ...part.exclusions]
    .sort((a, b) => (a.locator || '').localeCompare(b.locator || '', 'en'));
  const sources = [...prior.source_evidence.filter(row => !oldSource.test(row.source_id)), ...evidence]
    .sort((a, b) => a.source_id.localeCompare(b.source_id, 'en'));
  saveNativeInventory(root, owner, id, {
    scope: 'NIST SP 800-207 tenets and logical components, SP 800-207A requirement codes, SP 1800-35 publications, builds, collaborators and native mapping workbook components including unmapped contexts.',
    native_units, record_ids, record_count: record_ids.length, exclusions,
  }, sources);
}

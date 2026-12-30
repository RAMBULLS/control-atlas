import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readLiveInventory } from './publisher-native-proof.mjs';

const publication = 'nist-sp-1800-35';
const buildId = /^SP180035-(E\d+B\d+)-(architecture|implementation_guide)$/;
const pageId = /^artifact-nist-sp-1800-35-e\d+b\d+-(?:architecture|guide)$/;

export function nistPageId(entry) {
  const match = buildId.exec(entry.source_key);
  if (!match || match[2] !== entry.role) throw new Error(`Unexpected SP 1800-35 page identity: ${entry.source_key}`);
  return `artifact-${publication}-${match[1].toLowerCase()}-${entry.role === 'architecture' ? 'architecture' : 'guide'}`;
}

// A build is a pair of subordinate pages in one existing publication. Neither
// a new publisher nor a new destination can be registered through this path.
// Reconstruct the only permissible artifact from the reviewed page type and
// independently enumerated native evidence, never the proposed registry row.
export function admittedBuildPages(root, previous, proposed) {
  if (!proposed.length) return [];
  const template = (previous.artifacts || []).find(item => pageId.test(item.id) &&
    item.publication_source_id === publication && item.source_role === 'enrichment' &&
    item.origin === 'publisher_exact' && item.format === 'html' && item.parser === 'explicit-html-markup' &&
    !item.metadata);
  if (!template || !(previous.publications || []).some(item => item.id === publication) ||
      proposed.some(item => !pageId.test(item.id))) throw new Error('Refresh changed admitted artifacts identities');
  const manifest = JSON.parse(readFileSync(join(root, 'data/curated/nist-zt/nist-source-manifest.json'), 'utf8'));
  const commit = manifest.repository?.commit;
  const native = readLiveInventory(root, 'nist-zt')?.catalogs['nist-zt'];
  if (!native || !/^[a-f0-9]{40}$/.test(commit || '')) throw new Error('Missing SP 1800-35 native page evidence');
  const derived = new Map();
  const base = `https://raw.githubusercontent.com/usnistgov/zero-trust-architecture/${commit}/`;
  for (const entry of manifest.sources.filter(item => item.source_key.startsWith('SP180035-'))) {
    const id = nistPageId(entry);
    const [, code] = buildId.exec(entry.source_key);
    const path = entry.role === 'architecture' ? `VolumeB/appendices/Appendix-${code}.html` : `VolumeC/HowTo-${code}.html`;
    const proof = native.source_evidence.filter(row => row.source_id === entry.source_key);
    const name = `NIST SP 1800-35 ${code} ${entry.role}`;
    if (derived.has(id) || entry.url !== `https://pages.nist.gov/zero-trust-architecture/${path}` ||
        entry.artifact_url !== base + path || !native.record_ids.includes(`SP180035-${code}`) ||
        proof.length !== 1 || proof[0].url !== entry.artifact_url || proof[0].sha256 !== entry.sha256 ||
        proof[0].retrieved_at !== entry.retrieved_at || proof[0].byte_length !== entry.byte_length ||
        !native.native_units.some(unit => unit.id === `SP180035-${code}` && unit.locator === `VolumeB/appendices/Appendix-${code}.html`) ||
        proof[0].evidence_kind !== 'downloaded_publisher_bytes' ||
        !Number.isSafeInteger(entry.sections) || entry.sections < 1 || !Number.isFinite(Date.parse(entry.retrieved_at))) {
      throw new Error(`Unverified SP 1800-35 page ${id}`);
    }
    derived.set(id, { ...template, id, name, display_name: name, artifact_url: base + path,
      retrieved_at: entry.retrieved_at.slice(0, 10), byte_length: entry.byte_length,
      sha256: entry.sha256, record_count: entry.sections });
  }
  const known = new Set([...previous.artifacts, ...proposed].map(item => item.id));
  for (const item of proposed) {
    const other = item.id.endsWith('-guide') ? item.id.replace(/-guide$/, '-architecture') : item.id.replace(/-architecture$/, '-guide');
    if (!isDeepStrictEqual(derived.get(item.id), item) || !derived.has(other) || !known.has(other)) {
      throw new Error(`SP 1800-35 requires the exact verified architecture and guide for ${item.id}`);
    }
  }
  return proposed.map(item => derived.get(item.id));
}

// A missing guide is no longer part of the current build inventory. Preserve
// the actual historical file and receipt without inferring publisher retirement.
export function labelRetainedPages(artifacts, pageIds) {
  const current = new Set(pageIds);
  for (const item of artifacts) {
    if (item.publication_source_id !== publication || !pageId.test(item.id)) continue;
    if (!current.has(item.id)) {
      item.metadata = { ...item.metadata, retained_prior_build: true };
    } else if (item.metadata?.retained_prior_build) {
      delete item.metadata.retained_prior_build;
      if (!Object.keys(item.metadata).length) delete item.metadata;
    }
  }
}

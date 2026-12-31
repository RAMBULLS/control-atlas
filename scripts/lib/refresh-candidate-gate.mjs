import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import Ajv from 'ajv';
import {
  CATALOG_REFRESH_PROFILES, INDEPENDENT_REFRESH_CATALOGS, PUBLISHER_RECONCILIATION, REFRESHED_RELATIONSHIP_SETS, catalogPath, publisherReconciled,
} from './catalog-refresh-profiles.mjs';
import { admittedBuildPages } from './nist-build-pages.mjs';
import { digest, fileHashes, inputLedger, registryIdentity } from './accepted-inputs.mjs';
import { createNativeInventoryReader, nativeInventoryPaths } from '../build-catalog-source-inventory.mjs';
import {
  adoptCommittedBaseline, advanceBaseline, evaluateBaseline, isCountBandRejection, observeCatalog,
} from './source-baseline.mjs';
import { buildChangeEntry, buildRelationshipChangeEntry, diffCatalogRecords, mergeChangeLog } from './source-change-evidence.mjs';
import { writeJsonAtomically } from './write-json-atomically.mjs';
import { CATALOGS, buildNodes, validateRecordPresentation } from '../build-framework-data.mjs';
import { loadSourceRegistry } from '../../tools/validators/source-registry.mjs';
import { semanticContentSha, assertPublisherInventory, assertCuratedCatalogSemantics } from './publisher-inventory.mjs';
import { isMaterialChange } from '../../tools/classify-refresh-outcome.mjs';
import { disaAdmissionIdentity } from './disa-source-acceptance.mjs';

export const BASELINE_PATH = 'data/source-baselines.json';
export const POLICY_PATH = 'data/source-refresh-policy.json';
export const CHANGE_LOG_PATH = 'data/source-change-log.json';
const immutableFields = ['owner', 'authority_class', 'provenance_class', 'mandate_basis',
  'identity_kind', 'entity_kind', 'profile_id', 'origin', 'graph_eligible'];

const curatedEvidence = {
  'cmmc-2': 'data/curated/cmmc-selected-requirements.json',
  'cisa-cpg': 'data/curated/cisa-cpg-goals.json',
  'fips-200': 'data/curated/fips-200-requirements.json',
  'fips-199': 'data/curated/fips-199-impact.json',
  'dod-rai': 'data/curated/dod-rai-guidance.json',
  'fedramp-rev5': 'data/curated/fedramp-legacy-tailoring.json',
  'nist-800-37': 'data/curated/rmf-tasks.json',
  'dod-zt': 'data/curated/dod-zt/activities.json',
  'cui-policy': 'data/nara-cui-registry-manifest.json',
};

const reconcilesIdentities = (native, candidate) => Boolean(native?.record_ids &&
  candidate.identity_sha256 === `sha256:${digest(JSON.stringify([...native.record_ids].sort()))}`);

export function assertRegistryTrustUnchanged(previous, current) {
  for (const collection of ['sources', 'publications', 'artifacts']) {
    const before = new Map((previous[collection] || []).map((item) => [item.id, item]));
    const after = new Map((current[collection] || []).map((item) => [item.id, item]));
    if (after.size !== (current[collection] || []).length || !isDeepStrictEqual([...before.keys()].sort(), [...after.keys()].sort())) {
      throw new Error(`Refresh changed admitted ${collection} identities`);
    }
    for (const [id, old] of before) {
      const next = after.get(id);
      for (const field of immutableFields) if (!isDeepStrictEqual(old[field], next[field])) {
        throw new Error(`Refresh changed protected ${collection}.${id}.${field}`);
      }
      if (!isDeepStrictEqual(old.metadata?.identity_kind, next.metadata?.identity_kind)) {
        throw new Error(`Refresh changed protected ${collection}.${id}.metadata.identity_kind`);
      }
    }
  }
}

export function pruneHistoricalQuarantines(registry, results = []) {
  const existing = registry?.quarantine || [];
  if (!existing.length) return { pruned: [], remaining: existing };
  const activeSourceIds = new Set(results.map((entry) => entry?.sourceId).filter(Boolean));
  const artifactsById = new Map((registry.artifacts || []).map((artifact) => [artifact.id, artifact]));
  const pruned = [];
  const remaining = [];
  for (const entry of existing) {
    const artifact = artifactsById.get(entry.id);
    const retiredHistorical = !activeSourceIds.has(entry.refresh_source_id)
      && artifact?.lifecycle_status === 'historical'
      && Boolean(artifact?.metadata?.publisher_retirement?.observed_at);
    if (retiredHistorical) pruned.push(entry);
    else remaining.push(entry);
  }
  return { pruned, remaining };
}

export function createCandidateGate(root, options = {}) {
  const committed = options.readCommitted || ((path) => execFileSync('git', ['show', `HEAD:${path}`], { cwd: root, maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }));
  // The date of the commit that carries the reviewed data. It is the same on a
  // shallow CI checkout and a full clone, so refresh and admission always agree.
  const commitTimestamp = options.commitTimestamp || (() => {
    try { return execFileSync('git', ['show', '-s', '--format=%cI', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { return null; }
  });
  const readCommittedOptional = (path) => {
    try { const value = committed(path); return value ? Buffer.from(value) : null; } catch { return null; }
  };
  const originalPolicyBytes = committed(POLICY_PATH);
  const originalBaselineBytes = committed(BASELINE_PATH);
  const policy = JSON.parse(originalPolicyBytes);
  const previous = JSON.parse(originalBaselineBytes);
  const ajv = new Ajv({ allErrors: true });
  for (const [name, document] of [['source-baselines', previous], ['source-refresh-policy', policy]]) {
    const schema = JSON.parse(readFileSync(new URL(`../../data/schemas/${name}.schema.json`, import.meta.url)));
    if (!ajv.validate(schema, document)) throw new Error(`${name}: ${ajv.errorsText()}`);
  }
  const originalRegistry = JSON.parse(committed('data/source-registry.json'));
  const originalArtifacts = new Set((originalRegistry.artifacts || []).map(item => item.id));
  const registryPath = join(root, 'data/source-registry.json');
  let current;
  const readRegistry = () => {
    const bytes = readFileSync(registryPath);
    const hash = digest(bytes);
    if (hash !== current?.hash) {
      const registry = JSON.parse(bytes);
      const additions = (registry.artifacts || []).filter(item => !originalArtifacts.has(item.id));
      const admitted = additions.length ? { ...originalRegistry,
        artifacts: [...originalRegistry.artifacts, ...admittedBuildPages(root, originalRegistry, additions)],
      } : originalRegistry;
      assertRegistryTrustUnchanged(admitted, registry);
      current = { hash, registry };
    }
    return current;
  };
  const sourceRegistry = () => {
    const snapshot = readRegistry();
    return snapshot.index ??= loadSourceRegistry(snapshot.registry);
  };
  // Record identity resolution uses registry membership. Freshness timestamps,
  // acquisition receipts and unrelated quarantine entries don't change it.
  const admissionRegistry = () => {
    const snapshot = readRegistry();
    return snapshot.identity ??= registryIdentity(snapshot.registry);
  };
  const readNative = options.readNativeInventory
    ? id => options.readNativeInventory(root, id) : createNativeInventoryReader(root);
  if (policy.schema_version !== '1.0' || previous.schema_version !== '1.0') throw new Error('Unsupported baseline schema');
  const ids = Object.keys(CATALOG_REFRESH_PROFILES);
  const acceptedCatalogHashes = new Map();
  if (!isDeepStrictEqual(Object.keys(previous.catalogs).sort(), [...ids].sort()) ||
      !isDeepStrictEqual(Object.keys(policy.catalogs).sort(), [...ids].sort())) throw new Error('Incomplete catalog baseline ownership');
  const measure = (id) => observeCatalog(readFileSync(join(root, catalogPath(id))), previous.catalogs[id].accepted);
  const validateRecords = options.validateRecords || ((id) => {
    const document = JSON.parse(readFileSync(join(root, catalogPath(id)), 'utf8'));
    const current = id === 'fedramp-rev5' ? (document.records || [])
      : (document.records || []).filter((record) => record.status !== 'historical');
    const recorded = document.publisher_inventory?.semantic_content_sha256;
    if (['nist-800-171', 'nist-800-172', 'nist-ai-rmf', 'nist-ssdf', 'fedramp-2026'].includes(id) && !recorded) {
      throw new Error(`Missing source semantic validation: ${id}`);
    }
    if (recorded && semanticContentSha(current) !== recorded) throw new Error(`Source meaning changed after validation: ${id}`);
    const publicEvidence = curatedEvidence[id];
    if (publicEvidence) assertCuratedCatalogSemantics(id, current, JSON.parse(readFileSync(join(root, publicEvidence), 'utf8')));
    if (id === 'fedramp-2026') {
      const raw = JSON.parse(readFileSync(join(root, 'data/fedramp-2026-rules.json'), 'utf8'));
      assertPublisherInventory('fedramp-2026', raw, current);
    }
    const registry = sourceRegistry();
    const catalogs = CATALOGS.filter(([, catalog]) => catalog === id);
    const projected = buildNodes(registry, { catalogs, readCatalog: () => document });
    if (projected.findings.some((finding) => finding.severity === 'error')) throw new Error(`Source record identity validation failed: ${id}`);
    validateRecordPresentation(projected.nodes);
  });

  // Reviewed commits can change data without going through refresh. Judge the
  // candidate against what production serves, and record that this happened.
  const adoptions = new Map();
  for (const id of ids) {
    const bytes = readCommittedOptional(catalogPath(id));
    if (!bytes) continue;
    let observed;
    try { observed = observeCatalog(bytes, previous.catalogs[id].accepted); } catch { continue; }
    if (observed === previous.catalogs[id].accepted) continue;
    const result = adoptCommittedBaseline(previous.catalogs[id], observed, policy.catalogs[id], commitTimestamp());
    if (!result.adopted) continue;
    adoptions.set(id, {
      from: { ...previous.catalogs[id].accepted, accepted_at: previous.catalogs[id].accepted_at },
      to: observed, at: result.entry.accepted_at,
    });
    previous.catalogs[id] = result.entry;
  }

  // Identity evidence is only trusted when the committed file is exactly the
  // accepted snapshot it is being compared against.
  const committedRecords = (id) => {
    const bytes = readCommittedOptional(catalogPath(id));
    if (!bytes) return null;
    try {
      return observeCatalog(bytes, previous.catalogs[id].accepted) === previous.catalogs[id].accepted
        ? JSON.parse(bytes).records : null;
    } catch { return null; }
  };
  const diffFor = (id) => {
    const before = committedRecords(id);
    return before ? diffCatalogRecords(before, JSON.parse(readFileSync(join(root, catalogPath(id)))).records) : null;
  };
  const inventoryReconciled = (id, candidate) => {
    if (candidate.independent_inventory) return true;
    const rule = PUBLISHER_RECONCILIATION[id];
    if (!rule) return reconcilesIdentities(readNative(id), candidate);
    try { return publisherReconciled(rule, JSON.parse(readFileSync(join(root, rule.file), 'utf8'))); } catch { return false; }
  };
  const assess = (id, candidate) => {
    const entry = previous.catalogs[id];
    let decision = evaluateBaseline(entry, candidate, policy.catalogs[id]);
    let evidence = null;
    if (!decision.accepted && isCountBandRejection(decision.reason)) {
      const diff = diffFor(id);
      evidence = { diff, inventory_reconciled: Boolean(diff) && inventoryReconciled(id, candidate), removed_pct: diff?.removed_pct ?? 100 };
      decision = evaluateBaseline(entry, candidate, policy.catalogs[id], evidence);
    }
    return { decision, evidence };
  };
  const check = (id, candidate) => {
    const { decision, evidence } = assess(id, candidate);
    if (!decision.accepted) {
      const diff = evidence?.diff;
      const detail = diff ? ` (${diff.added_count} added, ${diff.removed_count} removed, ${diff.changed_count} changed of ${diff.previous_count})` : '';
      throw new Error(`${id}: ${decision.reason}${detail}`);
    }
    const native = readNative(id);
    if (native && candidate.record_count !== native.expected_count - native.excluded_count) {
      throw new Error(`${id}: native source inventory does not match imported records`);
    }
    if (native?.record_ids && !reconcilesIdentities(native, candidate)) {
      throw new Error(`${id}: imported identities differ from the native source inventory`);
    }
    if (!native && !INDEPENDENT_REFRESH_CATALOGS.has(id) && !candidate.independent_inventory &&
        candidate.identity_sha256 !== previous.catalogs[id].anchor.identity_sha256) {
      throw new Error(`${id}: changed reviewed inventory requires publisher completeness evidence`);
    }
    return { decision, evidence };
  };
  const untouched = () => {
    if (!readFileSync(join(root, POLICY_PATH)).equals(originalPolicyBytes) ||
        !readFileSync(join(root, BASELINE_PATH)).equals(originalBaselineBytes)) throw new Error('Refresh mutated its acceptance policy or prior baseline');
  };
  const changeEntries = (acceptedAtFor, candidates) => {
    const entries = [...adoptions].map(([catalogId, { from, to, at }]) => buildChangeEntry({
      catalogId, previous: from, candidate: to, reason: 'adopted_committed_state', acceptedAt: at,
    }));
    for (const [id, candidate] of candidates) {
      const { decision } = assess(id, candidate);
      entries.push(buildChangeEntry({
        catalogId: id, candidate, diff: diffFor(id), reason: decision.reason, acceptedAt: acceptedAtFor(id),
        previous: { ...previous.catalogs[id].accepted, accepted_at: previous.catalogs[id].accepted_at },
      }));
    }
    return entries;
  };
  // Relationship sets: compared with the committed (served) set. A quarantined unit is
  // rolled back to that set, and its output is never recorded as an accepted change.
  const relationshipEntries = (acceptedAtFor, results = []) => REFRESHED_RELATIONSHIP_SETS.flatMap((setPath) => {
    if (results.some((result) => result.status === 'quarantined' && result.paths.some((path) => setPath === path || setPath.startsWith(`${path}/`)))) return [];
    const file = join(root, setPath);
    if (!existsSync(file)) return [];
    const bytes = readCommittedOptional(setPath);
    const currentBytes = readFileSync(file);
    if (bytes?.equals(currentBytes)) return [];
    let previousDocument;
    let currentDocument;
    try { previousDocument = bytes ? JSON.parse(bytes) : null; currentDocument = JSON.parse(currentBytes); } catch { return []; }
    const entry = buildRelationshipChangeEntry({ setPath, previousDocument, currentDocument, acceptedAt: acceptedAtFor(setPath) });
    return entry ? [entry] : [];
  });
  const committedChangeLog = () => {
    const bytes = readCommittedOptional(CHANGE_LOG_PATH);
    return bytes ? JSON.parse(bytes) : null;
  };
  return {
    adoptions,
    // These changes only become visible during finalization.
    hasPendingAcceptance(results, bookkeepingPaths) {
      if (adoptions.size) return true;
      // Only skip for bytes already accepted by this source transaction.
      // An out-of-band rewrite still requires the full set of producers.
      if (ids.some(id => bookkeepingPaths?.has(catalogPath(id)) &&
          acceptedCatalogHashes.get(id) !== measure(id).normalized_sha256)) return true;
      return pruneHistoricalQuarantines(readRegistry().registry, results).pruned.length > 0;
    },
    verifyPublished() {
      if (!readFileSync(join(root, POLICY_PATH)).equals(originalPolicyBytes)) throw new Error('Refresh changed its admission policy');
      readRegistry();
      const current = JSON.parse(readFileSync(join(root, BASELINE_PATH)));
      const expectedDocument = structuredClone(previous);
      if (!isDeepStrictEqual(Object.keys(current.catalogs).sort(), [...ids].sort())) throw new Error('Refresh changed baseline ownership');
      const changed = new Map();
      for (const id of ids) {
        const candidate = measure(id);
        if (candidate.normalized_sha256 === previous.catalogs[id].accepted.normalized_sha256) {
          if (!isDeepStrictEqual(current.catalogs[id], previous.catalogs[id])) throw new Error(`Unchanged source advanced baseline: ${id}`);
          continue;
        }
        const { evidence } = check(id, candidate);
        validateRecords(id);
        const proposed = current.catalogs[id];
        const expected = advanceBaseline(previous.catalogs[id], candidate, policy.catalogs[id], proposed.accepted_at, evidence).baseline;
        if (!isDeepStrictEqual(proposed, expected)) throw new Error(`Unverified baseline advancement: ${id}`);
        expectedDocument.catalogs[id] = expected;
        changed.set(id, candidate);
      }
      if (!isDeepStrictEqual(current, expectedDocument)) throw new Error('Refresh changed baseline provenance');
      const logPath = join(root, CHANGE_LOG_PATH);
      const currentLog = existsSync(logPath) ? JSON.parse(readFileSync(logPath, 'utf8')) : null;
      const entries = [
        ...changeEntries((id) => current.catalogs[id].accepted_at, changed),
        ...relationshipEntries((setPath) => currentLog?.relationship_sets?.[setPath]?.at(-1)?.accepted_at ?? null),
      ];
      const expectedLog = entries.length ? mergeChangeLog(committedChangeLog(), entries) : committedChangeLog();
      if (!isDeepStrictEqual(currentLog, expectedLog)) throw new Error('Refresh change log does not match accepted changes');
      return true;
    },
    recordResult(result) {
      if (result.status === 'accepted') {
        for (const id of ids) if (result.paths.some((path) => catalogPath(id) === path || catalogPath(id).startsWith(`${path}/`))) {
          acceptedCatalogHashes.set(id, measure(id).normalized_sha256);
        }
      }
      const prior = readRegistry().registry;
      const quarantine = (prior.quarantine || []).filter(entry => entry.refresh_source_id !== result.sourceId);
      if (result.status !== 'quarantined' && quarantine.length === (prior.quarantine || []).length) return;
      const registry = { ...prior, quarantine };
      if (result.status === 'quarantined') {
        const catalogIds = ids.filter((id) => result.paths.some((path) => catalogPath(id) === path || catalogPath(id).startsWith(`${path}/`)));
        const artifactIds = (registry.catalog_source_bundles || [])
          .filter((bundle) => catalogIds.includes(bundle.catalog_id)).flatMap((bundle) => bundle.primary_artifact_ids || []);
        for (const id of new Set(artifactIds.length ? artifactIds : [result.sourceId])) {
          registry.quarantine.push({
            id, refresh_source_id: result.sourceId, task_id: result.taskId,
            reason: result.error, attempted_at: new Date().toISOString(),
            disposition: 'retained_last_good',
            ...(result.editorial ? { editorial: result.editorial } : {}),
          });
        }
      }
      writeJsonAtomically(registryPath, registry);
    },
    validateCandidate(unit) {
      untouched();
      readRegistry();
      const ledger = unit.checkReceiptPath && inputLedger(join(root, unit.checkReceiptPath));
      for (const id of ids) {
        const file = catalogPath(id);
        if (!unit.paths.some(path => file === path || file.startsWith(`${path}/`))) continue;
        const candidate = measure(id);
        if (!options.validateRecords && ledger?.active) sourceRegistry();
        const evidence = ledger?.active ? [...new Set([
          ...nativeInventoryPaths(root, id), curatedEvidence[id],
          id === 'fedramp-2026' && 'data/fedramp-2026-rules.json',
          PUBLISHER_RECONCILIATION[id]?.file,
        ].filter(Boolean))] : [];
        const hashes = fileHashes(evidence.map(path => join(root, path)));
        const disa = evidence.indexOf('data/disa-artifact-manifest.json');
        if (disa !== -1 && hashes[disa]) {
          hashes[disa] = disaAdmissionIdentity(JSON.parse(readFileSync(join(root, evidence[disa]))),
            JSON.parse(readFileSync(join(root, unit.checkReceiptPath))));
        }
        const inputs = ledger?.active && [admissionRegistry(), evidence, hashes, policy.catalogs[id]];
        const outputs = () => [candidate.normalized_sha256, candidate.identity_sha256];
        const name = `admission/${id}`;
        const reusable = ledger?.active && (disa === -1 || hashes[disa]);
        if (reusable && candidate === previous.catalogs[id].accepted && ledger.matches(name, inputs, outputs)) continue;
        check(id, candidate);
        validateRecords(id);
        if (reusable) ledger.record(name, inputs, outputs);
      }
      ledger?.save();
    },
    finalize(results, quietPaths) {
      untouched();
      const currentRegistry = readRegistry().registry;
      const { pruned, remaining } = pruneHistoricalQuarantines(currentRegistry, results);
      if (pruned.length) {
        writeJsonAtomically(registryPath, { ...currentRegistry, quarantine: remaining });
      }
      const proposed = structuredClone(previous);
      const now = new Date().toISOString();
      const changed = new Map();
      for (const id of ids) {
        const candidate = measure(id);
        // Retained last-good files do not need a new publisher proof and must
        // never acquire a new accepted date because another source succeeded.
        if (candidate.normalized_sha256 === previous.catalogs[id].accepted.normalized_sha256) continue;
        const file = catalogPath(id);
        if (results.some((result) => result.status === 'quarantined' && result.paths.some((path) => file === path || file.startsWith(`${path}/`))) &&
            acceptedCatalogHashes.get(id) !== candidate.normalized_sha256) {
          throw new Error(`Quarantined source output changed after rollback: ${id}`);
        }
        const { evidence } = check(id, candidate);
        validateRecords(id);
        // The workflow restores bookkeeping-only files on a quiet run.
        // Check the actual bytes again before leaving the reviewed baseline
        // alone. On a heartbeat or a material run retain the full receipt.
        if (quietPaths) {
          if (!quietPaths.has(file) || acceptedCatalogHashes.get(id) !== candidate.normalized_sha256 ||
              isMaterialChange(file, readCommittedOptional(file), readFileSync(join(root, file)))) {
            throw new Error(`Catalog changed after the quiet decision: ${id}`);
          }
          continue;
        }
        proposed.catalogs[id] = advanceBaseline(previous.catalogs[id], candidate, policy.catalogs[id], now, evidence).baseline;
        changed.set(id, candidate);
      }
      if (quietPaths) return previous;
      writeJsonAtomically(join(root, BASELINE_PATH), proposed);
      const entries = [...changeEntries((id) => proposed.catalogs[id].accepted_at, changed), ...relationshipEntries(() => now, results)];
      if (entries.length) writeJsonAtomically(join(root, CHANGE_LOG_PATH), mergeChangeLog(committedChangeLog(), entries));
      return proposed;
    },
  };
}

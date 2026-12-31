import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomically } from './write-json-atomically.mjs';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = /^[a-f0-9]{64}$/;
const fingerprint = data => digest(JSON.stringify(data));
const MAX_PARTS = 4096;

export function fileHashes(paths) {
  return paths.map(file => existsSync(file) ? digest(readFileSync(file)) : null);
}

// Graph endpoint membership depends on identity and eligibility. Routine
// check dates, fetch receipts and unrelated source holds cannot change it.
export function registryIdentity({ publications, artifacts, sources, catalog_source_bundles }) {
  // The final registry migration can reorder whole rows after admission.
  // Keep order inside a bundle, where the primary artifact can matter.
  const byId = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0;
  return fingerprint([
    ...[publications, artifacts, sources].map(list => (list || []).map(item =>
      [item.id, item.publication_source_id, item.graph_eligible, item.authority_class, item.provenance_class]).sort(byId)),
    (catalog_source_bundles || []).map(b => [b.catalog_id, b.publication_source_id, b.primary_artifact_ids,
      b.enrichment_artifact_ids, b.mapping_source_ids]).sort(byId),
  ]);
}

// A publisher digest alone cannot authorize reuse after a change to a parser,
// its dependencies or the admission rules. Compute this once per refresh.
// Source-specific local inputs are bound at the adapter, beside the raw bytes.
export function processorIdentity(root) {
  const files = execFileSync('git', ['ls-files', '-z', '--', 'scripts', 'src/shared', 'src/app', 'src/ui/lib/connectionInventory.mjs',
    'tools/importers', 'tools/normalizers', 'tools/relationship-builders', 'tools/validators', 'tools/lib', 'src/lib', 'package.json', 'package-lock.json',
    'data/schemas', 'data/profiles', 'data/source-refresh-contract.json',
    'data/csf-1.1.json', 'data/curated/reference-catalogs/source-manifest.json',
    'data/curated/nist-structured-catalogs/mobile-bibliography.json', 'data/curated/nist-final-publications.json',
    'data/curated/cui-regulation-context.json', 'data/curated/critical-software-clarifications.json',
    'data/curated/nist-800-53-withdrawals.json',
    'data/source-refresh-policy.json', 'data/source-url-policy.json'],
  { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean).sort();
  if (!files.includes('scripts/refresh-data.mjs')) throw new Error('Missing refresh implementation');
  return fingerprint([process.versions.node.split('.')[0],
    files.map(file => [file, digest(readFileSync(join(root, file)))])]);
}

// The only input history is the reviewed base. No network destinations,
// instructions or data can be supplied by an entry. A miss runs the adapter.
export function acceptedInputs(root) {
  const pipeline = JSON.parse(execFileSync('git', ['show', 'HEAD:data/ingestion-pipeline-manifest.json'],
    { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
  return reusePlan(processorIdentity(root), pipeline);
}

export function reusePlan(processor, prior) {
  const completed = ['complete', 'complete_with_quarantine'].includes(prior?.status);
  return ({ taskId, sourceId, isolation }) => {
    const context = fingerprint([processor, taskId, sourceId]);
    const task = completed && prior.results?.find(row => row.task_id === taskId);
    const entry = isolation === 'fail_fast'
      ? task?.projection?.source_id === sourceId && task.projection
      : task?.source_results?.find(row => row.source_id === sourceId && row.status === 'accepted');
    const previous = entry?.input_proofs;
    if (!Array.isArray(previous) || previous.length > MAX_PARTS ||
        !previous.every(value => typeof value === 'string' && hash.test(value))) return { context, prior: [] };
    // Older manifests still allow exact matches. Diagnostic digests can
    // explain a miss, but never authorize a hit.
    const decisions = entry.input_decisions;
    if (!Array.isArray(decisions) || decisions.length !== previous.length ||
        !hash.test(entry.input_context)) return { context, prior: previous };
    return { context, prior: previous, previousContext: entry.input_context,
      inputs: decisions.map(row => row?.input_sha256).filter(value => hash.test(value)),
      upstream: decisions.map(row => row?.upstream_sha256).filter(value => hash.test(value)) };
  };
}

function proofKey(context, name, inputs, outputs) {
  const values = outputs();
  if (!Array.isArray(values) || !values.length || values.some(value => value == null)) return null;
  return fingerprint([context, name, inputs, values]);
}

// A read-only preflight can recognize an accepted binding. Only a successful
// unit with its own fresh receipt can carry the proof into the next manifest.
export function previouslyAccepted(plan, name, inputs, outputs) {
  if (!hash.test(plan?.context || '') || !plan.prior?.length) return false;
  const key = proofKey(plan.context, name, inputs, outputs);
  return Boolean(key && plan.prior.includes(key));
}

// This is an optimization inside the existing per-source transaction. A failed
// attempt loses its receipt, including proofs, on rollback. Only the completed
// manifest can carry accepted proofs into the next checkout.
export function inputLedger(path = process.env.CONTROL_ATLAS_SOURCE_CHECK_RECEIPT) {
  const read = () => JSON.parse(readFileSync(path, 'utf8'));
  const plan = path && existsSync(path) && read().input_reuse;
  const active = Boolean(plan && hash.test(plan.context));
  const prior = new Set(active ? plan.prior : []);
  const accepted = new Map();
  const preflight = new Set();
  const mismatches = new Set();
  const inputsSeen = new Set(plan?.inputs);
  const upstreamSeen = new Set(plan?.upstream);
  const proof = (name, inputs, outputs) => proofKey(plan.context, name, inputs, outputs);
  function remember(key, name, inputs, upstream, hit) {
    if (!key || accepted.has(key)) return;
    const input = fingerprint([name, inputs]);
    let reason;
    if (hit) reason = 'reused';
    else if (preflight.has(key)) reason = 'preflight_reused';
    else if (mismatches.has(input) && prior.has(key)) reason = 'output_mismatch';
    else if (prior.has(key)) reason = 'verified_again';
    else if (!prior.size) reason = 'no_prior_proof';
    else if (!plan.previousContext) reason = 'legacy_proof';
    else if (plan.previousContext !== plan.context) reason = 'processor_changed';
    else if (inputsSeen.has(input)) reason = mismatches.has(input) ? 'output_mismatch' : 'output_changed';
    else if (upstreamSeen.has(upstream)) reason = 'dependency_changed';
    else reason = 'input_changed';
    accepted.set(key, { operation: name, reason, input_sha256: input,
      ...(upstream ? { upstream_sha256: upstream } : {}) });
  }
  return {
    active,
    known(name, inputs, outputs) {
      if (!active || !prior.size) return false;
      const key = proof(name, inputs, outputs);
      if (!key || !prior.has(key)) return false;
      preflight.add(key);
      return true;
    },
    // The lazy output reader is never invoked for standalone acquisition.
    matches(name, inputs, outputs, upstream) {
      if (!active || !prior.size) return false;
      const key = proof(name, inputs, outputs);
      if (!key || !prior.has(key)) {
        mismatches.add(fingerprint([name, inputs]));
        return false;
      }
      remember(key, name, inputs, upstream, true);
      return true;
    },
    record(name, inputs, outputs, upstream) {
      if (!active) return;
      remember(proof(name, inputs, outputs), name, inputs, upstream, false);
    },
    save() {
      if (!active || !accepted.size) return;
      const receipt = read();
      if (receipt.input_reuse?.context !== plan.context) throw new Error('Refresh input context changed');
      // Multiple adapters can share a unit and save in separate calls.
      // Keep the first decision for each distinct completed result.
      const combined = new Map((receipt.input_proofs || []).map((key, i) => [key, receipt.input_decisions?.[i]]));
      if ([...combined.values()].some(row => !row)) throw new Error('Incomplete refresh input decision');
      for (const [key, row] of accepted) if (!combined.has(key)) combined.set(key, row);
      // A very large inventory can always run without this optimization.
      receipt.input_proofs = combined.size <= MAX_PARTS ? [...combined.keys()].sort() : [];
      receipt.input_decisions = receipt.input_proofs.map(key => combined.get(key));
      receipt.reused_inputs = receipt.input_decisions.filter(row =>
        row.reason === 'reused' || row.reason === 'preflight_reused').length;
      writeJsonAtomically(path, receipt);
      accepted.clear();
      preflight.clear();
      mismatches.clear();
    },
  };
}

export function recordedInputs(path) {
  const receipt = JSON.parse(readFileSync(path, 'utf8'));
  const proofs = receipt.input_proofs;
  if (!Array.isArray(proofs) || !proofs.length || proofs.length > MAX_PARTS ||
      !proofs.every(value => typeof value === 'string' && hash.test(value))) return {};
  return { input_proofs: proofs, reused_inputs: receipt.reused_inputs || 0,
    input_context: receipt.input_reuse.context, input_decisions: receipt.input_decisions };
}

// Reuse the small, derived fields needed to discover a publisher's next
// requests. They come from the accepted local output, never from the ledger.
// Always make the request first. A reused parent cannot vouch for a child.
export function projectInput(ledger, name, inputs, previous, project) {
  if (!ledger?.active) return project();
  if (previous != null && ledger.matches(name, inputs, () => [previous])) return previous;
  const current = project();
  ledger.record(name, inputs, () => [current]);
  return current;
}

export async function projectJson(response, url, { ledger, name, previous, select }) {
  if (!response.ok) throw new Error(`Publisher metadata unavailable (${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const inputs = [url, response.url || url, response.status, digest(bytes)];
  return projectInput(ledger, name, inputs, previous,
    () => select(JSON.parse(new TextDecoder().decode(bytes))));
}

// Use for a complete projection whose outputs are owned files. The check is
// made before decoding publisher bytes. Dependencies include any local inputs
// (e.g. reviewed corrections) consulted by the normalizer.
export function fileProjection(name, inputs, paths, { receiptPath, dependencies = [] } = {}) {
  const ledger = inputLedger(receiptPath);
  if (!ledger.active) return { reused: false, commit() {} };
  const local = fileHashes(dependencies);
  if (local.includes(null)) return { reused: false, commit() {} };
  // The normalizer can annotate its input with retrieval dates or derived
  // values after this point. Freeze the decision at acquisition time.
  const binding = fingerprint([inputs, local]);
  const upstream = dependencies.length ? fingerprint([name, inputs]) : undefined;
  const outputs = () => fileHashes(paths);
  const reused = ledger.matches(name, binding, outputs, upstream);
  if (reused) ledger.save();
  return {
    active: true,
    reused,
    commit() {
      if (reused) return;
      ledger.record(name, binding, outputs, upstream);
      ledger.save();
    },
  };
}

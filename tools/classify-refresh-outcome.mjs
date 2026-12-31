#!/usr/bin/env node
// After a refresh has run, decide whether anything is worth publishing.
//
// A refresh re-fetches every source, and re-stamps retrieval dates in dozens of
// files even when the publishers changed nothing. Building, testing, opening a
// pull request and deploying to prove that nothing changed is the most expensive
// way to learn it. This tool separates a material change (records, versions,
// relationships, evidence) from bookkeeping (dates, run timings), and tells the
// workflow to stop early when only bookkeeping moved.
//
// A slow heartbeat still publishes, so "last checked" dates on the site stay
// truthful well inside the 45-day staleness window.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceCheckedAt, sourceFreshness } from '../src/shared/source-freshness.mjs';
import { disaCanonicalHash } from '../scripts/lib/disa-public-inventory.mjs';

// Dates and timings describe the run, not the source.
export const VOLATILE_KEYS = new Set([
  'generated_at', 'retrieved_at', 'retrieval_timestamp', 'snapshot_date', 'observed_at', 'last_checked',
  'last_imported', 'lastUpdated', 'attempted_at', 'started_at', 'completed_at', 'checked_at', 'duration_ms',
  'last_retrieval_checked',
]);
const DISA_MANIFEST = 'data/disa-artifact-manifest.json';
// Whole files that record what this run did and nothing about the sources.
export const TELEMETRY_FILES = new Set(['data/ingestion-pipeline-manifest.json']);
export const HEARTBEAT_DAYS = 21;

const DISA_CLOCKS = new Set(['observed_at', 'checked_at', 'retrieval_timestamp']);
function stable(value, receipt = false, disa = false) {
  if (Array.isArray(value)) return `[${value.map((item) => stable(item, receipt, disa)).join(',')}]`;
  if (value && typeof value === 'object') {
    const verifiedScope = disa || value.scope === 'publisher_inventory_and_native_verification';
    // Revalidation and a fresh download can prove the same bytes. Preserve
    // scope, source identity, checksums and any loss of proof in either case.
    return `{${Object.keys(value).filter(key => !VOLATILE_KEYS.has(key) || (verifiedScope && DISA_CLOCKS.has(key))).sort()
      .map((key) => {
        const field = receipt && key === 'validation' && value[key] === 'revalidated' ? 'remote' : value[key];
        return `${JSON.stringify(key)}:${stable(field, receipt || key === 'check_evidence' || key === 'retrieval_evidence', verifiedScope)}`;
      }).join(',')}}`;
  }
  return JSON.stringify(value);
}

function automaticChecks(registry) {
  return new Map((registry?.freshness?.sources || [])
    .filter((entry) => entry.sync_model === 'auto_synced')
    .map((entry) => [entry.source_id, sourceCheckedAt(entry)]));
}

// Compare copies only. Keep first, lost, malformed or regressing evidence
// visible, and never ignore a similarly named field in a publisher record.
function advanced(from, to) {
  const valid = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z');
  return valid(from) && valid(to) && Date.parse(to) >= Date.parse(from);
}

function matchTime(old, next, key) {
  if (advanced(old?.[key], next?.[key])) next[key] = old[key];
}

// The DISA checksum binds the complete observation, including its clock.
// Check both bindings before discounting that clock in the manifest and
// its copies in Sources. A changed disposition always changes the result.
function observationPair(change) {
  if (!change?.head || !change.working) return null;
  try {
    const pair = [change.head, change.working].map(bytes => JSON.parse(bytes).public_inventory);
    if (!pair.every(({ receipt, reconciliation }) => reconciliation && receipt.inventory_checksum &&
        receipt.checked_at === reconciliation.observed_at &&
        receipt.inventory_checksum === reconciliation.inventory_checksum &&
        receipt.reconciliation_checksum === disaCanonicalHash(reconciliation))) return null;
    const [old, next] = pair.map(entry => entry.reconciliation);
    if (!advanced(old.observed_at, next.observed_at) ||
        disaCanonicalHash(old) !== disaCanonicalHash({ ...next, observed_at: old.observed_at })) return null;
    return pair.map(entry => entry.receipt);
  } catch { return null; }
}

function matchDisaCheck(before, after, pair) {
  const previous = before?.inventory;
  const current = after?.inventory;
  if (pair && previous && current && [previous, current].every((row, i) =>
    row.reconciliation_checksum === pair[i].reconciliation_checksum &&
    row.inventory_checksum === pair[i].inventory_checksum && row.checked_at === pair[i].checked_at)) {
    if (before.checked_at === previous.checked_at && after.checked_at === current.checked_at) {
      after.checked_at = before.checked_at;
    }
    current.checked_at = previous.checked_at;
    current.reconciliation_checksum = previous.reconciliation_checksum;
  }
  const oldProof = before?.native_acceptance;
  const proof = after?.native_acceptance;
  if ([previous, current, oldProof, proof].every(row => /^[a-f0-9]{40}$/.test(row?.code_commit)) &&
      previous.code_commit === oldProof.code_commit && current.code_commit === proof.code_commit) {
    current.code_commit = previous.code_commit;
    proof.code_commit = previous.code_commit;
  }
  matchTime(oldProof, proof, 'verified_at');
  proof?.archives?.forEach((row, i) => {
    matchTime(oldProof?.archives?.[i], row, 'verified_at');
    matchTime(oldProof?.archives?.[i], row, 'retrieval_timestamp');
  });
}

function matchRunMetadata(path, before, after, pair) {
  if (path === DISA_MANIFEST) {
    matchDisaCheck({ inventory: before.public_inventory?.receipt, native_acceptance: before.native_acceptance },
      { inventory: after.public_inventory?.receipt, native_acceptance: after.native_acceptance }, pair);
    if (pair) after.public_inventory.reconciliation.observed_at = before.public_inventory.reconciliation.observed_at;
    matchTime(before, after, 'retrieval_timestamp');
    after.reconciliation?.standalone_packages?.forEach((row, i) => {
      matchTime(before.reconciliation?.standalone_packages?.[i], row, 'verified_at');
      matchTime(before.reconciliation?.standalone_packages?.[i], row, 'retrieval_timestamp');
    });
  } else if (path === 'data/source-registry.json') {
    after.freshness?.sources?.forEach((row, i) => {
      const old = before.freshness?.sources?.[i];
      if (old?.source_id === row.source_id && row.check_evidence?.scope === 'publisher_inventory_and_native_verification') {
        matchDisaCheck(old.check_evidence, row.check_evidence, pair);
      }
    });
  } else if (path === 'data/artifact-hydration-manifest.json') {
    after.results?.forEach((row, i) => {
      if (row.status === 'OK') matchTime(before.results?.[i], row, 'verified_at');
    });
  } else if (path === 'data/commons-health-report.json') {
    matchTime(before, after, 'checkedAt');
    after.results?.forEach((row, i) => matchTime(before.results?.[i], row, 'checkedAt'));
  } else if (path === 'data/olir-catalog-manifest.json') {
    after.processed_items?.forEach((row, i) => {
      const old = before.processed_items?.[i];
      // Transient failures must still advance toward the existing third-run alert.
      if (![old, row].every(item => item?.refresh_status === 'retained_last_good' &&
          item.retention?.cause === 'publisher_unavailable')) return;
      const count = old.retention.consecutive_refreshes;
      if (Number.isSafeInteger(count) && count > 0 && row.retention.consecutive_refreshes === count + 1) {
        row.retention.consecutive_refreshes = count;
      }
    });
  }
}

export function isMaterialChange(path, head, working, pair) {
  if (TELEMETRY_FILES.has(path)) return false;
  if (head === null || working === null) return head !== working;
  if (Buffer.compare(head, working) === 0) return false;
  if (!path.endsWith('.json')) return true;
  try {
    const before = JSON.parse(head.toString('utf8'));
    const after = JSON.parse(working.toString('utf8'));
    // Losing or correcting a previously published check is a change to the
    // claim readers see. Pass it to validation even on an otherwise quiet day.
    if (path === 'data/source-registry.json') {
      const current = automaticChecks(after);
      for (const [id, day] of automaticChecks(before)) {
        if (day && (!current.get(id) || current.get(id) < day)) return true;
      }
    }
    matchRunMetadata(path, before, after, path === DISA_MANIFEST && pair === undefined
      ? observationPair({ head, working }) : pair);
    return stable(before, false, path === DISA_MANIFEST) !== stable(after, false, path === DISA_MANIFEST);
  } catch {
    return true;
  }
}

/** Oldest "last checked" among sources this refresh keeps current. */
export function oldestCheckedDay(registry) {
  const days = (registry?.freshness?.sources || [])
    .filter((entry) => entry.sync_model === 'auto_synced' && sourceCheckedAt(entry))
    .map((entry) => Date.parse(`${entry.last_checked}T00:00:00Z`));
  return days.length ? Math.min(...days) : null;
}

// A retained old date cannot get fresher by republishing it. Match each
// automatic source separately so a hold cannot hide a different due source.
function dueForUpdate(headRegistry, workingRegistry, now) {
  const oldest = oldestCheckedDay(headRegistry);
  if (oldest === null) return true;
  const updated = automaticChecks(workingRegistry);
  const today = now.toISOString().slice(0, 10);
  return headRegistry.freshness.sources.some((entry) => {
    if (entry.sync_model !== 'auto_synced') return false;
    const age = sourceFreshness(entry, now).age_days;
    if (!workingRegistry) return age !== null && age >= HEARTBEAT_DAYS;
    const day = updated.get(entry.source_id);
    if (!day || day > today) return false;
    return age === null || (age >= HEARTBEAT_DAYS && day > entry.last_checked);
  });
}

export function classifyRefresh({ changes, headRegistry, workingRegistry, now = new Date() }) {
  const material = [];
  const bookkeeping = [];
  const pair = observationPair(changes.find(change => change.path === DISA_MANIFEST));
  for (const { path, head, working } of changes) {
    if (head === working || (head && working && head.equals(working))) continue;
    if (isMaterialChange(path, head, working, pair)) material.push(path);
    else bookkeeping.push(path);
  }
  const heartbeatDue = dueForUpdate(headRegistry, workingRegistry, now);
  return {
    publish: material.length > 0 || heartbeatDue,
    material_paths: material,
    bookkeeping_paths: bookkeeping,
    heartbeat_due: heartbeatDue,
    reason: material.length ? 'material_source_change' : heartbeatDue ? 'freshness_heartbeat' : 'no_material_change',
  };
}

const git = (args, options = {}) => execFileSync('git', args, { maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], ...options });

export function collectChanges(root) {
  const tracked = git(['diff', '--no-renames', '--name-only', '-z', 'HEAD', '--', 'data', 'maps'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z', '--', 'data', 'maps'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const committed = new Set(git(['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', 'data', 'maps'], { cwd: root, encoding: 'utf8' }).split('\0'));
  return [...new Set([...tracked, ...untracked])].filter((path) => !path.startsWith('data/generated/')).map((path) => {
    let working = null;
    try { working = readFileSync(resolve(root, path)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    return { path, head: committed.has(path) ? git(['show', `HEAD:${path}`], { cwd: root }) : null, working };
  });
}

export function refreshBuildDecision(root, changes = collectChanges(root)) {
  const headRegistry = JSON.parse(git(['show', 'HEAD:data/source-registry.json'], { cwd: root, encoding: 'utf8' }));
  const workingRegistry = JSON.parse(readFileSync(resolve(root, 'data/source-registry.json'), 'utf8'));
  return classifyRefresh({ changes, headRegistry, workingRegistry });
}

function main() {
  const root = process.cwd();
  const changes = collectChanges(root);
  const outcome = refreshBuildDecision(root, changes);
  if (!outcome.publish) {
    // Nothing here is worth a build, a pull request or a deploy. Put the tree back.
    const tracked = changes.filter(({ head }) => head !== null).map(({ path }) => path);
    if (tracked.length) git(['checkout', 'HEAD', '--', ...tracked], { cwd: root });
  }
  const summary = `Refresh outcome: ${outcome.reason}; ${outcome.material_paths.length} material path(s), `
    + `${outcome.bookkeeping_paths.length} bookkeeping-only path(s)${outcome.publish ? '' : ' restored'}.`;
  console.log(summary);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `publish=${outcome.publish}\nreason=${outcome.reason}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { main(); } catch (error) { console.error(`Refresh outcome classification failed: ${error.message}`); process.exitCode = 1; }
}

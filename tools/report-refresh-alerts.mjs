#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { validateDisaAcceptanceEvidence } from '../scripts/lib/disa-source-acceptance.mjs';

const SOURCE_ID = /^[a-z0-9][a-z0-9._-]{0,119}$/;
const MARKER = /^<!-- control-atlas-refresh:([a-z0-9][a-z0-9._-]{0,119}) -->\r?\n/;

const DOD_ACCESS_GROUP = 'dod-zt-publisher-access';
const DOD_ACCESS_SOURCES = new Set([
  'artifact-dod-zt-reference-architecture-v2', 'artifact-dod-zt-strategy',
  'artifact-dod-zt-capabilities', 'artifact-dod-zt-execution-roadmap',
  'artifact-dod-zt-overlays-2024', 'artifact-dod-zt-operational-technology',
  'artifact-dod-zt-newsletter-2024-11', 'artifact-dod-zt-strategy-placemats',
]);
const publisherAccessFailure = result => result.status === 'quarantined' &&
  /^(?:Hydration artifact-dod-zt-[a-z0-9-]+ failed:\s*)?HTTP\s*(?:403|404)$/.test(String(result.error || '').trim());


function safeText(value) {
  return String(value ?? '')
    .replace(/(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]+/g, '[redacted]')
    .replace(/(authorization\s*[:=]\s*(?:bearer|token)\s+)\S+/gi, '$1[redacted]')
    .replace(/([?&](?:token|access_token|key|api_key)=)[^\s&#]+/gi, '$1[redacted]')
    .split('').map((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? ' ' : char).join('')
    .slice(0, 2000)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/([\\`*_{}[\]()#+.!|~])/g, '\\$1').replace(/@/g, '@\u200b');
}

function checkedRunUrl(runUrl) {
  if (!runUrl) return null;
  const url = new URL(runUrl);
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port || url.username || url.password ||
      !/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/\d+$/.test(url.pathname) || url.search || url.hash) {
    throw new Error('Invalid GitHub Actions run URL');
  }
  return url.href;
}

export function planAlertChanges(results, issues = [], runUrl = null, { disaAccepted = false, canRecover = true } = {}) {
  if (results == null) return [];
  if (!Array.isArray(results) || !Array.isArray(issues)) throw new Error('Expected source results and GitHub issues arrays');
  const run = checkedRunUrl(runUrl);
  const sources = new Map();
  for (const result of results) {
    if (!SOURCE_ID.test(result?.sourceId || '')) throw new Error('Invalid refresh source ID');
    if (sources.has(result.sourceId)) {
      if (JSON.stringify(sources.get(result.sourceId)) !== JSON.stringify(result)) throw new Error(`Conflicting source results: ${result.sourceId}`);
      continue;
    }
    sources.set(result.sourceId, result);
  }
  // Presentation grouping only: original source results, evidence and quarantine
  // remain unchanged. Other failure types retain their individual incidents.
  const dodResults = [...DOD_ACCESS_SOURCES].map(id => sources.get(id)).filter(Boolean);
  const heldAccess = dodResults.filter(publisherAccessFailure);
  const completeRecovery = dodResults.length === DOD_ACCESS_SOURCES.size &&
    dodResults.every(result => ['accepted', 'accepted_partial'].includes(result.status));
  if (heldAccess.length || completeRecovery) {
    for (const result of dodResults) {
      // Group the access failures only. An explicitly accepted file can
      // resolve its own prior alert even while another file remains held.
      if (publisherAccessFailure(result)) sources.delete(result.sourceId);
    }
    sources.set(DOD_ACCESS_GROUP, { sourceId: DOD_ACCESS_GROUP,
      status: heldAccess.length ? 'quarantined' : 'accepted', publisherMembers: dodResults,
      error: 'Automatic access to the DoD CIO public library remains unavailable; accepted source bytes and dates are retained.' });
  }
  const plans = [];
  for (const [sourceId, original] of sources) {
    const result = sourceId === 'fetch-disa-library' && ['accepted', 'accepted_partial'].includes(original.status) && !disaAccepted
      ? { ...original, status: 'quarantined', error: 'DISA metadata observation or retained content alone lacks current byte/native acceptance.' } : original;
    if (!['accepted', 'accepted_partial', 'quarantined'].includes(result.status)) continue;
    let matching = issues.filter((issue) => !issue.pull_request &&
      MARKER.exec(issue.body || '')?.[1] === sourceId && Number.isSafeInteger(issue.number) && issue.number > 0)
      .sort((left, right) => left.number - right.number);
    if (sourceId === DOD_ACCESS_GROUP && !matching.length) {
      const prior = issues.filter(issue => !issue.pull_request &&
        heldAccess.some(result => result.sourceId === MARKER.exec(issue.body || '')?.[1]) &&
        publisherAccessFailure({ status: 'quarantined',
          error: (issue.body || '').split('Reported failure: ')[1]?.split('\n\n')[0] }) &&
        Number.isSafeInteger(issue.number) && issue.number > 0).sort((a, b) => a.number - b.number)[0];
      // Reuse one existing operational record; operators consolidate siblings.
      if (prior) matching = [prior];
    }
    const marker = `<!-- control-atlas-refresh:${sourceId} -->`;
    const link = run ? `\n\n[Refresh run](${run})` : '';
    if (result.status !== 'quarantined') {
      if (!canRecover) continue;
      // A partial acceptance keeps last-good data for what could not be refreshed and
      // records why. It is a limitation tracked in the manifest, not an open incident.
      const count = result.status === 'accepted_partial' && Array.isArray(result.limitations) ? result.limitations.length : 0;
      const limits = count ? ` with ${count} recorded limitation${count === 1 ? '' : 's'} (previous data retained)` : '';
      for (const issue of matching.filter((entry) => entry.state === 'open')) {
        plans.push({ type: 'update', sourceId, number: issue.number, payload: {
          state: 'closed', state_reason: 'completed',
          body: `${marker}\nSource refresh recovered: the source candidate was accepted${limits}.${link}`,
        } });
      }
      continue;
    }
    const title = sourceId === DOD_ACCESS_GROUP ? 'Publisher follow-up: DoD CIO Zero Trust source access' : `Source refresh quarantined: ${sourceId}`;
    const attempts = Number.isSafeInteger(result.attempts) && result.attempts > 0 ? result.attempts : 'unknown';
    const body = `${marker}\nThe latest source refresh failed validation or retrieval. Its previously accepted files were retained.\n\nSource: ${sourceId}\n\nAttempts: ${attempts}\n\nReported failure: ${safeText(result.error || 'No diagnostic was recorded.')}\n\nReview the publisher response and refresh validation before retrying.${link}`;
    const publisherBody = sourceId === DOD_ACCESS_GROUP ? `${marker}\nAutomatic access remains unavailable. Per-file quarantine, retained content and original dates are unchanged. Browser downloads can succeed independently of the scheduled client.\n\n${[...DOD_ACCESS_SOURCES].map(id => {
      const member = original.publisherMembers.find(result => result.sourceId === id);
      return `- ${id}: ${member ? safeText(member.status) + (member.error ? ' — ' + safeText(member.error) : '') : 'not checked; recovery unknown'}`;
    }).join('\n')}\n\n[Current official Library](https://dowcio.war.gov/Library/) · [Retained historical overlay and its archived copy](https://atlas.rambulls.dev/#/sources?source=dod-zt-overlays-2024)\n\nNext action: check whether the publisher offers a supported public machine-download path. Reconcile changed bytes through the existing source transaction; do not replace original evidence with the archive or infer retirement from access failure.${link}` : body;
    const [existing, ...duplicates] = matching;
    if (!existing) plans.push({ type: 'create', sourceId, payload: { title, body: publisherBody } });
    // A new weekly run URL is not a new incident. Preserve the original
    // occurrence link until the diagnostic changes or the source recovers.
    else if (existing.state !== 'open' || existing.title !== title ||
      existing.body?.replace(/\n\n\[Refresh run\]\(https:\/\/github\.com\/[^\s)]+\/actions\/runs\/\d+\)$/, '') !==
      publisherBody.replace(/\n\n\[Refresh run\]\(https:\/\/github\.com\/[^\s)]+\/actions\/runs\/\d+\)$/, '')) {
      plans.push({ type: 'update', sourceId, number: existing.number, payload: { title, body: publisherBody, state: 'open' } });
    }
    for (const duplicate of duplicates.filter((entry) => entry.state === 'open' && sourceId !== 'fetch-disa-library' && sourceId !== DOD_ACCESS_GROUP)) {
      plans.push({ type: 'update', sourceId, number: duplicate.number, payload: {
        state: 'closed', state_reason: 'not_planned',
        body: `${marker}\nDuplicate generated alert. Follow issue #${existing.number}.${link}`,
      } });
    }
  }
  return plans;
}

export function reportRefreshAlerts(options = {}) {
  const reportPath = options.reportPath || resolve('.local/source-refresh-results.json');
  if (!existsSync(reportPath)) return [];
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  if (report.schema_version !== '1.0' || !Array.isArray(report.results)) throw new Error('Invalid source refresh report');
  const olir = report.results.find((result) => result.sourceId === 'fetch-olir-catalog');
  if (olir?.status === 'accepted') {
    const manifest = JSON.parse(readFileSync(options.olirManifestPath || resolve('data/olir-catalog-manifest.json'), 'utf8'));
    report.results = applyOlirRetentionHealth(report.results, manifest);
  }
  let disaAccepted = false;
  const disaResult = report.results.find((result) => result.sourceId === 'fetch-disa-library');
  if (['accepted', 'accepted_partial'].includes(disaResult?.status)) {
    try {
      const root = options.root || process.cwd();
      const manifest = JSON.parse(readFileSync(join(root, 'data/disa-artifact-manifest.json'), 'utf8'));
      const receipt = JSON.parse(readFileSync(join(root, '.local/source-check-receipts/fetch-disa-library--fetch-disa-library.json'), 'utf8'));
      disaAccepted = validateDisaAcceptanceEvidence(root, manifest, receipt, { startedAt: report.started_at, completedAt: disaResult.completed_at });
    } catch { /* Failed/missing evidence retains the incident, never recovery. */ }
  }
  const repository = options.repository || process.env.GITHUB_REPOSITORY || 'RAMBULLS/control-atlas';
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repository)) throw new Error('Invalid GitHub repository');
  const runUrl = options.runUrl || (process.env.GITHUB_RUN_ID ? `https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}` : null);
  // Validate before even issuing the read request.
  const canRecover = ['complete', 'complete_with_quarantine'].includes(report.status);
  planAlertChanges(report.results, [], runUrl, { disaAccepted, canRecover });
  const gh = options.execFileImpl || execFileSync;
  const pages = JSON.parse(gh('gh', ['api', '--paginate', '--slurp', `repos/${repository}/issues?state=all&per_page=100`], {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  }));
  if (!Array.isArray(pages) || pages.some((page) => !Array.isArray(page))) throw new Error('Invalid paginated GitHub issues response');
  const plans = planAlertChanges(report.results, pages.flat(), runUrl, { disaAccepted, canRecover });
  for (const plan of plans) {
    gh('gh', ['api', '--method', plan.type === 'create' ? 'POST' : 'PATCH',
      `repos/${repository}/issues${plan.type === 'create' ? '' : `/${plan.number}`}`, '--input', '-'], {
      input: JSON.stringify(plan.payload), encoding: 'utf8', maxBuffer: 1024 * 1024,
    });
  }
  return plans;
}

// A failure that looks temporary but survives this many consecutive refreshes is
// no longer temporary, and the owner should hear about it.
export const OLIR_TRANSIENT_ESCALATION = 3;

/**
 * Submissions NIST no longer serves keep their last accepted mapping. That is a
 * recorded limitation, not an outage. Only failures that look temporary but keep
 * repeating, or retention with no recorded cause, stay quarantined.
 */
export function applyOlirRetentionHealth(results, manifest) {
  if (!Array.isArray(manifest.processed_items)) throw new Error('Missing OLIR retention evidence');
  const retained = manifest.processed_items.filter((item) => item.refresh_status === 'retained_last_good');
  if (!retained.length) return results;
  const unresolved = retained.filter((item) => !item.retention ||
    (item.retention.cause === 'transient' && item.retention.consecutive_refreshes >= OLIR_TRANSIENT_ESCALATION));
  return results.map((result) => {
    if (result.sourceId !== 'fetch-olir-catalog' || result.status !== 'accepted') return result;
    if (unresolved.length) {
      const detail = unresolved.map((item) => `${item.id}: ${item.refresh_error}`).join('; ');
      return { ...result, status: 'quarantined', error: `OLIR retained previously accepted submissions: ${detail}` };
    }
    return {
      ...result, status: 'accepted_partial',
      limitations: retained.map((item) => ({
        id: item.id, cause: item.retention.cause, since: item.retention.first_retained_at,
        consecutive_refreshes: item.retention.consecutive_refreshes, reason: item.refresh_error,
      })),
    };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    console.log(`Applied ${reportRefreshAlerts().length} source refresh alert changes.`);
  } catch (error) {
    console.error(`Source refresh alert reporting failed: ${safeText(error.message)}`);
    process.exitCode = 1;
  }
}

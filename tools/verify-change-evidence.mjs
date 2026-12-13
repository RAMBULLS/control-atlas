import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assertRefreshPaths } from './automerge-source-refresh.mjs';

const gates = {
  automationChanged: 'automation', contentChanged: 'content', unitRequired: 'unit',
  buildRequired: 'build', browserRequired: 'browser', accessibilityRequired: 'accessibility',
  lighthouseRequired: 'lighthouse', dataRequired: 'generated', workflowLintRequired: 'workflow-lint',
};
export function verifyGateEvidence(map, results, candidate) {
  if (!candidate || map.candidateSha !== candidate) throw new Error('Stale or missing candidate evidence');
  const required = new Set(['changes', 'prepush', 'generated']);
  for (const [flag, job] of Object.entries(gates)) {
    if (typeof map[flag] !== 'boolean') throw new Error(`Missing change-map field ${flag}`);
    if (map[flag]) required.add(job);
  }
  if (map.evidenceOnly) required.add('evidence');
  if ((map.buildRequired || map.unitRequired) && !map.evidenceOnly && !map.automationOnly) required.add('fast');
  if (map.buildRequired) { required.add('contracts'); required.add('windows-process'); }
  if (map.browserRequired) required.add('visual');
  if (map.buildRequired && results.changes?.outputs?.ui_review_required === 'true') required.add('ui-review');
  for (const job of required) {
    if (results[job]?.result !== 'success') throw new Error(`Missing successful evidence for selected gate ${job}`);
  }
  for (const [job, value] of Object.entries(results)) {
    if (['failure', 'cancelled'].includes(value.result)) throw new Error(`Contradictory failed evidence for ${job}`);
  }
  return [...required];
}

export function externalPaths(paths, sources = {}, ownedPaths = []) {
  const known = /^(?:scripts\/(?:fetch-|discover-|refresh-data|lib\/(?:ingestion|source-url|retry))|tools\/(?:importers|relationship-builders)\/)/;
  const executable = /^(?:src|scripts|tools|config|public)\/.*\.(?:[cm]?[jt]sx?|json|ya?ml|toml)$/;
  const integration = /\b(?:fetch|WebSocket|XMLHttpRequest|EventSource)\s*\(|\b(?:axios|posthog|sentry|firebase|supabase|skyscanner)\b|(?:from\s*|import\s*\(|require\s*\()\s*['"][^'"]*(?:sdk|client)|\b(?:endpoint|baseUrl|apiUrl)\b/i;
  return paths.filter(path => known.test(path) || ownedPaths.includes(path) ||
    (executable.test(path) && (integration.test(sources[path] || '') ||
      (/^(?:config\/)|config\.[^/]+$/.test(path) && /https?:\/\//.test(sources[path] || '')))));
}

export function verifyMethodComparison(paths, changes, record, sources = {}, ownedPaths = []) {
  const affected = externalPaths(paths, sources, ownedPaths);
  if (!affected.length) return;
  if (!record || record.version !== 1 || !Array.isArray(record.integrations)) throw new Error('Missing external method comparison');
  for (const path of affected) {
    const entry = record.integrations.find(item => item.path === path);
    if (!entry || entry.diffSha256 !== changes[path]) throw new Error(`Missing or stale method comparison for ${path}`);
    if (typeof entry.owner !== 'string' || !entry.owner.trim()) throw new Error(`Missing integration owner for ${path}`);
    for (const method of ['directRead', 'directCall', 'scriptedUi']) {
      const option = entry[method];
      if (!option || !['selected', 'rejected', 'unavailable'].includes(option.result) ||
          typeof option.evidence !== 'string' || option.evidence.trim().length < 12) {
        throw new Error(`Missing method result and evidence for ${path}: ${method}`);
      }
    }
    const selected = ['directRead', 'directCall', 'scriptedUi'].filter(method => entry[method].result === 'selected');
    if (selected.length !== 1) throw new Error(`Contradictory method selection for ${path}`);
    if ('passed' in entry || 'qualified' in entry) throw new Error('A method comparison cannot assert acceptance');
  }
}

export function verifyNoSuppression(diff) {
  const additions = diff.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++'));
  if (additions.some(line => /^\+\s*(?:(?:await\s+)?(?:test|it|describe)\.(?:skip|only)\s*\(|continue-on-error:\s*true)/.test(line))) {
    throw new Error('New skipped tests or ignored workflow failures weaken verification');
  }
}

export function verifyEnforcementWorkflow(workflow) {
  const changes = workflow.split('\n  changes:')[1]?.split('\n  evidence:')[0] || '';
  const required = workflow.split('\n  required:')[1]?.split('\n  checks:')[0] || '';
  if (!changes.includes('run: node tools/verify-change-evidence.mjs --base "$BASE_SHA" --head "$GITHUB_SHA"') ||
      !required.includes('run: node tools/verify-change-evidence.mjs --results --map .ci/ci-change-map.json') ||
      !required.includes('GATE_RESULTS: ${{ toJSON(needs) }}') || /continue-on-error|\n {8}if:/.test(required)) {
    throw new Error('Removed or skipped evidence enforcement');
  }
  const step = changes.split('- name: Validate changed integration evidence')[1]?.split('\n      - ')[0] || '';
  if (!step || /\n {8}if:|continue-on-error/.test(step)) throw new Error('Skipped integration evidence enforcement');
}

function argument(name) { return process.argv[process.argv.indexOf(name) + 1]; }
function git(...args) { return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }); }

export function verifyChangedMethods(base, head) {
  verifyEnforcementWorkflow(git('show', `${head}:.github/workflows/ci.yml`));
  if (!base) {
    if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') return 'No comparison base on manual full run; required jobs supply acceptance.';
    throw new Error('Missing comparison base for change evidence');
  }
  // Both sides of a rename are checked, including removal of an old integration boundary.
  const paths = git('diff', '--no-renames', '--name-only', '-z', `${base}..${head}`).split('\0').filter(Boolean);
  // Existing source-refresh admission owns data-only changes and their publisher proof.
  try { assertRefreshPaths(paths); return 'Source-data admission owns this change.'; } catch { /* Other changes use this gate. */ }
  const verification = paths.filter(path => path.startsWith('tests/') || path.startsWith('.github/workflows/'));
  if (verification.length) verifyNoSuppression(git('diff', '--no-ext-diff', '--unified=0', `${base}..${head}`, '--', ...verification));
  const optionalGit = (...args) => { try { return git(...args); } catch { return ''; } };
  const previous = JSON.parse(optionalGit('show', `${base}:.github/external-methods.json`) || '{"integrations":[]}');
  const ownedPaths = (previous.integrations || []).map(entry => entry.path);
  // Inspect the complete old and new file, so a small SDK option edit or deletion still
  // retains its integration ownership even when the changed lines contain no URL.
  const sources = Object.fromEntries(paths.filter(path => /^(src|scripts|tools|config|public)\//.test(path) && !path.includes('verify-change-evidence')).map(path =>
    [path, optionalGit('show', `${base}:${path}`) + '\n' + optionalGit('show', `${head}:${path}`)]));
  const affected = externalPaths(paths, sources, ownedPaths);
  const changes = Object.fromEntries(affected.map(path => [path,
    createHash('sha256').update(git('diff', '--no-ext-diff', '--binary', `${base}..${head}`, '--', path)).digest('hex')]));
  let record;
  if (Object.keys(changes).length) record = JSON.parse(git('show', `${head}:.github/external-methods.json`));
  verifyMethodComparison(paths, changes, record, sources, ownedPaths);
  return `Method evidence checked for ${Object.keys(changes).length} changed integrations.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--results')) {
    const map = JSON.parse(readFileSync(argument('--map'), 'utf8'));
    const results = JSON.parse(process.env.GATE_RESULTS || '{}');
    console.log(`Accepted hosted job evidence: ${verifyGateEvidence(map, results, process.env.GITHUB_SHA).join(', ')}`);
  } else console.log(verifyChangedMethods(argument('--base'), argument('--head')));
}

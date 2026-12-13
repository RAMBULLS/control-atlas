import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { assertRefreshPaths } from './automerge-source-refresh.mjs';
import { classifyNameStatus } from './classify-change-scope.mjs';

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
  if (map.buildRequired && process.env.GITHUB_EVENT_NAME === 'pull_request' && process.env.GITHUB_HEAD_REF === 'chore/rb-domain-t16-analytics') required.add('analytics-candidate');
  for (const job of required) {
    if (results[job]?.result !== 'success') throw new Error(`Missing successful evidence for selected gate ${job}`);
  }
  for (const [job, value] of Object.entries(results)) {
    if (['failure', 'cancelled'].includes(value.result)) throw new Error(`Contradictory failed evidence for ${job}`);
  }
  return [...required];
}

export function verifyCandidateMap(map, base, head, { root = process.cwd() } = {}) {
  if (!base || map.comparisonBase !== base || map.candidateSha !== head) throw new Error('Missing or stale change-map provenance');
  const diff = execFileSync('git', ['diff', '--name-status', '-z', `${base}..${head}`], { cwd: root, encoding: 'utf8' });
  const expected = classifyNameStatus(diff);
  for (const key of Object.keys(expected)) {
    if (JSON.stringify(map[key]) !== JSON.stringify(expected[key])) throw new Error(`Contradictory change map: ${key}`);
  }
}

export function externalPaths(paths, sources = {}, ownedPaths = []) {
  const known = /^(?:scripts\/(?:fetch-|discover-|refresh-data|lib\/(?:ingestion|source-url|retry))|tools\/(?:importers|relationship-builders)\/)/;
  const executable = /^(?:(?:src|scripts|tools|config|public|\.github)\/.*\.(?:[cm]?[jt]sx?|json|ya?ml|toml|html?|vue|css)|(?:index\.html|package\.json))$/;
  const integration = /\b(?:fetch|WebSocket|XMLHttpRequest|EventSource|sendBeacon|got)\s*\(|\bhttps?\.(?:request|get)\s*\(|\bnew\s+Image\s*\(|\b(?:axios|posthog|sentry|firebase|supabase|skyscanner)\s*(?:\.|\()|(?:from\s*|import\s*\(|require\s*\()\s*['"][^'"]*(?:sdk|client|analytics|posthog|sentry|firebase|supabase)|\b(?:endpoint|baseUrl|apiUrl)\s*[:=]|<(?:script|iframe)\b[^>]*\bsrc\s*=|@import\s+(?:url\s*\(|['"]https?:)/i;
  return paths.filter(path => known.test(path) || ownedPaths.includes(path) ||
    (executable.test(path) && (integration.test(sources[path] || '') ||
      (/^(?:config\/|\.github\/)|config\.[^/]+$/.test(path) && /https?:\/\//.test(sources[path] || '')) || (path === 'package.json' && Boolean(sources[path])))));
}

export function verifyMethodComparison(paths, changes, record, sources = {}, ownedPaths = [], readEvidence) {
  const affected = externalPaths(paths, sources, ownedPaths);
  if (!affected.length) return;
  if (!record || record.version !== 1 || !Array.isArray(record.integrations)) throw new Error('Missing external method comparison');
  if (Object.keys(record).some(key => !['version', 'integrations'].includes(key)) || new Set(record.integrations.map(entry => entry.path)).size !== record.integrations.length) throw new Error('Unknown method fields or duplicate integration paths');
  for (const path of affected) {
    const entry = record.integrations.find(item => item.path === path);
    if (!entry || entry.diffSha256 !== changes[path]) throw new Error(`Missing or stale method comparison for ${path}`);
    if (!['HORN', 'Rivet', 'Bastion', 'Spark', 'Tally'].includes(entry.owner)) throw new Error(`Missing accountable integration owner for ${path}`);
    if (Object.keys(entry).some(key => !['path', 'owner', 'diffSha256', 'directRead', 'directCall', 'scriptedUi'].includes(key))) throw new Error('A method comparison cannot assert acceptance or add unknown fields');
    for (const method of ['directRead', 'directCall', 'scriptedUi']) {
      const option = entry[method];
      if (!option || !['selected', 'rejected', 'unavailable'].includes(option.result) ||
          !Array.isArray(option.evidence) || !option.evidence.length || Object.keys(option).some(key => !['result', 'evidence'].includes(key))) {
        throw new Error(`Missing method result and evidence for ${path}: ${method}`);
      }
      for (const proof of option.evidence) {
        if (!proof || !/^tests\/(?:fixtures\/|.*\.(?:test|spec)\.)/.test(proof.path || '') || proof.path.includes('..') || proof.path.includes('\\') ||
            Object.keys(proof).some(key => !['path', 'sha256'].includes(key)) || !/^[a-f0-9]{64}$/.test(proof.sha256 || '') || !readEvidence) throw new Error(`Missing fixture or test evidence for ${path}: ${method}`);
        const bytes = readEvidence(proof.path);
        if (!bytes.length || createHash('sha256').update(bytes).digest('hex') !== proof.sha256) throw new Error(`Stale method fixture evidence for ${path}: ${method}`);
      }
    }
    const selected = ['directRead', 'directCall', 'scriptedUi'].filter(method => entry[method].result === 'selected');
    if (selected.length !== 1) throw new Error(`Contradictory method selection for ${path}`);
  }
}

export function verifyNoSuppression(diff) {
  const additions = diff.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++'));
  const dangerous = /^\+\s*(?:(?:await\s+)?(?:test|it|describe)(?:\.describe)?\.(?:skip|only|fixme|todo)\s*\(|(?:xit|xdescribe)\s*\(|(?:skip|only)\s*:\s*true|continue-on-error\s*:\s*(?:true|['"]true['"]|\$\{\{\s*true\s*\}\})|if:\s*(?:false|\$\{\{\s*false\s*\}\}))/;
  if (additions.some(line => dangerous.test(line) || /^\+[^'"\n]*(?:\|\|\s*true|--test-(?:skip|only)|--grep-invert)/.test(line) || /^\+\s*(?:test|it)\([^\n]*\{\s*skip:\s*true/.test(line))) {
    throw new Error('New skipped tests or ignored workflow failures weaken verification');
  }
  for (const pattern of [/^[+-]\s*(?:test|it|describe)\s*\(/, /^[+-]\s*(?:assert\.|expect\()/]) {
    const count = sign => diff.split('\n').filter(line => line.startsWith(sign) && pattern.test(line)).length;
    if (count('-') > count('+')) throw new Error('Removed test or assertion coverage requires a replacement');
  }
}

export const STANDARD_CONDITION = "${{ github.event_name == 'push' || github.event_name == 'pull_request' || (github.event_name == 'workflow_dispatch' && inputs.task == 'standard') }}";
export const BASE_STEP = `base="$EVENT_BASE_SHA"
if [[ "$GITHUB_EVENT_NAME" == "workflow_dispatch" && -z "$base" ]]; then
  git fetch --no-tags --depth=1 origin main
  base="$(git rev-parse FETCH_HEAD)"
fi
if [[ -z "$base" || "$base" =~ ^0+$ ]]; then
  echo 'A comparison base is required.' >&2
  exit 1
fi
git fetch --no-tags --depth=1 origin "$base"
git diff --check "$base..$GITHUB_SHA"
echo "base=$base" >> "$GITHUB_OUTPUT"
`;
export const TRUSTED_STEP = `source="$BASE_SHA"
if ! git cat-file -e "$source:tools/verify-change-evidence.mjs" 2>/dev/null; then
  if [[ "$source" != "ae08cda802c6b55c8a7584d403a891bf170c142f" ]]; then
    echo 'Missing reviewed evidence tools in comparison base.' >&2
    exit 1
  fi
  source="$GITHUB_SHA"
  echo '::warning::Issue 531 bootstrap uses the independently reviewed candidate tools.'
  echo 'Issue 531 bootstrap: candidate evidence tools need independent review.' >> "$GITHUB_STEP_SUMMARY"
fi
mkdir -p .ci/trusted/tools
for tool in verify-change-evidence.mjs classify-change-scope.mjs automerge-source-refresh.mjs; do
  git show "$source:tools/$tool" > ".ci/trusted/tools/$tool"
done
git show "$BASE_SHA:package.json" > .ci/trusted/package.json
git show "$BASE_SHA:package-lock.json" > .ci/trusted/package-lock.json
`;
const normalize = value => String(value).replace(/\s+/g, ' ').trim();
export function verifyEnforcementWorkflow(workflow) {
  const document = parse(workflow, { maxAliasCount: 0 });
  const jobs = document.jobs;
  const fail = () => { throw new Error('Removed, skipped or overridden evidence enforcement'); };
  if (document.defaults || Object.keys(document.env || {}).some(key => !['NODE_VERSION', 'ATLAS_RUNNER_TOKEN', 'ATLAS_RUNNER_HEAD_SHA'].includes(key))) fail();
  for (const name of ['changes', 'required', 'checks']) {
    if (!jobs?.[name] || normalize(jobs[name].if) !== normalize(name === 'changes' ? STANDARD_CONDITION : '${{ always() && (' + STANDARD_CONDITION.slice(3, -2).trim() + ') }}')) fail();
    if (jobs[name]['continue-on-error'] !== undefined || jobs[name].env !== undefined || jobs[name].defaults !== undefined) fail();
  }
  if (jobs.changes.steps.length !== 9 || jobs.required.steps.length !== 8 || jobs.checks.steps.length !== 1) fail();
  const exact = (job, name, run, env) => {
    const steps = jobs[job].steps.filter(step => step.name === name);
    if (steps.length !== 1) fail();
    const step = steps[0];
    if (step.run !== run || step.if !== undefined || step['continue-on-error'] !== undefined ||
        JSON.stringify(step.env || {}) !== JSON.stringify(env) || step.uses !== undefined || step['working-directory'] !== undefined || (step.shell !== undefined && step.shell !== 'bash')) fail();
  };
  exact('changes', 'Validate changed integration evidence and verification integrity',
    'node .ci/trusted/tools/verify-change-evidence.mjs --base "$BASE_SHA" --head "$GITHUB_SHA"', { BASE_SHA: '${{ steps.base.outputs.base }}' });
  exact('required', 'Require actual evidence for every selected gate',
    'node .ci/trusted/tools/verify-change-evidence.mjs --results --map .ci/ci-change-map.json', { GATE_RESULTS: '${{ toJSON(needs) }}', BASE_SHA: '${{ steps.base.outputs.base }}' });
  exact('checks', 'Publish branch-protection compatibility status', 'test "$REQUIRED_RESULT" = success', { REQUIRED_RESULT: '${{ needs.required.result }}' });
  if (jobs.changes.outputs?.comparison_base !== '${{ steps.base.outputs.base }}') fail();
  for (const job of ['changes', 'required']) {
    exact(job, 'Fetch only the comparison base', BASE_STEP, { EVENT_BASE_SHA: job === 'changes' ? '${{ github.event.pull_request.base.sha || github.event.before }}' : '${{ needs.changes.outputs.comparison_base }}' });
    exact(job, 'Load reviewed evidence tools', TRUSTED_STEP, { BASE_SHA: '${{ steps.base.outputs.base }}' });
    const installs = jobs[job].steps.filter(step => step.run?.startsWith('npm ci'));
    if (installs.length !== 1 || installs[0].run !== 'npm ci --prefix .ci/trusted --ignore-scripts --omit=dev' || installs[0].if !== undefined || installs[0].env !== undefined) fail();
  }
  exact('changes', 'Classify changed scope once', 'node .ci/trusted/tools/classify-change-scope.mjs --base "$BASE_SHA" --head "$GITHUB_SHA" --json ci-change-map.json >> "$GITHUB_OUTPUT"\ncat ci-change-map.json\n', { BASE_SHA: '${{ steps.base.outputs.base }}' });
}

function argument(name) { return process.argv[process.argv.indexOf(name) + 1]; }

export function verifyChangedMethods(base, head, { root = process.cwd() } = {}) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  verifyEnforcementWorkflow(git('show', `${head}:.github/workflows/ci.yml`));
  if (!base) {
    throw new Error('Missing comparison base for change evidence');
  }
  // Both sides of a rename are checked, including removal of an old integration boundary.
  const paths = git('diff', '--no-renames', '--name-only', '-z', `${base}..${head}`).split('\0').filter(Boolean);
  // Existing source-refresh admission owns data-only changes and their publisher proof.
  try { assertRefreshPaths(paths); return 'Source-data admission owns this change.'; } catch { /* Other changes use this gate. */ }
  const verification = paths.filter(path => path.startsWith('tests/') || path.startsWith('.github/workflows/') || /^(?:package\.json|playwright.*|eslint.*|.*\.config\.[cm]?[jt]s)$/.test(path));
  if (verification.length) verifyNoSuppression(git('diff', '--no-ext-diff', '--unified=0', `${base}..${head}`, '--', ...verification));
  const optionalGit = (...args) => { try { return git(...args); } catch { return ''; } };
  const previous = JSON.parse(optionalGit('show', `${base}:.github/external-methods.json`) || '{"integrations":[]}');
  const ownedPaths = (previous.integrations || []).map(entry => entry.path);
  // Inspect the complete old and new file, so a small SDK option edit or deletion still
  // retains its integration ownership even when the changed lines contain no URL.
  const sources = Object.fromEntries(paths.filter(path => /^(src|scripts|tools|config|public|\.github)\//.test(path) || /^(?:package\.json|index\.html)$/.test(path)).map(path =>
    [path, optionalGit('show', `${base}:${path}`) + '\n' + optionalGit('show', `${head}:${path}`)]));
  if (paths.includes('package.json')) {
    const before = JSON.parse(optionalGit('show', `${base}:package.json`) || '{}');
    const after = JSON.parse(optionalGit('show', `${head}:package.json`) || '{}');
    sources['package.json'] = JSON.stringify([before.dependencies, before.devDependencies]) === JSON.stringify([after.dependencies, after.devDependencies]) ? '' : 'dependenciesChanged';
  }
  const affected = externalPaths(paths, sources, ownedPaths);
  const changes = Object.fromEntries(affected.map(path => [path,
    createHash('sha256').update(git('diff', '--no-ext-diff', '--raw', '--no-abbrev', '--no-renames', '-z', `${base}..${head}`, '--', path)).digest('hex')]));
  let record;
  if (Object.keys(changes).length) record = JSON.parse(git('show', `${head}:.github/external-methods.json`));
  verifyMethodComparison(paths, changes, record, sources, ownedPaths, path => {
    if (!/^100(?:644|755) blob /.test(git('ls-tree', head, '--', path))) throw new Error('Method evidence must be a regular tracked file');
    return git('show', `${head}:${path}`);
  });
  return `Method evidence checked for ${Object.keys(changes).length} changed integrations.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--results')) {
    const map = JSON.parse(readFileSync(argument('--map'), 'utf8'));
    const results = JSON.parse(process.env.GATE_RESULTS || '{}');
    verifyCandidateMap(map, process.env.BASE_SHA, process.env.GITHUB_SHA);
    console.log(`Accepted hosted job evidence: ${verifyGateEvidence(map, results, process.env.GITHUB_SHA).join(', ')}`);
  } else console.log(verifyChangedMethods(argument('--base'), argument('--head')));
}

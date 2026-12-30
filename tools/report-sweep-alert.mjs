#!/usr/bin/env node
// One persistent issue per scheduled sweep, driven by the sweep's own jobs.
//   red    -> open one issue that names only the jobs that failed, or bring the
//             existing one up to date if a different set is failing now
//   green  -> comment and close the open issue
// Nothing else is written, so a run that stays red does not add noise.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// A sweep proves something only if the jobs it exists to run actually ran.
// "skipped" is success for a job this sweep never schedules, and a failure for
// one it does.
export const SWEEPS = Object.freeze({
  nightly: {
    label: 'sweep-red-nightly',
    jobs: [['build', 'Build and contracts'], ['browser', 'Browser tests'], ['accessibility', 'Accessibility tests'], ['report', 'Browser report']],
  },
  refresh: {
    label: 'sweep-red-refresh',
    jobs: [['refresh', 'Source data refresh']],
  },
  history: {
    label: 'sweep-red-history',
    jobs: [['history', 'Snapshot and complete-history secret scans']],
  },
  'release-ci': {
    label: 'release-red-ci', title: 'Control Atlas main CI is blocking deployment',
    jobs: [['release', 'Main CI']],
  },
  'release-security': {
    label: 'release-red-security', title: 'Control Atlas release security check is failing',
    jobs: [['release', 'Release security checks']],
  },
  'release-deploy': {
    label: 'release-red-deploy', title: 'Control Atlas production verification is failing',
    jobs: [['release', 'Production deployment and verification']],
  },
});

const DESCRIPTIONS = { failure: 'failed', cancelled: 'was cancelled', skipped: 'did not run', undefined: 'reported no result' };

export function assessSweep(kind, results) {
  const sweep = SWEEPS[kind];
  if (!sweep) throw new Error(`Unknown sweep kind: ${kind}`);
  const failing = sweep.jobs
    .filter(([key]) => results?.[key] !== 'success')
    .map(([key, name]) => ({ key, name, result: results?.[key], text: DESCRIPTIONS[results?.[key]] || `ended as ${results?.[key]}` }));
  if (kind === 'refresh' && results?.refresh === 'failure') {
    if (results.refreshFailure === 'data') failing[0].text = 'failed while refreshing build-time data';
    if (results.refreshFailure === 'verification') failing[0].text = 'failed during repository verification';
  }
  return { label: sweep.label, red: failing.length > 0, failing };
}

const RUN_LINE = /\n?Run: \S+\n?/;
const SPEC = /^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.spec\.(?:mjs|ts)$/;
const ENGINES = new Set(['chromium', 'firefox', 'webkit']);
const DETAILS = /\n\n<!-- sweep-cases:[a-f0-9]{64} -->\n[\s\S]*?\n<!-- \/sweep-cases -->/;

// Playwright calls the same reporter once on the merged blobs. Final outcomes
// distinguish a failed test from a successful retry. Never publish raw titles,
// error messages, absolute paths, attachments or request data.
export function summarizeBrowserCases(rootDir, tests) {
  const failed = new Map();
  const recovered = new Map();
  const ids = [];
  for (const test of tests) {
    const outcome = test.outcome();
    if (outcome !== 'unexpected' && outcome !== 'flaky') continue;
    const spec = relative(rootDir, test.location.file).replaceAll('\\', '/');
    const engine = test.parent.project()?.name;
    if (!SPEC.test(spec) || !ENGINES.has(engine) || typeof test.id !== 'string' || !test.id) {
      throw new Error('Unrecognized test identity');
    }
    const group = spec + ' ' + engine;
    const map = outcome === 'flaky' ? recovered : failed;
    map.set(group, (map.get(group) || 0) + 1);
    if (outcome === 'unexpected') ids.push([group, test.id]);
  }
  const groups = [...failed].sort();
  const digest = createHash('sha256').update(JSON.stringify(ids.sort())).digest('hex');
  const summary = ['### Browser and accessibility results', ''];
  for (const [label, entries] of [['Failed', groups], ['Passed on retry', [...recovered].sort()]]) {
    for (const [group, count] of entries) summary.push('- ' + label + ' (' + count + ') ' + group);
  }
  if (!failed.size && !recovered.size) summary.push('No unexpected or recovered test results in the merged reports.');
  return { scope: groups.length ? JSON.stringify({ digest, groups }) : '', summary: summary.join('\n') + '\n' };
}

export default class SweepReporter {
  onBegin(config, suite) {
    this.rootDir = config.rootDir;
    this.suite = suite;
  }
  onEnd() {
    try {
      const { scope, summary } = summarizeBrowserCases(this.rootDir, this.suite.allTests());
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'failures=' + scope + '\n');
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    } catch {
      // Supplementary detail never changes the merge or test result.
      console.warn('Browser case details unavailable. Use the merged Playwright report.');
    }
  }
}

// Only machine-readable identifiers can cross from the report to the job
// with issue permissions. A missing diagnostic cannot prove recovery.
function failureDetails(scope) {
  if (!scope) return '';
  try {
    const { digest, groups } = JSON.parse(scope);
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest) || !Array.isArray(groups) || !groups.length) return '';
    const lines = [];
    for (const pair of groups) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') return '';
      const [group, count] = pair;
      const [file, engine] = group.split(' ');
      if (!SPEC.test(file) || !ENGINES.has(engine) || file + ' ' + engine !== group ||
          !Number.isSafeInteger(count) || count < 1) return '';
      lines.push('  - ' + group + ' (' + count + ')');
    }
    return '<!-- sweep-cases:' + digest + ' -->\nFailures in the merged report\n\n' + lines.sort().join('\n') + '\n<!-- /sweep-cases -->';
  } catch {
    return '';
  }
}

export function sweepIssueBody(assessment, runUrl, details = '') {
  return [
    assessment.label.startsWith('release-') ? 'A Control Atlas release check is red.' : 'A scheduled Control Atlas sweep is red.',
    '',
    ...assessment.failing.map((job) => `- ${job.name} ${job.text}.`),
    ...(details ? ['', details] : []),
    '',
    `Run: ${runUrl}`,
    '',
    'This issue closes by itself when the sweep next passes. It is updated, not',
    'duplicated, while the sweep stays red.',
  ].join('\n');
}

const stripRun = (body) => String(body || '').replace(RUN_LINE, '\n').trim();

/** @returns {Array<{type: 'create'|'update'|'comment-close', number?: number, payload: object}>} */
export function planSweepAlert({ kind, results, issues = [], runUrl, browserFailures }) {
  const assessment = assessSweep(kind, results);
  const open = issues.filter((issue) => !issue.pull_request && issue.state === 'open')
    .sort((left, right) => left.number - right.number);
  const title = SWEEPS[kind].title ?? `Scheduled Control Atlas job is failing: ${assessment.label}`;
  if (!assessment.red) {
    return open.map((issue) => ({
      type: 'comment-close', number: issue.number,
      payload: { comment: `The scheduled jobs passed again. Run: ${runUrl}` },
    }));
  }
  const details = kind === 'nightly' && results?.report === 'success' &&
    (results.browser === 'failure' || results.accessibility === 'failure') ? failureDetails(browserFailures) : '';
  const body = sweepIssueBody(assessment, runUrl, details);
  const [current, ...duplicates] = open;
  const previous = details ? current?.body : String(current?.body || '').replace(DETAILS, '');
  const plans = [];
  if (!current) plans.push({ type: 'create', payload: { title, body, labels: [assessment.label] } });
  else if (stripRun(previous) !== stripRun(body) || current.title !== title) {
    // A new run URL alone is not news; a different failing set is.
    plans.push({ type: 'update', number: current.number, payload: { title, body } });
  }
  for (const duplicate of duplicates) {
    plans.push({ type: 'comment-close', number: duplicate.number, notPlanned: true,
      payload: { comment: `Duplicate alert. Follow #${current.number}.` } });
  }
  return plans;
}

function gh(args, options = {}) {
  return (options.execFileImpl || execFileSync)('gh', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, ...options.exec });
}

export function applySweepAlert(plans, { repository, execFileImpl, label }) {
  for (const plan of plans) {
    if (plan.type === 'create') {
      gh(['label', 'create', label, '--repo', repository, '--color', 'B60205',
        '--description', 'Scheduled Control Atlas job is failing', '--force'], { execFileImpl });
      gh(['api', '--method', 'POST', `repos/${repository}/issues`, '--input', '-'],
        { execFileImpl, exec: { input: JSON.stringify(plan.payload) } });
    } else if (plan.type === 'update') {
      gh(['api', '--method', 'PATCH', `repos/${repository}/issues/${plan.number}`, '--input', '-'],
        { execFileImpl, exec: { input: JSON.stringify({ ...plan.payload, state: 'open' }) } });
    } else {
      gh(['api', '--method', 'POST', `repos/${repository}/issues/${plan.number}/comments`, '--input', '-'],
        { execFileImpl, exec: { input: JSON.stringify({ body: plan.payload.comment }) } });
      gh(['api', '--method', 'PATCH', `repos/${repository}/issues/${plan.number}`, '--input', '-'],
        { execFileImpl, exec: { input: JSON.stringify({ state: 'closed', state_reason: plan.notPlanned ? 'not_planned' : 'completed' }) } });
    }
  }
}

export function runSweepAlert(env = process.env, options = {}) {
  const kind = env.SWEEP_KIND;
  const repository = env.REPO;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repository || '')) throw new Error('Invalid repository');
  const results = {
    build: env.RESULT_BUILD, browser: env.RESULT_BROWSER, accessibility: env.RESULT_ACCESSIBILITY,
    report: env.RESULT_REPORT, refresh: env.RESULT_REFRESH, refreshFailure: env.REFRESH_FAILURE,
    history: env.RESULT_HISTORY,
  };
  const assessment = assessSweep(kind, results);
  const runUrl = env.RUN_URL;
  if (!/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/actions\/runs\/\d+$/.test(runUrl || '')) throw new Error('Invalid run URL');
  const issuesEnabled = JSON.parse(gh(['api', `repos/${repository}`, '--jq', '.has_issues'], options).trim() || 'false');
  if (!issuesEnabled) {
    throw new Error(`Repository Issues are disabled, so the persistent sweep alert cannot be ${assessment.red ? 'opened' : 'resolved'}.`);
  }
  const issues = JSON.parse(gh(['api', '--paginate', '--slurp',
    `repos/${repository}/issues?state=open&labels=${assessment.label}&per_page=100`], options)).flat();
  const plans = planSweepAlert({ kind, results, issues, runUrl, browserFailures: env.BROWSER_FAILURES });
  applySweepAlert(plans, { repository, execFileImpl: options.execFileImpl, label: assessment.label });
  return { assessment, plans };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { assessment, plans } = runSweepAlert();
    const state = assessment.red ? `red (${assessment.failing.map((job) => job.key).join(', ')})` : 'green';
    console.log(`Sweep ${state}; ${plans.length} alert change${plans.length === 1 ? '' : 's'}.`);
  } catch (error) {
    console.error(`Sweep alert failed: ${error.message}`);
    process.exitCode = 1;
  }
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { applySweepAlert, assessSweep, planSweepAlert, runSweepAlert, summarizeBrowserCases } from '../tools/report-sweep-alert.mjs';

const run = (id) => `https://github.com/RAMBULLS/control-atlas/actions/runs/${id}`;
const green = { build: 'success', browser: 'success', accessibility: 'success', report: 'success', refresh: 'skipped' };
const issue = (over = {}) => ({ number: 245, state: 'open', title: 'Scheduled Control Atlas job is failing: sweep-red-nightly', body: '', ...over });

test('a job the sweep never schedules may be skipped, and one it schedules may not', () => {
  assert.equal(assessSweep('nightly', green).red, false);
  assert.equal(assessSweep('refresh', { ...green, refresh: 'success' }).red, false);
  const skipped = assessSweep('nightly', { ...green, browser: 'skipped' });
  assert.equal(skipped.red, true, 'a browser suite that did not run cannot make the sweep green');
  assert.deepEqual(skipped.failing.map((job) => job.text), ['did not run']);
  assert.equal(assessSweep('refresh', { ...green, refresh: 'skipped' }).red, true);
  assert.equal(assessSweep('nightly', { ...green, build: undefined }).red, true);
  assert.equal(assessSweep('nightly', { ...green, accessibility: 'cancelled' }).failing[0].text, 'was cancelled');
  assert.throws(() => assessSweep('weekly', green), /Unknown sweep/);
});

test('a failed or absent report keeps the incident open until the whole sweep recovers', () => {
  for (const report of ['failure', 'cancelled', 'skipped', undefined]) {
    const results = { ...green, report };
    assert.equal(assessSweep('nightly', results).red, true);
    const [action] = planSweepAlert({ kind: 'nightly', results, issues: [issue()], runUrl: run(7) });
    assert.notEqual(action.type, 'comment-close');
    assert.match(action.payload.body, /Browser report/);
    assert.equal(assessSweep('refresh', { ...results, refresh: 'success' }).red, false);
  }
});

test('red creates exactly one issue that names only what failed', () => {
  const [create] = planSweepAlert({ kind: 'nightly', results: { ...green, browser: 'failure' }, issues: [], runUrl: run(1) });
  assert.equal(create.type, 'create');
  assert.deepEqual(create.payload.labels, ['sweep-red-nightly']);
  assert.match(create.payload.body, /Browser tests failed/);
  assert.doesNotMatch(create.payload.body, /Accessibility|Build and contracts/);
});

test('staying red with the same failure adds no noise, even on a new run', () => {
  const first = planSweepAlert({ kind: 'nightly', results: { ...green, browser: 'failure' }, issues: [], runUrl: run(1) })[0].payload;
  assert.deepEqual(planSweepAlert({ kind: 'nightly', results: { ...green, browser: 'failure' }, issues: [issue(first)], runUrl: run(2) }), []);
});

const browserCase = (id, engine = 'firefox', outcome = 'unexpected', file = 'home-atlas-pulse.spec.mjs') => ({
  id, title: 'never print raw case text', location: { file: 'tests/e2e/' + file },
  parent: { project: () => ({ name: engine }) }, outcome: () => outcome,
});
const summarize = (...tests) => summarizeBrowserCases('tests/e2e', tests);

test('the same red browser job updates one incident when its failure set changes', () => {
  const results = { ...green, browser: 'failure' };
  const previous = planSweepAlert({ kind: 'nightly', results, runUrl: run(13) })[0].payload;
  const change = (body, browserFailures, id) => planSweepAlert({
    kind: 'nightly', results, issues: [issue({ body })], browserFailures, runUrl: run(id),
  });
  const one = summarize(browserCase('alias'));
  const [addition] = change(previous.body, one.scope, 20);
  assert.equal(addition.type, 'update');
  assert.equal(addition.number, 245);
  assert.ok(addition.payload.body.includes(run(20)));
  const next = summarize(browserCase('return'), browserCase('compare', 'chromium'), browserCase('reload', 'webkit', 'flaky'));
  const [update] = change(addition.payload.body, next.scope, 27);
  assert.equal(update.type, 'update');
  assert.ok(update.payload.body.includes(run(27)));
  assert.match(update.payload.body, /home-atlas-pulse\.spec\.mjs firefox \(1\)/);
  assert.match(next.summary, /Passed on retry \(1\).*webkit/);
  assert.doesNotMatch(update.payload.body, /webkit|never print|reload/);
  const same = summarize(browserCase('compare', 'chromium'), browserCase('return'));
  assert.deepEqual(change(update.payload.body, same.scope, 28), []);
  const swapped = summarize(browserCase('compare', 'chromium'), browserCase('different'));
  assert.equal(change(update.payload.body, swapped.scope, 29)[0].type, 'update');
});

test('the same file name under two test folders keeps its two distinct destinations', () => {
  const { scope } = summarize(browserCase('a', 'webkit', 'unexpected', 'atlas/return.spec.ts'),
    browserCase('b', 'webkit', 'unexpected', 'library/return.spec.ts'));
  assert.deepEqual(JSON.parse(scope).groups, [['atlas/return.spec.ts webkit', 1], ['library/return.spec.ts webkit', 1]]);
  const results = { ...green, browser: 'failure' };
  const [plan] = planSweepAlert({ kind: 'nightly', results, browserFailures: scope, runUrl: run(1) });
  assert.match(plan.payload.body, /atlas\/return\.spec\.ts webkit/);
  assert.match(plan.payload.body, /library\/return\.spec\.ts webkit/);
});

test('unavailable or malformed case detail cannot erase a known failure or control recovery', () => {
  const scope = summarize(browserCase('known')).scope;
  const results = { ...green, browser: 'failure' };
  const known = issue(planSweepAlert({ kind: 'nightly', results, browserFailures: scope, runUrl: run(1) })[0].payload);
  const plan = (browserFailures, next = results, kind = 'nightly') =>
    planSweepAlert({ kind, browserFailures, results: next, issues: [known], runUrl: run(2) });
  for (const bad of [undefined, '', 'bad JSON', '{}', scope.replace('firefox', 'firefox\\n@anyone'),
    scope.replace('home-atlas-pulse', '../other'), scope.replace(',1]', ',0]')]) {
    assert.deepEqual(plan(bad), []);
    const [red] = planSweepAlert({ kind: 'nightly', results, browserFailures: bad, runUrl: run(2) });
    assert.match(red.payload.body, /Browser tests failed/);
    assert.doesNotMatch(red.payload.body, /sweep-cases|anyone/);
  }
  assert.equal(plan(scope, green)[0].type, 'comment-close');
  assert.doesNotMatch(plan(scope, { ...results, report: 'failure' })[0].payload.body, /sweep-cases/);
  assert.doesNotMatch(plan(scope, { refresh: 'failure' }, 'refresh')[0].payload.body, /sweep-cases/);
  assert.equal(summarize(browserCase('pass', 'firefox', 'expected'), browserCase('skip', 'webkit', 'skipped'),
    browserCase('retried', 'chromium', 'flaky')).scope, '');
  assert.throws(() => summarize(browserCase('x', 'other')), /Unrecognized/);
  assert.throws(() => summarize(browserCase('x', 'webkit', 'unexpected', '../other.spec.mjs')), /Unrecognized/);
});

test('a different failing set updates the same issue instead of leaving it stale or opening another', () => {
  // #245 said "Accessibility: success" while accessibility was in fact failing.
  const first = planSweepAlert({ kind: 'nightly', results: { ...green, browser: 'failure' }, issues: [], runUrl: run(1) })[0].payload;
  const [update, ...rest] = planSweepAlert({ kind: 'nightly', results: { ...green, browser: 'failure', accessibility: 'failure' }, issues: [issue(first)], runUrl: run(2) });
  assert.equal(rest.length, 0);
  assert.equal(update.type, 'update');
  assert.equal(update.number, 245);
  assert.match(update.payload.body, /Browser tests failed/);
  assert.match(update.payload.body, /Accessibility tests failed/);
  // One sub-job recovering shrinks the list rather than leaving it in place.
  const shrink = planSweepAlert({ kind: 'nightly', results: { ...green, accessibility: 'failure' }, issues: [issue(update.payload)], runUrl: run(3) })[0];
  assert.doesNotMatch(shrink.payload.body, /Browser tests/);
  assert.match(shrink.payload.body, /Accessibility tests failed/);
});

test('a legacy issue body from the old inline script is brought up to date', () => {
  const legacy = issue({ body: 'A scheduled job failed.\n\nBuild: success\nBrowser: failure\nAccessibility: success\nData refresh: skipped\n\nRun: x' });
  const [update] = planSweepAlert({ kind: 'nightly', results: { ...green, browser: 'failure' }, issues: [legacy], runUrl: run(9) });
  assert.equal(update.type, 'update');
});

test('green comments once and closes the open issue; nothing open means nothing to do', () => {
  const [close] = planSweepAlert({ kind: 'nightly', results: green, issues: [issue()], runUrl: run(4) });
  assert.equal(close.type, 'comment-close');
  assert.equal(close.number, 245);
  assert.deepEqual(planSweepAlert({ kind: 'nightly', results: green, issues: [], runUrl: run(4) }), []);
  assert.deepEqual(planSweepAlert({ kind: 'nightly', results: green, issues: [issue({ state: 'closed' }), issue({ pull_request: {} })], runUrl: run(4) }), []);
});

test('duplicate open alerts are consolidated into the oldest', () => {
  const plans = planSweepAlert({ kind: 'refresh', results: { ...green, refresh: 'failure' }, issues: [issue({ number: 7, title: 'x' }), issue({ number: 3, title: 'x' })], runUrl: run(5) });
  assert.equal(plans.find((plan) => plan.type === 'update').number, 3);
  const duplicate = plans.find((plan) => plan.type === 'comment-close');
  assert.equal(duplicate.number, 7);
  assert.equal(duplicate.notPlanned, true);
});

function fakeGh(state) {
  const calls = [];
  return {
    calls,
    execFileImpl: (_cmd, args, options = {}) => {
      calls.push({ args, input: options.input });
      if (args[0] === 'api' && args[1] === 'repos/RAMBULLS/control-atlas') return 'true\n';
      if (args.includes('--slurp')) return JSON.stringify([state.issues]);
      return '';
    },
  };
}
const env = (over = {}) => ({
  SWEEP_KIND: 'nightly', REPO: 'RAMBULLS/control-atlas', RUN_URL: run(6),
  RESULT_BUILD: 'success', RESULT_BROWSER: 'success', RESULT_ACCESSIBILITY: 'success', RESULT_REPORT: 'success', RESULT_REFRESH: 'skipped', ...over,
});

test('the command passes merged evidence to the existing issue planner without a new request', () => {
  const first = fakeGh({ issues: [] });
  const report = summarize(browserCase('first'), browserCase('second'));
  const result = runSweepAlert(env({ RESULT_BROWSER: 'failure', BROWSER_FAILURES: report.scope }), first);
  assert.match(result.plans[0].payload.body, /firefox \(2\)/);
  const same = fakeGh({ issues: [issue(result.plans[0].payload)] });
  runSweepAlert(env({ RESULT_BROWSER: 'failure', BROWSER_FAILURES: report.scope }), same);
  assert.equal(same.calls.length, 2);
  assert.ok(same.calls.every(call => call.args[0] === 'api' && !call.args.includes('--method')));
});

test('the refresh incident follows a change of failed step without duplicating a repeat', () => {
  const failed = { SWEEP_KIND: 'refresh', RESULT_REFRESH: 'failure' };
  const [previous] = runSweepAlert(env({ ...failed, REFRESH_FAILURE: 'data', RUN_URL: run(51361603825) }), fakeGh({ issues: [] })).plans;
  assert.match(previous.payload.body, /build-time data/);
  const open = issue({ ...previous.payload, number: 595 });
  const verify = { ...failed, REFRESH_FAILURE: 'verification', RUN_URL: run(52778174579) };
  const [change] = runSweepAlert(env(verify), fakeGh({ issues: [open] })).plans;
  assert.equal(change.type, 'update');
  assert.equal(change.number, 595);
  assert.match(change.payload.body, /repository verification/);
  assert.ok(change.payload.body.includes(verify.RUN_URL));
  const updated = fakeGh({ issues: [{ ...open, ...change.payload }] });
  assert.deepEqual(runSweepAlert(env({ ...verify, RUN_URL: run(7) }), updated).plans, []);
  const unknown = runSweepAlert(env({ ...failed, REFRESH_FAILURE: 'unexpected text' }), fakeGh({ issues: [] }));
  assert.doesNotMatch(unknown.plans[0].payload.body, /unexpected text/);
  assert.equal(unknown.assessment.red, true);
  const recovered = runSweepAlert(env({ ...verify, RESULT_REFRESH: 'success' }), updated);
  assert.equal(recovered.plans[0].type, 'comment-close');
});

test('the command creates on red, is quiet on the same red, and closes on recovery', () => {
  const opened = fakeGh({ issues: [] });
  runSweepAlert(env({ RESULT_BROWSER: 'failure' }), opened);
  assert.ok(opened.calls.some((call) => call.args.includes('create') && call.args.includes('sweep-red-nightly')));
  const posted = opened.calls.find((call) => call.args.includes('POST') && call.args.includes('repos/RAMBULLS/control-atlas/issues'));
  assert.deepEqual(JSON.parse(posted.input).labels, ['sweep-red-nightly']);

  const quiet = fakeGh({ issues: [issue({ body: JSON.parse(posted.input).body, title: JSON.parse(posted.input).title })] });
  const result = runSweepAlert(env({ RESULT_BROWSER: 'failure' }), quiet);
  assert.equal(result.plans.length, 0);
  assert.equal(quiet.calls.filter((call) => call.args.includes('POST') || call.args.includes('PATCH')).length, 0);

  const closing = fakeGh({ issues: [issue()] });
  runSweepAlert(env(), closing);
  assert.ok(closing.calls.some((call) => call.args.includes('PATCH') && JSON.parse(call.input).state === 'closed'));
  assert.ok(closing.calls.some((call) => call.args.some((arg) => String(arg).endsWith('/comments'))));
});

test('disabled Issues fail loudly and malformed inputs are rejected before any write', () => {
  const disabled = { execFileImpl: () => 'false\n' };
  assert.throws(() => runSweepAlert(env(), disabled), /Issues are disabled/);
  assert.throws(() => runSweepAlert(env({ REPO: 'not a repo' }), fakeGh({ issues: [] })), /Invalid repository/);
  assert.throws(() => runSweepAlert(env({ RUN_URL: 'https://example.com/run' }), fakeGh({ issues: [] })), /Invalid run URL/);
  const untouched = fakeGh({ issues: [] });
  applySweepAlert([], { repository: 'RAMBULLS/control-atlas', execFileImpl: untouched.execFileImpl, label: 'x' });
  assert.equal(untouched.calls.length, 0);
});

test('source, aggregate refresh and nightly alerts are separate states and must stay separate', () => {
  // Do not merge these into one global health state.
  const labels = ['nightly', 'refresh'].map((kind) => assessSweep(kind, green).label);
  assert.deepEqual(labels, ['sweep-red-nightly', 'sweep-red-refresh']);
  // A green nightly never closes the refresh alert and a green refresh never closes the nightly one.
  const refreshIssue = issue({ title: 'Scheduled Control Atlas job is failing: sweep-red-refresh' });
  assert.equal(planSweepAlert({ kind: 'nightly', results: green, issues: [], runUrl: run(1) }).length, 0);
  assert.equal(planSweepAlert({ kind: 'refresh', results: { ...green, refresh: 'success' }, issues: [refreshIssue], runUrl: run(1) })[0].type, 'comment-close');
  // Aggregate refresh is red whenever the refresh job fails, even if every source was individually accepted.
  assert.equal(assessSweep('refresh', { ...green, refresh: 'failure' }).red, true);
});

test('complete history has its own idempotent failure and recovery incident', () => {
  const opened = fakeGh({ issues: [] });
  runSweepAlert(env({ SWEEP_KIND: 'history', RESULT_HISTORY: 'failure' }), opened);
  const posted = opened.calls.find((call) => call.args.includes('POST') && call.args.includes('repos/RAMBULLS/control-atlas/issues'));
  const payload = JSON.parse(posted.input);
  assert.deepEqual(payload.labels, ['sweep-red-history']);
  const existing = issue({ ...payload });
  const quiet = fakeGh({ issues: [existing] });
  assert.equal(runSweepAlert(env({ SWEEP_KIND: 'history', RESULT_HISTORY: 'failure' }), quiet).plans.length, 0);
  const recovery = fakeGh({ issues: [existing] });
  runSweepAlert(env({ SWEEP_KIND: 'history', RESULT_HISTORY: 'success' }), recovery);
  assert.ok(recovery.calls.some((call) => call.args.includes('PATCH') && JSON.parse(call.input).state === 'closed'));
  for (const result of ['skipped', 'cancelled', undefined]) {
    assert.equal(assessSweep('history', { history: result }).red, true);
  }
});

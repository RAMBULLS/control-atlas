import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { planAlertChanges, reportRefreshAlerts } from '../tools/report-refresh-alerts.mjs';

const run = 'https://github.com/RAMBULLS/control-atlas/actions/runs/123';
const failure = { sourceId: 'nist-catalog', status: 'quarantined', attempts: 2, error: 'HTTP 503' };
const marker = '<!-- control-atlas-refresh:nist-catalog -->\n';
const issue = { number: 12, state: 'open', title: 'Old title', body: `${marker}Prior failure` };

test('a quarantined source creates one alert and repeated identical failures are idempotent', () => {
  const [change] = planAlertChanges([failure, failure], [], run);
  assert.equal(change.type, 'create');
  assert.match(change.payload.body, /HTTP 503/);
  assert.match(change.payload.body, /Attempts: 2/);
  const existing = { ...change.payload, number: 12, state: 'open' };
  assert.deepEqual(planAlertChanges([failure], [existing], run), []);
  assert.deepEqual(planAlertChanges([failure], [existing], run.replace('123', '456')), []);
  assert.equal(planAlertChanges([{ ...failure, error: 'HTTP 404' }], [existing], run.replace('123', '456')).length, 1);
});

test('recurring quarantine updates or reopens the same issue and consolidates duplicate generated alerts', () => {
  const changes = planAlertChanges([failure], [{ ...issue, number: 30 }, { ...issue, state: 'closed' }], run);
  assert.equal(changes.length, 2);
  assert.equal(changes[0].number, 12);
  assert.equal(changes[0].payload.state, 'open');
  assert.equal(changes[1].number, 30);
  assert.equal(changes[1].payload.state, 'closed');
});

test('accepted recovery closes only matching generated open issues', () => {
  const changes = planAlertChanges([{ sourceId: failure.sourceId, status: 'accepted' }], [
    issue, { ...issue, number: 13, state: 'closed' },
    { ...issue, number: 14, body: 'Human issue discussing source failure' },
    { ...issue, number: 15, pull_request: {} },
    { ...issue, number: 16, body: '<!-- control-atlas-refresh:other-source -->\nFailure' },
  ], run);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].number, 12);
  assert.equal(changes[0].payload.state_reason, 'completed');
});

test('unknown, absent and untouched source outcomes never close an issue', () => {
  for (const results of [undefined, null, [], [{ sourceId: failure.sourceId, status: 'running' }],
    [{ sourceId: 'other-source', status: 'accepted' }]]) {
    assert.deepEqual(planAlertChanges(results, [issue], run), []);
  }
});

test('malformed identities and conflicting source outcomes fail closed', () => {
  assert.throws(() => planAlertChanges([{ ...failure, sourceId: 'evil\n<!-- marker -->' }]), /Invalid refresh source ID/);
  assert.throws(() => planAlertChanges([failure, { ...failure, status: 'accepted' }]), /Conflicting source results/);
  assert.throws(() => planAlertChanges([failure], [], 'https://attacker.test/run'), /Invalid GitHub Actions run URL/);
});

test('issue diagnostics escape Markdown, suppress mentions, and redact recognizable credential values', () => {
  const [change] = planAlertChanges([{ ...failure,
    error: '<script> @someone [click](https://bad.test) ghp_exampleToken Authorization: Bearer sensitive',
  }]);
  assert.ok(change.payload.body.includes('&lt;script&gt;'));
  assert.ok(change.payload.body.includes('\\[click\\]'));
  assert.ok(!change.payload.body.includes('@someone'));
  assert.ok(!change.payload.body.includes('exampleToken'));
  assert.ok(!change.payload.body.includes('sensitive'));
  assert.equal(change.payload.title, 'Source refresh quarantined: nist-catalog');
});

test('reporter paginates issue reads and sends JSON on stdin without invoking a shell', () => {
  const directory = mkdtempSync(join(process.cwd(), '.refresh-alert-test-'));
  const reportPath = join(directory, 'results.json');
  try {
    writeFileSync(reportPath, JSON.stringify({ schema_version: '1.0', results: [failure] }));
    const calls = [];
    const changes = reportRefreshAlerts({ reportPath, repository: 'RAMBULLS/control-atlas', runUrl: run,
      execFileImpl: (command, args, options) => {
        calls.push({ command, args, options });
        return calls.length === 1 ? JSON.stringify([[], [issue]]) : '{}';
      },
    });
    assert.equal(changes[0].type, 'update');
    assert.equal(calls.length, 2);
    assert.ok(calls[0].args.includes('--paginate'));
    assert.ok(calls[0].args.includes('--slurp'));
    assert.ok(calls[1].args.includes('PATCH'));
    assert.deepEqual(calls[1].args.slice(-2), ['--input', '-']);
    assert.equal(JSON.parse(calls[1].options.input).state, 'open');
    assert.equal(calls[1].options.shell, undefined);
    assert.throws(() => reportRefreshAlerts({ reportPath, repository: 'RAMBULLS/control-atlas', runUrl: run,
      execFileImpl: () => { throw new Error('API unavailable'); },
    }), /API unavailable/);
    assert.deepEqual(reportRefreshAlerts({ reportPath: join(directory, 'absent.json'),
      execFileImpl: () => { throw new Error('Must not contact GitHub'); },
    }), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('DISA accepted and accepted_partial cannot close incidents without independent byte/native acceptance', () => {
  const issues = [255, 419].map((number) => ({ number, state: 'open', title: 'Source refresh quarantined: fetch-disa-library',
    body: '<!-- control-atlas-refresh:fetch-disa-library -->\nExisting unresolved source gap.' }));
  for (const status of ['accepted', 'accepted_partial']) {
    const plans = planAlertChanges([{ sourceId: 'fetch-disa-library', status }], issues);
    assert.ok(!plans.some((plan) => plan.payload.state === 'closed'));
    assert.ok(plans.some((plan) => plan.payload.state === 'open'));
  }
});


test('failed combined refresh retains accepted-source incidents while reporting actual quarantines', () => {
    const recovered = { sourceId: 'fedramp-2026-rules', status: 'accepted' };
    const held = { sourceId: 'dod-zt', status: 'quarantined', error: 'HTTP403' };
    const issues = [{ ...issue, body: '<!-- control-atlas-refresh:fedramp-2026-rules -->\nPrior hold' }];
    const plans = planAlertChanges([recovered, held], issues, run, { canRecover: false });
    assert.ok(!plans.some(plan => plan.payload.state === 'closed'));
    assert.equal(plans.find(plan => plan.sourceId === 'dod-zt').type, 'create');
    assert.equal(planAlertChanges([recovered], issues, run, { canRecover: true })[0].payload.state, 'closed');
});


test('reportRefreshAlerts waits for combined completion before closing FedRAMP recovery', t => {
    const directory = mkdtempSync(join(process.cwd(), '.refresh-alert-test-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const reportPath = join(directory, 'results.json');
    const recovered = { sourceId: 'fetch-fedramp-rules', status: 'accepted', attempts: 1 };
    const held = { sourceId: 'artifact-dod-zt-capabilities', status: 'quarantined', attempts: 1, error: 'HTTP403' };
    const old = { ...issue, body: '<!-- control-atlas-refresh:fetch-fedramp-rules -->\nPrevious hold' };
    for (const status of ['failed', 'running', 'complete', 'complete_with_quarantine']) {
        writeFileSync(reportPath, JSON.stringify({ schema_version: '1.0', status, results: [recovered, held] }));
        const calls = [];
        const plans = reportRefreshAlerts({ reportPath, repository: 'RAMBULLS/control-atlas', runUrl: run, execFileImpl: (command, args, options) => { calls.push({ args, input: options.input }); return calls.length === 1 ? JSON.stringify([[old]]) : '{}'; } });
        assert.equal(plans.some(plan => plan.sourceId === recovered.sourceId && plan.payload.state === 'closed'), ['complete', 'complete_with_quarantine'].includes(status));
        assert.equal(plans.find(plan => plan.sourceId === 'dod-zt-publisher-access').type, 'create');
        assert.ok(plans.find(plan => plan.sourceId === 'dod-zt-publisher-access').payload.body.includes(held.sourceId));
        assert.equal(calls.filter(call => call.input && JSON.parse(call.input).state === 'closed').length, ['complete', 'complete_with_quarantine'].includes(status) ? 1 : 0);
    }
});


const dodIds = ['artifact-dod-zt-reference-architecture-v2', 'artifact-dod-zt-strategy',
  'artifact-dod-zt-capabilities', 'artifact-dod-zt-execution-roadmap',
  'artifact-dod-zt-overlays-2024', 'artifact-dod-zt-operational-technology',
  'artifact-dod-zt-newsletter-2024-11', 'artifact-dod-zt-strategy-placemats'];
const dodFailures = () => dodIds.map(sourceId => ({ sourceId, status: 'quarantined', attempts: 1,
  completed_at: '2026-12-23T07:20:00Z', error: `Hydration ${sourceId} failed: HTTP 403` }));

const fileHolds = () => dodIds.map((id, index) => ({
  number: 10 + index, state: 'open', title: 'Source hold',
  body: `<!-- control-atlas-refresh:${id} -->\nReported failure: Hydration ${id} failed: HTTP 403`,
}));
const closedNumbers = plans => plans.filter(plan => plan.payload.state === 'closed').map(plan => plan.number).sort((a, b) => a - b);

test('known DoD access holds use one existing publisher incident without changing source results or closing siblings', () => {
  const results = dodFailures();
  results[4].error = `Hydration ${results[4].sourceId} failed: HTTP 404`;
  const before = structuredClone(results);
  const prior = fileHolds();
  const plans = planAlertChanges(results, [...prior, issue], run, { canRecover: false });
  assert.equal(plans.length, 1);
  const change = plans[0];
  assert.equal(change.number, 10);
  assert.equal(change.payload.state, 'open');
  assert.ok(change.payload.body.startsWith('<!-- control-atlas-refresh:dod-zt-publisher-access -->'));
  for (const id of dodIds) assert.ok(change.payload.body.includes(id));
  assert.match(change.payload.body, /Current official Library/);
  assert.match(change.payload.body, /Retained historical overlay and its archived copy/);
  assert.deepEqual(results, before);
  const existing = { number: change.number, state: 'open', ...change.payload };
  assert.deepEqual(planAlertChanges(results, [existing], run.replace('123', '456')), [], 'a new weekly run URL is not another incident');
});

test('DoD grouping never hides changed bytes or treats missing source evidence as publisher recovery', () => {
  const results = dodFailures();
  results[0].error = 'Publisher PDF differs from its retained extraction';
  const plans = planAlertChanges(results, [], run);
  assert.equal(plans.length, 2);
  assert.ok(plans.some(plan => plan.sourceId === results[0].sourceId));
  assert.ok(plans.some(plan => plan.sourceId === 'dod-zt-publisher-access'));
  const existing = { number: 10, state: 'open', title: 'Publisher follow-up',
    body: '<!-- control-atlas-refresh:dod-zt-publisher-access -->\nStill held' };
  const recovered = dodIds.map(sourceId => ({ sourceId, status: 'accepted' }));
  assert.deepEqual(planAlertChanges(recovered.slice(1), [existing], run), []);
  assert.deepEqual(planAlertChanges(recovered, [existing], run, { canRecover: false }), []);
  const [closed] = planAlertChanges(recovered, [existing, issue], run);
  assert.equal(closed.number, existing.number);
  assert.equal(closed.payload.state, 'closed');
});


test('publisher grouping adopts only a prior access incident for the same currently held source', () => {
  const results = dodFailures();
  const unrelatedFault = { number: 1, state: 'open', title: 'Validation failure',
    body: `<!-- control-atlas-refresh:${dodIds[0]} -->\nReported failure: Publisher schema changed` };
  const priorAccess = { number: 2, state: 'open', title: 'Access hold',
    body: `<!-- control-atlas-refresh:${dodIds[1]} -->\nReported failure: Hydration ${dodIds[1]} failed: HTTP 403` };
  const [plan] = planAlertChanges(results, [unrelatedFault, priorAccess], run);
  assert.equal(plan.number, 2);
  const [created] = planAlertChanges(results, [unrelatedFault], run);
  assert.equal(created.type, 'create');
  const subset = [results[0]];
  const [differentSource] = planAlertChanges(subset, [priorAccess], run);
  assert.equal(differentSource.type, 'create');
});

test('a complete recovery resolves each outstanding file alert with or without a publisher alert', () => {
  const accepted = dodIds.map(sourceId => ({ sourceId, status: 'accepted' }));
  const prior = fileHolds();
  const [group] = planAlertChanges(dodFailures(), prior, run);
  const grouped = prior.map(file => file.number === group.number ? { ...file, ...group.payload } : file);
  for (const issues of [prior, grouped]) {
    assert.deepEqual(planAlertChanges(accepted, issues, run, { canRecover: false }), []);
    const plans = planAlertChanges(accepted, [...issues, { ...issue, number: 90 }], run);
    assert.ok(plans.every(plan => plan.payload.state_reason === 'completed'));
    assert.deepEqual(closedNumbers(plans), prior.map(file => file.number));
    const resolved = issues.map(file => ({ ...file, ...plans.find(plan => plan.number === file.number).payload }));
    assert.deepEqual(planAlertChanges(accepted, resolved, run), []);
  }
});

test('access grouping leaves individual recoveries independent of outstanding holds', () => {
  const results = dodFailures();
  results[1] = { sourceId: dodIds[1], status: 'accepted' };
  results[2] = { sourceId: dodIds[2], status: 'accepted_partial', limitations: ['retained'] };
  results[3].error = 'Publisher schema changed';
  results.pop();
  const prior = fileHolds();
  const plans = planAlertChanges(results, prior, run);
  assert.deepEqual(closedNumbers(plans), [11, 12]);
  assert.match(plans.find(plan => plan.number === 12).payload.body, /1 recorded limitation/);
  assert.equal(plans.find(plan => plan.sourceId === 'dod-zt-publisher-access').number, 10);
  assert.equal(plans.find(plan => plan.number === 13).payload.state, 'open');
  assert.deepEqual(closedNumbers(planAlertChanges(results, prior, run, { canRecover: false })), []);
  assert.ok(!plans.some(plan => plan.number === 17));
  const updated = prior.map(file => ({ ...file, ...plans.find(plan => plan.number === file.number)?.payload }));
  assert.deepEqual(planAlertChanges(results.toReversed(), updated, run), []);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';
import { decideSweepDue } from '../tools/sweep-due.mjs';

const NAME = 'Nightly build and contracts';
const run = (id, conclusion) => ({ id, jobs: [{ name: NAME, conclusion }, { name: 'Other', conclusion: 'success' }] });

test('a commit that never went through the job is due', () => {
  assert.deepEqual(decideSweepDue({ runs: [], currentRunId: 9, jobName: NAME }), { due: true, reason: 'commit_not_yet_tested' });
});

test('the independent monthly check retains its own single-job policy', () => {
  const jobName = 'Independent OSCAL validation';
  for (const conclusion of ['success', 'failure']) {
    const outcome = decideSweepDue({ runs: [{ id: 5, jobs: [{ name: jobName, conclusion }] }], currentRunId: 9, jobName });
    assert.equal(outcome.due, false, conclusion);
    assert.match(outcome.reason, /already_tested_in_run_5/);
  }
});

const full = (id) => ({ id, startedAt: new Date(Date.UTC(2026, 11, 27, id)).toISOString(), jobs: [
  NAME, 'Nightly chromium shard 1/2', 'Nightly chromium shard 2/2',
  'Nightly firefox shard 1/2', 'Nightly firefox shard 2/2',
  'Nightly webkit shard 1/2', 'Nightly webkit shard 2/2',
  'Nightly complete accessibility', 'Nightly browser report',
].map(name => ({ name, conclusion: 'success' })) });

const weekly = (...runs) => decideSweepDue({ runs, currentRunId: 9, jobName: NAME });

test('a successful build cannot suppress an incomplete or red weekly sweep', () => {
  const december27 = full(5);
  for (const job of december27.jobs) if (job.name.includes(' shard ')) job.conclusion = 'failure';
  assert.equal(weekly(december27).due, true);
  assert.equal(weekly(run(5, 'success')).due, true);
  for (const { name } of full(5).jobs) {
    for (const conclusion of ['skipped', 'cancelled', 'failure', 'timed_out', null]) {
      const prior = full(5);
      prior.jobs.find(job => job.name === name).conclusion = conclusion;
      assert.equal(weekly(prior).due, true, name + ' ' + conclusion);
    }
    const incomplete = full(5);
    incomplete.jobs = incomplete.jobs.filter(job => job.name !== name);
    assert.equal(weekly(incomplete).due, true, name);
  }
});

test('use one complete result, ignoring unrelated skipped runs and older successes after regression', () => {
  const red = full(6);
  red.jobs[2].conclusion = 'failure';
  assert.equal(weekly(red, full(5)).due, true);
  assert.equal(weekly(full(5), red).due, true);
  assert.equal(weekly(run(8, 'skipped'), full(7), red).due, false);
  assert.match(weekly(full(7), red).reason, /already_tested_in_run_7/);
  assert.equal(weekly(full(9)).due, true);
  const focused = full(6);
  focused.jobs[0].name = 'Focused browser diagnostic build';
  assert.equal(weekly(focused).due, true);
});

test('the weekly gate understands the production job names and full browser matrix', () => {
  const jobs = parse(readFileSync('.github/workflows/ci.yml', 'utf8')).jobs;
  const jobName = jobs['sweep-gate'].steps.find(step => step.id === 'nightly').env.JOB_NAME;
  const browser = jobs['nightly-browser'];
  const shards = browser.strategy.matrix.shard;
  const names = [jobName, jobs['nightly-accessibility'].name, jobs['nightly-report'].name,
    ...['chromium', 'firefox', 'webkit'].flatMap(engine => shards.map(shard => browser.name
      .replace('${{ matrix.browser }}', engine).replace('${{ matrix.shard }}', String(shard))))];
  const attempt = { id: 5, jobs: names.map(name => ({ name, conclusion: 'success' })) };
  assert.equal(decideSweepDue({ runs: [attempt], currentRunId: 6, jobName }).due, false);
  attempt.jobs.pop();
  assert.equal(decideSweepDue({ runs: [attempt], currentRunId: 6, jobName }).due, true);
});

test('a rerun keeps its original id, so the latest attempt time determines recovery or regression', () => {
  const newerRun = { ...full(7), startedAt: '2026-12-27T07:00:00Z' };
  const laterRetry = { ...full(5), startedAt: '2026-12-27T08:00:00Z' };
  laterRetry.jobs[1].conclusion = 'failure';
  assert.equal(weekly(newerRun, laterRetry).due, true);
  newerRun.jobs[2].conclusion = 'failure';
  laterRetry.jobs[1].conclusion = 'success';
  assert.equal(weekly(newerRun, laterRetry).due, false);
});

test('a missing or truncated job inventory cannot silently fall back to older green', () => {
  for (const latest of [{ id: 6 }, { id: 6, jobs: [] }, { ...full(6), jobCount: 1000 }]) {
    assert.equal(weekly(latest, full(5)).due, true);
  }
});

test('tied or unknown start times cannot hide a failure or waste a complete set of passes', () => {
  for (const startedAt of [undefined, 'invalid', full(7).startedAt]) {
    const unknown = { ...full(5), startedAt };
    assert.equal(weekly(unknown, full(7)).due, false);
    unknown.jobs[1].conclusion = 'failure';
    assert.equal(weekly(unknown, full(7)).due, true);
    assert.equal(weekly(full(7), unknown).due, true);
  }
});

test('skipped or cancelled jobs, other jobs and the current run never count as tested', () => {
  for (const conclusion of ['skipped', 'cancelled', null]) assert.equal(decideSweepDue({ runs: [run(5, conclusion)], currentRunId: 9, jobName: NAME }).due, true, String(conclusion));
  assert.equal(decideSweepDue({ runs: [run(5, 'success')], currentRunId: 9, jobName: 'Independent OSCAL validation' }).due, true);
  assert.equal(decideSweepDue({ runs: [run(9, 'success')], currentRunId: 9, jobName: NAME }).due, true);
});

test('the workflow gates only the checks that re-test our own code, and never the publisher or security watches', () => {
  const jobs = parse(readFileSync('.github/workflows/ci.yml', 'utf8')).jobs;
  for (const name of ['nightly-build', 'nightly-report', 'oscal', 'sweep-alert']) {
    const gated = String(jobs[name].if);
    const kind = name === 'oscal' ? 'oscal' : 'nightly';
    assert.ok(gated.includes(`sweep-gate.outputs.${kind}_due == 'true'`), name);
  }
  assert.ok(jobs['nightly-build'].needs.includes?.('sweep-gate') || jobs['nightly-build'].needs === 'sweep-gate');
  // Publisher refresh watches the outside world, so it is never gated on our commit.
  assert.doesNotMatch(String(jobs.refresh.if), /sweep-gate/);
  // Manual dispatch always runs.
  assert.match(String(jobs['nightly-build'].if), /workflow_dispatch/);
});

test('jobs downstream of the gated build run whenever it succeeds, so a skipped ancestor cannot silently skip them', () => {
  const jobs = parse(readFileSync('.github/workflows/ci.yml', 'utf8')).jobs;
  for (const name of ['nightly-browser', 'nightly-accessibility']) {
    assert.equal(jobs[name].needs, 'nightly-build', name);
    assert.match(String(jobs[name].if), /!cancelled()/, name);
    assert.match(String(jobs[name].if), /needs.nightly-build.result == 'success'/, name);
  }
});

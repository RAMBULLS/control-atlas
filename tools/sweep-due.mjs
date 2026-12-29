#!/usr/bin/env node
// Only a complete pass covers a weekly sweep. A broken runner, interrupted
// shard or missing report can recover even while the commit stays unchanged.
// The independent monthly check tracks whether its one job ran. Publishers
// and advisories change outside the repository and never use this gate.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const NIGHTLY_BUILD = 'Nightly build and contracts';
const NIGHTLY_JOBS = [
  NIGHTLY_BUILD, 'Nightly complete accessibility', 'Nightly browser report',
  ...['chromium', 'firefox', 'webkit'].flatMap(engine =>
    [1, 2].map(shard => `Nightly ${engine} shard ${shard}/2`)),
];

export function decideSweepDue({ runs, currentRunId, jobName }) {
  if (jobName === NIGHTLY_BUILD) {
    // A build alone says nothing about browser or accessibility results.
    // Ignore unrelated workflow invocations and focused diagnostic builds.
    const incomplete = run => !run.jobs?.length || (run.jobCount != null && run.jobs.length !== run.jobCount);
    // GitHub keeps a run's original id when it reruns failed jobs.
    const attempts = runs.filter(run => String(run.id) !== String(currentRunId) &&
      (incomplete(run) || run.jobs.some(job => job.name === NIGHTLY_BUILD && job.conclusion !== 'skipped')));
    if (!attempts.length) return { due: true, reason: 'commit_not_yet_tested' };
    const start = run => Date.parse(run.startedAt);
    const latest = Math.max(0, ...attempts.map(run => start(run) || 0));
    // An undated or tied failure cannot be ordered before a known recovery.
    // Multiple passing attempts still prove coverage without another run.
    const candidates = attempts.filter(run => !Number.isFinite(start(run)) || start(run) === latest);
    for (const attempt of candidates) {
      if (incomplete(attempt)) return { due: true, reason: `incomplete_job_list_in_run_${attempt.id}` };
      const passed = new Set(attempt.jobs.filter(job => job.conclusion === 'success').map(job => job.name));
      if (!NIGHTLY_JOBS.every(name => passed.has(name))) {
        return { due: true, reason: `incomplete_sweep_in_run_${attempt.id}` };
      }
    }
    return { due: false, reason: `already_tested_in_run_${candidates[0].id}` };
  }
  const covered = runs.find((run) => String(run.id) !== String(currentRunId) &&
    (run.jobs || []).some((job) => job.name === jobName && ['success', 'failure'].includes(job.conclusion)));
  return covered
    ? { due: false, reason: `already_tested_in_run_${covered.id}` }
    : { due: true, reason: 'commit_not_yet_tested' };
}

function gh(args) {
  return JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
}

function main() {
  const { REPO, SHA, RUN_ID, JOB_NAME, FORCE } = process.env;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(REPO || '') || !/^[a-f0-9]{40}$/.test(SHA || '') || !JOB_NAME) {
    throw new Error('REPO, SHA and JOB_NAME are required');
  }
  let outcome = { due: true, reason: 'forced' };
  if (FORCE !== 'true') {
    const listed = gh([`repos/${REPO}/actions/workflows/ci.yml/runs?head_sha=${SHA}&per_page=50`]).workflow_runs
      .filter((run) => run.status === 'completed' || String(run.id) === String(RUN_ID));
    const runs = listed.filter((run) => String(run.id) !== String(RUN_ID)).map((run) => {
      const result = gh([`repos/${REPO}/actions/runs/${run.id}/jobs?per_page=100`]);
      return { id: run.id, startedAt: run.run_started_at, jobs: result.jobs, jobCount: result.total_count };
    });
    outcome = decideSweepDue({ runs, currentRunId: RUN_ID, jobName: JOB_NAME });
  }
  const line = `due=${outcome.due}\nreason=${outcome.reason}\n`;
  console.log(`Sweep ${JOB_NAME}: ${outcome.due ? 'due' : 'skipped'} (${outcome.reason})`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Sweep ${JOB_NAME}: ${outcome.due ? 'due' : 'skipped'} (${outcome.reason})\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    main();
  } catch (error) {
    // If the question cannot be answered, run the check. Skipping on doubt would hide a red sweep.
    console.error(`Sweep gate could not decide (${error.message}); running the check.`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'due=true\nreason=gate_error\n');
  }
}

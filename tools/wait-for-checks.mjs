#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, unlinkSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

export const CHECK_WORKFLOW_FILE = 'ci.yml';
export const CHECK_WORKFLOW_NAME = 'Control Atlas CI';
const DEFAULT_TIMEOUT_MS = 20 * 60 * 1000;
const DEFAULT_POLL_MS = 15 * 1000;

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function gh(args, options = {}) {
  const env = { ...process.env };
  delete env.GITHUB_TOKEN;
  return execFileSync('gh', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
    ...options,
  }).trim();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function resolveCommitSha(commitish = 'HEAD') {
  return git(['rev-parse', commitish]);
}

export function verifyPrGateReuse({ candidate, map, pr, main, headCommit, mergeCommit }) {
  const sha = value => /^[a-f0-9]{40}$/.test(value || '');
  if (![candidate, main, map?.candidateSha, map?.comparisonBase, pr?.merge_commit_sha].every(sha) ||
      pr?.state !== 'open' || pr?.head?.sha !== candidate || pr?.base?.ref !== 'main' ||
      pr?.base?.repo?.full_name?.toLowerCase() !== 'rambulls/control-atlas' ||
      pr?.base?.sha !== main || map.comparisonBase !== main ||
      map.candidateSha !== pr.merge_commit_sha || mergeCommit?.sha !== map.candidateSha ||
      headCommit?.sha !== candidate || !sha(headCommit?.tree?.sha) ||
      mergeCommit?.tree?.sha !== headCommit.tree.sha ||
      mergeCommit?.parents?.[0]?.sha !== main || mergeCommit?.parents?.[1]?.sha !== candidate ||
      mergeCommit?.parents?.length !== 2) {
    throw new Error('PR gate reuse is not equivalent to the current branch and main; require the missing standard gate.');
  }
  return { testedCommit: map.candidateSha, candidate, base: main, tree: headCommit.tree.sha };
}

// Hosted classification is owned by the reviewed base. A PR can legitimately
// change its successor. Replaying the candidate classifier would then both
// reject valid checks and let a candidate judge its own gate selection.
export function verifyReviewedMap(map, main, candidate, root = process.cwd()) {
  if (![main, candidate].every((sha) => /^[a-f0-9]{40}$/.test(sha)) ||
      map?.comparisonBase !== main || map.candidateSha !== candidate) {
    throw new Error('Missing or stale change-map provenance');
  }
  const directory = mkdtempSync(join(tmpdir(), 'atlas-reviewed-map-'));
  const script = join(directory, 'classify-change-scope.mjs');
  const output = join(directory, 'expected.json');
  try {
    const bytes = execFileSync('git', ['show', `${main}:tools/classify-change-scope.mjs`], { cwd: root });
    writeFileSync(script, bytes, { flag: 'wx' });
    execFileSync(process.execPath, [script, '--base', main, '--head', candidate, '--json', output], { cwd: root });
    const expected = JSON.parse(readFileSync(output, 'utf8'));
    if (!isDeepStrictEqual(map, expected)) throw new Error('Contradictory change map for the reviewed base');
  } finally {
    for (const name of readdirSync(directory)) {
      if (['classify-change-scope.mjs', 'expected.json'].includes(name)) unlinkSync(join(directory, name));
    }
    if (!readdirSync(directory).length) rmdirSync(directory);
  }
}

function readPrGateReuse(run, candidate, runGh) {
  const api = path => JSON.parse(runGh(['api', `repos/RAMBULLS/control-atlas/${path}`]));
  const metadata = api(`actions/runs/${run.databaseId}`);
  if (metadata.event !== 'pull_request' || metadata.head_sha !== candidate || metadata.pull_requests?.length !== 1)
    throw new Error('Missing unambiguous PR run provenance.');
  const pr = api(`pulls/${metadata.pull_requests[0].number}`);
  const main = api('git/ref/heads/main').object?.sha;
  const directory = mkdtempSync(join(tmpdir(), 'atlas-ci-map-'));
  try {
    runGh(['run', 'download', String(run.databaseId), '--name', 'ci-change-map', '--dir', directory]);
    const map = JSON.parse(readFileSync(join(directory, 'ci-change-map.json'), 'utf8'));
    const proof = verifyPrGateReuse({ candidate, map, pr, main,
      headCommit: api(`git/commits/${candidate}`), mergeCommit: api(`git/commits/${map.candidateSha}`) });
    // Only normalize the merge SHA after proving both parents and the tree.
    verifyReviewedMap({ ...map, candidateSha: candidate }, main, candidate);
    return proof;
  } finally {
    for (const name of readdirSync(directory)) {
      if (['ci-change-map.json', 'ci-ui-review.json'].includes(name)) unlinkSync(join(directory, name));
    }
    if (!readdirSync(directory).length) rmdirSync(directory);
  }
}

export async function waitForChecks(commitSha, options = {}) {
  if (!/^[0-9a-f]{40}$/i.test(commitSha)) throw new Error('Checks require a full commit SHA.');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const runGh = options.runGh ?? gh;
  const wait = options.sleep ?? sleep;
  const now = options.now ?? Date.now;
  const log = options.log ?? console.log;
  const started = now();
  let lastProgress = started;
  let progressRun;
  let mostPassed = 0;
  function observePending(run, details) {
    // Explicit deadlines are absolute. The default bounds inactivity on
    // the same push or PR, including work before GitHub lists both gates.
    if (options.timeoutMs != null || !['push', 'pull_request'].includes(run.event) || details.status !== 'in_progress') return;
    const passed = new Set((details.jobs ?? []).filter(job => job.status === 'completed' && job.conclusion === 'success')
      .map(job => job.name)).size;
    if (progressRun === undefined) {
      progressRun = run.databaseId;
      mostPassed = passed;
    } else if (run.databaseId === progressRun && passed > mostPassed) {
      mostPassed = passed;
      lastProgress = now();
    }
  }

  while (now() - lastProgress < timeoutMs) {
    const raw = runGh([
      'run',
      'list',
      '--workflow',
      CHECK_WORKFLOW_FILE,
      '--commit',
      commitSha,
      '--json',
      'databaseId,name,status,conclusion,url,headSha,event',
      '--limit',
      '20',
    ]);
    const runs = JSON.parse(raw || '[]');
    for (const checksRun of runs) {
      const details = JSON.parse(runGh([
        'run', 'view', String(checksRun.databaseId), '--json', 'headSha,status,conclusion,jobs',
      ]));
      if (checksRun.headSha !== commitSha || details.headSha !== commitSha) {
        throw new Error(`${CHECK_WORKFLOW_NAME} run identity does not match ${commitSha}.`);
      }
      const required = details.jobs?.filter(job => job.name === 'Required CI') ?? [];
      const compatibility = details.jobs?.filter(job => job.name === 'checks') ?? [];
      // A missing/pending inventory cannot justify falling back to an older run.
      if (required.length !== 1 || compatibility.length !== 1) {
        observePending(checksRun, details);
        break;
      }
      const gates = [required[0], compatibility[0]];
      // Scheduled and diagnostic tasks explicitly skip both acceptance jobs.
      if (gates.every(job => job.status === 'completed' && job.conclusion === 'skipped')) continue;
      const failed = gates.find(job => job.status === 'completed' && !['success', 'skipped'].includes(job.conclusion));
      if (failed) throw new Error(`${CHECK_WORKFLOW_NAME} failed (${failed.name}: ${failed.conclusion}). See ${checksRun.url}`);
      if (details.status !== 'completed' || gates.some(job => job.status !== 'completed')) {
        observePending(checksRun, details);
        break;
      }
      if (gates.some(job => job.conclusion !== 'success')) {
        throw new Error(`${CHECK_WORKFLOW_NAME} failed (incomplete acceptance). See ${checksRun.url}`);
      }
      if (details.conclusion !== 'success') {
        throw new Error(`${CHECK_WORKFLOW_NAME} failed (${details.conclusion}). See ${checksRun.url}`);
      }
      const fresh = details.jobs?.filter(job => job.name === 'Fresh checkout and push audit') ?? [];
      if (fresh.length !== 1 || fresh[0].conclusion !== 'success' || fresh[0].status !== 'completed')
        throw new Error('Missing successful exact-head fresh-checkout audit.');
      if (checksRun.event === 'pull_request') {
        const proof = (options.verifyPrReuse ?? readPrGateReuse)(checksRun, commitSha, runGh);
        log(`[reuse] PR tested tree ${proof.tree} equals ${commitSha}; no duplicate standard run needed.`);
      }
      return { ...checksRun, status: details.status, conclusion: details.conclusion };
    }

    const elapsed = Math.round((now() - started) / 1000);
    log(
      `[wait] ${CHECK_WORKFLOW_NAME} still running for ${commitSha.slice(0, 7)} (${elapsed}s)`,
    );
    await wait(pollMs);
  }

  throw new Error(
    `Timed out waiting for ${CHECK_WORKFLOW_NAME} on ${commitSha.slice(0, 7)}`,
  );
}

async function main() {
  const commitSha = resolveCommitSha(process.argv[2] || 'HEAD');
  console.log(`Waiting for ${CHECK_WORKFLOW_NAME} on ${commitSha}...`);
  const run = await waitForChecks(commitSha);
  console.log(`[ok] ${CHECK_WORKFLOW_NAME} passed: ${run.url}`);
}

const isCli = process.argv[1]
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCli) {
  main().catch((error) => {
    console.error(`[error] ${error.message}`);
    process.exit(1);
  });
}

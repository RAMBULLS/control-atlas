import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, isAbsolute, posix, relative, resolve, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { backoffDelayMs, realSleep } from '../scripts/lib/retry-policy.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const LOCAL_LIMITS = Object.freeze({ files: 50, seconds: 120 });

export function isHostedRunner(env = process.env, options = {}) {
  const realpath = options.realpath ?? realpathSync;
  const executable = options.executable ?? process.execPath;
  const platform = options.platform ?? process.platform;
  const cacheRoot = { linux: '/opt/hostedtoolcache', win32: 'C:\\hostedtoolcache\\windows' }[platform];
  const paths = { linux: posix, win32 }[platform];
  const imagePattern = { linux: /^ubuntu\d+(?:-|$)/i, win32: /^win\d+(?:-|$)/i }[platform];
  if (env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
      !/^GitHub Actions \S+/.test(env.RUNNER_NAME ?? '') ||
      !imagePattern?.test(env.ImageOS ?? '') ||
      !/^\d+$/.test(env.GITHUB_RUN_ID ?? '') || !/^[a-f0-9]{40}$/i.test(env.GITHUB_SHA ?? '') ||
      env.GITHUB_REPOSITORY?.toLowerCase() !== 'rambulls/control-atlas') return false;
  try {
    const cache = realpath(env.RUNNER_TOOL_CACHE);
    if (!cacheRoot || cache.toLowerCase() !== paths.resolve(cacheRoot).toLowerCase()) return false;
    const path = paths.relative(cache, realpath(executable));
    return path !== '' && !path.startsWith('..') && !paths.isAbsolute(path);
  } catch {
    return false;
  }
}

// A GitHub-hosted job that runs inside a container sees the runner's tool cache
// mounted at /__t and does not receive the image identity (ImageOS). Its
// environment could be copied anywhere, so this shape never authorizes work by
// itself: requireHostedLocation() admits it only after the GitHub job readback
// confirms an in-progress job on a GitHub-hosted runner for this commit.
export const HOSTED_CONTAINER_TOOL_CACHE = '/__t';

export function isHostedRunnerContainer(env = process.env, options = {}) {
  const realpath = options.realpath ?? realpathSync;
  const executable = options.executable ?? process.execPath;
  const platform = options.platform ?? process.platform;
  if (platform !== 'linux' || env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
      !/^GitHub Actions \S+/.test(env.RUNNER_NAME ?? '') ||
      !/^\d+$/.test(env.GITHUB_RUN_ID ?? '') || !/^[a-f0-9]{40}$/i.test(env.GITHUB_SHA ?? '') ||
      env.GITHUB_REPOSITORY?.toLowerCase() !== 'rambulls/control-atlas') return false;
  try {
    if (realpath(env.RUNNER_TOOL_CACHE) !== HOSTED_CONTAINER_TOOL_CACHE) return false;
    const path = posix.relative(HOSTED_CONTAINER_TOOL_CACHE, realpath(executable));
    return path !== '' && !path.startsWith('..') && !posix.isAbsolute(path);
  } catch {
    return false;
  }
}

// Ordinary focused verification does not confer hosted acceptance. Tasks that
// produce a site/corpus or open browsers continue through the resource monitor.
export function requireValidationLocation(options = {}) {
  const env = options.env ?? process.env;
  if (isHostedRunner(env, options)) return { location: 'github-hosted' };
  const task = (env.npm_lifecycle_event ?? '').replace(/^pre/, '');
  const lightweight = /^(?:lint(?::|$)|verify:(?:affected|site-artifact|lockfile)$|test:(?:affected:graph|source-refresh|process-launch|ci-contracts|nist-ingestion|ingestion)$|review:experience:contracts$)/;
  if (lightweight.test(task)) return { location: 'local', hostedAcceptance: false };
  if (env.ATLAS_LOCAL_PREFLIGHT) {
    const receipt = JSON.parse((options.readFile ?? readFileSync)(env.ATLAS_LOCAL_PREFLIGHT, 'utf8'));
    const decision = receipt.decision;
    const outputPath = resolve(receipt.outputPath ?? '');
    const temporary = typeof receipt.temporaryPath === 'string' ? relative(options.root ?? root, resolve(receipt.temporaryPath)) : '';
    if (decision && decision.Allowed !== false &&
        typeof decision.Path === 'string' && decision.Path.length > 0 &&
        resolve(decision.Path) === resolve(options.root ?? root) &&
        typeof receipt.outputPath === 'string' && receipt.outputPath.length > 0 &&
        temporary && !temporary.startsWith('..') && !isAbsolute(temporary) &&
        Array.isArray(receipt.tasks) && receipt.tasks.includes(task) &&
        Number.isSafeInteger(decision.ExpectedOutputBytes) && decision.ExpectedOutputBytes >= 0 &&
        Number.isSafeInteger(decision.ExpectedTemporaryBytes) && decision.ExpectedTemporaryBytes >= 0 &&
        Number.isSafeInteger(receipt.expectedSeconds) && receipt.expectedSeconds > 0 &&
        Number.isSafeInteger(receipt.checkCount) && receipt.checkCount >= 0 &&
        outputPath === resolve(options.root ?? root) &&
        /^[1-9]\d*$/.test(env.ATLAS_LOCAL_MONITOR_PID ?? '') && Number.isSafeInteger(Number(env.ATLAS_LOCAL_MONITOR_PID)) &&
        Number.isSafeInteger(decision.ReserveBytes) && decision.ReserveBytes >= 0 &&
        Number.isSafeInteger(decision.FreeBytes) && decision.FreeBytes >= 0 &&
        decision.ReserveBytes >= Math.max(1024 ** 3, 2 * decision.ExpectedTemporaryBytes) &&
        decision.FreeBytes - decision.ExpectedOutputBytes >= decision.ReserveBytes) {
      return { location: 'monitored-local', hostedAcceptance: false };
    }
    throw new Error('Local resource plan is missing, unscoped, or lacks capacity. No workload started.');
  }
  throw new Error('Use the monitored local wrapper for this workload, or a GitHub-hosted runner. No workload started.');
}

export async function verifyRemoteHostedRunner(env = process.env, options = {}) {
  const request = options.request ?? fetch;
  const attempt = env.GITHUB_RUN_ATTEMPT;
  if (!/^\d+$/.test(attempt ?? '')) throw new Error('Hosted run attempt is missing.');
  const identity = { run: env.GITHUB_RUN_ID, attempt, runner: env.RUNNER_NAME,
    sha: env.ATLAS_RUNNER_HEAD_SHA ?? env.GITHUB_SHA, checkoutSha: env.GITHUB_SHA };
  if (identity.sha !== identity.checkoutSha) {
    if (env.GITHUB_EVENT_NAME !== 'pull_request' || !/^[a-f0-9]{40}$/.test(identity.checkoutSha ?? '')) {
      throw new Error('The runner and checkout must identify the same commit.');
    }
    // Pull requests test a merge commit. The raw parent headers are available
    // even with checkout's one-commit fetch. Never print the commit contents.
    const git = options.git ?? (args => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 10_000 }));
    const header = git(['cat-file', 'commit', identity.checkoutSha]).split('\n\n', 1)[0];
    const parents = [...header.matchAll(/^parent ([0-9a-f]{40})$/gm)].map(match => match[1]);
    if (parents.length !== 2 || parents[1] !== identity.sha) {
      throw new Error('The workflow merge does not contain the runner head as its second parent.');
    }
  }
  const cachePath = env.RUNNER_TEMP && resolve(env.RUNNER_TEMP, 'atlas-hosted-runner.json');
  if (!options.request && cachePath && existsSync(cachePath)) {
    const saved = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (JSON.stringify(saved.identity) === JSON.stringify(identity) && saved.verifiedAt > Date.now() - 60 * 60_000) return saved.job;
  }
  const endpoint = `https://api.github.com/repos/RAMBULLS/control-atlas/actions/runs/${identity.run}/attempts/${attempt}/jobs?per_page=100`;
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Cache-Control': 'no-cache' };
  if (env.ATLAS_RUNNER_TOKEN) headers.Authorization = `Bearer ${env.ATLAS_RUNNER_TOKEN}`;
  for (let readback = 1; readback <= 3; readback += 1) {
    let response = await request(endpoint, { headers, signal: AbortSignal.timeout(10_000) });
    // Public repository readback remains available to jobs with narrower tokens.
    if (response.status === 403 && headers.Authorization) {
      delete headers.Authorization;
      response = await request(endpoint, { headers, signal: AbortSignal.timeout(10_000) });
    }
    if (!response.ok) throw new Error(`Hosted runner readback failed (${response.status}).`);
    const inventory = await response.json();
    if (!Array.isArray(inventory.jobs)) throw new Error('Hosted runner inventory is malformed.');
    const matching = inventory.jobs.filter(job => job.runner_name === identity.runner);
    const jobs = matching.filter(job =>
      job.runner_group_name === 'GitHub Actions' && job.status === 'in_progress' &&
      job.head_sha === identity.sha &&
      job.labels?.some(label => /^(ubuntu|windows|macos)-/.test(label)));
    if (matching.length === 1 && jobs.length === 1) {
      const job = { id: jobs[0].id, sha: jobs[0].head_sha, runner: jobs[0].runner_name,
        group: jobs[0].runner_group_name, labels: jobs[0].labels, readbacks: readback };
      if (!options.request && cachePath) writeFileSync(cachePath, JSON.stringify({ identity, job, verifiedAt: Date.now() }));
      return job;
    }
    // GitHub can publish the running job after execution starts. Only absence
    // permits another read; contradictory or ambiguous identities never do.
    if (matching.length !== 0 || readback === 3) break;
    await (options.sleep ?? realSleep)(backoffDelayMs(readback));
  }
  throw new Error('Current hosted runner is absent or ambiguous in GitHub job readback after bounded verification.');
}

// Hosted work always ends with the GitHub job readback. A container job on a
// hosted runner is admitted only through that readback; it is never a sync
// location, so callers of requireValidationLocation() are unchanged.
export async function requireHostedLocation(options = {}) {
  const env = options.env ?? process.env;
  if (isHostedRunnerContainer(env, options)) {
    return { location: 'github-hosted-container', job: await verifyRemoteHostedRunner(env, options) };
  }
  if (!isHostedRunner(env, options)) throw new Error('Hosted acceptance requires a GitHub-hosted runner.');
  return { location: 'github-hosted', job: await verifyRemoteHostedRunner(env, options) };
}

export function verifyHostedCheckout(options = {}) {
  const env = options.env ?? process.env;
  if (!isHostedRunner(env, options)) throw new Error('Fresh-checkout acceptance requires a GitHub-hosted runner.');
  return verifyCheckoutContents(options);
}

export function verifyCheckoutContents(options = {}) {
  const env = options.env ?? process.env;
  const git = options.git ?? (args => execFileSync('git', args, { encoding: 'utf8', timeout: 10_000 }).trim());
  const sha = git(['rev-parse', 'HEAD']);
  if (sha !== env.GITHUB_SHA) throw new Error('Hosted checkout does not match the workflow commit.');
  if (git(['status', '--porcelain', '--untracked-files=normal'])) throw new Error('Hosted checks require a clean checkout.');
  return { sha, run: env.GITHUB_RUN_ID, runner: env.RUNNER_NAME, image: env.ImageOS };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = process.argv.includes('--checkout')
      ? { ...verifyHostedCheckout(), job: await verifyRemoteHostedRunner() }
      : (isHostedRunner() || isHostedRunnerContainer()) ? await requireHostedLocation() : requireValidationLocation();
    console.log(JSON.stringify({ allowed: true, ...result }));
  } catch (error) {
    console.error(JSON.stringify({ allowed: false, reason: error.message }));
    process.exitCode = 2;
  }
}

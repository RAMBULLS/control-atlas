#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { realSleep } from '../scripts/lib/retry-policy.mjs';

const retryDelays = [2_000, 5_000];

function runGit(args) {
  return spawnSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function currentBranch(git) {
  const result = git(['symbolic-ref', '--quiet', 'HEAD']);
  const ref = result.stdout?.trim();
  if (result.status !== 0 || !ref?.startsWith('refs/heads/')) {
    throw new Error('Run git:push from a checked-out task branch.');
  }
  return ref.slice('refs/heads/'.length);
}

// Only retry a transport failure. A hook or remote rejection is a final result.
// Git diagnostics can contain private remote addresses. Keep them out of logs.
function failureKind(text) {
  if (/\[.*rejected\]|non-fast-forward|hook declined|protected branch|repository rule/i.test(text)) return 'rejected';
  if (/authentication failed|permission denied|could not read username|returned error: (?:401|403)\b/i.test(text)) return 'access';
  if (/getaddrinfo|could not resolve (?:host|hostname|proxy)|temporary failure in name resolution/i.test(text)
    || /connection (?:was )?(?:timed out|refused|reset|closed)|operation timed out|broken pipe|remote end hung up unexpectedly/i.test(text)
    || /failed to connect to|couldn't connect to server|network is unreachable|no route to host|returned error: (?:408|429|50[0234])\b/i.test(text)) return 'network';
  return 'other';
}

export async function pushWithRetry(requested, {
  git = runGit, sleep = realSleep, log = console.log,
} = {}) {
  const branch = currentBranch(git);
  if (requested !== undefined && requested !== branch) throw new Error('The requested branch is not checked out.');
  if (branch === 'main') throw new Error('Push a task branch and use a pull request for main.');
  const ref = 'refs/heads/' + branch;
  for (let attempt = 0; ; attempt += 1) {
    if (attempt && currentBranch(git) !== branch) throw new Error('The checkout changed during the retry delay.');
    const result = git(['push', '-u', '--', 'origin', ref + ':' + ref]);
    if (result.status === 0) return;
    if (result.error || result.signal) throw new Error('Git could not complete the push. Check the Git installation and local hooks.');
    const kind = failureKind([result.stderr, result.stdout].join('\n'));
    if (kind === 'rejected') throw new Error('Git rejected the push. Check local hooks, branch history and repository rules.');
    if (kind === 'access') throw new Error('Git could not authenticate or lacks access. Check access for the configured origin.');
    if (kind !== 'network') throw new Error('Push failed. Check git status, local hooks and the configured origin.');
    if (attempt >= retryDelays.length) throw new Error('The network failed on all three attempts. Check connectivity and retry.');
    const delay = retryDelays[attempt];
    log('Network failure. Retrying the same push in ' + delay / 1000 + 's.');
    await sleep(delay);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  pushWithRetry(process.argv[2]).then(() => console.log('Push successful.')).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

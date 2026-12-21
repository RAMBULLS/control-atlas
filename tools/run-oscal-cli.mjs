#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { backoffDelayMs, classifyFailure, isTransientStatus, realSleep, retryAfterMs } from '../scripts/lib/retry-policy.mjs';

export const OSCAL_CLI_VERSION = '1.0.3';
export const OSCAL_CLI_ARCHIVE = `cli-core-${OSCAL_CLI_VERSION}-oscal-cli.zip`;
export const OSCAL_CLI_URL = `https://repo.maven.apache.org/maven2/gov/nist/secauto/oscal/tools/oscal-cli/cli-core/${OSCAL_CLI_VERSION}/${OSCAL_CLI_ARCHIVE}`;
export const OSCAL_CLI_SHA1 = 'b42290e444f79fdcf5a055c6da058b135a8a7997';
export const DEFAULT_DOWNLOAD_RETRY = Object.freeze({
  attempts: 4,
  baseMs: 1000,
  maxMs: 15000,
  retryAfterCapMs: 30000,
  timeoutMs: 60000,
});
const USER_AGENT = 'ControlAtlasOscalCheck/1.0 (+https://github.com/RAMBULLS/control-atlas)';

const defaultInstallDir = () => join(
  process.cwd(),
  'node_modules',
  '.cache',
  'nist-oscal-cli',
  OSCAL_CLI_VERSION,
);

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function run(command, args, options = {}) {
  return new Promise((resolveExit, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', shell: false, ...options });
    child.on('error', reject);
    child.on('exit', (code) => resolveExit(code ?? 1));
  });
}

async function extractArchive(archivePath, targetDir) {
  // Windows' bundled bsdtar both misreads an absolute drive-letter path
  // ("Cannot connect to D:") and lacks zip-format support ("This does not
  // look like a tar archive"), so extract with PowerShell's native
  // Expand-Archive there instead of tar.
  const extractCode = process.platform === 'win32'
    ? await run('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${targetDir}' -Force`,
      ])
    : await run('unzip', ['-q', archivePath, '-d', targetDir]);
  if (extractCode !== 0 || !(await exists(join(targetDir, 'lib')))) {
    throw new Error(`OSCAL CLI archive extraction failed with exit code ${extractCode}`);
  }
}

export async function downloadWithRetry(url, {
  fetchImpl = fetch,
  sleep = realSleep,
  retry = DEFAULT_DOWNLOAD_RETRY,
  headers = { 'User-Agent': USER_AGENT },
  label = 'OSCAL CLI download',
} = {}) {
  const policy = { ...DEFAULT_DOWNLOAD_RETRY, ...retry };
  for (let attempt = 1; ; attempt += 1) {
    let response = null;
    let failure = null;
    try {
      response = await fetchImpl(url, {
        headers,
        signal: AbortSignal.timeout(policy.timeoutMs),
      });
    } catch (error) {
      failure = error;
    }
    if (!failure && response?.ok) return response;
    const transient = failure
      ? classifyFailure(failure) === 'transient'
      : isTransientStatus(response.status);
    if (!transient || attempt >= policy.attempts) {
      if (failure) throw failure;
      throw new Error(`${label} failed: ${response.status} ${response.statusText}`);
    }
    const waitMs = retryAfterMs(response?.headers?.get?.('retry-after'), policy.retryAfterCapMs)
      ?? backoffDelayMs(attempt, policy);
    if (response?.arrayBuffer) await response.arrayBuffer().catch(() => {});
    await sleep(waitMs);
  }
}

export async function ensureOscalCli({
  installDir = defaultInstallDir(),
  url = OSCAL_CLI_URL,
  archive = OSCAL_CLI_ARCHIVE,
  sha1 = OSCAL_CLI_SHA1,
  fetchImpl = fetch,
  sleep = realSleep,
  retry = DEFAULT_DOWNLOAD_RETRY,
  extract = extractArchive,
} = {}) {
  const libraryDir = join(installDir, 'lib');
  if (await exists(libraryDir)) return libraryDir;

  const cacheParent = dirname(installDir);
  await mkdir(cacheParent, { recursive: true });
  const stageDir = await mkdtemp(join(cacheParent, '.oscal-cli-stage-'));
  let promoted = false;
  try {
    const response = await downloadWithRetry(url, { fetchImpl, sleep, retry });
    const archivePath = join(stageDir, archive);
    await writeFile(archivePath, Buffer.from(await response.arrayBuffer()));
    const actualHash = createHash('sha1')
      .update(await readFile(archivePath))
      .digest('hex');
    if (actualHash !== sha1) {
      throw new Error(`OSCAL CLI checksum mismatch: expected ${sha1}, got ${actualHash}`);
    }
    await extract(archivePath, stageDir);
    if (!(await exists(join(stageDir, 'lib')))) {
      throw new Error('OSCAL CLI archive extraction did not produce a lib directory');
    }
    try {
      await rm(installDir, { recursive: true, force: true });
      await rename(stageDir, installDir);
      promoted = true;
    } catch (error) {
      if (!(await exists(libraryDir))) throw error;
    }
  } finally {
    if (!promoted) await rm(stageDir, { recursive: true, force: true });
  }
  return libraryDir;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const libraryDir = await ensureOscalCli();
  process.exitCode = await run('java', [
    '-Dsun.stdout.encoding=UTF-8',
    '-Dsun.stderr.encoding=UTF-8',
    '-classpath',
    join(libraryDir, '*'),
    'gov.nist.secauto.oscal.tools.cli.core.CLI',
    ...process.argv.slice(2),
  ]);
}

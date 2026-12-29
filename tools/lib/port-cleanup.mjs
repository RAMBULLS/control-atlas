import { execFileSync } from 'node:child_process';
import { readFileSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const checkoutRoot = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));

function positiveInteger(value, maximum = Number.MAX_SAFE_INTEGER) {
  return /^\d+$/.test(value ?? '') && Number.isSafeInteger(Number(value)) &&
    Number(value) > 0 && Number(value) <= maximum;
}

export function parseArguments(args) {
  const result = { dryRun: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--dry-run' && !result.dryRun) {
      result.dryRun = true;
    } else if ((argument === '--pid' || argument === '--port') &&
        result[argument.slice(2)] === undefined && args[index + 1] !== undefined) {
      result[argument.slice(2)] = args[++index];
    } else {
      throw new Error('Use --pid <server PID> --port <TCP port> [--dry-run].');
    }
  }
  if (!positiveInteger(result.pid, 4_294_967_295) || !positiveInteger(result.port, 65_535)) {
    throw new Error('An explicit positive server PID and TCP port from 1 to 65535 are required.');
  }
  return { ...result, pid: Number(result.pid), port: Number(result.port) };
}

function normalizePath(value, platform) {
  const implementation = platform === 'win32' ? path.win32 : path.posix;
  let normalized = implementation.normalize(value);
  const rootLength = implementation.parse(normalized).root.length;
  while (normalized.length > rootLength && /[\\/]$/.test(normalized)) {
    normalized = normalized.slice(0, -1);
  }
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function splitInvocation(command) {
  // Accept a direct Node invocation. Refuse escaped/ambiguous shell forms.
  const words = [];
  const expression = /"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s"']+)/gy;
  let index = 0;
  while (index < command.length) {
    while (/\s/.test(command[index] ?? '') && index < command.length) index += 1;
    if (index === command.length) break;
    expression.lastIndex = index;
    const match = expression.exec(command);
    if (!match) return [];
    words.push(match[1] ?? match[2] ?? match[3]);
    index = expression.lastIndex;
    if (index < command.length && !/\s/.test(command[index])) return [];
  }
  return words;
}

export function darwinExecutableFromLsof(output, canonicalize = realpathSync) {
  const candidates = [...new Set(output.split('\n')
    .filter(line => line.startsWith('n') && path.posix.isAbsolute(line.slice(1)) &&
      path.posix.basename(line.slice(1)) === 'node')
    .map(line => canonicalize(line.slice(1))))];
  if (candidates.length !== 1 || path.posix.basename(candidates[0]) !== 'node') {
    throw new Error('Could not establish one exact Node executable. Nothing was stopped.');
  }
  return candidates[0];
}

function darwinInvocation(snapshot, root) {
  const executable = snapshot.executable;
  if (!path.posix.isAbsolute(executable ?? '')) return [];
  const expectedScript = path.posix.resolve(root, 'tools', 'serve-static-site.mjs');
  // macOS ps flattens argv and omits quoting. Compare only complete known
  // invocations. Splitting this output would misread checkout paths with spaces.
  for (const script of [expectedScript, './tools/serve-static-site.mjs', 'tools/serve-static-site.mjs']) {
    for (const executableArgument of [executable, 'node']) {
      for (const extra of ['', ' --http2']) {
        if (snapshot.commandLine === `${executableArgument} ${script}${extra}`) {
          return [executableArgument, script, ...(extra ? ['--http2'] : [])];
        }
      }
    }
  }
  return [];
}

export function validateOwnership(snapshot, request, root, platform = process.platform) {
  if (!snapshot || snapshot.pid !== request.pid || snapshot.port !== request.port ||
      !snapshot.startedAt || !Array.isArray(snapshot.listenerPids) ||
      snapshot.listenerPids.length === 0 || snapshot.listenerPids.some(pid => pid !== request.pid)) {
    throw new Error('The selected PID is not the sole listener on the selected port. Nothing was stopped.');
  }
  const implementation = platform === 'win32' ? path.win32 : path.posix;
  const executable = snapshot.executable ?? '';
  if (!(platform === 'linux' ? /^(?:node|nodejs)$/ : /^node(?:\.exe)?$/i).test(implementation.basename(executable))) {
    throw new Error('The selected listener is not the expected Node server. Nothing was stopped.');
  }
  const argumentsList = platform === 'darwin' ? darwinInvocation(snapshot, root) :
    snapshot.arguments ?? splitInvocation(snapshot.commandLine ?? '');
  if (argumentsList.length < 2 || argumentsList.length > 3 ||
      (argumentsList.length === 3 && argumentsList[2] !== '--http2')) {
    throw new Error('The server invocation is ambiguous. Nothing was stopped.');
  }
  const executableArgument = argumentsList[0];
  if (normalizePath(executableArgument, platform) !== normalizePath(executable, platform) &&
      !/^node(?:\.exe)?$/i.test(executableArgument)) {
    throw new Error('The server executable identity does not match. Nothing was stopped.');
  }
  const scriptArgument = argumentsList[1];
  // Windows CIM cannot establish a process cwd. Only an absolute entrypoint
  // identifies the checkout there. POSIX also verifies the actual process cwd.
  if (platform === 'win32' && !implementation.isAbsolute(scriptArgument)) {
    throw new Error('Start the server using its absolute script path before requesting cleanup. Nothing was stopped.');
  }
  if (platform !== 'win32' && (!implementation.isAbsolute(snapshot.cwd ?? '') ||
      normalizePath(snapshot.cwd, platform) !== normalizePath(root, platform))) {
    throw new Error('The server belongs to another checkout. Nothing was stopped.');
  }
  const actualScript = implementation.resolve(snapshot.cwd ?? root, scriptArgument);
  const expectedScript = implementation.resolve(root, 'tools', 'serve-static-site.mjs');
  if (normalizePath(actualScript, platform) !== normalizePath(expectedScript, platform)) {
    throw new Error('The server belongs to another checkout. Nothing was stopped.');
  }
  return snapshot;
}

function commandOutput(executable, args) {
  try {
    return execFileSync(executable, args, {
      encoding: 'utf8', timeout: 10_000, windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024,
    }).trim();
  } catch {
    throw new Error('Could not verify the selected listener and process identity. Nothing was stopped.');
  }
}

export function inspectListener(request, root = checkoutRoot, platform = process.platform) {
  if (!Number.isSafeInteger(request.pid) || request.pid <= 0 ||
      !Number.isInteger(request.port) || request.port <= 0 || request.port > 65_535) {
    throw new Error('An explicit valid server PID and TCP port are required.');
  }
  if (platform === 'win32') {
    const output = commandOutput('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      $listeners = @(Get-NetTCPConnection -State Listen -LocalPort ${request.port} -ErrorAction SilentlyContinue)
      $listenerPids = @($listeners | ForEach-Object { [int]$_.OwningProcess } | Sort-Object -Unique)
      if ($listenerPids.Count -ne 1 -or $listenerPids[0] -ne ${request.pid}) { throw 'Listener mismatch' }
      $selectedProcess = Get-CimInstance Win32_Process -Filter 'ProcessId = ${request.pid}'
      if (!$selectedProcess -or !$listeners.Count) { throw 'Listener unavailable' }
      [pscustomobject]@{
        pid = [int]$selectedProcess.ProcessId
        port = ${request.port}
        listenerPids = $listenerPids
        executable = $selectedProcess.ExecutablePath
        commandLine = $selectedProcess.CommandLine
        startedAt = $selectedProcess.CreationDate.ToUniversalTime().ToString('o')
      } | ConvertTo-Json -Compress
    `]);
    let snapshot;
    try { snapshot = JSON.parse(output); } catch {
      throw new Error('Could not read the selected process identity. Nothing was stopped.');
    }
    // Check the actual file as well as its spelling. Reject missing scripts
    // and junctions pointing out of the checkout, without printing either path.
    const args = splitInvocation(snapshot.commandLine ?? '');
    if (!path.win32.isAbsolute(args[1] ?? '')) throw new Error('Expected an absolute server entrypoint.');
    try {
      if (normalizePath(realpathSync(args[1]), platform) !==
          normalizePath(path.resolve(root, 'tools', 'serve-static-site.mjs'), platform)) throw new Error();
    } catch {
      throw new Error('Could not confirm the checkout entrypoint. Nothing was stopped.');
    }
    return validateOwnership(snapshot, request, root, platform);
  }
  const listeners = commandOutput('lsof', ['-nP', `-iTCP:${request.port}`, '-sTCP:LISTEN', '-Fp']);
  const listenerPids = [...new Set(listeners.split('\n').filter(line => /^p\d+$/.test(line))
    .map(line => Number(line.slice(1))))];
  if (listenerPids.length !== 1 || listenerPids[0] !== request.pid) {
    throw new Error('The selected PID is not the sole listener on the selected port. Nothing was stopped.');
  }
  let snapshot;
  try {
    if (platform === 'linux') {
      const prefix = `/proc/${request.pid}`;
      const stat = readFileSync(`${prefix}/stat`, 'utf8');
      snapshot = {
        executable: readlinkSync(`${prefix}/exe`), cwd: realpathSync(`${prefix}/cwd`),
        arguments: readFileSync(`${prefix}/cmdline`, 'utf8').split('\0').filter(Boolean),
        startedAt: stat.slice(stat.lastIndexOf(') ') + 2).split(' ')[19],
      };
    } else if (platform === 'darwin') {
      const cwdRecord = commandOutput('lsof', ['-a', '-p', String(request.pid), '-d', 'cwd', '-Fn']);
      const cwdRecords = cwdRecord.split('\n').filter(line => line.startsWith('n'));
      if (cwdRecords.length !== 1) throw new Error('Ambiguous cwd');
      const executableRecords = commandOutput('lsof', ['-a', '-p', String(request.pid), '-d', 'txt', '-Fn']);
      snapshot = {
        executable: darwinExecutableFromLsof(executableRecords),
        cwd: realpathSync(cwdRecords[0].slice(1)),
        commandLine: commandOutput('ps', ['-p', String(request.pid), '-o', 'command=']),
        startedAt: commandOutput('ps', ['-p', String(request.pid), '-o', 'lstart=']),
      };
    } else {
      throw new Error('Unsupported platform');
    }
  } catch {
    throw new Error('Could not establish checkout and process identity. Nothing was stopped.');
  }
  return validateOwnership({ ...snapshot, ...request, listenerPids }, request, root, platform);
}

export function stopOwnedListener(request, {
  root = checkoutRoot, platform = process.platform,
  inspect = inspectListener, signal = (pid) => process.kill(pid, 'SIGTERM'),
} = {}) {
  if (request.pid === process.pid || request.pid <= 1) {
    throw new Error('Refusing to stop the cleanup process or a system process.');
  }
  const first = validateOwnership(inspect(request, root, platform), request, root, platform);
  const latest = validateOwnership(inspect(request, root, platform), request, root, platform);
  if (first.startedAt !== latest.startedAt ||
      JSON.stringify(first) !== JSON.stringify(latest)) {
    throw new Error('The listener changed during verification. Nothing was stopped.');
  }
  if (!request.dryRun) signal(request.pid);
  return `${request.dryRun ? 'Verified' : 'Sent SIGTERM to'} server PID ${request.pid} on port ${request.port}.`;
}

export function main(args = process.argv.slice(2)) {
  try {
    console.log(stopOwnedListener(parseArguments(args), { root: realpathSync(checkoutRoot) }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

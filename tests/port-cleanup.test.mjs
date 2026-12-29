import assert from 'node:assert/strict';
import test from 'node:test';
import { darwinExecutableFromLsof, parseArguments, stopOwnedListener, validateOwnership } from '../tools/lib/port-cleanup.mjs';

const request = { pid: 4123, port: 4317, dryRun: false };
const root = 'C:\\work\\Control Atlas';
const snapshot = {
  pid: 4123, port: 4317, listenerPids: [4123], startedAt: '2026-12-26T00:00:00.000Z',
  executable: 'C:\\Program Files\\nodejs\\node.exe',
  commandLine: '"C:\\Program Files\\nodejs\\node.exe" "C:\\work\\Control Atlas\\tools\\serve-static-site.mjs"',
};
function execute(snapshots, selected = request) {
  const signals = [];
  const result = () => stopOwnedListener(selected, {
    root, platform: 'win32', inspect: () => structuredClone(snapshots.shift()),
    signal: (pid) => signals.push(pid),
  });
  return { result, signals };
}

test('cleanup requires an explicit valid PID and one exact port', () => {
  assert.deepEqual(parseArguments(['--pid', '4123', '--port', '4317']), request);
  assert.deepEqual(parseArguments(['--port', '4317', '--dry-run', '--pid', '4123']),
    { ...request, dryRun: true });
  for (const args of [[], ['--pid', '4123'], ['--port', '4317'],
    ['--pid', '0', '--port', '4317'], ['--pid', '-1', '--port', '4317'],
    ['--pid', '4123', '--port', '65536'], ['--pid', '4123', '--port', '0'],
    ['--pid', '4e3', '--port', '4317'], ['--pid', '4123', '--port', '4317', '--all'],
    ['--pid', '4123', '--port', '4317', '--port', '4317']]) {
    assert.throws(() => parseArguments(args));
  }
});

test('verified explicit listener receives exactly one ordinary termination signal', () => {
  const run = execute([snapshot, snapshot]);
  assert.match(run.result(), /Sent SIGTERM to server PID 4123 on port 4317/);
  assert.deepEqual(run.signals, [4123]);
});

test('dry run verifies identity and sends no signal', () => {
  const run = execute([snapshot, snapshot], { ...request, dryRun: true });
  assert.match(run.result(), /Verified server PID/);
  assert.deepEqual(run.signals, []);
});

test('every ownership mismatch refuses termination without exposing command lines', () => {
  const changes = [
    { pid: 4124 }, { port: 3000 }, { listenerPids: [] },
    { listenerPids: [4123, 4124] }, { listenerPids: [4124] },
    { startedAt: '' }, { executable: 'C:\\Programs\\other.exe' },
    { commandLine: 'node ./tools/serve-static-site.mjs' },
    { commandLine: 'node C:\\another-checkout\\tools\\serve-static-site.mjs' },
    { commandLine: 'node "C:\\work\\Control Atlas\\tools\\serve-static-site.mjs.bak"' },
    { commandLine: 'node --eval "runServer()"' },
    { commandLine: 'node "C:\\work\\Control Atlas\\tools\\serve-static-site.mjs" --unexpected=private-fixture' },
    { commandLine: 'other.exe "C:\\work\\Control Atlas\\tools\\serve-static-site.mjs"' },
  ];
  for (const change of changes) {
    const run = execute([{ ...snapshot, ...change }, snapshot]);
    assert.throws(run.result, (error) => !error.message.includes('private-fixture'));
    assert.deepEqual(run.signals, []);
  }
});

test('a PID reused during verification cannot receive a signal', () => {
  const run = execute([snapshot, { ...snapshot, startedAt: '2026-12-27T00:00:00.000Z' }]);
  assert.throws(run.result, /changed during verification/);
  assert.deepEqual(run.signals, []);
});

test('a listener or command change during verification cannot receive a signal', () => {
  for (const change of [{ listenerPids: [4124] },
    { commandLine: `${snapshot.commandLine} --http2` }]) {
    const run = execute([snapshot, { ...snapshot, ...change }]);
    assert.throws(run.result);
    assert.deepEqual(run.signals, []);
  }
});

test('Windows accepts a case-insensitive exact absolute checkout path', () => {
  assert.equal(validateOwnership({ ...snapshot,
    commandLine: 'node "c:\\WORK\\control atlas\\tools\\serve-static-site.mjs" --http2',
  }, request, root, 'win32').pid, request.pid);
});

test('POSIX verifies the actual process cwd as well as the direct Node entrypoint', () => {
  const posix = {
    ...snapshot, executable: '/usr/bin/node', cwd: '/work/control-atlas',
    arguments: ['/usr/bin/node', './tools/serve-static-site.mjs'],
  };
  assert.equal(validateOwnership(posix, request, '/work/control-atlas', 'linux').pid, request.pid);
  assert.equal(validateOwnership(posix, request, '/work/control-atlas/', 'linux').pid, request.pid);
  for (const change of [
    { cwd: '' },
    { cwd: '/work/control-atlas-copy' },
    { arguments: ['/usr/bin/node', '/work/another/tools/serve-static-site.mjs'] },
    { arguments: ['/usr/bin/node', './tools/serve-static-site.mjs', '--unexpected'] },
  ]) {
    assert.throws(() => validateOwnership({ ...posix, ...change }, request, '/work/control-atlas', 'linux'));
  }
});

test('cleanup refuses system PIDs and its own process before inspection', () => {
  for (const pid of [1, process.pid]) {
    const run = execute([], { ...request, pid });
    assert.throws(run.result);
    assert.deepEqual(run.signals, []);
  }
});

test('macOS accepts only complete known flattened invocations with spaced paths', () => {
  const macRoot = '/work/Control Atlas';
  const executable = '/Applications/Node Runtime/bin/node';
  const script = `${macRoot}/tools/serve-static-site.mjs`;
  const mac = { ...snapshot, executable, cwd: macRoot };
  for (const commandLine of [`${executable} ${script}`, `${executable} ${script} --http2`,
    `node ${script}`, 'node ./tools/serve-static-site.mjs', `${executable} tools/serve-static-site.mjs`]) {
    assert.equal(validateOwnership({ ...mac, commandLine }, request, macRoot, 'darwin').pid, request.pid);
  }
  for (const commandLine of [`${executable} ${script} --unknown`, `${executable} ${script}.bak`,
    `${executable} ${script} --http2 --unknown`, `${executable} /other/Control Atlas/tools/serve-static-site.mjs`,
    `/other/bin/node ${script}`, `${executable}  ${script}`, `"${executable}" "${script}"`]) {
    assert.throws(() => validateOwnership({ ...mac, commandLine }, request, macRoot, 'darwin'));
  }
  assert.throws(() => validateOwnership({ ...mac, commandLine: `${executable} ${script}`,
    cwd: '/other/Control Atlas' }, request, macRoot, 'darwin'));
});

test('macOS executable identity comes from one exact lsof text mapping', () => {
  const identity = value => value;
  const records = 'p4123\nftxt\nn/Applications/Node Runtime/bin/node\nftxt\nn/usr/lib/dyld\n';
  assert.equal(darwinExecutableFromLsof(records, identity), '/Applications/Node Runtime/bin/node');
  for (const output of ['p4123\nnnode\n', 'p4123\nn/usr/lib/dyld\n',
    `${records}n/other/bin/node\n`,
    'p4123\nn/tmp/node-copy\n']) {
    assert.throws(() => darwinExecutableFromLsof(output, identity));
  }
});

test('macOS rechecks executable identity before sending a signal', () => {
  const macRoot = '/work/Control Atlas';
  const first = { ...snapshot, executable: '/usr/local/bin/node', cwd: macRoot,
    commandLine: 'node ./tools/serve-static-site.mjs' };
  const snapshots = [first, { ...first, executable: '/other/bin/node' }];
  const signals = [];
  assert.throws(() => stopOwnedListener(request, {
    root: macRoot, platform: 'darwin', inspect: () => snapshots.shift(),
    signal: pid => signals.push(pid),
  }), /changed during verification/);
  assert.deepEqual(signals, []);
});

test('inspection failures cannot result in termination', () => {
  let signals = 0;
  assert.throws(() => stopOwnedListener(request, {
    inspect() { throw new Error('unavailable'); }, signal() { signals += 1; },
  }));
  assert.equal(signals, 0);
});

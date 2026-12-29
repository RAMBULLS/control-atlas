import assert from 'node:assert/strict';
import test from 'node:test';
import { basename, dirname, posix, win32, join } from 'node:path';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { isHostedRunner, isHostedRunnerContainer, requireHostedLocation, requireValidationLocation, verifyHostedCheckout, verifyRemoteHostedRunner } from '../tools/validation-location.mjs';
import { measureOutput, assertRenderedCaseCount, assertCapacity, assertGrowth, assertLocalExpansion, incrementalOutputPaths, generationOutputPaths, sourceInputIdentity, localDependencyVersions, boundedDependencyImports, boundedLocalCommands, fingerprintProofInputs, runLocalSemantic, semanticInputBatches } from '../tools/run-local-validation.mjs';
import { verifySourceBranch } from '../tools/local-source-hygiene.mjs';

const sha = 'a'.repeat(40);
const repo = fileURLToPath(new URL('../', import.meta.url));
const hosted = {
  GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_NAME: 'GitHub Actions 123',
  ImageOS: 'ubuntu24', GITHUB_RUN_ID: '123', GITHUB_SHA: sha,
  GITHUB_REPOSITORY: 'RAMBULLS/control-atlas', RUNNER_TOOL_CACHE: '/opt/hostedtoolcache', GITHUB_RUN_ATTEMPT: '1',
};
const options = { realpath: (path) => posix.resolve(path), executable: '/opt/hostedtoolcache/node/bin/node', platform: 'linux' };

test('equivalent selected checks execute once with their existing widest budget', () => {
  const file = 'tests/verify-affected.test.mjs';
  const step = { id: 'changed-node-tests', command: ['node', '--test', file], expectedTests: 1, workers: 1, budgetSeconds: 10 };
  const plan = { blocked: false, paths: [], changeMap: {}, steps: [step] };
  const scripts = { 'test:ci-contracts': `node --test ${file}` };
  const selected = boundedLocalCommands(plan, scripts).commands.filter(command => command.args.at(-1) === file);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].budgetSeconds, 30);
  assert.equal(selected[0].workers, 1);
  for (const override of [{ budgetSeconds: 121 }, { expectedTests: 51 }]) {
    const large = { ...step, id: 'targeted', ...override };
    const selected = boundedLocalCommands({ ...plan, steps: [large] }, scripts);
    assert.equal(selected.pending.length, 0);
    assert.ok(selected.commands.every(command => command.workers === 1));
  }
  const boundary = { ...step, expectedTests: 50, budgetSeconds: 120 };
  assert.equal(boundedLocalCommands({ ...plan, steps: [boundary] }, scripts).pending.length, 0);
  for (const override of [{ budgetSeconds: 0 }, { expectedTests: NaN }, { expectedTests: -1 }]) {
    assert.throws(() => boundedLocalCommands({ ...plan, steps: [{ ...step, ...override }] }, scripts), /Invalid iteration/);
  }
});

test('local wrapper rejects stale capacity, unsupported expansions and exceeded output/temporary limits', () => {
  const decision = { ExpectedOutputBytes: 8, ExpectedTemporaryBytes: 8, ReserveBytes: 100 };
  assertCapacity(decision, 108);
  assert.throws(() => assertCapacity(decision, 107), /pre-launch capacity/);
  assert.throws(() => assertCapacity(decision, NaN), /Invalid measured/);
  for (const value of [undefined, NaN, Infinity, -1, '100']) {
    assert.throws(() => assertGrowth(decision, value, 120, 104), /Invalid measured/);
    assert.throws(() => assertGrowth({...decision, ExpectedTemporaryBytes:value}, 0, 120, 104), /Invalid measured/);
  }
  assertGrowth(decision, 8, 120, 104);
  assert.throws(() => assertGrowth(decision, 9, 120, 104), /limit exceeded/);
  assert.throws(() => assertGrowth(decision, 0, 120, 103), /limit exceeded/);
  assert.throws(() => assertGrowth(decision, 0, 120, 99), /limit exceeded/);
  assertLocalExpansion('build:site');
  assert.throws(() => assertLocalExpansion('test:e2e:run'), /does not support/);
  assert.throws(() => assertLocalExpansion('setup:data-python'), /does not support/);
});

test('local and fabricated CI flags never authorize heavy work', () => {
  for (const env of [{}, { CI: 'true' }, { GITHUB_ACTIONS: 'true' },
    { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' }]) {
    assert.equal(isHostedRunner(env, options), false);
    assert.throws(() => requireValidationLocation({ ...options, env }), /GitHub-hosted/);
  }
});

test('hosted image identity also requires a runtime inside its real tool cache', () => {
  assert.equal(isHostedRunner(hosted, options), true);
  assert.equal(isHostedRunner(hosted, { ...options, executable: '/local/node' }), false);
  assert.equal(isHostedRunner({ ...hosted, RUNNER_ENVIRONMENT: 'self-hosted' }, options), false);
  assert.equal(isHostedRunner({ ...hosted, RUNNER_TOOL_CACHE: '/caller-selected/cache' },
    { ...options, executable: '/caller-selected/cache/node' }), false);
  assert.equal(isHostedRunner({ ...hosted, RUNNER_TOOL_CACHE: undefined },
    { ...options, realpath: () => { throw new Error('missing cache'); } }), false);
});

test('hosted image names and runtime containment follow the actual runner platform', () => {
  for (const ImageOS of ['ubuntu24', 'ubuntu26']) {
    assert.equal(isHostedRunner({ ...hosted, ImageOS }, options), true);
  }
  for (const ImageOS of ['win25', 'windows2025', 'ubuntu', 'ubuntuinvalid', 'ubuntu24invalid']) {
    assert.equal(isHostedRunner({ ...hosted, ImageOS }, options), false);
  }
  const windows = { ...hosted, RUNNER_TOOL_CACHE: 'C:\\hostedtoolcache\\windows' };
  const windowsOptions = { platform: 'win32', realpath: (path) => win32.resolve(path),
    executable: 'C:\\hostedtoolcache\\windows\\node\\22\\x64\\node.exe' };
  for (const ImageOS of ['win22', 'win25', 'win25-vs2026']) {
    assert.equal(isHostedRunner({ ...windows, ImageOS }, windowsOptions), true);
  }
  for (const ImageOS of ['ubuntu24', 'windows2025', 'win', 'wininvalid', 'win25invalid']) {
    assert.equal(isHostedRunner({ ...windows, ImageOS }, windowsOptions), false);
  }
  assert.equal(isHostedRunner({ ...windows, ImageOS: 'win25' }, {
    ...windowsOptions, executable: 'C:\\hostedtoolcache\\windows-other\\node.exe',
  }), false);
  assert.equal(isHostedRunner({ ...windows, ImageOS: 'win25' }, {
    ...windowsOptions, executable: 'D:\\hostedtoolcache\\windows\\node.exe',
  }), false);
  assert.equal(isHostedRunner({ ...windows, ImageOS: 'win25', RUNNER_ENVIRONMENT: 'self-hosted' }, windowsOptions), false);
});

test('a hosted container job is recognized only by its mounted tool cache and runtime', () => {
  const container = { ...hosted, ImageOS: undefined, RUNNER_TOOL_CACHE: '/__t' };
  const inside = { ...options, executable: '/__t/node/22.0.0/x64/bin/node' };
  assert.equal(isHostedRunnerContainer(container, inside), true);
  assert.equal(isHostedRunner(container, inside), false, 'the sync hosted check stays image-bound');
  assert.throws(() => requireValidationLocation({ ...inside, env: container }), /GitHub-hosted/);
  assert.equal(isHostedRunnerContainer(container, { ...inside, executable: '/usr/bin/node' }), false);
  assert.equal(isHostedRunnerContainer(container, { ...inside, platform: 'win32' }), false);
  assert.equal(isHostedRunnerContainer({ ...container, RUNNER_TOOL_CACHE: '/opt/hostedtoolcache' }, inside), false);
  assert.equal(isHostedRunnerContainer({ ...container, RUNNER_ENVIRONMENT: 'self-hosted' }, inside), false);
  assert.equal(isHostedRunnerContainer({ ...container, RUNNER_NAME: 'my-laptop' }, inside), false);
  assert.equal(isHostedRunnerContainer({ ...container, GITHUB_REPOSITORY: 'someone/fork' }, inside), false);
  for (const env of [{}, { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_TOOL_CACHE: '/__t' }]) {
    assert.equal(isHostedRunnerContainer(env, inside), false);
  }
});

test('hosted location always ends with the GitHub job readback, container or not', async () => {
  const job = { id: 123, runner_name: hosted.RUNNER_NAME, runner_group_name: 'GitHub Actions',
    status: 'in_progress', labels: ['ubuntu-latest'], head_sha: sha };
  const request = async () => ({ ok: true, json: async () => ({ jobs: [job] }) });
  const container = { ...hosted, ImageOS: undefined, RUNNER_TOOL_CACHE: '/__t' };
  const inside = { ...options, executable: '/__t/node/22.0.0/x64/bin/node', sleep: async () => {} };
  const admitted = await requireHostedLocation({ ...inside, env: container, request });
  assert.equal(admitted.location, 'github-hosted-container');
  assert.equal(admitted.job.id, 123);
  await assert.rejects(requireHostedLocation({ ...inside, env: container,
    request: async () => ({ ok: true, json: async () => ({ jobs: [] }) }) }), /absent or ambiguous/);
  await assert.rejects(requireHostedLocation({ ...inside, env: container,
    request: async () => ({ ok: true, json: async () => ({ jobs: [{ ...job, runner_group_name: 'self-hosted' }] }) }) }),
  /absent or ambiguous/);
  const direct = await requireHostedLocation({ ...options, env: hosted, request });
  assert.equal(direct.location, 'github-hosted');
  assert.equal(direct.job.id, 123);
  await assert.rejects(requireHostedLocation({ ...options, env: {} }), /GitHub-hosted/);
});

test('hosted acceptance requires current GitHub job and runner readback', async () => {
  const job = { id: 123, runner_name: hosted.RUNNER_NAME, runner_group_name: 'GitHub Actions',
    status: 'in_progress', labels: ['ubuntu-latest'], head_sha: sha };
  const request = async () => ({ ok: true, json: async () => ({ jobs: [job] }) });
  assert.equal((await verifyRemoteHostedRunner(hosted, { request })).id, 123);
  for (const jobs of [[], [{ ...job, runner_name: 'other' }], [{ ...job, status: 'completed' }],
    [{ ...job, runner_group_name: 'self-hosted' }], [{ ...job, head_sha: 'b'.repeat(40) }], [job, job]]) {
    await assert.rejects(verifyRemoteHostedRunner(hosted, {
      request: async () => ({ ok: true, json: async () => ({ jobs }) }), sleep: async () => {},
    }), /absent or ambiguous/);
  }
  await assert.rejects(verifyRemoteHostedRunner(hosted, {
    request: async () => ({ ok: false, status: 500 }),
  }), /readback failed/);
  const merged = { ...hosted, GITHUB_SHA: 'b'.repeat(40), ATLAS_RUNNER_HEAD_SHA: sha };
  await assert.rejects(verifyRemoteHostedRunner(merged, { request }), /same commit/);
  const pr = { ...merged, GITHUB_EVENT_NAME: 'pull_request' };
  const git = args => {
    assert.deepEqual(args, ['cat-file', 'commit', merged.GITHUB_SHA]);
    return `tree ${'1'.repeat(40)}\nparent ${'2'.repeat(40)}\nparent ${sha}\n\nfixture`;
  };
  assert.equal((await verifyRemoteHostedRunner(pr, { request, git })).sha, sha);
  await assert.rejects(verifyRemoteHostedRunner(pr, {
    request, git: () => `parent ${sha}\nparent ${'c'.repeat(40)}\n\nparent ${sha}`,
  }), /second parent/);
});

test('fresh checkout is bound to the exact workflow SHA', () => {
  const clean = args => args[0] === 'rev-parse' ? sha : '';
  assert.equal(verifyHostedCheckout({ ...options, env: hosted, git: clean }).sha, sha);
  for (const dirty of [' M package.json', '?? untracked.txt', 'M  tools/verify-affected.mjs']) {
    assert.throws(() => verifyHostedCheckout({ ...options, env: hosted, git: args => args[0] === 'rev-parse' ? sha : dirty }), /clean checkout/);
  }
  assert.throws(() => verifyHostedCheckout({ ...options, env: hosted, git: () => 'b'.repeat(40) }), /does not match/);
  assert.throws(() => verifyHostedCheckout({ ...options, env: {} }), /GitHub-hosted/);
});

test('hosted runner readback recovers a delayed inventory without admitting unverified work', async () => {
  const job = { id: 123, runner_name: hosted.RUNNER_NAME, runner_group_name: 'GitHub Actions',
    status: 'in_progress', labels: ['windows-latest'], head_sha: sha };
  let calls = 0;
  const waits = [];
  const result = await verifyRemoteHostedRunner(hosted, {
    request: async () => ({ ok: true, json: async () => ({ jobs: ++calls === 3 ? [job] : [] }) }),
    sleep: async (ms) => { waits.push(ms); },
  });
  assert.equal(result.id, job.id);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [1000, 2000]);
});

test('hosted runner readback stops after three missing inventories and rejects ambiguous identity immediately', async () => {
  let calls = 0;
  await assert.rejects(verifyRemoteHostedRunner(hosted, {
    request: async () => { calls += 1; return { ok: true, json: async () => ({ jobs: [] }) }; },
    sleep: async () => {},
  }), /absent or ambiguous/);
  assert.equal(calls, 3);
  const job = { id: 123, runner_name: hosted.RUNNER_NAME, runner_group_name: 'GitHub Actions',
    status: 'in_progress', labels: ['ubuntu-latest'], head_sha: sha };
  for (const jobs of [[job, job], [{ ...job, status: 'completed' }],
    [{ ...job, head_sha: 'b'.repeat(40) }], [{ ...job, runner_group_name: 'self-hosted' }]]) {
    let attempts = 0;
    await assert.rejects(verifyRemoteHostedRunner(hosted, {
      request: async () => { attempts += 1; return { ok: true, json: async () => ({ jobs }) }; },
      sleep: async () => { assert.fail('An invalid identity must not be retried'); },
    }), /absent or ambiguous/);
    assert.equal(attempts, 1);
  }
});

test('source hygiene keeps local main denied and admits ordinary task branches', async () => {
  await verifySourceBranch('chore/hosted-main-hygiene', { env: {} });
  await assert.rejects(verifySourceBranch('main', { ...options, env: {} }), /GitHub-hosted/);
  await assert.rejects(verifySourceBranch('main', {
    ...options, env: { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' },
  }), /GitHub-hosted/);
});

test('source hygiene admits main only with exact hosted checkout and current job proof', async () => {
  const job = { id: 123, runner_name: hosted.RUNNER_NAME, runner_group_name: 'GitHub Actions',
    status: 'in_progress', labels: ['ubuntu-latest'], head_sha: sha };
  const context = { ...options, env: hosted, git: args => args[0] === 'rev-parse' ? sha : '',
    request: async () => ({ ok: true, json: async () => ({ jobs: [job] }) }), sleep: async () => {} };
  await verifySourceBranch('main', context);
  await assert.rejects(verifySourceBranch('main', { ...context, git: () => 'b'.repeat(40) }), /does not match/);
  await assert.rejects(verifySourceBranch('main', { ...context,
    request: async () => ({ ok: true, json: async () => ({ jobs: [] }) }),
  }), /absent or ambiguous/);
  await assert.rejects(verifySourceBranch('main', { ...context,
    request: async () => ({ ok: false, status: 500 }),
  }), /readback failed/);
});

test('monitored local workloads require capacity and scope without approval or expiry fields', async () => {
  const now = Date.parse('2026-10-06T12:00:00Z');
  const receipt = {
    userRequestReference: 'current explicit user request', tasks: ['build:data'],
    outputPath: '/checkout', temporaryPath: '/checkout/.agent-local/tmp',
    expectedSeconds: 30, checkCount: 1,
    issuedAt: '2026-10-06T11:59:00Z', expiresAt: '2026-10-06T12:04:00Z',
    decision: { Allowed: true, Workload: 'Heavy', ExplicitLocalRequestRecorded: true,
      Path: '/checkout', ExpectedOutputBytes: 0, ExpectedTemporaryBytes: 0,
      ReserveBytes: 1024 ** 3, FreeBytes: 2 * 1024 ** 3 },
  };
  const local = { ...options, root: '/checkout', now,
    env: { npm_lifecycle_event: 'prebuild:data', ATLAS_LOCAL_PREFLIGHT: 'approved-receipt.json', ATLAS_LOCAL_MONITOR_PID: '123' },
    readFile: () => JSON.stringify(receipt) };
  assert.equal(requireValidationLocation(local).location, 'monitored-local');
  await assert.rejects(requireHostedLocation(local), /Hosted acceptance requires/);
  const automatic = { ...receipt, userRequestReference: undefined, issuedAt: undefined, expiresAt: undefined, decision: { ...receipt.decision, Allowed: undefined, ExplicitLocalRequestRecorded: undefined } };
  assert.equal(requireValidationLocation({...local, readFile:()=>JSON.stringify(automatic)}).location, 'monitored-local');
  for (const changed of [
    { ...receipt, tasks: ['test'] },
    { ...receipt, decision: { ...receipt.decision, Allowed: false } },
    { ...receipt, decision: { ...receipt.decision, FreeBytes: Infinity } },
    { ...receipt, decision: { ...receipt.decision, ReserveBytes: NaN } },
    { ...receipt, decision: { ...receipt.decision, ReserveBytes: '1073741824' } },
    { ...receipt, decision: { ...receipt.decision, ExpectedOutputBytes: -1 } },
    { ...receipt, decision: { ...receipt.decision, Path: undefined } },
    { ...receipt, expectedSeconds: -1 },
    { ...receipt, outputPath: undefined },
    { ...receipt, temporaryPath: undefined },
    { ...receipt, temporaryPath: '/outside' },
    { ...receipt, decision: { ...receipt.decision, Path: '/other' } },
    { ...receipt, decision: { ...receipt.decision, FreeBytes: 1 } },
    { ...receipt, outputPath: '/other/output' },
    { ...receipt, expectedSeconds: undefined },
    { ...receipt, checkCount: undefined },
  ]) assert.throws(() => requireValidationLocation({ ...local, readFile: () => JSON.stringify(changed) }), /resource plan/);
  for (const pid of [undefined, '0', '0x10', '1e2', ' 123 '])
    assert.throws(() => requireValidationLocation({ ...local, env: { ...local.env, ATLAS_LOCAL_MONITOR_PID: pid } }), /resource plan/);
});


test('incremental local proof monitors only producer-owned outputs and rejects escaping temporary paths', () => {
  const root = process.cwd();
  const paths = incrementalOutputPaths(root, `${root}/artifacts/local-validation`);
  assert.equal(paths.length, 3);
  assert.ok(paths.every(path => !path.includes('node_modules')));
  assert.ok(paths.some(path => path.endsWith('dist')));
  assert.throws(() => incrementalOutputPaths(root, `${root}/../outside`), /inside checkout/);
  assert.throws(() => incrementalOutputPaths(root, root), /inside checkout/);
});

test('ordinary focused verification has local identity without approval or expiry', async () => {
  for (const task of ['lint', 'lint:automation', 'test:affected:graph', 'test:source-refresh', 'test:ingestion', 'verify:site-artifact', 'verify:lockfile']) {
    const env = {npm_lifecycle_event: `pre${task}`};
    assert.deepEqual(requireValidationLocation({env}), {location: 'local', hostedAcceptance: false});
    await assert.rejects(requireHostedLocation({env}), /Hosted acceptance requires/);
  }
});

test('affected local plan is supported without authorizing other heavy lifecycle tasks', () => {
  assert.equal(requireValidationLocation({ env: { npm_lifecycle_event: 'preverify:affected' } }).location, 'local');
  assert.equal(JSON.parse(readFileSync('package.json', 'utf8')).scripts['preverify:affected'], undefined);
  for (const event of ['pretest', 'prebuild:site:incremental', 'precommit'])
    assert.throws(() => requireValidationLocation({ env: { npm_lifecycle_event: event } }), /GitHub-hosted/);
  const script = 'node --test tests/route-style-scope.test.mjs && node --test tests/route-style-scope.test.mjs';
  const result = boundedLocalCommands({ blocked: false, paths: [], steps: [], changeMap: {} }, { 'test:ci-contracts': script });
  assert.equal(result.commands.length, 2, 'the existing check runs once alongside repository hygiene');
  assert.equal(result.commands.filter(command => command.args[0] === 'tools/hygiene-check.mjs').length, 1);
  assert.equal(result.commands[0].workers, 1);
  assert.ok(result.commands[0].args.includes('--test-concurrency=1'));
  assert.throws(() => boundedLocalCommands({ blocked: true }, {}), /Unmapped/);
});


test('rendered local expansion accepts exact existing spec lists and an optional grep', () => {
  assertLocalExpansion('test:e2e:run', ['tests/e2e/navigation-fidelity.spec.mjs', '--grep', 'Forward settles']);
  assertLocalExpansion('test:e2e:run', ['tests/e2e/comparison-handoffs.spec.ts', '--grep', 'comparison']);
  assert.throws(() => assertLocalExpansion('test:e2e:run', ['tests/e2e/../comparison-handoffs.spec.ts', '--grep', 'comparison']), /does not support/);
  assert.throws(() => assertLocalExpansion('test:e2e:run', ['tests/e2e/unrelated.spec.ts', '--grep', 'comparison']), /does not support/);
  assertLocalExpansion('test:e2e:run', ['tests/e2e/navigation-fidelity.spec.mjs']);
  assertLocalExpansion('test:e2e:run', ['tests/e2e/navigation-fidelity.spec.mjs','tests/e2e/record-acceptance-actions.spec.mjs','tests/e2e/phase4-content-coherence.spec.mjs']);
  for (const args of [[], ['../outside.spec.mjs', '--grep', 'x'], ['tests/e2e/navigation-fidelity.spec.mjs', '--config', 'other'], ['tests/e2e/navigation-fidelity.spec.mjs', '--grep', '']])
    assert.throws(() => assertLocalExpansion('test:e2e:run', args), /does not support/);
});


test('the existing static loopback server is local without admitting dev compilation or builds', () => {
  assert.throws(() => requireValidationLocation({ env: { npm_lifecycle_event: 'preserve:static' } }), /GitHub-hosted/);
  assert.equal(JSON.parse(readFileSync('package.json', 'utf8')).scripts['preserve:static'], undefined);
  for (const event of ['predev:guarded', 'prebuild:site']) assert.throws(() => requireValidationLocation({ env: { npm_lifecycle_event: event } }), /GitHub-hosted/);
});


test('affected fingerprints bind intentional absence and reject paths outside the checkout', () => {
  const path = 'tests/fixtures/intentionally-absent-source.js';
  const absent = fingerprintProofInputs(process.cwd(), [path])[path];
  assert.equal(absent.disposition, 'missing');
  assert.match(absent.sha256, /^[a-f0-9]{64}$/);
  const present = fingerprintProofInputs(process.cwd(), ['package.json'])['package.json'];
  assert.equal(present.disposition, 'present');
  assert.notEqual(present.sha256, absent.sha256);
  assert.deepEqual(fingerprintProofInputs(process.cwd(), [path])[path], absent);
  assert.throws(() => fingerprintProofInputs(process.cwd(), ['../outside']), /outside checkout/);
});


test('local projection leaves full corpus regeneration explicitly pending while cheap copy contracts still run', () => {
  const result = boundedLocalCommands({ blocked: false, paths: [], changeMap: {}, steps: [
    { id: 'search-document-contracts', command: ['node', '--test', 'tests/copy-contract.test.mjs', 'tests/framework-data.test.mjs'], budgetSeconds: 60, expectedTests: 2 },
  ] }, { 'test:ci-contracts': 'node --test tests/package-scripts.test.mjs' });
  assert.ok(result.commands.some(step => step.args.includes('tests/copy-contract.test.mjs')));
  assert.ok(!result.commands.some(step => step.args.includes('tests/framework-data.test.mjs')));
  assert.deepEqual(result.pending, [{ id: 'search-document-contracts:tests/framework-data.test.mjs', command: ['node', '--test', 'tests/framework-data.test.mjs'] }]);
});


test('generate:data keeps canonical outputs bounded and rejects unexpected input changes and linked outputs', () => {
  const checkout = mkdtempSync(join(tmpdir(), 'atlas-generation-scope-'));
  try {
    execFileSync('git', ['init', '--quiet', checkout]);
    mkdirSync(join(checkout, 'data'), { recursive: true });
    const temporary = join(checkout, 'temporary');
    mkdirSync(temporary);
    writeFileSync(join(checkout, 'input.json'), '{"source":"retained"}');
    const outputs = generationOutputPaths(checkout, temporary);
    assert.ok(outputs.includes(join(checkout, 'data/source-registry.json')));
    assert.ok(outputs.includes(join(checkout, 'data/generated')));
    assert.ok(!outputs.includes(join(checkout, 'data')));
    const before = sourceInputIdentity(checkout, outputs);
    writeFileSync(join(checkout, 'data/source-registry.json'), '{"normalized":true}');
    assert.equal(sourceInputIdentity(checkout, outputs), before);
    writeFileSync(join(checkout, 'unexpected.json'), '{}');
    assert.notEqual(sourceInputIdentity(checkout, outputs), before);
    rmSync(join(checkout, 'unexpected.json'));
    mkdirSync(join(checkout, 'foreign'));
    symlinkSync(join(checkout, 'foreign'), join(checkout, 'data/generated'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => generationOutputPaths(checkout, temporary), /link/);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});

test('reused dependencies require the locked package identity and version', () => {
  const checkout = mkdtempSync(join(tmpdir(), 'atlas-dependency-proof-'));
  try {
    mkdirSync(join(checkout, 'node_modules/example'), { recursive: true });
    writeFileSync(join(checkout, 'package.json'), '{}');
    writeFileSync(join(checkout, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/example': { version: '1.0.0' } } }));
    writeFileSync(join(checkout, 'node_modules/example/package.json'), JSON.stringify({ name: 'example', version: '1.0.0' }));
    assert.deepEqual(localDependencyVersions(checkout, ['example']), [{ name: 'example', version: '1.0.0' }]);
    writeFileSync(join(checkout, 'node_modules/example/package.json'), JSON.stringify({ name: 'example', version: '2.0.0' }));
    assert.throws(() => localDependencyVersions(checkout, ['example']), /lock requires 1.0.0/);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});


test('bounded local children retain only byte-bound file imports and the fixed heap cap', () => {
  const checkout = mkdtempSync(join(tmpdir(), 'atlas-import-proof-'));
  try {
    const path = join(checkout, 'dependency.mjs');
    writeFileSync(path, 'export {};');
    const url = pathToFileURL(path).href;
    const proof = boundedDependencyImports(`--max-old-space-size=2048 --import ${url}`);
    assert.deepEqual(proof.args, ['--import', url]);
    assert.match(proof.bindings[0].sha256, /^[a-f0-9]{64}$/);
    writeFileSync(path, 'export const changed = true;');
    assert.notEqual(boundedDependencyImports(`--import ${url}`).bindings[0].sha256, proof.bindings[0].sha256);
    for (const flags of ['--require other.js', '--inspect', '--import https://example.test/module.mjs']) assert.throws(() => boundedDependencyImports(flags), /Unsupported/);
    assert.deepEqual(boundedDependencyImports(`--import ${url}`, true), []);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});


test('large targeted component suites retain their original cases in a single-worker run', () => {
  const file = 'tests/graph/destinationRendering.test.ts';
  const plan = { blocked: false, paths: [], changeMap: {}, steps: [{ id: 'native-readers', command: ['npm', 'run', 'test:affected:graph', '--', file], expectedTests: 40, budgetSeconds: 30 }] };
  const result = boundedLocalCommands(plan, {});
  const selected = result.commands.filter(step => step.id.startsWith('native-readers:'));
  assert.equal(selected.length, 1);
  assert.ok(selected[0].args.includes('--test-concurrency=1'));
  assert.ok(!selected[0].args.includes('--test-name-pattern'));
  assert.equal(selected[0].args.at(-1), file);
});


test('bounded semantic programs retain every input, imported errors and shared global conflicts', async () => {
  const files = Array.from({ length: 29 }, (_, index) => `file-${index}.ts`);
  assert.deepEqual(semanticInputBatches(files).flat(), files);
  assert.ok(semanticInputBatches(files).every(batch => batch.length <= 12));
  assert.throws(() => semanticInputBatches(files, 0), /Invalid semantic/);
  const base = join(repo, '.agent-local');
  mkdirSync(base, { recursive: true });
  const fixture = mkdtempSync(join(base, 'semantic-regression-'));
  const a = join(fixture, 'a.ts'), b = join(fixture, 'b.ts');
  const firstGlobal = join(fixture, 'global-a.ts'), secondGlobal = join(fixture, 'global-b.ts');
  try {
    writeFileSync(a, 'export const amount: number = 1;\n');
    writeFileSync(b, 'import { amount } from "./a"; export const total: string = amount;\n');
    await assert.rejects(runLocalSemantic([a, b], { batchSize: 1 }), /not assignable/);
    writeFileSync(b, 'import { amount } from "./a"; export const total: number = amount;\n');
    await runLocalSemantic([a, b], { batchSize: 1 });
    writeFileSync(firstGlobal, 'interface AtlasSemanticFixture { value: number }\n');
    writeFileSync(secondGlobal, 'interface AtlasSemanticFixture { value: string }\n');
    await assert.rejects(runLocalSemantic([firstGlobal, secondGlobal], { batchSize: 1 }), /Subsequent property declarations/);
  } finally {
    assert.ok(fixture.startsWith(base + '\\') || fixture.startsWith(base + '/'), 'Cleanup remains within the owned fixture directory');
    rmSync(fixture, { recursive: true, force: true });
  }
});


test('full graph contracts retain every original case within the same bounded local budget', () => {
  for (const { file, count, budget } of [
    { file: 'tests/federal-graph-contract.test.mjs', count: 36, budget: 15 },
    { file: 'tests/pulse.test.mjs', count: 26, budget: 10 },
  ]) {
  const result = boundedLocalCommands({ blocked: false, paths: [], changeMap: {}, steps: [
    { id: 'bounded-contract', command: ['node', '--test', '--test-concurrency=1', file], expectedTests: count, budgetSeconds: budget },
  ] }, {});
  const ts = createRequire(import.meta.url)('typescript');
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const names = [];
  const visit = node => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'test') names.push(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(names.length >= count);
  const contracts = result.commands.filter(command => command.id.startsWith('bounded-contract:'));
  assert.equal(contracts.length, names.length);
  assert.ok(result.pending.every(step => step.id === 'ci-contracts:' && step.command.length === 1 && step.command[0] === ''));
  for (const name of names) {
    assert.equal(contracts.filter(command => new RegExp(command.args[command.args.indexOf('--test-name-pattern') + 1]).test(name)).length, 1, name);
  }
  assert.ok(contracts.every(command => command.budgetSeconds === budget && command.workers === 1 && command.args.at(-1) === file));
  }
});


test('scoped diagnostics use the actual checked-JavaScript project for Playwright files', async () => {
  const folder = join(repo, 'tests', 'e2e');
  const scratch = join(repo, '.agent-local');
  mkdirSync(scratch, { recursive: true });
  const fixture = mkdtempSync(join(scratch, 'semantic-import-'));
  const dependency = join(fixture, 'adapter.mjs');
  const file = join(folder, basename(fixture) + '.mjs');
  let created = false;
  try {
    writeFileSync(file, '/** @param {string} value */\nfunction accept(value) { return value; }\nfor (const [query] of [["CA-7", false], ["A", true]]) accept(query);\nexport {};\n', { flag: 'wx' });
    created = true;
    await assert.rejects(runLocalSemantic([file]), /TS2345/);
    writeFileSync(file, '/** @param {string} value */\nfunction accept(value) { return value; }\nfor (const {query} of [{query:"CA-7", nextPage:false}, {query:"A", nextPage:true}]) accept(query);\nexport {};\n');
    await runLocalSemantic([file]);
    // A new import can bring an existing file into checkJs even if it is
    // outside the tsconfig include list. Check only reachable modules.
    writeFileSync(dependency, '/** @type {number} */\nexport const count = "wrong";\n');
    await runLocalSemantic([file]);
    writeFileSync(file, 'import { count } from "../../.agent-local/' + basename(fixture) + '/adapter.mjs";\nexport const observed = count;\n');
    await assert.rejects(runLocalSemantic([file]), /adapter\.mjs.*TS2322/);
    writeFileSync(dependency, 'export const count = 1;\n');
    // A bundler global (as in src/main.tsx) must stay in its own project.
    const app = join(fixture, 'app.ts');
    writeFileSync(join(fixture, 'value.ts'), 'export const value = 1;\n');
    writeFileSync(app, 'import { value } from "./value";\ndeclare global { interface Window { atlasMixedFixture?: number; } }\nexport const result: number = value;\n');
    await runLocalSemantic([file, app], { batchSize: 1 });
  } finally {
    assert.equal(dirname(fixture), scratch);
    rmSync(fixture, { recursive: true, force: true });
    assert.ok(file.startsWith(folder + '\\') || file.startsWith(folder + '/'), 'Cleanup stays inside the owned Playwright fixture directory');
    if (created) rmSync(file, { force: true });
  }
});


test('generated-source changes select the actual complete native source-truth validator once', () => {
  const result = boundedLocalCommands({ blocked: false, paths: ['scripts/build-framework-data.mjs'], changeMap: {}, steps: [] }, {});
  const selected = result.commands.filter(step => step.id === 'generated-source-truth');
  assert.equal(selected.length, 1);
  assert.deepEqual(selected[0].args, ['scripts/verify-source-truth.mjs']);
  assert.equal(selected[0].workers, 1);
  assert.equal(selected[0].budgetSeconds, 30);
});


test('the existing record presentation script executes every TSX and Node clause locally', () => {
  const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
  const plan = { blocked: false, paths: [], changeMap: {}, steps: [{ id: 'record-acceptance-contracts', command: ['npm', 'run', 'test:record-presentation'], budgetSeconds: 30, expectedTests: 24 }] };
  const projection = boundedLocalCommands(plan, scripts);
  for (const file of ['tests/graph/recordPresentation.test.ts', 'tests/graph/taxonomyContext.test.ts', 'tests/graph/recordActionPolicy.test.ts', 'tests/record-acceptance.test.mjs', 'tests/record-control-context.test.mjs'])
    assert.ok(projection.commands.some(step => step.args.includes(file)), file);
  assert.ok(!projection.pending.some(step => step.id.startsWith('record-acceptance-contracts')));
});

test('browser inventory tolerates only a confirmed vanished temporary child', () => {
  const base = join(process.cwd(), '.agent-local');
  const fixture = mkdtempSync(join(base, 'browser-inventory-'));
  const child = join(fixture, 'profile');
  const missing = () => Object.assign(new Error('The temporary child vanished.'), { code: 'ENOENT' });
  assert.ok(fixture.startsWith(base + '\\') || fixture.startsWith(base + '/'));
  try {
    writeFileSync(join(fixture, 'kept.txt'), 'kept');
    mkdirSync(child);
    const vanished = path => {
      if (path === child) { rmSync(child, { recursive: true }); throw missing(); }
      return readdirSync(path);
    };
    assert.equal(measureOutput(fixture, 100, { temporaryChildren: true, readDirectory: vanished }), 4);
    mkdirSync(child);
    assert.throws(() => measureOutput(fixture, 100, { readDirectory: vanished }), /vanished/);
    mkdirSync(child);
    const falseMissing = path => { if (path === child) throw missing(); return readdirSync(path); };
    assert.throws(() => measureOutput(fixture, 100, { temporaryChildren: true, readDirectory: falseMissing }), /vanished/);
    assert.throws(() => measureOutput(fixture, 100, { temporaryChildren: true, readDirectory: () => { throw Object.assign(new Error('Denied'), { code: 'EACCES' }); } }), /Denied/);
    assert.throws(() => measureOutput(fixture, 100, { temporaryChildren: true, readDirectory: path => {
      if (path === fixture) { rmSync(fixture, { recursive: true }); throw missing(); }
      return readdirSync(path);
    } }), /vanished/);
  } finally { rmSync(fixture, { recursive: true, force: true }); }
});

test('targeted Node files run once with one worker regardless of case-count estimates', () => {
  const step = { id: 'combined', command: ['node', '--test', 'tests/one.test.mjs', 'tests/two.test.mjs'],
    expectedTests: 56, budgetSeconds: 30, workers: 2 };
  const plan = { blocked: false, paths: [], changeMap: {}, steps: [step] };
  const readSuite = file => Array.from({ length: file.includes('one.') ? 51 : 5 },
    (_, index) => `test("test ${index} (case)", () => {});`).join('\n');
  const result = boundedLocalCommands(plan, { 'test:ci-contracts': 'node tools/check-action-pins.mjs' }, { readSuite });
  const batches = result.commands.filter(item => item.id.startsWith('combined:'));
  assert.deepEqual(result.pending, []);
  assert.equal(batches.length, 2);
  assert.ok(batches.every(item => item.workers === 1 && item.budgetSeconds === 30));
  assert.deepEqual(batches.map(step=>step.args.at(-1)), ['tests/one.test.mjs','tests/two.test.mjs']);
  assert.ok(batches.every(step=>!step.args.includes('--test-name-pattern')));
  const dynamic = boundedLocalCommands(plan, { 'test:ci-contracts': 'node tools/check-action-pins.mjs' }, {
    readSuite: () => 'test(variable, () => {});\n'.repeat(51),
  });
  assert.equal(dynamic.pending.length, 0);
  assert.equal(dynamic.commands.filter(item => item.id.startsWith('combined:')).length, 2);
});

test('rendered case budget allows more than ten cases and recovers after invalid counts', () => {
  assertRenderedCaseCount(11, 11);
  assertRenderedCaseCount(100, 100);
  for (const [actual,declared] of [[0,100],[12,11],[NaN,100],[1,undefined]])
    assert.throws(()=>assertRenderedCaseCount(actual,declared), /real cases within its declared count/);
  assertRenderedCaseCount(11, 11);
});

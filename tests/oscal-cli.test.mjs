import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { admittedOscalArtifacts, fetchUpstreamOscalBytes, verifyUpstreamBytes } from '../scripts/check-oscal.mjs';
import { ensureOscalCli } from '../tools/run-oscal-cli.mjs';
import { validateNormalizedRecords } from '../tools/normalizers/oscal-normalize.mjs';
import { verifyNormalizedArtifactEvidence } from '../scripts/lib/normalized-artifact-evidence.mjs';

const projectRoot = process.cwd();

test('committed baseline evidence matches actual local bytes and remains separate from publisher admission', () => {
  const registry = JSON.parse(readFileSync(join(projectRoot, 'data/source-registry.json'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(projectRoot, 'data/artifact-hydration-manifest.json'), 'utf8'));
  const baseline = registry.artifacts.find((entry) => entry.id === 'artifact-nist-800-53b-baselines');
  assert.equal(verifyNormalizedArtifactEvidence(baseline, manifest.results.find((entry) => entry.id === baseline.id), projectRoot).record_count, 4);
  const admitted = admittedOscalArtifacts(registry, manifest);
  assert.ok(admitted.length > 0);
  assert.ok(admitted.every((entry) => entry.id !== baseline.id));
});

test('internal normalized files use the separate AJV gate', () => {
  const result = spawnSync(process.execPath, [join(projectRoot, 'scripts', 'check-normalized-records.mjs')], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `check-oscal.mjs failed with output:\n${result.stderr || result.stdout}`);
  assert.match(result.stdout, /not upstream OSCAL validation/i);
});

const bytes = Buffer.from(JSON.stringify({ catalog: { uuid: 'fixture' } }));
const artifact = { id: 'artifact-test', format: 'oscal_json', origin: 'publisher_exact', artifact_url: 'https://raw.githubusercontent.com/usnistgov/oscal-content/v1.5.0/fixture.json', sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, byte_length: bytes.length };
const evidence = { id: artifact.id, status: 'OK', http: 200, url: artifact.artifact_url, sha256: artifact.sha256, byte_length: bytes.length };

test('upstream gate admits only independently located publisher bytes', () => {
  assert.deepEqual(admittedOscalArtifacts({ artifacts: [artifact] }, { results: [evidence] }), [artifact]);
  for (const patch of [{ http: 'local' }, { url: `${artifact.artifact_url}?other` }, { byte_length: bytes.length + 1 }, { sha256: 'sha256:abbreviated' }]) {
    assert.throws(() => admittedOscalArtifacts({ artifacts: [artifact] }, { results: [{ ...evidence, ...patch }] }), /evidence mismatch/);
  }
  assert.throws(() => admittedOscalArtifacts({ artifacts: [{ ...artifact, origin: 'publisher_normalized' }] }, { results: [evidence] }), /evidence mismatch/);
});

test('upstream gate fails changed bytes and ambiguous document models before CLI validation', () => {
  assert.equal(verifyUpstreamBytes(artifact, bytes), 'catalog');
  assert.throws(() => verifyUpstreamBytes(artifact, Buffer.from('changed')), /bytes disagree/);
  assert.throws(() => verifyUpstreamBytes({ ...artifact, byte_length: bytes.length + 1 }, bytes), /bytes disagree/);
  const ambiguous = Buffer.from(JSON.stringify({ catalog: {}, profile: {} }));
  assert.throws(() => verifyUpstreamBytes({ ...artifact, sha256: `sha256:${createHash('sha256').update(ambiguous).digest('hex')}`, byte_length: ambiguous.length }, ambiguous), /Expected one upstream OSCAL model/);
  assert.throws(() => validateNormalizedRecords({ schema_version: '1.0', source_key: 'test', records: [{ id: 'a' }] }), /Invalid internal normalized records/);
});

test('ensureOscalCli skips download on cache hit and retries transient 429/503 with Retry-After', async () => {
  const root = mkdtempSync(join(tmpdir(), 'oscal-cli-test-'));
  try {
    const installDir = join(root, '1.0.3');
    const archiveBytes = Buffer.from('fake-oscal-cli-archive');
    const sha1 = createHash('sha1').update(archiveBytes).digest('hex');
    const waits = [];
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      if (calls === 1) return new Response('rate limited', { status: 429, statusText: 'Too Many Requests', headers: { 'retry-after': '2' } });
      if (calls === 2) return new Response('unavailable', { status: 503, statusText: 'Service Unavailable' });
      return new Response(archiveBytes, { status: 200 });
    };
    const libraryDir = await ensureOscalCli({
      installDir,
      sha1,
      fetchImpl,
      sleep: async (ms) => { waits.push(ms); },
      retry: { attempts: 4, baseMs: 500, maxMs: 5000, retryAfterCapMs: 10000, timeoutMs: 5000 },
      extract: async (_archivePath, targetDir) => { mkdirSync(join(targetDir, 'lib'), { recursive: true }); },
    });
    assert.equal(libraryDir, join(installDir, 'lib'));
    assert.equal(calls, 3);
    assert.deepEqual(waits, [2000, 1000]);
    assert.equal(existsSync(libraryDir), true);

    // Second call must hit the cache with zero network requests.
    let secondCalls = 0;
    const cachedDir = await ensureOscalCli({
      installDir,
      sha1,
      fetchImpl: async () => { secondCalls += 1; throw new Error('unexpected network call'); },
    });
    assert.equal(cachedDir, libraryDir);
    assert.equal(secondCalls, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('ensureOscalCli fails closed on 404 and checksum mismatch without leaving a partial cache', async () => {
  const root = mkdtempSync(join(tmpdir(), 'oscal-cli-fail-'));
  try {
    const installDir = join(root, '1.0.3');
    let calls = 0;
    await assert.rejects(
      ensureOscalCli({
        installDir,
        sha1: 'a'.repeat(40),
        fetchImpl: async () => { calls += 1; return new Response('missing', { status: 404, statusText: 'Not Found' }); },
        sleep: async () => {},
      }),
      /OSCAL CLI download failed: 404 Not Found/,
    );
    assert.equal(calls, 1);
    assert.equal(existsSync(join(installDir, 'lib')), false);

    await assert.rejects(
      ensureOscalCli({
        installDir,
        sha1: 'a'.repeat(40),
        fetchImpl: async () => new Response(Buffer.from('wrong-bytes'), { status: 200 }),
        sleep: async () => {},
      }),
      /OSCAL CLI checksum mismatch/,
    );
    assert.equal(existsSync(join(installDir, 'lib')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fetchUpstreamOscalBytes retries transient 429 and fails closed on 404', async () => {
  const waits = [];
  let calls = 0;
  const fetched = await fetchUpstreamOscalBytes(artifact, {
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return new Response('slow down', { status: 429, headers: { 'retry-after': '1' } });
      return new Response(bytes, { status: 200 });
    },
    sleep: async (ms) => { waits.push(ms); },
  });
  assert.deepEqual(fetched, bytes);
  assert.equal(calls, 2);
  assert.deepEqual(waits, [1000]);

  let permanentCalls = 0;
  await assert.rejects(
    fetchUpstreamOscalBytes(artifact, {
      fetchImpl: async () => { permanentCalls += 1; return new Response('gone', { status: 404 }); },
      sleep: async () => {},
    }),
    /HTTP 404/,
  );
  assert.equal(permanentCalls, 1);
});

test('check:oscal fails when target file is missing or invalid', () => {
  const result = spawnSync(process.execPath, [
    join(projectRoot, 'tools', 'run-oscal-cli.mjs'),
    'catalog',
    'validate',
    'non-existent-oscal-file.json',
  ], {
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0, 'OSCAL CLI must fail when target file does not exist');
});

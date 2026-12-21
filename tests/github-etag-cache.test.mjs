import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createStrictConditionalFetch } from '../scripts/lib/strict-conditional-fetch.mjs';

test('authenticated api.github.com GET revalidates via ETag 304 without storing credentials on disk', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-etag-cache-'));
  try {
    const cachePath = join(dir, 'http-cache');
    const receiptPath = join(dir, 'receipt.json');
    const secretToken = 'ghs_fixture_super_secret_token_value';
    const payload = JSON.stringify({ full_name: 'FedRAMP/rules', pushed_at: '2026-12-19T00:00:00Z' });
    const expectedSha = `sha256:${createHash('sha256').update(payload).digest('hex')}`;
    writeFileSync(receiptPath, JSON.stringify({ schema_version: '1.0', task_id: 't', source_id: 's', requests: [] }));

    const seen = [];
    const fetchSource = createStrictConditionalFetch({
      cachePath,
      receiptPath,
      githubToken: secretToken,
      fetchImpl: async (url, init) => {
        const headers = new Headers(init.headers);
        seen.push({ url, cache: init.cache, auth: headers.get('authorization'), inm: headers.get('if-none-match') });
        if (seen.length === 1) {
          return new Response(payload, {
            status: 200,
            headers: { 'content-type': 'application/json; charset=utf-8', etag: 'W/"abc-123"' },
          });
        }
        return new Response(null, { status: 304, headers: { etag: 'W/"abc-123"' } });
      },
    });

    const first = await fetchSource('https://api.github.com/repos/FedRAMP/rules', {
      headers: { Accept: 'application/vnd.github+json' },
    });
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), JSON.parse(payload));
    assert.equal(seen[0].cache, 'no-store');
    assert.equal(seen[0].auth, `Bearer ${secretToken}`);
    assert.equal(seen[0].inm, null);

    // Inspect every file persisted under cachePath and confirm zero token leakage.
    const cacheSubdir = join(cachePath, 'github-etag-v1');
    const files = readdirSync(cacheSubdir);
    assert.equal(files.length, 1);
    const storedRaw = readFileSync(join(cacheSubdir, files[0]), 'utf8');
    assert.equal(storedRaw.includes(secretToken), false, 'token must never be persisted in ETag cache');
    assert.equal(/authorization/i.test(storedRaw), false, 'authorization header must never be persisted');

    // Second request sends If-None-Match and reconstructs 200 on 304 with a live revalidation receipt.
    const second = await fetchSource('https://api.github.com/repos/FedRAMP/rules', {
      headers: { Accept: 'application/vnd.github+json' },
    });
    assert.equal(second.status, 200);
    assert.equal(second.headers.get('x-local-cache-status'), 'revalidated');
    assert.deepEqual(await second.json(), JSON.parse(payload));
    assert.equal(seen[1].cache, 'no-store');
    assert.equal(seen[1].inm, 'W/"abc-123"');

    const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
    assert.equal(receipt.requests.length, 2);
    assert.equal(receipt.requests[0].validation, 'remote');
    assert.equal(receipt.requests[0].sha256, expectedSha);
    assert.equal(receipt.requests[1].validation, 'revalidated');
    assert.equal(receipt.requests[1].sha256, expectedSha);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('api.github.com ETag cache never serves cached bytes when the live server fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-etag-fail-'));
  try {
    const cachePath = join(dir, 'http-cache');
    let calls = 0;
    const fetchSource = createStrictConditionalFetch({
      cachePath,
      githubToken: 'fixture-token',
      retry: { attempts: 1 },
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { etag: '"v1"' } });
        }
        return new Response('upstream error', { status: 500 });
      },
    });
    const ok = await fetchSource('https://api.github.com/repos/FedRAMP/rules');
    assert.equal(ok.status, 200);
    await ok.json();

    const failed = await fetchSource('https://api.github.com/repos/FedRAMP/rules');
    assert.equal(failed.status, 500);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

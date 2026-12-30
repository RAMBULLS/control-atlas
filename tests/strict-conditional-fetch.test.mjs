import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { fetchJson } from '../scripts/fetch-mitre-data.mjs';
import { createStrictConditionalFetch } from '../scripts/lib/strict-conditional-fetch.mjs';
import { observePublisherResponse, resetSourceCheckReceipt, sourceCheckReceiptPath } from '../scripts/lib/source-check-receipts.mjs';

function receiptFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'atlas-source-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const unit = { taskId: 'fetch-source', sourceId: 'publication', checkReceiptPath: sourceCheckReceiptPath('fetch-source', 'publication') };
  resetSourceCheckReceipt(root, unit);
  const path = join(root, unit.checkReceiptPath);
  return { root, unit, path, read: () => JSON.parse(readFileSync(path, 'utf8')).requests };
}

test('opt-in receipts attest consumed publisher bytes without retaining bodies or request secrets', async (t) => {
  const fixture = receiptFixture(t);
  const fetchSource = createStrictConditionalFetch({ receiptPath: fixture.path,
    fetchImpl: async () => new Response('publisher content', { headers: { 'x-local-cache-status': 'skip' } }),
  });
  const response = await fetchSource('https://csrc.nist.gov/source', { headers: { Authorization: 'Bearer fixture-secret' } });
  assert.equal(fixture.read().length, 0, 'headers alone are not a complete artifact');
  assert.equal(await response.text(), 'publisher content');
  const [receipt] = fixture.read();
  assert.equal(receipt.http, 200);
  assert.equal(receipt.validation, 'remote', 'uncacheable remote responses still check the publisher');
  assert.equal(receipt.byte_length, Buffer.byteLength('publisher content'));
  assert.match(receipt.sha256, /^sha256:[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(receipt), /fixture-secret|publisher content|authorization/i);
});

test('publisher-revalidated cached bytes count, while local cache hits do not', async (t) => {
  const fixture = receiptFixture(t);
  for (const status of ['hit', 'revalidated']) {
    const response = await observePublisherResponse(new Response('{"ok":true}', { headers: { 'x-local-cache-status': status } }), {
      path: fixture.path, url: 'https://csrc.nist.gov/source',
    });
    assert.deepEqual(await response.json(), { ok: true });
  }
  assert.equal(fixture.read().length, 1);
  assert.equal(fixture.read()[0].validation, 'revalidated');
});

test('failed bodies, invalid JSON, secret URLs and ordinary non-opted-in reads create no receipts', async (t) => {
  const fixture = receiptFixture(t);
  const options = { path: fixture.path, url: 'https://csrc.nist.gov/source' };
  const broken = new Response('bytes');
  broken.arrayBuffer = async () => { throw new Error('truncated body'); };
  await assert.rejects((await observePublisherResponse(broken, options)).arrayBuffer(), /truncated body/);
  await assert.rejects((await observePublisherResponse(new Response('not json'), options)).json(), SyntaxError);
  await (await observePublisherResponse(new Response('bytes'), { ...options, url: 'https://csrc.nist.gov/source?token=fixture-secret' })).text();
  await (await observePublisherResponse(new Response('bytes'), { url: options.url })).text();
  assert.deepEqual(fixture.read(), []);
});

test('206 bodies never become full-artifact receipts, and only a complete one-byte probe checks a range', async (t) => {
  const fixture = receiptFixture(t);
  const options = { path: fixture.path, url: 'https://dl.dod.cyber.mil/archive.zip' };
  for (const [body, range] of [['fragment', 'bytes 1-8/100'], ['', 'bytes 0-0/100'], ['x', 'bytes 0-0/100']]) {
    const response = await observePublisherResponse(new Response(body, { status: 206, headers: { 'content-range': range, 'x-local-cache-status': 'skip' } }), options);
    await response.arrayBuffer();
  }
  assert.equal(fixture.read().length, 1);
  assert.equal(fixture.read()[0].scope, 'publisher_range_probe');
  assert.equal(fixture.read()[0].total_byte_length, 100);
  assert.equal(fixture.read()[0].sha256, undefined);
});

test('strict refresh gates the initial request and every redirect before network access', async () => {
  const requested = [];
  const fetchSource = createStrictConditionalFetch({
    fetchImpl: async (url, init) => {
      requested.push(url);
      assert.equal(init.redirect, 'manual');
      return new Response('', { status: 302, headers: { location: 'https://attacker.test/bytes' } });
    },
  });
  await assert.rejects(fetchSource('https://attacker.test/'), /source URL policy/);
  assert.equal(requested.length, 0);
  await assert.rejects(fetchSource('https://csrc.nist.gov/source'), /source URL policy/);
  assert.deepEqual(requested, ['https://csrc.nist.gov/source']);
});

test('strict refresh strips Github token and private headers across approved origins', async () => {
  const requests = [];
  const fetchSource = createStrictConditionalFetch({
    fetchImpl: async (url, init) => {
      requests.push({ url, headers: new Headers(init.headers) });
      return requests.length === 1
        ? new Response('', { status: 302, headers: { location: 'https://raw.githubusercontent.com/FedRAMP/rules/main/data.json' } })
        : new Response('bytes');
    },
  });
  await fetchSource('https://api.github.com/repos/FedRAMP/rules', {
    headers: { Authorization: 'Bearer fixture-github-token', Cookie: 'session=fixture', 'X-Api-Key': 'fixture-key', Accept: 'application/json' },
  });
  assert.equal(requests[0].headers.get('authorization'), 'Bearer fixture-github-token');
  for (const name of ['authorization', 'cookie', 'x-api-key']) assert.equal(requests[1].headers.get(name), null);
  assert.equal(requests[1].headers.get('accept'), 'application/json');
});

test('refresh token reaches only api.github.com, uncached, and never follows a redirect elsewhere', async () => {
  const requests = [];
  const fetchSource = createStrictConditionalFetch({
    githubToken: 'fixture-github-token',
    fetchImpl: async (url, init) => {
      requests.push({ url, cache: init.cache, headers: new Headers(init.headers) });
      return url.startsWith('https://api.github.com/')
        ? new Response('', { status: 302, headers: { location: 'https://raw.githubusercontent.com/FedRAMP/rules/main/data.json' } })
        : new Response('bytes');
    },
  });
  await fetchSource('https://api.github.com/repos/FedRAMP/rules');
  await fetchSource('https://csrc.nist.gov/source');
  assert.equal(requests[0].headers.get('authorization'), 'Bearer fixture-github-token');
  assert.equal(requests[0].cache, 'no-store');
  for (const request of requests.slice(1)) {
    assert.equal(request.headers.get('authorization'), null);
    assert.equal(request.cache, 'no-cache');
  }
  const anonymous = [];
  await createStrictConditionalFetch({ githubToken: '', fetchImpl: async (url, init) => {
    anonymous.push(new Headers(init.headers).get('authorization')); return new Response('bytes');
  } })('https://api.github.com/repos/FedRAMP/rules');
  assert.deepEqual(anonymous, [null]);
});

test('strict refresh rejects unsafe redirect transport and repository destinations', async () => {
  for (const location of [
    'http://csrc.nist.gov/bytes',
    'https://csrc.nist.gov:8443/bytes',
    'https://user:password@csrc.nist.gov/bytes',
    'https://api.github.com/repos/usnistgov/unapproved',
    'https://github.com/usnistgov/oscal-content/settings',
    'https://csrc.nist.gov.attacker.test/bytes',
  ]) {
    let calls = 0;
    const fetchSource = createStrictConditionalFetch({ fetchImpl: async () => {
      calls += 1;
      return new Response('', { status: 302, headers: { location } });
    } });
    await assert.rejects(fetchSource('https://csrc.nist.gov/source'), /source URL policy/);
    assert.equal(calls, 1);
  }
});

test('strict refresh handles relative redirects and rejects loops and excessive chains', async () => {
  const loop = createStrictConditionalFetch({ fetchImpl: async () => new Response('', {
    status: 301, headers: { location: '/source' },
  }) });
  await assert.rejects(loop('https://csrc.nist.gov/source'), /redirect loop/);
  let calls = 0;
  const chain = createStrictConditionalFetch({ maxRedirects: 2, fetchImpl: async () => new Response('', {
    status: 307, headers: { location: `/source-${++calls}` },
  }) });
  await assert.rejects(chain('https://csrc.nist.gov/source'), /redirect limit/);
  assert.equal(calls, 3);
});

test('strict refresh revalidates cached redirects and their final response', async () => {
  const cachePath = mkdtempSync(join(tmpdir(), 'control-atlas-http-cache-'));
  const requests = [];
  const fixture = await startServer((request, response) => {
    requests.push(request.url);
    if (request.url === '/source') {
      response.writeHead(302, { location: '/final', 'cache-control': 'max-age=0' });
    } else {
      response.writeHead(200, { 'cache-control': 'max-age=0' });
    }
    response.end(request.url === '/final' ? 'publisher bytes' : '');
  });
  try {
    const fetchSource = createStrictConditionalFetch({ cachePath, urlPolicy: fixturePolicy });
    for (let i = 0; i < 2; i += 1) {
      assert.equal(await (await fetchSource(fixture.url, { noProxy: '127.0.0.1' })).text(), 'publisher bytes');
    }
    assert.deepEqual(requests, ['/source', '/final', '/source', '/final']);
  } finally {
    await fixture.close();
    rmSync(cachePath, { recursive: true, force: true });
  }
});

function fixturePolicy(url) {
  const parsed = new URL(url);
  assert.equal(parsed.hostname, '127.0.0.1');
  return parsed;
}

async function startServer(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    server,
    url: `http://127.0.0.1:${address.port}/source`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

test('strict refresh revalidates unchanged bytes with ETag instead of downloading them again', async () => {
  const cachePath = mkdtempSync(join(tmpdir(), 'control-atlas-http-cache-'));
  let requests = 0;
  let transferredBytes = 0;
  let conditionalHeader = '';
  const body = 'publisher bytes';
  const fixture = await startServer((request, response) => {
    requests += 1;
    conditionalHeader = request.headers['if-none-match'] || conditionalHeader;
    if (request.headers['if-none-match'] === '"source-v1"') {
      response.writeHead(304, { etag: '"source-v1"', 'cache-control': 'max-age=0, must-revalidate' });
      response.end();
      return;
    }
    transferredBytes += Buffer.byteLength(body);
    response.writeHead(200, {
      'content-type': 'text/plain',
      'cache-control': 'max-age=0, must-revalidate',
      etag: '"source-v1"',
    });
    response.end(body);
  });

  try {
    const fetchSource = createStrictConditionalFetch({ cachePath, urlPolicy: fixturePolicy });
    assert.equal(await (await fetchSource(fixture.url, { noProxy: '127.0.0.1' })).text(), body);
    const revalidated = await fetchSource(fixture.url, { noProxy: '127.0.0.1' });
    assert.equal(await revalidated.text(), body);
    assert.equal(revalidated.headers.get('x-local-cache-status'), 'revalidated');
    assert.equal(requests, 2);
    assert.equal(conditionalHeader, '"source-v1"');
    assert.equal(transferredBytes, Buffer.byteLength(body));
  } finally {
    await fixture.close();
    rmSync(cachePath, { recursive: true, force: true });
  }
});

test('a dropped conditional request retries the publisher without accepting the stale fallback', async () => {
  const cachePath = mkdtempSync(join(tmpdir(), 'control-atlas-http-cache-'));
  const validators = [];
  const waits = [];
  const fixture = await startServer((request, response) => {
    validators.push(request.headers['if-none-match']);
    if (validators.length === 2) return request.socket.destroy();
    const first = validators.length === 1;
    response.writeHead(200, { 'cache-control': 'max-age=0', etag: first ? '"old"' : '"new"' });
    response.end(first ? 'previous' : 'current');
  });
  const fetchSource = createStrictConditionalFetch({ cachePath, urlPolicy: fixturePolicy, sleep: async ms => waits.push(ms) });
  try {
    const request = () => fetchSource(fixture.url, { noProxy: '127.0.0.1' });
    assert.equal(await (await request()).text(), 'previous');
    assert.equal(await (await request()).text(), 'current');
    assert.deepEqual(validators, [undefined, '"old"', '"old"']);
    assert.deepEqual(waits, [1000]);
  } finally {
    await fixture.close();
    rmSync(cachePath, { recursive: true, force: true });
  }
});

test('stale fallback shares the transient budget and cannot supply a body or retry delay', async () => {
  const waits = [];
  let calls = 0;
  let reads = 0;
  const fetchSource = createStrictConditionalFetch({
    sleep: async ms => waits.push(ms),
    fetchImpl: async () => {
      if (++calls === 2) return new Response(null, { status: 503 });
      return { status: 200, headers: new Headers({ 'x-local-cache-status': 'stale', 'retry-after': '14' }),
        arrayBuffer: async () => { reads += 1; } };
    },
  });
  await assert.rejects(fetchSource('https://d3fend.mitre.org/api/version.json'), /strict refresh rejected stale cached bytes/);
  assert.equal(calls, 3);
  assert.deepEqual(waits, [1000, 2000]);
  assert.equal(reads, 0);
});

test('a cancelled stale revalidation does not spend another attempt', async () => {
  const controller = new AbortController();
  let calls = 0;
  const fetchSource = createStrictConditionalFetch({
    sleep: async () => controller.abort(),
    fetchImpl: async () => {
      calls += 1;
      return new Response('old', { headers: { 'x-local-cache-status': 'stale' } });
    },
  });
  await assert.rejects(fetchSource('https://d3fend.mitre.org/api/version.json', { signal: controller.signal }), /strict refresh rejected stale cached bytes/);
  assert.equal(controller.signal.aborted, true);
  assert.equal(calls, 1);
});

test('strict refresh rejects automatic stale-cache fallback when the publisher is unavailable', async () => {
  const cachePath = mkdtempSync(join(tmpdir(), 'control-atlas-http-cache-'));
  const fixture = await startServer((_request, response) => {
    response.writeHead(200, { 'cache-control': 'max-age=0', etag: '"source-v1"' });
    response.end('publisher bytes');
  });
  const waits = [];
  const fetchSource = createStrictConditionalFetch({ cachePath, urlPolicy: fixturePolicy, sleep: async ms => waits.push(ms) });

  try {
    await (await fetchSource(fixture.url, { noProxy: '127.0.0.1' })).text();
    await fixture.close();
    await assert.rejects(
      fetchSource(fixture.url, { noProxy: '127.0.0.1' }),
      /strict refresh rejected stale cached bytes/,
    );
    assert.deepEqual(waits, [1000, 2000]);
  } finally {
    if (fixture.server.listening) await fixture.close();
    rmSync(cachePath, { recursive: true, force: true });
  }
});

test('strict refresh revalidates with Last-Modified when ETag is unavailable', async () => {
  const cachePath = mkdtempSync(join(tmpdir(), 'control-atlas-http-cache-'));
  let conditionalHeader = '';
  let transferredBytes = 0;
  const body = 'publisher bytes';
  const modified = 'Wed, 02 Sep 2026 03:00:00 GMT';
  const fixture = await startServer((request, response) => {
    conditionalHeader = request.headers['if-modified-since'] || conditionalHeader;
    if (request.headers['if-modified-since'] === modified) {
      response.writeHead(304, { 'last-modified': modified, 'cache-control': 'max-age=0, must-revalidate' });
      response.end();
      return;
    }
    transferredBytes += Buffer.byteLength(body);
    response.writeHead(200, {
      'content-type': 'text/plain',
      'cache-control': 'max-age=0, must-revalidate',
      'last-modified': modified,
    });
    response.end(body);
  });

  try {
    const fetchSource = createStrictConditionalFetch({ cachePath, urlPolicy: fixturePolicy });
    assert.equal(await (await fetchSource(fixture.url, { noProxy: '127.0.0.1' })).text(), body);
    const revalidated = await fetchSource(fixture.url, { noProxy: '127.0.0.1' });
    assert.equal(await revalidated.text(), body);
    assert.equal(revalidated.headers.get('x-local-cache-status'), 'revalidated');
    assert.equal(conditionalHeader, modified);
    assert.equal(transferredBytes, Buffer.byteLength(body));
  } finally {
    await fixture.close();
    rmSync(cachePath, { recursive: true, force: true });
  }
});

test('strict refresh accepts changed bytes returned with a new validator', async () => {
  const cachePath = mkdtempSync(join(tmpdir(), 'control-atlas-http-cache-'));
  let version = 1;
  const fixture = await startServer((_request, response) => {
    const body = `publisher bytes v${version}`;
    response.writeHead(200, {
      'content-type': 'text/plain',
      'cache-control': 'max-age=0, must-revalidate',
      etag: `"source-v${version}"`,
    });
    response.end(body);
  });

  try {
    const fetchSource = createStrictConditionalFetch({ cachePath, urlPolicy: fixturePolicy });
    assert.equal(await (await fetchSource(fixture.url, { noProxy: '127.0.0.1' })).text(), 'publisher bytes v1');
    version = 2;
    assert.equal(await (await fetchSource(fixture.url, { noProxy: '127.0.0.1' })).text(), 'publisher bytes v2');
  } finally {
    await fixture.close();
    rmSync(cachePath, { recursive: true, force: true });
  }
});

test('strict refresh makes a fresh request when the publisher provides no validators', async () => {
  const cachePath = mkdtempSync(join(tmpdir(), 'control-atlas-http-cache-'));
  let requests = 0;
  let conditionalHeaders = 0;
  const fixture = await startServer((request, response) => {
    requests += 1;
    if (request.headers['if-none-match'] || request.headers['if-modified-since']) conditionalHeaders += 1;
    response.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    response.end('publisher bytes');
  });

  try {
    const fetchSource = createStrictConditionalFetch({ cachePath, urlPolicy: fixturePolicy });
    await (await fetchSource(fixture.url, { noProxy: '127.0.0.1' })).text();
    await (await fetchSource(fixture.url, { noProxy: '127.0.0.1' })).text();
    assert.equal(requests, 2);
    assert.equal(conditionalHeaders, 0);
  } finally {
    await fixture.close();
    rmSync(cachePath, { recursive: true, force: true });
  }
});

test('strict refresh rejects a bare 304 without cached publisher bytes', async () => {
  const cachePath = mkdtempSync(join(tmpdir(), 'control-atlas-http-cache-'));
  const fixture = await startServer((_request, response) => {
    response.writeHead(304, { etag: '"source-v1"' });
    response.end();
  });

  try {
    const fetchSource = createStrictConditionalFetch({ cachePath, urlPolicy: fixturePolicy });
    await assert.rejects(
      fetchSource(fixture.url, { noProxy: '127.0.0.1' }),
      /304 without reusable cached bytes/,
    );
  } finally {
    await fixture.close();
    rmSync(cachePath, { recursive: true, force: true });
  }
});

// Synthetic responses only: never call the denied directory or public service.
const disaResponse = (body = '{}', { status = 200, url, headers = {} } = {}) => {
  const response = new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } });
  Object.defineProperty(response, 'url', { value: url || 'https://www.cyber.mil/webruntime/api/apex/execute?language=en-US&asGuest=true&htmlEncode=false' });
  return response;
};
test('fixed DISA guest POST consumes bounded bytes with no credentials, redirect, cache or request overrides', async () => {
  const { fetchDisaPublicInventoryBytes } = await import('../scripts/lib/strict-conditional-fetch.mjs');
  const { DISA_PUBLIC_INVENTORY_REQUEST: descriptor } = await import('../scripts/lib/disa-public-inventory.mjs');
  let calls = 0;
  const response = await fetchDisaPublicInventoryBytes({ fetchImpl: async (url, init) => {
    calls += 1; assert.equal(url, descriptor.url); assert.equal(init.method, 'POST'); assert.equal(init.body, descriptor.body);
    assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store');
    assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'Content-Type']);
    return disaResponse('complete response', { headers: { 'content-length': '17' } });
  } });
  assert.equal(calls, 1); assert.equal(response.bytes.toString(), 'complete response');
  for (const key of ['url', 'method', 'headers', 'body', 'credentials', 'redirect', 'cache', 'class', 'action', 'timeoutMs', 'urlPolicy']) {
    await assert.rejects(fetchDisaPublicInventoryBytes({ [key]: 'override', fetchImpl: () => assert.fail('must not request') }), /overrides/);
  }
  await assert.rejects(createStrictConditionalFetch()('https://www.cyber.mil/stigs/downloads/', { method: 'POST' }), /GET and HEAD/);
});
test('DISA guest request rejects every redirect, denial, changed endpoint, cache substitute, oversize and truncation', async () => {
  const { fetchDisaPublicInventoryBytes } = await import('../scripts/lib/strict-conditional-fetch.mjs');
  for (const status of [301, 302, 303, 307, 308, 400, 403, 429, 500]) {
    let count = 0;
    await assert.rejects(fetchDisaPublicInventoryBytes({ fetchImpl: async () => { count += 1; return disaResponse('{}', { status }); } }), /rejected HTTP/);
    assert.equal(count, 1, 'no retries or alternate endpoints');
  }
  for (const options of [{ url: 'https://www.cyber.mil/webruntime/api/apex/execute?asGuest=true&language=en-US&htmlEncode=false' },
    { headers: { 'x-local-cache-status': 'revalidated' } }, { headers: { 'content-type': 'text/html' } },
    { headers: { location: '/other' } }, { headers: { 'content-length': '1048577' } }, { headers: { 'content-length': '12' } }]) {
    await assert.rejects(fetchDisaPublicInventoryBytes({ fetchImpl: async () => disaResponse('{}', options) }));
  }
  await assert.rejects(fetchDisaPublicInventoryBytes({ fetchImpl: async () => disaResponse('x'.repeat(1048577)) }), /byte bound/);
  await assert.rejects(fetchDisaPublicInventoryBytes({ fetchImpl: async () => disaResponse('') }), /Truncated/);
});
test('DISA guest deadline covers a stalled body, not only response headers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { fetchDisaPublicInventoryBytes } = await import('../scripts/lib/strict-conditional-fetch.mjs');
  let signalStarted; const started = new Promise((resolve) => { signalStarted = resolve; });
  const stalled = fetchDisaPublicInventoryBytes({ fetchImpl: async () => {
    signalStarted(); const response = disaResponse('{}');
    Object.defineProperty(response, 'body', { value: { async *[Symbol.asyncIterator]() { yield await new Promise(() => {}); } } });
    return response;
  } });
  const rejected = assert.rejects(stalled, /deadline exceeded/);
  await started; t.mock.timers.tick(20_001); await rejected;
});


test('bounded MITRE JSON consumption records complete streaming and arrayBuffer receipts only after parse', async t => {
  const fixture = receiptFixture(t);
  const options = { path: fixture.path, url: 'https://d3fend.mitre.org/api/version.json' };
  for (const streaming of [true, false]) {
    const bytes = Buffer.from('{"ontology_version":"1.6.0"}');
    const raw = streaming ? new Response(bytes) : { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => bytes };
    const response = await observePublisherResponse(raw, options);
    assert.equal((await fetchJson(options.url, async () => response)).payload.ontology_version, '1.6.0');
  }
  assert.equal(fixture.read().length, 2);
  assert.equal(fixture.read()[0].sha256, fixture.read()[1].sha256);
  assert.equal(fixture.read()[0].byte_length, Buffer.byteLength('{"ontology_version":"1.6.0"}'));
  await assert.rejects(fetchJson(options.url, async () => observePublisherResponse(new Response('invalid JSON'), options)), SyntaxError);
  assert.equal(fixture.read().length, 2);
});

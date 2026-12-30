import { join } from 'node:path';
import { observePublisherResponse } from './source-check-receipts.mjs';

import makeFetchHappen from 'make-fetch-happen';

import { backoffDelayMs, classifyFailure, isTransientStatus, realSleep, retryAfterMs } from './retry-policy.mjs';
import { assertOfficialSourceUrl } from './source-url-policy.mjs';
import { buildRevalidatedGithubResponse, readGithubEtagEntry, writeGithubEtagEntry } from './github-etag-cache.mjs';

const DEFAULT_CACHE_PATH = join(process.cwd(), '.local', 'http-cache-v1');
// Small on purpose: three requests, waits of 1s and 2s. A publisher that is
// still failing after that gets a clear failure, not dozens of requests.
export const DEFAULT_REQUEST_RETRY = Object.freeze({ attempts: 3, baseMs: 1000, maxMs: 8000, retryAfterCapMs: 15000, timeoutMs: 60000 });

export function createStrictConditionalFetch(options = {}) {
  const cachePath = options.cachePath || process.env.CONTROL_ATLAS_HTTP_CACHE || DEFAULT_CACHE_PATH;
  const fetchImpl = options.fetchImpl || makeFetchHappen;
  const urlPolicy = options.urlPolicy || assertOfficialSourceUrl;
  const githubToken = (options.githubToken ?? process.env.GITHUB_TOKEN ?? '').trim();
  const maxRedirects = options.maxRedirects ?? 5;
  if (!Number.isInteger(maxRedirects) || maxRedirects < 0 || maxRedirects > 20) {
    throw new Error('strict refresh redirect limit must be an integer from 0 to 20');
  }
  const retry = { ...DEFAULT_REQUEST_RETRY, ...options.retry };
  const sleep = options.sleep || realSleep;
  if (!Number.isInteger(retry.attempts) || retry.attempts < 1 || retry.attempts > 5) {
    throw new Error('strict refresh request attempts must be an integer from 1 to 5');
  }

  // Only timeouts, dropped connections, 429 and 5xx are asked for again. The
  // final transient response is returned so callers report the real status.
  async function requestWithRetry(href, requestInit) {
    for (let attempt = 1; ; attempt += 1) {
      let response = null;
      let failure = null;
      try {
        response = await fetchImpl(href, requestInit);
      } catch (error) {
        failure = error;
      }
      // A failed network revalidation can look like a cached 200. Ask the
      // publisher again within this request's budget. Never read the old body.
      if (response?.headers?.get?.('x-local-cache-status') === 'stale') {
        if (requestInit.cache !== 'no-cache' || response.status !== 200 ||
            requestInit.signal?.aborted || attempt >= retry.attempts) return response;
        await sleep(backoffDelayMs(attempt, retry));
        if (requestInit.signal?.aborted) return response;
        continue;
      }
      // A caller's own deadline has passed; asking again cannot succeed.
      const transient = !requestInit.signal?.aborted &&
        (failure ? classifyFailure(failure) === 'transient' : isTransientStatus(response.status));
      if (!transient || attempt >= retry.attempts) {
        if (failure) {
          failure.attempts = attempt;
          throw failure;
        }
        return response;
      }
      const waitMs = retryAfterMs(response?.headers?.get?.('retry-after'), retry.retryAfterCapMs)
        ?? backoffDelayMs(attempt, retry);
      // Release the connection before waiting.
      if (response?.arrayBuffer) await response.arrayBuffer().catch(() => {});
      await sleep(waitMs);
    }
  }

  return async function strictConditionalFetch(url, init = {}) {
    let current = new URL(urlPolicy(url));
    const requestedUrl = current.href;
    const headers = new Headers(init.headers);
    const method = (init.method || 'GET').toUpperCase();
    if (!['GET', 'HEAD'].includes(method)) throw new Error('strict refresh permits GET and HEAD only');
    const visited = new Set();
    for (let redirects = 0; ; redirects += 1) {
      current.hash = '';
      if (visited.has(current.href)) throw new Error('strict refresh rejected redirect loop');
      visited.add(current.href);
      // Anonymous GitHub API calls share a 60-per-hour limit per runner address,
      // so the refresh's own token is sent, but only to api.github.com. Those
      // calls skip make-fetch-happen's HTTP cache (which would vary on and store
      // Authorization) and instead use the token-free public ETag store for GETs.
      const githubApi = Boolean(githubToken) && current.origin === 'https://api.github.com';
      const hopHeaders = Object.fromEntries(headers);
      if (githubApi && !headers.has('authorization')) hopHeaders.authorization = `Bearer ${githubToken}`;
      const useGithubEtag = current.origin === 'https://api.github.com'
        && method === 'GET'
        && (githubApi || headers.has('authorization'))
        && options.githubEtagCache !== false
        && !headers.has('if-none-match');
      const acceptHeader = headers.get('accept') || '';
      const cachedGithub = useGithubEtag ? readGithubEtagEntry(cachePath, current.href, acceptHeader) : null;
      if (cachedGithub?.etag) hopHeaders['if-none-match'] = cachedGithub.etag;
      let response = await requestWithRetry(current.href, {
        ...init,
        method,
        headers: hopHeaders,
        redirect: 'manual',
        cache: githubApi ? 'no-store' : 'no-cache',
        cachePath,
        retry: false,
        timeout: retry.timeoutMs,
      });
      const cacheStatus = response.headers?.get?.('x-local-cache-status') || '';
      if (cacheStatus === 'stale') {
        throw new Error(`strict refresh rejected stale cached bytes for ${current.href}`);
      }
      if (response.status === 304) {
        if (cachedGithub) {
          if (response.arrayBuffer) await response.arrayBuffer().catch(() => {});
          response = buildRevalidatedGithubResponse(cachedGithub, response.headers);
        } else {
          throw new Error(`strict refresh received 304 without reusable cached bytes for ${current.href}`);
        }
      } else if (useGithubEtag && response.status === 200 && response.headers?.get?.('etag')) {
        const bodyBytes = Buffer.from(await response.arrayBuffer());
        writeGithubEtagEntry(cachePath, {
          url: current.href,
          accept: acceptHeader,
          responseHeaders: response.headers,
          bodyBytes,
        });
        const rebuiltHeaders = new Headers(response.headers);
        rebuiltHeaders.delete('content-encoding');
        rebuiltHeaders.delete('content-length');
        response = new Response(bodyBytes, {
          status: response.status,
          statusText: response.statusText,
          headers: rebuiltHeaders,
        });
      }
      if (![301, 302, 303, 307, 308].includes(response.status)) return observePublisherResponse(response, {
        path: options.receiptPath ?? process.env.CONTROL_ATLAS_SOURCE_CHECK_RECEIPT,
        url: requestedUrl, resolvedUrl: current.href, method,
      });
      // Finish cache writes and release the connection before following.
      if (response.arrayBuffer) await response.arrayBuffer();
      if (redirects >= maxRedirects) throw new Error('strict refresh exceeded redirect limit');
      const location = response.headers?.get?.('location');
      if (!location) throw new Error('strict refresh redirect missing location');
      const next = new URL(urlPolicy(new URL(location, current).href));
      if (next.origin !== current.origin) {
        for (const name of [...headers.keys()]) {
          // Only public representation headers cross origins. Authorization
          // (including GITHUB_TOKEN), cookies and custom API keys cannot leak.
          if (!['accept', 'accept-language', 'user-agent', 'range'].includes(name)) headers.delete(name);
        }
      }
      current = next;
    }
  };
}

export const strictConditionalFetch = createStrictConditionalFetch();

// The only POST exception is this observed, fixed, unauthenticated read action.
// It is intentionally separate from the generic GET/HEAD client above. There
// is no caller-supplied endpoint, body, header, redirect, cache or retry option.
export async function fetchDisaPublicInventoryBytes(options = {}) {
  if (Object.keys(options).some((key) => key !== 'fetchImpl')) throw new Error('DISA guest request overrides are forbidden');
  const { DISA_PUBLIC_INVENTORY_REQUEST: request, DISA_PUBLIC_INVENTORY_MAX_BYTES: maximum,
    DISA_PUBLIC_REQUEST_FINGERPRINT } = await import('./disa-public-inventory.mjs');
  if (assertOfficialSourceUrl(request.url).href !== request.url) throw new Error('Ambiguous DISA inventory URL');
  const controller = new AbortController();
  const deadlineMs = 20_000;
  let timeout;
  const deadline = new Promise((_, reject) => {
    timeout = setTimeout(() => { controller.abort(); reject(new Error('DISA guest inventory deadline exceeded')); }, deadlineMs);
  });
  const operation = async () => {
    const response = await (options.fetchImpl || globalThis.fetch)(request.url, {
      ...request, headers: { ...request.headers, Accept: 'application/json' },
      cache: 'no-store', signal: controller.signal,
    });
    if (response.status !== 200 || response.redirected || response.url !== request.url ||
        response.headers?.get('location') || response.headers?.get('x-local-cache-status') ||
        !/^application\/json(?:\s*;|$)/i.test(response.headers?.get('content-type') || '')) {
      throw new Error(`DISA guest inventory rejected HTTP ${response.status}, redirect or cached/non-JSON response`);
    }
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > maximum)) throw new Error('DISA inventory exceeds its byte bound');
    if (!response.body || typeof response.body[Symbol.asyncIterator] !== 'function') throw new Error('DISA inventory response is not a bounded stream');
    const chunks = []; let count = 0;
    for await (const chunk of response.body) {
      if (controller.signal.aborted) throw new Error('DISA guest inventory deadline exceeded');
      count += chunk.byteLength;
      if (count > maximum) throw new Error('DISA inventory exceeds its byte bound');
      chunks.push(Buffer.from(chunk));
    }
    // Native fetch may decompress the body; Content-Length then describes the
    // wire representation. Bound consumed bytes regardless; compare only identity.
    if (!count || (!response.headers.get('content-encoding') && length !== null && count !== Number(length))) {
      throw new Error('Truncated DISA inventory response');
    }
    return { bytes: Buffer.concat(chunks, count), resolvedUrl: response.url,
      requestFingerprint: DISA_PUBLIC_REQUEST_FINGERPRINT, observedAt: new Date().toISOString() };
  };
  try { return await Promise.race([operation(), deadline]); }
  finally { clearTimeout(timeout); controller.abort(); }
}

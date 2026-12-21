import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomically } from './write-json-atomically.mjs';

const SUBDIR = 'github-etag-v1';
const MAX_CACHED_BYTES = 4 * 1024 * 1024;
const HEADER_ALLOWLIST = new Set([
  'content-type',
  'etag',
  'last-modified',
  'x-github-media-type',
]);

function cacheFilePath(cachePath, url, accept) {
  const key = createHash('sha256')
    .update(`${url}\0${String(accept || '').trim().toLowerCase()}`)
    .digest('hex');
  return join(cachePath, SUBDIR, `${key}.json`);
}

function isSafeGithubApiUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:'
      && parsed.hostname === 'api.github.com'
      && !parsed.username
      && !parsed.password
      && !parsed.port;
  } catch {
    return false;
  }
}

/**
 * Reads a token-free cached GitHub API entry for conditional If-None-Match
 * revalidation. Fails closed (returns null) on missing, corrupt, or invalid entries.
 */
export function readGithubEtagEntry(cachePath, url, accept = '') {
  if (!cachePath || !isSafeGithubApiUrl(url)) return null;
  const filePath = cacheFilePath(cachePath, url, accept);
  if (!existsSync(filePath)) return null;
  try {
    const entry = JSON.parse(readFileSync(filePath, 'utf8'));
    if (
      entry?.schema_version !== 1
      || entry.url !== url
      || typeof entry.etag !== 'string'
      || !entry.etag.trim()
      || typeof entry.body_base64 !== 'string'
    ) {
      return null;
    }
    return entry;
  } catch {
    return null;
  }
}

/**
 * Persists only public GitHub API response metadata (url, accept, etag,
 * allowlisted response headers, and body bytes). Request headers and
 * Authorization credentials are never accepted or written.
 */
export function writeGithubEtagEntry(cachePath, { url, accept = '', responseHeaders, bodyBytes }) {
  if (!cachePath || !isSafeGithubApiUrl(url)) return false;
  const etag = responseHeaders?.get?.('etag')?.trim() || '';
  if (!etag) return false;
  const buffer = Buffer.isBuffer(bodyBytes) ? bodyBytes : Buffer.from(bodyBytes);
  if (buffer.byteLength > MAX_CACHED_BYTES) return false;

  const headers = {};
  if (responseHeaders && typeof responseHeaders.forEach === 'function') {
    responseHeaders.forEach((value, name) => {
      const lower = String(name).toLowerCase();
      if (HEADER_ALLOWLIST.has(lower)) headers[lower] = String(value);
    });
  } else {
    headers.etag = etag;
  }
  headers.etag = etag;

  mkdirSync(join(cachePath, SUBDIR), { recursive: true });
  writeJsonAtomically(cacheFilePath(cachePath, url, accept), {
    schema_version: 1,
    url,
    accept: String(accept || '').trim().toLowerCase(),
    etag,
    headers,
    body_base64: buffer.toString('base64'),
  });
  return true;
}

/**
 * Reconstructs a live-revalidated 200 Response from a 304 Not Modified answer
 * and the previously stored public bytes, marking x-local-cache-status as
 * "revalidated" so source-check receipts record live publisher confirmation.
 */
export function buildRevalidatedGithubResponse(entry, live304Headers) {
  const headers = new Headers(entry.headers || {});
  const freshEtag = live304Headers?.get?.('etag')?.trim();
  if (freshEtag) headers.set('etag', freshEtag);
  headers.set('x-local-cache-status', 'revalidated');
  return new Response(Buffer.from(entry.body_base64, 'base64'), {
    status: 200,
    statusText: 'OK',
    headers,
  });
}

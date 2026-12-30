#!/usr/bin/env node
// spec §7 — NARA CUI Registry deterministic ingestion. archives.gov/cui is a
// server-rendered Drupal site (not a JS shell, contrary to the earlier
// quarantine assumption): the category-list page has a real HTML table of
// Organizational Index Groupings each linking to a category-detail page, and
// every detail page carries two real, well-formed HTML tables — a
// description/marking key-value table and a Safeguarding-Authority /
// Basic-or-Specified / optional Banner-Marking / Sanctions table. This script parses
// both with a real HTML parser (node-html-parser) — no hand-authored
// category list, no regex-over-flattened-text guessing.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseHtml } from 'node-html-parser';
import { inputLedger } from './lib/accepted-inputs.mjs';
import { writeJsonAtomically } from './lib/write-json-atomically.mjs';
import { strictConditionalFetch } from './lib/strict-conditional-fetch.mjs';
import { cuiPublisherInventory } from '../tools/importers/cui-inventory.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIST_URL = 'https://www.archives.gov/cui/registry/category-list';
const CHANGE_LOG_URL = 'https://www.archives.gov/cui/registry/registry-change-log';
const MARKING_LIST_URL = 'https://www.archives.gov/cui/registry/category-marking-list';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function fetchText(url) {
  const response = await strictConditionalFetch(url);
  if (!response.ok) throw new Error(`fetch failed (${response.status}): ${url}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  return { get text() { return buffer.toString('utf8'); }, buffer, retrieved_at: new Date().toISOString() };
}

function cellText(cell) {
  return cell.text.replace(/\s+/g, ' ').trim();
}

export function parseCategoryList(html) {
  const root = parseHtml(html);
  const categories = [];
  for (const table of root.querySelectorAll('table')) {
    const rows = table.querySelectorAll('tr');
    if (rows.length === 0) continue;
    const headerCells = rows[0].querySelectorAll('th').map(cellText);
    if (!headerCells.some((h) => h.includes('Organizational Index Grouping'))) continue;
    for (const row of rows.slice(1)) {
      const cells = row.querySelectorAll('td');
      if (cells.length < 2) continue;
      const grouping = cellText(cells[0]);
      for (const link of cells[1].querySelectorAll('a')) {
        const href = link.getAttribute('href') || '';
        if (!href.includes('/cui/registry/category-detail/')) continue;
        const detail = new URL(href, LIST_URL);
        if (detail.protocol !== 'https:' || detail.hostname !== 'www.archives.gov' || detail.username || detail.password || detail.port || !detail.pathname.startsWith('/cui/registry/category-detail/')) continue;
        // NARA's own markup has at least one doubled-path link
        // (.../category-detail/cui/registry/category-detail/privileged-safety-info)
        // — repeatedly strip the leading prefix (with or without its slash,
        // since the second occurrence in a doubled href has none) so the
        // real trailing slug survives.
        let slug = detail.pathname.replace(/^\/+/, '');
        const prefixNoSlash = 'cui/registry/category-detail/';
        while (slug.startsWith(prefixNoSlash)) slug = slug.slice(prefixNoSlash.length);
        slug = slug.replace(/[/?#].*$/, '').replace(/\.html?$/i, '');
        if (!/^[a-z0-9-]+$/.test(slug)) continue;
        categories.push({ slug, title: cellText(link), grouping, detail_url: detail.href });
      }
    }
  }
  return categories;
}

export function parseCategoryDetail(html, slug) {
  const root = parseHtml(html);
  const h1 = root.querySelectorAll('h1').map((e) => e.text.trim())[0] || null;
  // NARA's markup is inconsistent about which heading level carries the
  // top-line banner marking (h2 on some pages, h3 on others) — match any.
  const headings = root.querySelectorAll('h1,h2,h3,h4').map((e) => e.text.replace(/\s+/g, ' ').trim());
  const bannerHeading = headings.find((t) => t.startsWith('Banner Marking'));
  const bannerMatch = bannerHeading?.match(/^Banner Marking(?: for (.*?))?:\s*(.*)$/);
  const banner_marking = bannerMatch ? bannerMatch[2].trim() || null : null;

  const fields = {};
  const tables = root.querySelectorAll('table');
  const infoTable = tables.find((table) =>
    table.querySelectorAll('tr').some((row) => row.querySelectorAll('td strong').length > 0),
  );
  if (infoTable) {
    for (const row of infoTable.querySelectorAll('tr')) {
      const cells = row.querySelectorAll('td');
      if (cells.length < 2) continue;
      const label = cellText(cells[0]).replace(/:$/, '');
      if (!label) continue;
      fields[label] = cellText(cells[1]);
    }
  }

  const authorities = [];
  for (const table of tables) {
    const rows = table.querySelectorAll('tr');
    const headers = (rows[0]?.querySelectorAll('th') || []).map(cellText);
    const hasBanner = headers.length >= 3 && /Authority/i.test(headers[0])
      && /Basic.*Specified/i.test(headers[1]) && /Banner.*Marking/i.test(headers[2]);
    // The two NATO tables omit the banner column. Their third field is sanctions.
    if (!hasBanner && !isDeepStrictEqual(headers, [
      'Safeguarding and/or Dissemination Authority', 'Basic or Specified', 'Sanctions',
    ])) continue;
    for (const row of rows.slice(1)) {
      const cells = row.querySelectorAll('td');
      if (cells.length < 3 || (!hasBanner && cells.length !== 3)) continue;
      const sanctions = cells[hasBanner ? 3 : 2];
      const authorityCell = cells[0];
      const link = authorityCell.querySelector('a');
      authorities.push({
        authority_citation: cellText(authorityCell),
        authority_url: link ? link.getAttribute('href') : null,
        basic_or_specified: cellText(cells[1]),
        banner_marking: hasBanner ? cellText(cells[2]) || null : null,
        sanctions: sanctions ? cellText(sanctions) || null : null,
      });
    }
    break;
  }

  const modifiedMatch = html.match(/<meta property="article:modified_time" content="([^"]*)"/);
  const anyBasic = authorities.some((row) => row.basic_or_specified === 'Basic');
  const anySpecified = authorities.some((row) => row.basic_or_specified === 'Specified');

  return {
    slug,
    title: h1 ? h1.replace(/^CUI Category:\s*/, '').trim() : null,
    banner_marking,
    ...(bannerMatch?.[1] ? { banner_marking_context: bannerMatch[1] } : {}),
    description: fields['Category Description'] || null,
    category_marking: fields['Category Marking'] || null,
    alternative_banner_markings: Object.fromEntries(
      Object.entries(fields).filter(([label]) => label.startsWith('Alternative Banner Marking')),
    ),
    authorities,
    designation: anyBasic && anySpecified ? 'MIXED' : anySpecified ? 'CUI-SPECIFIED' : anyBasic ? 'CUI-BASIC' : 'UNKNOWN',
    last_modified: modifiedMatch ? modifiedMatch[1] : null,
  };
}

// NARA's category identity and markings remain authoritative even when its
// linked detail URL is broken. This does not fabricate the unavailable detail.
export function parseRegistryMarkingIdentity(html, slug) {
  const rows = parseHtml(html).querySelectorAll('table tr').filter((row) => {
    const href = row.querySelector('td a')?.getAttribute('href') || '';
    return href.replace(/[?#].*$/, '').split('/').at(-1) === slug;
  });
  if (rows.length !== 1) throw new Error(`Official marking table has ${rows.length} identities for ${slug}`);
  const cells = rows[0].querySelectorAll('td');
  if (cells.length !== 5) throw new Error(`Unexpected official marking-table columns for ${slug}`);
  const [title, specified, basic, marking, grouping] = cells.map(cellText);
  if (!title || !marking || !grouping || (!specified && !basic)) throw new Error(`Incomplete official marking identity for ${slug}`);
  return { title, grouping, designation: specified && basic ? 'MIXED' : specified ? 'CUI-SPECIFIED' : 'CUI-BASIC',
    banner_marking: specified || basic, category_marking: marking,
    description: `${title} (${marking}); ${specified ? `specified banner marking: ${specified}` : `basic banner marking: ${basic}`}; organizational index grouping: ${grouping}.`,
    alternative_banner_markings: {}, authorities: [], last_modified: null };
}

export function validateNaraCandidate(manifest, previous = { results: [] }) {
  const failures = Array.from(manifest.results).filter((entry) => entry?.status !== 'OK');
  const knownMissing = new Set(previous.results.filter((entry) => entry.status === 'FAILED').map((entry) => entry.slug));
  const lost = previous.results.filter((entry) => entry.status === 'OK')
    .filter((entry) => !manifest.results.some((next) => next?.slug === entry.slug && next.status === 'OK'));
  if (failures.some((entry) => !entry || !knownMissing.has(entry.slug)) || lost.length || manifest.results.length !== manifest.total_entries || !manifest.change_log || manifest.change_log.status === 'FAILED') {
    throw new Error(`NARA CUI refresh incomplete: ${failures.length} detail failure(s); ${lost.length} previously accepted details lost; change log ${manifest.change_log?.status === 'FAILED' ? 'failed' : 'retrieved'}; ${failures.map((entry) => entry?.error || entry?.slug || 'missing detail').join('; ')}`);
  }
  for (const prior of previous.results.filter((entry) => entry.status === 'OK')) {
    const candidate = manifest.results.find((entry) => entry.slug === prior.slug);
    if ((prior.authorities?.length || 0) > (candidate.authorities?.length || 0)
      || (prior.description && !candidate.description)) throw new Error(`NARA CUI source meaning lost: ${prior.slug}`);
    if (!prior.sha256 || prior.sha256 !== candidate.sha256 || prior.byte_length !== candidate.byte_length) continue;
    for (const field of ['title', 'description', 'designation', 'banner_marking', 'category_marking', 'alternative_banner_markings', 'authorities']) {
      if (!isDeepStrictEqual(prior[field] ?? null, candidate[field] ?? null)) throw new Error(`NARA CUI unchanged publisher bytes changed ${field}: ${prior.slug}`);
    }
  }
}

export async function fetchNaraCuiRegistry({ concurrency = 8 } = {}) {
  const ledger = inputLedger();
  const previous = JSON.parse(readFileSync(join(ROOT, 'data', 'nara-cui-registry-manifest.json'), 'utf8'));
  const bySlug = new Map(previous.results.map(entry => [entry.slug, entry]));
  const list = await fetchText(LIST_URL);
  const listBuffer = list.buffer;
  const listHash = sha256(listBuffer);
  const categories = ledger.matches('categories', listHash, () => [previous.category_index])
    ? previous.category_index : parseCategoryList(list.text);
  ledger.record('categories', listHash, () => [categories]);
  if (categories.length === 0) throw new Error('NARA CUI category-list parse found 0 categories — page structure may have changed');

  const results = new Array(categories.length);
  let cursor = 0;
  async function worker() {
    while (cursor < categories.length) {
      const index = cursor;
      cursor += 1;
      const entry = categories[index];
      try {
        const response = await fetchText(entry.detail_url);
        const { buffer, retrieved_at } = response;
        const checksum = sha256(buffer);
        const inputs = [entry, checksum];
        const prior = bySlug.get(entry.slug);
        if (ledger.matches('detail', inputs, () => [prior])) {
          results[index] = prior;
          continue;
        }
        const detail = parseCategoryDetail(response.text, entry.slug);
        results[index] = {
          ...entry,
          ...detail,
          title: detail.title || entry.title,
          detail_url: entry.detail_url,
          byte_length: buffer.length,
          sha256: checksum,
          retrieved_at: prior?.sha256 === checksum && prior.retrieved_at || retrieved_at,
          status: 'OK',
        };
        ledger.record('detail', inputs, () => [results[index]]);
      } catch (error) {
        if (/\(404\)/.test(error.message)) {
          try {
            const markings = await fetchText(MARKING_LIST_URL);
            const identity = parseRegistryMarkingIdentity(markings.text, entry.slug);
            results[index] = { ...entry, ...identity, status: 'OK', detail_url: MARKING_LIST_URL,
              byte_length: markings.buffer.length, sha256: sha256(markings.buffer),
              detail_status: 'UNKNOWN', detail_unavailable_reason: error.message,
              identity_evidence: 'Official NARA category marking table; unavailable detail prose and safeguarding authorities are not reconstructed.' };
          } catch (fallbackError) {
            results[index] = { ...entry, status: 'FAILED', error: `${error.message}; marking identity: ${fallbackError.message}` };
          }
        } else results[index] = { ...entry, status: 'FAILED', error: error.message };
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));

  let changeLog;
  try {
    const { buffer } = await fetchText(CHANGE_LOG_URL);
    changeLog = {
      url: CHANGE_LOG_URL,
      byte_length: buffer.length,
      sha256: sha256(buffer),
      // The change log itself is a long-form HTML narrative (dated entries),
      // not a structured table — recorded as an attested supplemental
      // artifact rather than parsed row-by-row.
      note: 'attested (byte-verified); narrative HTML, not parsed into structured rows',
    };
  } catch (error) {
    changeLog = { url: CHANGE_LOG_URL, status: 'FAILED', error: error.message };
  }

  const okCount = results.filter((r) => r.status === 'OK').length;
  const manifest = {
    generated_at: new Date().toISOString(),
    source: LIST_URL,
    list_page: {
      url: LIST_URL,
      byte_length: listBuffer.length,
      sha256: listHash,
    },
    change_log: changeLog,
    category_index: categories,
    total_entries: categories.length,
    ok_count: okCount,
    failed_count: results.length - okCount,
    results,
  };

  validateNaraCandidate(manifest, previous);
  const registryPath = join(ROOT, 'data', 'source-registry.json');
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  const regulation = registry.artifacts?.find((entry) => entry.id === 'artifact-isoo-cui-regulation');
  if (!regulation) throw new Error('Missing official CUI regulation artifact.');
  const regulationEvidence = await fetchText(regulation.artifact_url);
  if (`sha256:${sha256(regulationEvidence.buffer)}` !== regulation.sha256 || regulationEvidence.buffer.length !== regulation.byte_length) throw new Error('CUI regulation byte evidence changed; refresh its registered source before accepting the inventory.');
  const inputs = [listHash, regulation.artifact_url, regulation.sha256];
  manifest.publisher_inventory = ledger.matches('inventory', inputs, () => [previous.publisher_inventory])
    ? previous.publisher_inventory : cuiPublisherInventory(list.text, regulationEvidence.text, regulation.artifact_url);
  ledger.record('inventory', inputs, () => [manifest.publisher_inventory]);
  const artifact = registry.artifacts?.find(
    (entry) => entry.id === 'artifact-nara-cui-registry',
  );
  if (!artifact) throw new Error('Missing artifact-nara-cui-registry in source registry.');
  // A successful recheck is recorded in the receipt. Do not invent a new
  // registry edition on every run, or force a downstream catalog rebuild.
  if (artifact.sha256 !== `sha256:${listHash}`) {
    artifact.version = new Date().toISOString().slice(0, 10);
    artifact.retrieved_at = artifact.version;
  }
  artifact.byte_length = listBuffer.length;
  artifact.sha256 = `sha256:${listHash}`;
  if (isDeepStrictEqual({ ...manifest, generated_at: previous.generated_at }, previous)) {
    manifest.generated_at = previous.generated_at;
  } else writeJsonAtomically(join(ROOT, 'data', 'nara-cui-registry-manifest.json'), manifest);
  writeJsonAtomically(registryPath, registry);
  ledger.save();

  return manifest;
}

if (process.argv[1]?.includes('fetch-nara-cui-registry.mjs')) {
  fetchNaraCuiRegistry()
    .then((manifest) =>
      console.log(`Wrote ${manifest.total_entries} NARA CUI categories (${manifest.ok_count} OK, ${manifest.failed_count} failed) to data/nara-cui-registry-manifest.json`),
    )
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractNistPagesInventory } from './lib/nist-pages-discovery.mjs';
import { strictConditionalFetch } from './lib/strict-conditional-fetch.mjs';
import { fileProjection } from './lib/accepted-inputs.mjs';
import { writeJsonAtomically } from './lib/write-json-atomically.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'nist-pages-discovery.json');
const SOURCE_URL = 'https://pages.nist.gov/pages-root/';

async function main() {
  const response = await strictConditionalFetch(SOURCE_URL, {
    headers: { 'User-Agent': 'ControlAtlas-ingestion/1.0 (+https://github.com/rambulls/control-atlas)' },
  });
  if (!response.ok) throw new Error(`NIST Pages discovery failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const checksum = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  const projection = fileProjection('nist-pages', [SOURCE_URL, checksum], [OUT]);
  if (projection.reused) return;
  const entries = extractNistPagesInventory(bytes.toString('utf8'), SOURCE_URL);
  if (entries.length < 200) throw new Error(`NIST Pages discovery unexpectedly returned only ${entries.length} projects`);

  let retrievedAt = new Date().toISOString();
  if (existsSync(OUT)) {
    const previous = JSON.parse(readFileSync(OUT, 'utf8'));
    if (previous.source?.sha256 === checksum) retrievedAt = previous.source.retrieved_at;
  }
  const candidates = entries.filter((entry) => entry.disposition === 'candidate').length;
  const output = {
    schema_version: '1.0',
    source: {
      url: SOURCE_URL,
      retrieved_at: retrievedAt,
      byte_length: bytes.length,
      sha256: checksum,
    },
    reconciliation: {
      discovered_projects: entries.length,
      candidate_projects: candidates,
      excluded_projects: entries.length - candidates,
      classified_projects: entries.length,
    },
    entries,
  };
  writeJsonAtomically(OUT, output);
  projection.commit();
  console.log(`Discovered ${entries.length} NIST Pages projects (${candidates} cybersecurity/governance candidates).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

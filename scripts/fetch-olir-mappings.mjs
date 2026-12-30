#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, fileProjection } from './lib/accepted-inputs.mjs';
import { build80053To800171Map, OSCAL_171_URL } from '../tools/relationship-builders/800-171-mapping-adapter.mjs';
import { build80053ToCsf20Map, build800171ToCsf20Map, CSF_53_URL, CSF_171_URL, fetchBuffer } from '../tools/relationship-builders/olir-adapter.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export async function fetchOlirMappings({ root = ROOT, fetchImpl, receiptPath } = {}) {
  const candidates = await Promise.all([
    ['csf_relationships', '800-53-to-csf', CSF_53_URL, build80053ToCsf20Map],
    ['map171_relationships', '800-53-to-800-171', OSCAL_171_URL, build80053To800171Map],
    ['csf171_relationships', '800-171-to-csf', CSF_171_URL, build800171ToCsf20Map],
  ].map(async ([name, file, url, build]) => {
    const buffer = await fetchBuffer(url, fetchImpl);
    const path = join(root, 'maps', file + '.json');
    const projection = fileProjection(file, [url, digest(buffer)], [path], { receiptPath });
    return { name, projection, path, document: projection.reused ? null : await build({ buffer }) };
  }));
  const results = {};
  for (const { name, projection, path, document } of candidates) {
    if (document) {
      writeFileSync(path, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
      projection.commit();
    }
    results[name] = document?.relationships.length ?? 'unchanged';
  }
  return results;
}

if (process.argv[1]?.includes('fetch-olir-mappings.mjs')) {
  fetchOlirMappings()
    .then((result) => console.log(JSON.stringify(result)))
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

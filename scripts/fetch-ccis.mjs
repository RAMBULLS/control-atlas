#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { parseCciXml } from '../tools/importers/cci-adapter.mjs';
import { writeCciDiffReport } from '../tools/importers/cci-diff-report.mjs';
import { fetchDisaPublicInventoryBytes, strictConditionalFetch } from './lib/strict-conditional-fetch.mjs';
import { writeJsonAtomically } from './lib/write-json-atomically.mjs';
import { fileProjection, inputLedger, projectInput } from './lib/accepted-inputs.mjs';
import { assertCciInventory } from './lib/cci-inventory.mjs';
import { approvedDisaArchive, DISA_INITIAL_INVENTORY_BASELINE, parseDisaPublicInventory,
  selectDisaCciArchive } from './lib/disa-public-inventory.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const retainedUrl = (root = ROOT) => JSON.parse(readFileSync(join(root, 'data/source-registry.json')))
  .artifacts.find(row => row.id === 'artifact-disa-cci-list')?.artifact_url;

function checksum(value) {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}

async function fetchArchive({ fetchImpl, inventoryFetchImpl, ledger, root = ROOT } = {}) {
  const transport = inventoryFetchImpl || fetchImpl;
  const response = await fetchDisaPublicInventoryBytes(transport ? { fetchImpl: transport } : {});
  const prior = JSON.parse(readFileSync(join(root, 'data/disa-artifact-manifest.json')));
  const baselineCount = prior.public_inventory?.reconciliation?.record_count ?? DISA_INITIAL_INVENTORY_BASELINE;
  const binding = [response.requestFingerprint, response.resolvedUrl, baselineCount, checksum(response.bytes)];
  const url = approvedDisaArchive(projectInput(ledger, 'cci-discovery', binding, ledger?.active ? retainedUrl(root) : null,
    () => selectDisaCciArchive(parseDisaPublicInventory(response.bytes, { ...response, baselineCount }))));
  const download = await (fetchImpl || strictConditionalFetch)(url);
  if (download.status !== 200) throw new Error(`CCI download failed: ${download.status} ${download.statusText}`);
  const buffer = new Uint8Array(await download.arrayBuffer());
  return { buffer, archiveChecksum: checksum(buffer), url };
}

function extractXml({ buffer, archiveChecksum, url }) {
  const members = [];
  const archive = unzipSync(buffer, { filter: ({ name }) => {
    if (!/\.xml$/i.test(name)) return false;
    members.push(name);
    return true;
  } });
  if (members.length !== 1) throw new Error('CCI archive must contain one XML list');
  // The XML root and its complete set of native IDs are checked separately.
  const xml = strFromU8(archive[members[0]]);
  return { xml, archiveChecksum, archiveByteLength: buffer.length, url };
}

export async function fetchCcis(options = {}) {
  const { xml, archiveChecksum, archiveByteLength, url } = options.xml
    ? { xml: options.xml, archiveChecksum: checksum(options.xml), url: retainedUrl() }
    : extractXml(options.archive ?? await fetchArchive(options));
  const parsed = parseCciXml(xml);
  const sourceChecksum = archiveChecksum;
  const records = parsed.records.map((record) => ({
    ...record,
    source: { ...record.source, checksum: sourceChecksum },
  }));

  const catalog = {
    schema_version: '2.0',
    source_key: 'disa-cci-list',
    source_artifact: url,
    source_version: parsed.version,
    snapshot_date: parsed.publish_date,
    checksum: sourceChecksum,
    publisher_inventory: {
      ...assertCciInventory(xml, records), publisher_version: parsed.version,
      source_sha256: archiveByteLength ? archiveChecksum : null,
      source_byte_length: archiveByteLength || null,
      ...(!archiveByteLength ? { source_evidence_reason: 'Injected XML has no downloaded archive attestation' } : {}),
    },
    records,
  };

  const mappings = {
    schema_version: '2.0',
    source_key: 'disa-cci-nist-references',
    source_artifact: url,
    source_version: parsed.version,
    snapshot_date: parsed.publish_date,
    checksum: sourceChecksum,
    provenance: 'Official DISA CCI List NIST SP 800-53 Revision 5 references',
    relationships: parsed.relationships,
  };

  if (!parsed.version || !parsed.publish_date) {
    throw new Error('CCI XML missing version or publish date metadata');
  }

  return { catalog, mappings };
}

async function main() {
  const root = ROOT;
  const ledger = inputLedger();
  const archive = await fetchArchive({ ledger });
  ledger.save();
  const projection = fileProjection('cci', [archive.url, archive.archiveChecksum],
    [join(root, 'data/ccis.json'), join(root, 'maps/cci-to-800-53.json')]);
  if (projection.reused) return;
  const result = await fetchCcis({ archive });
  // The diff must read the previous catalog before the new file replaces it.
  const diff = writeCciDiffReport(result.catalog);
  writeJsonAtomically(join(root, 'data', 'ccis.json'), result.catalog);
  writeJsonAtomically(join(root, 'maps', 'cci-to-800-53.json'), result.mappings);
  projection.commit();
  console.log(`Wrote ${result.catalog.records.length} official CCI records and ${result.mappings.relationships.length} CCI-to-control references`);
  if (diff) {
    console.log(`CCI diff: +${diff.added_count} / -${diff.removed_count}`);
  }
}

if (process.argv[1]?.includes('fetch-ccis.mjs')) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

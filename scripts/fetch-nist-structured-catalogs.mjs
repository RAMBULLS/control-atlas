#!/usr/bin/env node
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync } from 'node:fs';
import { nativeFiles, publishedBytes, saveNativeInventory } from './lib/publisher-native-proof.mjs';
import { fileProjection } from './lib/accepted-inputs.mjs';
import { writeJsonAtomically } from './lib/write-json-atomically.mjs';
import { strictConditionalFetch } from './lib/strict-conditional-fetch.mjs';
import {
  nistStructuredSha256,
  parseNistIoTRequirementWorkbooks,
  parseNistMobileThreatCatalogue,
} from '../tools/importers/nist-structured-catalog-adapter.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = join(ROOT, 'data', 'curated', 'nist-structured-catalogs');
const MANIFEST = join(OUTPUT, 'source-manifest.json');
const SOURCES = {
  iot_sp80053: {
    source_key: 'nist-iot-requirements-80053-mapping-draft',
    url: 'https://pages.nist.gov/IoT-Device-Cybersecurity-Requirement-Catalogs/InformativeReferences/files/DRAFT_NIST_IoT_Device_Cybersecurity_Requirements_Catalog_to_800-53.xlsx',
    format: 'xlsx',
    mapping_kind: 'sp_800_53',
  },
  iot_csf: {
    source_key: 'nist-iot-requirements-csf11-mapping-draft',
    url: 'https://pages.nist.gov/IoT-Device-Cybersecurity-Requirement-Catalogs/InformativeReferences/files/DRAFT_NIST_IoT_Device_Cybersecurity_Requirements_Catalog_to_Cybersecurity_Framework.xlsx',
    format: 'xlsx',
    mapping_kind: 'csf_1_1',
  },
  mtc_json: {
    source_key: 'nist-mobile-threat-catalogue',
    url: 'https://pages.nist.gov/mobile-threat-catalogue/mtc-data.json',
    format: 'json',
  },
  mtc_csv: {
    source_key: 'nist-mobile-threat-catalogue-cve-list',
    url: 'https://pages.nist.gov/mobile-threat-catalogue/mtc-cve-list.csv',
    format: 'csv',
  },
};

async function fetchBytes(source) {
  const response = await strictConditionalFetch(source.url, {
    headers: { 'User-Agent': 'Control-Atlas-source-integrity' },
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`${source.source_key} fetch failed: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

function priorRetrievedAt(sourceKey, checksum) {
  try {
    const prior = JSON.parse(readFileSync(MANIFEST, 'utf8'));
    return prior.sources.find((entry) => entry.source_key === sourceKey && entry.sha256 === checksum)?.retrieved_at || null;
  } catch {
    return null;
  }
}

const OWNER = 'fetch-nist-structured-catalogs';
async function main() {
  mkdirSync(OUTPUT, { recursive: true });
  const downloaded = {};
  const manifestSources = [];
  for (const [key, source] of Object.entries(SOURCES)) {
    const bytes = await fetchBytes(source);
    downloaded[key] = bytes;
    const checksum = nistStructuredSha256(bytes);
    manifestSources.push({
      ...source,
      sha256: checksum,
      byte_length: bytes.length,
    });
  }
  const projection = fileProjection('structured-catalogs', manifestSources,
    [MANIFEST, join(OUTPUT, 'iot-requirements.json'), join(OUTPUT, 'mobile-threats.json'),
      ...nativeFiles(OWNER).map(file => join(ROOT, file))]);
  if (projection.reused) return;
  for (const source of manifestSources) {
    source.retrieved_at = priorRetrievedAt(source.source_key, source.sha256) || new Date().toISOString();
  }
  const iot = await parseNistIoTRequirementWorkbooks(
    downloaded.iot_sp80053,
    downloaded.iot_csf,
    { sp80053: SOURCES.iot_sp80053, csf: SOURCES.iot_csf },
  );
  const mobile = parseNistMobileThreatCatalogue(
    downloaded.mtc_json,
    downloaded.mtc_csv,
    { json: SOURCES.mtc_json, csv: SOURCES.mtc_csv },
  );
  if (projection.active) {
    const { mobileInventory, iotInventory } = await import('../tools/importers/native-unit-inventories.mjs');
    const evidence = key => {
      const row = manifestSources.find(item => item.source_key === SOURCES[key].source_key);
      return publishedBytes(row.source_key, row.url, row.sha256, row.byte_length, row.retrieved_at);
    };
    const workbooks = ['iot_sp80053', 'iot_csf'];
    const units = await iotInventory(workbooks.map(key => ({ id: SOURCES[key].source_key, bytes: downloaded[key] })));
    saveNativeInventory(ROOT, OWNER, 'nist-iot-cybersecurity', units, workbooks.map(evidence));
    saveNativeInventory(ROOT, OWNER, 'nist-mobile-threats', mobileInventory(JSON.parse(downloaded.mtc_json)),
      [evidence('mtc_json'), evidence('mtc_csv')]);
  }
  writeJsonAtomically(join(OUTPUT, 'iot-requirements.json'), { schema_version: '1.0', records: iot.records });
  writeJsonAtomically(join(OUTPUT, 'mobile-threats.json'), { schema_version: '1.0', records: mobile.records });
  writeJsonAtomically(MANIFEST, {
    schema_version: '1.0',
    sources: manifestSources,
    reconciliation: { iot: iot.reconciliation, mobile_threats: mobile.reconciliation },
  });
  projection.commit();
  console.log(JSON.stringify({ iot: iot.reconciliation, mobile_threats: mobile.reconciliation }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

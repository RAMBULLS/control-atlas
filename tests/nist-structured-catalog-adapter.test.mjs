import { projectNativeCatalogRecord } from '../tools/importers/framework-adapters.mjs';
import mobileSource from '../data/curated/nist-structured-catalogs/mobile-threats.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { assertPublisherVolume } from './helpers/publisher-volume.mjs';

import { parseNistMobileThreatCatalogue, mobileBibliographicReferences, mobilePublishedExample } from '../tools/importers/nist-structured-catalog-adapter.mjs';
import bibliography from '../data/curated/nist-structured-catalogs/mobile-bibliography.json' with { type: 'json' };

const manifest = JSON.parse(readFileSync('data/curated/nist-structured-catalogs/source-manifest.json', 'utf8'));
const iot = JSON.parse(readFileSync('data/curated/nist-structured-catalogs/iot-requirements.json', 'utf8'));
const mobile = mobileSource;

test('Mobile Threat bibliography resolves every published marker and retains ambiguous numbers', () => {
  const definitions = new Map();
  for (const entry of bibliography.entries) definitions.set(entry.number, (definitions.get(entry.number) || 0) + 1);
  assert.equal(bibliography.entries.length, 257);
  assert.equal(definitions.size, 255);
  assert.deepEqual([...definitions].filter(([, count]) => count > 1).map(([number]) => number), ['250', '251']);
  const used = new Set();
  let markers = 0;
  for (const record of mobile.records) {
    const numbers = [...JSON.stringify([record.threat_origin, record.exploit_examples, record.countermeasures]).matchAll(/\[\^?(\d+)\]/g)].map((match) => match[1]);
    markers += numbers.length;
    for (const number of numbers) used.add(number);
    const references = mobileBibliographicReferences(record);
    assert.equal(references.length, [...new Set(numbers)].reduce((sum, number) => sum + definitions.get(number), 0));
    assert.ok(references.every((reference) => reference.links[0].url === bibliography.source.url));
  }
  assert.equal(markers, 388);
  assert.equal(used.size, 230);
  const app = mobile.records.find((record) => record.id === 'APP-7');
  const raw = JSON.parse(app.source_fragments.find((fragment) => fragment.field === 'ExploitExample').text);
  assert.deepEqual(app.exploit_examples, raw.map(mobilePublishedExample));
  assert.ok(app.exploit_examples[0].includes('[^75]'));
  assert.ok(!app.exploit_examples.some((example) => example.includes('[object Object]')));
  for (const number of ['250', '251']) {
    const references = mobileBibliographicReferences({ threat_origin: `[${number}]` });
    assert.equal(references.length, 2);
    assert.ok(references.every((reference) => reference.text.includes('more than one citation')));
  }
});

test('NIST IoT workbooks reconcile every publisher row without synthetic records', () => {
  const reconciliation = manifest.reconciliation.iot;
  assert.equal(reconciliation.workbooks_discovered, 2);
  assert.equal(reconciliation.workbooks_ingested, 2);
  assert.equal(reconciliation.workbooks_failed, 0);
  // Raw workbooks are not retained: check stored publisher row evidence and
  // projection consistency, without calling a normalized recount raw discovery.
  for (const sheets of [reconciliation.primary_worksheets, reconciliation.supplemental_worksheets]) {
    assert.ok(sheets.length > 0);
    assert.equal(new Set(sheets.map((sheet) => sheet.worksheet)).size, sheets.length);
    for (const sheet of sheets) {
      assert.ok(Number.isInteger(sheet.source_rows) && sheet.source_rows > 0);
      assert.equal(sheet.parsed_rows, sheet.source_rows, sheet.worksheet);
    }
  }
  assert.equal(new Set(iot.records.map((record) => record.id)).size, iot.records.length);
  assert.equal(reconciliation.records, iot.records.length);
  assert.equal(reconciliation.mapped_records, iot.records.filter((record) => record.publisher_mappings.length).length);
  assert.equal(reconciliation.published_mapping_assertions, iot.records.reduce((sum, record) => sum + record.publisher_mappings.length, 0));
  assert.equal(reconciliation.graph_eligible_80053_relationships, iot.records.reduce((sum, record) => sum + record.relationships.filter((mapping) => mapping.target_catalog === 'nist-800-53').length, 0));
  assert.equal(reconciliation.graph_eligible_csf11_relationships, iot.records.reduce((sum, record) => sum + record.relationships.filter((mapping) => mapping.target_catalog === 'nist-csf-1.1').length, 0));
  for (const record of iot.records) {
    assert.ok(record.id);
    assert.equal(record.publisher_mappings.length, record.relationships.length + (record.unresolved_mappings || []).length);
    assert.ok(record.relationships.every((mapping) => ['nist-800-53', 'nist-csf-1.1'].includes(mapping.target_catalog)));
    const expectedMappings = record.source_fragments.filter((fragment) => fragment.field === 'mapping').flatMap((fragment) => {
      const source = manifest.sources.find((entry) => entry.source_key === fragment.source_key);
      assert.ok(source);
      const pattern = source.mapping_kind === 'sp_800_53' ? /\b[A-Z]{2,3}-\d+\b/g : /\b[A-Z]{2}\.[A-Z]{2}-\d+\b/g;
      return [...new Set(fragment.text.match(pattern) || [])].map((id) =>
        `${fragment.source_key}:${id.replace(/-0+(\d+)/, '-$1')}`);
    });
    assert.deepEqual(record.publisher_mappings.map((mapping) => `${mapping.source_id}:${mapping.target_id}`).sort(), expectedMappings.sort());
  }
  assert.equal(reconciliation.synthetic_records, 0);
  assertPublisherVolume('nist-iot-cybersecurity', 'data/curated/nist-structured-catalogs/iot-requirements.json', iot.records.length);
  assert.ok(iot.records.every((record) => record.parent_id && record.source_fragments.length > 0));
  assert.ok(iot.records.every((record) => record.source_fragments.every((fragment) => fragment.sheet && fragment.cell)));
  assert.equal(iot.records.filter((record) => record.description && record.description === record.title).length, 0);
});

test('NIST Mobile Threat JSON and CSV reconcile threats, categories, blanks, and CVEs', () => {
  const reconciliation = manifest.reconciliation.mobile_threats;
  const threats = mobile.records.filter((record) => record.type === 'mobile_threat');
  const categories = mobile.records.filter((record) => record.type === 'mobile_threat_category');
  const sourceIds = [];
  const sourceCategories = new Set();
  const sourceCves = new Set();
  const sourceIndexes = new Set();
  for (const threat of threats) {
    const fields = Object.fromEntries(threat.source_fragments.map((fragment) => {
      assert.equal(fragment.checksum, `sha256:${createHash('sha256').update(fragment.text).digest('hex')}`);
      return [fragment.field, JSON.parse(fragment.text)];
    }));
    assert.ok(fields.ThreatID);
    sourceIds.push(fields.ThreatID.trim());
    assert.equal(threat.id, fields.ThreatID.trim());
    sourceCategories.add(fields.ThreatCategory?.trim() || 'Uncategorized');
    const cves = [...new Set([fields.CVEExample].flat().flatMap((value) => String(value ?? '').match(/CVE-\d{4}-\d+/g) || []))].sort();
    assert.deepEqual([...threat.cve_examples].sort(), cves);
    cves.forEach((id) => sourceCves.add(id));
    const index = Number(threat.locator.match(/#\/(\d+)$/)?.[1]);
    assert.ok(Number.isInteger(index) && index >= 0 && index < reconciliation.json_rows_discovered);
    assert.ok(!sourceIndexes.has(index));
    sourceIndexes.add(index);
    assert.ok(categories.some((category) => category.id === threat.parent_id && category.title === (fields.ThreatCategory?.trim() || 'Uncategorized')));
  }
  assert.ok(threats.length > 0);
  assert.equal(new Set(sourceIds).size, threats.length);
  assert.equal(new Set(mobile.records.map((record) => record.id)).size, mobile.records.length);
  assert.deepEqual(categories.map((record) => record.title).sort(), [...sourceCategories].sort());
  assert.ok(Number.isInteger(reconciliation.blank_rows_excluded) && reconciliation.blank_rows_excluded >= 0);
  assert.equal(reconciliation.json_rows_discovered - reconciliation.blank_rows_excluded, sourceIds.length);
  assert.equal(reconciliation.threats_ingested, threats.length);
  assert.equal(reconciliation.categories_ingested, categories.length);
  assert.equal(reconciliation.total_records, mobile.records.length);
  assert.equal(reconciliation.expected_records, reconciliation.json_rows_discovered + sourceCategories.size);
  assert.equal(reconciliation.expected_records - reconciliation.blank_rows_excluded, mobile.records.length);
  assert.equal(reconciliation.unique_cves_reconciled, sourceCves.size);
  assert.ok(reconciliation.csv_rows_discovered >= sourceCves.size);
  assert.equal(reconciliation.synthetic_records, 0);
  assertPublisherVolume('nist-mobile-threats', 'data/curated/nist-structured-catalogs/mobile-threats.json', mobile.records.length);
  assert.ok(mobile.records.every((record) => record.parent_id));
  assert.ok(mobile.records.filter((record) => record.type === 'mobile_threat').every((record) => record.source_fragments.length > 0));
});

test('NIST Mobile threats do not turn an absent publisher origin into synthetic prose', () => {
  const source = {
    json: { source_key: 'mobile-json', url: 'https://example.invalid/mobile.json' },
  };
  const result = parseNistMobileThreatCatalogue(
    Buffer.from(JSON.stringify([{
      ThreatID: 'APP-0',
      Threat: 'Eavesdropping on Unencrypted App Traffic',
      ThreatCategory: 'Vulnerable Applications',
      ThreatOrigin: '',
      ExploitExample: [],
      CVEExample: [],
      PossibleCountermeasures: [],
    }])),
    Buffer.from('CVE\n'),
    source,
  );
  const threat = result.records.find((record) => record.id === 'APP-0');
  assert.equal(threat.description, '');
  assert.equal(threat.title, 'Eavesdropping on Unencrypted App Traffic');
});

test('every discovered NIST structured asset has an explicit ingestion disposition', () => {
  const triage = JSON.parse(readFileSync('data/nist-structured-asset-triage.json', 'utf8'));
  const discoveryBytes = readFileSync('data/nist-structured-asset-discovery.json');
  const discovery = JSON.parse(discoveryBytes);
  assert.equal(triage.source_inventory_sha256, `sha256:${createHash('sha256').update(discoveryBytes).digest('hex')}`);
  assert.ok(discovery.assets.length > 0);
  assert.equal(new Set(triage.assets.map((asset) => asset.url)).size, triage.assets.length);
  assert.deepEqual(triage.assets.map((asset) => asset.url).sort(), discovery.assets.map((asset) => asset.url).sort());
  assert.equal(triage.reconciliation.assets_discovered, discovery.assets.length);
  assert.equal(discovery.reconciliation.structured_assets_discovered, discovery.assets.length);
  assert.equal(triage.reconciliation.assets_classified, triage.assets.length);
  assert.equal(triage.reconciliation.unclassified_assets, 0);
  const statuses = ['ingested_catalog', 'redundant_representation', 'queued_resource', 'out_of_scope'];
  assert.ok(triage.assets.every((asset) => statuses.includes(asset.status)));
  for (const status of statuses) assert.equal(triage.reconciliation[status] || 0, triage.assets.filter((asset) => asset.status === status).length);
  assert.ok(triage.assets.every((asset) => asset.reason && Object.hasOwn(asset, 'target')));
});


test('native Mobile projection preserves source fragments and resolves cached object examples without rewriting captured data', () => {
  const records = JSON.parse(readFileSync('data/nist-mobile-threats.json', 'utf8')).records;
  const original = structuredClone(records);
  for (const record of records) {
    const projected = projectNativeCatalogRecord(record, 'nist-mobile-threats');
    assert.deepEqual(projected.metadata.source_fragments, record.metadata.source_fragments);
    assert.deepEqual(projected.metadata.bibliography, mobileBibliographicReferences(projected.metadata));
    assert.equal(projected.source.locator, record.source.locator);
    assert.ok(!projected.metadata.exploit_examples.some(value => value.includes('[object Object]')));
  }
  assert.deepEqual(records, original);
  const cached = structuredClone(records.find(record => record.id === 'APP-7'));
  cached.metadata.exploit_examples = ['[object Object]'];
  assert.deepEqual(projectNativeCatalogRecord(cached, 'nist-mobile-threats'), projectNativeCatalogRecord(records.find(record => record.id === 'APP-7'), 'nist-mobile-threats'));
  cached.metadata.source_fragments.find(fragment => fragment.field === 'ExploitExample').text += ' ';
  assert.throws(() => projectNativeCatalogRecord(cached, 'nist-mobile-threats'), /Invalid Mobile source fragment/);
});

test('publisher CSV identity is preserved with quoted identifiers and empty physical lines', () => {
  const source = { json: { source_key: 'mobile-json', url: 'https://example.invalid/mobile.json' } };
  const rows = Buffer.from(JSON.stringify([{ ThreatID: 'APP-0', Threat: 'Fixture', CVEExample: ['CVE-2000-0000'] }]));
  const load = csv => parseNistMobileThreatCatalogue(rows, Buffer.from(csv), source);
  const result = load('\uFEFF"CVE"\r\n\r\n"CVE-2000-0000"\r\n');
  assert.equal(result.reconciliation.csv_rows_discovered, 1);
  assert.equal(result.reconciliation.unique_cves_reconciled, 1);
  assert.throws(() => load('CVE\nCVE-2000-0000\nextra\n'), /Invalid Mobile Threat Catalogue CSV/);
  assert.throws(() => load('CVE\nCVE-2000-0001\n'), /do not reconcile/);
});

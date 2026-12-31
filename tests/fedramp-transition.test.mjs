import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

import { recordPresentationContract, missingRequiredRecordFields, undeclaredCapturedRecordFields } from '../src/shared/record-presentation.mjs';
import { assertFedrampRecordContinuity, MIN_REVIEWED_RULE_DISCUSSIONS, MIN_REVIEWED_LEGACY_FILES } from '../scripts/fetch-fedramp-2026-rules.mjs';
import { parseFedrampBaselineWorkbookSheets, parseFedrampBaselineWorkbookDetails } from '../tools/importers/catalog-adapters-ext.mjs';
import { buildFedrampPublicCatalog } from '../tools/importers/framework-adapters.mjs';
import legacyTailoring from '../data/curated/fedramp-legacy-tailoring.json' with { type: 'json' };
import legacyCatalog from '../data/fedramp-baselines.json' with { type: 'json' };
import { assertPublisherInventory, assertCuratedCatalogSemantics } from '../scripts/lib/publisher-inventory.mjs';
import { assertPublisherVolume } from './helpers/publisher-volume.mjs';
import { buildFedramp2026FromBytes, normalizeFedramp2026, fedrampClassVariants, fedrampRecordPartition } from '../scripts/build-fedramp-2026-catalog.mjs';

const rules = JSON.parse(readFileSync('data/fedramp-2026-rules.json', 'utf8'));
const schema = JSON.parse(readFileSync('data/fedramp-2026-rules.schema.json', 'utf8'));
const transitions = JSON.parse(readFileSync('data/fedramp-transition-index.json', 'utf8'));
const artifacts = JSON.parse(readFileSync('data/official-artifact-registry.json', 'utf8'));
const catalog = JSON.parse(readFileSync('data/fedramp-2026-catalog.json', 'utf8'));
const { current: currentRecords, historical: historicalRecords } = fedrampRecordPartition(catalog);
const retainedInventory = inventory => historicalRecords.length ? { ...inventory, rules: inventory.rules + historicalRecords.length, current_total: currentRecords.length, historical_records: historicalRecords.length, total: currentRecords.length + historicalRecords.length } : inventory;
const sourceRegistry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
const adapterRegistry = JSON.parse(readFileSync('data/profiles/source-adapter-registry.json', 'utf8'));

function rawRuleEntries(document) {
  return Object.entries(document.FRR).flatMap(([processId, process]) =>
    Object.entries(process.data).flatMap(([applicability, subsets]) =>
      Object.entries(subsets).flatMap(([subsetId, entries]) =>
        Object.entries(entries).map(([id, rule]) => ({
          id, rule, locator: `FRR.${processId}.data.${applicability}.${subsetId}.${id}`,
        })))));
}

test('every FedRAMP following-information bullet survives normalization literally', () => {
  const normalized = normalizeFedramp2026(rules);
  const byId = new Map(normalized.records.map((record) => [record.id, record]));
  const committed = new Map(currentRecords.map((record) => [record.id, record]));
  const bulletIds = [];
  for (const { id, rule, locator } of rawRuleEntries(rules)) {
    const expected = rule.following_information_bullets?.length ? rule.following_information_bullets : undefined;
    if (expected) bulletIds.push(id);
    for (const record of [byId.get(id), committed.get(id)]) {
      // Some publisher placeholders intentionally have no normalized record.
      if (!record) {
        assert.equal(expected, undefined, `${id} lost a published list`);
        continue;
      }
      assert.deepEqual(record.metadata.following_information_bullets, expected, id);
      assert.equal(record.source.locator, locator, id);
      assert.equal(record.source.version, rules.info.version, id);
      assert.equal(record.source.snapshot_date, rules.info.last_updated, id);
    }
  }
  for (const rows of [normalized.records, currentRecords]) {
    assert.deepEqual(rows.filter(row => row.metadata?.following_information_bullets?.length)
      .map(row => row.id).sort(), [...bulletIds].sort());
  }
  assert.deepEqual(retainedInventory(normalized.source_inventory), catalog.source_inventory);
  assert.equal(normalized.record_count, currentRecords.length);
  assert.equal(catalog.record_count, currentRecords.length + historicalRecords.length);
  assert.deepEqual(normalized.records.map((record) => record.id), currentRecords.map((record) => record.id));
  assert.deepEqual(buildFedramp2026FromBytes(readFileSync('data/fedramp-2026-rules.json'), catalog).publisher_inventory, catalog.publisher_inventory);
});

test('every published FedRAMP following-information paragraph and note survives normalization', () => {
  const byId = new Map(currentRecords.map((record) => [record.id, record]));
  let discussions = 0;
  for (const { id, rule } of rawRuleEntries(rules)) {
    const record = byId.get(id);
    const passages = unit => [unit.following_information || [], unit.notes || [], unit.note || []]
      .flat(Infinity).filter(value => typeof value === 'string' && value.trim()).join('\n\n');
    const classPassages = Object.entries(rule.varies_by_class || {}).flatMap(([classId, variant]) => {
      const content = passages(variant);
      return content ? [`Class ${classId.toUpperCase()}: ${content}`] : [];
    });
    const expected = [passages(rule), ...classPassages].filter(Boolean).join('\n\n');
    if (record) assert.equal(record.discussion, expected, id);
    else assert.equal(expected, '', `${id} lost published discussion`);
    if (expected) discussions += 1;
  }
  assert.equal(currentRecords.filter((record) => record.discussion).length, discussions);
  assert.ok(discussions >= MIN_REVIEWED_RULE_DISCUSSIONS, 'retain the reviewed publisher discussion inventory');
});

test('FedRAMP lists retain whitespace and punctuation and stay absent on sparse rules', () => {
  const input = JSON.parse(readFileSync('tests/fixtures/fedramp/cr26-v33.json', 'utf8'));
  const entries = rawRuleEntries(input);
  const byId = new Map(normalizeFedramp2026(input).records.map(record => [record.id, record]));
  const bulletIds = entries.filter(entry => entry.rule.following_information_bullets?.length).map(entry => entry.id);
  assert.deepEqual(bulletIds.sort(), ['IEC-CSO-EFI', 'VER-EVA-EPA']);
  const labels = (id) => byId.get(id).metadata.following_information_bullets.map((bullet) => bullet.match(/^\*\*(N\d)\*\*/)?.[1]);
  assert.deepEqual(labels('VER-EVA-EPA'), ['N0', 'N1', 'N2', 'N3', 'N4', 'N5']);
  assert.deepEqual(labels('IEC-CSO-EFI'), ['N1', 'N2', 'N3', 'N4', 'N5']);
  const ver = entries.find((entry) => entry.id === 'VER-EVA-EPA').rule;
  const iec = entries.find((entry) => entry.id === 'IEC-CSO-EFI').rule;
  ver.following_information_bullets = ['  **N1**: Exact, "quoted" text.  ', '**N2**: Second; unchanged.'];
  iec.following_information_bullets = [];
  const records = normalizeFedramp2026(input).records;
  assert.deepEqual(records.find((record) => record.id === 'VER-EVA-EPA').metadata.following_information_bullets, ver.following_information_bullets);
  assert.equal(Object.hasOwn(records.find((record) => record.id === 'IEC-CSO-EFI').metadata, 'following_information_bullets'), false);
  assert.equal(Object.hasOwn(records.find((record) => record.id === 'AFC-CSO-ACK').metadata, 'following_information_bullets'), false);
});

test('official FedRAMP 2026 rules validate against the official schema', () => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  assert.equal(validate(rules), true, JSON.stringify(validate.errors));
  assert.ok(typeof rules.info.version === 'string' && rules.info.version.trim());
  assert.match(rules.info.last_updated, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(Number.isFinite(Date.parse(rules.info.last_updated)));
  assert.equal(transitions.source.version, rules.info.version);
  assert.equal(transitions.source.last_updated, rules.info.last_updated);
});

test('process status labels match the publisher and do not label the whole ruleset placeholder', () => {
  const expected = Object.entries(rules.FRR).map(([process_id, process]) => ({ process_id, status: process.info?.status || 'unknown' })).sort((a, b) => a.process_id.localeCompare(b.process_id));
  assert.deepEqual(transitions.process_statuses.map(({ process_id, status }) => ({ process_id, status })), expected);
  assert.ok(expected.some((process) => process.status !== 'placeholder'));
});

test('every curated legacy transition resolves to current rules and an action', () => {
  const resolvedRules = new Map(transitions.resolved_rules.map((rule) => [rule.rule_id, rule]));
  const curated = JSON.parse(readFileSync('data/curated/fedramp-transition-mappings.json', 'utf8'));
  assert.deepEqual(transitions.legacy_mappings, curated.legacy_mappings);
  assert.deepEqual(transitions.current_artifact_rules, curated.current_artifact_rules);
  const ids = new Set([
    ...Object.values(curated.current_artifact_rules).flat(),
    ...curated.legacy_mappings.flatMap(mapping => mapping.rule_ids),
  ]);
  assert.deepEqual(transitions.resolved_rules.map(rule => rule.rule_id).sort(), [...ids].sort());
  for (const mapping of transitions.legacy_mappings) {
    assert.ok(mapping.summary.trim(), `${mapping.legacy_artifact_id} needs a summary`);
    assert.ok(mapping.action.trim(), `${mapping.legacy_artifact_id} needs a next action`);
    assert.ok(mapping.path_scope.includes('20x'), `${mapping.legacy_artifact_id} needs a 20x path`);
    assert.ok(mapping.path_scope.includes('rev5'), `${mapping.legacy_artifact_id} needs a Rev5 path`);
    assert.ok(mapping.current_artifact_ids.length > 0, `${mapping.legacy_artifact_id} needs current artifacts`);
    assert.ok(mapping.rule_ids.length > 0, `${mapping.legacy_artifact_id} needs governing rules`);
    for (const ruleId of mapping.rule_ids) {
      assert.ok(resolvedRules.has(ruleId), `${mapping.legacy_artifact_id} references unresolved ${ruleId}`);
    }
  }
});

test('legacy package semantics are tied to the current FedRAMP model', () => {
  const byLegacyId = new Map(
    transitions.legacy_mappings.map((mapping) => [mapping.legacy_artifact_id, mapping]),
  );
  assert.ok(byLegacyId.get('fedramp-legacy-ssp').rule_ids.includes('CPO-CSO-OVR'));
  assert.match(byLegacyId.get('fedramp-legacy-ssp').summary, /replaces the historical Rev5 SSP/i);
  assert.ok(byLegacyId.get('fedramp-legacy-sap').rule_ids.includes('IVV-IAS-SUM'));
  assert.ok(byLegacyId.get('fedramp-legacy-sar').rule_ids.includes('IVV-IAS-SUM'));
  assert.match(byLegacyId.get('fedramp-legacy-sap').summary, /does not require a separate SAP or SAR/i);
  assert.match(byLegacyId.get('fedramp-legacy-poam').summary, /not automatically an agency POA&M/i);
  assert.ok(byLegacyId.get('fedramp-legacy-integrated-inventory').rule_ids.includes('MAS-CSO-IIR'));
  assert.ok(byLegacyId.get('fedramp-legacy-conmon-deliverables').rule_ids.includes('CCM-OCR-AVL'));
});

test('all official legacy files and current schema rule connections are available', () => {
  assert.ok(transitions.legacy_assets.length >= MIN_REVIEWED_LEGACY_FILES, 'retain the reviewed minimum official legacy inventory');
  assert.equal(new Set(transitions.legacy_assets.map((asset) => asset.url)).size, transitions.legacy_assets.length);
  for (const asset of transitions.legacy_assets) {
    assert.match(asset.url, /^https:\/\/www\.fedramp\.gov\/legacy\/assets\//);
    assert.match(asset.url, /\.(?:docx|xlsx|pdf|zip)$/i);
  }
  for (const [artifactId, ruleIds] of Object.entries(transitions.current_artifact_rules)) {
    assert.ok(
      artifacts.artifacts.some((artifact) => artifact.artifact_id === artifactId),
      `missing current artifact ${artifactId}`,
    );
    for (const ruleId of ruleIds) {
      assert.ok(
        transitions.resolved_rules.some((rule) => rule.rule_id === ruleId),
        `${artifactId} references unresolved ${ruleId}`,
      );
    }
  }
});

test('FedRAMP baseline workbook parser preserves program-specific membership', () => {
  const sheets = [
    ['Low Baseline', [null, null, 'AC-1'], [null, null, 'AC-2 (1)']],
    ['Moderate Baseline', [null, null, 'AU-2']],
    ['High Baseline', [null, null, 'SC-7 (3)']],
    ['LI-SaaS Baseline', [null, 'IA-2 (1)']],
  ].map(([sheet, ...data]) => ({ sheet, data }));
  assert.deepEqual(parseFedrampBaselineWorkbookSheets(sheets), {
    LOW: ['AC-1', 'AC-2.1'],
    MODERATE: ['AU-2'],
    HIGH: ['SC-7.3'],
    'LI-SAAS': ['IA-2.1'],
  });
});

test('legacy FedRAMP tailoring preserves assignments, separate requirements and conditional LI-SaaS scope', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/fedramp-legacy-tailoring-subset.json', 'utf8'));
  const parsed = parseFedrampBaselineWorkbookDetails(fixture.sheets);
  const highCa7 = parsed.HIGH.find((row) => row.control_id === 'CA-7');
  assert.equal(highCa7.parameters, null);
  assert.ok(highCa7.parameter_marker);
  assert.ok(highCa7.additional_requirements);
  const ac7 = parsed['LI-SAAS'].find((row) => row.control_id === 'AC-7');
  assert.match(ac7.comments, /non-privileged/i);
  assert.match(ac7.comments, /privileged/i);
  assert.match(parsed.key.find((row) => row.symbol === 'FED').meaning, /Federal Government, not the CSP/);
  assert.match(parsed.key.find((row) => row.symbol === 'NSO').meaning, /does not impact/);
  assert.match(parsed.key.find((row) => row.symbol === 'Document and Assess (Conditional)').meaning, /If the condition exists/);
  for (const [level, counts] of [['HIGH', [169, 92, 170, 73]], ['MODERATE', [136, 81, 136, 73]], ['LOW', [79, 49, 79, 55]]]) {
    assert.deepEqual(['parameters', 'additional_requirements', 'parameter_marker', 'monitoring_periodicity'].map((field) => legacyTailoring.details[level].filter((row) => row[field]).length), counts);
  }
  assert.equal(legacyTailoring.details['LI-SAAS'].filter((row) => row.comments).length, 41);
  const membership = Object.fromEntries(legacyCatalog.records.map((record) => [record.id, record.metadata.controls]));
  const projected = buildFedrampPublicCatalog(legacyCatalog.records[0].source.snapshot_date, membership);
  assert.deepEqual(JSON.parse(JSON.stringify(projected)), legacyCatalog);
  assert.doesNotThrow(() => assertCuratedCatalogSemantics('fedramp-rev5', projected.records, legacyTailoring));
  const damaged = structuredClone(projected.records);
  damaged.find((record) => record.id === 'HIGH').metadata.document_sections.find((section) => section.id === 'additional_requirements').structured_content[0].items.pop();
  assert.throws(() => assertCuratedCatalogSemantics('fedramp-rev5', damaged, legacyTailoring), /Lost legacy FedRAMP/);
  for (const record of projected.records) {
    assert.equal(record.status, 'historical');
    assert.ok(record.metadata.document_sections[0].structured_content[0].text.includes('LEGACY NOTICE'));
  }
});

test('current FedRAMP rules and historical Rev. 5 remain distinct source families', () => {
  assert.equal(catalog.source_version, rules.info.version);
  assertPublisherVolume('fedramp-2026', 'data/fedramp-2026-catalog.json', catalog.record_count);
  const inventory = assertPublisherInventory('fedramp-2026', rules, currentRecords);
  const excluded = new Set(inventory.excluded.map((entry) => entry.id));
  const rawCounts = { control_context: 0, definitions: Object.keys(rules.FRD.data.all).length, rules: 0, key_security_indicators: 0 };
  for (const [family, controls] of Object.entries(rules.CTL)) for (const id of Object.keys(controls)) {
    if (!excluded.has(`CTL.${family}.${id}`)) rawCounts.control_context += 1;
  }
  for (const [process, value] of Object.entries(rules.FRR)) for (const [applicability, subsets] of Object.entries(value.data)) for (const [subset, entries] of Object.entries(subsets)) for (const id of Object.keys(entries)) {
    if (!excluded.has(`FRR.${process}.data.${applicability}.${subset}.${id}`)) rawCounts.rules += 1;
  }
  for (const [group, value] of Object.entries(rules.KSI)) for (const id of Object.keys(value.indicators)) {
    if (!excluded.has(`KSI.${group}.indicators.${id}`)) rawCounts.key_security_indicators += 1;
  }
  assert.deepEqual(catalog.source_inventory, retainedInventory({
    ...rawCounts,
    total: inventory.eligible_count,
  }));
  assert.deepEqual(
    [...new Set(catalog.records.map((record) => record.type))].sort(),
    ['control_context', 'definition', 'key_security_indicator', 'rule'],
  );
  const current = sourceRegistry.publications.find((entry) => entry.id === 'fedramp-2026-rules');
  const historical = sourceRegistry.publications.find((entry) => entry.id === 'fedramp-rev5');
  assert.equal(current.lifecycle_status, 'active');
  assert.equal(current.graph_eligible, true);
  assert.equal(historical.lifecycle_status, 'historical');
  const currentBundle = sourceRegistry.catalog_source_bundles.find((entry) => entry.catalog_id === 'fedramp-2026');
  const historicalBundle = sourceRegistry.catalog_source_bundles.find((entry) => entry.catalog_id === 'fedramp-rev5');
  assert.deepEqual(currentBundle.primary_artifact_ids, ['artifact-fedramp-2026-rules']);
  assert.ok(!historicalBundle.enrichment_artifact_ids.includes('artifact-fedramp-2026-rules'));
  const currentAdapter = adapterRegistry.adapters.find((entry) => entry.adapter_id === 'fedramp-consolidated-rules-json');
  assert.deepEqual(currentAdapter.catalog_ids, ['fedramp-2026']);
  assert.deepEqual(currentAdapter.produced_profile_ids, [
    'record.control_context',
    'record.definition',
    'record.key_security_indicator',
    'record.rule',
  ]);
});


test('CR26.v33 preserves exact class statements, force and nested discussions', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/fedramp-v33-class-overrides.json', 'utf8'));
  const records = normalizeFedramp2026(fixture).records;
  const entries = rawRuleEntries(fixture);
  assert.equal(records.length, 2);
  for (const { id, rule } of entries) {
    const record = records.find(item => item.id === id);
    for (const [classId, variant] of Object.entries(rule.varies_by_class)) {
      for (const field of ['statement', 'following_information', 'notes', 'note']) {
        for (const passage of [variant[field]].flat().filter(Boolean)) {
          assert.deepEqual(record.metadata.fedramp_scope.classes[classId][field], variant[field], `${id} Class ${classId} ${field}`);
        }
      }
      assert.ok(record.metadata.fedramp_scope.classes[classId]);
    }
    assert.doesNotMatch(record.description, /Class [A-D]:\s*(?:\n\n|$)/);
  }
  const trust = records.find(item => item.id === 'CDS-CSO-UTC');
  assert.match(trust.metadata.fedramp_scope.classes.a.statement, /Providers MAY/);
  assert.match(trust.metadata.fedramp_scope.classes.b.statement, /Providers MUST/);
  assert.equal(trust.metadata.fedramp_scope.classes.a.force, 'MAY');
  assert.equal(trust.metadata.fedramp_scope.classes.b.force, 'MUST');
});

test('class overrides replace whole fields, inherit only omitted fields and retain explicit false or empty values', () => {
  const rule = { statement: 'Common', notes: ['Common note'], force: 'MUST', applicable: true,
    varies_by_class: { a: { notes: [], applicable: false, force: 'MAY', effective: '' }, b: { notes: ['Class B note'] } } };
  const variants = fedrampClassVariants(rule, 'all', '2026-12-01');
  assert.deepEqual(variants.a.notes, []);
  assert.equal(variants.a.applicable, false);
  assert.equal(variants.a.effective, '');
  assert.equal(variants.a.force, 'MAY');
  assert.deepEqual(variants.b.notes, ['Class B note']);
  assert.equal(variants.b.statement, 'Common');
  assert.equal(variants.b.force, 'MUST');
  assert.equal(variants.b.effective, '2026-12-01');
});


test('CR26.v33 stays held until all five removed retained destinations have historical dispositions', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/fedramp/cr26-v33.json', 'utf8'));
  const candidate = normalizeFedramp2026(fixture);
  const incoming = new Set(candidate.records.map((record) => record.id));
  const prior = normalizeFedramp2026(JSON.parse(readFileSync('tests/fixtures/fedramp/cr26-2026-11-02.json', 'utf8')));
  const removed = prior.records.filter(record => !incoming.has(record.id)).map(record => record.id).sort();
  assert.deepEqual(removed, ['CDS-UTC-AAD', 'FRC-CLA-IVV', 'FRC-CLA-MFR', 'FRC-CLA-OFR', 'FRC-CLA-RFR']);
  assert.throws(() => assertFedrampRecordContinuity(candidate, prior), /retaining the accepted edition until each historical destination/);
  assert.doesNotThrow(() => assertFedrampRecordContinuity(catalog, catalog));
});


test('retained normalized class text is compatible with the actual rule reading contract', () => {
  const contract = recordPresentationContract('fedramp-2026', 'rule');
  assert.ok(contract.sections.some(section => section.field === 'description'));
  assert.ok(contract.sections.some(section => section.field === 'discussion'));
  for (const record of catalog.records.filter(record => record.type === 'rule')) {
    const presentation = { description: record.description, discussion: record.discussion, fedramp_scope: record.metadata.fedramp_scope,
      ...(record.metadata.following_information_bullets ? { following_information_bullets: record.metadata.following_information_bullets } : {}) };
    assert.deepEqual(missingRequiredRecordFields(contract, presentation), [], record.id);
    assert.deepEqual(undeclaredCapturedRecordFields(contract, presentation), [], record.id);
  }
});


test('published FedRAMP text must match the raw publisher even when the structured classes are intact', () => {
  const v33 = JSON.parse(readFileSync('tests/fixtures/fedramp/cr26-v33.json', 'utf8'));
  for (const [publisher, rows] of [[rules, currentRecords], [v33, normalizeFedramp2026(v33).records]]) {
    const verify = records => assertPublisherInventory('fedramp-2026', publisher, records);
    verify(rows);
    const edits = [
      ...(publisher === v33 ? [['IVV-CSF-AIA', 'Class B annual controls include AC-02-01.']] : []),
      ...['control_context', 'rule', 'key_security_indicator'].map(type => [
        rows.find(r => r.type === type && r.description)?.id, 'A different obligation.',
      ]),
    ];
    for (const [id, description] of edits) {
      assert.ok(id);
      const changed = rows.map(r => r.id === id ? { ...r, description } : r);
      assert.equal(changed.length, rows.length);
      assert.throws(() => verify(changed), /FedRAMP publisher text/);
    }
    verify(rows);
  }
});

test('v33 preserves all 409 control contexts and matches the independent class control and annual-assessment lists', () => {
  const input = JSON.parse(readFileSync('tests/fixtures/fedramp/cr26-v33.json', 'utf8'));
  const normalized = normalizeFedramp2026(input);
  const controls = normalized.records.filter((record) => record.type === 'control_context');
  const native = Object.values(input.CTL).flatMap((family) => Object.keys(family));
  assert.equal(native.length, 409);
  assert.deepEqual(controls.map((record) => record.id).sort(), native.map((id) => `CTL-${id}`).sort());
  const raw = new Map(rawRuleEntries(input).map(({ id, rule }) => [id, rule]));
  const canonicalId = (id) => id.replace(/\s*\((\d+)\)/g, '-$1');
  const idsIn = (rule, cls) => Object.values(rule.varies_by_class[cls].rev5_controls_list).flat().map(canonicalId).sort();
  for (const cls of ['b', 'c', 'd']) {
    const must = controls.filter((record) => record.metadata.fedramp_scope.classes[cls].force === 'MUST').map((record) => record.id.slice(4)).sort();
    const yearly = controls.filter((record) => record.metadata.fedramp_scope.classes[cls].assess_yearly === true).map((record) => record.id.slice(4)).sort();
    assert.deepEqual(must, idsIn(raw.get('FRC-CSF-BSL'), cls), `Class ${cls} required controls`);
    assert.deepEqual(yearly, idsIn(raw.get('IVV-CSF-AIA'), cls), `Class ${cls} annual-list controls`);
  }
  for (const [family, rows] of Object.entries(input.CTL)) for (const [id, unit] of Object.entries(rows)) {
    const record = controls.find((entry) => entry.id === `CTL-${id}`);
    assert.equal(record.source.locator, `CTL.${family}.${id}`);
    for (const [cls, variant] of Object.entries(unit.varies_by_class || {})) {
      const projected = record.metadata.fedramp_scope.classes[cls];
      for (const [field, value] of Object.entries(variant)) assert.deepEqual(projected[field], value, `${id} ${cls} ${field}`);
      if (unit.assess_yearly_by_class) assert.equal(projected.assess_yearly, unit.assess_yearly_by_class[cls]);
    }
  }
  const ac = controls.find((record) => record.id === 'CTL-AC-02-01').metadata.fedramp_scope.classes;
  assert.equal(ac.b.force, 'MAY'); assert.equal(ac.b.assess_yearly, false);
  assert.equal(ac.c.force, 'MUST'); assert.equal(ac.c.assess_yearly, true);
  assert.equal(normalized.records.length, 779);
  const ksi = normalized.records.find((record) => record.id === 'KSI-CED-RAT');
  assert.equal(ksi.metadata.fedramp_scope.classes.a.force, 'MAY');
  assert.equal(ksi.metadata.fedramp_scope.classes.d.force, 'MUST');
  assert.ok(!ksi.description.includes('Class A: '));
});

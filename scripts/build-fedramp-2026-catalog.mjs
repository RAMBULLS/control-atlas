#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { serializeJson, writeTextAtomically } from "./lib/write-json-atomically.mjs";
import { assertPublisherInventory } from "./lib/publisher-inventory.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const INPUT = join(ROOT, "data", "fedramp-2026-rules.json");
const OUTPUT = join(ROOT, "data", "fedramp-2026-catalog.json");
const SOURCE_KEY = "fedramp-2026-rules";
const HISTORY = join(ROOT, "data", "curated", "fedramp-transition-mappings.json");

function text(values) {
  return values.flat(Infinity).filter((value) => typeof value === "string" && value.trim()).join("\n\n");
}

function source(locator, data) {
  return {
    key: SOURCE_KEY,
    locator,
    snapshot_date: data.info.last_updated,
    version: data.info.version,
  };
}

// Supplied class fields replace the common field, including arrays and objects.
export const FEDRAMP_CLASS_FIELDS = Object.freeze([
  'statement', 'notes', 'note', 'following_information', 'following_information_bullets',
  'force', 'effective', 'applicable', 'guidance', 'parameters', 'artifacts',
  'timeframe_type', 'timeframe_num', 'pain_timeframes', 'rev5_controls_list', 'controls',
  'affects', 'terms', 'related', 'notification', 'danger', 'schema', 'reference', 'reference_url',
  'timeframe_num_min', 'timeframe_num_max', 'examples', 'corrective_actions',
]);

export function fedrampClassVariants(rule, applicability, effective) {
  const entries = Object.entries(rule.varies_by_class || {});
  const known = new Set(FEDRAMP_CLASS_FIELDS);
  return Object.fromEntries(entries.map(([id, variant]) => {
    for (const field of Object.keys(variant)) if (!known.has(field)) throw new Error(`Unsupported FedRAMP class field ${field}`);
    const resolved = Object.fromEntries(FEDRAMP_CLASS_FIELDS.flatMap((field) => {
      const value = Object.hasOwn(variant, field) ? variant[field] : rule[field];
      return value === undefined ? [] : [[field, structuredClone(value)]];
    }));
    if (resolved.applicable === undefined && applicability !== undefined) resolved.applicable = applicability;
    if (resolved.effective === undefined && effective !== undefined) resolved.effective = effective;
    if (Object.hasOwn(rule.assess_yearly_by_class || {}, id)) resolved.assess_yearly = rule.assess_yearly_by_class[id];
    return [id, resolved];
  }));
}

function fedrampScope(rule, applicability, effective) {
  const common = Object.fromEntries(FEDRAMP_CLASS_FIELDS.flatMap((field) => rule[field] === undefined ? [] : [[field, structuredClone(rule[field])]]));
  if (common.applicable === undefined && applicability !== undefined) common.applicable = applicability;
  if (common.effective === undefined && effective !== undefined) common.effective = effective;
  return { common, classes: fedrampClassVariants(rule, applicability, effective) };
}

function classText(rule, fields) {
  return Object.entries(rule.varies_by_class || {}).flatMap(([id, variant]) => {
    const content = text(fields.filter(field => Object.hasOwn(variant, field)).map(field => ['force', 'applicable', 'effective'].includes(field) ? `${field === 'applicable' ? 'Applicable' : field === 'force' ? 'Force' : 'Effective'}: ${typeof variant[field] === 'string' ? variant[field] : JSON.stringify(variant[field])}` : variant[field]));
    return content ? [`Class ${id.toUpperCase()}: ${content}`] : [];
  });
}

export function normalizeFedramp2026(data, sourceEvidence = {}) {
  const records = [];
  const inventory = { control_context: 0, definitions: 0, rules: 0, key_security_indicators: 0 };

  for (const [family, controls] of Object.entries(data.CTL || {})) {
    for (const [controlId, control] of Object.entries(controls || {})) {
      const description = text([
        control.guidance || [],
        (control.parameters || []).map((parameter) => `${parameter.parameterId}: ${parameter.value}`),
      ]);
      const scope = fedrampScope(control);
      if (!description && !Object.keys(scope.classes).length) throw new Error(`Missing FedRAMP control context: ${controlId}`);
      records.push({
        id: `CTL-${controlId}`,
        type: "control_context",
        title: `${controlId} control context`,
        description,
        family: `Control parameters and guidance: ${family}`,
        source: source(`CTL.${family}.${controlId}`, data),
        metadata: { fedramp_scope: scope },
      });
      inventory.control_context += 1;
    }
  }

  for (const [definitionId, definition] of Object.entries(data.FRD?.data?.all || {})) {
    records.push({
      id: definitionId,
      type: "definition",
      title: definition.term || definitionId,
      description: definition.definition,
      family: data.FRD.info?.name || "FedRAMP Definitions",
      source: source(`FRD.data.all.${definitionId}`, data),
    });
    inventory.definitions += 1;
  }

  for (const [processId, process] of Object.entries(data.FRR || {})) {
    for (const [applicability, subsets] of Object.entries(process.data || {})) {
      for (const [subsetId, rules] of Object.entries(subsets || {})) {
        for (const [ruleId, rule] of Object.entries(rules || {})) {
          const variedStatements = classText(rule, ['statement']);
          const description = text([rule.statement || []]);
          if (!description && !variedStatements.length) continue;
          records.push({
            id: ruleId,
            type: "rule",
            title: rule.name || ruleId,
            description,
            discussion: text([rule.following_information || [], rule.notes || [], rule.note || [], classText(rule, ['following_information', 'notes', 'note'])]),
            family: process.info?.name || processId,
            source: source(`FRR.${processId}.data.${applicability}.${subsetId}.${ruleId}`, data),
            metadata: {
              applicability: rule.applicable ?? applicability,
              fedramp_scope: fedrampScope(rule, applicability, process.info?.effective),
              subset_id: subsetId,
              force: rule.force || null,
              effective: rule.effective ?? process.info?.effective ?? null,
              ...(Array.isArray(rule.following_information_bullets) && rule.following_information_bullets.length
                ? { following_information_bullets: [...rule.following_information_bullets] }
                : {}),
            },
          });
          inventory.rules += 1;
        }
      }
    }
  }

  for (const [groupId, group] of Object.entries(data.KSI || {})) {
    for (const [indicatorId, indicator] of Object.entries(group.indicators || {})) {
      const variedStatements = classText(indicator, ['statement']);
      const description = text([indicator.statement || []]);
      if (!description && !variedStatements.length) continue;
      records.push({
        id: indicatorId,
        type: "key_security_indicator",
        title: indicator.name || indicatorId,
        description,
        family: `Key Security Indicators: ${group.name || groupId}`,
        source: source(`KSI.${groupId}.indicators.${indicatorId}`, data),
        metadata: {
          controls: indicator.controls || [],
          fedramp_scope: fedrampScope(indicator),
          status: group.status || null,
        },
      });
      inventory.key_security_indicators += 1;
    }
  }

  records.sort((left, right) => left.id.localeCompare(right.id));
  const publisherInventory = assertPublisherInventory('fedramp-2026', data, records);
  return {
    schema_version: "1.0",
    source_key: SOURCE_KEY,
    source_artifact: "https://raw.githubusercontent.com/FedRAMP/rules/main/fedramp-consolidated-rules.json",
    source_version: data.info.version,
    snapshot_date: data.info.last_updated,
    source_inventory: { ...inventory, total: records.length },
    record_count: records.length,
    publisher_inventory: { ...sourceEvidence, ...publisherInventory, publisher_version: data.info.version || null },
    records,
  };
}

function reviewedHistory() {
  return JSON.parse(readFileSync(HISTORY, "utf8")).historical_rules;
}

function historicalRecord(record, history) {
  return { ...structuredClone(record), status: "historical", metadata: {
    ...(record.metadata || {}), historical_source: history.prior,
    source_warnings: [history.disposition],
  } };
}

// Only the five source-backed removals reviewed in the existing transition
// contract may accompany the current inventory. They are never current rules.
export function fedrampRecordPartition(document) {
  if (!document.historical_partition) return { current: document.records, historical: [] };
  const history = reviewedHistory();
  if (document.source_key !== SOURCE_KEY || !history || !Number.isFinite(Number(document.source_version)) || Number(document.source_version) < Number(history.current.version) ||
      !isDeepStrictEqual(document.historical_partition.prior, history.prior) ||
      !isDeepStrictEqual(document.historical_partition.publisher_change, history.publisher_change)) {
    throw new Error("Unreviewed FedRAMP historical partition");
  }
  const expected = new Map(history.records.map(record => [record.id, historicalRecord(record, history)]));
  const historical = document.records.filter(record => record.status === "historical");
  const current = document.records.filter(record => record.status !== "historical");
  const required = history.records.filter(record => !current.some(row => row.id === record.id)).map(record => record.id).sort();
  if (!historical.length || !isDeepStrictEqual(required, document.historical_partition.record_ids) || historical.some(record => !isDeepStrictEqual(record, expected.get(record.id))) ||
      !isDeepStrictEqual([...historical.map(record => record.id)].sort(), document.historical_partition.record_ids)) {
    throw new Error("FedRAMP historical identities or content do not match reviewed publisher evidence");
  }
  return { current, historical };
}

export function retainFedrampHistory(document, previousDocument = null) {
  const history = reviewedHistory();
  if (!history) return document;
  const exactTransition = document.source_version === history.current.version &&
    document.publisher_inventory.source_sha256 === history.current.sha256 &&
    document.publisher_inventory.source_byte_length === history.current.byte_length;
  const prior = previousDocument?.historical_partition ? fedrampRecordPartition(previousDocument) : null;
  if (!exactTransition && !(prior && Number(document.source_version) >= Number(history.current.version))) return document;
  const currentIds = new Set(document.records.map(record => record.id));
  const historical = history.records.filter(record => !currentIds.has(record.id)).map(record => historicalRecord(record, history));
  if (!historical.length) return document;
  return { ...document,
    records: [...document.records, ...historical].sort((a, b) => a.id.localeCompare(b.id)),
    record_count: document.records.length + historical.length,
    source_inventory: { ...document.source_inventory, rules: document.source_inventory.rules + historical.length,
      current_total: document.records.length, historical_records: historical.length, total: document.records.length + historical.length },
    historical_partition: { prior: history.prior, publisher_change: history.publisher_change, record_ids: historical.map(record => record.id).sort() },
  };
}

// The refresh proof and the standalone build must describe the same file.
export function writeFedrampCatalog(destination, document, write = writeTextAtomically) {
  return write(destination, serializeJson(document, { recordArrays: ['records'] }));
}

export function buildFedramp2026FromBytes(bytes, previousDocument = null) {
  const inputSha = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  const prior = previousDocument?.publisher_inventory;
  const sourceMatches = prior?.source_sha256 === inputSha && prior?.source_byte_length === bytes.length;
  return retainFedrampHistory(normalizeFedramp2026(JSON.parse(bytes.toString('utf8')), {
    source_url: prior?.source_url || null,
    source_sha256: sourceMatches ? prior.source_sha256 : null,
    source_byte_length: sourceMatches ? prior.source_byte_length : null,
    input_sha256: inputSha,
    input_byte_length: bytes.length,
    ...(sourceMatches ? {} : { source_evidence_reason: 'Input bytes do not match retained downloaded-byte evidence; only the local input checksum is verified' }),
  }), previousDocument);
}

if (process.argv[1]?.includes('build-fedramp-2026-catalog.mjs')) {
  const prior = existsSync(OUTPUT) ? JSON.parse(readFileSync(OUTPUT, 'utf8')) : null;
  const normalized = buildFedramp2026FromBytes(readFileSync(INPUT), prior);
  writeFedrampCatalog(OUTPUT, normalized);
  console.log(`Normalized ${normalized.record_count} FedRAMP 2026 records.`);
}

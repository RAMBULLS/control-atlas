#!/usr/bin/env node
/**
 * Normalize NIST OSCAL documents into Control Atlas source record arrays.
 */

import Ajv from 'ajv';
import { reconcileNistPublication } from './nist-publication-reconciliation.mjs';
import { buildPublisherClausePresentation } from '../../src/shared/source-text-presentation.mjs';

const ASSESSMENT_SOURCE_KEY = 'nist-800-53a-assessment-procedures';
const SUPPORTED_OSCAL_MODELS = ['catalog', 'profile', 'component-definition', 'assessment-plan'];

const ASSESSMENT_PART_NAMES = new Set(['assessment-objective', 'assessment-method', 'assessment-objects', 'objective']);
const INSERT_PATTERN = /\{\{\s*insert:\s*param,\s*([\w.-]+)\s*\}\}/g;
const UNRESOLVED_ASSIGNMENT = '[Assignment: organization-defined value]';

const OSCAL_METADATA_SCHEMA = {
  type: 'object',
  required: ['title', 'last-modified', 'version', 'oscal-version'],
  properties: {
    title: { type: 'string', minLength: 1 },
    'last-modified': { type: 'string', minLength: 1 },
    version: { type: 'string', minLength: 1 },
    'oscal-version': { type: 'string', minLength: 1 },
  },
  additionalProperties: true,
};

const OSCAL_MODEL_SCHEMAS = Object.fromEntries(SUPPORTED_OSCAL_MODELS.map((model) => {
  const modelSchema = {
    type: 'object',
    required: ['uuid', 'metadata'],
    properties: {
      uuid: {
        type: 'string',
        pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$',
      },
      metadata: OSCAL_METADATA_SCHEMA,
    },
    additionalProperties: true,
  };
  if (model === 'catalog') {
    modelSchema.anyOf = [{ required: ['groups'] }, { required: ['controls'] }];
  }
  if (model === 'profile') {
    modelSchema.required.push('imports');
    modelSchema.properties.imports = { type: 'array', minItems: 1 };
  }
  return [model, {
    type: 'object',
    required: [model],
    properties: { [model]: modelSchema },
    additionalProperties: true,
  }];
}));

const NORMALIZED_OSCAL_SCHEMA = {
  type: 'object',
  required: ['schema_version', 'source_key', 'records'],
  $defs: {
    controlStatementPart: {
      type: 'object',
      required: ['id', 'children'],
      properties: {
        id: { type: 'string', minLength: 1 },
        label: { type: 'string', minLength: 1 },
        start: { type: 'integer', minimum: 0 },
        end: { type: 'integer', minimum: 1 },
        children: { type: 'array', items: { $ref: '#/$defs/controlStatementPart' } },
      },
      dependencies: { start: ['end'], end: ['start'] },
      additionalProperties: false,
    },
  },
  properties: {
    schema_version: { const: '1.0' },
    source_key: { type: 'string', minLength: 1 },
    records: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'type', 'framework', 'title', 'description'],
        properties: {
          id: { type: 'string', minLength: 1 },
          type: { type: 'string', minLength: 1 },
          framework: { type: 'string', minLength: 1 },
          title: { type: 'string', minLength: 1 },
          description: { type: 'string' },
          metadata: {
            properties: {
              control_statement_parts: {
                type: 'array', minItems: 1, items: { $ref: '#/$defs/controlStatementPart' },
              },
            },
          },
        },
        additionalProperties: true,
      },
    },
  },
  additionalProperties: true,
};

const ajv = new Ajv({ allErrors: true, strict: false });
const validateOscalModel = Object.fromEntries(
  Object.entries(OSCAL_MODEL_SCHEMAS).map(([model, schema]) => [model, ajv.compile(schema)]),
);
const validateNormalizedOscal = ajv.compile(NORMALIZED_OSCAL_SCHEMA);

function validationMessage(errors) {
  return (errors || [])
    .map((error) => `${error.instancePath || '/'} ${error.message}`)
    .join('; ');
}

/**
 * Build a resolver function that substitutes `{{ insert: param, <id> }}` moustaches
 * with human-readable Assignment/Selection brackets, given one or more OSCAL
 * `params` arrays to look the referenced param up in (control's own params first,
 * then parent-control params for enhancements, then any additional pools supplied).
 */
function createParamResolver(...paramSources) {
  const options = !Array.isArray(paramSources.at(-1)) && paramSources.at(-1)?.preferUsage ? paramSources.pop() : {};
  const paramIndex = new Map();
  for (const source of paramSources) {
    for (const param of source || []) {
      if (param?.id && !paramIndex.has(param.id)) paramIndex.set(param.id, param);
    }
  }

  function resolveParam(paramId, seen) {
    const param = paramIndex.get(paramId);
    if (!param) return UNRESOLVED_ASSIGNMENT;
    if (seen.has(paramId)) return UNRESOLVED_ASSIGNMENT;
    seen.add(paramId);
    if (param.select) {
      const select = param.select;
      const choices = (select.choice || []).map((choice) => resolveText(String(choice || ''), seen));
      const label = select['how-many'] === 'one-or-more' ? 'Selection (one or more): '
        : options.preferUsage && select['how-many'] === 'one' ? 'Selection (one): ' : 'Selection: ';
      return `[${label}${choices.join('; ')}]`;
    }
    const usage = options.preferUsage && typeof param.usage === 'string' ? param.usage : param.label;
    if (usage) {
      return `[Assignment: ${resolveText(String(usage), seen)}]`;
    }
    return UNRESOLVED_ASSIGNMENT;
  }

  function resolveText(text, seen = new Set()) {
    return String(text || '').replace(INSERT_PATTERN, (_match, paramId) => resolveParam(paramId, new Set(seen)));
  }

  return resolveText;
}

function cleanText(value, resolveInserts) {
  const text = resolveInserts ? resolveInserts(String(value || '')) : String(value || '').replace(/\{\{[^}]+\}\}/g, '');
  return text.replace(/\s+/g, ' ').trim();
}

function collectProse(parts, out, resolveInserts) {
  for (const part of parts || []) {
    if (ASSESSMENT_PART_NAMES.has(part.name)) continue;
    const prose = cleanText(part.prose, resolveInserts);
    if (prose) out.push(prose);
    if (part.parts) collectProse(part.parts, out, resolveInserts);
  }
}

/**
 * OSCAL controls/requirements carry the requirement text under a top-level
 * part named 'statement' and the publisher's own explanatory prose (NIST
 * calls this "Discussion") under a top-level part named 'guidance'. Both are
 * walked to full depth — no length cap. A record whose combined text still
 * ends in an ellipsis is the publisher's own text doing that, not ours.
 */
function collectPartProse(part, out, resolveInserts) {
  if (ASSESSMENT_PART_NAMES.has(part.name)) return;
  const prose = cleanText(part.prose, resolveInserts);
  if (prose) out.push(prose);
  for (const child of part.parts || []) collectPartProse(child, out, resolveInserts);
}

function proseForPartName(parts, name, resolveInserts) {
  const out = [];
  for (const part of parts || []) {
    if (part.name === name && !(name === 'statement' && part.class === 'adversary_effect')) collectPartProse(part, out, resolveInserts);
  }
  return out.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

function controlStatementParts(parts, description, resolveInserts) {
  let cursor = 0;
  let matchesDescription = true;
  function visit(part) {
    if (ASSESSMENT_PART_NAMES.has(part.name)) return null;
    const prose = cleanText(part.prose, resolveInserts);
    const range = {};
    if (prose) {
      range.start = cursor === 0 ? 0 : cursor + 1;
      range.end = range.start + prose.length;
      if (description.slice(range.start, range.end) !== prose) matchesDescription = false;
      cursor = range.end;
    }
    const children = (part.parts || []).map(visit).filter(Boolean);
    if (!prose && !children.length) return null;
    const publisherLabel = part.props?.find((prop) => prop.name === 'label')?.value;
    const label = typeof publisherLabel === 'string' ? publisherLabel.trim() : '';
    return { id: part.id, ...(label ? { label } : {}), ...range, children };
  }
  const roots = (parts || []).filter((part) => part.name === 'statement' && part.class !== 'adversary_effect').map(visit).filter(Boolean);
  const hasClauses = roots.length > 1 || roots.some((root) => root.children.length > 0);
  return hasClauses && matchesDescription && buildPublisherClausePresentation(description, roots) ? roots : null;
}

function descriptionFromControl(control, resolveInserts) {
  const statementText = proseForPartName(control.parts, 'statement', resolveInserts);
  if (statementText) return statementText;
  if (['requirement', 'security_requirement'].includes(control.class)) return '';
  // Catalogs with no statement/guidance split (e.g. CSF subcategories): fall
  // back to every prose part in the node.
  const chunks = [];
  collectProse(control.parts, chunks, resolveInserts);
  const text = chunks.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return text;
}

function discussionFromControl(control, resolveInserts) {
  return proseForPartName(control.parts, 'guidance', resolveInserts);
}

function relatedControlIds(node, normalizeId) {
  return (node.links || [])
    .filter((link) => link.rel === 'related')
    .map((link) => normalizeId(String(link.href || '').replace(/^#/, '')))
    .filter(Boolean);
}

function propValue(props, name) {
  return (props || []).find((entry) => entry.name === name)?.value || '';
}

function assessmentLinks(part) {
  return (part.links || [])
    .map((entry) => entry.href || '')
    .filter(Boolean)
    .map((entry) => entry.replace(/^#/, ''));
}

function splitAssessmentObjects(value, resolveInserts) {
  return String(value || '')
    .split(/\n\s*\n/g)
    .map((entry) => cleanText(entry, resolveInserts))
    .filter(Boolean);
}

function flattenAssessmentObjectives(parts, resolveInserts, entries = []) {
  for (const part of parts || []) {
    if (part.name !== 'assessment-objective') continue;
    const prose = cleanText(part.prose, resolveInserts);
    if (prose) {
      entries.push({
        id: part.id || '',
        label: (propValue(part.props, 'label') || part.id || '').replace(/^(?:assessment-objective_)?DS-/, ''),
        prose,
        statement_refs: assessmentLinks(part),
      });
    }
    flattenAssessmentObjectives(part.parts, resolveInserts, entries);
  }
  return entries;
}

function collectAssessmentMethods(parts, resolveInserts) {
  return (parts || [])
    .filter((part) => part.name === 'assessment-method')
    .map((part) => ({
      id: part.id || '',
      label: propValue(part.props, 'label') || part.id || '',
      method: propValue(part.props, 'method') || '',
      objects: (part.parts || [])
        .filter((child) => child.name === 'assessment-objects')
        .flatMap((child) => splitAssessmentObjects(child.prose, resolveInserts)),
    }))
    .filter((entry) => entry.method || entry.objects.length);
}

function buildAssessmentMetadata(control, resolveInserts) {
  const objectives = flattenAssessmentObjectives(control.parts, resolveInserts);
  const methods = collectAssessmentMethods(control.parts, resolveInserts);
  if (!objectives.length && !methods.length) return null;
  return {
    source_key: ASSESSMENT_SOURCE_KEY,
    objectives,
    methods,
    objects: methods.map((entry) => entry.objects),
    procedure_text: objectives.map((entry) => entry.prose).join(' ').trim(),
  };
}

function oscalModel(document) {
  if (document?.catalog) return 'catalog';
  if (document?.profile) return 'profile';
  if (document?.['component-definition']) return 'component-definition';
  if (document?.['assessment-plan']) return 'assessment-plan';
  return null;
}

export function classifyOscalDocument(document) {
  const model = oscalModel(document);
  if (!model) {
    throw new Error(`Unsupported OSCAL document model. Supported models: ${SUPPORTED_OSCAL_MODELS.join(', ')}`);
  }
  return model;
}

/**
 * Fail closed before publisher OSCAL enters any Control Atlas normalizer.
 * This seam is intentionally separate from the independent NIST CLI check:
 * AJV protects the application boundary while the official tool validates
 * full upstream OSCAL conformance.
 */
export function validateOscalDocumentBoundary(document, expectedModel = null) {
  const recognizedModels = SUPPORTED_OSCAL_MODELS.filter((model) => document?.[model]);
  if (recognizedModels.length !== 1) {
    throw new Error(`OSCAL application boundary requires exactly one supported document model; found ${recognizedModels.length}`);
  }
  const model = recognizedModels[0];
  if (expectedModel && model !== expectedModel) {
    throw new Error(`Expected OSCAL ${expectedModel} document; received ${model}`);
  }
  const validate = validateOscalModel[model];
  if (!validate(document)) {
    throw new Error(`Invalid OSCAL ${model} at application boundary: ${validationMessage(validate.errors)}`);
  }
  return model;
}

export function validateNormalizedRecords(output) {
  if (!validateNormalizedOscal(output)) {
    throw new Error(`Invalid internal normalized records: ${validationMessage(validateNormalizedOscal.errors)}`);
  }
  for (const record of output.records) {
    if (['800-171-requirement', '800-172-requirement'].includes(record.type) && !record.description.trim() && record.status !== 'withdrawn') {
      throw new Error(`Active ${record.framework} requirement ${record.id} is missing publisher prose`);
    }
  }
  return output;
}

const validatedNormalizedOutput = validateNormalizedRecords;

export function normalize80053Id(oscalId) {
  return String(oscalId || '').toUpperCase();
}

export function normalize800171Id(oscalId) {
  const match = String(oscalId || '').match(/(\d{1,2})\.(\d{1,2})\.(\d{1,2})/);
  if (!match) return oscalId;
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`;
}

export function normalize800172Id(oscalId) {
  const match = String(oscalId || '').match(/(\d{1,2})\.(\d{1,2})\.(\d{1,2})([A-Z]?)/i);
  if (!match) return oscalId;
  return `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}${match[4]?.toUpperCase() || ''}`;
}

function isWithdrawn(node) {
  return propValue(node.props, 'status') === 'withdrawn';
}

function supersededByIds(node) {
  return (node.links || [])
    .filter((link) => ['incorporated-into', 'moved-to'].includes(link.rel))
    .map((link) => normalize80053Id(String(link.href || '').replace(/^#/, '')))
    .filter(Boolean);
}

function buildControlRecord(node, family, sourceKey, resolveInserts) {
  const withdrawn = isWithdrawn(node);
  const assessment = withdrawn ? null : buildAssessmentMetadata(node, resolveInserts);
  const desc = withdrawn
    ? (node.title || normalize80053Id(node.id))
    : descriptionFromControl(node, resolveInserts);
  const discussion = withdrawn ? '' : discussionFromControl(node, resolveInserts);
  const statementParts = withdrawn ? null : controlStatementParts(node.parts, desc, resolveInserts);
  const relatedControls = withdrawn ? [] : relatedControlIds(node, normalize80053Id);
  const supersededBy = withdrawn ? supersededByIds(node) : [];
  const metadata = {
    ...(assessment ? { assessment } : {}),
    ...(statementParts ? { control_statement_parts: statementParts } : {}),
    ...(discussion ? { discussion } : {}),
    ...(relatedControls.length ? { related_controls: relatedControls } : {}),
    ...(supersededBy.length ? { superseded_by: supersededBy } : {}),
    ...(withdrawn ? { publisher_withdrawal: {
      status: 'withdrawn', subject: 'control', publication_url: 'https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final',
      references: (node.links || []).filter(link => ['incorporated-into', 'moved-to'].includes(link.rel)).map(link => {
        const href = String(link.href || '').replace(/^#/, '');
        const normalized = normalize80053Id(href);
        const clause = /^([a-z]+-\d+)_smt\.([a-z])$/i.exec(href);
        return { relationship: link.rel, href: normalized, source_href: link.href,
          target_catalog: 'nist-800-53', target_id: href === 'sr' ? 'FAMILY-SR' : clause ? normalize80053Id(clause[1]) : normalized,
          ...(clause ? { clause_id: href, label: `${normalize80053Id(clause[1])}, clause ${clause[2]}` } : {}) };
      }),
    } } : {}),
  };
  return {
    id: normalize80053Id(node.id),
    type: '800-53-control',
    framework: '800-53',
    title: node.title || normalize80053Id(node.id),
    family: family || 'General',
    description: desc,
    source: { key: sourceKey },
    status: withdrawn ? 'withdrawn' : undefined,
    metadata: Object.keys(metadata).length ? metadata : undefined,
  };
}

function walk80053(nodes, familyTitle, records, sourceKey, parentParams) {
  for (const node of nodes || []) {
    const family = node.class === 'family' ? node.title : familyTitle;
    const cls = node.class || '';

    if (cls === 'SP800-53' && node.controls) {
      // Base control: build a sibling pool of enhancement params so cross-references
      // between enhancements under the same base (e.g. SC-42(2) -> SC-42(1) params)
      // resolve without a control needing every param defined on itself.
      const siblingEnhancementParams = node.controls.flatMap((enhancement) => enhancement.params || []);
      walk80053(node.controls, family, records, sourceKey, [...(node.params || []), ...siblingEnhancementParams]);
    } else if (node.controls) {
      walk80053(node.controls, family, records, sourceKey, parentParams);
    }
    if (node.groups) walk80053(node.groups, family, records, sourceKey, parentParams);

    if (!node.id) continue;
    if (cls === 'SP800-53' || cls === 'SP800-53-enhancement') {
      const resolveInserts = createParamResolver(node.params, parentParams);
      records.push(buildControlRecord(node, family, sourceKey, resolveInserts));
    }
  }
}

export function parse80053Catalog(catalogJson, sourceKey) {
  validateOscalDocumentBoundary(catalogJson, 'catalog');
  const records = [];
  walk80053(catalogJson.catalog?.groups, null, records, sourceKey);
  return validatedNormalizedOutput({
    schema_version: '1.0',
    source_key: sourceKey,
    records,
  });
}

function walkCsf(nodes, functionCtx, categoryCtx, records) {
  for (const node of nodes || []) {
    const statusProp = node.props?.find((p) => p.name === 'status')?.value;
    if (statusProp === 'withdrawn' || statusProp === 'deprecated' || statusProp === 'historical') {
      continue;
    }
    const nextFunctionCtx =
      node.class === 'function'
        ? { id: node.id, title: node.title }
        : functionCtx;
    const nextCategoryCtx =
      node.class === 'category' ? { id: node.id, title: node.title } : categoryCtx;
    if (node.controls) walkCsf(node.controls, nextFunctionCtx, nextCategoryCtx, records);
    if (node.groups) walkCsf(node.groups, nextFunctionCtx, nextCategoryCtx, records);
    if (node.class === 'subcategory') {
      if (!node.id) throw new Error('CSF OSCAL subcategory has no identity');
      const desc = descriptionFromControl(node);
      records.push({
        id: node.id,
        type: 'csf-subcategory',
        framework: 'csf',
        title: node.title || node.id,
        description: desc,
        function_id: nextFunctionCtx?.id || null,
        function: nextFunctionCtx?.title || null,
        category_id: nextCategoryCtx?.id || null,
        category: nextCategoryCtx?.title || null,
      });
    }
  }
}

export function parseCsfCatalog(catalogJson, sourceKey) {
  validateOscalDocumentBoundary(catalogJson, 'catalog');
  const records = [];
  walkCsf(catalogJson.catalog?.groups, null, null, records);

  const seen = new Set();
  if (!records.length) throw new Error('CSF OSCAL catalog contains no active subcategories');
  for (const row of records) {
    const parsed = /^([A-Z]{2})\.([A-Z]{2})-\d{2}$/.exec(row.id);
    if (!parsed || row.function_id !== parsed[1] || row.category_id !== `${parsed[1]}.${parsed[2]}`) {
      throw new Error(`CSF OSCAL hierarchy disagrees with subcategory ${row.id}`);
    }
    if (seen.has(row.id)) throw new Error(`Duplicate CSF OSCAL subcategory ${row.id}`);
    seen.add(row.id);
  }

  return validatedNormalizedOutput({
    schema_version: '1.0',
    source_key: sourceKey,
    records,
  });
}

function requirementWithdrawal(node, normalizeId, resources) {
  if (!isWithdrawn(node)) return null;
  const citedResources = (node.links || []).filter((link) => link.rel === 'external_reference')
    .map((link) => resources.find((resource) => `#${resource.uuid}` === link.href))
    .filter((resource) => resource?.title === 'SP_800_171_3_0_0'
      && resource.rlinks?.some((link) => link.href === 'https://csrc.nist.gov/pubs/sp/800/171/r3/final'));
  const references = (node.links || []).map((link) => {
    const relationship = String(link.rel || '');
    const href = String(link.href || '');
    const isDestination = ['incorporated_into', 'incorporated-into', 'addressed_by', 'addressed-by'].includes(relationship)
      && /^#?(?:SP_800_17[12]_)?\d{1,2}\.\d{1,2}\.\d{1,2}E?$/i.test(href);
    const resource = resources.find((entry) => `#${entry.uuid}` === href);
    return {
      relationship,
      href,
      ...(resource ? { label: resource.title || resource.citation?.text || href, locations: (resource.rlinks || []).map((entry) => entry.href) } : {}),
      ...(relationship === 'external_reference' && citedResources.length === 1 && /^\d{2}\.\d{2}\.\d{2}$/.test(href)
        ? { cited_catalog: 'nist-800-171', cited_id: normalize800171Id(href), citation_url: 'https://csrc.nist.gov/pubs/sp/800/171/r3/final' } : {}),
      ...(isDestination ? { target_id: normalizeId(href.replace(/^#/, '')), target_catalog: normalizeId === normalize800171Id ? 'nist-800-171' : 'nist-800-172' } : {}),
    };
  });
  const publicationPath = normalizeId === normalize800171Id ? '/pubs/sp/800/171/r3/final' : '/pubs/sp/800/172/r3/final';
  const publicationUrl = resources.flatMap((resource) => resource.rlinks || [])
    .map((link) => link.href).find((href) => href === `https://csrc.nist.gov${publicationPath}`);
  return { status: 'withdrawn', references, ...(publicationUrl ? { publication_url: publicationUrl } : {}) };
}

function requirementAssessment(node, resolveInserts) {
  const objectives = flattenAssessmentObjectives(node.parts, resolveInserts);
  const methods = collectAssessmentMethods(node.parts, resolveInserts);
  return {
    ...(objectives.length ? { assessment_objectives: objectives } : {}),
    ...(methods.length ? { assessment_method_details: methods } : {}),
  };
}

function adversaryEffects(node, resolveInserts, resources) {
  const groups = (node.parts || []).filter((part) => part.name === 'statement' && part.class === 'adversary_effect');
  if (!groups.length) return null;
  const items = groups.flatMap((group) => (group.parts || []).map((effect) => {
    const children = effect.parts || [];
    if (children.some((part) => !/^(?:I-|ER-)/.test(part.class || ''))) throw new Error(`Unsupported NIST adversary effect context: ${effect.id}`);
    return {
      id: effect.id, label: String(effect.class || '').split('-AE-')[0],
      description: cleanText(effect.prose, resolveInserts),
      impacts: children.filter((part) => part.class.startsWith('I-')).map((part) => ({ id: part.id, text: cleanText(part.prose, resolveInserts) })),
      expected_results: children.filter((part) => part.class.startsWith('ER-')).map((part) => ({ id: part.id, text: cleanText(part.prose, resolveInserts) })),
    };
  }));
  const references = groups.flatMap((group) => (group.links || []).flatMap((link) => {
    const resource = resources.find((entry) => `#${entry.uuid}` === link.href);
    return (resource?.rlinks || []).map((entry) => ({ title: resource.title || resource.citation?.text || 'NIST context source', url: entry.href }));
  }));
  return { items, references: references.filter((entry, index) => references.findIndex((prior) => prior.url === entry.url) === index) };
}

function walk800171(nodes, familyTitle, records, resources) {
  for (const node of nodes || []) {
    const family = node.class === 'family' ? node.title : familyTitle;
    if (node.controls) walk800171(node.controls, family, records, resources);
    if (node.groups) walk800171(node.groups, family, records, resources);
    if (node.class === 'requirement' && node.id) {
      const id = normalize800171Id(node.id);
      const resolveInserts = createParamResolver(node.params, { preferUsage: true });
      const desc = descriptionFromControl(node, resolveInserts);
      const discussion = discussionFromControl(node, resolveInserts);
      const relatedControls = relatedControlIds(node, normalize800171Id);
      const withdrawal = requirementWithdrawal(node, normalize800171Id, resources);
      const metadata = {
        ...(withdrawal ? { publisher_withdrawal: withdrawal } : {}),
        ...(!withdrawal ? requirementAssessment(node, resolveInserts) : {}),
        ...(controlStatementParts(node.parts, desc, resolveInserts) ? { control_statement_parts: controlStatementParts(node.parts, desc, resolveInserts) } : {}),
        ...(discussion ? { discussion } : {}),
        ...(relatedControls.length ? { related_controls: relatedControls } : {}),
      };
      records.push({
        id,
        type: '800-171-requirement',
        framework: '800-171',
        title: node.title || id,
        family: family || 'Requirements',
        description: desc,
        ...(withdrawal ? { status: 'withdrawn' } : {}),
        metadata: Object.keys(metadata).length ? metadata : undefined,
      });
    }
  }
}

export function parse800171Catalog(catalogJson, sourceKey) {
  validateOscalDocumentBoundary(catalogJson, 'catalog');
  const records = [];
  walk800171(catalogJson.catalog?.groups, null, records, catalogJson.catalog?.['back-matter']?.resources || []);
  reconcileNistPublication(catalogJson.catalog, records, '171');
  return validatedNormalizedOutput({
    schema_version: '1.0',
    source_key: sourceKey,
    records,
  });
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (char === '"') {
      if (inQuotes && next === '"') {
        field += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (char === ',' && !inQuotes) {
      row.push(field);
      field = '';
      continue;
    }
    if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && next === '\n') index += 1;
      row.push(field);
      if (row.some((entry) => entry.trim())) rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += char;
  }
  row.push(field);
  if (row.some((entry) => entry.trim())) rows.push(row);
  return rows;
}

export function parse800171CsvCatalog(csvText, sourceKey) {
  const [header = [], ...rows] = parseCsvRows(csvText);
  const columnIndex = (name) => header.findIndex((entry) => cleanText(entry).toLowerCase() === name.toLowerCase());
  const familyColumn = columnIndex('Family');
  const identifierColumn = columnIndex('Identifier');
  const requirementColumn = columnIndex('Security Requirement');
  const discussionColumn = columnIndex('Discussion');

  const records = rows
    .filter((row) => row[identifierColumn])
    .map((row) => {
      const desc = cleanText(row[requirementColumn]);
      const discussion = cleanText(row[discussionColumn]);
      const id = normalize800171Id(row[identifierColumn]);
      return {
        id,
        type: '800-171-requirement',
        framework: '800-171',
        title: id,
        family: cleanText(row[familyColumn]) || 'Requirements',
        description: desc,
        ...(discussion ? { metadata: { discussion } } : {}),
      };
    });

  return {
    schema_version: '1.0',
    source_key: sourceKey,
    records,
  };
}

function walk800172(nodes, familyTitle, records, resources) {
  for (const node of nodes || []) {
    const family = node.class === 'family' ? node.title : familyTitle;
    if (node.controls) walk800172(node.controls, family, records, resources);
    if (node.groups) walk800172(node.groups, family, records, resources);
    if (node.class === 'security_requirement' && node.id) {
      const id = normalize800172Id(node.id);
      const resolveInserts = createParamResolver(node.params, { preferUsage: true });
      const desc = descriptionFromControl(node, resolveInserts);
      const discussion = discussionFromControl(node, resolveInserts);
      const relatedControls = relatedControlIds(node, normalize800172Id);
      const withdrawal = requirementWithdrawal(node, normalize800172Id, resources);
      const effects = adversaryEffects(node, resolveInserts, resources);
      const metadata = {
        ...(withdrawal ? { publisher_withdrawal: withdrawal } : {}),
        ...(!withdrawal ? requirementAssessment(node, resolveInserts) : {}),
        ...(effects ? { adversary_effects: effects } : {}),
        ...(controlStatementParts(node.parts, desc, resolveInserts) ? { control_statement_parts: controlStatementParts(node.parts, desc, resolveInserts) } : {}),
        ...(discussion ? { discussion } : {}),
        ...(relatedControls.length ? { related_controls: relatedControls } : {}),
      };
      records.push({
        id,
        type: '800-172-requirement',
        framework: '800-172',
        title: node.title || id,
        family: family || 'Requirements',
        description: desc,
        ...(withdrawal ? { status: 'withdrawn' } : {}),
        metadata: Object.keys(metadata).length ? metadata : undefined,
      });
    }
  }
}

export function parse800172Catalog(catalogJson, sourceKey) {
  validateOscalDocumentBoundary(catalogJson, 'catalog');
  const records = [];
  walk800172(catalogJson.catalog?.groups, null, records, catalogJson.catalog?.['back-matter']?.resources || []);
  reconcileNistPublication(catalogJson.catalog, records, '172');
  return validatedNormalizedOutput({
    schema_version: '1.0',
    source_key: sourceKey,
    records,
  });
}

export function buildSearchTokens(record) {
  const parts = [record.id, record.title, record.family, record.framework, record.type]
    .filter(Boolean)
    .join(' ');
  return parts.toLowerCase();
}

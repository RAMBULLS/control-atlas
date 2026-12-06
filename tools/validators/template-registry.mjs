import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCE_FALLBACK } from '../../src/app/template-engine.mjs';

const REQUIRED_FIELDS = [
  'template_id',
  'name',
  'display_name',
  'artifact_type',
  'supported_formats',
  'input_options',
  'required_input_options',
  'source_refs',
  'official_resource_ids',
  'compatibility',
  'provenance',
  'disclaimer_required',
  'usage',
];

const ARTIFACT_TYPES = new Set([
  'security_plan_starter',
  'implementation_statement_worksheet',
  'evidence_expectation_matrix',
  'inheritance_worksheet',
  'reciprocity_checklist',
  'poam_starter',
  'assessment_planning_worksheet',
  'conmon_calendar',
  'hardware_baseline',
  'software_baseline',
]);

// The only interoperability labels a template may show publicly.
const COMPATIBILITY_CLASSES = new Set([
  'Verified interchange',
  'Field-aligned',
  'Concept-aligned',
]);

const FORMATS = new Set(['xlsx', 'docx']);
const INPUT_OPTIONS = new Set(['framework', 'baseline', 'control_family', 'selected_controls', 'environment_archetype']);

/** @param {{ sourceIds?: ReadonlySet<string>, resourceIds?: ReadonlySet<string> }} [references] */
export function validateTemplateRegistry(registry, references = {}) {
  const { sourceIds, resourceIds } = references;
  const errors = [];
  if (registry?.schema_version !== '1.0') {
    errors.push(`template registry schema_version must be 1.0 (got ${registry?.schema_version || 'missing'})`);
  }
  if (!Array.isArray(registry?.templates) || registry.templates.length === 0) {
    errors.push('template registry must include at least one template');
    return errors;
  }

  const seen = new Set();
  const documentRoutes = new Set();
  for (const template of registry.templates) {
    if (!template || typeof template !== 'object' || Array.isArray(template)) {
      errors.push('template registry entries must be objects');
      continue;
    }
    for (const field of REQUIRED_FIELDS) {
      if (template[field] === undefined || template[field] === null || template[field] === '') {
        errors.push(`template ${template.template_id || '<unknown>'} missing required field: ${field}`);
      }
    }
    if (template.template_id) {
      if (seen.has(template.template_id)) errors.push(`duplicate template_id: ${template.template_id}`);
      seen.add(template.template_id);
    }

    if (!ARTIFACT_TYPES.has(template.artifact_type)) {
      errors.push(`template ${template.template_id} has unsupported artifact_type: ${template.artifact_type}`);
    }
    if (!ARTIFACT_TYPES.has(template.name)) {
      errors.push(`template ${template.template_id} has no document generator for route: ${template.name}`);
    } else if (documentRoutes.has(template.name)) {
      errors.push(`duplicate template document route: ${template.name}`);
    } else {
      documentRoutes.add(template.name);
    }

    if (Array.isArray(template.supported_formats) && template.supported_formats.length > 0) {
      for (const fmt of template.supported_formats) {
        if (!FORMATS.has(fmt)) errors.push(`template ${template.template_id} has unsupported format: ${fmt}`);
      }
    } else {
      errors.push(`template ${template.template_id} supported_formats must be a non-empty array`);
    }

    const inputOptions = new Set(Array.isArray(template.input_options) ? template.input_options : []);
    if (Array.isArray(template.input_options)) {
      if (inputOptions.size !== template.input_options.length) {
        errors.push(`template ${template.template_id} repeats an input_option`);
      }
      for (const opt of inputOptions) {
        if (!INPUT_OPTIONS.has(opt)) errors.push(`template ${template.template_id} has unsupported input_option: ${opt}`);
      }
    } else {
      errors.push(`template ${template.template_id} input_options must be an array`);
    }
    for (const option of ['baseline', 'control_family', 'selected_controls']) {
      if (inputOptions.has(option) && !inputOptions.has('framework')) {
        errors.push(`template ${template.template_id} cannot offer ${option} without framework`);
      }
    }
    if (Array.isArray(template.required_input_options)) {
      const requiredOptions = new Set(template.required_input_options);
      if (requiredOptions.size !== template.required_input_options.length) {
        errors.push(`template ${template.template_id} repeats a required_input_option`);
      }
      for (const opt of requiredOptions) {
        if (!INPUT_OPTIONS.has(opt)) {
          errors.push(`template ${template.template_id} has unsupported required_input_option: ${opt}`);
        }
        if (!inputOptions.has(opt)) {
          errors.push(`template ${template.template_id} requires undeclared input_option: ${opt}`);
        }
      }
    } else {
      errors.push(`template ${template.template_id} required_input_options must be an array`);
    }

    if (!Array.isArray(template.source_refs)) {
      errors.push(`template ${template.template_id} source_refs must be an array`);
    } else if (sourceIds) {
      for (const id of template.source_refs) {
        if (!sourceIds.has(id)) errors.push(`template ${template.template_id} references unknown source: ${id}`);
      }
    }
    if (!Array.isArray(template.official_resource_ids) || template.official_resource_ids.length === 0) {
      errors.push(`template ${template.template_id} official_resource_ids must be a non-empty array`);
    } else if (resourceIds) {
      for (const id of template.official_resource_ids) {
        if (!resourceIds.has(id)) errors.push(`template ${template.template_id} references unknown resource: ${id}`);
      }
    }
    if (typeof template.disclaimer_required !== 'boolean') errors.push(`template ${template.template_id} disclaimer_required must be boolean`);

    const usage = template.usage;
    if (!usage || typeof usage !== 'object') {
      errors.push(`template ${template.template_id} missing usage { use_for, not_for }`);
    } else {
      for (const key of ['use_for', 'not_for']) {
        if (typeof usage[key] !== 'string' || usage[key].trim().length < 10) {
          errors.push(`template ${template.template_id} usage.${key} must be a plain-language sentence`);
        }
      }
    }

    const compatibility = template.compatibility;
    if (!compatibility || typeof compatibility !== 'object') {
      errors.push(`template ${template.template_id} missing compatibility metadata`);
    } else {
      if (!COMPATIBILITY_CLASSES.has(compatibility.classification)) {
        errors.push(`template ${template.template_id} has unsupported compatibility classification: ${compatibility.classification}`);
      }
      if ((compatibility.classification === 'Verified interchange') !== (template.provenance?.verified_interchange === true)) {
        errors.push(`template ${template.template_id} may be "Verified interchange" only when provenance.verified_interchange is true, and the reverse`);
      }
      if (typeof compatibility.claim !== 'string' || compatibility.claim.trim() === '') {
        errors.push(`template ${template.template_id} compatibility.claim must be non-empty`);
      }
      if (typeof compatibility.limitations !== 'string' || compatibility.limitations.trim() === '') {
        errors.push(`template ${template.template_id} compatibility.limitations must be non-empty`);
      }
    }

    const provenance = template.provenance;
    if (!provenance || typeof provenance !== 'object') {
      errors.push(`template ${template.template_id} missing provenance metadata`);
    } else {
      if (typeof provenance.basis !== 'string' || provenance.basis.trim() === '') {
        errors.push(`template ${template.template_id} provenance.basis must be non-empty`);
      }
      if (typeof provenance.verified_interchange !== 'boolean') {
        errors.push(`template ${template.template_id} provenance.verified_interchange must be boolean`);
      }
    }

    const alt = template.official_alternative;
    if (!alt || typeof alt !== 'object') {
      errors.push(`template ${template.template_id} missing official_alternative { label, url }`);
    } else {
      if (typeof alt.label !== 'string' || alt.label.trim() === '') {
        errors.push(`template ${template.template_id} official_alternative.label must be a non-empty string`);
      }
      if (typeof alt.url !== 'string' || !/^https:\/\//.test(alt.url)) {
        errors.push(`template ${template.template_id} official_alternative.url must be an https URL`);
      }
    }
  }

  return errors;
}

export function loadTemplateRegistry(path, references) {
  const fileContent = readFileSync(path, 'utf8');
  let registry;
  try {
    registry = JSON.parse(fileContent);
  } catch (err) {
    return { registry: null, errors: [`Failed to parse ${path}: ${err.message}`] };
  }
  const errors = validateTemplateRegistry(registry, references);
  return { registry, errors };
}

/** Used before indexing template routes and before copying the public registry. */
export function loadPublishableTemplateRegistry(dataDirectory) {
  const read = (name) => JSON.parse(readFileSync(join(dataDirectory, name), 'utf8'));
  const sourceIds = new Set([
    ...read('source-registry.json').sources.map((source) => source.id),
    ...Object.keys(SOURCE_FALLBACK),
  ]);
  const resourceIds = new Set([
    ...read('official-artifact-registry.json').artifacts.map((artifact) => artifact.artifact_id),
    ...read('compliance-tool-registry.json').tools.map((tool) => tool.tool_id),
  ]);
  const { registry, errors } = loadTemplateRegistry(join(dataDirectory, 'template-registry.json'), { sourceIds, resourceIds });
  if (errors.length > 0) throw new Error(`Invalid template registry:\n${errors.join('\n')}`);
  return registry;
}

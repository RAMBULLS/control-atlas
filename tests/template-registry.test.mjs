import { test } from 'node:test';
import assert from 'node:assert';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPublishableTemplateRegistry, loadTemplateRegistry, validateTemplateRegistry } from '../tools/validators/template-registry.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('Template Registry Validation', async (t) => {
  await t.test('data/template-registry.json is valid', () => {
    const { registry, errors } = loadTemplateRegistry(join(ROOT, 'data', 'template-registry.json'));
    assert.deepEqual(errors, [], `Validation errors found:\n${errors.join('\n')}`);
    assert.ok(registry.templates.length > 0, 'Registry must contain templates');
  });

  await t.test('every template advertises only Word or Excel', () => {
    const { registry } = loadTemplateRegistry(join(ROOT, 'data', 'template-registry.json'));
    const allowedFormats = new Set(['docx', 'xlsx']);
    for (const template of registry.templates) {
      assert.ok(template.supported_formats.length > 0, `${template.name} must offer a document format`);
      for (const format of template.supported_formats) {
        assert.ok(allowedFormats.has(format), `${template.name} advertises removed format: ${format}`);
      }
    }
  });

  await t.test('required inputs are explicit subsets of visible inputs', () => {
    const { registry } = loadTemplateRegistry(join(ROOT, 'data', 'template-registry.json'));
    for (const template of registry.templates) {
      assert.ok(Array.isArray(template.required_input_options));
      for (const option of template.required_input_options) {
        assert.ok(template.input_options.includes(option));
      }
    }
  });

  await t.test('requiring a field that the worksheet cannot display is rejected', () => {
    const { registry } = loadTemplateRegistry(join(ROOT, 'data', 'template-registry.json'));
    const template = registry.templates.find((item) => item.name === 'implementation_statement_worksheet');
    template.input_options = ['framework'];

    assert.deepEqual(validateTemplateRegistry(registry), [
      `template ${template.template_id} requires undeclared input_option: baseline`,
    ]);
  });

  await t.test('repeated fields and fields without their prerequisite catalog are rejected', () => {
    const { registry } = loadTemplateRegistry(join(ROOT, 'data', 'template-registry.json'));
    const template = registry.templates.find((item) => item.name === 'security_plan_starter');
    template.input_options = ['baseline', 'baseline'];
    template.required_input_options = ['baseline', 'baseline'];
    const errors = validateTemplateRegistry(registry);
    assert.ok(errors.some((error) => error.includes('repeats an input_option')));
    assert.ok(errors.some((error) => error.includes('repeats a required_input_option')));
    assert.ok(errors.some((error) => error.includes('cannot offer baseline without framework')));
  });

  await t.test('the publication preflight accepts the current registry and its older source references', () => {
    const published = loadPublishableTemplateRegistry(join(ROOT, 'data'));
    assert.ok(published.templates.some((template) => template.source_refs.includes('dcsa-hardware-list')));
  });

  await t.test('duplicate or unsupported routes, missing fields and unresolved references are rejected', () => {
    const { registry } = loadTemplateRegistry(join(ROOT, 'data', 'template-registry.json'));
    const [first, second, third] = registry.templates;
    second.name = first.name;
    third.name = 'unsupported_document';
    delete first.display_name;
    first.supported_formats = [];
    first.source_refs = ['missing-test-source'];
    first.official_resource_ids = ['missing-test-resource'];
    const errors = validateTemplateRegistry(registry, {
      sourceIds: new Set(registry.templates.slice(1).flatMap((template) => template.source_refs)),
      resourceIds: new Set(registry.templates.slice(1).flatMap((template) => template.official_resource_ids)),
    }).join('\n');
    assert.match(errors, /duplicate template document route: security_plan_starter/);
    assert.match(errors, /has no document generator for route: unsupported_document/);
    assert.match(errors, /missing required field: display_name/);
    assert.match(errors, /supported_formats must be a non-empty array/);
    assert.match(errors, /references unknown source: missing-test-source/);
    assert.match(errors, /references unknown resource: missing-test-resource/);
  });
});

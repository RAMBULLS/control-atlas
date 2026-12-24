import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import officialArtifacts from '../data/official-artifact-registry.json' with { type: 'json' };
import complianceWorkflows from '../data/compliance-workflows.json' with { type: 'json' };
import templateRegistry from '../data/template-registry.json' with { type: 'json' };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RETRIEVED_ON = '2026-07-16';
const COMPATIBILITY_LEVELS = [
  'official_current',
  'official_legacy',
  'official_guidance',
  'official_reference',
  'schema_aligned',
  'community_reference',
  'unverified',
];

function readJson(relativePath) {
  return JSON.parse(readFileSync(join(ROOT, relativePath), 'utf8'));
}

function assertUniqueIds(items, key, label) {
  const ids = items.map((item) => item[key]);
  assert.equal(new Set(ids).size, ids.length, `${label} IDs must be unique`);
  for (const id of ids) {
    assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `${label} ID must be URL-safe: ${id}`);
  }
}

function assertHttps(value, label) {
  assert.match(value, /^https:\/\//, `${label} must use HTTPS`);
}

test('artifact nexus registries are internally consistent', async (t) => {
  const artifactsRegistry = readJson('data/official-artifact-registry.json');
  const workflowsRegistry = readJson('data/compliance-workflows.json');
  const toolsRegistry = readJson('data/compliance-tool-registry.json');
  const templateRegistry = readJson('data/template-registry.json');

  await t.test('registry metadata and compatibility vocabulary are pinned', () => {
    for (const [name, registry] of [
      ['artifacts', artifactsRegistry],
      ['workflows', workflowsRegistry],
      ['tools', toolsRegistry],
    ]) {
      assert.equal(registry.schema_version, '1.0', `${name} schema version must be explicit`);
      assert.equal(registry.retrieved_on, RETRIEVED_ON, `${name} retrieval date must be pinned`);
    }
    assert.deepEqual(artifactsRegistry.compatibility_levels, COMPATIBILITY_LEVELS);
  });

  await t.test('artifact records are attributable, dated, and honestly classified', () => {
    assert.ok(artifactsRegistry.artifacts.length >= 30, 'catalog must cover the initial federal artifact families');
    assertUniqueIds(artifactsRegistry.artifacts, 'artifact_id', 'artifact');

    for (const artifact of artifactsRegistry.artifacts) {
      for (const field of [
        'title',
        'artifact_family',
        'publisher',
        'classification',
        'status',
        'version',
        'retrieved_on',
        'landing_url',
        'summary',
        'provenance_note',
        'license_or_use_note',
      ]) {
        assert.equal(typeof artifact[field], 'string', `${artifact.artifact_id}.${field} must be a string`);
        assert.ok(artifact[field].trim(), `${artifact.artifact_id}.${field} must not be blank`);
      }
      assert.ok(COMPATIBILITY_LEVELS.includes(artifact.classification), `${artifact.artifact_id} has an unknown classification`);
      assert.equal(artifact.retrieved_on, artifact.artifact_id.endsWith('-v1r8') ? '2026-12-24' : artifact.artifact_id === 'dcsa-daag-access' ? '2026-12-23' : RETRIEVED_ON, `${artifact.artifact_id} retrieval date must match its own recorded observation`);
      assertHttps(artifact.landing_url, `${artifact.artifact_id}.landing_url`);
      if (artifact.download_url !== null) {
        assertHttps(artifact.download_url, `${artifact.artifact_id}.download_url`);
      }
      assert.ok(Array.isArray(artifact.formats) && artifact.formats.length > 0, `${artifact.artifact_id} must name at least one format`);
      assert.ok(Array.isArray(artifact.limitations), `${artifact.artifact_id}.limitations must be an array`);
    }
  });

  await t.test('FedRAMP current schemas and legacy transition artifacts are distinct', () => {
    const currentSchemas = artifactsRegistry.artifacts.filter(
      (artifact) => artifact.artifact_id.startsWith('fedramp-schema-') && artifact.classification === 'official_current',
    );
    assert.equal(currentSchemas.length, 11, 'all eleven dated FedRAMP 2026 schemas must be cataloged');
    assert.ok(currentSchemas.every((artifact) => artifact.download_url?.endsWith('.json')));
    for (const id of [
      'fedramp-2026-consolidated-rules-json',
      'fedramp-2026-rules-schema',
      'fedramp-2026-schema-index',
    ]) {
      const artifact = artifactsRegistry.artifacts.find((item) => item.artifact_id === id);
      assert.equal(artifact?.classification, id === 'fedramp-2026-schema-index' ? 'official_current' : 'official_reference', `${id} keeps its actual reference scope`);
    }

    const legacyIds = new Set(
      artifactsRegistry.artifacts
        .filter((artifact) => artifact.classification === 'official_legacy')
        .map((artifact) => artifact.artifact_id),
    );
    for (const id of [
      'fedramp-legacy-assets-2026-transition',
      'fedramp-legacy-package-checklist',
      'fedramp-legacy-ssp',
      'fedramp-legacy-crm-cis',
      'fedramp-legacy-integrated-inventory',
      'fedramp-legacy-cryptographic-modules',
      'fedramp-legacy-poam',
      'fedramp-legacy-sap',
      'fedramp-legacy-sar',
      'fedramp-legacy-conmon-deliverables',
      'fedramp-legacy-oscal-automation-archive',
    ]) {
      assert.ok(legacyIds.has(id), `missing legacy artifact: ${id}`);
    }
    const oscalArchive = artifactsRegistry.artifacts.find(
      (artifact) => artifact.artifact_id === 'fedramp-legacy-oscal-automation-archive',
    );
    assert.match(oscalArchive.provenance_note, /GSA|official/i);
    assert.match(oscalArchive.license_or_use_note, /CC0|public domain/i);
  });

  await t.test('foundational DCSA, STIG, PPSM, OSCAL, and eMASS sources are present', () => {
    const ids = new Set(artifactsRegistry.artifacts.map((artifact) => artifact.artifact_id));
    for (const id of [
      'dcsa-daapm-v2-2',
      'dcsa-hardware-list-2020',
      'dcsa-software-list-2020',
      'dcsa-access-authorization-2020',
      'dcsa-privileged-access-authorization-2020',
      'dcsa-maintenance-change-log-2020',
      'disa-stig-viewer-guide-v1r7',
      'disa-stig-viewer-csv-contract-v1r7',
      'disa-stig-viewer-cklb-emass-guidance-v1r7',
      'dodi-8551-01-ppsm-2023',
      'disa-ppsm-registry-training',
      'nist-oscal-models-v1-2-2',
      'mitre-emass-api-openapi-v3-22',
    ]) {
      assert.ok(ids.has(id), `missing foundational artifact: ${id}`);
    }

    const emassSchema = artifactsRegistry.artifacts.find(
      (artifact) => artifact.artifact_id === 'mitre-emass-api-openapi-v3-22',
    );
    assert.equal(emassSchema.classification, 'schema_aligned');
    assert.ok(emassSchema.limitations.some((item) => /not proof|not a DISA|trail/i.test(item)));
  });

  await t.test('tool records expose provenance, access, license, and limitations', () => {
    assertUniqueIds(toolsRegistry.tools, 'tool_id', 'tool');
    const requiredToolIds = [
      'disa-stig-viewer',
      'disa-evaluate-stig',
      'mitre-emass-client',
      'mitre-emasser',
      'mitre-saf-cli',
      'mitre-heimdall',
      'stig-manager-client-modules',
      'vulnerator',
      'openscap',
      'microsoft-powerstig',
      'complianceascode-content',
    ];
    const ids = new Set(toolsRegistry.tools.map((tool) => tool.tool_id));
    for (const id of requiredToolIds) assert.ok(ids.has(id), `missing tool: ${id}`);

    for (const tool of toolsRegistry.tools) {
      assert.ok(COMPATIBILITY_LEVELS.includes(tool.classification), `${tool.tool_id} has an unknown classification`);
      assert.equal(tool.retrieved_on, RETRIEVED_ON, `${tool.tool_id} retrieval date must be pinned`);
      assertHttps(tool.project_url, `${tool.tool_id}.project_url`);
      if (tool.repository_url !== null) assertHttps(tool.repository_url, `${tool.tool_id}.repository_url`);
      if (tool.license_url !== null) assertHttps(tool.license_url, `${tool.tool_id}.license_url`);
      for (const field of ['supported_inputs', 'supported_outputs', 'artifact_families', 'access_requirements', 'limitations']) {
        assert.ok(Array.isArray(tool[field]) && tool[field].length > 0, `${tool.tool_id}.${field} must be a non-empty array`);
      }
    }

    const evaluateStig = toolsRegistry.tools.find((tool) => tool.tool_id === 'disa-evaluate-stig');
    assert.equal(evaluateStig.classification, 'unverified');
    assert.match(evaluateStig.access_requirements.join(' '), /CAC|authorized/i);
    assert.match(evaluateStig.license, /not publicly verifiable/i);

    const vulnerator = toolsRegistry.tools.find((tool) => tool.tool_id === 'vulnerator');
    assert.equal(vulnerator.status, 'historical_reference');
    assert.ok(vulnerator.limitations.some((item) => /independently tested|stale|current/i.test(item)));
  });

  await t.test('workflow references resolve to catalog records', () => {
    assertUniqueIds(workflowsRegistry.workflows, 'workflow_id', 'workflow');
    const artifactIds = new Set(artifactsRegistry.artifacts.map((artifact) => artifact.artifact_id));
    const toolIds = new Set(toolsRegistry.tools.map((tool) => tool.tool_id));
    const templateIds = new Set(templateRegistry.templates.map((template) => template.template_id));

    for (const workflow of workflowsRegistry.workflows) {
      assert.ok(workflow.audiences.includes('novice') || workflow.audiences.length > 1, `${workflow.workflow_id} must identify its audience`);
      assert.ok(workflow.steps.length >= 3, `${workflow.workflow_id} must provide an executable sequence`);
      assert.ok(workflow.readiness_checks.length >= 3, `${workflow.workflow_id} must provide readiness checks`);
      assert.ok(workflow.boundary_note.trim(), `${workflow.workflow_id} must state its decision boundary`);

      for (const id of workflow.artifact_ids) assert.ok(artifactIds.has(id), `${workflow.workflow_id} references unknown artifact ${id}`);
      for (const id of workflow.tool_ids) assert.ok(toolIds.has(id), `${workflow.workflow_id} references unknown tool ${id}`);
      for (const id of workflow.companion_template_ids) assert.ok(templateIds.has(id), `${workflow.workflow_id} references unknown template ${id}`);

      const orders = workflow.steps.map((step) => step.order);
      assert.deepEqual(orders, orders.map((_, index) => index + 1), `${workflow.workflow_id} step order must be contiguous`);
      const assignedTemplateIds = new Set();
      for (const step of workflow.steps) {
        for (const id of step.artifact_ids) assert.ok(artifactIds.has(id), `${workflow.workflow_id} step references unknown artifact ${id}`);
        for (const id of step.tool_ids) assert.ok(toolIds.has(id), `${workflow.workflow_id} step references unknown tool ${id}`);
        for (const id of step.companion_template_ids || []) {
          assert.ok(workflow.companion_template_ids.includes(id), `${workflow.workflow_id} step references undeclared template ${id}`);
          assert.ok(!assignedTemplateIds.has(id), `${workflow.workflow_id} repeats template ${id} across steps`);
          assignedTemplateIds.add(id);
        }
        assert.ok(step.completion_signal.trim(), `${workflow.workflow_id} step ${step.order} needs a completion signal`);
      }
    }
  });

  await t.test('every generated template resolves its official resources', () => {
    const resourceIds = new Set([
      ...artifactsRegistry.artifacts.map((artifact) => artifact.artifact_id),
      ...toolsRegistry.tools.map((tool) => tool.tool_id),
    ]);
    for (const template of templateRegistry.templates) {
      assert.ok(
        Array.isArray(template.official_resource_ids) && template.official_resource_ids.length > 0,
        `${template.template_id} must link to at least one official or interoperability resource`,
      );
      for (const id of template.official_resource_ids) {
        assert.ok(resourceIds.has(id), `${template.template_id} references unknown official resource ${id}`);
      }
    }
  });
});


test('DCSA current workflows use DAAG access while DAAPM and 2020 forms remain historical', () => {
  const artifacts = officialArtifacts.artifacts;
  const guide = artifacts.find((row) => row.artifact_id === 'dcsa-daag-access');
  assert.equal(guide.download_url, null);
  assert.equal(guide.landing_url, 'https://www.dcsa.mil/Industrial-Security/NISP-Cybersecurity-Office-NCSO/');
  assert.ok(guide.summary.includes('get the guide in NISP eMASS'));
  assert.ok(guide.provenance_note.includes('250930%20VOI%20Newsletter.pdf#page=3'));
  const prior = artifacts.filter((row) => row.artifact_id.startsWith('dcsa-') && row.artifact_id !== guide.artifact_id);
  assert.equal(prior.length, 8);
  assert.ok(prior.every((row) => row.status === 'legacy_transition_reference' && row.classification === 'official_legacy'));
  assert.ok(prior.find((row) => row.artifact_id === 'dcsa-daapm-v2-2').summary.includes('October 1, 2025'));
  for (const id of ['build-authorization-package', 'prepare-reciprocity-review']) {
    const workflow = complianceWorkflows.workflows.find((row) => row.workflow_id === id);
    assert.ok(workflow.artifact_ids.includes(guide.artifact_id));
    assert.ok(!JSON.stringify(workflow).includes('dcsa-daapm-v2-2'));
  }
  const template = templateRegistry.templates.find((row) => row.template_id === 'tpl-reciprocity');
  assert.ok(template.official_resource_ids.includes(guide.artifact_id));
});


test('current Viewer handoffs use V1R8 while older guides and unavailable DCSA forms remain historical', () => {
  const artifacts = officialArtifacts.artifacts;
  const workflow = complianceWorkflows.workflows.find(item => item.workflow_id === 'run-stig-assessment');
  assert.ok(workflow);
  for (const id of workflow.artifact_ids.filter(id => id.startsWith('disa-stig-viewer-'))) {
    assert.ok(id.endsWith('-v1r8'));
    const artifact = artifacts.find(item => item.artifact_id === id);
    assert.match(artifact.download_url, /U_STIG_Viewer_3-x_User_Guide_V1R8.pdf$/);
    assert.match(artifact.provenance_note, /August 13, 2026/);
    assert.match(artifact.provenance_note, /August 18, 2026/);
  }
  for (const artifact of artifacts.filter(item => item.artifact_id.startsWith('disa-stig-viewer-') && item.artifact_id.endsWith('-v1r7'))) {
    assert.equal(artifact.status, 'historical');
    assert.equal(artifact.classification, 'official_legacy');
    assert.match(artifact.download_url, /V1R7/);
  }
  const maintenance = artifacts.find(item => item.artifact_id === 'dcsa-maintenance-change-log-2020');
  assert.equal(maintenance.download_url, null);
  assert.match(maintenance.provenance_note, /February 2020/);
  assert.match(maintenance.landing_url, /NISP-Cybersecurity-Office-NCSO/);
});


test('supported OSCAL and dated rules references never claim a newer current release or a new retrieval', () => {
  const oscal = officialArtifacts.artifacts.find(row => row.artifact_id === 'nist-oscal-models-v1-2-2');
  assert.equal(oscal.classification, 'official_reference');
  assert.equal(oscal.status, 'supported_edition');
  assert.equal(oscal.version, '1.2.2');
  assert.equal(oscal.retrieved_on, '2026-07-16');
  for (const id of ['fedramp-2026-consolidated-rules-json', 'fedramp-2026-rules-schema']) {
    const row = officialArtifacts.artifacts.find(item => item.artifact_id === id);
    assert.equal(row.classification, 'official_reference');
    assert.match(row.status, /^dated_/);
    assert.equal(row.retrieved_on, '2026-07-16');
    assert.ok(row.version.includes('2026.07.14.01'));
  }
  const template = templateRegistry.templates.find(row => row.template_id === 'tpl-evid-exp');
  assert.ok(template.official_resource_ids.includes('disa-stig-viewer-guide-v1r8'));
  assert.ok(!template.official_resource_ids.includes('disa-stig-viewer-guide-v1r7'));
  assert.ok(officialArtifacts.artifacts.some(row => row.artifact_id === 'disa-stig-viewer-guide-v1r7'));
});

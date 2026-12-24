import { ASSESSMENT_RESOURCE_CONTEXT, resourceTaskContext } from "../src/shared/practitioner-resource-context.mjs";
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { RESOURCE_CONTEXT_IDS, resourceContextFile, contextualResourceProjection, eligibleContextualResources, contextualResourceSet, contextualScopeLabel, contextualResourceRecommendations } from '../src/ui/lib/contextualResourceRecommendations.mjs';
import { mergeResourceMembership } from '../src/shared/resource-membership.mjs';
const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const dataset = read('../data/commons-resource-dataset.json');
const registry = read('../data/compliance-tool-registry.json');
const resources = mergeResourceMembership(dataset.resources, registry).resources;
test('contextual eligibility is the complete directory set, not the module rendering cap', () => {
  for (const context of ['disa-stig', 'nist-800-53', 'nist-800-37', 'fedramp-2026', 'cmmc-2', 'mitre-d3fend']) {
    const eligible = eligibleContextualResources(resources, context);
    const records = contextualResourceSet(resources, context);
    assert.ok(eligible.length, context);
    assert.deepEqual(eligible.map(resource => resource.id), records.map(entry => entry.resource.id));
    assert.deepEqual(contextualResourceRecommendations({ resources, contextType: 'catalog', context, maxItems: resources.length }).map(entry => entry.resource.id), eligible.map(resource => resource.id));
    assert.equal(new Set(eligible.map(resource => resource.id)).size, eligible.length);
    assert.ok(records.every(entry => entry.structural === false && entry.reason));
  }
  const all = eligibleContextualResources(resources, 'disa-stig');
  assert.ok(all.length > 3);
  assert.equal(contextualResourceRecommendations({ resources, contextType: 'stig', context: 'disa-stig', maxItems: 3 }).length, 3);
  assert.equal(eligibleContextualResources(resources, 'disa-stig').length, all.length);
});
test('unknown, empty, unrelated and summary-only contexts do not acquire an eligible set', () => {
  assert.deepEqual(eligibleContextualResources(resources, 'unknown-publication'), []);
  assert.deepEqual(eligibleContextualResources(resources, ''), []);
  const unrelated = dataset.resources.find(resource => resource.id === 'tool-disa-stig-viewer');
  const proseOnly = { ...unrelated, frameworks: [], programs: [], controlFamilies: [], summary: 'NIST SP 800-53 control implementation' };
  assert.deepEqual(eligibleContextualResources([proseOnly], 'nist-800-53'), []);
  assert.deepEqual(eligibleContextualResources([unrelated], 'mitre-d3fend'), []);
  assert.equal(contextualScopeLabel('nist-800-53:AC-2'), '800-53');
  assert.equal(contextualScopeLabel('unknown-publication'), '');
});
test('registry projections retain their provenance in the exact contextual set', () => {
  const item = eligibleContextualResources(resources, 'disa-stig').find(resource => resource.id === 'tool-disa-evaluate-stig');
  assert.ok(item);
  assert.equal(item.membershipKind, 'tool_registry_projection');
  assert.equal(item.toolRegistry.status, 'access_restricted');
  assert.equal(item.lastCheckedAt, null, 'Tool registration is not a publisher check.');
  assert.ok(!Object.hasOwn(item, 'claimEvidence'));
  const newer = eligibleContextualResources(resources, 'fedramp-2026');
  assert.ok(!newer.some(resource => resource.id === 'template-fedramp-ssp-rev5'));
});

test('assessment context uses the existing task references without claiming procedure applicability', () => {
 const ids=ASSESSMENT_RESOURCE_CONTEXT.resources.map(resource=>resource.id);
 assert.deepEqual(eligibleContextualResources(resources,'task:assessment').map(resource=>resource.id),ids);
 assert.deepEqual(eligibleContextualResources(resources,'nist-800-53a:AC-2').map(resource=>resource.id),ids);
 assert.equal(resourceTaskContext('nist-800-53a')?.id,'task:assessment');
 assert.equal(resourceTaskContext('nist-800-53'),null);
 assert.equal(contextualScopeLabel('task:assessment'),'Assessment preparation');
 assert.ok(ids.every(id=>resources.some(resource=>resource.id===id)));
 assert.ok(contextualResourceSet(resources,'task:assessment').every(row=>row.structural===false && row.relation==='reviewed task reference'));
});


test('small context delivery retains the exact complete eligibility and practical resource facts', () => {
  for (const context of RESOURCE_CONTEXT_IDS) {
    const projected = contextualResourceProjection(resources, context);
    assert.deepEqual(projected.map(row => row.id), eligibleContextualResources(resources, context).map(row => row.id));
    assert.ok(resourceContextFile(context).startsWith('resource-context/'));
    assert.ok(!resourceContextFile(context).includes(':'));
    for (const row of projected) {
      const original = resources.find(resource => resource.id === row.id);
      for (const key of ['name', 'canonicalUrl', 'summary', 'cardPurpose', 'frameworks', 'artifactTypes', 'toolRegistry', 'accessType'])
        assert.deepEqual(row[key], original[key], `${context} ${row.id} ${key}`);
      assert.equal('searchableText' in row, false);
    }
  }
  assert.deepEqual(contextualResourceProjection(resources, 'unknown'), []);
  assert.equal(resourceContextFile('unknown:AC-2'), '');
  assert.equal(resourceContextFile('nist-800-53:AC-2'), 'resource-context/nist-800-53.json');
  assert.equal(resourceContextFile('nist-800-53a:AC-2'), 'resource-context/task-assessment.json');
  assert.ok(contextualResourceProjection(resources, 'disa-stig').some(row => row.id === 'tool-disa-stig-viewer'));
  assert.ok(contextualResourceProjection(resources, 'disa-stig').some(row => row.id === 'tool-disa-scap-compliance-checker'));
});


test('CUI reader and directory share explicitly scoped NARA assistance without unrelated tools', () => {
  const result = contextualResourceSet(resources, 'cui-policy:homeland-security-agreement-info');
  assert.ok(result.some(item => item.resource.id === 'official-cui-registry'));
  assert.ok(result.every(item => item.structural === false));
  const unrelated = resources.find(item => item.id === 'tool-disa-stig-viewer');
  assert.deepEqual(contextualResourceSet([unrelated], 'cui-policy'), []);
  assert.ok(!contextualResourceSet(resources, 'cmmc-2:LEVEL-3').some(item => item.resource.id === 'service-sprs-cyber-reports'));
});


test('legacy Rev. 5 templates remain discoverable in their own scope without leading generic control help', () => {
  const legacy = ['template-fedramp-ssp-rev5', 'template-fedramp-poam-rev5'];
  const scoped = contextualResourceSet(resources, 'fedramp-rev5').map(item => item.resource.id);
  for (const id of legacy) {
    assert.ok(scoped.includes(id));
    assert.ok(!contextualResourceSet(resources, 'nist-800-53').some(item => item.resource.id === id));
    const resource = resources.find(item => item.id === id);
    assert.equal(resource.resourceLane, 'legacy');
    assert.match(resource.name, /Legacy.*Rev. 5/);
    assert.match(resource.name, /Word|Excel/);
  }
});

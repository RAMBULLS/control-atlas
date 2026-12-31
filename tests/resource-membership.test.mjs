import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { mergeResourceMembership, normalizeMembershipUrl, applyResourceAccessObservations } from '../src/shared/resource-membership.mjs';
const read = path => JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const dataset = read('../data/commons-resource-dataset.json');
const registry = read('../data/compliance-tool-registry.json');

test('all registered tools reconcile by stored URL while every Commons resource is preserved',()=>{
 const result=mergeResourceMembership(dataset.resources,registry);
 assert.ok(registry.tools.length);
 assert.deepEqual(result.audit.map(item=>item.toolId).sort(),registry.tools.map(item=>item.tool_id).sort());
 const matched = result.audit.filter(item=>item.disposition==='matched');
 const added = result.audit.filter(item=>item.disposition==='added');
 assert.equal(added.length+matched.length,registry.tools.length);
 assert.deepEqual(result.additions.map(item=>item.toolRegistry.toolId).sort(),added.map(item=>item.toolId).sort());
 assert.equal(result.resources.length,dataset.resources.length+added.length);
 assert.deepEqual(result.resources.slice(0,dataset.resources.length).map(({toolRegistry, ...resource}) => resource), dataset.resources);
 for (const resource of result.resources.slice(0, dataset.resources.length)) {
  const matched = result.audit.find(item => item.disposition === 'matched' && item.resourceId === resource.id);
  if (matched) assert.equal(resource.toolRegistry.toolId, matched.toolId);
  else assert.equal(resource, dataset.resources.find(item => item.id === resource.id));
 }
 const again=mergeResourceMembership(result.resources,registry);
 assert.equal(again.additions.length,0);
 assert.equal(again.resources.length,result.resources.length);
});
test('verified aliases and shared repository references do not erase distinct tools',()=>{
 const result=mergeResourceMembership(dataset.resources,registry);
 const viewer=result.audit.find(item=>item.toolId==='disa-stig-viewer');
 assert.equal(viewer.resourceId,'tool-disa-stig-viewer');
 assert.ok(viewer.matchingUrls.some(ref=>ref.kind==='alternate_url'));
 const openscap=result.audit.find(item=>item.toolId==='openscap');
 assert.equal(openscap.resourceId,'tool-openscap');
 const workbench=result.resources.find(resource=>resource.id==='tool-openscap-workbench');
 assert.equal(workbench.repositoryUrl,'https://github.com/OpenSCAP/scap-workbench');
 assert.ok(!openscap.relatedResourceIds.includes(workbench.id));
 const shared=structuredClone(dataset.resources);
 shared.find(resource=>resource.id===workbench.id).repositoryUrl='https://github.com/OpenSCAP/openscap';
 const sharedMatch=mergeResourceMembership(shared,registry).audit.find(item=>item.toolId==='openscap');
 assert.equal(sharedMatch.resourceId,openscap.resourceId);
 assert.ok(sharedMatch.relatedResourceIds.includes(workbench.id));
 const emass=result.audit.find(item=>item.toolId==='mitre-emass-client');
 assert.equal(emass.resourceId,'tool-mitre-emass-client');
 assert.deepEqual(emass.conflicts, [], 'Nonexclusive language lists do not prove a conflict.');
 const projected=result.resources.find(resource=>resource.id===emass.resourceId);
 assert.ok(projected.toolRegistry.supportedInputs.length);
 assert.equal(projected.lastCheckedAt,dataset.resources.find(resource=>resource.id===emass.resourceId).lastCheckedAt);
});
test('retrieval dates and registry claims never become check, access, cost or official claims',()=>{
 const result=mergeResourceMembership(dataset.resources,registry);
 for(const resource of result.additions){
  assert.equal(resource.membershipKind,'tool_registry_projection');
  const record=registry.tools.find(tool=>tool.tool_id===resource.toolRegistry.toolId);
  assert.equal(resource.toolRegistry.retrievedOn,record.retrieved_on || registry.retrieved_on || null);
  assert.equal(resource.lastCheckedAt, null, 'registration does not establish a publisher check');
  assert.ok(resource.publisherType && resource.resourceLane);
  for(const field of ['claimEvidence','costType','officialStatus','openSource','accessType','accountRequired','authenticationRequired'])
   assert.ok(!Object.hasOwn(resource,field),field);
 }
 const historical=result.additions.find(resource=>resource.toolRegistry.toolId==='vulnerator');
 assert.equal(historical.toolRegistry.statusLabel,'Historical reference');
 assert.equal(historical.toolRegistry.status,'historical_reference');
 const restricted=result.additions.find(resource=>resource.toolRegistry.toolId==='disa-evaluate-stig');
 assert.equal(restricted.toolRegistry.statusLabel,'Restricted access');
 assert.ok(!Object.hasOwn(restricted,'license'));
 assert.ok(result.audit.every(item=>item.linkState==='unknown'));
});
test('duplicate and conflicting registry identities fail without invented entries',()=>{
 const tool=registry.tools.find(item=>item.tool_id==='mitre-emasser');
 const identical=mergeResourceMembership([], [tool,tool]);
 assert.equal(identical.additions.length,1);
 assert.equal(identical.audit[1].disposition,'duplicate_registry_entry');
 const conflicting=mergeResourceMembership([], [tool,{...tool,project_url:'https://example.org/other'}]);
 assert.equal(conflicting.additions.length,0);
 assert.ok(conflicting.audit.every(item=>item.disposition==='conflict'));
 const invalid=mergeResourceMembership([],[{tool_id:'bad',name:'Bad',project_url:'javascript:alert(1)'}]);
 assert.equal(invalid.additions.length,0);
 assert.equal(invalid.audit[0].reason,'no_valid_destination');
});
test('ambiguous exact repositories stay unresolved rather than selecting a namesake',()=>{
 const tool=registry.tools.find(item=>item.tool_id==='mitre-emasser');
 const result=mergeResourceMembership([
  {id:'a',name:'A',canonicalUrl:'https://example.org/a',repositoryUrl:tool.repository_url},
  {id:'b',name:'B',canonicalUrl:'https://example.org/b',repositoryUrl:tool.repository_url},
 ],[tool]);
 assert.equal(result.additions.length,0);
 assert.equal(result.audit[0].reason,'ambiguous_exact_urls');
 assert.equal(normalizeMembershipUrl('https://github.com/MITRE/EMASSER.git/#readme'),'https://github.com/mitre/emasser');
 assert.notEqual(normalizeMembershipUrl('https://example.org/a'),normalizeMembershipUrl('https://example.org/ab'));
});

test('reviewed resource access observations preserve accepted verification and lifecycle facts',()=>{
 const observations=read('../data/resource-ecosystem-disposition.json').accessObservations;
 const projected=applyResourceAccessObservations(dataset.resources,observations);
 const original=dataset.resources.find(resource=>resource.id==='portal-dod-cio-library');
 const result=projected.find(resource=>resource.id===original.id);
 assert.match(result.warnings[0],/HTTP 403/);
 assert.equal(result.lastCheckedAt,original.lastCheckedAt);
 assert.deepEqual(result.lifecycle,original.lifecycle);
 assert.equal(result.canonicalUrl,original.canonicalUrl);
 assert.deepEqual(original.warnings,[]);
 assert.equal(new Set(projected.map(resource=>resource.id)).size,dataset.resources.length);
 for(const invalid of [{...observations[0],urls:['https://example.org/other']},{...observations[0],observedOn:'unknown'},{...observations[0],observedOn:'2026-02-31'},{...observations[0],resourceId:'unknown'}]) {
  assert.equal(applyResourceAccessObservations([original],[invalid])[0],original);
 }
});

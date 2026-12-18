import { eligibleContextualResources } from "../../src/ui/lib/contextualResourceRecommendations.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { ContextualCommonsModule, contextualCommonsMatches } from "../../src/ui/components/ContextualCommonsModule";
import { mergeResourceMembership } from "../../src/shared/resource-membership.mjs";
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const dataset = read("../../data/commons-resource-dataset.json");
const registry = read("../../data/compliance-tool-registry.json");
const membership = mergeResourceMembership(dataset.resources, registry);
const bundle = { commonsDataset: dataset, commonsSearchIndex: { documents: membership.resources } } as any;
const render = (contextId: string, contextType: any = "catalog", maxItems = 3, data: any = bundle) => parse(renderToStaticMarkup(React.createElement(ContextualCommonsModule, { bundle: data, contextType, contextId, maxItems, onNavigate: () => { } })));
test("ContextualCommonsModule distinguishes the declared STIG viewer and automated checker", () => {
  const root = render("disa-stig", "stig");
  for (const id of ["tool-disa-stig-viewer", "tool-disa-scap-compliance-checker"]) {
    const resource = dataset.resources.find((item: any) => item.id === id);
    const item = root.querySelector(`[data-context-resource-id="${id}"]`)!;
    assert.ok(item, id);
    assert.ok(item.querySelector(`a[href="${resource.canonicalUrl}"]`));
    assert.ok(item.textContent.includes(resource.cardPurpose || resource.summary));
    assert.match(item.textContent, /Official/);
  }
  assert.equal(root.querySelectorAll("aside").length, 1);
  assert.doesNotMatch(root.textContent, /Suggestions from recorded coverage|Lists .* coverage/);
  assert.equal(root.querySelectorAll("details").length, 0);
});
test("ContextualCommonsModule retains independently provided control practitioner help", () => {
  const root = render("nist-800-53:AC-2", "control");
  const community = root.querySelector('[data-context-resource-id="community-reddit-nistcontrols"]')!;
  assert.ok(community);
  assert.match(community.textContent, /Independent community/);
  assert.ok(community.textContent.includes((dataset.resources.find((resource: any) => resource.id === "community-reddit-nistcontrols").cardPurpose || dataset.resources.find((resource: any) => resource.id === "community-reddit-nistcontrols").summary)));
  const link = community.querySelector('a[href^="#/resources/resource/"]')!;
  assert.ok(link.hasAttribute("data-route-return-focus"));
  assert.equal(link.getAttribute("href")!.split("?")[0], "#/resources/resource/community-reddit-nistcontrols");
  assert.equal(new URLSearchParams(link.getAttribute("href")!.split("?")[1]).get("context"), "nist-800-53");
});
test("ContextualCommonsModule never promotes shared summary words or unknown contexts", () => {
  const source = dataset.resources.find((item: any) => item.id === "tool-disa-stig-viewer");
  const unrelated = { ...source, frameworks: [], programs: [], controlFamilies: [], summary: source.summary + " NIST SP 800-53" };
  const data = { commonsSearchIndex: { documents: [unrelated] } };
  assert.equal(render("nist-800-53:AC-2", "control", 3, data).querySelectorAll("aside").length, 0);
  assert.equal(render("unknown-publication", "catalog").querySelectorAll("aside").length, 0);
  assert.equal(render("nist-iot-cybersecurity", "catalog").querySelectorAll("aside").length, 0);
});
test("ContextualCommonsModule uses registry retrieval and access evidence without inventing checks", () => {
  const root = render("disa-stig", "stig", 40);
  const item = root.querySelector('[data-context-resource-id="tool-disa-evaluate-stig"]')!;
  assert.ok(item);
  assert.match(item.textContent, /Restricted access/);
  assert.match(item.textContent, /Tool information retrieved/);
  assert.match(item.textContent, /Tool registry/);
  assert.doesNotMatch(item.textContent, /Reviewed:|Last checked|Verified on/);
  assert.equal(new Set(root.querySelectorAll("[data-context-resource-id]").map(item => item.getAttribute("data-context-resource-id"))).size, root.querySelectorAll("[data-context-resource-id]").length);
});
test("ContextualCommonsModule and directory eligibility use the exact same uncapped set", () => {
  const expected = eligibleContextualResources(membership.resources, "disa-stig").map((resource: any) => resource.id);
  const selected = contextualCommonsMatches({ bundle, contextType: "stig", contextId: "disa-stig", maxItems: membership.resources.length });
  assert.deepEqual(selected.map((entry: any) => entry.resource.id), expected);
  const root = render("disa-stig", "stig", membership.resources.length);
  assert.deepEqual(root.querySelectorAll("[data-context-resource-id]").map(item => item.getAttribute("data-context-resource-id")), expected);
  assert.equal(root.querySelectorAll("a").filter(link => link.textContent === "More resources for STIG").length, 0);
  const limited = render("disa-stig", "stig", 3);
  const more = limited.querySelectorAll("a").find(link => link.textContent === "More resources for STIG")!;
  const parameters = new URLSearchParams(more.getAttribute("href")!.split("?")[1]);
  assert.equal(parameters.get("context"), "disa-stig");
  assert.ok(!parameters.get("q"));
});

test("assessment procedures show task preparation help rather than an implementation claim",()=>{
 const root=render("nist-800-53a:AC-2","control");
 assert.match(root.querySelector("h3")!.textContent,/Assessment preparation/);
 for(const id of ["tool-mitre-heimdall","tool-mitre-saf-cli","service-disa-acas"]) assert.ok(root.querySelector(`[data-context-resource-id="${id}"]`));
 assert.ok(root.querySelector('a[href="#/atlas?atlasJourney=assessment"]'));
 assert.doesNotMatch(root.textContent,/implements AC-2|verifies AC-2|Lists .*coverage/);
 assert.equal(root.querySelectorAll("a").filter(link=>/More resources/.test(link.textContent)).length,0);
});

test("assessment resource details retain the exact task scope for the native Resources return",()=>{
 const root=render('nist-800-53a:AC-2','control');
 const link=root.querySelector('[data-context-resource-id="tool-mitre-heimdall"] a')!;
 assert.equal(new URLSearchParams(link.getAttribute('href')!.split('?')[1]).get('context'),'task:assessment');
});

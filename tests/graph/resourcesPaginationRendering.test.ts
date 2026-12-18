import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { CommonsPage } from "../../src/ui/pages/CommonsPage";
import { OrbitalContextBar } from "../../src/ui/components/OrbitalContextBar";
import { normalizeViewState } from "../../src/ui/lib/viewState";
import { canonicalizeHashLocation } from "../../src/ui/lib/routeIdentity";
import { parseHashLocation, serializeHashLocation } from "../../src/ui/lib/hashRoutes";
import { mergeResourceMembership } from "../../src/shared/resource-membership.mjs";
const read = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const dataset = read("../../data/commons-resource-dataset.json");
const tools = read("../../data/compliance-tool-registry.json");
const membership = mergeResourceMembership(dataset.resources, tools.tools);
const bundle = { commonsSearchIndex: { documents: membership.resources, collections: dataset.collections } } as any;
const navigate = () => { };
const renderResources = (patch = {}) => parse(renderToStaticMarkup(React.createElement(CommonsPage, {
  bundle, viewState: normalizeViewState("commons", patch), onNavigate: navigate,
})));
test("Resources bounds each list page while every merged resource remains reachable through URL pagination", () => {
  assert.equal(membership.resources.length, 206);
  // Historical test identifier retained: pagination is now intentionally absent.
  for (const page of ["1", "3", "9"]) {
    const root = renderResources({ page, sort: "name" });
    const rows = root.querySelectorAll("[data-resource-id]");
    assert.equal(rows.length, 206);
    const ids = rows.map(row => row.getAttribute("data-resource-id")!);
    assert.equal(new Set(ids).size, 206);
    assert.deepEqual(ids.sort(), membership.resources.map((resource: any) => resource.id).sort());
    assert.equal(root.querySelector('[aria-label="Resource pages"]'), null);
    assert.ok(rows.every(row => row.querySelector("a.workspace-result-row__link")));
    assert.ok(root.querySelector('a.resource-sources-link'));
    assert.equal(root.querySelector('[aria-label="Resource categories"]')?.querySelectorAll('a').length, 7);
    assert.ok(rows.every(row => row.querySelector('a.resource-open-link')?.getAttribute('target') === '_blank'));
    assert.equal(root.querySelectorAll('a a').length, 0);
  }
});
test("Resources exposes full purpose and native sibling external action without repeated author boilerplate", () => {
  const resource = membership.resources.find((entry: any) => entry.name === "abuse.ch")!;
  const root = renderResources({ query: "abuse.ch" });
  const row = root.querySelector(`[data-resource-id="${resource.id}"]`)!;
  assert.ok(row);
  assert.equal(row.querySelector(".workspace-result-row__snippet")!.textContent, resource.cardPurpose || resource.summary);
  assert.equal(row.querySelectorAll(".resource-summary-copy__label").length, 0);
  assert.ok(row.querySelector("[data-summary-origin]"));
  const external = row.querySelector("a.resource-open-link")!;
  assert.equal(external.getAttribute("href"), resource.canonicalUrl);
  assert.equal(external.getAttribute("target"), "_blank");
  assert.equal(external.textContent, "Open");
  assert.equal(external.getAttribute("aria-label"), "Open abuse.ch");
  assert.equal(row.querySelectorAll("a a").length, 0);
  assert.equal(root.querySelector('a.resource-sources-link')!.textContent, "Original sources");
  assert.equal(root.querySelector('[aria-label="Resource pages"]'), null);
});
test("Resources page and publication scopes survive detail round trip without empty scope extras", () => {
  const state = normalizeViewState("commons-detail", { id: "tool-disa-stig-viewer", page: "3", query: "STIG", category: "tool", context: "disa-stig", selectedResources: "tool-disa-stig-viewer,tool-openscap", compareResources: "true" });
  const parsed = parseHashLocation(serializeHashLocation(state), "");
  assert.equal(parsed.view, "commons-detail");
  if (parsed.view !== "commons-detail")
    return;
  assert.equal(parsed.page, "3");
  const back = parse(renderToStaticMarkup(React.createElement(OrbitalContextBar, { state: parsed, onNavigate: navigate }))).querySelector("a")!;
  const params = new URLSearchParams(back.getAttribute("href")!.split("?")[1]);
  assert.equal(params.get("page"), "3");
  assert.equal(params.get("category"), "tool");
  assert.equal(params.get("context"), "disa-stig");
  assert.equal(params.get("selectedResources"), "tool-disa-stig-viewer,tool-openscap");
  assert.equal(params.get("compareResources"), "true");
  const plain = normalizeViewState("commons-detail", { id: "tool-disa-stig-viewer" });
  const plainBack = parse(renderToStaticMarkup(React.createElement(OrbitalContextBar, { state: plain, onNavigate: navigate }))).querySelector("a")!;
  assert.ok(!plainBack.getAttribute("href")!.includes("category="));
  assert.ok(!plainBack.getAttribute("href")!.includes("context="));
});
test("Library rejects an unknown collection bookmark with recovery while retaining a known category", () => {
  const unknown = canonicalizeHashLocation("/library?collection=retired-group&q=AC-2");
  assert.equal(unknown.canonicalPath, "/library?q=AC-2");
  assert.equal(unknown.requiresReplace, true);
  assert.ok(unknown.recoveryMessage);
  assert.equal(canonicalizeHashLocation("/library?collection=configuration").canonicalPath, "/library?collection=configuration");
  for (const page of ["0", "-1", "NaN", "Infinity"]) {
    const state = normalizeViewState("commons", { page });
    assert.equal(state.view === "commons" && state.page, "1");
  }
});


test("Resources keeps cancellation beside active selections outside advanced disclosures", () => {
  const root = renderResources({ compareResources: "true", selectedResources: "tool-disa-stig-viewer" });
  const tray = root.querySelector('#resource-compare-selection')!;
  assert.ok(tray);
  assert.ok(tray.querySelectorAll('button').some(button => button.textContent === 'Cancel comparison'));
  assert.ok(tray.textContent.includes('1 selected'));
  assert.equal(root.querySelectorAll('button').filter(button => button.textContent.includes('Compare resources')).length, 0);
  for (const disclosure of root.querySelectorAll('details')) {
    assert.equal(disclosure.querySelector('#resource-compare-selection'), null);
  }
});

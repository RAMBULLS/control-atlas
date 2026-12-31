import assert from "node:assert/strict";
import test from "node:test";
import { resourceOriginLabel } from "../../src/ui/lib/resourceLabels.mjs";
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
const membership = mergeResourceMembership(dataset.resources, tools);
const bundle = { commonsSearchIndex: { documents: membership.resources, collections: dataset.collections } } as any;
const navigate = () => { };
const renderResources = (patch = {}) => parse(renderToStaticMarkup(React.createElement(CommonsPage, {
  bundle, viewState: normalizeViewState("commons", patch), onNavigate: navigate,
})));
test("Resources keeps the complete admitted directory reachable on legacy paginated URLs", () => {
  const additions = membership.audit.filter(entry => entry.disposition === "added").map(entry => {
    assert.ok("resourceId" in entry && entry.resourceId, "added tools must identify their directory entry");
    return entry.resourceId;
  });
  const expected = [...dataset.resources.map((row: any) => row.id), ...additions].sort();
  assert.deepEqual(membership.audit.map(entry => entry.toolId).sort(), tools.tools.map((row: any) => row.tool_id).sort());
  assert.deepEqual(membership.resources.map((row: any) => row.id).sort(), expected);
  for (const page of ["1", "3", "9"]) {
    const root = renderResources({ page, sort: "name" });
    const rows = root.querySelectorAll("[data-resource-id]");
    assert.equal(rows.length, expected.length);
    const ids = rows.map(row => row.getAttribute("data-resource-id")!);
    assert.equal(new Set(ids).size, expected.length);
    assert.deepEqual(ids.sort(), expected);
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


test("Resources sorts the complete merged directory and every registry addition with its selected control", () => {
  const expected = [...membership.resources].sort((left: any, right: any) => left.name.localeCompare(right.name, "en", { sensitivity: "base", numeric: true }) || left.id.localeCompare(right.id)).map((resource: any) => resource.id);
  for (const patch of [{}, { sort: "name" }]) {
    const root = renderResources(patch);
    const rows = root.querySelectorAll("[data-resource-id]");
    assert.equal(rows.length, expected.length);
    assert.deepEqual(rows.map(row => row.getAttribute("data-resource-id")), expected);
    const select = root.querySelector('select[aria-label="Sort Resource results"]') || root.querySelectorAll('select').find(select => select.querySelector('option[value="checked"]'));
    assert.ok(select);
    assert.equal(select!.querySelector('option[selected]')?.getAttribute("value"), "name");
    for (const addition of membership.additions) {
      const position = expected.indexOf(addition.id);
      assert.ok(position >= 0, addition.id);
      assert.equal(rows[position].getAttribute("data-resource-id"), addition.id);
    }
  }
  const checked = renderResources({ sort: "checked" }).querySelectorAll("[data-resource-id]").map(row => row.getAttribute("data-resource-id"));
  assert.equal(checked.length, expected.length);
  assert.deepEqual([...checked].sort(), [...expected].sort());
  assert.deepEqual(checked.slice(checked.length - membership.additions.length).sort(), membership.additions.map((resource: any) => resource.id).sort());
});

test("Resources formats inline checklist names and all registry-only tool identities without changing authority", () => {
  const root = renderResources();
  const viewer = root.querySelector('[data-resource-id="tool-disa-stig-viewer"]')!;
  assert.deepEqual(viewer.querySelectorAll(".workspace-result-row__snippet code").map(code => code.textContent), [".cklb", ".ckl"]);
  assert.ok(!viewer.querySelector(".workspace-result-row__snippet")!.textContent.includes("`"));
  assert.ok(membership.resources.find((resource: any) => resource.id === "tool-disa-stig-viewer").summary.includes("`.cklb`"));
  assert.deepEqual(membership.additions.map((resource: any) => resource.id).sort(),
    membership.audit.filter((entry: any) => entry.disposition === "added").map((entry: any) => entry.resourceId).sort());
  for (const addition of membership.additions) {
    const row = root.querySelector(`[data-resource-id="${addition.id}"]`)!;
    assert.ok(row, addition.id);
    assert.equal(row.querySelectorAll(".workspace-kind-tag").length, 1);
    assert.equal(row.querySelector(".workspace-kind-tag")!.textContent, "Tool");
    const identity = row.querySelector(".workspace-result-row__meta")!.textContent;
    assert.ok(identity.includes(resourceOriginLabel(addition.resourceLane)));
    assert.ok(identity.includes(addition.publisher));
    assert.ok(!/Tool\s*Tool/.test(row.textContent));
    assert.ok(!row.querySelectorAll(".workspace-result-row__signals span").some(span => span.textContent === "maintained"));
    if (addition.toolRegistry.status === "maintained") assert.doesNotMatch(row.textContent, /\bmaintained\b/i);
    if (addition.toolRegistry.status === "historical_reference") assert.match(row.textContent, /Historical reference/);
    if (addition.toolRegistry.status === "access_restricted") assert.match(row.textContent, /Restricted access/);
    assert.equal(row.querySelector("a.resource-open-link")!.getAttribute("href"), addition.canonicalUrl);
    assert.ok(!row.textContent.includes("Last checked"));
  }
});

test("Resources access notes retain credentials and roles while trimming only the two unrelated commercial asides", () => {
  const root = renderResources();
  for (const [id, text] of [
    ["service-dcsa-nisp-emass", "Authorized NISP users need required training and an approved account."],
    ["service-sprs-cyber-reports", "PIEE registration and the appropriate SPRS Cyber Vendor or government role are required."],
  ]) {
    const row = root.querySelector(`[data-resource-id="${id}"]`)!;
    const note = row.querySelector(".resource-result-access p")!;
    assert.equal(note.textContent, text);
    assert.equal(row.querySelector("a.resource-open-link")!.getAttribute("aria-describedby"), note.id);
    assert.equal(row.querySelector("a.workspace-result-row__link")!.getAttribute("aria-describedby"), note.id);
    assert.ok(dataset.resources.find((resource: any) => resource.id === id).publicAccessNotes.includes("not a paid product"));
  }
});

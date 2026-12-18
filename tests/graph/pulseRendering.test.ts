import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { readFileSync } from "node:fs";
import { PulseBriefingView } from "../../src/ui/pages/PulsePage";
import { pulseBriefing } from "../../scripts/lib/pulse.mjs";
import { normalizeViewState } from "../../src/ui/lib/viewState";

const manifest = JSON.parse(readFileSync(new URL("../../data/disa-artifact-manifest.json", import.meta.url), "utf8"));
const news = pulseBriefing([], manifest);
const mysql = news.find((event: any) => event.title.includes("MySQL 9.x"));
const render = (patch: Record<string, string>, data: any, failed = false) => parse(renderToStaticMarkup(React.createElement(PulseBriefingView, {
  state: normalizeViewState("pulse", patch) as any, onNavigate: () => {}, data, failed, onRetry: () => {},
})));

test("PulseBriefingView distinguishes unavailable data from an empty history", () => {
  const loading = render({}, null);
  assert.equal(loading.querySelector('[role="status"]')!.textContent, "Loading Pulse…");
  assert.equal(loading.querySelectorAll('.pulse-date').length, 0);
  assert.doesNotMatch(loading.textContent, /No updates match/);
  const failure = render({}, null, true);
  assert.match(failure.querySelector('[role="alert"]')!.textContent, /Pulse could not load/);
  assert.ok(failure.querySelector('[role="alert"] button'));
  assert.ok(failure.querySelector('a[href="#/sources"]'));
  assert.doesNotMatch(failure.textContent, /No updates match/);
});

test("PulseBriefingView renders actual publisher posting dates and useful links without processing counts", () => {
  assert.ok(mysql, "The admitted DISA inventory contains the MySQL posting");
  const root = render({ category: "Databases" }, { schema_version: "1.0", briefing: news });
  assert.ok(root.querySelectorAll('h3').some(node => node.textContent === mysql.title));
  assert.equal(mysql.date, "2026-11-30");
  assert.ok(root.querySelector('time[datetime="2026-11-30"]'));
  assert.ok(root.querySelectorAll('a').some(node => node.getAttribute('href') === mysql.download.href));
  assert.ok(root.querySelectorAll('a').some(node => node.getAttribute('href')?.startsWith('#/library/publication/disa-stig')));
  assert.doesNotMatch(root.textContent, /records revised|records added|Last checked|Since my last review/);
  assert.ok(root.querySelector('nav[aria-label="Pulse categories"] a[aria-current="page"]'));
});

test("PulseBriefingView recovers an unmatched category without substituting another source", () => {
  const root = render({ category: "unknown" }, { schema_version: "1.0", briefing: news });
  assert.match(root.textContent, /No updates match this view/);
  assert.equal(root.querySelectorAll('.pulse-date').length, 0);
  assert.ok(root.querySelectorAll('a[href="#/pulse"]').some(node => node.textContent === "Show all updates"));
  assert.doesNotMatch(root.textContent, /CUI Program|DISA posted/);
});

test("PulseBriefingView event permalinks retain the exact selected news subject", () => {
  assert.ok(mysql);
  const root = render({ event: mysql.id }, { schema_version: "1.0", briefing: news });
  assert.equal(root.querySelectorAll('h3').length, 1);
  assert.equal(root.querySelector('h3')!.textContent, mysql.title);
  const permalink = root.querySelectorAll('a').find(node => node.textContent === "Permalink")!;
  assert.equal(new URLSearchParams(permalink.getAttribute('href')!.split('?')[1]).get('event'), mysql.id);
  const missing = render({ event: "unknown" }, { schema_version: "1.0", briefing: news });
  assert.equal(missing.querySelectorAll('h3').length, 0);
  assert.match(missing.textContent, /No updates match this view/);
});

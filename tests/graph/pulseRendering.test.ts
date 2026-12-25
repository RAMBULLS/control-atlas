import { pulseEventTopic } from "../../src/shared/pulse-topics.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { readFileSync } from "node:fs";
import { PulseBriefingView } from "../../src/ui/pages/PulsePage";
import { pulseBriefing, buildPulseBenchmarkScopes } from "../../scripts/lib/pulse.mjs";
import { normalizeViewState } from "../../src/ui/lib/viewState";

const manifest = JSON.parse(readFileSync(new URL("../../data/disa-artifact-manifest.json", import.meta.url), "utf8"));
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const benchmarkInput = (path: string) => ({ records: read(path).records.map((record: any) => ({
  metadata: { benchmark_id: record.metadata?.benchmark_id, benchmark_title: record.metadata?.benchmark_title,
    current_snapshot_presence: record.metadata?.current_snapshot_presence }, source: record.source,
})) });
const scopes = buildPulseBenchmarkScopes({ stig: benchmarkInput('../../data/stig-rules.json'), srg: benchmarkInput('../../data/srg-requirements.json') }, manifest, read('../../data/curated/disa/stig-srg-to-cci-citations/standalone-packages.json'));
const news = pulseBriefing([], manifest, scopes);
const mysql = news.find((event: any) => event.title.includes("MySQL 9.x"));
const render = (patch: Record<string, string>, data: any, failed = false) => parse(renderToStaticMarkup(React.createElement(PulseBriefingView, {
  state: normalizeViewState("pulse", patch) as any, onNavigate: () => {}, data, failed, onRetry: () => {},
})));

test("PulseBriefingView distinguishes unavailable data from an empty history", () => {
  const loading = render({}, null);
  assert.equal(loading.querySelector('[role="status"]')!.textContent, "Loading Pulse…");
  assert.equal(loading.querySelectorAll('.pulse-date').length, 0);
  assert.doesNotMatch(loading.textContent, /No updates in this period/);
  const failure = render({}, null, true);
  assert.match(failure.querySelector('[role="alert"]')!.textContent, /Pulse could not load/);
  assert.ok(failure.querySelector('[role="alert"] button'));
  assert.ok(failure.querySelector('a[href="#/sources"]'));
  assert.doesNotMatch(failure.textContent, /No updates in this period/);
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
  assert.match(root.textContent, /No unknown updates in this period/);
  assert.equal(root.querySelectorAll('.pulse-date').length, 0);
  assert.ok(root.querySelectorAll('a[href="#/pulse"]').some(node => node.textContent === "Show all updates"));
  assert.doesNotMatch(root.textContent, /CUI Program|DISA posted/);
});

test("PulseBriefingView event permalinks retain the exact selected news subject", () => {
  assert.ok(mysql);
  const root = render({ event: mysql.id }, { schema_version: "1.0", briefing: news });
  assert.equal(root.querySelectorAll('h3').length, 1);
  assert.equal(root.querySelector('h3')!.textContent, mysql.title);
  const permalink = root.querySelectorAll('a').find(node => node.getAttribute("aria-label") === "Link to " + mysql.title)!;
  assert.equal(new URLSearchParams(permalink.getAttribute('href')!.split('?')[1]).get('event'), mysql.id);
  const missing = render({ event: "unknown" }, { schema_version: "1.0", briefing: news });
  assert.equal(missing.querySelectorAll('h3').length, 0);
  assert.match(missing.textContent, /This update is not in the retained history/);
});

test('Pulse keeps bundled notices compact and reveals exact reading choices only on activation', () => {
  const bundle = news.find((event: any) => event.download.href.includes('U_Citrix_NetScaler_'));
  assert.ok(bundle);
  const feed = render({}, { schema_version: '1.0', briefing: [bundle] });
  assert.equal(feed.querySelectorAll('[aria-label="Included guides"]').length, 0);
  const activation = feed.querySelectorAll('a').find(anchor => anchor.textContent === 'Open included STIGs')!;
  assert.ok(activation.getAttribute('href')?.includes(encodeURIComponent(bundle.id)));
  const selected = render({ event: bundle.id }, { schema_version: '1.0', briefing: news });
  const choices = selected.querySelector('[aria-label="Included guides"]')!;
  assert.equal(choices.querySelectorAll('a').length, 2);
  for (const target of bundle.benchmark_targets) {
    const link = choices.querySelectorAll('a').find(anchor => anchor.textContent === target.label)!;
    assert.ok(link.getAttribute('href')?.includes('edition=V1R1'));
    assert.equal(new URLSearchParams(link.getAttribute('href')!.split('?')[1]).get('family'), target.patch.family);
  }
  assert.ok(selected.querySelectorAll('a').some(anchor => anchor.getAttribute('href') === bundle.download.href));
});

test("PulseBriefingView discloses the retained history boundary even when a category is empty", () => {
  const data = { schema_version: "1.0", briefing: news, briefing_history: {
    earliest_retained_date: "2026-10-15", latest_retained_date: "2026-11-30",
    omitted_eligible_updates: 12, complete_publisher_history: false,
  } };
  for (const patch of [{}, { category: "unknown" }]) {
    const root = render(patch, data);
    const boundary = root.querySelector('.pulse-history-boundary')!;
    assert.match(boundary.textContent, /Retained updates dated October 15, 2026 to November 30, 2026/);
    assert.ok(root.innerHTML.indexOf('class="pulse-history-boundary"') > root.innerHTML.indexOf('class="category-buttons'));
    assert.equal(boundary.querySelector('a')!.getAttribute('href'), '#/sources');
    assert.doesNotMatch(boundary.textContent, /12/);
  }
});

test("PulseBriefingView retains older categories and expands history through a native restorable link", () => {
  const rows = Array.from({ length: 45 }, (_, i) => ({ ...mysql, id: 'history-' + i, title: 'Posting ' + i,
    category: i === 44 ? 'Older category' : 'Databases', topic: i === 44 ? 'Guidance' : 'Databases' }));
  const first = render({}, { schema_version: '1.0', briefing: rows });
  assert.equal(first.querySelectorAll('h3').length, 40);
  assert.ok(first.querySelectorAll('nav[aria-label="Pulse categories"] a').some(link => link.textContent === 'Guidance'));
  const earlier = first.querySelector('nav[aria-label="Pulse history"] a')!;
  assert.equal(earlier.textContent, 'Show earlier updates');
  assert.equal(earlier.getAttribute('href'), '#/pulse?page=2');
  const expanded = render({ page: '2' }, { schema_version: '1.0', briefing: rows });
  assert.equal(expanded.querySelectorAll('h3').length, 45);
  assert.equal(expanded.querySelectorAll('nav[aria-label="Pulse history"]').length, 0);
  const older = render({ category: 'Older category' }, { schema_version: '1.0', briefing: rows });
  assert.equal(older.querySelector('h3')!.textContent, 'Posting 44');
  assert.doesNotMatch(older.textContent, /No .* updates in this period/);
});

test("PulseBriefingView groups the real complete feed without duplicate raw categories or lost legacy scopes", () => {
  const root = render({}, { schema_version: '1.0', briefing: news });
  const buttons = root.querySelectorAll('nav[aria-label="Pulse categories"] a');
  const topics = [...new Set(news.map(pulseEventTopic))].sort();
  assert.deepEqual(buttons.map(link => link.textContent.trim()), ['All', ...topics]);
  assert.ok(buttons.length <= 9, 'The actual admitted posting topics fit a compact phone control');
  assert.equal(root.querySelector('h3')!.textContent, news[0].title);
  assert.equal(root.querySelector('.pulse-date time')!.getAttribute('datetime'), news[0].date);
  assert.ok(buttons.every(link => link.querySelector('svg')));
  for (const category of new Set(news.map((event: any) => event.category))) {
    const filtered = render({ category }, { schema_version: '1.0', briefing: news, });
    const expected = topics.includes(category) ? news.filter((event: any) => pulseEventTopic(event) === category)
      : news.filter((event: any) => event.category === category);
    assert.equal(filtered.querySelectorAll('h3').length, Math.min(expected.length, 40));
    assert.deepEqual(filtered.querySelectorAll('h3').map(node => node.textContent), expected.slice(0, 40).map((event: any) => event.title));
    const selected = filtered.querySelector('nav[aria-label="Pulse categories"] a[aria-current="page"]')!;
    assert.ok(selected);
    assert.equal(new URLSearchParams(selected.getAttribute('href')!.split('?')[1]).get('category'), category);
  }
  const expanded = render({ page: '999' }, { schema_version: '1.0', briefing: news });
  assert.equal(expanded.querySelectorAll('h3').length, news.length);
});

import { readFileSync } from "node:fs";
import { citedStigRule, stigEditions } from "./stig-evidence.mjs";

import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { attachPageDiagnostics, dismissOnboarding, gotoApp, roundCssPixels, waitForAppReady } from "./support.mjs";

/* global document, window */

/**
 * Issue #284 browser acceptance: publication pages and the Sources trust
 * register. The corpus-wide contract is proven by the generated Publication
 * Acceptance Matrix (tests/graph/publicationAcceptance.test.ts); this spec
 * proves the representative set renders that contract, the same way, on every
 * surface, at every required width.
 */

const geography = JSON.parse(readFileSync("data/curated/atlas-territory-geography.json", "utf8"));
const registry = JSON.parse(readFileSync("data/source-registry.json", "utf8"));
// Committed data only: the browser job ships the built site, not data/generated.
const sourceById = new Map(registry.publications.map((source) => [source.id, source]));
const publicationSourceByCatalog = new Map(registry.catalog_source_bundles.map((bundle) => [bundle.catalog_id, bundle.publication_source_id]));

const REPRESENTATIVE = [
  "nist-800-53", "nist-800-53a", "nist-800-53b", "nist-800-37",
  "fips-199", "fips-200",
  "disa-stig", "disa-srg", "disa-cci",
  "cmmc-2", "cui-policy",
  "fedramp-2026", "fedramp-rev5",
  "dod-zt", "nist-zt",
  "mitre-attack", "mitre-attack-ics", "mitre-d3fend",
  // Sparse and niche publications.
  "dod-rai", "nist-mobile-threats", "microsoft-zt-maturity", "nist-iot-cybersecurity",
];
const POLICY = ["authority-usc-44-3554", "authority-32-cfr-170", "authority-dfars-252-204-7012", "authority-eo-13556", "authority-dodi-8500-01"];
const WIDTHS = [320, 375, 390, 768, 1024, 1440];
// Operational vocabulary that must never reach the public trust story.
const LEAK = /workflow run|github actions|git branch|validator|quarantin|refresh task|job id|\bERR_[A-Z]/i;

async function open(page, path, width = 1440) {
  await page.setViewportSize({ width, height: width <= 390 ? 844 : 900 });
  await gotoApp(page, path);
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
}

function expected(catalogId) {
  const source = sourceById.get(publicationSourceByCatalog.get(catalogId));
  return { alias: geography.presentation[catalogId].alias, official: source.name, sourceId: source.id };
}

async function heroFacts(page) {
  const facts = page.locator(".catalog-trust-facts");
  const read = async (label) => (await facts.locator("div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) }).locator("dd").innerText()).trim();
  return { version: await read("Version"), status: await read("Status"), freshness: await read("Source freshness") };
}

test.beforeEach(async ({ page }) => attachPageDiagnostics(page));

// Use the shipped directory as a reader would, with motion disabled and no IDs typed.
const directoryIds = [...publicationSourceByCatalog.keys()];
// Bound each browser journey without reducing directory or viewport coverage.
for (let start = 0; start < directoryIds.length; start += 2) {
  const ids = directoryIds.slice(start, start + 2);
  const width = start % 8 < 4 ? 390 : 1440;
  test(`directory names find the same publication in Library and global search from ${ids[0]} at ${width}px`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "/#/library", width);
    const directory = page.getByRole("navigation", { name: "Publications", exact: true });
    const query = page.locator(".workspace-search input[type=search]");
    const matching = page.getByRole("navigation", { name: "Matching publications" });
    const dialog = page.getByRole("dialog", { name: "Search Control Atlas" });
    for (const id of ids) {
      const { alias, official } = expected(id);
      const href = `#/library/publication/${id}`;
      const card = directory.locator(`[data-publication-card="${id}"]`).first();
      await expect(card).toHaveAccessibleName(alias);
      await expect(card).toHaveAttribute("href", href);
      const link = matching.locator(`a[href="${href}"]`);
      for (const name of new Set([official, alias])) {
        await query.fill(name);
        await query.press("Enter");
        await expect.poll(() => new URLSearchParams(page.url().split("?")[1]).get("q")).toBe(name);
        await expect(link, name).toBeVisible();
        await expect(link).toHaveAccessibleName(alias);
      }
      await link.press("Enter");
      await expect(page.locator(`[data-publication-identity="${id}"]`)).toBeVisible();
      await page.goBack();
      await expect(query).toHaveValue(alias);
      await expect(link).toBeFocused();
      await expect(link).toBeInViewport();
      await page.getByRole("button", { name: "Open search" }).click();
      const global = dialog.getByRole("searchbox", { name: "Search Control Atlas" });
      for (const name of new Set([alias, official])) {
        await global.fill(name);
        await expect(dialog.locator(`a[href="${href}"]`), name).toHaveAccessibleName(alias);
      }
      // Go directly back to editing. Delayed dialog focus restoration used
      // to redirect the first Delete to the header search button in WebKit.
      await page.keyboard.press("Escape");
      await query.fill("");
      await expect(query).toHaveValue("");
      await query.press("Enter");
      await expect(directory).toBeVisible();
    }
  });
}

for (const catalogId of REPRESENTATIVE) {
  test(`publication identity, search and source details: ${catalogId}`, async ({ page }) => {
    const { alias, official, sourceId } = expected(catalogId);
    await open(page, `/#/library/publication/${catalogId}`);
    const hero = page.locator(`[data-publication-identity="${catalogId}"]`);

    // Identity: practitioner name, exact official title beside it, publisher.
    const composite = catalogId === "nist-zt";
    await expect(hero.getByRole("heading", { level: 1 })).toHaveText(composite ? "NIST zero trust architecture and implementations" : alias);
    if (!composite && alias !== official) await expect(hero.locator(".catalog-official-title")).toHaveText(`Official title ${official}`);
    else await expect(hero.locator(".catalog-official-title")).toHaveCount(0);


    // Version, status, freshness and what Control Atlas holds are in view, not behind a disclosure.
    const facts = hero.locator(".catalog-trust-facts");
    await expect(facts).toBeVisible();
    for (const label of composite ? ["Status", "In Control Atlas"] : ["Version", "Status", "Source freshness", "In Control Atlas"]) {
      await expect(facts.locator("dt", { hasText: new RegExp(`^${label}$`) })).toBeVisible();
    }
    expect(await facts.evaluate((node) => Boolean(node.closest("details:not([open])")))).toBe(false);
    // Freshness says which claim it is: a check, or only a retrieval.
    if (!composite) await expect(facts.locator("[data-freshness]")).toHaveText(/^(Checked \w{3} \d{1,2}, \d{4}|Retrieved \w{3} \d{1,2}, \d{4} · no check recorded)$/);
    // Status is written out; colour is never the only signal.
    await expect(facts.locator("[data-lifecycle]")).toHaveText(/^(Active|Historical|Draft|Superseded|Not recorded)$/);

    const sourceDetails = hero.locator(".catalog-source-actions").getByRole("link", { name: composite ? "SP 800-207 source details" : "Source details", exact: true });
    await expect(sourceDetails).toBeVisible();
    await expect(sourceDetails).toHaveJSProperty("tagName", "A");
    await expect(sourceDetails).toHaveAttribute("href", new RegExp(`^#/sources\\?source=${sourceId}(?:&|$)`));
    const background = page.locator(".research-pane");
    await expect(background).toHaveCount(0);
    await expect(page.locator(".catalog-records").getByRole("searchbox")).toBeVisible();
    if (composite) {
      await expect(page.getByRole('searchbox', { name: 'Search NIST zero trust architecture and implementations sections', exact: true })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Filter NIST zero trust architecture and implementations Principles, components, and builds', exact: true })).toBeVisible();
      await expect(hero).toContainText("SP 800-207 architecture, SP 800-207A cloud-native access control, and SP 1800-35 implementation examples.");
      for (const id of ["nist-sp-800-207", "nist-sp-800-207a", "nist-sp-1800-35"]) {
        const constituent = sourceById.get(id);
        await expect(hero.locator(".catalog-source-actions").getByRole("link", { name: new RegExp(`^${constituent.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) })).toHaveAttribute("href", constituent.artifact_url);
      }
    } else await expect(hero.getByRole("link", { name: /^(Open|Download) official publication.* for .+ \(opens in a new tab\)$/ })).toBeVisible();

    // Identity comes before the record inventory.
    const heroBox = await hero.boundingBox();
    const recordsBox = await page.locator(".catalog-records").boundingBox();
    expect(heroBox.y).toBeLessThan(recordsBox.y);
    await hero.getByRole("button", { name: "About this publication" }).click();
    if (composite) await expect(background.getByRole('region', { name: 'About NIST zero trust architecture and implementations', exact: true })).toBeVisible();
    await expect(background.locator(".catalog-publisher")).toContainText(/^Published by .+/);
    await expect(background).toContainText("What Control Atlas indexes");
    await expect(background).toContainText("Edition and freshness");
    await expect(background.getByRole("link", { name: "Source details", exact: true })).toHaveCount(0);
    await expect(background.getByRole("link", { name: "See it on the Atlas" })).toBeVisible();
    for (const part of await page.locator(".catalog-detail-hero, .catalog-about").all()) await expect(part).not.toContainText(LEAK);

    // Same identity and trust facts on the Sources register.
    const facts1440 = composite ? null : await heroFacts(page);
    const publisher = (await background.locator(".catalog-publisher").innerText()).replace(/^Published by\s+/i, "").trim();
    await open(page, `/#/sources?source=${sourceId}`);
    const inspector = page.locator(".sources-inspector-pane .source-inspector--inline");
    await expect(inspector.getByRole("heading", { level: 2 })).toHaveText(alias);
    if (alias !== official) await expect(inspector.locator("[data-official-title]")).toContainText(official);
    await expect(inspector.locator(".source-inspector-publisher")).toContainText(publisher);
    const summary = inspector.getByRole("region", { name: "Source status summary" });
    if (facts1440) {
      await expect(summary.locator("[data-version-state]")).toContainText(facts1440.version);
      await expect(summary.locator("[data-lifecycle]")).toHaveText(facts1440.status);
      await expect(summary.locator("[data-freshness]")).toHaveText(facts1440.freshness);
    } else {
      await expect(summary.locator("[data-version-state]")).toContainText(sourceById.get(sourceId).version);
    }
    await expect(inspector).not.toContainText(LEAK);
    await expect(inspector.getByRole("link", { name: "Open the publication page" })).toHaveAttribute("href", new RegExp(`publication/${catalogId}`));
  });
}

test("multi-source publication headers retain readable identity, status and wrapped source actions", async ({ page }) => {
  await open(page, "/#/library/publication/nist-zt");
  const hero = page.locator('[data-publication-identity="nist-zt"]');
  await expect(hero).toHaveAttribute('data-publication-composite', 'true');
  for (const width of [390, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const content of [hero.locator('h1'), hero.locator('.catalog-synopsis'), hero.locator('.catalog-trust-facts')]) {
      await expect(content).toBeVisible();
      expect((await content.boundingBox()).width, `${width}px readable text width`).toBeGreaterThan(Math.min(600, width - 100));
    }
    for (const term of await hero.locator('.catalog-trust-facts dt').all()) {
      await expect(term).toBeVisible();
      expect((await term.boundingBox()).width).toBeGreaterThan(40);
    }
    await expect(hero.locator('.catalog-source-link')).toHaveCount(3);
    for (const action of await hero.locator('.catalog-source-actions a, .catalog-source-actions button').all()) {
      await expect(action).toBeVisible();
      const box = await action.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    if (width >= 1024) expect((await hero.boundingBox()).height).toBeLessThan(600);
  }
});

test("Atlas, the Library and the publication page show one identity for DISA STIG", async ({ page }) => {
  await open(page, "/#/atlas?atlasFramework=disa-stig");
  const card = page.locator(".atl-inspector .atl-card");
  await expect(card.getByRole("heading", { level: 2 })).toHaveText("DISA STIG");
  await expect(card).toContainText("DISA Public STIG Library");
  await expect(card).toContainText("DISA · Implementation standard");

  await open(page, "/#/library");
  const row = page.locator('[data-publication-card="disa-stig"]');
  await expect(row.locator("strong")).toHaveText("DISA STIG");
  await expect(row).toHaveAttribute("title", "DISA Public STIG Library");
  await expect(row).toHaveAccessibleName("DISA STIG");

  await open(page, "/#/library/publication/disa-stig");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("DISA STIG");
  await page.getByRole("button", { name: "About this publication" }).click();
  await expect(page.locator(".catalog-publisher")).toContainText("(DISA)");
});

test("global search leaves a scoped DISA history query and Back restores it", async ({ page }) => {
  await open(page, "/#/library?q=PKI&filter=disa-stig&disaHistory=true", 390);
  const original = page.url();
  const search = page.getByRole("searchbox", { name: "Search Control Atlas", exact: true });
  for (const submit of ["Enter", "link"]) {
    await page.getByRole("button", { name: "Open search", exact: true }).click();
    await search.fill("AC-2");
    await expect(page.locator(".search-overlay-result").filter({ hasText: "AC-2" }).first()).toBeVisible();
    if (submit === "Enter") await search.press("Enter");
    else await page.getByRole("link", { name: "Search Library records", exact: true }).click();
    await expect(page).toHaveURL(/#\/library\?q=AC-2$/);
    await expect(page.locator('#library-results a[href="#/record/nist-800-53/AC-2"]').first()).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(original);
  }
});

test("DISA keeps earlier benchmarks behind a history choice and links a missing ID to its current benchmark", async ({ page }) => {
  const archive = stigEditions("Windows_Server_2019_STIG");
  const windows = stigEditions("Microsoft_Windows_11_STIG");
  await open(page, "/#/library/publication/disa-stig", 390);
  await expect(page.locator(".catalog-trust-facts")).toContainText("By benchmark");
  await expect(page.locator(".catalog-index-row").first()).toBeVisible();
  const toggle = page.getByRole("checkbox", { name: /Include historical benchmarks/ });
  const previous = archive[0];
  const choice = page.locator(".catalog-index-row").filter({ hasText: previous.name });
  if (previous.retained) {
    await expect(choice).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(page).toHaveURL(/disaHistory=true/);
    await expect(choice).toBeVisible();
    await expect(choice).toContainText(/Sunset package|Historical/);
    await page.reload();
    await expect(toggle).toBeChecked();
    await choice.click();
    await expect(page.locator(".catalog-benchmark-scope")).toContainText(previous.version);
    await expect(page.locator(".catalog-benchmark-scope")).toContainText(/Sunset package|Historical/);
    await expect(page.locator(".catalog-record-title").first()).toHaveAccessibleName(/Historical/);
    await page.goBack();
    await expect(toggle).toBeChecked();
    await expect(choice).toBeFocused();
    await open(page, "/#/library?q=Windows%20Server%202019&filter=disa-stig", 390);
    const history = page.getByRole("button", { name: /Historical DISA matches/ });
    await expect(history).toBeVisible();
    await expect(page.locator(".workspace-result-row").filter({ hasText: "Historical ·" })).toHaveCount(0);
    await history.click();
    await expect(page.locator(".workspace-result-row").first()).toContainText("Historical ·");
    await expect(page).toHaveURL(/disaHistory=true/);
    await page.reload();
    await waitForAppReady(page);
    await expect(page.getByRole("button", { name: "Return to regular results" })).toBeVisible();
    await expect(page.locator(".workspace-result-row").first()).toContainText("Historical ·");
    // Narrow the explicitly selected publication history using a real retained rule.
    const query = page.locator(".workspace-search input[type=search]").first();
    const retainedId = previous.rules.find(rule => rule.retained).id;
    await query.fill(retainedId);
    await query.press("Enter");
    const exact = page.locator(`#library-results a[href="#/record/disa-stig/${encodeURIComponent(retainedId)}"]`).first();
    await expect(exact).toBeVisible();
    await expect(exact).toHaveAccessibleName(/Historical/);
    await page.getByRole("button", { name: "Open search", exact: true }).click();
    const overlay = page.getByRole("searchbox", { name: "Search Control Atlas", exact: true });
    await overlay.fill(retainedId);
    const suggestion = page.locator(`.search-overlay-result[href="#/record/disa-stig/${encodeURIComponent(retainedId)}"]`);
    await expect(suggestion).toHaveAccessibleName(/Historical/);
    await overlay.press("Escape");
    await expect(page).toHaveURL(/disaHistory=true/);
    await query.clear();
    await expect(page).toHaveURL(/disaHistory=true/);
    await page.getByRole("button", { name: "Return to regular results" }).click();
    await expect(page).not.toHaveURL(/disaHistory=true/);
    await open(page, "/#/library?q=Windows%20Server%202019&filter=disa-stig&disaHistory=true&view=map", 390);
    const map = page.getByRole("region", { name: "Map of Library results" });
    await expect(map.locator(".eyebrow")).toHaveText("Historical DISA matches");
    await expect(map.locator(".library-map-node").first()).toContainText("Historical ·");
  }
  const missing = windows.flatMap(entry => entry.rules).find(rule => rule.retained);
  if (missing && !windows[0].retained) {
    await open(page, `/#/record/disa-stig/${missing.id}`, 390);
    const notice = page.locator("[data-retained-edition]");
    await expect(notice).toContainText(missing.version);
    await notice.getByRole("link", { name: `Browse ${windows[0].version}` }).click();
    await expect(page.locator(".catalog-benchmark-scope")).toContainText(windows[0].version);
    await expect(page.locator(".catalog-record-title").first()).toBeVisible();
    await expect(page.locator(".catalog-record-title").filter({ hasText: missing.id })).toHaveCount(0);
  }
});

for (const width of [1440, 390]) {
  test(`Windows 11 shows scoped releases and restores both browse stages at ${width}px`, async ({ page }) => {
    await open(page, "/#/library/publication/disa-stig", width);
    const search = page.getByRole("searchbox", { name: "Search DISA STIG benchmarks" });
    const firstBenchmark = page.locator(".catalog-index-row").first();
    await expect(search).toBeInViewport();
    await expect(firstBenchmark).toBeInViewport();
    await expect(page.locator(".research-pane")).toHaveCount(0);
    await search.fill("Windows 11");
    await search.press("Enter");
    const editions = stigEditions("Microsoft_Windows_11_STIG");
    const current = editions.find(edition => !edition.retained);
    const prior = editions.find(edition => edition.retained && edition.name === current.name);
    const { source_id: ruleId, target_id: cci } = citedStigRule(current);
    const windows = page.getByRole("link", { name: /Microsoft Windows 11/ }).filter({ hasText: current.version });
    await expect(windows).toContainText(current.name);
    await expect(windows).toContainText(`${current.rules.length.toLocaleString("en-US")} STIG rules`);
    await windows.press("Enter");
    await expect(page.getByRole("heading", { name: /Microsoft Windows 11/, level: 1 })).toBeVisible();
    const release = page.getByRole("combobox", { name: "Benchmark release" });
    await expect(release).toHaveValue(current.version);
    const ruleSearch = page.getByRole("searchbox", { name: "Search DISA STIG", exact: true });
    await expect(ruleSearch).toHaveValue("");
    await release.selectOption(prior.version);
    await expect(page).toHaveURL(url => new URLSearchParams(url.hash.split("?")[1]).get("edition") === prior.version);
    await expect(page.locator(".catalog-benchmark-scope")).toContainText(`${prior.rules.length.toLocaleString("en-US")} retained STIG rules`);
    const priorRows = page.locator(".catalog-record-list > li");
    await expect(priorRows).toHaveCount(Math.min(100, prior.rules.length));
    const priorIds = new Set(prior.rules.map(rule => rule.id));
    for (const id of await priorRows.locator(".catalog-record-title strong").allTextContents()) expect(priorIds.has(id.trim())).toBe(true);
    await release.selectOption(current.version);
    await ruleSearch.fill(ruleId);
    await expect(ruleSearch).toHaveValue(ruleId);
    await ruleSearch.press("Enter");
    await expect(page).toHaveURL(url => new URLSearchParams(url.hash.split("?")[1]).get("q") === ruleId);
    await expect(release).toHaveValue(current.version);
    await expect(page.locator(".catalog-record-row")).toHaveCount(1);
    const rule = page.getByRole("link", { name: new RegExp(`Open .*${ruleId}`) });
    await rule.press("Enter");
    await expect(page).toHaveURL(url => url.hash === `#/record/disa-stig/${ruleId}`);
    await expect(page.getByRole("heading", { name: "Check", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Fix", exact: true })).toBeVisible();
    await page.getByRole("link", { name: cci, exact: true }).click();
    await expect(page.getByRole("heading", { name: new RegExp(cci), level: 1 })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: ruleId, exact: true, level: 1 })).toBeVisible();
    await page.goBack();
    await expect(ruleSearch).toHaveValue(ruleId);
    await expect(release).toHaveValue(current.version);
    await expect(rule).toBeFocused();
    await rule.press("Enter");
    await expect(page.getByRole("heading", { name: ruleId, exact: true, level: 1 })).toBeVisible();
    await page.goBack();
    await expect(rule).toBeFocused();
    await page.getByRole("link", { name: "Back to benchmarks" }).click();
    await expect(search).toHaveValue("Windows 11");
    await expect(windows).toBeVisible();
  });
}

test("search and the record separate a superseded edition from a withdrawn requirement", async ({ page }) => {
  await open(page, "/#/library?q=3.1.13", 390);
  const link = (href) => page.locator(`#library-results a[href="#/record/${href}"]`).first();
  const prior = link("nist-800-171-rev2/3.1.13");
  await expect(prior).toHaveAccessibleName(/Superseded edition/);
  await expect(prior).not.toHaveAccessibleName(/Withdrawn/);
  await expect(prior.locator("xpath=ancestor::*[contains(@class,'workspace-result-row')][1]")).toContainText("Superseded edition");
  await expect(link("nist-800-171/3.1.13")).toHaveAccessibleName(/Withdrawn/);
  await prior.click();
  await expect(page.locator("[data-edition-status]")).toContainText("contracts that name it");
  await expect(page.locator("[data-record-lifecycle=withdrawn]")).toHaveCount(0);
  await expect(page.locator("main")).toContainText("confidentiality of remote access sessions");
  await page.goBack();
  await expect(prior).toBeVisible();
  await link("nist-800-171/3.1.13").click();
  await expect(page.locator("[data-record-lifecycle=withdrawn]")).toHaveText("Withdrawn");
  await expect(page.locator("main")).toContainText("03.13.08");
});

test("historical and superseded editions are stated, never inferred", async ({ page }) => {
  await open(page, "/#/library/publication/fedramp-rev5");
  await expect(page.locator(".catalog-trust-facts [data-lifecycle]")).toHaveText("Historical");
  await expect(page.locator(".catalog-detail-hero")).toContainText("Use the Consolidated Rules for 2026");

  await open(page, "/#/library/publication/nist-800-171-rev2");
  await expect(page.locator(".catalog-trust-facts [data-lifecycle]")).toHaveText("Superseded");
  await expect(page.locator(".catalog-detail-hero")).toContainText("contracts that name it");
  await expect(page.locator('[data-limitation="superseded_upstream"]')).toHaveCount(0);
  await page.getByRole("link", { name: /^Family Access Control / }).click();
  await expect(page.locator(".catalog-record-title").first()).toHaveAccessibleName(/Superseded edition/);
  await expect(page.locator("#catalog-record-results .catalog-list-edition")).toHaveText("Superseded edition");

  await open(page, "/#/sources?source=nist-800-171-rev2");
  const inspector = page.locator(".sources-inspector-pane .source-inspector--inline");
  await expect(inspector.locator(".source-status-overview [data-lifecycle]")).toHaveText("Superseded");
  await expect(inspector).toContainText("May 14, 2024");
  const publication = sourceById.get("nist-800-171-rev2");
  const file = registry.artifacts.find(row => row.id === "artifact-nist-800-171-rev2");
  const landing = inspector.getByRole("link", { name: /^Open official publication/ });
  await expect(landing).toHaveAttribute("href", publication.catalog_browse_url);
  expect(publication.catalog_browse_url).not.toEqual(file.artifact_url);
  const download = inspector.getByRole("link", { name: /^Download source file \(CSV\)/ });
  await expect(download).toHaveAttribute("href", file.artifact_url);
  await expect(download.locator("xpath=ancestor::li[1]")).toContainText(`${file.record_count.toLocaleString("en-US")} records`);

  // A retrieval date is not presented as the publisher's version.
  await open(page, "/#/library/publication/cmmc-2");
  await expect(page.locator(".catalog-trust-facts [data-version-state]")).toHaveText("Not stated by the publisher");
  await page.getByRole("button", { name: "About this publication" }).click();
  await expect(page.locator('[data-limitation="retrieval_dated_version"]')).toBeVisible();
  // Said once, as a fact about the publisher, never as how the page labels it.
  const cmmcText = await page.locator("body").innerText();
  expect(cmmcText.match(/does not state a version/g) || []).toHaveLength(1);
  expect(cmmcText).not.toMatch(/labell?ed here|by the date Control Atlas retrieved/i);
});

test("Compare, templates and journeys appear only where governed data supports them", async ({ page }) => {
  await open(page, "/#/library/publication/disa-stig");
  await page.getByRole("button", { name: "About this publication" }).click();
  const next = page.locator(".catalog-about").getByRole("region", { name: "Work with it" });
  await expect(next.getByRole("link", { name: "Compare with DISA CCI" })).toHaveAttribute("href", /compare\/relationships\?.*source=disa-stig.*target=disa-cci/);
  await expect(next.getByRole("link", { name: "Evidence Expectation Matrix" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Recorded policy basis" }).getByRole("link", { name: "DoDI 8500.01" })).toBeVisible();

  // A publication with no published crosswalk, journey or citing template offers none.
  await open(page, "/#/library/publication/nist-ai-rmf");
  await page.getByRole("button", { name: "About this publication" }).press("Enter");
  await expect(page.locator('[data-publication-about="nist-ai-rmf"]')).toBeVisible();
  await expect(page.getByRole("region", { name: "Work with it" })).toHaveCount(0);
  // Its authority record states no basis document, only the recorded note.
  const basis = page.getByRole("region", { name: "Recorded policy basis" });
  await expect(basis.getByRole("link")).toHaveCount(0);
  await expect(basis).toContainText("voluntary resources");
});

test("Policy & directives is a first-class Sources view with recorded basis only", async ({ page }) => {
  await open(page, "/#/sources");
  await page.getByRole("button", { name: /^Policy & directives/ }).click();
  await expect(page).toHaveURL(/layer=policy/);
  const table = page.getByRole("table", { name: "Policy and directives register" });
  await expect(table.getByRole("columnheader")).toHaveText(["Document", "Issued by", "Version / current through", "Source freshness", "Status"]);
  for (const id of POLICY) await expect(page.locator(`#source-trigger-${id}`)).toBeVisible();
  await expect(page.locator(".source-register-boundary")).toContainText("does not decide legal precedence");
  const issuer = page.getByRole("combobox", { name: "Issuer", exact: true });
  await expect(issuer).toBeVisible();
  await expect(issuer.locator("option:checked")).toHaveText(/^All issuers/);
  await expect(page.getByText(/^All publishers/)).toHaveCount(0);

  await page.locator("#source-trigger-authority-dodi-8500-01").click();
  const inspector = page.locator(".sources-inspector-pane .source-inspector--inline");
  await expect(inspector.getByRole("heading", { level: 2 })).toHaveText("DoDI 8500.01");
  await expect(inspector.locator("[data-official-title]")).toContainText("DoD Instruction 8500.01, Cybersecurity");
  await expect(inspector).toContainText("Issued by Department of Defense");
  await expect(inspector.getByRole("link", { name: /^Read the official text/ })).toBeVisible();
  const basis = inspector.getByRole("region", { name: "Recorded as the basis for" });
  await expect(basis.getByRole("link")).toHaveText(["DISA CCI", "DISA SRG", "DISA STIG"]);
  await expect(basis).toContainText("It does not decide legal precedence or whether it applies to you.");
  await expect(inspector).not.toContainText(LEAK);

  // A policy document with no recorded basis relationship claims none.
  await open(page, "/#/sources?layer=policy&source=authority-dodi-8510-01");
  await expect(page.locator(".sources-inspector-pane .source-inspector--inline").getByRole("region", { name: "Recorded as the basis for" })).toHaveCount(0);
});

for (const width of WIDTHS) {
  test(`publication and Sources layouts hold at ${width}px`, async ({ page }) => {
    for (const catalogId of ["disa-stig", "fips-199"]) {
      await open(page, `/#/library/publication/${catalogId}`, width);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator(".catalog-records")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), catalogId).toBeLessThanOrEqual(1);
      // Heading levels never skip on the way down.
      const levels = await page.locator("#workspace").locator("h1, h2, h3, h4").evaluateAll((nodes) => nodes.map((node) => Number(node.tagName[1])));
      expect(levels[0]).toBe(1);
      for (let index = 1; index < levels.length; index += 1) expect(levels[index] - levels[index - 1], `${catalogId} heading order`).toBeLessThanOrEqual(1);
      for (const action of await page.locator(".catalog-source-actions a, .catalog-source-actions button").all()) {
        expect(roundCssPixels((await action.boundingBox()).height), catalogId).toBeGreaterThanOrEqual(44);
      }
      const hero = await page.locator(".catalog-detail-hero").boundingBox();
      const records = await page.locator(".catalog-records").boundingBox();
      expect(hero.y).toBeLessThan(records.y);
    }

    await open(page, "/#/sources", width);
    const trigger = page.locator("#source-trigger-disa-stig-library");
    await trigger.focus();
    await page.keyboard.press("Enter");
    const compact = width < 1200;
    const inspector = compact ? page.getByRole("dialog") : page.locator(".sources-inspector-pane .source-inspector--inline");
    await expect(inspector).toBeVisible();
    // The trust story comes before the file inventory, and a long inventory starts collapsed.
    const summary = await inspector.getByRole("region", { name: "Source status summary" }).boundingBox();
    const files = inspector.locator("details.source-inspector-section").filter({ hasText: /^Source files/ });
    expect(summary.y).toBeLessThan((await files.boundingBox()).y);
    await expect(files).not.toHaveAttribute("open", "");
    expect(roundCssPixels((await inspector.getByRole("link", { name: /official publication/ }).boundingBox()).height)).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    if (compact) {
      await expect(inspector.getByRole("button", { name: "Close inspector" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(trigger).toBeFocused();
    } else {
      await inspector.getByRole("button", { name: "Close publication details" }).click();
      await expect(trigger).toBeFocused();
    }
  });
}

for (const [label, path] of [
  ["publication page", "/#/library/publication/disa-stig"],
  ["sparse publication page", "/#/library/publication/fips-199"],
  ["Sources policy view", "/#/sources?layer=policy&source=authority-dodi-8500-01"],
]) {
  test(`${label} has no serious or critical WCAG violations`, async ({ page }) => {
    await open(page, path);
    const results = await new AxeBuilder({ page }).include("#workspace").withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact || ""))).toEqual([]);
  });
}

test("390px Edition facts stack instead of squeezing the value into a sliver", async ({ page }) => {
  for (const id of ["nist-800-53", "cmmc-2", "fips-199"]) {
    await open(page, `/#/library/publication/${id}`, 390);
    await page.getByRole("button", { name: "About this publication" }).press("Enter");
    await expect(page.locator(`[data-publication-about="${id}"]`)).toBeVisible();
    const rows = page.locator(".catalog-about .publication-dates > div");
    await expect(rows.first()).toBeVisible();
    const count = await rows.count();
    expect(count, id).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
      const [label, value] = await Promise.all([
        rows.nth(index).locator("dt").boundingBox(),
        rows.nth(index).locator("dd").boundingBox(),
      ]);
      // Value sits under its label and gets the row's full width.
      expect(value.y, `${id} row ${index}`).toBeGreaterThanOrEqual(label.y + label.height - 1);
      expect(Math.abs(value.x - label.x), `${id} row ${index}`).toBeLessThanOrEqual(1);
    }
  }
});

test("Source details reads as an available action, not disabled text", async ({ page }) => {
  await open(page, "/#/library/publication/nist-800-53");
  const details = page.locator(".catalog-source-actions").getByRole("link", { name: "Source details", exact: true });
  await expect(page.locator(".research-pane")).toHaveCount(0);
  await expect(details).toBeVisible();
  await expect(details).toHaveJSProperty("tagName", "A");
  await expect(details).toHaveAttribute("href", "#/sources?source=nist-800-53");
  const [color, muted] = await Promise.all([
    details.evaluate((element) => element.ownerDocument.defaultView.getComputedStyle(element).color),
    page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--ca-text-muted)";
      document.body.append(probe);
      const value = probe.ownerDocument.defaultView.getComputedStyle(probe).color;
      probe.remove();
      return value;
    }),
  ]);
  expect(color).not.toBe(muted);
  await details.click();
  await expect(page).toHaveURL(/#\/sources\?source=nist-800-53$/);
  await expect(page.locator(".sources-inspector-pane .source-inspector--inline").getByRole("heading", { level: 2 })).toHaveText(expected("nist-800-53").alias);
});

/* global document, getComputedStyle, Node */
import { readFile } from "node:fs/promises";
import { fedrampRuleExamples } from "./fedramp-evidence.mjs";
import { gunzipSync } from "node:zlib";
import { csvRows } from "../../scripts/lib/publisher-inventory.mjs";

import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
  attachPageDiagnostics,
  dismissOnboarding,
  gotoApp,
  waitForAppReady,
} from "./support.mjs";

// Bounds come from the measured production baseline for SP 800-53 Rev. 5 <-> NIST CSF 2.0
// before this change: first mapping 1,342 px (desktop) / 2,180 px (phone) below the results
// heading, page 43,535 px / 77,433 px tall, 100 rows, 28 controls before the first mapping,
// a "Compare frameworks" click after choosing both frameworks.
const CONFIGURED = "/#/compare/relationships?intent=frameworks&source=nist-800-53&target=csf-2";
const PAIR = `${CONFIGURED}&compareRun=true`;
const ROWS = ".compare-results-table tbody tr";
const DENSE = "/#/compare/relationships?intent=frameworks&source=disa-cci&target=disa-stig&compareRun=true";
// ~1.5 phone viewports at 844px tall.
const PHONE_ROW_MAX = 1266;
const COMPACT_INLINE_LIMIT = 8;

async function assertViewportFits(page) {
  const dimensions = await page.evaluate(() => {
    const root = document.documentElement;
    const overflow = root.scrollWidth - root.clientWidth;
    const offenders = overflow > 1 ? [...document.querySelectorAll("*")].map((element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return { element: `${element.tagName}.${element.className}`, right: Math.round(box.right),
        width: Math.round(box.width), minWidth: style.minWidth, maxWidth: style.maxWidth,
        display: style.display, columns: style.gridTemplateColumns,
        text: element.textContent?.trim().slice(0, 80) };
    }).filter((item) => item.right > root.clientWidth + 1).slice(0, 24) : [];
    const internalOverflow = overflow > 1 ? [...document.querySelectorAll("*")]
      .filter((element) => element.scrollWidth > element.clientWidth + 1)
      .slice(0, 20).map((element) => ({ element: `${element.tagName}.${element.className}`,
        scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
        overflow: getComputedStyle(element).overflowX, position: getComputedStyle(element).position })) : [];
    return { overflow, viewport: root.clientWidth, afterMeasurement: root.scrollWidth - root.clientWidth, offenders, internalOverflow };
  });
  if (dimensions.overflow > 1) {
    dimensions.nextFrame = await page.evaluate(async () => {
      await new Promise((resolve) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)));
      const root = document.documentElement;
      return { overflow: root.scrollWidth - root.clientWidth, width: root.clientWidth,
        bodyWidth: document.body.clientWidth, bodyScrollWidth: document.body.scrollWidth };
    });
  }
  expect(dimensions.overflow, JSON.stringify(dimensions)).toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
});


test("Compare explains each mode before selection and shows scope when a source is chosen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, "/#/compare");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await page.locator(".compare-other-outcomes > summary").click();
  const modes = page.getByRole("tablist", { name: "Comparison mode" });
  for (const [name, outcome] of [
    ["Frameworks", "Explore published mappings across two frameworks."],
    ["Implementation", "Compare published component support for controls."],
    ["Specific item", "Trace published mappings from a single control, requirement, or rule."],
    ["Baselines", "See which controls each baseline selects."],
    ["Content & revisions", "See what was added, removed, or changed between editions."],
  ]) {
    const tab = modes.getByRole("tab", { name, exact: true });
    await expect(tab).toHaveAccessibleDescription(outcome);
    await expect(tab.getByText(outcome, { exact: true })).toHaveClass(/visually-hidden/);
  }
  await assertViewportFits(page);

  const scope = page.getByRole("complementary", { name: "Current scope" });
  await expect(scope).toHaveCount(0);
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("nist-800-171");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("nist-800-53");
  await page.getByLabel("From", { exact: true }).selectOption("nist-800-53");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("");
  await expect(modes.getByRole("tab", { name: "Frameworks", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("CMMC Level 2 lists Rev. 2 requirements in natural order with publisher text", async ({ page }) => {
  // These old Compare bookmarks now identify program applicability. Keep the
  // actual Level 2 selection and every published target directly reachable.
  for (const [source, target] of [["cmmc-2", "nist-800-171-rev2"], ["nist-800-171-rev2", "cmmc-2"]]) {
    await gotoApp(page, `/#/compare/relationships?source=${source}&target=${target}&intent=frameworks&compareRun=true`);
    await waitForAppReady(page, { allowPartial: true });
    await dismissOnboarding(page);
    await expect(page.getByRole("heading", { name: "CMMC requirements by level", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Read Level 2 and its 110 requirements", exact: true })).toHaveAttribute("href", "#/record/cmmc-2/LEVEL-2");
    await expect(page.locator(".compare-mapping-total")).toHaveCount(0);
    const requirements = page.locator('a[href^="#/library/publication/nist-800-171-rev2?"]').first();
    await expect(requirements).toHaveAttribute("href", /browseAll=true/);
    await requirements.click();
    const rows = page.locator(".catalog-record-row");
    await expect(rows.first()).toContainText("Limit system access to authorized users");
    await expect.poll(() => rows.locator(".catalog-record-title strong").evaluateAll(elements => elements.slice(0, 3).map(element => element.textContent))).toEqual(["3.1.1", "3.1.2", "3.1.3"]);
    const all = [];
    for (;;) {
      all.push(...await rows.locator(".catalog-record-title").evaluateAll(elements => elements.map(element => element.getAttribute("href"))));
      const next = page.getByRole("navigation", { name: "Catalog result pages" }).getByRole("link", { name: "Next", exact: true });
      if (!await next.count()) break;
      const nextHref = await next.getAttribute("href");
      const priorFirst = await rows.first().locator(".catalog-record-title").getAttribute("href");
      await next.click();
      await expect.poll(() => page.url().endsWith(nextHref)).toBe(true);
      await expect(rows.first().locator(".catalog-record-title")).not.toHaveAttribute("href", priorFirst);
      await expect(rows.first()).toBeVisible();
    }
    expect(all).toHaveLength(110);
    expect(new Set(all).size).toBe(110);
  }
});

test("published mapping headings meet the site header as readers scroll in either direction", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await gotoApp(page, "/#/compare/relationships?intent=frameworks&source=disa-stig&target=disa-cci&compareRun=true");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  const table = page.getByRole("table", { name: "Published crosswalk mappings" });
  const heading = table.getByRole("columnheader", { name: "From", exact: true });
  const evidence = table.getByRole("row").nth(1).getByText(/^Evidence for .* mapping/);
  await expect(heading).toBeVisible();
  const originalTop = await table.evaluate((element) => element.getBoundingClientRect().top + globalThis.scrollY);

  for (const evidenceOpen of [false, true]) {
    if (evidenceOpen) {
      await evidence.press("Enter");
      await expect(evidence.locator("..")).toHaveAttribute("open", "");
    }
    for (const delta of [240, 160]) {
      await page.evaluate((top) => globalThis.scrollTo({ top, behavior: "instant" }), originalTop + delta);
      await expect.poll(async () => heading.evaluate((element) => {
        const header = document.querySelector(".site-header");
        return Math.abs(element.getBoundingClientRect().top - header.getBoundingClientRect().bottom);
      })).toBeLessThanOrEqual(1);
    }
  }
});

test("published baseline selections reconcile, filter and export on desktop and mobile", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const baselineRoute = "/#/compare/relationships?intent=baselines&source=nist-800-53b:MODERATE&target=fedramp-rev5:MODERATE&compareRun=true";
  await gotoApp(page, baselineRoute);
  await waitForAppReady(page); await dismissOnboarding(page);
  await expect(page.locator("[data-baseline-result]").first()).toBeVisible({ timeout: 90_000 });
  await expect(page.locator("#compare-results")).toContainText("historical");
  await expect(page.locator("#compare-workspace")).toContainText("not a compliance failure");
  const totals = await page.locator("#compare-results > p").nth(1).innerText();
  const shared = Number(totals.match(/([\d,]+) shared/)[1].replaceAll(",", ""));
  expect(shared).toBeGreaterThan(25);
  await page.getByLabel("Result group").scrollIntoViewIfNeeded();
  await page.getByLabel("Result group").selectOption("shared");
  expect(await page.locator("[data-baseline-result]").count()).toBeLessThanOrEqual(25);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const csv = await readFile(await (await downloadPromise).path(), "utf8");
  expect(csv.split("\r\n")).toHaveLength(shared + 1);
  expect(csv).toContain('"Shared"'); expect(csv).not.toContain('"Only in A"');
  expect(csv).toContain("https://"); expect(csv).toContain("fedramp.gov");
  await openTools(page);
  await page.getByLabel("Search results by ID or title").fill("no-such-control-zzzz");
  await expect(page.getByText("No controls match these filters.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download CSV" })).toBeDisabled();
  await openTools(page);
  await page.getByLabel("Search results by ID or title").fill("");
  await page.getByLabel("Baseline B").selectOption("nist-800-53b:MODERATE");
  await expect(page.locator("#compare-results")).toContainText(/0 only in A · [\d,]+ shared · 0 only in B/);
  await page.goBack();
  await expect(page.locator("#compare-results > p").nth(1)).toHaveText(totals);
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await assertViewportFits(page);
    const scan = await new AxeBuilder({ page }).include("#compare-workspace").analyze();
    expect(scan.violations.filter((v) => ["serious", "critical"].includes(v.impact))).toEqual([]);
  }
  await testInfo.attach("baseline-comparison-mobile", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  await page.getByRole("tab", { name: "Frameworks", exact: true }).click();
  await expect(page.getByLabel("From", { exact: true })).toBeVisible();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("");
  await expect(page.locator("[data-baseline-result]")).toHaveCount(0);
});

async function open(page, route, size = { width: 1440, height: 900 }) {
  await page.setViewportSize(size);
  await gotoApp(page, route);
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page.locator("#compare-results")).toBeVisible({ timeout: 90_000 });
  await expect(page.locator(ROWS).first()).toBeVisible();
}

async function openTools(page) {
  const tools = page.locator("details.compare-secondary-controls");
  if (await tools.count() && await tools.getAttribute("open") === null) await tools.locator(":scope > summary").click();
}

const mappingsIn = async (page) => {
  const text = (await page.locator(".compare-mapping-total").textContent()).trim();
  const match = text.match(/(?:^| · )([\d,]+)(?: of [\d,]+)? references/);
  expect(match, "the complete reference total is present even when optional tools are closed").not.toBeNull();
  return Number(match[1].replace(/,/g, ""));
};

const layout = (page) => page.evaluate(() => {
  const panel = document.querySelector("#compare-results");
  const heading = document.querySelector("#compare-active-step");
  const first = panel.querySelector("tbody tr");
  const controls = [...panel.querySelectorAll("button, input, select, a[href], summary")]
    .filter((el) => el.getClientRects().length > 0 && el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING);
  const heights = [...panel.querySelectorAll("tbody tr")].map((row) => row.getBoundingClientRect().height);
  return {
    controlsBeforeFirstRow: controls.length,
    headingToFirstRow: Math.round(first.getBoundingClientRect().top - heading.getBoundingClientRect().top),
    maxRowHeight: Math.round(Math.max(...heights)),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    pageHeight: document.documentElement.scrollHeight,
    rows: heights.length,
  };
});

test("choosing the second framework runs the comparison with no extra step", async ({ page }) => {
  test.setTimeout(120_000);
  await gotoApp(page, "/#/compare");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await page.getByLabel("From", { exact: true }).selectOption("nist-800-53");
  await page.getByLabel("To", { exact: true }).selectOption("csf-2");
  await expect(page.locator("#compare-results")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: "Compare frameworks" })).toHaveCount(0);
  await expect(page.locator("#compare-results h2")).toContainText("SP 800-53 Rev. 5 ↔ NIST CSF 2.0");
  await expect(page.locator(ROWS).first()).toBeVisible();
});

test("a link that only names both publications waits for one explained, primary action", async ({ page }) => {
  test.setTimeout(120_000);
  await gotoApp(page, CONFIGURED);
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const button = page.getByRole("button", { name: "Compare frameworks" });
  await expect(button).toBeVisible();
  await expect(page.getByText(/loads the full published connection data/)).toHaveCount(0);
  await expect(page.locator("#compare-results")).toHaveCount(0);
  await button.click();
  await expect(page.locator("#compare-results")).toBeVisible({ timeout: 90_000 });
  await expect(page.locator(ROWS).first()).toBeVisible();
});

test("handoff links that carry compareRun land straight on the result", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, PAIR);
  await expect(page.locator("#compare-results h2")).toContainText("NIST CSF 2.0");
  await expect(page.getByRole("button", { name: "Compare frameworks" })).toHaveCount(0);
});

test("the answer leads at desktop: summary first, the first mapping close, controls few, page bounded", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, PAIR);
  const m = await layout(page);
  expect(m.headingToFirstRow, "first mapping close to the heading (baseline 1,342)").toBeLessThan(700);
  expect(m.controlsBeforeFirstRow, "controls before the first mapping (baseline 28)").toBeLessThanOrEqual(12);
  expect(m.rows, "rendered source records (baseline 100)").toBeLessThanOrEqual(25);
  expect(m.pageHeight, "page height (baseline 43,535)").toBeLessThan(15_000);
  expect(m.maxRowHeight, "no single record dominates (baseline 2,628)").toBeLessThan(1000);
  // Refinement is visible in the toolbar; the taxonomy wall is a collapsed inline disclosure.
  await expect(page.getByLabel("Search results by ID or title")).toBeHidden();
  await openTools(page);
  await expect(page.getByLabel("Search results by ID or title")).toBeVisible();
  await expect(page.getByLabel("References", { exact: true })).toBeVisible();
  await expect(page.getByText("Refine results", { exact: true })).toHaveCount(0);
  await expect(page.locator(".compare-taxonomy-context")).toHaveCount(0);
  await expect(page.getByText(/\d+ shared · \d+ only in SP 800-53 Rev\. 5 · \d+ only in NIST CSF 2\.0/)).toBeVisible();
});

for (const width of [320, 375, 390]) {
  test(`the result is scannable on a ${width}px phone`, async ({ page }) => {
    test.setTimeout(120_000);
    await open(page, PAIR, { width, height: 844 });
    const m = await layout(page);
    expect(m.overflow).toBeLessThanOrEqual(1);
    expect(m.headingToFirstRow, "first mapping close to the heading (baseline 2,180)").toBeLessThan(900);
    expect(m.pageHeight, "page height (baseline 77,433)").toBeLessThan(20_000);
    // #281: every target shows with no reveal click. On phones only rows of up
    // to 8 targets render inline; larger ones use the bounded window, so no row
    // passes ~1.5 viewports (1,266px at 844px tall).
    expect(m.maxRowHeight, "no giant row (baseline 3,856)").toBeLessThanOrEqual(PHONE_ROW_MAX);
    const labels = await page.evaluate(() => getComputedStyle(document.querySelector(".compare-results-table td"), "::before").display);
    expect(labels, "no repeated From / Maps to label in every row").toBe("none");
    const row = page.locator(".compare-results-table tbody tr").filter({ has: page.locator(".target-mapping-line") }).first();
    const origin = await row.locator("td:first-child a").first().boundingBox();
    const target = await row.locator(".target-mapping-line a").first().boundingBox();
    expect(target.y, "the origin is above its references").toBeGreaterThan(origin.y + origin.height);
    expect(target.x - origin.x, "stacked references are inset from the origin").toBeGreaterThanOrEqual(10);
    if (width === 390) await page.screenshot({ path: "test-results/comparison-390.png" });
    const spill = await page.evaluate(() => {
      const panel = document.querySelector("#compare-results").getBoundingClientRect();
      return [...document.querySelectorAll("#compare-results .compare-answer *, #compare-results .compare-results-toolbar *")]
        .filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().right > panel.right + 1)
        .map((el) => el.tagName);
    });
    expect(spill, "answer, export and toolbar stay inside the result panel").toEqual([]);
  });
}

// #281 "respect the click": a chosen comparison shows every target of every
// record with no reveal click. The busiest SP 800-53 -> CSF record has 25.
test("every record shows all of its targets with no reveal click", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, PAIR);
  await expect(page.getByText(/^Show \d[\d,]* more/)).toHaveCount(0);
  const rows = page.locator(ROWS);
  const counts = await rows.evaluateAll((trs) => trs.map((tr) => ({
    shown: tr.querySelectorAll(".target-mapping-item").length,
    total: Number((tr.querySelector(".mapping-row-details > summary")?.textContent.match(/for ([\d,]+) mapping/) || [0, "0"])[1].replace(/,/g, "")),
    unmapped: tr.textContent.includes("No documented reference in this crosswalk."),
    withdrawn: tr.textContent.includes("Withdrawn in this edition"),
  })));
  expect(counts.some((row) => row.total > 5), "the page includes a one-to-many record").toBe(true);
  for (const row of counts) {
    expect(row.shown).toBe(row.total);
    if (row.total === 0) expect(row.unmapped || row.withdrawn, "absence and withdrawal each have their own explicit explanation").toBe(true);
    if (row.withdrawn) expect(row.unmapped, "withdrawal is not missing crosswalk evidence").toBe(false);
  }
});

// One DISA CCI maps to thousands of STIG rules. Such a record keeps every
// target on screen in a bounded window that states the true total and mounts
// only what is in view, so the page never renders thousands of entries.
test("an extreme one-to-many record shows its true total in a bounded window, no click", async ({ page }) => {
  test.setTimeout(180_000);
  const bootstrap = JSON.parse(await readFile("dist/site/data/generated/catalog-bootstrap.json", "utf8")).catalog_bootstrap;
  const pair = bootstrap.comparison_pairs["disa-cci|disa-stig"];
  const index = JSON.parse(gunzipSync(await readFile(`dist/site/data/generated/${pair.path}.gz`)).toString("utf8"));
  const pairRequests = [];
  page.on("request", (request) => {
    if (request.url().includes("/compare-data/disa-cci--disa-stig-")) pairRequests.push(request.url());
  });
  await open(page, DENSE);
  await expect(page.locator(".compare-mapping-total")).toContainText(`${pair.edge_count.toLocaleString()} references`);
  expect(pairRequests.length).toBe(index.chunks.length + 1);
  expect(new Set(pairRequests).size).toBe(pairRequests.length);
  expect(Math.max(...index.chunks.map((chunk) => chunk.bytes))).toBeLessThanOrEqual(512 * 1024);
  await expect(page.getByText(/^Show \d[\d,]* more/)).toHaveCount(0);
  const windowed = page.locator(".target-window").first();
  await expect(windowed).toBeVisible();
  const caption = await windowed.locator(".target-window-caption").innerText();
  const total = Number(caption.match(/All ([\d,]+) targets/)[1].replace(/,/g, ""));
  expect(total).toBeGreaterThan(25);
  const scroller = windowed.getByRole("region");
  const mounted = await windowed.locator(".target-mapping-item").count();
  expect(mounted, "only entries in view are mounted").toBeLessThan(40);
  expect(mounted).toBeGreaterThan(0);
  await expect(windowed.locator(".target-mapping-item").first()).toHaveAttribute("aria-setsize", String(total));
  // Keyboard reaches the window and scrolls it to the last entry.
  await scroller.focus();
  await page.keyboard.press("End");
  await expect(windowed.locator(`.target-mapping-item[aria-posinset="${total}"]`)).toBeVisible();
  const pageNodes = await page.locator(".compare-results-table").evaluate((table) => table.getElementsByTagName("*").length);
  expect(pageNodes, "a page stays in the low thousands of nodes").toBeLessThan(8000);
});

// Phones: 25 inline titled targets made rows ~3,400px tall. Past 8 targets a
// record uses the window straight away, with no reveal click and its true total.
for (const width of [320, 375, 390]) {
  test(`dense one-to-many rows stay bounded on a ${width}px phone`, async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, DENSE, { width, height: 844 });
    await expect(page.getByText(/^Show \d[\d,]* more/)).toHaveCount(0);
    const rows = await page.locator(ROWS).evaluateAll((trs) => trs.map((tr) => ({
      height: tr.getBoundingClientRect().height,
      inline: tr.querySelectorAll(".target-mapping-list:not(.target-window-list) > .target-mapping-item").length,
      windowed: tr.querySelector(".target-window") !== null,
      total: Number((tr.querySelector(".mapping-row-details > summary")?.textContent.match(/for ([\d,]+) mapping/) || [0, "0"])[1].replace(/,/g, "")),
    })));
    for (const row of rows) {
      expect(row.height, "no Compare row passes ~1.5 viewports").toBeLessThanOrEqual(PHONE_ROW_MAX);
      expect(row.inline, "at most 8 targets render inline on a phone").toBeLessThanOrEqual(COMPACT_INLINE_LIMIT);
      if (row.total > COMPACT_INLINE_LIMIT) expect(row.windowed, "a row above 8 targets uses the window").toBe(true);
    }
    expect(rows.some((row) => row.windowed), "the dense page includes a windowed row").toBe(true);
    const windowed = page.locator(".target-window").first();
    const caption = await windowed.locator(".target-window-caption").innerText();
    const total = Number(caption.match(/All ([\d,]+) targets/)[1].replace(/,/g, ""));
    expect(total).toBeGreaterThan(COMPACT_INLINE_LIMIT);
    await windowed.getByRole("region").focus();
    await page.keyboard.press("End");
    await expect(windowed.locator(`.target-mapping-item[aria-posinset="${total}"]`)).toBeVisible();
  });
}

test("export says what it covers and delivers every matching mapping, not the page", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, PAIR);
  const total = await mappingsIn(page);
  await expect(page.locator(".compare-export-actions small")).toHaveText(
    /Exports [\d,]+ source requirements? and [\d,]+ mappings?.*not just this page\./,
  );
  await openTools(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "CSV" }).click()]);
  const rows = (await readFile(await download.path(), "utf8")).split(/\r\n/).filter(Boolean);
  const withoutReference = rows.slice(1).filter(row => row.includes('"No documented reference in this crosswalk"'));
  const withdrawn = rows.slice(1).filter(row => row.includes("Withdrawn in this edition"));
  expect(withdrawn.length, "withdrawn sources retain their separate export disposition").toBeGreaterThan(0);
  expect(rows.length - 1 - withoutReference.length - withdrawn.length, "CSV includes every mapping plus the complete declared unmapped inventory").toBe(total);
  expect(rows[0]).toContain("Source ID");
  expect(rows[0]).toContain("Crosswalk Source");

  await openTools(page);
  await page.getByLabel("Search results by ID or title").fill("AC-1");
  await expect(page.locator(".compare-mapping-total")).toContainText(/(?:1 source requirement matches|[\d,]+ source requirements match) · [\d,]+ of [\d,]+ references/);
  const narrowed = await mappingsIn(page);
  expect(narrowed).toBeLessThan(total);
  await expect(page.locator(".compare-export-actions small")).toHaveText(
    /Exports [\d,]+ source requirements? and [\d,]+ mappings? matching your search and filters, not just this page\./,
  );
});

test("dense mapping evidence stays bounded and reaches the same final target by keyboard", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, DENSE);
  await openTools(page);
  await page.getByLabel("Search results by ID or title").fill("CCI-000366");
  const rows = page.locator(ROWS);
  await expect(rows).toHaveCount(1);
  const row = rows.first();
  const targets = row.locator(".target-window");
  const total = Number((await targets.locator(".target-window-caption").innerText()).match(/All ([\d,]+) targets/)[1].replace(/,/g, ""));
  expect(total).toBeGreaterThan(1000);
  await targets.getByRole("region").focus();
  await page.keyboard.press("End");
  const finalTarget = targets.locator(`[aria-posinset="${total}"]`);
  await expect(finalTarget).toBeVisible();
  const finalIdentity = await finalTarget.locator("strong").innerText();
  const evidence = row.locator(".mapping-row-details");
  await evidence.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(evidence.locator(".mapping-evidence-list > section")).toHaveCount(25);
  expect(await row.evaluate(element => element.getElementsByTagName("*").length)).toBeLessThan(2000);
  const sourceUrl = page.url();
  const pager = evidence.getByRole("navigation", { name: "Evidence pages for CCI-000366" });
  await pager.getByRole("button", { name: "Last page" }).focus();
  await page.keyboard.press("Enter");
  await expect(evidence.locator(".mapping-evidence-list > section")).toHaveCount(total % 25 || 25);
  await expect(evidence.locator(".mapping-evidence-list > section > strong").last()).toHaveText(finalIdentity);
  await expect(pager.getByRole("button", { name: "Previous page" })).toBeFocused();
  await expect(page).toHaveURL(sourceUrl);
  expect(await row.evaluate(element => element.getElementsByTagName("*").length)).toBeLessThan(2000);
  await evidence.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(evidence.locator(".mapping-evidence-list")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(evidence.locator(".mapping-evidence-list > section > strong").last()).toHaveText(finalIdentity);
  await pager.getByRole("button", { name: "Previous page" }).click();
  await expect(evidence.locator(".mapping-evidence-list > section")).toHaveCount(25);
});

test("filtering, the taxonomy disclosure and pagination work by keyboard and keep counts honest", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, PAIR);
  await openTools(page);
  const trigger = page.getByRole("button", { name: /Related tags/ });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Related tags" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Related tags" })).toHaveCount(0);

  // This pair has one connection type, so no redundant type chooser is rendered.
  // The inventory filter remains meaningful for its mapped and unmapped requirements.
  const type = page.getByLabel("References", { exact: true });
  const before = await mappingsIn(page);
  const options = await type.locator("option").allInnerTexts();
  expect(options.length).toBeGreaterThanOrEqual(2);
  await type.selectOption("mapped");
  await expect(page).toHaveURL(/referencePresence=mapped/);
  expect(await mappingsIn(page)).toBeLessThanOrEqual(before);

  await type.selectOption("all");
  await expect.poll(() => mappingsIn(page)).toBe(before);
  await page.getByRole("button", { name: "Next page" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByRole("navigation", { name: "Mapping result pages" })).toContainText("Showing source records 26–50");
});

test("an empty search is truthful and recoverable, and back returns to the result", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, PAIR);
  await openTools(page);
  await page.getByLabel("Search results by ID or title").fill("zzzzqq");
  await expect(page.getByRole("heading", { name: "No published mappings match this search." })).toBeVisible();
  await expect(page.getByText(/found between these selections/)).toHaveCount(0);
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.locator(ROWS).first()).toBeVisible();

  // The always-visible pair chooser replaces the retired result-header action.
  await page.getByLabel("To", { exact: true }).selectOption("");
  await expect(page.locator("#compare-results")).toHaveCount(0);
  await expect(page).not.toHaveURL(/target=/);
  await page.goBack();
  await expect(page.locator("#compare-results")).toBeVisible({ timeout: 90_000 });
});

test("the result has no serious or critical accessibility violations at desktop and phone", async ({ page }) => {
  test.setTimeout(120_000);
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await open(page, PAIR, size);
    const results = await new AxeBuilder({ page }).include("#compare-results").analyze();
    expect(results.violations.filter((v) => ["serious", "critical"].includes(v.impact))).toEqual([]);
  }
});


test("content revisions compare complete inventories, source fields and CSV with safe unsupported states", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await gotoApp(page, "/#/compare/relationships?intent=content&source=nist-800-171-rev2&target=nist-800-171&compareRun=true");
  await waitForAppReady(page); await dismissOnboarding(page);
  const rows = page.locator("[data-content-result]");
  await expect(rows.first()).toBeVisible({ timeout: 90_000 });
  await expect(page.getByLabel("Publication A", { exact: true }).locator("option:checked")).toContainText(/superseded/i);
  await expect(page.getByLabel("Publication B", { exact: true }).locator("option:checked")).toContainText(/active/i);
  await expect(page.locator("#compare-workspace")).toContainText("do not prove they describe the same requirement");
  await expect(page.locator("[data-content-totals]")).toContainText("different content");
  expect(await rows.count()).toBeLessThanOrEqual(25);
  await rows.first().getByText("Compared fields and sources", { exact: true }).click();
  await expect(rows.first().getByRole("link", { name: /official source/ }).first()).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("Complete A records"); expect(csv).toContain("semantic equivalence");
  expect(csv).toContain("https://");
  expect(csv.split("\r\n").length).toBeGreaterThan(26);
  const [head, ...entries] = csvRows(csv.replace(/^\uFEFF/, ""));
  const status = (side, id) => {
    const row = entries.find((entry) => entry[head.indexOf(`${side} canonical record ID`)] === id);
    return [row?.[head.indexOf(`${side} publication lifecycle`)], row?.[head.indexOf(`${side} record lifecycle`)]];
  };
  expect(status("A", "nist-800-171-rev2:3.1.13")).toEqual(["superseded", "active"]);
  expect(status("B", "nist-800-171:3.1.13")).toEqual(["active", "withdrawn"]);
  expect(status("B", "nist-800-171:3.13.8")).toEqual(["active", "active"]);
  await expect(rows.first().locator(".compare-step-fields section").first()).toContainText("Superseded edition · Active in this edition");
  await openTools(page);
  await page.getByLabel("Search results by ID or title").fill("no-such-record-zzzz");
  await expect(rows).toHaveCount(0); await expect(page.getByRole("button", { name: "Download CSV" })).toBeDisabled();
  await openTools(page);
  await page.getByLabel("Search results by ID or title").fill("");
  await page.getByLabel("Publication B", { exact: true }).selectOption("nist-800-171-rev2");
  await expect(page.locator('[data-content-result="shared"]').first()).toBeVisible();
  await expect(page.locator('[data-content-result="only_a"], [data-content-result="only_b"], [data-content-result="different"]')).toHaveCount(0);
  await page.getByText("Compare two specific records", { exact: true }).click();
  await page.getByLabel("Exact record A (optional)").fill("3.1.1");
  await page.getByLabel("Exact record B (optional)").fill("3.1.2");
  await expect(rows).toHaveCount(1); await expect(rows.first()).toContainText("Explicit record selection");
  await page.goBack();
  await expect(page.getByLabel("Publication B", { exact: true })).toHaveValue("nist-800-171");
  await expect(rows.first()).toBeVisible();
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await assertViewportFits(page);
  }
  const scan = await new AxeBuilder({ page }).include("#compare-workspace").analyze();
  expect(scan.violations.filter((violation) => ["serious", "critical"].includes(violation.impact))).toEqual([]);
  await testInfo.attach("content-comparison-mobile", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  await gotoApp(page, "/#/compare/relationships?intent=content&source=nist-800-53-rev4&target=nist-800-53&compareRun=true");
  await expect(page.getByText("A selected edition has no supported content inventory. Choose an available publication above.")).toBeVisible();
  await expect(rows).toHaveCount(0);
});

test("complete mapping inventories export every unmatched record and preserve published relationships", async ({ page }) => {
  test.setTimeout(120_000);
  await gotoApp(page, "/#/compare/relationships?intent=content&source=nist-800-53&target=csf-2&compareRun=true");
  await waitForAppReady(page); await dismissOnboarding(page);
  await expect(page.locator("[data-content-result]").first()).toBeVisible({ timeout: 90_000 });
  await page.getByLabel("Comparison basis").selectOption("mappings");
  await expect(page.locator("[data-content-totals]")).toContainText("published mapping");
  await page.getByLabel("Result group").selectOption("only_a");
  const rows = page.locator('[data-content-result="only_a"]');
  await expect(rows.first()).toBeVisible();
  await expect(page.locator('[data-content-result]:not([data-content-result="only_a"])')).toHaveCount(0);
  const totalText = await page.locator("[data-content-totals]").innerText();
  const count = Number(totalText.match(/([\d,]+) only in a/)[1].replaceAll(",", ""));
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv.split("\r\n")).toHaveLength(count + 1);
  expect(csv).toContain("A inventory sources"); expect(csv).toContain("B inventory sources");
  expect(csv).toContain('"only_a"'); expect(csv).not.toContain('"mapped"');
  expect(csv).toContain("https://");
  await page.getByLabel("Result group").selectOption("mapped");
  await page.locator('[data-content-result="mapped"]').first().getByText("Compared fields and sources", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Publisher mapping", exact: true })).toBeVisible();
});

test("content comparison retains resolved ATT&CK publisher citation links", async ({ page }) => {
  test.setTimeout(120_000);
  await gotoApp(page, "/#/compare/relationships?intent=content&source=mitre-attack&target=mitre-attack&compareRun=true");
  await waitForAppReady(page); await dismissOnboarding(page);
  await expect(page.locator("[data-content-result]").first()).toBeVisible({ timeout: 90_000 });
  await page.getByText("Compare two specific records", { exact: true }).click();
  await page.getByLabel("Exact record A (optional)").fill("T1059.001");
  await page.getByLabel("Exact record B (optional)").fill("T1059.001");
  await expect(page.locator("[data-content-result]")).toHaveCount(1);
  await page.getByText("Compared fields and sources", { exact: true }).click();
  await expect(page.getByRole("link", { name: /Publisher reference:/ }).first()).toHaveAttribute("href", /^https?:\/\//);
});

test("draft IoT comparison retains the unmatched citation and disposition in the CSV", async ({ page }) => {
  const id = "SUBELEMENT-NON-TECHNICAL-MANUFACTURER-CAPABILITIES-A-DOCUMENTATIO-27A12EEA46";
  await gotoApp(page, "/#/compare/relationships?intent=content&source=nist-iot-cybersecurity&target=nist-iot-cybersecurity&compareRun=true");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page.locator("[data-content-result]").first()).toBeVisible();
  await page.getByText("Compare two specific records", { exact: true }).click();
  await page.getByLabel("Exact record A (optional)").fill(id);
  await page.getByLabel("Exact record B (optional)").fill(id);
  const result = page.locator("[data-content-result]");
  await expect(result).toHaveCount(1);
  await result.getByText("Compared fields and sources", { exact: true }).click();
  await expect(result.getByText("Draft NIST workbooks", { exact: true })).toHaveCount(2);
  const items = result.getByRole("listitem").filter({ hasText: "PT.PT-1" });
  await expect(items).toHaveCount(2);
  for (const item of await items.all()) {
    await expect(item).toContainText("Unmatched citation");
    await expect(item).not.toContainText(/Maps to|PR\.PT-1/);
  }
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("PR.DS-1");
  expect(csv).toContain("PT.PT-1");
  expect(csv).toContain("rejected_invalid_publisher_identifier");
  expect(csv).toContain("draft");
  expect(csv).not.toContain("PR.PT-1");
});

test("FedRAMP content comparison renders and exports exact publisher lists and notes", async ({ page }) => {
  test.setTimeout(120_000);
  await gotoApp(page, "/#/compare/relationships?intent=content&source=fedramp-2026&target=fedramp-2026&compareRun=true");
  await waitForAppReady(page); await dismissOnboarding(page);
  await expect(page.locator("[data-content-result]").first()).toBeVisible({ timeout: 90_000 });
  await page.getByText("Compare two specific records", { exact: true }).click();
  for (const record of fedrampRuleExamples()) {
    const { id } = record;
    await page.getByLabel("Exact record A (optional)").fill(id);
    await page.getByLabel("Exact record B (optional)").fill(id);
    const result = page.locator("[data-content-result]");
    await expect(result).toHaveCount(1);
    await expect(result).toContainText(id);
    const details = result.locator("details");
    if (!(await details.evaluate((element) => element.hasAttribute("open")))) {
      await result.getByText("Compared fields and sources", { exact: true }).click();
    }
    const sides = result.locator(".compare-step-fields > section");
    await expect(sides).toHaveCount(2);
    const unavailable = details.locator("[data-unavailable-in-both]");
    if (!record.metadata.following_information_bullets?.length) {
      await expect(unavailable).toContainText("Following Information Bullets");
    }
    if (!record.discussion) await expect(unavailable).toContainText("Following Information");
    for (const side of await sides.all()) {
      const list = side.getByRole("heading", { name: "Following Information Bullets", exact: true }).locator("..");
      if (record.metadata.following_information_bullets?.length) {
        await expect(list.locator("ul > li")).toHaveText(record.metadata.following_information_bullets.map(bullet => bullet.replaceAll("**", "")));
      } else {
        await expect(list).toHaveCount(0);
      }
      if (record.discussion) {
        await expect(side.getByRole("heading", { name: "Following Information", exact: true }).locator("..").locator("p")).toHaveText(record.discussion);
      }
    }
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download CSV" }).click();
    const csv = await readFile(await (await download).path(), "utf8");
    const [header, ...exported] = csv.slice(1).split("\r\n").map((line) =>
      Array.from(line.matchAll(/"((?:[^"]|"")*)"(?=,|$)/g), ([, cell]) => cell.replaceAll('""', '"')));
    expect(exported).toHaveLength(1);
    expect(exported[0]).toHaveLength(header.length);
    for (const side of ["A", "B"]) {
      expect(exported[0][header.indexOf(`${side} ID`)]).toBe(id);
      const value = JSON.parse(exported[0][header.indexOf(`${side} compared fields and locators`)]);
      expect(value.fields.following_information_bullets ?? []).toEqual(record.metadata.following_information_bullets ?? []);
      expect(value.fields.discussion).toBe(record.discussion || null);
      expect(value.locator).toBe(record.source.locator);
    }
  }
});

test("content comparison distinguishes a withdrawn requirement from its active destination", async ({ page }) => {
  test.setTimeout(120_000);
  await gotoApp(page, "/#/compare/relationships?intent=content&source=nist-800-171&target=nist-800-171&compareRun=true");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const results = page.locator("[data-content-result]");
  await expect(results.first()).toBeVisible({ timeout: 90_000 });
  await page.getByText("Compare two specific records", { exact: true }).click();
  await page.getByLabel("Exact record A (optional)").fill("3.1.13");
  await page.getByLabel("Exact record B (optional)").fill("3.13.8");
  await expect(results).toHaveCount(1);
  await page.getByText("Compared fields and sources", { exact: true }).click();
  const citations = results.locator(".compare-step-fields > section");
  await expect(citations).toHaveCount(2);
  await expect(citations.first().locator("p").first()).toContainText(/withdrawn/i);
  await expect(citations.first()).toContainText("03.13.08");
  await expect(citations.last().locator("p").first()).toContainText(/active/i);
});

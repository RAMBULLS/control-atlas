/* global document */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import readXlsxFile from "read-excel-file/node";
import { csvRows } from "../../scripts/lib/publisher-inventory.mjs";
import { dismissOnboarding, gotoApp, roundCssPixels, waitForAppReady } from "./support.mjs";

const EXACT = "/#/compare/relationships?source=csf-2&target=nist-zt&intent=frameworks&compareRun=true";
const IMPLEMENTATION = EXACT.replace("intent=frameworks", "intent=implementation");
const pairRequest = (url) => url.includes("/compare-data/csf-2--nist-zt-");
const fullGraphRequest = (url) => /\/data\/generated\/(?:graph-data\/)?(?:nodes|edges|evidence)(?:\/|\.json)/.test(url)
  || /\/data\/generated\/library-search/.test(url);
const results = (page) => page.locator(".compare-results-table tbody tr");
async function open(page, route) {
  await gotoApp(page, route);
  await waitForAppReady(page);
  await dismissOnboarding(page);
}

// Check the published identity independently of the catalog builder. A changed
// component key must fail even if both exports match the same broken graph.
function publishedComponent(row) {
  const prefix = row.collaborator ? "PRODUCT-COMPONENT" : "REFERENCE-COMPONENT";
  const key = [row.collaborator || "reference", row.product || "", row.architecture_component, row.component_function].join("\0");
  const label = key.replace(/<[^>]+>/g, " ").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 54);
  const suffix = createHash("sha256").update(key).digest("hex").slice(0, 10).toUpperCase();
  return [prefix, label, suffix].join("-");
}

// Keep every distinct citation when grouping the admitted workbook cells.
// A cell without an explicit predicate adds no assertion.
async function expectedMappings() {
  const { records } = JSON.parse(await readFile("data/curated/nist-zt/mappings.json", "utf8"));
  const groups = new Map();
  for (const row of records) {
    if (row.mapping_kind !== "csf_2") continue;
    const component = publishedComponent(row);
    const target = /-\d+$/.test(row.target_id) ? row.target_id : "CATEGORY-" + row.target_id;
    for (const { relationship_type: type } of row.relationship_clauses) {
      const key = JSON.stringify([component, type, target]);
      if (!groups.has(key)) groups.set(key, { component, type, target, text: new Set(), locators: new Set() });
      const group = groups.get(key);
      group.text.add(row.raw_relationship_type);
      group.locators.add(row.locator);
    }
  }
  const expected = [...groups.values()].map(({ component, type, target, text, locators }) =>
    JSON.stringify(["nist-zt:" + component, type, "csf-2:" + target, [...text].sort(), [...locators].sort()])).sort();
  const sources = new Set([...groups.values()].map(group => group.target));
  return { expected, total: expected.length.toLocaleString("en-US") + " references · " +
    sources.size.toLocaleString("en-US") + " source requirements" };
}

function checkReversedExport(rows, expected) {
  expect(rows[0].slice(12)).toEqual([
    "Evidence / Locator", "Published Source ID", "Published Relationship", "Published Target ID", "Publisher Relationship Text",
  ]);
  expect(rows.length - 1).toBe(expected.length);
  const mappings = rows.slice(1);
  expect(mappings.some(row => row[4] === "supports" && row[14] === "supported_by" && row[16])).toBe(true);
  expect(mappings.every(row => row.length === rows[0].length &&
    row[13] === "nist-zt:" + row[7] && row[15] === "csf-2:" + row[2] &&
    ((row[4] === "supports" && row[14] === "supported_by") ||
      (row[4] === "supported_by" && row[14] === "supports")))).toBe(true);
  const actual = mappings.map(row =>
    JSON.stringify([row[13], row[14], row[15], row[16].split(" | ").sort(), row[12].split(" | ").sort()])).sort();
  expect(actual).toEqual(expected);
}

for (const width of [320, 390, 1440]) {
  test(`CSF / NIST Zero Trust scope is explicit and bounded at ${width}px`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 844 });
    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    await open(page, EXACT);
    const otherComparisons = page.locator("details.compare-other-outcomes");
    await otherComparisons.locator(":scope > summary").click();
    await expect(otherComparisons).toHaveAttribute("open", "");
    if (width <= 480) {
      const tabList = page.getByRole("tablist", { name: "Comparison mode" });
      await expect(tabList.getByRole("tab")).toHaveCount(5);
      const tabs = await tabList.getByRole("tab").all();
      const bounds = await Promise.all(tabs.map((tab) => tab.boundingBox()));
      expect(bounds).toHaveLength(5);
      expect(bounds.every(Boolean)).toBe(true);
      expect(bounds.every((box, index) => bounds.slice(index + 1).every(other =>
        box.x + box.width <= other.x + 1 || other.x + other.width <= box.x + 1 ||
        box.y + box.height <= other.y + 1 || other.y + other.height <= box.y + 1)), "all five mode targets remain separate at any wrap").toBe(true);
      expect(bounds.every(box => box.x >= 0 && box.x + box.width <= width + 1), "every mode stays inside the phone").toBe(true);
      const sizes = await tabList.getByRole("tab").evaluateAll(elements => elements.map(element => ({
        label: element.getAttribute("aria-label"), height: element.getBoundingClientRect().height,
        minHeight: Number.parseFloat(globalThis.getComputedStyle(element).minHeight),
      })));
      expect(sizes.every(size => roundCssPixels(size.height) >= 44), "mode target heights: " + JSON.stringify(sizes)).toBe(true);
      expect(sizes.every(size => size.minHeight >= 44), "mode CSS minimum: " + JSON.stringify(sizes)).toBe(true);
      for (const tab of tabs) {
        expect(await tab.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      }
    }
    await expect(page.getByRole("heading", { name: "These are implementation mappings, not a framework crosswalk." })).toBeVisible();
    expect(requests.some(pairRequest)).toBe(false);
    expect(requests.some(fullGraphRequest)).toBe(false);
    await expect(results(page)).toHaveCount(0);
    await page.getByRole("button", { name: "View component mappings", exact: true }).click();
    await expect(results(page).first()).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/intent=implementation/);
    await expect(page.getByText("Published component-support mappings, not framework equivalence.", { exact: true })).toBeVisible();
    await expect(page.locator(".compare-mapping-total")).toHaveText((await expectedMappings()).total);
    expect(requests.some(fullGraphRequest)).toBe(false);
    const paths = requests.filter((url) => url.includes("/compare-data/")).map((url) => new URL(url).pathname);
    expect(paths.length).toBe(7); // Pair index and all six bounded chunks.
    expect(new Set(paths).size).toBe(7);
    expect(paths.every((path) => path.includes("/csf-2--nist-zt-"))).toBe(true);
    expect(await results(page).count()).toBeLessThanOrEqual(25);
    await expect(page.locator(".compare-results-table").getByText("Supported by", { exact: true }).first()).toBeVisible();
    // Measure the link's content box; inline strong elements have clientWidth 0.
    const overflowingLabels = await page.locator(".target-mapping-line a, .compare-answer button").evaluateAll(
      (elements) => elements.filter((element) => element.scrollWidth > element.clientWidth + 1)
        .map((element) => element.textContent),
    );
    expect(overflowingLabels, "component IDs and export labels fit their controls").toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.reload();
    await expect(results(page).first()).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    await expect(page.getByRole("button", { name: "View component mappings", exact: true })).toBeVisible();
  });
}

test("a failed pair request preserves Compare and retries a fresh request", async ({ page }) => {
  test.setTimeout(90_000);
  let fail = true;
  await page.route("**/compare-data/**", (route) => fail ? route.abort("failed") : route.continue());
  await open(page, IMPLEMENTATION);
  await expect(page.getByRole("heading", { name: "Unable to load these mappings" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Change source", exact: true })).toBeVisible();
  await expect(results(page)).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(results(page).first()).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/source=csf-2/);
  await expect(page).toHaveURL(/target=nist-zt/);
});

test("unsupported pairs stop before mapping requests and remain accessible", async ({ page }) => {
  test.setTimeout(90_000);
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  await open(page, EXACT.replace("target=nist-zt", "target=microsoft-zt-maturity"));
  await expect(page.getByRole("heading", { name: "No published mapping is available for this pair." })).toBeVisible();
  expect(requests.some((url) => url.includes("/compare-data/"))).toBe(false);
  expect(requests.some(fullGraphRequest)).toBe(false);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("reversing the selected publications reverses the displayed support predicate", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, IMPLEMENTATION.replace("source=csf-2&target=nist-zt", "source=nist-zt&target=csf-2"));
  await expect(results(page).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".compare-results-table").getByText("Supports", { exact: true }).first()).toBeVisible();
  await page.locator(".mapping-row-details > summary").first().click();
  await expect(page.locator(".mapping-evidence-list").first()).toContainText(/Supports|Is supported by/i);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("reversed Zero Trust exports retain the native assertion in CSV and Excel", async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, IMPLEMENTATION);
  const { expected, total } = await expectedMappings();
  await expect(page.locator(".compare-mapping-total")).toHaveText(total);
  const [csvDownload] = await Promise.all([
    page.waitForEvent("download"), page.getByRole("button", { name: "CSV", exact: true }).click(),
  ]);
  const bytes = await readFile(await csvDownload.path());
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const csv = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  expect(csv).toContain('"Published Source ID","Published Relationship","Published Target ID","Publisher Relationship Text"');
  expect(csv).toContain("Is supported by");
  checkReversedExport(csvRows(csv), expected);

  const [xlsxDownload] = await Promise.all([
    page.waitForEvent("download"), page.getByRole("button", { name: "Excel workbook" }).click(),
  ]);
  const parsed = /** @type {any} */ (await readXlsxFile(await xlsxDownload.path()));
  const rows = Array.isArray(parsed) && parsed[0]?.data ? parsed[0].data : parsed.data || parsed;
  checkReversedExport(rows, expected);
});

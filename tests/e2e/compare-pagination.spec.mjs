import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { csvRows } from "../../scripts/lib/publisher-inventory.mjs";

import { dismissOnboarding, gotoApp, waitForAppReady } from "./support.mjs";

// Source records per page (COMPARE_PAGE_SIZE in src/ui/lib/comparePagination.ts).
const PAGE = 25;
const LARGE_COMPARE =
  "/#/compare/relationships?intent=frameworks&source=nist-800-53&target=disa-cci&compareRun=true";

function expectedMappings() {
  const root = existsSync(join(process.cwd(), "dist", "site", "data", "generated"))
    ? join(process.cwd(), "dist", "site", "data", "generated")
    : join(process.cwd(), "data", "generated");
  const manifest = JSON.parse(readFileSync(join(root, "edges.json"), "utf8"));
  const sources = new Set();
  let mappings = 0;
  for (const shard of manifest.sharded_collection.shards) {
    const path = join(root, shard.path);
    const bytes = existsSync(path) ? readFileSync(path) : gunzipSync(readFileSync(`${path}.gz`));
    for (const edge of JSON.parse(bytes.toString("utf8")).edges) {
      if (edge.publication_status !== "published") continue;
      const endpoints = [edge.source_node_id, edge.target_node_id];
      const source = endpoints.find((id) => id.startsWith("nist-800-53:"));
      if (!source || !endpoints.some((id) => id.startsWith("disa-cci:"))) continue;
      mappings += 1;
      sources.add(source.slice("nist-800-53:".length));
    }
  }
  const inventory = JSON.parse(readFileSync("data/controls-800-53.json", "utf8")).records;
  const sourceIds = inventory.map(record => record.id).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  expect(sourceIds.length).toBe(new Set(sourceIds).size);
  expect([...sources].every(id => sourceIds.includes(id))).toBe(true);
  return { mappings, sourceIds, unmapped: sourceIds.filter(id => !sources.has(id)).length };
}

test("large Compare results use restorable 25-row pages while totals and exports remain complete", async ({ page }) => {
  const { mappings, sourceIds, unmapped } = expectedMappings();
  const totalPages = Math.ceil(sourceIds.length / PAGE);
  const lastPageIds = sourceIds.slice((totalPages - 1) * PAGE);
  const format = (count) => count.toLocaleString("en-US");
  expect(totalPages, "fixture must exercise next and out-of-range pages").toBeGreaterThan(3);
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await gotoApp(page, `${LARGE_COMPARE}&page=2`);
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await expect(page.locator(".compare-mapping-total")).toHaveText(
    `${format(mappings)} references · ${format(sourceIds.length)} source requirements`,
  );
  const tableRows = page.locator(".compare-results-table tbody tr");
  await expect(tableRows).toHaveCount(PAGE);
  const pagination = page.getByRole("navigation", { name: "Mapping result pages" });
  await expect(pagination).toContainText(`Showing source records ${PAGE + 1}–${PAGE * 2} of ${format(sourceIds.length)}`);
  await expect(pagination).toContainText(`Page 2 of ${totalPages}`);
  await expect(pagination).toContainText(
    `Counts and exports cover all ${format(mappings)} published mappings matching the current filters and search.`,
  );

  const displayedSourceIds = () => tableRows.locator("td:first-child strong");
  await expect(displayedSourceIds()).toHaveText(sourceIds.slice(PAGE, PAGE * 2));
  await pagination.getByRole("button", { name: "Next page" }).click();
  await expect(page).toHaveURL(/page=3/);
  await expect(tableRows).toHaveCount(PAGE);
  await expect(displayedSourceIds()).toHaveText(sourceIds.slice(PAGE * 2, PAGE * 3));

  await gotoApp(page, `${LARGE_COMPARE}&page=999`);
  await waitForAppReady(page);
  await expect(page.getByRole("alert")).toContainText(
    `That result page is not available. Showing page ${totalPages} of ${totalPages}.`,
  );
  await expect(tableRows).toHaveCount(lastPageIds.length);
  await expect(displayedSourceIds()).toHaveText(lastPageIds);

  await page.locator("details.compare-secondary-controls > summary").click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  const csvBytes = readFileSync(await (await download).path());
  // The delivered export has a UTF-8 BOM for spreadsheet readers. Decode that
  // transport marker before the strict publisher CSV parser sees field quotes.
  expect([...csvBytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const csv = new TextDecoder("utf-8", { fatal: true }).decode(csvBytes);
  const exportedRows = csvRows(csv);
  expect(exportedRows[0].slice(0, 4)).toEqual(["Source Publication", "Source Version", "Source ID", "Source Title"]);
  expect(exportedRows.every(row => row.length === exportedRows[0].length)).toBe(true);
  expect(exportedRows.length - 1).toBe(mappings + unmapped);
  expect(exportedRows.slice(1).filter(row => row.some(cell => cell === "No documented reference in this crosswalk")).length).toBe(unmapped);
  await page.goBack();
  await expect(page).toHaveURL(/page=3/);
  await expect(displayedSourceIds()).toHaveText(sourceIds.slice(PAGE * 2, PAGE * 3));
  await page.goBack();
  await expect(page).toHaveURL(/page=2/);
  await expect(displayedSourceIds()).toHaveText(sourceIds.slice(PAGE, PAGE * 2));
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
});

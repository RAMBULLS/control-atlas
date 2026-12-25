import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";
import {
  attachPageDiagnostics,
  dismissOnboarding,
  gotoApp,
  readServedArtifact,
  waitForAppReady,
} from "./support.mjs";

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
});

async function openCompare(page, route = "/#/compare") {
  await gotoApp(page, route);
  await waitForAppReady(page);
  await dismissOnboarding(page);
}

async function openTools(page) {
  const tools = page.locator("details.compare-secondary-controls");
  if (await tools.getAttribute("open") === null) await tools.locator(":scope > summary").click();
}

async function revealModes(page) {
  const other = page.locator("details.compare-other-outcomes");
  if (await other.count() && await other.getAttribute("open") === null) await other.locator(":scope > summary").press("Enter");
}

test("Compare opens as the Orbital three-stage Frameworks flow", async ({ page }) => {
  await openCompare(page);
  await expect(page.getByRole("heading", { level: 1, name: "Compare" })).toBeVisible();
  const source = page.getByLabel("From", { exact: true });
  const target = page.getByLabel("To", { exact: true });
  await expect(source).toBeVisible();
  await expect(source).toHaveValue("nist-800-171");
  await expect(target).toHaveValue("nist-800-53");
  await expect(page.locator(".page-summary")).toHaveText("See how requirements in one framework relate to another.");
  expect(await source.locator("option[value]:not([value=''])").count()).toBeGreaterThan(1);
  await expect(source.locator('option[value="dod-rai"]')).toHaveCount(0);
  await expect(page.locator(".compare-pair-selectors")).toBeVisible();
  await expect(page.getByRole("button", { name: "Swap frameworks", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Step progress" })).toHaveCount(0);
  await expect(page.locator(".compare-results-table tbody tr").first()).toBeVisible();
  await expect(page.locator(".compare-results-table tbody tr")).toHaveCount(25);
  await expect(page.locator("details.compare-secondary-controls")).not.toHaveAttribute("open", "");
  await expect(page.getByLabel("Search results by ID or title")).toBeHidden();
  await expect(page.getByRole("complementary", { name: "Current scope" })).toHaveCount(0);
  await expect(page.getByText("Refine results", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Source basis", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Trust level", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/candidate|inferred/i)).toHaveCount(0);
  await expect(page.locator(".intent-card")).toHaveCount(0);
  await expect(page.locator("#compare-workspace.panel")).toHaveCount(0);
  await expect(page.locator(".page-header-eyebrow")).toHaveCount(0);
  await expect(page.locator("details.compare-other-outcomes")).not.toHaveAttribute("open", "");
  await revealModes(page);
  const modes = page.getByRole("tablist", { name: "Comparison mode" });
  await expect(modes.getByRole("tab")).toHaveCount(5);
  await expect(modes.getByRole("tab", { name: "Frameworks", exact: true })).toHaveAttribute("aria-selected", "true");
  const specific = modes.getByRole("tab", { name: "Specific item", exact: true });
  await expect(specific).toHaveAttribute("aria-selected", "false");
  await specific.focus();
  await expect(specific).toBeFocused();
  await specific.press("Enter");
  await expect(page.getByRole("tab", { name: "Specific item", exact: true })).toHaveAttribute("aria-selected", "true");
  const frameworks = page.getByRole("tab", { name: "Frameworks", exact: true });
  await frameworks.focus();
  await frameworks.press("Enter");
  await expect(source).toBeVisible();
  await revealModes(page);
  await expect(page.getByRole("tab", { name: "Frameworks", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("Frameworks reveals connected targets and a two-column published result", async ({
  page,
}) => {
  const bootstrap = (await readServedArtifact(page, "catalog-bootstrap.json")).catalog_bootstrap;
  const expectedReferences = bootstrap.comparison_pairs["csf-2|nist-800-53"].edge_count;
  expect(expectedReferences).toBeGreaterThan(0);
  await openCompare(page);

  const source = page.getByLabel("From", { exact: true });
  await source.selectOption("nist-800-53");
  await expect(source).toHaveValue("nist-800-53");
  await expect(page).toHaveURL(/source=nist-800-53/);
  const target = page.getByLabel("To", { exact: true });
  await expect(target).toBeVisible();
  expect(await target.locator("option[value]:not([value=''])").count()).toBeGreaterThan(0);
  await expect(target.locator('option[value="csf-2"]')).toHaveCount(1);
  await expect(target.locator('option[value="dod-rai"]')).toHaveCount(0);
  await target.selectOption("csf-2");
  await expect(target).toHaveValue("csf-2");
  await expect(page).toHaveURL(/target=csf-2/);
  await expect(page).toHaveURL(/compareRun=true/);
  await expect(page.locator(".compare-pair-selectors")).toContainText("SP 800-53 Rev. 5");
  await expect(page.locator("#compare-results")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#compare-active-step")).toContainText(
    "SP 800-53 Rev. 5 ↔ NIST CSF 2.0",
  );
  await expect(page.locator(".compare-mapping-total")).toContainText(
    `${expectedReferences.toLocaleString()} references`,
  );

  const table = page.getByRole("table", { name: "Published crosswalk mappings" });
  await expect(table).toBeVisible();
  await expect(table.locator("thead th")).toHaveText(["From", "Referenced requirements"]);
  await expect(table.locator("tbody tr").first().locator("td")).toHaveCount(2);
  const allSourceRows = await table.locator("tbody tr").count();
  expect(allSourceRows).toBe(25);
  const pagination = page.getByRole("navigation", { name: "Mapping result pages" });
  await expect(pagination).toContainText("Showing source records 1–25");
  const firstPageSourceId = await table.locator("tbody tr").first().locator("td").first().locator("strong").innerText();
  await pagination.getByRole("button", { name: "Next page" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(pagination).toContainText("Showing source records 26–50");
  await expect(table.locator("tbody tr")).toHaveCount(25);
  expect(
    await table.locator("tbody tr").first().locator("td").first().locator("strong").innerText(),
  ).not.toBe(firstPageSourceId);
  await pagination.getByRole("button", { name: "Previous page" }).click();
  await expect(page).not.toHaveURL(/page=/);
  await expect(table.locator("tbody tr")).toHaveCount(25);
  await expect(page.locator("[data-continuous-results] [data-continuous-scroll]")).toBeVisible();

  await openTools(page);
  const sourceEvidence = page.locator(".compare-crosswalk-source");
  await expect(sourceEvidence).toContainText("Crosswalk source");
  await expect(sourceEvidence).toContainText("NIST CSF 2.0");
  await expect(page.getByRole("combobox", { name: "Crosswalk source" })).toHaveCount(0);

  const boundary = page.getByText(
    "A crosswalk documents references between publications. A missing reference does not establish a gap or mean a requirement is absent from the other publication.",
    { exact: true },
  );
  await expect(boundary).toHaveCount(1);
  await expect(boundary).toBeVisible();

  // Optional refinement is available in the explicit Filters and exports disclosure.
  await expect(page.getByText("Refine results", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("References", { exact: true })).toBeVisible();
  await expect(page.getByText("Source basis", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Trust level", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/candidate|inferred/i)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Map", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "List", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open Atlas map" })).toHaveCount(0);

  const firstSourceId = await table.locator("tbody tr").filter({ has: page.locator(".target-mapping-item") }).locator("td:first-child strong").evaluateAll(nodes => nodes.map(node => node.textContent).sort((a, b) => b.length - a.length)[0]);
  const resultSearch = page.getByLabel("Search results by ID or title");
  await resultSearch.fill(firstSourceId.trim());
  await expect(page.locator(".compare-mapping-total")).toContainText(`of ${expectedReferences.toLocaleString()} references`);
  const searchedSourceRows = await table.locator("tbody tr").count();
  expect(searchedSourceRows).toBeGreaterThan(0);
  expect(searchedSourceRows).toBeLessThanOrEqual(allSourceRows);
  // Both the full and narrowed inventories can fill a 25-row page. Verify the
  // total actually narrows and every displayed row matches on either side.
  const matchingReferences = Number((await page.locator(".compare-mapping-total").innerText())
    .match(/(?:^| · )([\d,]+) of [\d,]+ references/)[1].replaceAll(",", ""));
  expect(matchingReferences).toBeGreaterThan(0);
  expect(matchingReferences).toBeLessThan(expectedReferences);
  for (const row of await table.locator("tbody tr").all()) {
    const searchableText = await row.locator("td:first-child, .target-mapping-item").allTextContents();
    expect(searchableText.some(text => text.toLocaleLowerCase().includes(firstSourceId.trim().toLocaleLowerCase()))).toBe(true);
  }

  const csvDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  const csvDownload = await csvDownloadPromise;
  expect(csvDownload.suggestedFilename()).toBe("control-atlas-crosswalk.csv");
  const csvPath = await csvDownload.path();
  expect(csvPath).toBeTruthy();
  const csv = await readFile(csvPath, "utf8");
  expect(csv).toContain('"Source Publication","Source Version","Source ID","Source Title"');
  expect(csv).toContain(firstSourceId.trim());

  const xlsxDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Excel workbook" }).click();
  const xlsxDownload = await xlsxDownloadPromise;
  expect(xlsxDownload.suggestedFilename()).toBe("control-atlas-crosswalk.xlsx");
  const xlsxPath = await xlsxDownload.path();
  expect(xlsxPath).toBeTruthy();
  const xlsx = await readFile(xlsxPath);
  expect(xlsx.subarray(0, 2).toString()).toBe("PK");

  await expect(page.getByRole("button", { name: "Copy link" })).toHaveCount(0);
});

test("a pair with multiple published sources defaults to all and exposes one result filter", async ({
  page,
}) => {
  await openCompare(
    page,
    "/#/compare/relationships?intent=item-mapping&source=nist-800-53&items=AC-2&target=disa-cci",
  );

  await page.getByRole("button", { name: "Show published mappings" }).click();
  const sourceFilter = page.getByRole("combobox", { name: "Crosswalk source" });
  await expect(sourceFilter).toBeVisible({ timeout: 30_000 });
  await expect(sourceFilter).toHaveValue("");
  await expect(sourceFilter.locator("option")).toHaveText([
    "All published sources",
    "DISA CCI",
    "SP 800-53 Rev. 5",
  ]);

  await sourceFilter.selectOption("disa-cci-nist-references");
  await expect(page).toHaveURL(/mappingSource=disa-cci-nist-references/);
  await expect(
    page.getByRole("table", { name: "Published crosswalk mappings" }),
  ).toBeVisible();
});

test("Specific item reveals only targets with a real mapping for the exact item", async ({
  page,
}) => {
  await openCompare(page);

  await revealModes(page);
  await page.getByRole("tab", { name: "Specific item" }).click();
  await expect(
    page.getByRole("tab", { name: "Specific item" }),
  ).toHaveAttribute("aria-selected", "true");
  // The supported item comparison remains available without the retired
  // progress wizard. Verify the real item/publication inputs before continuing.
  await expect(page.getByRole("navigation", { name: "Step progress" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Choose an item", exact: true })).toBeVisible();
  const activeMode = page.getByRole("tab", { name: "Specific item", exact: true });
  const otherMode = page.getByRole("tab", { name: "Implementation", exact: true });
  await otherMode.hover();
  await expect(page.getByRole("tablist", { name: "Comparison mode" }).locator('[aria-selected="true"]')).toHaveCount(1);
  await expect(otherMode).toHaveAttribute("aria-selected", "false");
  const activeBackground = await activeMode.evaluate(element => globalThis.getComputedStyle(element).backgroundColor);
  const hoverBackground = await otherMode.evaluate(element => globalThis.getComputedStyle(element).backgroundColor);
  expect(hoverBackground).not.toBe(activeBackground);
  const publication = page.getByRole("combobox", { name: "Publication", exact: true });
  await expect(publication).toBeVisible();
  await expect(publication).toHaveAccessibleDescription(/publications are connected by.*crosswalks/);
  await expect(page.getByLabel("Control / requirement / rule")).toBeVisible();

  await page.getByRole("combobox", { name: "Publication" }).fill(
    "SP 800-171 Rev. 3",
  );
  await page.getByLabel("Control / requirement / rule").fill("3.1.1");

  const target = page.getByRole("combobox", { name: /^Compare with/ });
  await expect(target).toBeVisible({ timeout: 30_000 });
  await expect(
    page.locator(".compare-option-list").getByRole("button", {
      name: "SP 800-53 Rev. 5",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.locator(".compare-option-list").getByRole("button", { name: /Responsible AI/ }),
  ).toHaveCount(0);

  await page
    .locator(".compare-option-list")
    .getByRole("button", { name: "SP 800-53 Rev. 5", exact: true })
    .click();
  await expect(page.locator(".compare-mapping-total")).toContainText(
    "4 references",
  );
  const table = page.getByRole("table", { name: "Published crosswalk mappings" });
  await expect(table).toBeVisible();
  await expect(table.getByText("3.1.1", { exact: true }).first()).toBeVisible();
});

test("invalid and zero-capability scopes never become selectable result states", async ({
  page,
}) => {
  await openCompare(
    page,
    "/#/compare/relationships?intent=frameworks&source=nist-800-53&target=not-a-real-catalog",
  );

  const source = page.getByLabel("From", { exact: true });
  const target = page.getByLabel("To", { exact: true });
  await expect(source).toBeVisible();
  await expect(source).toHaveValue("nist-800-53");
  await expect(target).toHaveValue("");
  await expect(target.locator('option[value="not-a-real-catalog"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Swap frameworks", exact: true })).toBeDisabled();
  await expect(page.locator("#compare-results")).toHaveCount(0);
  await expect(page.getByText("Crosswalk source", { exact: true })).toHaveCount(0);
});

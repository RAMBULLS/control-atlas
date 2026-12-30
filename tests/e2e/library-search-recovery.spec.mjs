import { expect, test } from "@playwright/test";

import { dismissOnboarding, gotoApp, waitForAppReady } from "./support.mjs";

async function open(page, route) {
  await gotoApp(page, route);
  await waitForAppReady(page);
  await dismissOnboarding(page);
}

const resultCount = (page) => page.locator("#library-results .workspace-result-row").first();

test("Library offers named work destinations for known searches without changing the query", async ({ page }) => {
  for (const [query, label] of [
    ["POA&M", "POA&M Working Register (Templates)"],
    ["POAM", "POA&M Working Register (Templates)"],
    ["evidence matrix", "Evidence Expectation Matrix (Templates)"],
    ["how do I write a system security plan", "Security Plan Starter (Templates)"],
    ["eMASS", "NISP eMASS (Resources)"],
  ]) {
    await open(page, `/#/library?q=${encodeURIComponent(query)}`);
    const destination = page.getByRole("link", { name: label, exact: true });
    await expect(destination).toBeVisible();
    await destination.click();
    await expect(page).toHaveURL(label.endsWith("(Templates)") ? /#\/build/ : /#\/resources\/service-dcsa-nisp-emass/);
    await page.goBack();
    expect(new URLSearchParams(new URL(page.url()).hash.split("?")[1]).get("q")).toBe(query);
  }
});

test("global Search suggests the evidence matrix from Atlas", async ({ page }) => {
  await open(page, "/#/atlas");
  await page.getByRole("button", { name: "Open search" }).click();
  const dialog = page.getByRole("dialog", { name: "Search Control Atlas" });
  await dialog.getByRole("searchbox").fill("evidence matrix");
  await dialog.getByRole("link", { name: "Evidence Expectation Matrix", exact: true }).click();
  await expect(page).toHaveURL(/#\/build\/documents/);
  expect(new URLSearchParams(new URL(page.url()).hash.split("?")[1]).get("q")).toBe("evidence matrix");
});

test("global Search opens a unique exact ID and keeps ambiguous controls as choices", async ({ page }) => {
  await open(page, "/#/library");
  await page.getByRole("button", { name: "Open search" }).click();
  const dialog = page.getByRole("dialog", { name: "Search Control Atlas" });
  const input = dialog.getByRole("searchbox");
  await input.fill("V-253254");
  await expect(dialog.getByRole("link", { name: /Open DISA Microsoft Windows 11 V-253254/ })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Search Library records" })).toBeVisible();
  await input.press("Enter");
  await expect(page).toHaveURL(/#\/record\/disa-stig\/V-253254/);

  await page.getByRole("button", { name: "Open search" }).click();
  await input.fill("AC-2(1)");
  await expect(dialog.locator('a[href^="#/record/nist-800-53/"]')).toHaveCount(1);
  await expect(dialog.locator('a[href^="#/record/nist-800-53a/"]')).toHaveCount(1);
  await input.press("Enter");
  await expect(page).toHaveURL(/#\/library\?q=/);
});

test("Library publication choice survives the Map, a copied URL and Back from a record", async ({ page }) => {
  await open(page, "/#/library?q=AC-2");
  await revealLibraryControls(page);
  const groups = page.getByRole("navigation", { name: "Group results by publication" });
  await groups.getByRole("button", { name: "Group by publication" }).click();
  await expect(groups.getByRole("button", { name: /All results/ })).toBeVisible();
  await expect(page).toHaveURL(/publicationGroup=nist-800-53/);
  const listUrl = page.url();
  const record = page.locator("#library-results a[href^='#/record/nist-800-53/']").first();
  await expect(record).toBeVisible();
  await record.press("Enter");
  await page.goBack();
  await expect(page).toHaveURL(listUrl);
  await expect(record).toBeVisible();
  await revealLibraryControls(page);
  await page.getByRole("button", { name: "Map", exact: true }).click();
  await expect(page).toHaveURL(/view=map/);
  await expect(page.locator(".workspace-result-count")).toContainText("matches mapped");
  await page.reload();
  await waitForAppReady(page);
  await revealLibraryControls(page);
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page).toHaveURL(listUrl);
  await expect(groups.getByRole("button", { pressed: true, name: /^SP 800-53 Rev\. 5 [\d,]+$/ })).toHaveCount(1);
});

test("Library keeps the chosen publication when another filter makes the scope empty", async ({ page }) => {
  await open(page, "/#/library?q=AC-2&kind=process-methods&group=publication&publicationGroup=nist-800-53");
  await expect(page.getByRole("heading", { name: "Nothing matches these filters." })).toBeVisible();
  await expect(page.locator("#library-results .workspace-result-row")).toHaveCount(0);
  await revealLibraryControls(page);
  await expect(page.getByRole("navigation", { name: "Group results by publication" })
    .getByRole("button", { pressed: true, name: /^SP 800-53 Rev\. 5 0$/ })).toBeVisible();

  await page.getByRole("button", { name: "Remove SP 800-53 Rev. 5 filter", exact: true }).click();
  await expect(page.locator("#library-results a[href^='#/record/nist-800-53a/']")).toBeVisible();
  const params = new URLSearchParams(new URL(page.url()).hash.split("?")[1]);
  expect(params.get("q")).toBe("AC-2");
  expect(params.get("kind")).toBe("process-methods");
  expect(params.has("publicationGroup")).toBe(false);
});

test("Library waits for its own index instead of announcing a previous route's results", async ({ page }) => {
  await open(page, "/#/record/nist-800-53/AC-2");
  let held = false;
  let release = () => {};
  const gate = new Promise(resolve => { release = () => resolve(undefined); });
  await page.route(/\/data\/generated\/library-search(?:-index)?\.json(?:\.gz)?(?:\?|$)/, async route => {
    held = true;
    await gate;
    await route.continue();
  });
  try {
    await page.locator('[data-rail-section="explore-related"] > summary').press("Enter");
    await page.getByRole("link", { name: "Filter the Library by RMF", exact: true }).click();
    await expect.poll(() => held).toBe(true);
    await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "false");
    await expect(page.locator(".workspace-result-count")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "No records found.", exact: true })).toHaveCount(0);
    release();
    await waitForAppReady(page);
    await expect(resultCount(page)).toBeVisible();
    await expect(page.locator(".workspace-result-count")).toHaveText(/^[1-9][\d,]* (?:matches|results)/);
  } finally {
    release();
  }
});

test("global Search from Atlas includes Resources and source publications", async ({ page }) => {
  const resourceRequests = [];
  page.on("request", (request) => {
    if (/commons-search-index|commons-resource-dataset/.test(request.url())) resourceRequests.push(request.url());
  });
  await open(page, "/#/atlas");
  expect(resourceRequests).toEqual([]);
  await page.getByRole("button", { name: "Open search" }).click();
  const dialog = page.getByRole("dialog", { name: "Search Control Atlas" });
  const query = dialog.getByRole("searchbox", { name: "Search Control Atlas" });
  await query.fill("STIG Viewer");
  const resource = dialog.locator('.search-overlay-result[href^="#/resources/"]').first();
  await expect(resource).toBeVisible();
  await expect(resource).toContainText(/STIG Viewer/);
  await query.fill("NIST");
  const source = dialog.locator('.search-overlay-result[href^="#/sources"]').first();
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute("href", /[?&]source=[^&#]+/);
  expect(resourceRequests.length).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page).toHaveURL(/#\/atlas$/);
});

for (const query of ["AC-2", "AC 2", "CCI 185", "WN19 DC 000290", "SP 800-53", "CMMC", "windows server 2019", "multifactor authentication"]) {
  test(`global Search and Library agree on the leading record for ${query}`, async ({ page }) => {
    await open(page, `/#/library?q=${encodeURIComponent(query)}`);
    const first = resultCount(page).locator('a[href^="#/record/"]').first();
    await expect(first).toBeVisible();
    const destination = await first.getAttribute("href");
    await page.getByRole("button", { name: "Open search" }).click();
    const dialog = page.getByRole("dialog", { name: "Search Control Atlas" });
    await dialog.getByRole("searchbox", { name: "Search Control Atlas" }).fill(query);
    const suggestion = dialog.locator('.search-overlay-result[href^="#/record/"]').first();
    await expect(suggestion).toHaveAttribute("href", destination);
    await expect(suggestion.locator(".search-overlay-result-meta")).not.toBeEmpty();
    await page.keyboard.press("Escape");
    await expect(first).toHaveAttribute("href", destination);
  });
}

for (const version of ["2019", "2016", "2022"]) {
  test(`Library: windows server ${version} finds records instead of an empty page`, async ({ page }) => {
    await open(page, `/#/library?q=windows+server+${version}`);
    await expect(resultCount(page)).toBeVisible({ timeout: 60000 });
    await expect(page.getByRole("heading", { name: "No records found." })).toHaveCount(0);
    await expect(page.locator("main")).toContainText(new RegExp(`Windows Server ${version}`));
  });
}

test("Library: a search with one impossible word offers to drop it, with a real count", async ({ page }) => {
  await open(page, "/#/library?q=windows+server+2019+zzqxv");
  await expect(page.getByRole("heading", { name: "No records found." })).toBeVisible({ timeout: 60000 });
  const option = page.getByRole("button", { name: /^Try without “zzqxv” · [\d,]+ results$/ });
  await expect(option).toBeVisible();
  await expect(page.getByRole("button", { name: /^Try without “windows”/ })).toHaveCount(0);
  await option.click();
  await expect(page).toHaveURL(/q=windows\+server\+2019(?!\+)/);
  await expect(resultCount(page)).toBeVisible({ timeout: 60000 });
});

test("Library: a search that is empty only because of filters says what removing them would show", async ({ page }) => {
  await open(page, "/#/library?q=cmmc&filter=disa-stig");
  await expect(page.getByRole("heading", { name: "Nothing matches these filters." })).toBeVisible({ timeout: 60000 });
  await expect(page.locator(".empty-state")).toContainText(/Without the filters, this search has [\d,]+ results?\./);
  await expect(page.getByRole("button", { name: "Clear filters" })).toBeVisible();
});

test("Library distinguishes Area inventory totals from STIG matches while applying and clearing a filter", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/#/library?q=STIG");
  await revealLibraryControls(page);
  const summary = page.locator(".workspace-result-count");
  await expect(summary).toHaveText(/^[\d,]+ matches/);
  const unfiltered = await summary.innerText();
  const areaSelector = '.workspace-checkbox-facet:has(fieldset[aria-label="Area"])';
  const area = page.locator(areaSelector);
  await area.locator("summary").press("Enter");
  const areaOptions = area.getByRole("group", { name: "Area" });
  await expect(areaOptions.getByText("Record totals across the Library")).toBeVisible();
  const implementation = areaOptions.getByRole("checkbox", { name: "Implementation", exact: true });
  await expect(implementation).toHaveAccessibleDescription(/^[\d,]+ records across the Library$/);
  await implementation.press("Space");
  await expect(implementation).toBeChecked();
  await expect(page.getByRole("button", { name: "Remove Implementation filter" })).toBeVisible();
  expect(new URLSearchParams(new URL(page.url()).hash.split("?")[1]).get("area")).toBe("atlas:LIMB-IMPLEMENTATION");
  await expect(resultCount(page)).toBeVisible();
  await expect(areaOptions.getByText("Record totals across the Library")).toBeVisible();
  await page.getByRole("button", { name: "Remove Implementation filter" }).click();
  await expect(page.getByRole("button", { name: "Remove Implementation filter" })).toHaveCount(0);
  await expect(summary).toHaveText(unfiltered);
  expect(new URLSearchParams(new URL(page.url()).hash.split("?")[1]).get("q")).toBe("STIG");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const mobileArea = page.locator(".workspace-filter-sheet").locator(areaSelector);
  await mobileArea.locator("summary").press("Enter");
  await expect(mobileArea.getByText("Record totals across the Library")).toBeVisible();
  await expect(mobileArea.getByRole("checkbox", { name: "Implementation", exact: true }))
    .toHaveAccessibleDescription(/^[\d,]+ records across the Library$/);
});

test("Library: a genuine zero stays honest and offers no invented suggestions", async ({ page }) => {
  await open(page, "/#/library?q=zzqxv+kkwp");
  await expect(page.getByRole("heading", { name: "No records found." })).toBeVisible({ timeout: 60000 });
  await expect(page.locator(".empty-state__options")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Clear search" })).toBeVisible();
  await page.getByRole("button", { name: "Open search" }).click();
  const dialog = page.getByRole("dialog", { name: "Search Control Atlas" });
  await dialog.getByRole("searchbox", { name: "Search Control Atlas" }).fill("zzqxv kkwp");
  await expect(dialog.getByText('No records or resources match "zzqxv kkwp".')).toBeVisible();
  await expect(dialog.locator(".search-overlay-result")).toHaveCount(0);
});

test("Library: the Atlas matching-records handoff still shows the same population", async ({ page }) => {
  test.setTimeout(120_000);
  const tags = ["asset.server", "product.microsoft-windows", "program.stig"];
  const rows = page.locator("#library-results .workspace-result-row");
  const population = async () => {
    await revealLibraryControls(page);
    const summary = page.locator(".workspace-result-count");
    await expect(summary).toBeVisible();
    await expect(summary).toHaveText(/^[\d,]+ (?:matches|results?)\b/, { timeout: 30_000 });
    const match = (await summary.innerText()).match(/^([\d,]+) /);
    const count = Number(match[1].replace(/,/g, ""));
    expect(Number.isSafeInteger(count)).toBe(true);
    expect(count).toBeGreaterThan(0);
    return count;
  };
  const representativeRecords = async () => {
    await expect(rows.nth(2)).toBeVisible({ timeout: 30_000 });
    return rows.evaluateAll(items => items.slice(0, 3).map(item => ({
      id: item.getAttribute("data-record-id"),
      href: item.querySelector('a[href^="#/record/"]')?.getAttribute("href"),
    })));
  };
  await open(page, "/#/library?filter=disa-stig&tag=asset.server&tag=product.microsoft-windows&tag=program.stig");
  const libraryPopulation = await population();
  const baselineRecords = await representativeRecords();
  for (const record of baselineRecords) {
    expect(record.id).toBeTruthy();
    expect(record.href).toMatch(/^#\/record\//);
  }

  await page.evaluate(() => {
    globalThis.location.hash = "/atlas?atlasLimb=atlas:LIMB-IMPLEMENTATION&atlasFramework=disa-stig&atlasContext=asset.server,product.microsoft-windows,program.stig";
  });
  await waitForAppReady(page);
  await expect(page.locator('.atl[data-route-content-ready="true"]')).toBeVisible();
  const inspector = page.locator(".atl-inspector");
  await expect(inspector.getByRole("heading", { name: "DISA STIG", exact: true })).toBeVisible();
  const matching = inspector.getByRole("region", { name: "Matching this context" });
  const atlasSummary = matching.locator(":scope > p").first();
  await expect(atlasSummary).toHaveText(/^[\d,]+ records in this publication are associated with your choices\.$/);
  const atlasPopulation = Number((await atlasSummary.innerText()).match(/^([\d,]+) /)[1].replace(/,/g, ""));
  expect(atlasPopulation).toBe(libraryPopulation);
  for (const label of ["Server", "Microsoft Windows", "STIG"]) {
    await expect(matching.locator(".atl-breakdown")).toContainText(label);
  }
  await matching.getByRole("link", { name: "View matching records" }).click();
  await expect(page).toHaveURL(/#\/library\?/);
  const params = new URL(page.url()).hash.split("?")[1];
  const selection = new URLSearchParams(params);
  expect(selection.get("filter")).toBe("disa-stig");
  expect(selection.getAll("tag").sort()).toEqual(tags.slice().sort());
  await waitForAppReady(page);
  expect(await population()).toBe(atlasPopulation);
  expect(await representativeRecords()).toEqual(baselineRecords);
});

async function revealLibraryControls(page) {
  const controls = page.locator("details.workspace-advanced-controls");
  await expect(controls).toBeVisible();
  if (!(await controls.evaluate(element => element.hasAttribute("open")))) {
    await controls.locator(":scope > summary").click();
  }
  await expect(controls).toHaveJSProperty("open", true);
}

import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

import { resourceFieldLabel } from "../../src/ui/lib/resourceLabels.mjs";
import { dismissOnboarding, waitForAppReady } from "./support.mjs";

async function open(page, route) {
  await page.goto(route);
  await waitForAppReady(page);
  await dismissOnboarding(page);
}

async function resultTotal(page) {
  // Counts remain available while a modal is open or optional controls are
  // collapsed. Inspect their semantic text; hidden innerText changes whitespace.
  const label = (await page.locator(".workspace-result-count").textContent() || "").replace(/\s+/g, " ").trim();
  expect(label).toMatch(/^[\d,]+ (?:matches|results?)\b/);
  const matches = label.match(/([\d,]+) matches/i);
  const showing = label.match(/of ([\d,]+) results?/i);
  const exact = label.match(/([\d,]+) results?/i);
  return Number((matches?.[1] || showing?.[1] || exact?.[1] || "0").replaceAll(",", ""));
}

const primaryDimensions = [
  ["asset_class", "Asset and system"],
  ["domain", "Security domain"],
  ["vendor_brand", "Vendor"],
  ["program", "Program"],
];

test("primary taxonomy dimensions stay discoverable at every workspace breakpoint", async ({ page }) => {
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 900 });
    await open(page, "/#/library");

    await page.getByRole("button", { name: "Filters", exact: true }).click();
    const primary = page.locator(".workspace-filter-sheet .workspace-primary-taxonomy-facets");
    await expect(primary).toBeVisible();
    for (const [dimensionId, label] of primaryDimensions) {
      const disclosure = primary.locator(`[data-taxonomy-dimension="${dimensionId}"]`);
      await expect(disclosure.locator("summary")).toHaveText(label);
      await expect(disclosure.locator("summary")).toBeVisible();
    }

    const overflow = await page.evaluate(() => ({
      documentWidth: globalThis.document.documentElement.scrollWidth,
      viewportWidth: globalThis.innerWidth,
    }));
    expect(overflow.documentWidth).toBeLessThanOrEqual(overflow.viewportWidth);
    await page.getByRole("dialog", { name: "Library filters", exact: true })
      .getByRole("button", { name: "Close filters", exact: true }).click();
    await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeFocused();
  }
});

test("compact primary facets open by keyboard and Escape returns focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/#/library");

  const filters = page.getByRole("button", { name: "Filters", exact: true });
  await filters.focus();
  await page.keyboard.press("Enter");
  const primary = page.locator(".workspace-filter-sheet .workspace-primary-taxonomy-facets");
  await expect(primary).toBeVisible();
  const assetDisclosure = primary.locator('[data-taxonomy-dimension="asset_class"]');
  const summary = assetDisclosure.locator("summary");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(assetDisclosure).toHaveAttribute("open", "");
  await expect(assetDisclosure.getByRole("checkbox", { name: /Server/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(assetDisclosure).not.toHaveAttribute("open", "");
  await expect(summary).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Library filters" })).toHaveCount(0);
  await expect(filters).toBeFocused();
});

test("a phone search shows a Library result before opening its single filter control", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/#/library?q=Windows+11");
  const resultsUrl = page.url();
  const result = page.locator("#library-results .workspace-result-row").first();
  await expect(result.getByRole("link").first()).toBeInViewport();
  await expect(page.locator(".workspace-mobile-primary-filters")).toHaveCount(0);

  const filters = page.getByRole("button", { name: "Filters", exact: true });
  await filters.press("Enter");
  const sheet = page.locator(".workspace-filter-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText("Program", { exact: true })).toBeVisible();
  await expect(sheet.getByText("Content kind", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(filters).toBeFocused();

  await result.getByRole("link").first().click();
  await page.goBack();
  await expect(page).toHaveURL(resultsUrl);
});

test("governed tags keep stable URL, OR/AND, alias, count, and unavailable-value behavior", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/#/library");
  // Result totals move with every publisher refresh. These checks assert how filters
  // combine (OR within a dimension widens, AND across dimensions narrows, history
  // restores), never the size of the corpus. The bare Library shows no total.

  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const facets = page.getByRole("dialog", { name: "Library filters", exact: true });
  const assetDisclosure = facets.locator('[data-taxonomy-dimension="asset_class"]');
  await assetDisclosure.locator("summary").click();
  const assetFacet = assetDisclosure.getByRole("group", { name: "Asset and system" });
  await assetFacet.getByPlaceholder("Find asset and system").fill("dbms");
  await expect(assetFacet.getByRole("checkbox", { name: /Database/ })).toBeVisible();
  await assetFacet.getByPlaceholder("Find asset and system").fill("");

  await assetFacet.getByRole("checkbox", { name: /Server/ }).click();
  await expect(page).toHaveURL(/tag=asset\.server/);
  const serverCount = await resultTotal(page);
  expect(serverCount).toBeGreaterThan(0);
  await expect(facets).toBeVisible();
  await expect(page.locator('.active-filter-row button[aria-label="Remove Server filter"]')).toBeVisible();

  await assetFacet.getByRole("checkbox", { name: /Workstation/ }).click();
  await expect(page).toHaveURL(/tag=asset\.server.*tag=asset\.workstation/);
  await expect.poll(() => resultTotal(page)).toBeGreaterThan(serverCount);
  const orTotal = await resultTotal(page);

  const vendorDisclosure = facets.locator('[data-taxonomy-dimension="vendor_brand"]');
  await vendorDisclosure.locator("summary").click();
  const vendorFacet = vendorDisclosure.getByRole("group", { name: "Vendor" });
  await vendorFacet.getByRole("checkbox", { name: /Microsoft/ }).click();
  await expect(page).toHaveURL(/tag=asset\.server.*tag=asset\.workstation.*tag=vendor\.microsoft/);
  await expect.poll(() => resultTotal(page)).toBeLessThan(orTotal);
  const andTotal = await resultTotal(page);
  expect(andTotal).toBeGreaterThan(0);
  await facets.getByRole("button", { name: "Show results", exact: true }).click();
  await expect(facets).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(/tag=asset\.server.*tag=asset\.workstation/);
  await expect.poll(() => resultTotal(page)).toBe(orTotal);
  await page.goForward();
  await expect(page).toHaveURL(/tag=asset\.server.*tag=asset\.workstation.*tag=vendor\.microsoft/);
  await expect.poll(() => resultTotal(page)).toBe(andTotal);

  await open(page, "/#/library?tag=asset.iot");
  const options = page.locator('details.workspace-advanced-controls');
  if (!(await options.evaluate(element => element.hasAttribute("open")))) await options.locator(':scope > summary').click();
  const contextualVendorDisclosure = page.locator('.workspace-disclosed-facets [data-taxonomy-dimension="vendor_brand"]');
  await expect(contextualVendorDisclosure).toHaveCount(0);
});

test("result rows select high-signal governed tags without redundant identity labels", async ({ page }) => {
  await open(page, "/#/library?q=V-218786");
  const disa = page.locator('[data-record-id="disa-stig:V-218786"]');
  await expect(disa.locator(".atlas-tag__label")).toHaveText(["Server", "STIG", "Microsoft"]);

  await open(page, "/#/library?q=AC-24");
  const nist = page.locator('[data-record-id="nist-800-53:AC-24"]');
  await expect(nist.locator(".atlas-tag__label")).toHaveText(["Access Control"]);

  for (const [route, recordId] of [
    ["/#/library?filter=mitre-attack", "mitre-attack:T1003.008"],
    ["/#/library?filter=fedramp-rev5", "fedramp-rev5:HIGH"],
    ["/#/library?filter=microsoft-zt-maturity", "microsoft-zt-maturity:PILLAR-APPLICATIONS"],
  ]) {
    await open(page, route);
    await expect(page.locator(`[data-record-id="${recordId}"] .atlas-tag`)).toHaveCount(0);
  }

  await open(page, "/#/library?filter=cmmc-2");
  const cmmc = page.locator('[data-record-id="cmmc-2:LEVEL-1"]');
  await expect(cmmc.locator(".atlas-tag")).toHaveCount(0);
});

test("result taxonomy links preserve Library state without nesting or opening the record", async ({ page }) => {
  await open(page, "/#/library?q=V-218786&filter=disa-stig&tag=vendor.microsoft");
  const row = page.locator('[data-record-id="disa-stig:V-218786"]');
  await expect(row.locator("a a")).toHaveCount(0);
  await expect(row.getByRole("link", { name: "Open DISA Microsoft IIS 10.0 Server V-218786" })).toBeVisible();

  const stig = row.getByRole("link", { name: "Filter by STIG" });
  await expect(stig).toHaveAttribute("href", /q=V-218786/);
  await expect(stig).toHaveAttribute("href", /filter=disa-stig/);
  await stig.click();
  await expect(page).toHaveURL(/#\/library\?/);
  const activeState = await page.evaluate(() => {
    const params = new URLSearchParams(globalThis.location.hash.split("?")[1] || "");
    return {
      filter: params.get("filter"),
      query: params.get("q"),
      tags: params.getAll("tag").sort(),
    };
  });
  expect(activeState).toEqual({
    filter: "disa-stig",
    query: "V-218786",
    tags: ["program.stig", "vendor.microsoft"],
  });
  await expect(page.locator('[data-record-id="disa-stig:V-218786"]')).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/q=V-218786/);
  await expect(page).not.toHaveURL(/program\.stig/);
  await page.goForward();
  await expect(page).toHaveURL(/program\.stig/);

  await open(page, "/#/library?q=V-218786");
  await page.locator('[data-record-id="disa-stig:V-218786"]').getByRole("link", { name: "Open DISA Microsoft IIS 10.0 Server V-218786" }).click();
  await expect(page).toHaveURL(/#\/record\/disa-stig\/V-218786$/);
});

test("result taxonomy tags remain bounded and independently usable at every breakpoint", async ({ page }) => {
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await open(page, "/#/library?q=V-218786");
    const row = page.locator('[data-record-id="disa-stig:V-218786"]');
    const metrics = await row.evaluate((element) => {
      const rowRect = element.getBoundingClientRect();
      const tags = [...element.querySelectorAll(".atlas-tag")].map((tag) => tag.getBoundingClientRect());
      return {
        documentWidth: globalThis.document.documentElement.scrollWidth,
        lineCount: new Set(tags.map((tag) => Math.round(tag.top))).size,
        rowHeight: rowRect.height,
        tagsInsideRow: tags.every((tag) => tag.left >= rowRect.left && tag.right <= rowRect.right && tag.bottom <= rowRect.bottom),
        viewportWidth: globalThis.innerWidth,
      };
    });
    await expect(row.getByRole("link", { name: "Filter by Server" })).toBeVisible();
    await expect(row.getByRole("link", { name: "Filter by STIG" })).toBeVisible();
    await expect(row.getByRole("link", { name: "Filter by Microsoft" })).toBeVisible();
    expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewportWidth);
    expect(metrics.lineCount).toBeLessThanOrEqual(2);
    expect(metrics.tagsInsideRow).toBe(true);
    expect(metrics.rowHeight).toBeLessThanOrEqual(width === 390 ? 340 : 250);
  }
});

test("Advanced keeps secondary dimensions without duplicating promoted taxonomy", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/#/library");

  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const advanced = page.locator(".workspace-filter-sheet details.workspace-advanced-facets");
  await advanced.locator(":scope > summary").click();
  for (const [, label] of primaryDimensions) {
    await expect(advanced.getByRole("group", { name: label })).toHaveCount(0);
  }
  for (const label of ["Publisher", "Technology", "Product", "Framework", "Organization", "Environment"] ) {
    await expect(advanced.getByText(label, { exact: true }).first()).toBeVisible();
  }
  await expect(advanced.getByText("Has published connections", { exact: true })).toBeVisible();
});

test("clear-all preserves text search and zero-result recovery remains available", async ({ page }) => {
  await open(page, "/#/library?q=account&tag=domain.access-control");
  await expect.poll(() => resultTotal(page)).toBeGreaterThan(0);
  const filteredTotal = await resultTotal(page);
  await page.getByRole("button", { name: "Remove Access Control filter" }).click();
  await expect(page).toHaveURL(/#\/library\?q=account$/);
  await expect.poll(() => resultTotal(page)).toBeGreaterThan(filteredTotal);
  const searchTotal = await resultTotal(page);

  await open(page, "/#/library?q=account&tag=domain.access-control");
  await page.locator(".active-filter-row .clear-filter-link").click();
  await expect(page).toHaveURL(/#\/library\?q=account$/);
  await expect.poll(() => resultTotal(page)).toBe(searchTotal);

  await open(page, "/#/library?tag=asset.iot&tag=product.microsoft-windows");
  await expect(page.locator(".workspace-result-count")).toHaveText("0 results");
  await expect(page.getByText("Nothing matches these filters.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear filters" })).toBeVisible();
});

test("record and Resource governed tags hand off to the filtered Library", async ({ page }) => {
  await open(page, "/#/record/nist-mobile-threats/CEL-1");
  await page.locator('[data-rail-section="explore-related"] > summary').press("Enter");
  await page.getByRole("link", { name: "Filter the Library by Mobile", exact: true }).click();
  await expect(page).toHaveURL(/#\/library\?tag=asset\.mobile/);
  await expect(page.getByRole("button", { name: "Remove Mobile filter", exact: true })).toBeVisible();

  await open(page, "/#/record/disa-cci/CCI-000366");
  await page.locator('[data-rail-section="explore-related"] > summary').press("Enter");
  await page.getByRole("link", { name: "Filter the Library by Configuration Management" }).click();
  await expect(page).toHaveURL(/#\/library\?tag=domain\.configuration-management/);
  await expect(page.getByRole("button", { name: "Remove Configuration Management filter", exact: true })).toBeVisible();

  await open(page, "/#/resources/tool-cisa-cset");
  const taxonomyContext = page.locator('[data-record-section="taxonomy-context"]');
  await taxonomyContext.getByRole("link", { name: /Microsoft Windows/ }).click();
  await expect(page).toHaveURL(/#\/library\?tag=product\.microsoft-windows/);
  await expect(page.getByRole("button", { name: "Remove Microsoft Windows filter", exact: true })).toBeVisible();
});

test("global navigation has no breakpoint dead zone", async ({ page }) => {
for (const width of [1023, 1024, 1119, 1199]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page, "/#/about");
    const links = page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link");
    await expect(links).toHaveText(["Home", "Atlas", "Library", "Compare", "Resources", "Pulse"]);
    const targets = await links.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height));
    expect(targets.every(height => height >= 44)).toBe(true);
  }
  const guides = page.getByRole("navigation", { name: "Footer navigation" }).getByRole("link", { name: "Guides", exact: true });
  await guides.click();
  await expect(page).toHaveURL(/#\/guides/);
  await expect(page.getByRole("heading", { name: "Guides", level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/#\/about$/);
  await page.goForward();
  await expect(page).toHaveURL(/#\/guides$/);
  await page.setViewportSize({ width: 1200, height: 800 });
  await open(page, "/#/about");
  await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open more pages" })).toBeVisible();
});

test("record actions stay in the viewport and Escape restores focus", async ({ page }) => {
  for (const width of [320, 375, 390, 768]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page, "/#/record/nist-800-53/AC-2");
    const summary = page.locator(".record-actions-menu summary");
    await summary.click();
    const metrics = await page.locator(".record-actions-popover").evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        documentWidth: globalThis.document.documentElement.scrollWidth,
        left: rect.left,
        right: rect.right,
        viewportWidth: globalThis.innerWidth,
      };
    });
    expect(metrics.left).toBeGreaterThanOrEqual(0);
    expect(metrics.right).toBeLessThanOrEqual(metrics.viewportWidth);
    expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewportWidth);
    await page.keyboard.press("Escape");
    await expect(page.locator(".record-actions-menu")).not.toHaveAttribute("open", "");
    await expect(summary).toBeFocused();
  }
});

test("Home exposes compact release, source, and contribution trust links", async ({ page }) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto("/");
    await expect(page.locator(".home-curated").first()).toBeVisible();
    const footer = page.locator("footer.home-footer:visible, footer.site-footer:visible");
    await expect(footer).toContainText("Free and open source. Not a government system.");
    await expect(footer).toContainText("Product release");
    await expect(footer).toContainText("Source data built");
    await expect(footer.getByRole("link", { name: "Sources" })).toBeVisible();
    await expect(footer.getByRole("link", { name: "Submit resource" })).toBeVisible();
    await expect(footer.getByRole("link", { name: "Report a problem" })).toBeVisible();
  }
});

test("record footer keeps navigation and attribution in a compact desktop layout", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page, "/#/record/mitre-attack/T1001");
  const footer = page.locator("footer.site-footer");
  await expect(footer).toContainText("Open source under the MIT license.");
  const links = footer.getByRole("navigation", { name: "Footer navigation" }).getByRole("link");
  await expect(links).toHaveCount(10);
  for (const name of ["Home", "Atlas", "Library", "Compare", "Resources", "Pulse", "Templates", "Guides", "Sources", "About"]) await expect(links.filter({ hasText: new RegExp("^" + name + "$") })).toHaveCount(1);
  // Compare one rendered frame, rather than positions separated by deferred content arrival.
  const [first, second] = await links.evaluateAll(elements => elements.slice(0, 2).map(element => {
    const bounds = element.getBoundingClientRect();
    return { y: bounds.y, height: bounds.height };
  }));
  expect(first.y).toBe(second.y);
  expect(first.height).toBeGreaterThanOrEqual(44);
  expect((await footer.boundingBox()).height).toBeLessThan(500);
  const attribution = footer.getByRole("link", { name: "Sources", exact: true });
  await attribution.press("Enter");
  await expect(page.getByRole("heading", { name: "Sources", level: 1 })).toBeVisible();
});

test("Resources presents governed labels instead of raw enums", async ({ page }) => {
  // A verified URL establishes a way to reach a dataset. It does not, by
  // itself, establish the status of that dataset or its publisher.
  const { resources } = JSON.parse(readFileSync("data/commons-resource-dataset.json", "utf8"));
  const datasets = resources.filter(row => row.resourceType === "dataset" && row.verificationMethod === "public_url"
    && !row.officialStatus);
  const dataset = datasets.find(row => row.id === "official-cisa-kev-catalog") ?? datasets[0];
  expect(dataset).toBeDefined();
  await open(page, `/#/resources/${dataset.id}`);
  await expect(page.locator(".resource-detail-brief").getByText("Dataset", { exact: true })).toBeVisible();
  const access = page.getByRole("heading", { name: "How to use or access", exact: true }).locator("..");
  await expect(access.getByText("Status", { exact: true })).toHaveCount(0);
  await expect(page.locator("main dd").filter({ hasText: /^current$/i })).toHaveCount(0);
  const maintenance = page.locator("details.resource-detail-maintenance");
  await maintenance.locator("summary").click();
  await expect(maintenance.getByText("Public URL", { exact: true })).toBeVisible();
  for (const rawEnum of ["dataset", "current", "public_url"]) {
    await expect(page.getByText(rawEnum, { exact: true })).toHaveCount(0);
  }

  // Preserve the positive status-label case where the publisher type is recorded.
  const documented = resources.find(row => row.officialStatus && resourceFieldLabel(row.officialStatus) !== row.officialStatus);
  expect(documented).toBeDefined();
  await open(page, `/#/resources/${documented.id}`);
  await expect(access.getByText(resourceFieldLabel(documented.officialStatus), { exact: true })).toBeVisible();
  await expect(access.getByText(documented.officialStatus, { exact: true })).toHaveCount(0);
});

test("Guide context hands governed tags to the Library", async ({ page }) => {
  await open(page, "/#/guides?pattern=cloud-and-shared-responsibility");
  const guideTags = page.getByRole("region", { name: /Related Library tags for Cloud and shared responsibility/i });
  const guideTag = guideTags.getByRole("link").first();
  await expect(guideTag).toBeVisible();
  await guideTag.click();
  await expect(page).toHaveURL(/#\/library\?tag=/);
});

test("tag discovery reaches governed catalogs and guides without duplicating record rows", async ({ page }) => {
  await open(page, "/#/library?tag=environment.cloud");
  const related = page.getByRole("region", { name: "Related content across Control Atlas" });
  await expect(related.getByRole("heading", { name: /Guides \(1\)/ })).toBeVisible();
  await expect(related.getByRole("link", { name: "Cloud and shared responsibility" })).toBeVisible();
  await expect(related.getByText(/Records \(/)).toHaveCount(0);

  await open(page, "/#/library?tag=framework.rmf");
  await expect(page.getByRole("region", { name: "Related content across Control Atlas" })
    .getByRole("link", { name: "SP 800-53 Rev. 5" })).toBeVisible();
});

test("Compare shows shared and differing governed tags at desktop and narrow widths", async ({ page }) => {
  test.setTimeout(120_000);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await open(page, "/#/compare/relationships?intent=frameworks&source=nist-800-53&target=csf-2&compareRun=true");
    // Secondary evidence stays inside the same explicit framework controls.
    const controls = page.locator("details.compare-secondary-controls");
    // Resizing/revisiting the same URL preserves the reader's open disclosure.
    if (!(await controls.evaluate(element => element.hasAttribute("open")))) await controls.locator(":scope > summary").click();
    await expect(controls).toHaveAttribute("open", "");
    await expect(page.getByText(/\d+ shared · \d+ only in SP 800-53 Rev\. 5 · \d+ only in NIST CSF 2\.0/)).toBeVisible();
    const trigger = page.getByRole("button", { name: /Related tags/ });
    if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
    const context = page.getByRole("region", { name: "Related tags" });
    await expect(context.getByRole("heading", { name: "Shared tags" })).toBeVisible();
    await expect(context.getByRole("heading", { name: "Only in SP 800-53 Rev. 5" })).toBeVisible();
    await expect(context.getByRole("heading", { name: "Only in NIST CSF 2.0" })).toBeVisible();
    await expect(context.getByRole("link", { name: "NIST" }).first()).toBeVisible();
    const overflow = await page.evaluate(() => ({
      documentWidth: globalThis.document.documentElement.scrollWidth,
      viewportWidth: globalThis.innerWidth,
    }));
    expect(overflow.documentWidth).toBeLessThanOrEqual(overflow.viewportWidth);
  }
});

test("Library shows the full modest related-content groups beyond their former preview", async ({ page }) => {
  await open(page, "/#/library?tag=organization.nist");
  const related = page.getByRole("region", { name: "Related content across Control Atlas" });
  for (const label of ["Catalogs", "Resources"]) {
    const heading = related.getByRole("heading", { name: new RegExp(`^${label} \\(`) });
    const total = Number((await heading.innerText()).match(/\((\d+)\)/)[1]);
    expect(total).toBeGreaterThan(8);
    const group = heading.locator("..");
    await expect(group.getByRole("link")).toHaveCount(total);
    await expect(group.getByRole("link").nth(8)).toBeVisible();
    await expect(group.getByRole("navigation")).toHaveCount(0);
  }
});

test("starter-document context preserves the selected document and preview", async ({ page }) => {
  await open(page, "/#/build/documents/security_plan_starter?framework=nist-800-53&baseline=LOW");
  expect(await page.evaluate(() => globalThis.scrollY)).toBeLessThanOrEqual(1);
  await expect(page.getByRole("heading", { name: "Templates", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Set up your file" })).toBeVisible();
  const context = page.getByRole("complementary", { name: "Current document" });
  await expect(context).toContainText("Security Plan Starter");
  await expect(page.getByRole("heading", { name: "Review and download" })).toBeVisible();
});

test("retired STIG Compare links recover to the published crosswalk", async ({ page }) => {
  await open(page, "/#/compare/stig-chain?chainCatalog=disa-stig");
  await expect(page).toHaveURL(/#\/compare$/);
  await expect(page.getByText(
    "This Compare link used a retired workflow. Start a published crosswalk here.",
    { exact: true },
  )).toBeVisible();
});

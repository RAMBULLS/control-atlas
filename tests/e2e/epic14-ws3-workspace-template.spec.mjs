import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import commonsDataset from "../../data/commons-resource-dataset.json" with { type: "json" };
import toolRegistry from "../../data/compliance-tool-registry.json" with { type: "json" };
import { mergeResourceMembership } from "../../src/shared/resource-membership.mjs";

import { attachPageDiagnostics, dismissOnboarding, gotoApp, roundCssPixels, waitForAppReady } from "./support.mjs";

function supplyChainMatchCount() {
  const root = existsSync(join(process.cwd(), "dist", "site", "data", "generated"))
    ? join(process.cwd(), "dist", "site", "data", "generated")
    : join(process.cwd(), "data", "generated");
  const manifest = JSON.parse(readFileSync(join(root, "library-search-index.json"), "utf8"));
  const fields = manifest.library_search_index.fields;
  const searchable = ["item_id", "title", "control_family", "source_name", "publisher_name", "official_text_preview"];
  return manifest.sharded_collection.shards.reduce((count, shard) => {
    const { columns } = JSON.parse(readFileSync(join(root, shard.path), "utf8")).library_search_index;
    return count + columns[0].filter((_, index) => {
      const text = searchable.map((field) => String(columns[fields.indexOf(field)][index] || "").toLowerCase()).join(" ");
      return text.includes("supply") && text.includes("chain");
    }).length;
  }, 0);
}

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
});

test("WS3 Library uses Template C browse, facets, and fully linked record rows", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await gotoApp(page, "/#/library");
  await waitForAppReady(page, { allowPartial: true });

  const workspace = page.locator('[data-page-template="workspace"]');
  await expect(workspace).toBeVisible();
  await expect(workspace.getByRole("heading", { name: "Library", level: 1 })).toBeVisible();
  await expect(workspace.locator(".library-directory")).toBeVisible();
  await expect(workspace.getByRole("list", { name: "Search results" })).toHaveCount(0);

  await page.getByRole("searchbox", { name: "Search by ID, title or technology" }).fill("3.1.1");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const options = workspace.locator("details.workspace-advanced-controls");
  await expect(options).not.toHaveAttribute("open", "");
  await expect(page.locator('[data-result-class="published-record"]').first()).toBeInViewport();
  await options.locator(":scope > summary").click();
  const rail = workspace.locator(".workspace-disclosed-facets");
  await expect(rail).toBeVisible();
  const facetControls = rail.locator('.workspace-facet-controls[data-facet-set="publication,kind,area,asset_class,domain,vendor_brand,program"]');
  await expect(facetControls).toBeVisible();
  await expect(
    facetControls.locator(":scope > .workspace-typeahead > span, :scope > .workspace-checkbox-facet > summary > .workspace-facet-group__label"),
  ).toHaveText(["Publication", "Content kind", "Area"]);
  const advanced = facetControls.locator('details[data-advanced-facet-set="publisher,technology,product,framework,organization,environment,connections"]');
  await expect(advanced).not.toHaveAttribute("open", "");
  await expect(advanced.getByText("Publisher", { exact: true })).toBeHidden();
  await advanced.locator("summary").click();
  await expect(advanced.getByText("Publisher", { exact: true })).toBeVisible();
  await expect(advanced.getByText("Has published connections", { exact: true })).toBeVisible();
  await expect(advanced).not.toContainText("No governed tags are available in this context.");
  const railStyle = await rail.evaluate((element) => ({
    position: element.ownerDocument.defaultView.getComputedStyle(element).position,
    width: Math.round(element.getBoundingClientRect().width),
  }));
  // VIII's full-width entrance/results replace the old permanent 280px rail.
  expect(railStyle.position).not.toBe("sticky");
  expect(railStyle.width).toBeGreaterThan(280);
  await expect(workspace.locator(".workspace-facet-rail")).toHaveCount(0);
  const filterTrigger = workspace.getByRole("button", { name: "Filters", exact: true });
  await expect(filterTrigger).toBeVisible();
  await filterTrigger.click();
  const filterDialog = page.getByRole("dialog", { name: "Library filters", exact: true });
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(filterDialog).toBeVisible();
  await filterDialog.getByRole("button", { name: "Close filters", exact: true }).click();
  await expect(filterDialog).toHaveCount(0);
  await expect(filterTrigger).toBeFocused();
  // Empty editorial areas are intentionally not selectable Library facets.
  await expect(workspace.getByRole("navigation", { name: "Library categories" }).getByRole("link")).toHaveCount(9);

  await expect(page.locator('[data-result-bar-order="count,sort,view,compare"]')).toBeVisible();
  const row = page.locator('[data-result-class="published-record"]').first();
  await expect(row).toBeVisible();
  await expect(row.getByRole("heading", { level: 3 })).toHaveText(/^NIST AC 3\.1\.1$/);
  const recordRows = page.locator('[data-result-class="published-record"]');
  await expect(row.locator(".bucket-tag")).toBeVisible();
  expect(await recordRows.count()).toBeGreaterThan(0);
  await expect(recordRows.locator(".bucket-tag")).toHaveCount(await recordRows.count());
  await expect(row.locator(".workspace-result-row__signals")).toBeVisible();
  await expect(row.locator(".workspace-result-row__link")).toHaveCount(1);
  const sizes = await row.evaluate((element) => ({
    row: element.getBoundingClientRect().width,
    link: element.querySelector(".workspace-result-row__link")?.getBoundingClientRect().width || 0,
  }));
  expect(sizes.link).toBeGreaterThan(sizes.row - 8);
  await expect(page.getByRole("button", { name: /Open record/i })).toHaveCount(0);
});

test("WS3 Library communicates visible, loaded, and total search scope", async ({ page }) => {
  const total = supplyChainMatchCount();
  expect(total, "query must exercise the 100-result relevance cap").toBeGreaterThan(100);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await gotoApp(page, "/#/library?q=supply%20chain");
  await waitForAppReady(page, { allowPartial: true });

  // The header names the way to the matches past the cap, so a reader who never
  // scrolls 100 rows still learns the list is not all of them.
  await expect(page.locator(".workspace-result-count")).toHaveText(
    `${total.toLocaleString("en-US")} matches · showing 25 of the 100 most relevant · narrow with filters to reach the rest`,
  );
  const rows = page.locator('[data-result-class="published-record"]');
  await expect(rows).toHaveCount(25);
  await page.getByRole("button", { name: "Show 25 more" }).click();
  await expect(rows).toHaveCount(50);
  await expect(page.locator(".workspace-result-count")).toHaveText(
    `${total.toLocaleString("en-US")} matches · showing 50 of the 100 most relevant · narrow with filters to reach the rest`,
  );

  const options = page.locator("details.workspace-advanced-controls");
  await expect(options).not.toHaveAttribute("open", "");
  await options.locator(":scope > summary").click();
  await page.getByRole("button", { name: "Map", exact: true }).click();
  const map = page.getByRole("region", { name: "Map of Library results" });
  await expect(map.getByRole("heading", { name: "75 of 100 loaded records mapped" })).toBeVisible();
  await expect(map).toContainText("Refine the query or filters to change this map.");
  await expect(map.locator('[data-map-node-id]')).toHaveCount(75);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("WS3 Resources shares Template C with real list, map, and comparison modes", async ({ page }) => {
  const resourceCount = mergeResourceMembership(commonsDataset.resources, toolRegistry).resources.length;
  expect(resourceCount).toBeGreaterThan(75);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await gotoApp(page, "/#/resources");
  await waitForAppReady(page, { allowPartial: true });

  const workspace = page.locator('[data-page-template="workspace"]');
  await expect(page.getByRole("main", { name: "Resources" })).toBeVisible();
  const heading = page.getByRole("heading", { name: "Resources", exact: true, level: 1 });
  await expect(heading).toHaveCount(1);
  await expect(heading).toBeVisible();
  const categories = workspace.getByRole('navigation', { name: 'Resource categories' });
  await expect(categories.getByRole('link')).toHaveText(['All resources','Tools','Communities','Portals & services','Training','Datasets','References & ecosystems']);
  await expect(categories.getByRole('link')).toHaveCount(7);
  await expect(categories.getByRole('link').first()).toHaveAttribute('aria-current', 'page');
  await expect(categories.locator('a svg')).toHaveCount(7);
  await expect(categories.locator('[role="img"]')).toHaveCount(0);
  await expect(workspace.locator('.workspace-advanced-controls')).not.toHaveAttribute('open', '');
  await expect(workspace.locator('.workspace-result-row--resource').first()).toBeVisible();
  await workspace.locator('.workspace-advanced-controls > summary').click();
  // #540 exposes every resource immediately and offers native category filters.
  await expect(workspace.locator('[data-browse-state="resources"]')).toHaveCount(0);
  const rail = workspace.getByRole("complementary", { name: "Resource filters" });
  await expect(rail).toBeVisible();
  await expect(rail.locator('[data-facet-set="collection,type,owner"]')).toBeVisible();
  const filterTrigger = workspace.getByRole("button", { name: "Filters", exact: true });
  await expect(filterTrigger).toBeVisible();
  await filterTrigger.click();
  const filterDialog = page.getByRole("dialog", { name: "Resource filters", exact: true });
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(filterDialog).toBeVisible();
  await filterDialog.getByRole("button", { name: "Close filters", exact: true }).click();
  await expect(filterDialog).toHaveCount(0);
  await expect(filterTrigger).toBeFocused();
  await expect(workspace.locator('.resource-sources-link')).toHaveAttribute('href', '#/sources');
  await expect(workspace.getByRole("heading", { name: "Contribute", level: 2 })).toBeVisible();
  await expect(workspace.locator(".page-header").getByRole("link", { name: "Submit resource" })).toHaveCount(0);
  await expect(categories).toBeVisible();
  const all = categories.getByRole('link', { name: 'All resources', exact: true });
  await expect(all).toHaveAttribute('aria-current', 'page');
  const category = categories.getByRole('link').nth(1);
  await category.click();
  await expect(category).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(/category=/);
  await all.click();
  await expect(all).toHaveAttribute('aria-current', 'page');
  await expect(page).not.toHaveURL(/category=/);
  await expect(page.locator('[data-result-bar-order="count,sort,view,compare"]')).toBeVisible();
  await expect(page.locator(".workspace-result-count")).toHaveText(`${resourceCount.toLocaleString("en-US")} results`);
  await expect(page.locator('[data-result-class="resource"]')).toHaveCount(resourceCount);
  const firstRow = page.locator('[data-result-class="resource"]').first();
  await expect(firstRow).toBeVisible();
  const tilePositions = await page.locator('.resource-catalog-grid [data-resource-id]').evaluateAll(rows => rows.map(row => ({
    id: row.getAttribute('data-resource-id'),
    top: row.getBoundingClientRect().top,
    identityTop: row.querySelector('.workspace-result-row__content').getBoundingClientRect().top,
  })));
  expect(tilePositions).toHaveLength(resourceCount);
  for (let index = 0; index + 1 < tilePositions.length; index += 2) {
    const [left, right] = tilePositions.slice(index, index + 2);
    expect(Math.abs(left.top - right.top), `adjacent resource tiles ${left.id} and ${right.id}`).toBeLessThanOrEqual(1);
    expect(Math.abs(left.identityTop - right.identityTop), `top-aligned identities ${left.id} and ${right.id}`).toBeLessThanOrEqual(1);
  }
  await expect(firstRow.locator(".resource-type-icon")).toBeVisible();
  await expect(firstRow.locator(".workspace-kind-tag")).toBeVisible();
  await expect(firstRow.getByRole("link")).toHaveCount(2);
  await expect(firstRow.locator("a.workspace-result-row__link")).toHaveAttribute("href", /^#\/resources\//);
  await expect(firstRow.locator("a.resource-open-link")).toHaveAttribute("href", /^https?:\/\//);
  await expect(firstRow.locator("a.resource-open-link")).toHaveAttribute("target", "_blank");
  await expect(firstRow.locator("a a")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Open resource/i })).toHaveCount(0);

  await workspace.getByRole("button", { name: "Map", exact: true }).click();
  const map = page.getByRole("region", { name: "Map of Resource results" });
  await expect(map).toBeVisible();
  await expect(map.getByRole("heading", { name: `75 of ${resourceCount.toLocaleString("en-US")} resources mapped` })).toBeVisible();
  await expect(map.locator('[data-map-node-id]')).toHaveCount(75);
  await expect(page.locator(".workspace-result-count")).toHaveText(`${resourceCount.toLocaleString("en-US")} results · mapping 75`);
  await workspace.getByRole("button", { name: "List", exact: true }).click();
  const compare = workspace.getByRole("button", { name: "Compare resources", exact: true });
  await expect(compare).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await compare.click();
  await expect(workspace.getByRole("region", { name: "Resource comparison selection" }).getByRole("button", { name: "Cancel comparison", exact: true })).toBeVisible();
  const selectors = page.getByRole("checkbox", { name: /^Select .* for comparison$/ });
  await selectors.nth(0).check();
  await selectors.nth(1).check();
  await expect(page.getByRole("heading", { name: "Selected resources", level: 2 })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("Resource comparison counts selections and cancel keeps the eMASS search", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, "/#/resources?q=eMASS");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  const results = page.locator('[data-result-class="resource"]');
  await expect(results.first()).toBeVisible();
  const resultCount = await results.count();
  const originalUrl = page.url();

  const form = page.locator("#app .workspace-search");
  const clear = await form.getByRole("button", { name: "Clear Resources search" }).boundingBox();
  const submit = await form.getByRole("button", { name: "Search", exact: true }).boundingBox();
  expect(roundCssPixels(clear.width)).toBeGreaterThanOrEqual(44);
  expect(await form.getByRole("button", { name: "Clear Resources search" }).evaluate(element => Number.parseFloat(globalThis.getComputedStyle(element).width))).toBeGreaterThanOrEqual(44);
  expect(clear.x + clear.width).toBeLessThanOrEqual(submit.x);

  await page.locator(".workspace-advanced-controls > summary").click();
  await page.getByRole("button", { name: "Compare resources", exact: true }).click();
  const tray = page.getByRole("region", { name: "Resource comparison selection" });
  await expect(tray.getByRole("status")).toHaveText("0 selected");
  const selectors = page.getByRole("checkbox", { name: /^Select .* for comparison$/ });
  await selectors.first().check();
  await expect(tray.getByRole("status")).toHaveText("1 selected");
  await expect(page.getByRole("heading", { name: "Selected resources", level: 2 })).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel comparison", exact: true }).click();
  await expect(tray).toBeHidden();
  await expect(selectors).toHaveCount(0);
  await expect(page).toHaveURL(originalUrl);
  await expect(results).toHaveCount(resultCount);
});

test("eMASS results distinguish restricted service access from the developer client", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, "/#/resources?q=eMASS");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);

  const resultsUrl = page.url();
  const service = page.locator('[data-resource-id="service-dcsa-nisp-emass"]');
  const tool = page.locator('[data-resource-id="tool-mitre-emass-client"]');
  await expect(service).toContainText("Restricted service");
  await expect(service).toContainText("Defense Counterintelligence and Security Agency");
  await expect(service).toContainText("training and an approved account");
  await expect(tool).toContainText("Open-source project");
  await expect(tool.getByText("Review access details", { exact: true })).toHaveCount(0);
  await expect(service.getByRole("link", { name: "Open NISP eMASS", exact: true })).toHaveAccessibleDescription(/training and an approved account/);

  const detail = service.getByRole("link", { name: "View details for NISP eMASS", exact: true });
  await expect(detail).toHaveAccessibleDescription(/training and an approved account/);
  await expect(detail).toHaveAttribute("href", /^#\/resources\/service-dcsa-nisp-emass/);
  await detail.click();
  const accessSummary = page.locator(".resource-detail-hero #resource-access-summary");
  await expect(accessSummary).toBeVisible();
  await expect(accessSummary.getByText("Access", { exact: true })).toBeVisible();
  await expect(accessSummary).toContainText("training and an approved account");
  await expect(page.getByRole("link", { name: "Open resource", exact: true })).toHaveAccessibleDescription(/training and an approved account/);
  expect(await accessSummary.evaluate(element => {
    const action = globalThis.document.querySelector(".resource-primary-link");
    return Boolean(action && element.compareDocumentPosition(action) & globalThis.Node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);
  await expect(page.locator(".resource-detail-side").getByText("Access", { exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(resultsUrl);
  await expect(service).toBeVisible();

  await page.locator(".workspace-advanced-controls > summary").click();
  await expect(page.locator(".workspace-advanced-controls")).toHaveAttribute("open", "");
  await page.getByRole("button", { name: "Map", exact: true }).click();
  const map = page.getByRole("region", { name: "Map of Resource results", exact: true });
  const serviceCollection = map.locator(".library-atlas-map__group").filter({ hasText: "Reciprocity and authorization reuse" });
  const toolCollection = map.locator(".library-atlas-map__group").filter({ hasText: "Implementation and assessment tools" });
  await expect(serviceCollection.locator('[data-map-node-id="service-dcsa-nisp-emass"]')).toBeVisible();
  await expect(toolCollection.locator('[data-map-node-id="tool-mitre-emass-client"]')).toBeVisible();

  await gotoApp(page, "/#/resources?q=MITRE+eMASS+client");
  await waitForAppReady(page, { allowPartial: true });
  await expect(page.locator('[data-result-class="resource"]').first()).toHaveAttribute("data-resource-id", "tool-mitre-emass-client");
});

test("WS3 Resource detail uses a knowledge-base reading sequence", async ({ page }) => {
  const resource = commonsDataset.resources.find((item) => item.id === "tool-grype-vulnerability-scanner");
  expect(resource).toBeDefined();
  // Publisher media is optional. Assert against the input dataset, never the
  // rendered section, so both a missing image and an invented section fail.
  const media = resource.media?.status === "available" ? resource.media.items : [];
  await page.setViewportSize({ width: 1440, height: 1000 });
  await gotoApp(page, "/#/resources/tool-grype-vulnerability-scanner");
  await waitForAppReady(page, { allowPartial: true });

  const article = page.locator("article.resource-detail-main");
  await expect(page.getByText("Open-source project", { exact: true })).toBeVisible();
  await expect(page.getByText("Publisher Anchore", { exact: true })).toBeVisible();
  const primary = page.getByRole("link", { name: "Open repository", exact: true });
  await expect(primary).toBeVisible();
  await expect(primary).toHaveAttribute("href", resource.canonicalUrl);
  expect(resource.canonicalUrl).toBe(resource.repositoryUrl);
  await expect(article.getByRole("heading", { level: 2 })).toHaveText([
    "What it is",
    "How to use or access",
    ...(media.length ? ["Screenshots"] : []),
    "Filed under",
  ]);
  await expect(page.getByRole("heading", { name: "Governed discovery tags" })).toHaveCount(0);
  const details = page.locator("details.resource-detail-maintenance");
  await expect(details).not.toHaveAttribute("open", "");
  await details.locator("summary").click();
  await expect(details.getByText("Verification method", { exact: true })).toBeVisible();
  const images = page.locator(".resource-detail-media img");
  await expect(images).toHaveCount(media.length);
  for (const [index, item] of media.entries()) {
    await expect(images.nth(index)).toHaveAttribute("src", item.url);
    await expect(images.nth(index)).toHaveAttribute("alt", item.alt);
    await expect(page.locator(".resource-detail-media figcaption").nth(index)).not.toContainText(/commit\s+[0-9a-f]/i);
  }
});

test("WS3 facets move to a modal sheet below the desktop breakpoint", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  for (const route of ["/#/library?q=AC-2", "/#/resources"]) {
    await gotoApp(page, route);
    await waitForAppReady(page, { allowPartial: true });
    await expect(page.locator(".workspace-facet-rail")).toBeHidden();
    if (route.startsWith("/#/resources")) await page.locator(".workspace-advanced-controls > summary").click();
    await page.getByRole("button", { name: "Filters" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    if (route.startsWith("/#/library")) {
      const facetControls = dialog.locator('.workspace-facet-controls[data-facet-set="publication,kind,area,asset_class,domain,vendor_brand,program"]');
      await expect(
        facetControls.locator(":scope > .workspace-typeahead > span, :scope > .workspace-checkbox-facet > summary > .workspace-facet-group__label"),
      ).toHaveText(["Publication", "Content kind", "Area"]);
      await expect(facetControls.locator("summary", { hasText: "Advanced filters" })).toBeVisible();
    }
    await page.getByRole("button", { name: "Close filters" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  }
});

test("WS3 compact Library rows preserve a readable vertical information hierarchy", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, "/#/library?q=AC-2");
  await waitForAppReady(page, { allowPartial: true });
  const row = page.locator(".workspace-result-row").first();
  const body = row.locator(".workspace-result-row__body");
  await expect(row.locator(".workspace-result-row__link")).toBeVisible();
  await expect(body.locator(".workspace-result-row__signals")).toBeVisible();
  const layout = await body.evaluate((element) => {
    const selectors = [
      ".workspace-result-row__meta",
      "h3",
      ".workspace-result-row__snippet",
      ".workspace-result-row__signals",
    ];
    const boxes = selectors.map((selector) => element.querySelector(selector)?.getBoundingClientRect());
    return {
      direction: element.ownerDocument.defaultView.getComputedStyle(element).flexDirection,
      overlaps: boxes.slice(1).some((box, index) => Boolean(
        box && boxes[index] && box.top < boxes[index].bottom - 1,
      )),
    };
  });
  expect(layout.direction).toBe("column");
  expect(layout.overlaps).toBe(false);
});

test("WS3 Library presents generated records with human identity at every governed width", async ({ page }) => {
  test.setTimeout(120_000);
  // The collaborator and mapping-contributor entries are retired helper records
  // (issue 279): the vendor's product components are what a search should show.
  const retiredIds = [
    "nist-zt:COLLABORATOR-APPGATE-835EC7F121",
    "nist-zt:MAPPING-CONTRIBUTOR-APPGATE-835EC7F121",
  ];
  const records = [
    {
      id: "nist-zt:PRODUCT-COMPONENT-APPGATE-APPGATE-HEADLESS-CLIENT-RESOURCE-PROTECTION-CL-E65DEBF0E8",
      primary: "Appgate Headless Client — Resource Protection – Cloud Workload Protection",
      type: "Product component",
    },
  ];

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    await gotoApp(page, "/#/library?q=Appgate");
    await waitForAppReady(page, { allowPartial: true });
    for (const retiredId of retiredIds) {
      await expect(page.locator(`[data-record-id="${retiredId}"]`), retiredId).toHaveCount(0);
    }
    for (const record of records) {
      const row = page.locator(`[data-record-id="${record.id}"]`);
      await expect(row).toBeVisible();
      await expect(row.getByRole("heading", { name: record.primary, level: 3 })).toBeVisible();
      await expect(row.locator(".workspace-result-row__meta")).toContainText(record.type);
      await expect(row.locator(".workspace-result-row__meta")).toContainText("NIST Zero Trust");
      await expect(row.locator(".workspace-result-row__meta")).not.toContainText("nist-zt");
      const link = row.locator(".workspace-result-row__link");
      await expect(link).toHaveAttribute(
        "aria-label",
        `Open ${record.primary}, ${record.type}, NIST Zero Trust`,
      );
      await expect(row.getByRole("heading", { level: 3 })).not.toContainText(/-[0-9A-F]{10}$/);
      await expect(link).not.toHaveAttribute("aria-label", /-[0-9A-F]{10}$/);
    }
    expect(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
      ),
      `${width}px Library overflow`,
    ).toBeLessThanOrEqual(1);
  }
});

test("WS3 global search and publication rows use the same generated identity contract", async ({ page }) => {
  test.setTimeout(120_000);
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });

    await gotoApp(page, "/#/library");
    await waitForAppReady(page, { allowPartial: true });
    await page.getByRole("button", { name: "Open search" }).click();
    const dialog = page.getByRole("dialog", { name: "Search Control Atlas" });
    const search = dialog.getByRole("searchbox", { name: "Search Control Atlas" });
    await search.fill("Appgate");
    const product = "Appgate Headless Client — Resource Protection – Cloud Workload Protection";
    const component = dialog.getByRole("link", {
      name: `Open ${product}, Product component, NIST Zero Trust`,
    });
    await expect(component).toBeVisible();
    await expect(component.getByRole("heading", { name: product, level: 3 })).toBeVisible();
    await expect(component).toContainText("Product component · NIST Zero Trust");
    // Retired helper entities are not search results.
    await expect(dialog.getByRole("link", { name: /Technology collaborator|Mapping workbook contributor/ })).toHaveCount(0);

    await gotoApp(page, "/#/library/publication/nist-zt?browseAll=true&q=Appgate");
    await waitForAppReady(page, { allowPartial: true });
    const row = page.getByRole("link", {
      name: `Open ${product}, Product component, NIST Zero Trust`,
    });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Appgate");
    await expect(row).toContainText("Product component · NIST Zero Trust");
    await expect(row).not.toContainText("PRODUCT-COMPONENT-APPGATE");
    await expect(page.getByRole("link", { name: /Technology collaborator|Mapping workbook contributor/ })).toHaveCount(0);
    expect(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
      ),
      `${width}px publication overflow`,
    ).toBeLessThanOrEqual(1);
  }
});

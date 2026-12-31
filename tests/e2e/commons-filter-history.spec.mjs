import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

import {
  dismissOnboarding,
  gotoApp,
  waitForAppReady,
} from "./support.mjs";

import { mergeResourceMembership } from "../../src/shared/resource-membership.mjs";

async function toolDirectory() {
  const directory = JSON.parse(await readFile(new URL("../../data/commons-resource-dataset.json", import.meta.url), "utf8"));
  const registry = JSON.parse(await readFile(new URL("../../data/compliance-tool-registry.json", import.meta.url), "utf8"));
  return mergeResourceMembership(directory.resources, registry).resources;
}

test("all directory actions and publisher destinations match the admitted entries", async ({ page }) => {
  const resources = await toolDirectory();
  await gotoApp(page, "/#/resources");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const cards = page.locator(".resource-catalog-grid [data-resource-id]");
  await expect(cards).toHaveCount(resources.length);
  const links = await cards.evaluateAll(rows => rows.map(row => ({
    id: row.getAttribute("data-resource-id"),
    local: row.querySelector('a[href^="#/resources/"]')?.getAttribute("href")?.split("?")[0],
    outbound: row.querySelector("a.resource-open-link")?.getAttribute("href"),
  })));
  const sortById = (a, b) => a.id.localeCompare(b.id);
  expect(links.sort(sortById)).toEqual(resources.map(resource => ({
    id: resource.id, local: "#/resources/" + resource.id, outbound: resource.canonicalUrl,
  })).sort(sortById));
});

test("each registered tool opens from filtered search and returns to its place", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const tools = (await toolDirectory()).filter(resource => resource.toolRegistry);
  const searches = new Map([
    ["disa-stig-viewer", "STIG Viewer"], ["disa-evaluate-stig", "Evaluate-STIG"],
    ["mitre-emass-client", "eMASS"], ["mitre-emasser", "eMASSer"],
    ["mitre-saf-cli", "SAF"], ["mitre-heimdall", "Heimdall"],
    ["stig-manager-client-modules", "STIG Manager"], ["vulnerator", "Vulnerator"],
    ["openscap", "OpenSCAP"], ["microsoft-powerstig", "PowerSTIG"],
    ["complianceascode-content", "ComplianceAsCode"],
  ]);
  const registry = JSON.parse(await readFile(new URL("../../data/compliance-tool-registry.json", import.meta.url), "utf8"));
  expect(tools.map(resource => resource.toolRegistry.toolId).sort()).toEqual(registry.tools.map(tool => tool.tool_id).sort());
  for (const resource of tools) {
    const tool = resource.toolRegistry;
    const query = searches.get(tool.toolId) || resource.name;
    await gotoApp(page, "/#/resources?resourceType=tool&q=" + encodeURIComponent(query));
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const origin = page.url();
    const detail = page.locator('[data-resource-id="' + resource.id + '"] a[href^="#/resources/"]');
    await expect(detail, query).toBeVisible();
    await detail.focus();
    // Return to a deliberate reading position, clear of the sticky header
    // and the eight-pixel focus margin at the bottom of the viewport.
    await detail.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
    const position = await page.evaluate(() => globalThis.scrollY);
    await detail.press("Enter");
    await waitForAppReady(page);
    await expect(page.getByRole("heading", { level: 1, name: resource.name, exact: true }), query).toBeVisible();
    await expect(page.locator('main a[href="' + resource.canonicalUrl + '"]').first(), query).toBeVisible();
    const actions = page.locator(".resource-detail-actions a");
    const utilities = page.getByRole("navigation", { name: "Resource detail actions" });
    await expect(utilities.getByRole("button", { name: "Copy link" })).toBeVisible();
    await expect(utilities.getByRole("link", { name: "Report a problem" })).toBeVisible();
    expect((await utilities.boundingBox()).y).toBeGreaterThan((await actions.first().boundingBox()).y);
    const urls = await actions.evaluateAll(links => links.map(a => a.getAttribute("href")));
    expect(new Set(urls).size, resource.id).toBe(urls.length);
    if (tool.status === "access_restricted") {
      const access = page.locator("#resource-access-summary");
      await expect(access).toContainText(tool.accessRequirements[0]);
      expect((await access.boundingBox()).y).toBeLessThan((await actions.first().boundingBox()).y);
    }
    for (const fact of [...tool.supportedInputs, ...tool.supportedOutputs, ...tool.limitations, ...tool.accessRequirements]) {
      await expect(page.locator("main"), query).toContainText(fact);
    }
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth), query).toBeLessThanOrEqual(1);
    if (tool.toolId === "disa-evaluate-stig" || tool.toolId === "mitre-saf-cli") {
      await page.screenshot({ path: test.info().outputPath(tool.toolId + "-390.png") });
    }
    await page.goBack();
    await expect(page).toHaveURL(origin);
    await expect(page.getByRole("searchbox", { name: "Find resources" })).toHaveValue(query);
    await expect(detail, query).toBeFocused();
    await expect.poll(() => page.evaluate(y => Math.abs(globalThis.scrollY - y), position), { message: query }).toBeLessThanOrEqual(3);
  }
});

test("data feeds open the right Atlas edition before the publisher file, and legacy templates name their formats", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const resources = await toolDirectory();
  for (const [id, catalog] of [
    ["dataset-mitre-attack-json", "mitre-attack"], ["dataset-mitre-d3fend-json", "mitre-d3fend"],
    ["tool-disa-stig-viewer", "disa-stig"], ["tool-disa-scap-compliance-checker", "disa-stig"],
  ]) {
    await gotoApp(page, "/#/resources/" + id);
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const links = page.locator(".resource-detail-actions a");
    await expect(links.first()).toHaveAttribute("href", "#/library/publication/" + catalog);
    await expect(links.nth(1)).toHaveAttribute("href", resources.find(row => row.id === id).canonicalUrl);
    if (id.startsWith("dataset-")) {
      await expect(links.nth(1)).toHaveAccessibleName("Open publisher JSON");
      await expect(page.locator(".resource-detail-hero")).toContainText("indexed edition");
    } else {
      await expect(links.nth(1)).toHaveAccessibleName(id === "tool-disa-stig-viewer" ? "Open DISA tools" : "Open DISA SCAP page");
    }
    await links.first().press("Enter");
    await waitForAppReady(page);
    await expect(page).toHaveURL(new RegExp("#/library/publication/" + catalog + "$"));
    await page.goBack();
    await expect(links.first()).toBeFocused();
  }
  for (const [id, format] of [["template-fedramp-ssp-rev5", "DOCX"], ["template-fedramp-poam-rev5", "XLSX"]]) {
    await gotoApp(page, "/#/resources/" + id);
    await waitForAppReady(page);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Legacy");
    await expect(page.locator(".resource-detail-hero")).toContainText("Historical resource");
    await expect(page.locator(".resource-detail-hero .badge").filter({ hasText: /^Historical$/i })).toHaveCount(0);
    await expect(page.locator("main dd").filter({ hasText: /^Current$/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Download " + format, exact: true })).toHaveAttribute("href", resources.find(row => row.id === id).canonicalUrl);
  }
});

test("OpenSCAP and Workbench compare their own repository facts", async ({ page }) => {
  const resources = await toolDirectory();
  const pair = ["tool-openscap", "tool-openscap-workbench"].map(id => resources.find(entry => entry.id === id));
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, "/#/resources?compareResources=true&selectedResources=" + pair.map(entry => entry.id).join(","));
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const table = page.locator(".resource-comparison table");
  await expect(table).toBeVisible();
  for (const [column, resource] of pair.entries()) {
    const cell = name => table.getByRole("rowheader", { name, exact: true }).locator("..").getByRole("cell").nth(column);
    const evidence = resource.repositoryEvidence;
    await expect(table.getByRole("columnheader").nth(column + 1)).toHaveText(resource.name);
    if (evidence.release.status === "published") await expect(cell("Recorded release")).toContainText(evidence.release.version);
    if (evidence.facts.license && evidence.facts.license !== "NOASSERTION") await expect(cell("License")).toHaveText(evidence.facts.license);
    if (evidence.facts.archived) await expect(cell("Maintenance")).toHaveText("Archived");
    else if (evidence.facts.lastPushedAt) await expect(cell("Maintenance").locator("time")).toHaveAttribute("datetime", evidence.facts.lastPushedAt);
  }
  await expect.poll(() => page.locator("html").evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});

test("tool comparisons keep recorded releases apart from inputs, outputs and access", async ({ page }) => {
  const tools = (await toolDirectory()).filter(resource => ["tool-mitre-saf-cli", "tool-mitre-heimdall"].includes(resource.id));
  expect(tools).toHaveLength(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, "/#/resources?compareResources=true&selectedResources=" + tools.map(resource => resource.id).join(","));
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const table = page.locator(".resource-comparison table");
  await expect(table).toBeVisible();
  await table.evaluate(element => element.scrollIntoView({ block: "start", behavior: "instant" }));
  await page.evaluate(() => globalThis.scrollBy(0, -140));
  await page.screenshot({ path: test.info().outputPath("tool-comparison-390.png") });
  for (const [column, resource] of tools.entries()) {
    const cell = name => table.getByRole("rowheader", { name, exact: true }).locator("..").getByRole("cell").nth(column);
    await expect(table.getByRole("columnheader").nth(column + 1)).toHaveText(resource.name);
    if (resource.currentVersion) {
      await expect(cell("Recorded release")).toContainText(resource.currentVersion);
      if (resource.lastReleaseAt) await expect(cell("Recorded release").locator("time")).toHaveAttribute("datetime", resource.lastReleaseAt);
      else await expect(cell("Recorded release").locator("time")).toHaveCount(0);
    } else {
      await expect(cell("Recorded release").locator("time")).toHaveCount(0);
      await expect(table).not.toContainText("Repository current on");
    }
    await expect(cell("Tool information retrieved").locator("time")).toHaveAttribute("datetime", resource.toolRegistry.retrievedOn);
    for (const [name, values] of [["Inputs", resource.toolRegistry.supportedInputs], ["Outputs", resource.toolRegistry.supportedOutputs],
      ["Tool limitations", resource.toolRegistry.limitations], ["Access", resource.toolRegistry.accessRequirements]]) {
      for (const value of values) await expect(cell(name)).toContainText(value);
    }
  }
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(1);
    const frame = page.locator(".resource-comparison__scroll");
    expect(await frame.evaluate(element => element.scrollWidth - element.clientWidth), String(width)).toBeLessThanOrEqual(1);
  }
});

test("resource selection instructions track the visible comparison and preserve filters", async ({ page }) => {
  await gotoApp(page, "/#/resources?q=STIG&collection=dod-cybersecurity-portals&showAll=true");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await page.locator(".workspace-advanced-controls > summary").click();
  await page.getByRole("button", { name: "Compare resources" }).click();
  const viewer = page.getByRole("checkbox", { name: /Select Official DISA STIG Viewer/ });
  const scanner = page.getByRole("checkbox", { name: /Select DISA SCAP Compliance Checker/ });
  const tray = page.getByRole("region", { name: "Resource comparison selection" });
  await expect(tray).toContainText("Select at least two");
  await viewer.check();
  await expect(viewer).toBeChecked();
  await expect(tray).toContainText("Select one more");
  await scanner.check();
  await expect(scanner).toBeChecked();
  await expect(tray).not.toContainText("Select at least two");
  await tray.getByRole("button", { name: "View comparison" }).click();
  await expect(page.getByRole("heading", { name: "Selected resources" })).toBeFocused();
  await expect(page.getByRole("row", { name: /Purpose/ }).getByRole("cell")).toHaveCount(2);
  await scanner.uncheck();
  await expect(scanner).not.toBeChecked();
  await expect(tray).toContainText("Select one more");
  await page.getByRole("button", { name: "Cancel comparison" }).click();
  await expect(tray).toHaveCount(0);
  await expect(page).toHaveURL(/q=STIG/);
  await expect(page).toHaveURL(/collection=dod-cybersecurity-portals/);
});

test("Resources filters resync after browser Back", async ({ page }) => {
  const owner = "National Institute of Standards and Technology";
  await gotoApp(page, `/#/resources?owner=${encodeURIComponent(owner)}`);
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await page.locator(".workspace-advanced-controls > summary").click();
  const ownerFilter = page.getByRole("combobox", { name: "Owner" });
  await expect(ownerFilter).toHaveValue(owner);
  await ownerFilter.fill("");
  await ownerFilter.press("Tab");
  await expect(page).not.toHaveURL(/owner=/);
  await page.goBack();

  await expect(page).toHaveURL(/owner=National(?:%20|\+)Institute/);
  await expect(ownerFilter).toHaveValue(owner);
});

test("Resource detail has one return action and preserves the Resources workspace", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const owner = "Cybersecurity and Infrastructure Security Agency";
  const workspacePath =
    `/#/resources?q=ScubaGear&resourceType=tool` +
    `&collection=cloud-devsecops-software-factories&owner=${encodeURIComponent(owner)}` +
    "&sort=name&showAll=true&viewMode=map";

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    await gotoApp(page, workspacePath);
    await waitForAppReady(page);
    await dismissOnboarding(page);

    await page.locator('[data-map-node-id="tool-cisa-scubagear"]').click();
    await waitForAppReady(page);
    await expect(page.getByRole("heading", { name: "CISA ScubaGear", level: 1 })).toBeVisible();
    await expect(page).toHaveURL(/\/resources\/tool-cisa-scubagear\?.*viewMode=map/);
    await page.reload();
    await waitForAppReady(page);

    const returnLink = page.getByRole("link", { name: "Back to resources", exact: true });
    await expect(returnLink).toHaveCount(1);
    await expect(page.locator(".orbital-context-scope")).toHaveCount(0);
    await expect(
      page.getByRole("navigation", { name: "Resource detail actions" })
        .getByRole("link", { name: /back/i }),
    ).toHaveCount(0);
    const target = await returnLink.boundingBox();
    expect(target).not.toBeNull();
    if (width <= 390) expect(target.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() =>
        globalThis.document.documentElement.scrollWidth -
        globalThis.document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);

    await returnLink.click();
    await waitForAppReady(page);
    const resourceSearch = page.getByRole("searchbox", { name: "Find resources" });
    await expect(resourceSearch).toBeVisible();
    await expect(resourceSearch).toHaveValue("ScubaGear");
    await page.locator(".workspace-advanced-controls > summary").click();
    await expect(page.getByRole("button", { name: "Map" })).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/collection=cloud-devsecops-software-factories/);
    await expect(page).toHaveURL(/resourceType=tool/);
    await expect(page).toHaveURL(/owner=Cybersecurity(?:%20|\+)and(?:%20|\+)Infrastructure/);
    await expect(page.locator('[data-map-node-id="tool-cisa-scubagear"]')).toBeVisible();

    await page.goBack();
    await waitForAppReady(page);
    await expect(page.getByRole("heading", { name: "CISA ScubaGear", level: 1 })).toBeVisible();
    await page.goForward();
    await waitForAppReady(page);
    await expect(page.getByRole("searchbox", { name: "Find resources" })).toBeVisible();
    await page.locator(".workspace-advanced-controls > summary").click();
    await expect(page.getByRole("button", { name: "Map" })).toHaveAttribute("aria-pressed", "true");
  }
});

test("Resource maintenance dates are semantic, consistent, and compact", async ({ page }) => {
  test.setTimeout(120_000);

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    await gotoApp(page, "/#/resources/tool-cisa-scubagear");
    await waitForAppReady(page);
    await dismissOnboarding(page);

    const maintenance = page.locator("details.resource-detail-maintenance");
    await maintenance.getByText("Source & maintenance details", { exact: true }).click();
    const dates = maintenance.locator("time[datetime]");
    expect(await dates.count()).toBeGreaterThan(0);
    for (let index = 0; index < await dates.count(); index += 1) {
      const date = dates.nth(index);
      await expect(date).toHaveText(/^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
      expect(await date.getAttribute("datetime")).toBeTruthy();
    }
    expect(
      await page.evaluate(() =>
        globalThis.document.documentElement.scrollWidth -
        globalThis.document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
  }

  await gotoApp(page, "/#/resources/training-cdse");
  await waitForAppReady(page);
  await expect(page.getByRole("heading", { name: "CDSE cybersecurity training", level: 1 })).toBeVisible();
  const maintenance = page.locator("details.resource-detail-maintenance");
  // A manually reviewed resource has no repository activity, and the panel
  // omits absent facts rather than printing a placeholder for each one. The
  // viewport loop above already exercises opening this disclosure.
  await expect(
    maintenance.locator("dt", { hasText: "Last repository push" }),
  ).toHaveCount(0);
  const { resources } = JSON.parse(await readFile("data/commons-resource-dataset.json", "utf8"));
  const matches = resources.filter(entry => entry.id === "training-cdse");
  expect(matches).toHaveLength(1);
  const formatter = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });
  for (const [label, iso] of [["Last checked", matches[0].lastCheckedAt], ["Next review", matches[0].nextCheckAt]]) {
    const term = maintenance.locator("dt", { hasText: new RegExp("^" + label + "$") });
    await expect(term).toHaveCount(1);
    const time = term.locator("..").locator("dd time");
    await expect(time).toHaveAttribute("datetime", iso);
    await expect(time).toHaveText(formatter.format(new Date(iso + "T00:00:00Z")));
  }
});


test("an additional resource selection and removal preserve the Viewer and SCAP pair", async ({ page }) => {
  await page.goto('/#/resources?q=STIG&collection=dod-cybersecurity-portals&showAll=true');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const options = page.locator('details.workspace-advanced-controls');
  if (!(await options.evaluate(element => element.hasAttribute('open')))) await options.locator(':scope > summary').click();
  await page.getByRole('button', { name: 'Compare resources', exact: true }).click();
  const viewer = page.getByRole('checkbox', { name: /Select Official DISA STIG Viewer/ });
  const scanner = page.getByRole('checkbox', { name: /Select DISA SCAP Compliance Checker/ });
  await viewer.check();
  await scanner.check();
  const extra = page.locator('.workspace-result-select input[type="checkbox"]:not(:checked)').first();
  const extraLabel = await extra.getAttribute('aria-label');
  expect(extraLabel).toMatch(/^Select .+ for comparison$/);
  await extra.check();
  const tray = page.getByRole('region', { name: 'Resource comparison selection', exact: true });
  await expect(tray).toContainText('3 selected');
  await tray.getByRole('button', { name: 'View comparison', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Selected resources', exact: true })).toBeFocused();
  await expect(page.getByRole('row', { name: /Purpose/ }).getByRole('cell')).toHaveCount(3);
  const selectedExtra = page.getByRole('checkbox', { name: extraLabel, exact: true });
  await selectedExtra.uncheck();
  await expect(selectedExtra).not.toBeChecked();
  await expect(tray).toContainText('2 selected');
  await expect(viewer).toBeChecked();
  await expect(scanner).toBeChecked();
  await expect(page.getByRole('row', { name: /Purpose/ }).getByRole('cell')).toHaveCount(2);
  await tray.getByRole('button', { name: 'Cancel comparison', exact: true }).click();
  await expect(tray).toHaveCount(0);
  await expect(page).toHaveURL(/q=STIG/);
  await expect(page).toHaveURL(/collection=dod-cybersecurity-portals/);
});

import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

import {
  dismissOnboarding,
  gotoApp,
  waitForAppReady,
} from "./support.mjs";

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
    maintenance.locator("dt", { hasText: "Last repository activity" }),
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

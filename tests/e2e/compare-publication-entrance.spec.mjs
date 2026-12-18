import { expect, test } from "@playwright/test";
import { dismissOnboarding, gotoApp, waitForAppReady } from "./support.mjs";

for (const width of [390, 1058, 1280]) {
  test(`unscoped Compare opens a supported whole-publication pair at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : width === 390 ? 844 : 901 });
    await gotoApp(page, "/#/compare");
    await waitForAppReady(page);
    await dismissOnboarding(page);
    await expect(page).toHaveURL(/#\/compare/);
    await expect(page.getByLabel("From", { exact: true })).toHaveValue("nist-800-171");
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("nist-800-53");
    const first = page.locator(".compare-results-table tbody tr").first();
    await expect(first).toBeInViewport();
    await expect(first.locator('td[data-label="From"] a').first()).toBeInViewport({ ratio: 1 });
    const position = await first.evaluate(row => ({ top: row.getBoundingClientRect().top, viewport: globalThis.innerHeight }));
    expect(position.top).toBeLessThan(position.viewport - 120);
    const tools = page.locator("details.compare-secondary-controls");
    await expect(tools).not.toHaveAttribute("open", "");
    await expect(page.getByLabel("Search results by ID or title")).toBeHidden();
    const padding = await page.getByLabel("From", { exact: true }).evaluate(field => Number.parseFloat(globalThis.getComputedStyle(field).paddingLeft));
    expect(padding).toBeGreaterThanOrEqual(12);
    await tools.locator(":scope > summary").press("Enter");
    await expect(page.getByLabel("Search results by ID or title")).toBeVisible();
    await expect(page.getByRole("button", { name: "CSV", exact: true })).toBeVisible();
    await tools.locator(":scope > summary").press("Enter");
    await expect(tools).not.toHaveAttribute("open", "");
    await expect(page.getByRole("button", { name: "Swap frameworks" })).toBeVisible();
    await page.locator(".compare-other-outcomes > summary").click();
    await expect(page.getByRole("tab", { name: /Specific item/ })).toBeVisible();
  });
}

test("an incoming publication pair wins over the default", async ({ page }) => {
  await gotoApp(page, "/#/compare/relationships?source=disa-cci&target=nist-800-53&intent=frameworks&compareRun=true");
  await waitForAppReady(page);
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("disa-cci");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("nist-800-53");
});

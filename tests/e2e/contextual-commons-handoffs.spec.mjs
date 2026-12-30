import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { gotoApp, waitForAppReady, dismissOnboarding } from "./support.mjs";
for (const width of [390, 1440])
  test(`contextual STIG resources remain visible and return to their origin at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await gotoApp(page, "/#/library/publication/disa-stig");
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const module = page.getByRole("complementary", { name: "Related resources", exact: true });
    await expect(module).toBeVisible();
    await expect(module.locator('[data-context-resource-id="tool-disa-stig-viewer"]')).toBeVisible();
    await expect(module.locator('[data-context-resource-id="tool-disa-scap-compliance-checker"]')).toBeVisible();
    const link = module.locator('a[href^="#/resources/tool-disa-stig-viewer?"]');
    await link.scrollIntoViewIfNeeded();
    await link.click();
    await waitForAppReady(page);
    await expect(page.locator("h1")).toContainText("STIG Viewer");
    await page.goBack();
    await waitForAppReady(page);
    await expect(page).toHaveURL(/#\/library\/publication\/disa-stig$/);
    await expect(link).toBeFocused();
    await expect(module.locator("details")).toHaveCount(0);
  });
test("Atlas focused control offers the same independent community without adding a graph claim", async ({ page }) => {
  await gotoApp(page, "/#/atlas/nist-800-53:AC-2");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const module = page.getByRole("complementary", { name: "Related resources", exact: true });
  await expect(module).toBeVisible();
  const community = module.locator('[data-context-resource-id="community-reddit-nistcontrols"]');
  await expect(community).toContainText("Independent community");
  await expect(module).not.toContainText("Suggestions from recorded coverage");
  await expect(community.locator('a[href^="#/resources/"]')).toHaveAttribute("href", "#/resources/community-reddit-nistcontrols?context=nist-800-53");
});
test("record reading and additional resources keep the same explicit coverage scope", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, "/#/record/disa-stig/V-205646");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const main = page.locator("article.record-template-main");
  await expect(main.locator('[data-source-field="check_text"]')).toBeVisible();
  await expect(main.locator('[data-source-field="fix_text"]')).toBeVisible();
  await expect(page.getByRole("region", { name: "Page context", exact: true })).toHaveCount(0);
  await expect(page.locator(".record-title-block .record-discovery-tags")).toHaveCount(0);
  await expect(page.locator(".record-title-actions > a")).toHaveCount(1);
  const module = page.getByRole("complementary", { name: "Related resources", exact: true });
  await expect(module).toBeVisible();
  const more = module.getByRole("link", { name: "More resources for STIG", exact: true });
  await more.click();
  await waitForAppReady(page);
  await expect(page).toHaveURL(/context=disa-stig/);
  await expect(page.locator('[data-resource-id="tool-disa-stig-viewer"]')).toBeVisible();
  await expect(page.locator('[data-resource-id="tool-disa-scap-compliance-checker"]')).toBeVisible();
  await page.goBack();
  await waitForAppReady(page);
  await expect(more).toBeFocused();
});

for (const width of [390, 1440]) {
  test(`reader puts publication and check information before compact resources at ${width}px`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 930 });
    for (const [path, id] of [["nist-800-53/AC-2", "control"], ["disa-stig/V-205646", "finding"]]) {
      await page.goto("about:blank");
      await gotoApp(page, "/#/record/" + path);
      await waitForAppReady(page);
      await dismissOnboarding(page);
      await expect(page.locator("h1")).toBeInViewport();
      const rail = page.locator(".record-template-sidebar");
      const resources = rail.getByRole("complementary", { name: "Related resources" });
      await expect(resources.locator("[data-context-resource-id]")).toHaveCount(2);
      await expect(rail.locator(":scope > details[open]")).toHaveCount(width > 900 ? 1 : 0);
      const publication = rail.locator('[data-rail-section="in-this-publication"]');
      const about = rail.locator('[data-rail-section="about-this-record"]');
      await expect(about).not.toHaveAttribute("open", "");
      await expect(rail.locator('[data-rail-section="explore-related"]')).not.toHaveAttribute("open", "");
      await page.evaluate(() => globalThis.document.fonts.ready);
      expect((await publication.boundingBox()).y).toBeLessThan((await resources.boundingBox()).y);
      if (id === "finding") {
        await expect(rail.locator("#section-overview")).toContainText("Severity");
        await expect(resources).toContainText("checklists manually");
        await expect(resources).toContainText("automated checks on supported platforms");
      }
      if (id === "control") {
        await expect(resources.locator("[data-context-resource-id]").first()).toHaveAttribute("data-context-resource-id", "tool-compliance-as-code");
      }
      const audit = await new AxeBuilder({ page }).include(".record-template-sidebar").withRules(["color-contrast", "link-name"]).analyze();
      expect(audit.violations.map(rule => [rule.id, rule.nodes.map(node => node.failureSummary)])).toEqual([]);
      for (const link of await resources.getByRole("link").all()) {
        expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(43.5);
        await expect(link).toHaveAccessibleName(/.+/);
      }
      // Bound the amount of ancillary copy on first read. Opening secondary
      // details or increasing text size must still allow normal document scroll.
      const railHeight = (await rail.boundingBox()).height;
      expect(railHeight).toBeLessThan(id === "control" ? 800 : 1050);
      await page.screenshot({ path: test.info().outputPath(`${id}-${width}.png`) });
      await rail.screenshot({ path: test.info().outputPath(`${id}-rail-${width}.png`) });
      await about.locator(":scope > summary").press("Enter");
      await expect(about.locator("dl").first()).toBeVisible();
      await page.evaluate(() => { globalThis.document.documentElement.style.fontSize = "200%"; });
      await expect.poll(() => rail.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      await expect.poll(() => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(1);
      await page.evaluate(() => { globalThis.document.documentElement.style.fontSize = ""; });
    }
  });
}

for (const [task, route, control] of [
  ["resource link", "/#/resources/tool-disa-stig-viewer", "Copy link"],
  ["source ID", "/#/sources?source=nist-800-53", "Copy source ID nist-800-53"],
  ["published snippet", "/#/record/disa-stig/V-256609", "Copy"],
]) {
  test("clipboard denial preserves a manual fallback for the " + task, async ({ page }) => {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true, value: { writeText: async () => { throw new Error("denied"); } },
      });
      globalThis.document.execCommand = () => false;
    });
    await gotoApp(page, route);
    await waitForAppReady(page);
    await dismissOnboarding(page);
    if (task === "source ID") await page.locator("details.source-inspector-provenance > summary").click();
    const button = page.getByRole("button", { name: control, exact: true }).first();
    await button.click();
    await expect(page.getByText(/Could not copy/).first()).toBeVisible();
    await expect(button).not.toHaveText(/copied/i);
    expect(errors).toEqual([]);
  });
}

for (const width of [320, 390, 1440]) {
  test("resource details keep the tool and its evidence in the reading area at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1440 ? 930 : 844 });
    await gotoApp(page, "/#/resources/tool-disa-stig-viewer");
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const shell = page.locator(".resource-detail-shell");
    await expect(shell.getByRole("heading", { level: 1 })).toContainText("STIG Viewer");
    await page.evaluate(() => globalThis.document.fonts.ready);
    await page.screenshot({ path: test.info().outputPath("resource-" + width + ".png") });
    expect((await shell.boundingBox()).x).toBeGreaterThanOrEqual(12);
    await expect(shell.locator(".resource-detail-summary")).toContainText(".cklb");
    await expect(shell.locator(".resource-detail-summary")).not.toContainText(String.fromCharCode(96));
    await expect(shell.locator("#tool-compatibility")).toContainText("Limitations");
    await expect(shell.locator("#tool-compatibility")).toContainText("Tool information retrieved");
    expect(await shell.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    const firstList = shell.locator("#tool-compatibility ul").first();
    expect(await firstList.evaluate(list => list.firstElementChild.getBoundingClientRect().left - list.getBoundingClientRect().left)).toBeGreaterThanOrEqual(12);
    const jump = shell.locator(".resource-detail-toc").getByText("Tool compatibility", { exact: true });
    await jump.press("Enter");
    await expect(shell.locator("#tool-compatibility")).toBeInViewport();
  });
}

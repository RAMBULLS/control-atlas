import { expect, test } from "@playwright/test";
import { dismissOnboarding, gotoApp, waitForAppReady } from "./support.mjs";

for (const width of [390, 930, 1440]) test(`Library entrance stays usable at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await gotoApp(page, "/#/library");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const constellation = page.getByRole("region", { name: "Explore Library terms" });
  // The named section is a region through its accessible label.
  await expect(constellation).toBeVisible();
  const stars = page.locator(".library-star");
  const boxes = await stars.evaluateAll((nodes) => nodes.map((node) => {
    const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, height: r.height };
  }));
  for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    expect(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y).toBeTruthy();
  }
  const firstStar = stars.first();
  const starId = await firstStar.getAttribute("id");
  const exactStar = page.locator(`[id="${starId}"]`);
  await firstStar.press("Enter");
  await waitForAppReady(page);
  await page.goBack();
  await waitForAppReady(page);
  await expect(exactStar).toBeFocused();
  await expect(exactStar).toBeInViewport();
  const search = page.locator(".workspace-search input[type=search]");
  await search.fill("MySQL");
  await expect(constellation).toHaveCount(0);
  await search.fill("");
  await expect(constellation).toBeVisible();
  const directory = page.getByRole("navigation", { name: "Publications", exact: true });
  const origin = directory.locator("a").last();
  await origin.scrollIntoViewIfNeeded();
  const href = await origin.getAttribute("href");
  await origin.click();
  await waitForAppReady(page);
  await page.goBack();
  await waitForAppReady(page);
  await expect(directory.locator(`a[href="${href}"]`)).toBeFocused();
});

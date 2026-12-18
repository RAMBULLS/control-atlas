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

test('References and search keep CPG and FISMA destinations truthful and directly accessible', async ({ page }) => {
  await gotoApp(page, '/#/library?collection=references');
  await waitForAppReady(page);
  const cisa = page.locator('a[href="https://www.cisa.gov/cross-sector-cybersecurity-performance-goals"]');
  await expect(cisa).toContainText('CISA');
  await expect(cisa).toContainText('Publisher website');
  const search = page.locator('.workspace-search input[type=search]');
  await search.fill('CISA CPG');
  await search.press('Enter');
  await expect(cisa).toBeVisible();
  await gotoApp(page, '/#/library?q=CISA+CPG');
  await waitForAppReady(page);
  await expect(page.getByRole('navigation', { name: 'Matching references' }).locator('a')).toHaveAttribute('href', 'https://www.cisa.gov/cross-sector-cybersecurity-performance-goals');
  await gotoApp(page, '/#/library?q=FISMA');
  await waitForAppReady(page);
  const matches = page.getByRole('navigation', { name: 'Matching publications' });
  await expect(matches.locator('a[href*="/publication/fips-199"]')).toBeVisible();
  await expect(matches.locator('a[href*="/publication/nist-800-53b"]')).toBeVisible();
  await expect(page.locator('a[href*="/publication/fisma-reference"], a[href*="/record/cisa-cpg/"]')).toHaveCount(0);
});

test('phone directory entries remain distinct full-width links with complete accessible names',async({page})=>{
 await page.setViewportSize({width:390,height:844});await gotoApp(page,'/#/library');await waitForAppReady(page);await dismissOnboarding(page);
 const srg=page.locator('[data-publication-card="disa-srg"]'), cci=page.locator('[data-publication-card="disa-cci"]');
 const boxes=await Promise.all([srg.boundingBox(),cci.boundingBox()]);
 expect(boxes[1].y).toBeGreaterThanOrEqual(boxes[0].y+boxes[0].height);
 expect(boxes[0].width).toBeGreaterThan(300);
 const cover=page.locator('[data-publication-card="disa-stig"]');
 await expect(cover).toHaveAccessibleName('DISA STIG');
 await expect(cover).toHaveAttribute('title','DISA Public STIG Library');
 await expect(page.locator('.workspace-search input')).toHaveAttribute('placeholder','ID, title or technology');
});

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


async function openMotionEntrance(page, reducedMotion = "no-preference") {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion });
  await page.clock.install();
  await gotoApp(page, "/#/library");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const field = page.getByRole("region", { name: "Explore Library terms" });
  await expect(field.locator(".library-star").first()).toBeVisible();
  return field;
}

async function entranceTargets(field) {
  return field.locator(".library-star").evaluateAll(links => links.map(link => ({
    id: link.id,
    href: link.getAttribute("href"),
    label: link.getAttribute("aria-label"),
    left: link.style.left,
    top: link.style.top,
    width: link.style.width,
    height: link.style.height,
  })));
}

async function leaveEntrance(page) {
  await page.mouse.move(0, 0);
  await page.getByRole("searchbox", { name: "Search by ID, title or technology" }).focus();
}

test("Library Pause and Resume control the real idle term cycle independently of hover and focus", async ({ page }) => {
  const field = await openMotionEntrance(page);
  const pause = field.getByRole("button", { name: "Pause motion", exact: true });
  await expect(pause).toBeEnabled();
  await pause.click();
  const resume = field.getByRole("button", { name: "Resume motion", exact: true });
  await expect(resume).toHaveAttribute("aria-pressed", "true");
  await leaveEntrance(page);
  await expect(field).toHaveAttribute("data-paused", "true");
  const pausedTargets = await entranceTargets(field);
  // Exercise the production 18-second timer across two deadlines, without a real-time sleep.
  await page.clock.fastForward(36_100);
  expect(await entranceTargets(field)).toEqual(pausedTargets);
  await expect(field.locator(".library-star > span").first()).toHaveCSS("animation-play-state", "paused");

  await resume.click();
  await expect(field.getByRole("button", { name: "Pause motion", exact: true })).toHaveAttribute("aria-pressed", "false");
  await leaveEntrance(page);
  await expect(field).toHaveAttribute("data-paused", "false");
  const beforeCycle = await entranceTargets(field);
  await page.clock.fastForward(18_100);
  await expect.poll(() => entranceTargets(field)).not.toEqual(beforeCycle);
  await expect(field.locator(".library-star > span").first()).toHaveCSS("animation-play-state", "running");
});

test("Library hover and keyboard focus keep the engaged term identity and hit target stable across idle deadlines", async ({ page }) => {
  const field = await openMotionEntrance(page);
  await leaveEntrance(page);
  await expect(field).toHaveAttribute("data-paused", "false");
  const first = field.locator(".library-star").first();
  const id = await first.getAttribute("id");
  const target = field.locator(`[id=${JSON.stringify(id)}]`);
  await target.hover();
  await expect(field).toHaveAttribute("data-paused", "true");
  const hoveredTargets = await entranceTargets(field);
  const hoveredBox = await target.boundingBox();
  await page.clock.fastForward(36_100);
  expect(await entranceTargets(field)).toEqual(hoveredTargets);
  expect(await target.boundingBox()).toEqual(hoveredBox);
  await expect(target.locator("span")).toHaveCSS("animation-play-state", "paused");

  await leaveEntrance(page);
  await expect(field).toHaveAttribute("data-paused", "false");
  await target.focus();
  await expect(target).toBeFocused();
  await expect(field).toHaveAttribute("data-paused", "true");
  const focusedTargets = await entranceTargets(field);
  const focusedBox = await target.boundingBox();
  await page.clock.fastForward(36_100);
  expect(await entranceTargets(field)).toEqual(focusedTargets);
  expect(await target.boundingBox()).toEqual(focusedBox);
  await expect(target).toBeFocused();
  await expect(target).toHaveAttribute("href", hoveredTargets.find(term => term.id === id).href);
  await leaveEntrance(page);
  await expect(field).toHaveAttribute("data-paused", "false");
});

test("Library touch pauses motion until an explicit Resume without activating a term", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true });
  const page = await context.newPage();
  try {
    const field = await openMotionEntrance(page);
    const originalURL = page.url();
    // Packing reserves a border inset; tap the real field, outside every term and the motion control.
    await field.tap({ position: { x: 4, y: 4 } });
    const resume = field.getByRole("button", { name: "Resume motion", exact: true });
    await expect(resume).toHaveAttribute("aria-pressed", "true");
    await leaveEntrance(page);
    await expect(field).toHaveAttribute("data-paused", "true");
    const targets = await entranceTargets(field);
    await page.clock.fastForward(36_100);
    expect(await entranceTargets(field)).toEqual(targets);
    await expect(page).toHaveURL(originalURL);
    await resume.tap();
    await expect(field.getByRole("button", { name: "Pause motion", exact: true })).toHaveAttribute("aria-pressed", "false");
    await leaveEntrance(page);
    await expect(field).toHaveAttribute("data-paused", "false");
  } finally {
    await context.close();
  }
});

test("Library reduced motion disables drift and idle cycling while keeping native content links available", async ({ page }) => {
  const field = await openMotionEntrance(page, "reduce");
  await leaveEntrance(page);
  await expect(field).toHaveAttribute("data-paused", "true");
  const motion = field.getByRole("button", { name: "Motion off", exact: true });
  await expect(motion).toBeDisabled();
  await expect(field.locator(".library-star > span").first()).toHaveCSS("animation-name", "none");
  const targets = await entranceTargets(field);
  expect(targets.length).toBeGreaterThan(0);
  await page.clock.fastForward(36_100);
  expect(await entranceTargets(field)).toEqual(targets);
  const term = field.locator(".library-star").first();
  await expect(term).toHaveJSProperty("tagName", "A");
  await expect(term).toHaveAttribute("href", targets[0].href);
  await term.press("Enter");
  await expect(page).toHaveURL(new RegExp(targets[0].href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"));
});

import { buildLibraryEntrance } from "../../src/shared/library-entrance.mjs";
import { expect, test } from "@playwright/test";
import { readServedArtifact, dismissOnboarding, gotoApp, waitForAppReady } from "./support.mjs";

for (const width of [320, 390, 930, 1440]) test(`Library entrance stays usable at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await gotoApp(page, "/#/library");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const constellation = page.getByRole("region", { name: "Explore Library terms" });
  // The named section is a region through its accessible label.
  await expect(constellation).toBeVisible();
  const stars = page.locator(".library-star");
  if (width <= 390) expect(await stars.count()).toBeGreaterThanOrEqual(4);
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
  const cisa = page.locator('a[href="#/library/publication/cisa-cpg"]');
  await expect(cisa).toContainText('CISA');
  await expect(cisa).toHaveAccessibleName(/CISA/);
  const search = page.locator('.workspace-search input[type=search]');
  await search.fill('CISA CPG');
  await search.press('Enter');
  await expect(cisa).toBeVisible();
  await gotoApp(page, '/#/library?q=CISA+CPG');
  await waitForAppReady(page);
  await expect(page.getByRole('navigation', { name: 'Matching publications' }).locator('a')).toHaveAttribute('href', '#/library/publication/cisa-cpg');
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
    delay: link.style.getPropertyValue("--term-delay"),
    period: link.style.getPropertyValue("--term-period"),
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
  // Exercise the production five-second timer across two deadlines, without a real-time sleep.
  await page.clock.fastForward(36_100);
  expect(await entranceTargets(field)).toEqual(pausedTargets);
  await expect(field.locator(".library-star > span").first()).toHaveCSS("animation-play-state", "paused");

  await resume.click();
  await expect(field.getByRole("button", { name: "Pause motion", exact: true })).toHaveAttribute("aria-pressed", "false");
  await leaveEntrance(page);
  await expect(field).toHaveAttribute("data-paused", "false");
  const beforeCycle = await entranceTargets(field);
  await page.clock.fastForward(19_100);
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
  await expect(field).toHaveAttribute("data-paused", "false");
  await expect(field).toHaveAttribute("data-engaged", "true");
  await expect(target).toHaveAttribute("data-engaged", "true");
  const hoveredTargets = await entranceTargets(field);
  const hoveredBox = await target.boundingBox();
  await page.clock.fastForward(36_100);
  expect(await entranceTargets(field)).toEqual(hoveredTargets);
  expect(await target.boundingBox()).toEqual(hoveredBox);
  await expect(target.locator(":scope > span")).toHaveCSS("animation-play-state", "paused");

  await leaveEntrance(page);
  await expect(field).toHaveAttribute("data-paused", "false");
  await target.focus();
  await expect(target).toBeFocused();
  await expect(field).toHaveAttribute("data-paused", "false");
  await expect(field).toHaveAttribute("data-engaged", "true");
  await expect(target).toHaveAttribute("data-engaged", "true");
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

// Historical test ID retained: its native touch activates the explicit Pause control.
test("Library touch pauses motion until an explicit Resume without activating a term", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true });
  const page = await context.newPage();
  try {
    const field = await openMotionEntrance(page);
    const originalURL = page.url();
    // Packing reserves a border inset; tap the real field, outside every term and the motion control.
    await field.tap({ position: { x: 4, y: 4 } });
    // Blank touch no longer freezes the field. Pause is an explicit user choice.
    await expect(field).toHaveAttribute("data-paused", "false");
    await expect(page).toHaveURL(originalURL);
    await field.getByRole("button", { name: "Pause motion", exact: true }).tap();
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

test("Library blank-space touch leaves motion and idle cycling active without navigation", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true });
  const page = await context.newPage();
  try {
    const field = await openMotionEntrance(page);
    const originalURL = page.url();
    const before = await entranceTargets(field);
    await field.tap({ position: { x: 4, y: 4 } });
    await expect(field).toHaveAttribute("data-paused", "false");
    await expect(field).toHaveAttribute("data-engaged", "false");
    await expect(page).toHaveURL(originalURL);
    await page.clock.fastForward(19_100);
    await expect.poll(() => entranceTargets(field)).not.toEqual(before);
  } finally { await context.close(); }
});

async function measureRenderedEntrance(field, milliseconds = 1600) {
  return field.evaluate(async (element, duration) => {
    const links = [...element.querySelectorAll(".library-star")];
    const records = links.map(link => ({ id: link.id, xs: [], ys: [], ax: [], ay: [], overflow: [] }));
    const colors = new Set(links.map(link => globalThis.getComputedStyle(link.querySelector(".library-star-name")).color));
    const trace = element.querySelector(".library-passing-trace");
    const traceOffsets = [];
    const start = globalThis.performance.now();
    await new Promise(resolve => {
      const sample = () => {
        links.forEach((link, index) => {
          const text = link.querySelector(".library-star-drift").getBoundingClientRect();
          const target = link.getBoundingClientRect();
          records[index].xs.push(text.x); records[index].ys.push(text.y);
          records[index].ax.push(target.x); records[index].ay.push(target.y);
        records[index].overflow.push(Math.max(0, target.left - text.left, text.right - target.right, target.top - text.top, text.bottom - target.bottom));
        });
        traceOffsets.push(parseFloat(globalThis.getComputedStyle(trace).strokeDashoffset));
        if (globalThis.performance.now() - start < duration) { globalThis.requestAnimationFrame(sample); return; }
        resolve(undefined);
      };
      globalThis.requestAnimationFrame(sample);
    });
    const range = values => Math.max(...values) - Math.min(...values);
    return { colors: [...colors], traceTravel: range(traceOffsets), terms: records.map(record => ({
      id: record.id, x: range(record.xs), y: range(record.ys), targetX: range(record.ax), targetY: range(record.ay), overflow: Math.max(...record.overflow),
    })) };
  }, milliseconds);
}

test("Library paints distinct label colors and perceptible two-axis motion without moving its hit targets", { tag: "@cross-browser" }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await gotoApp(page, "/#/library"); await waitForAppReady(page); await dismissOnboarding(page);
  const field = page.getByRole("region", { name: "Explore Library terms" });
  await expect(field.locator(".library-star").first()).toBeVisible();
  await page.evaluate(() => globalThis.document.fonts.ready);
  // The reserved border is blank space, and must not pause the whole panel.
  await field.hover({ position: { x: 4, y: 4 } });
  await expect(field).toHaveAttribute("data-paused", "false");
  await expect(field).toHaveAttribute("data-engaged", "false");
  const sample = await measureRenderedEntrance(field);
  expect(sample.colors.length).toBeGreaterThanOrEqual(3);
  expect(Math.max(...sample.terms.map(term => term.x))).toBeGreaterThan(1.5);
  expect(Math.max(...sample.terms.map(term => term.y))).toBeGreaterThan(1.5);
  expect(sample.traceTravel).toBeGreaterThan(100);
  for (const term of sample.terms) {
    expect(term.targetX).toBeLessThan(.1); expect(term.targetY).toBeLessThan(.1);
    expect(term.overflow).toBeLessThan(.1);
  }
  const target = field.locator(".library-star").first();
  const id = await target.getAttribute("id");
  await target.hover();
  await expect(target.locator(".library-star-drift")).toHaveCSS("animation-play-state", "paused");
  // Allow the compositor to commit Pause before sampling the locked position.
  await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(resolve)));
  const engaged = await measureRenderedEntrance(field);
  const locked = engaged.terms.find(term => term.id === id);
  expect(locked.x).toBeLessThan(.1); expect(locked.y).toBeLessThan(.1);
  expect(engaged.terms.some(term => term.id !== id && (term.x > 1.5 || term.y > 1.5))).toBe(true);
});

test("a real touch holds the chosen Library term through release and opens its exact destination", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: "no-preference" });
  const page = await context.newPage();
  try {
    await gotoApp(page, "/#/library"); await waitForAppReady(page); await dismissOnboarding(page);
    const term = page.locator(".library-star").first();
    await expect(term).toBeVisible();
    const href = await term.getAttribute("href");
    await term.evaluate(element => element.addEventListener("pointerup", event => {
      Reflect.set(globalThis, "__libraryTouchRelease", {
        trusted: event.isTrusted, pointerType: event instanceof globalThis.PointerEvent ? event.pointerType : null,
        engaged: element.getAttribute("data-engaged"),
        playState: globalThis.getComputedStyle(element.querySelector(".library-star-drift")).animationPlayState,
        href: element.getAttribute("href"),
      });
    }, { once: true }));
    await term.tap();
    const release = await page.evaluate(() => Reflect.get(globalThis, "__libraryTouchRelease"));
    expect(release).toEqual({ trusted: true, pointerType: "touch", engaged: "true", playState: "paused", href });
    await expect(page).toHaveURL(new RegExp(href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"));
  } finally { await context.close(); }
});

test("Library reduced motion disables drift and idle cycling while keeping native content links available", { tag: "@cross-browser" }, async ({ page }) => {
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


for (const width of [390, 1440]) test(`Apple 27 family destination excludes older version distractors and restores its benchmark at ${width}px`, async ({ page }) => {
  const family = "Apple iOS/iPadOS 27 Security Technical Implementation Guide";
  const term = buildLibraryEntrance([{ id: "disa-stig:V-288302", item_id: "V-288302", catalog_id: "disa-stig", control_family: family }], [{ id: "disa-stig", name: "DISA STIG" }]).terms.find(entry => entry.category === "family");
  expect(term.view).toBe("catalog-detail");
  await page.setViewportSize({ width, height: 844 });
  await gotoApp(page, "/#/library/publication/disa-stig"); await waitForAppReady(page); await dismissOnboarding(page);
  const search = page.getByRole("searchbox", { name: "Search DISA STIG benchmarks" });
  await search.fill("Apple iOS/iPadOS 27"); await search.press("Enter");
  await expect(page.locator("[data-catalog-query]")).toHaveAttribute("data-catalog-query", "Apple iOS/iPadOS 27");
  const directory = await readServedArtifact(page, "catalog-records/disa-stig.json.gz");
  const group = directory.catalog_records.published_groups.find(row => row.name === family);
  const records = (await readServedArtifact(page, `catalog-records/${group.path}.gz`)).catalog_records.nodes;
  expect(records).toHaveLength(group.record_count);
  const origin = page.getByRole("link", { name: /Apple iOS\/iPadOS 27.*V\d+R\d+/ });
  const href = await origin.getAttribute("href");
  const linkScope = new URLSearchParams(href.split("?")[1]);
  expect(linkScope.get("family")).toBe(term.patch.family);
  expect(linkScope.has("q")).toBe(false);
  expect(linkScope.get("benchmarkQ")).toBe("Apple iOS/iPadOS 27");
  await origin.click(); await waitForAppReady(page);
  await expect(page).toHaveURL(new RegExp("/library/publication/disa-stig\\?"));
  const scope = new URLSearchParams(new URL(page.url()).hash.split("?")[1]);
  expect(scope.get("family")).toBe(term.patch.family);
  expect(scope.has("q")).toBe(false);
  const rows = page.locator("article.catalog-record-row");
  const links = rows.locator("a.catalog-record-title");
  await expect(rows).toHaveCount(records.length);
  await expect(links).toHaveCount(records.length);
  const hrefs = await links.evaluateAll(elements => elements.map(element => element.getAttribute("href")));
  const ids = hrefs.map(href => href.match(/record\/disa-stig\/([^?#]+)/)?.[1]);
  expect([...ids].sort()).toEqual(records.map(row => row.id.slice("disa-stig:".length)).sort());
  expect(hrefs.some(value => value.includes("V-250927") || value.includes("V-250969"))).toBe(false);
  await links.first().click(); await waitForAppReady(page);
  await expect(page).toHaveURL(new RegExp(`record/disa-stig/${ids[0]}(?:[?#]|$)`));
  await page.goBack(); await waitForAppReady(page);
  await expect(links.first()).toBeFocused();
  await page.goBack(); await waitForAppReady(page);
  await expect(origin).toBeFocused(); await expect(origin).toBeInViewport();
  await expect(search).toHaveValue("Apple iOS/iPadOS 27");
});


test("Library progressively changes a discovery without moving surviving targets and cancels a pending fade on engagement", async ({page}) => {
  const field=await openMotionEntrance(page);
  await leaveEntrance(page);
  let prior=await entranceTargets(field);
  for(let cycle=0;cycle<3;cycle++){
    await page.clock.runFor(6_100);
    const next=await entranceTargets(field);
    const retained=new Map(prior.map(term=>[term.id,term]));
    expect(next.filter(term=>!retained.has(term.id)).length).toBe(1);
    for(const term of next) if(retained.has(term.id)) expect(term).toEqual(retained.get(term.id));
    prior=next;
  }
  await page.clock.runFor(5_100);
  const leaving=field.locator('.library-star[data-leaving="true"]');
  await expect(leaving).toHaveCount(1);
  const id=await leaving.getAttribute('id');
  const target=field.locator(`[id=${JSON.stringify(id)}]`);
  await target.focus();
  await expect(target).toHaveAttribute('data-leaving','false');
  const engaged=await entranceTargets(field);
  await page.clock.fastForward(36_100);
  expect(await entranceTargets(field)).toEqual(engaged);
  await expect(target).toBeFocused();
});

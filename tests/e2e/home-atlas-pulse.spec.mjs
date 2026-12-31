// Home (#283): the owner-approved composition. The approved design is the
// specification; these checks hold its structure, its behavior and its limits.
import { readFileSync } from "node:fs";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { attachPageDiagnostics, dismissOnboarding, expectVisibleWithDiagnostics, gotoApp, waitForAppReady } from "./support.mjs";

const WIDTHS = [320, 375, 390, 768, 1024, 1440];
const HEADLINE = "Find security controls and guidance.";
const REJECTED_COPY = [
  "Nothing appears here until it passes review.",
  "Source updates Control Atlas has accepted and features it has shipped.",
  "Home shows what changed",
  "Accepted source updates and shipped features now appear on Home",
  "New in Control Atlas",
  "Control Atlas accepted",
  "Start with what you came to find",
];
const HEAVY = /data\/generated\/(?:nodes|edges|evidence|atlas-territory|atlas-research|atlas-neighborhood|library-search|catalog-records|connection-inventory|commons-search|pulse)/;
// The #282 journey registry, read from the same id list the app uses.
const JOURNEY_IDS = [...readFileSync("src/ui/lib/atlasJourneyIds.ts", "utf8")
  .match(/Object\.freeze\(\[([^\]]*)\]/)[1]
  .matchAll(/"([^"]+)"/g)].map((match) => match[1]);

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
});

async function openHome(page, width = 1440) {
  await page.setViewportSize({ width, height: width < 768 ? 844 : 1000 });
  const requests = [];
  page.on("request", (request) => requests.push(request.url()));
  await gotoApp(page, "/");
  await dismissOnboarding(page);
  await expect(page.locator("#workspace .home-entry")).toBeVisible();
  return requests;
}

/**
 * What a reader gets from Home, without the search control (a form before
 * React, a trigger after): every element that holds text, with its class and
 * text, plus the links and the map. Whitespace between block elements (present
 * in the static HTML, absent in React) is not visible and is not compared.
 */
async function homeSnapshot(page) {
  return page.locator("#workspace .home-entry").evaluate((home) => {
    const clone = home.cloneNode(true);
    for (const search of clone.querySelectorAll(".home-search")) search.remove();
    const text = (node) => (node?.textContent || "").replace(/\s+/g, " ").trim();
    return {
      regions: [...clone.children].map((child) => child.className),
      headings: [...clone.querySelectorAll("h1, h2")].map(text),
      leaves: [...clone.querySelectorAll("*")]
        .filter((element) => !element.children.length)
        .map((element) => `${element.tagName}.${element.getAttribute("class") || ""}|${text(element)}`),
      links: [...clone.querySelectorAll("a[href]")].map((link) => `${link.getAttribute("href")} ${text(link)}`),
      map: {
        viewBox: clone.querySelector(".home-map svg")?.getAttribute("viewBox"),
        areas: [...clone.querySelectorAll(".home-map__area")].map((area) => area.getAttribute("d")),
        landmarks: [...clone.querySelectorAll(".home-map__alias")].map(text),
      },
    };
  });
}

test("opening and closing More pages keeps desktop Home in place", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await gotoApp(page, "/");
  await dismissOnboarding(page);
  const consent = page.getByRole("region", { name: "Optional analytics", exact: true });
  if (await consent.isVisible()) {
    await consent.getByRole("button", { name: "Decline", exact: true }).click();
  }
  await expect(page.locator("#workspace .home-map")).toBeVisible();
  await page.evaluate(() => globalThis.window.scrollTo({
    top: globalThis.document.documentElement.scrollHeight,
    behavior: "instant",
  }));

  const readPosition = () => page.evaluate(() => ({
    scroll: globalThis.window.scrollY,
    mapX: globalThis.document.querySelector(".home-map")?.getBoundingClientRect().x,
    footer: Array.from(globalThis.document.querySelectorAll("footer a"), (link) => link.getAttribute("href")),
  }));
  const before = await readPosition();
  expect(before.scroll).toBeGreaterThan(0);
  const toggle = page.getByRole("button", { name: "Open more pages", exact: true });
  const point = await toggle.evaluate((button) => {
    const bounds = button.getBoundingClientRect();
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    return { x, y, hitsToggle: button.contains(globalThis.document.elementFromPoint(x, y)) };
  });
  expect(point.hitsToggle).toBe(true);
  // The locator click scrolls the sticky control before sending pointer input.
  await page.mouse.click(point.x, point.y);
  const menu = page.getByRole("navigation", { name: "More pages", exact: true });
  const links = menu.getByRole("link");
  await expect(links).toHaveText(["Sources", "About"]);
  await page.keyboard.press("Tab");
  await expect(links.first()).toBeFocused();
  expect(await readPosition()).toEqual(before);

  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(toggle).toBeFocused();
  expect(await readPosition()).toEqual(before);
});

test("Home follows the curated map, Pulse and Resources composition from #547", async ({ page }) => {
  await openHome(page);
  const home = page.locator("#workspace .home-entry");
  await expect(home.getByRole("heading", { level: 1 })).toHaveText(HEADLINE);
  await expect(home.getByRole("searchbox", { name: "Search Control Atlas" })).toBeVisible();
  await expect(home.locator(".home-map__area")).toHaveCount(9);
  await expect(home.getByRole("link", { name: "Open the Atlas", exact: true })).toHaveAttribute("href", "#/atlas");
  await expect(home.getByRole("heading", { name: "Pulse", exact: true })).toBeVisible();
  await expect(home.getByRole("heading", { name: "Resources", exact: true })).toBeVisible();
  const area = home.getByRole("button", { name: "Select Risk", exact: true });
  await area.focus();
  await page.keyboard.press("Enter");
  await expect(area).toHaveAttribute("aria-pressed", "true");
  await expect(home.getByRole("link", { name: "Open Risk" })).toHaveAttribute("href", /atlasLimb=/);
  await home.getByRole("button", { name: "Reset map" }).click();
  await expect(area).toHaveAttribute("aria-pressed", "false");
});

test("the topic list is hidden by default and opens, closes and returns focus from the keyboard", { tag: "@cross-browser" }, async ({ page }) => {
  await openHome(page);
  const topics = page.locator("#workspace [data-home-topics]");
  const summary = topics.locator("summary");
  await expect(topics).not.toHaveAttribute("open", "");
  await expect(topics.getByRole("navigation", { name: "Atlas topics" })).toBeHidden();

  await summary.focus();
  await page.keyboard.press("Enter");
  const list = topics.getByRole("navigation", { name: "Atlas topics" });
  await expect(list).toBeVisible();
  // Every destination is a #282 journey, in registry order.
  expect(await list.getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href"))))
    .toEqual(JOURNEY_IDS.map((id) => `#/atlas?atlasJourney=${id}`));
  await expect(page.locator(".home-topics__panel h2, .home-topics__panel h3, .home-topics__panel .home-eyebrow")).toHaveCount(0);

  await page.keyboard.press("Tab");
  await expect(list.getByRole("link").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(summary).toBeFocused();

  // A click outside closes it without moving focus into the page.
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await page.locator("#home-title").click();
  await expect(list).toBeHidden();
});

test("a topic opens its Atlas journey", async ({ page }) => {
  await openHome(page);
  await page.locator("#workspace [data-home-topics] summary").click();
  await page.getByRole("navigation", { name: "Atlas topics" }).getByRole("link").first().click();
  await expect(page).toHaveURL((url) => url.hash === `#/atlas?atlasJourney=${JOURNEY_IDS[0]}`);
  await page.goBack();
  await waitForAppReady(page);
  const restoredTopic = page.locator(`[id="home-topic-${JOURNEY_IDS[0]}"]`);
  await expect(page.locator("#workspace [data-home-topics]")).toHaveAttribute("open", "");
  await expect(restoredTopic).toHaveAttribute("href", `#/atlas?atlasJourney=${JOURNEY_IDS[0]}`);
  await expect(restoredTopic).toBeFocused();
  await expect(restoredTopic).toBeInViewport();
  await page.goForward();
  await expect(page.locator(".atl")).toBeVisible({ timeout: 30_000 });
});

test("the static first paint and the React Home render the same page", async ({ page }) => {
  await openHome(page);
  const staticHome = await homeSnapshot(page);
  await expect(page.locator("#workspace .home-editorial")).toBeVisible();
  await expect(page.locator("#workspace .home-map-inspector a")).toBeVisible();
  expect(staticHome.links.length).toBeGreaterThan(10);

  await page.getByRole("link", { name: "Open the Atlas", exact: true }).click();
  await expect(page).toHaveURL((url) => url.hash === "#/atlas");
  await expect(page.locator(".atl")).toBeVisible({ timeout: 30_000 });
  await page.locator("a[href='#/']").first().click();
  await expect(page.locator("#workspace .home-entry")).toBeVisible();
  await waitForAppReady(page);
  await expect(page.locator("#workspace .home-editorial")).toBeVisible();
  const reactHome = await homeSnapshot(page);
  expect(reactHome).toEqual(staticHome);
});

test("Home search behaves as before: a query opens the Library", async ({ page }) => {
  await openHome(page);
  await page.getByRole("searchbox", { name: "Search Control Atlas" }).fill("AC-2");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/library\?q=AC-2/);
});

test("Pulse distinguishes an older FedRAMP announcement from the edition the reader will open", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, "/#/pulse");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page.locator(".pulse-date > ul > li").first()).toBeVisible();
  const announcement = page.locator(".pulse-date > ul > li").filter({
    has: page.getByRole("heading", { name: /Atlas added FedRAMP .*version 2026\.09\.13\.02$/ }),
  });
  const earlier = page.getByRole("link", { name: "Show earlier updates" });
  while (await announcement.count() === 0 && await earlier.isVisible()) {
    const before = await page.locator(".pulse-date > ul > li").count();
    await earlier.press("Enter");
    await expect.poll(() => page.locator(".pulse-date > ul > li").count()).toBeGreaterThan(before);
  }
  await expect(announcement).toBeVisible();
  const edition = announcement.getByRole("link", { name: "Open current Atlas edition" });
  await expect(edition).toHaveAttribute("href", "#/library/publication/fedramp-2026");
  const origin = page.url();
  await edition.press("Enter");
  const header = page.locator('[data-publication-identity="fedramp-2026"]');
  await expect(header).toBeVisible();
  await expect(header.locator(".catalog-trust-facts")).not.toContainText("2026.09.13.02");
  await page.goBack();
  await expect(page).toHaveURL(origin);
  await expect(edition).toBeFocused();
  await expect(edition).toBeInViewport();
});

test("the same compact Pulse briefing remains readable on desktop and phone", async ({ page }) => {
  await openHome(page);
  const changes = page.locator("#workspace .home-briefing li");
  expect(await changes.count()).toBeLessThanOrEqual(2);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator("#home-pulse-heading")).toBeVisible();
    await expect(page.getByRole("link", { name: "All updates" })).toHaveAttribute("href", "#/pulse");
    for (const item of await changes.all()) {
      await expect(item.locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}$/);
      await expect(item.locator("a").first()).toHaveAttribute("href", /^#\//);
      const actions = item.locator('.home-briefing-actions');
      await expect(actions).toHaveCount(1);
      const boxes = await actions.locator('a').evaluateAll(links => links.map(link => {
        const rect = link.getBoundingClientRect();
        return { top: rect.top, left: rect.left, right: rect.right, height: rect.height };
      }));
      expect(boxes.every(box => box.height >= 44)).toBe(true);
      if (width === 1440 && boxes.length > 1) expect(Math.abs(boxes[0].top - boxes[1].top)).toBeLessThanOrEqual(1);
      expect(boxes.every(box => box.left >= 0 && box.right <= width)).toBe(true);
    }
  }
});

test("Home loads no graph, Atlas index, search data or Pulse artifact", async ({ page }) => {
  const requests = await openHome(page);
  await page.waitForLoadState("networkidle");
  expect(requests.filter((url) => HEAVY.test(url))).toEqual([]);
});

test("Home with the topic list open has no serious accessibility violations", async ({ page }) => {
  await openHome(page);
  await page.locator("#workspace [data-home-topics] summary").click();
  const results = await new AxeBuilder({ page }).include("#workspace .home-entry").analyze();
  expect(results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact))).toEqual([]);
});

test("both Home renderers take copy from site-copy and never show the rejected release feed", () => {
  for (const path of ["src/ui/pages/HomePage.tsx", "vite.config.ts"]) {
    const source = readFileSync(path, "utf8");
    expect(source).toContain("HOME_CONTENT.headline");
    for (const copy of REJECTED_COPY) expect(source).not.toContain(copy);
  }
  const build = readFileSync("tools/build-static-site.mjs", "utf8");
  expect(build).toContain("scripts/build-pulse-artifact.mjs");
});

for (const width of WIDTHS) {
  test(`Home at ${width}px keeps search and the Atlas first and has no horizontal overflow`, async ({ page }, testInfo) => {
    await openHome(page, width);
    const home = page.locator("#workspace .home-entry");
    expect(await page.locator("html").evaluate((el) => el.scrollWidth - el.clientWidth), `${width}px overflow`).toBeLessThanOrEqual(1);
    const clipped = await home.locator(".home-map").evaluate((map) => {
      const outer = map.getBoundingClientRect();
      return [...map.querySelectorAll(".home-map__area, .home-map__name")].filter((item) => {
        const box = item.getBoundingClientRect();
        return box.left < outer.left - 1 || box.right > outer.right + 1 ||
          box.top < outer.top - 1 || box.bottom > outer.bottom + 1;
      }).length;
    });
    expect(clipped, `${width}px shows every territory and label`).toBe(0);
    const [search, open, editorial, map, heading] = await Promise.all([
      home.locator(".home-search").boundingBox(),
      home.getByRole("link", { name: "Open the Atlas", exact: true }).boundingBox(),
      home.locator(".home-editorial").boundingBox(),
      home.locator(".home-map").boundingBox(),
      home.locator("h1").boundingBox(),
    ]);
    const viewportHeight = width < 768 ? 844 : 1000;
    expect(search.y + search.height, `${width}px search in the first viewport`).toBeLessThanOrEqual(viewportHeight);
    expect(open.y, `${width}px Atlas below search`).toBeGreaterThan(search.y);
    expect(editorial.y, `${width}px Pulse and Resources after the Atlas`).toBeGreaterThan(open.y);
    expect(editorial.y, `${width}px editorial does not collide with the map`).toBeGreaterThanOrEqual(map.y + map.height);
    expect(map.width, `${width}px map spans the entrance`).toBeGreaterThanOrEqual(Math.min(1000, width - 64) * 0.9);
    expect(search.width, `${width}px search remains usable`).toBeGreaterThanOrEqual(Math.min(320, width - 64));
    expect(search.x >= heading.x + heading.width - 1 || search.y >= heading.y + heading.height - 1, `${width}px title and search do not collide`).toBe(true);
    // WCAG 2.5.8: a standalone target is at least 24px; a link inside a sentence is exempt.
    const targets = await home.locator("a[href]:not([tabindex='-1']), summary").evaluateAll((nodes) => nodes
      .filter((node) => node.getClientRects().length && node.parentElement?.tagName !== "P")
      .filter((node) => node.getBoundingClientRect().height < 24)
      .map((node) => `${node.className} ${Math.round(node.getBoundingClientRect().height)}px`));
    expect(targets, `${width}px link targets`).toEqual([]);
    await testInfo.attach(`home-${width}.png`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });
}

// These historical case IDs remain stable. The #540/VIII contract deliberately
// replaces their old metric strip and compact-phone-only source sidecar.
test("Home holds the approved composition: hero with search and the Atlas, tools, Library and source changes", async ({ page }) => {
  await openHome(page);
  const home=page.locator('#workspace .home-entry');
  for(const width of WIDTHS){
    await page.setViewportSize({width,height:width<768?844:1000});
    await expect(home.locator('.home-metrics')).toHaveCount(0);
    await expect(home.locator('.home-tools')).toHaveCount(0);
    await expect(home.getByRole('link',{name:'Start with Guides',exact:true})).toHaveCount(0);
    await expect(home.locator('input[name=owner], textarea, select')).toHaveCount(0);
    await expect(home.getByRole('searchbox',{name:'Search Control Atlas'})).toBeVisible();
    await expect(home.locator('.home-map__area')).toHaveCount(9);
    const search=await home.locator('.home-search').boundingBox();
    const map=await home.locator('.home-map').boundingBox();
    const editorial=await home.locator('.home-editorial').boundingBox();
    expect(map.y).toBeGreaterThanOrEqual(search.y+search.height);
    expect(editorial.y).toBeGreaterThanOrEqual(map.y+map.height);
    expect(await page.locator('html').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(home.getByRole('link',{name:'Open the Atlas',exact:true})).toHaveAttribute('href','#/atlas');
    await expect(home.getByRole('link',{name:'All updates'})).toHaveAttribute('href','#/pulse');
  }
  const area=home.getByRole('button',{name:'Select Risk',exact:true});
  await area.focus();await page.keyboard.press('Space');
  await expect(area).toBeFocused();
  await expect(area).toHaveAttribute('aria-pressed','true');
  await home.getByRole('link',{name:'Open Risk',exact:true}).click();
  await expect(page).toHaveURL(/atlasLimb=/);
  await page.goBack();
  await expect(home).toBeVisible();
});

test("source changes are publications only: a desktop sidecar of at most two and one compact phone row", async ({page})=>{
  await openHome(page);
  const changes=page.locator('#workspace .home-briefing li');
  expect(await changes.count()).toBeLessThanOrEqual(2);
  const before=await changes.allTextContents();
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('#home-pulse-heading')).toBeVisible();
  expect(await changes.allTextContents()).toEqual(before);
  for(const change of await changes.all()){
    await expect(change).toBeVisible();
    await expect(change.locator('time')).toHaveAttribute('datetime',/^\d{4}-\d{2}-\d{2}$/);
    await expect(change.locator('a').first()).toHaveAttribute('href',/^#\//);
    await expect(change).not.toContainText(/\d+ (?:records revised|new records)/);
    await expect(change).not.toContainText('Last checked');
  }
});

test("Home restores each history entry's selected map area and originating link", { tag: "@cross-browser" }, async ({ page }) => {
  await openHome(page);
  await page.getByRole('button', { name: 'Select Risk', exact: true }).click();
  const risk = page.getByRole('link', { name: 'Open Risk', exact: true });
  await risk.click();
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page).toHaveURL(url => url.hash === '#/');
  const complianceChoice = page.getByRole('button', { name: 'Select Compliance', exact: true });
  await expectVisibleWithDiagnostics(page, complianceChoice, '[aria-label="Select Compliance"]');
  await complianceChoice.click();
  const compliance = page.getByRole('link', { name: 'Open Compliance', exact: true });
  await compliance.click();
  await page.goBack();
  await expect(compliance).toBeFocused();
  await expect(page.getByRole('button', { name: 'Select Compliance', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect(page).toHaveURL(/#\/atlas/);
  await page.goBack();
  await expect(risk).toBeFocused();
  await expect(page.getByRole('button', { name: 'Select Risk', exact: true })).toHaveAttribute('aria-pressed', 'true');
});


test("a Home press started on the static header survives the interactive handoff", { tag: "@cross-browser" }, async ({ page }) => {
  let release = () => {};
  const held = new Promise(resolve => { release = () => resolve(undefined); });
  await page.route(/\/assets\/(?:App|interactive-shell)-[^/]+\.js$/, async route => {
    await held;
    await route.continue();
  });
  try {
    await openHome(page);
    await page.getByRole("button", { name: "Select Risk", exact: true }).click();
    await page.getByRole("link", { name: "Open Risk", exact: true }).click();
    await expect(page).toHaveURL(/#\/atlas\?.*atlasLimb=/);
    const home = page.locator("[data-static-header] .primary-nav").getByRole("link", { name: "Home", exact: true });
    await home.hover();
    await page.mouse.down();
    try {
      release();
      await waitForAppReady(page, { allowPartial: true });
      await expect(page.locator("#workspace .atl")).toBeVisible();
      await expect(home).toBeVisible();
      await expect(page).toHaveURL(/#\/atlas\?.*atlasLimb=/);
    } finally {
      await page.mouse.up();
    }
    await expect(page).toHaveURL(url => url.hash === "#/");
    await expect(page.locator("#root")).toHaveAttribute("data-react-shell-ready", "true");
    await expect(page.locator("[data-static-header]")).toHaveCount(0);
    await expect(page.locator("#workspace .home-entry")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#\/atlas\?.*atlasLimb=/);
  } finally {
    release();
  }
});

test("progressive shell route commits reach an already mounted React router", async ({ page }) => {
  await gotoApp(page, '/#/atlas?atlasLimb=risk');
  await waitForAppReady(page);
  await expect(page.locator('.atl')).toBeVisible();
  await expect(page.locator('#root')).toHaveAttribute('data-react-shell-ready', 'true');
  // Exercise the same native boundary used by the still-visible static header.
  // pushState alone emits neither hashchange nor popstate.
  await page.evaluate(eventName => {
    const state = globalThis.history.state || {};
    globalThis.history.pushState({ ...state, caNavKey: (state.caNavKey || 0) + 1 }, '', '#/');
    globalThis.dispatchEvent(new Event(eventName));
  }, "control-atlas:route-committed");
  await expect(page.locator('#workspace .home-entry')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page');
  const compliance = page.getByRole('button', { name: 'Select Compliance', exact: true });
  await compliance.click();
  await expect(compliance).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect(page).toHaveURL(url => url.hash === '#/atlas?atlasLimb=risk');
  await expect(page.locator('.atl')).toBeVisible();
});

for (const width of [320, 390, 1440]) {
  test(`Home and Pulse show the same latest news with compact complete topic filters at ${width}px`, async ({ page }) => {
    await openHome(page, width);
    const headlines = await page.locator('.home-briefing li strong').allTextContents();
    const dates = await page.locator('.home-briefing li time').evaluateAll(elements => elements.map(element => element.getAttribute('datetime')));
    expect(headlines.length).toBeGreaterThan(0);
    await page.locator('.home-section-heading a[href="#/pulse"]').click();
    await waitForAppReady(page);
    const news = page.locator('.pulse-date > ul > li');
    await expect(news.first().locator('h3')).toHaveText(headlines[0]);
    await expect(news.first().locator('h3')).toBeInViewport({ ratio: 1 });
    for (let index = 0; index < headlines.length; index++) {
      await expect(news.nth(index).locator('h3')).toHaveText(headlines[index]);
      await expect(news.nth(index).locator('xpath=ancestor::section[1]').locator('time')).toHaveAttribute('datetime', dates[index]);
    }
    const topics = page.getByRole('navigation', { name: 'Pulse categories', exact: true }).getByRole('link');
    const labels = (await topics.allTextContents()).map(text => text.trim());
    expect(labels.length).toBeLessThanOrEqual(10);
    expect(labels.length).toBe(new Set(labels).size);
    expect(labels).not.toContain('Operating System');
    expect(labels).not.toContain('Operating Systems');
    expect(labels).not.toContain('Network/Perimeter/Wireless');
    expect(labels.some(label => /DoD Cloud|Network Infrastructure/.test(label))).toBe(false);
    await expect(topics.first()).toHaveAttribute('aria-current', 'page');
    for (const topic of await topics.all()) await expect(topic).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await page.goBack();
    await expect(page.locator('.home-briefing li strong')).toHaveText(headlines);
  });
}


for(const width of [390,1280]) test(`restored first-session cover preserves Enter, shortcut isolation and Back at ${width}px`,{tag:'@cross-browser'},async({page})=>{
  await page.setViewportSize({width,height:844});
  // Exercise the real visitor path only in these cover tests; ordinary journey tests retain their historical automation behavior.
  await page.addInitScript(()=>Object.defineProperty(globalThis.navigator,'webdriver',{get:()=>false}));
  await gotoApp(page,'/');
  const cover=page.getByRole('dialog',{name:'Control Atlas introduction'});
  await expect(cover).toBeVisible();
  await expect(cover.getByRole('button',{name:'Enter the Atlas'})).toBeFocused();
  if (width === 390) {
    for (const [w,h] of [[320,568],[375,667],[390,844]]) {
      await page.setViewportSize({width:w,height:h});
      await expect(cover.getByRole('heading',{level:1})).toBeInViewport({ratio:1});
      await expect(cover.getByRole('button',{name:'Enter the Atlas'})).toBeInViewport({ratio:1});
      expect(await cover.evaluate(node=>node.scrollWidth<=node.clientWidth)).toBe(true);
    }
  }
  await expect(page.locator('#root')).toHaveAttribute('inert','');
  await page.keyboard.press('Control+k');
  await expect(cover).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.keyboard.press('Tab');
  await expect(cover.getByRole('button',{name:'Enter the Atlas'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cover).toHaveCount(0);
  await expect(page.locator('#workspace')).toBeFocused();
  await expect(page.locator('#root')).not.toHaveAttribute('inert','');
  expect(await page.evaluate(()=>globalThis.sessionStorage.getItem('ca-cover-seen'))).toBe('1');
  await page.getByRole('navigation',{name:'Primary navigation'}).getByRole('link',{name:'Library',exact:true}).click();
  await expect(page).toHaveURL(/#\/library/);
  await page.goBack();
  await expect(page.locator('.home-curated')).toBeVisible();
  await expect(cover).toHaveCount(0);
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(page.locator('.home-curated')).toBeVisible();
  await expect(cover).toHaveCount(0);
});

test('hydrated Home cover settles a mid-transition motion change and does not intercept deep links',{tag:'@cross-browser'},async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(globalThis.navigator,'webdriver',{get:()=>false}));
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.clock.install();
  await gotoApp(page,'/#/library');
  await waitForAppReady(page);
  await expect(page.locator('[data-signal-cover]')).toHaveCount(0);
  await page.getByRole('navigation',{name:'Primary navigation'}).getByRole('link',{name:'Home',exact:true}).click();
  const cover=page.getByRole('dialog',{name:'Control Atlas introduction'}),word=cover.locator('[data-signal-cover-word]');
  await expect(cover).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.clock.fastForward(2400);
  await expect(word).toHaveClass(/brand-word--exit/);
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(cover).toBeVisible();
  await expect(word).not.toHaveClass(/brand-word--exit|brand-word--enter/);
  await expect(word).toHaveCSS('opacity','1');
  const stable=await word.textContent();
  await page.clock.fastForward(8000);
  await expect(word).toHaveText(stable);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await cover.getByRole('button',{name:'Enter the Atlas'}).click();
  await expect(cover).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).not.toHaveAccessibleName('Control Atlas introduction');
});

import { expect, test } from "@playwright/test";

import { UI_REVIEW_ROUTES } from "../../tools/ui-review-routes.mjs";
import { dismissOnboarding, gotoApp, roundCssPixels, waitForAppReady } from "./support.mjs";

/* global document, window, getComputedStyle */

/**
 * Product-level layout contracts for every public route.
 *
 * These protect user outcomes, not taste. Automation cannot tell you a page is
 * well designed — that is what the ui-review screenshots and the owner's
 * approval are for. It can tell you a page overflows sideways, buries its
 * purpose under an inventory, skips a heading level, ships a 30px tap target,
 * or signals status with colour alone. Those are failures at any standard, and
 * they are the ones that kept reaching production between reviews.
 *
 * One test per route, each loading the route once and resizing. Sweeping every
 * route inside a single test took longer than the per-test timeout under the
 * parallel worker pool, and when it did fail it named a width rather than the
 * page that broke.
 */

const WIDTHS = [320, 375, 390, 768, 1024, 1440];
const DESKTOP = { width: 1440, height: 1000 };
const PHONE = { width: 390, height: 844 };

/** Routes whose whole job is a long inventory, so "purpose before inventory" reads differently. */
const INVENTORY_ROUTES = new Set(["library", "resources"]);

/**
 * The content gutters the product actually uses, measured at 1440. Three exist
 * today: the detail and editorial gutter, the workspace gutter shared by
 * Library, Resources and Sources, and the Atlas canvas gutter. Home is
 * full-bleed by design.
 *
 * This asserts the set, not a single value. Collapsing three gutters into one
 * is a product-wide design decision for the owner, not something a test should
 * force; what a test can do is stop a fourth appearing because one route
 * invented its own width.
 */
const ALLOWED_CONTENT_GUTTERS = new Set([0, 24, 36, 64]);

async function open(page, path, viewport = DESKTOP) {
  await page.setViewportSize(viewport);
  // Hash routes are same-document navigations, so loading each route as a
  // fresh document keeps one route's DOM from being read as the next one's.
  await page.goto("about:blank");
  await gotoApp(page, path);
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await page.locator("main").first().waitFor({ state: "visible", timeout: 20_000 });
  // The shell is ready before the route's content mounts. A route that
  // genuinely has no h1 still fails: the wait times out and the assertion
  // below finds nothing.
  await page.locator("main h1").first().waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
}

/**
 * Overflow of the settled layout, not of a frame during one. A late chunk
 * reflowing a route reported an overflow that was gone a moment later, and a
 * guardrail that fails at random gets ignored.
 */
async function settledOverflow(page) {
  let previous = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const current = await page.evaluate(() => {
      const root = document.documentElement;
      return root.scrollWidth - root.clientWidth;
    });
    if (current === previous) return current;
    previous = current;
    await page.waitForTimeout(200);
  }
  return previous;
}

for (const route of UI_REVIEW_ROUTES) {
  test(`layout holds: ${route.id}`, async ({ page }) => {
    await open(page, route.path);

    // The route names itself, in the first screen.
    // Atlas can replace its loading h1 after the shell becomes interactive.
    // Measure the destination heading, not a placeholder being unmounted.
    const atlasRoute = route.id === "start-here-bookmark" || route.id.startsWith("atlas-");
    const heading = atlasRoute
      ? page.getByRole("heading", { name: "Atlas", level: 1, exact: true })
      : route.id === "resources"
        ? page.getByRole("heading", { name: "Resources", level: 1 })
        : page.locator("main h1").first();
    await expect(heading, `${route.id} renders no visible route heading`).toBeVisible();
    if (route.id === "resources") {
      await expect(heading).toHaveCount(1);
      await expect(page.getByRole("main", { name: "Resources" })).toBeVisible();
    }
    const headingBox = await heading.boundingBox();
    expect(headingBox, `${route.id} h1 is not rendered`).not.toBeNull();
    expect(headingBox.y, `${route.id} h1 starts below the first screen`).toBeLessThanOrEqual(DESKTOP.height);

    // Heading levels never skip on the way down.
    const levels = route.id === "resources"
      ? await page.locator('[data-static-route]:not([hidden]) h1, main h1, main h2, main h3, main h4, main h5, main h6')
        .evaluateAll((nodes) => nodes.filter(node => node.getClientRects().length > 0)
          .map(node => Number(node.tagName[1])))
      : await page.locator("main").locator("h1, h2, h3, h4, h5, h6")
        .evaluateAll((nodes) => nodes.map((node) => Number(node.tagName[1])));
    if (levels.length) {
      expect(levels[0], `${route.id} starts at h${levels[0]}`).toBe(1);
      for (let index = 1; index < levels.length; index += 1) {
        expect(
          levels[index] - levels[index - 1],
          `${route.id} jumps h${levels[index - 1]} to h${levels[index]}`,
        ).toBeLessThanOrEqual(1);
      }
    }

    // The page's purpose comes before its inventory. A publication page leads
    // with what the publication is, not with a thousand-row record list.
    if (!INVENTORY_ROUTES.has(route.id)) {
      for (const selector of [".catalog-records", "table", "[data-record-inventory]"]) {
        const inventory = page.locator(selector).first();
        if (await inventory.count() === 0) continue;
        const box = await inventory.boundingBox();
        if (box) {
          expect(box.y, `${route.id}: ${selector} sits above the h1`).toBeGreaterThanOrEqual(headingBox.y);
        }
      }
    }

    // Status is never carried by colour alone.
    for (const status of await page.locator("[data-lifecycle], [data-freshness], [data-limitation]").all()) {
      const text = (await status.textContent() || "").trim();
      expect(text.length, `${route.id}: a status marker renders no text`).toBeGreaterThan(1);
    }

    // One of the product's known content gutters, not a fourth of its own.
    const gutter = await page.evaluate(() => {
      const main = document.querySelector("main");
      const style = getComputedStyle(main);
      return Math.round(main.getBoundingClientRect().left + parseFloat(style.paddingLeft));
    });
    expect(
      ALLOWED_CONTENT_GUTTERS.has(gutter),
      `${route.id} uses a ${gutter}px gutter; known gutters are ${[...ALLOWED_CONTENT_GUTTERS].join(", ")}`,
    ).toBe(true);

    if (route.id === "record-control") {
      await expect(page.locator('.record-title-actions > [aria-live="polite"]')).toHaveCSS("width", "1px");
    }

    // No sideways overflow at any supported width. Resizing avoids reloading
    // the route six times.
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await settledOverflow(page);
      expect(overflow, `${route.id} overflows by ${overflow}px at ${width}px`).toBeLessThanOrEqual(1);
    }

    // On a phone: primary navigation stays reachable, and the first actions
    // are big enough to hit. Secondary material must not push the product's
    // own navigation down the page.
    await page.setViewportSize(PHONE);
    const nav = page.locator("header nav, header [role='navigation'], header button[aria-label*='menu' i]").first();
    expect(await nav.count(), `${route.id} has no primary navigation in the header`).toBeGreaterThan(0);
    const navBox = await nav.boundingBox();
    if (navBox) {
      expect(navBox.y, `${route.id}: primary navigation starts at ${Math.round(navBox.y)}px on a phone`)
        .toBeLessThanOrEqual(PHONE.height);
    }
    // Supporting record context can finish between async locator reads. Measure
    // the first ten current actions atomically, preserving the same touch limit.
    const actions = await page.locator("main a[class*='button'], main button:visible").evaluateAll(nodes => nodes.slice(0, 10).map(action => ({
      height: action.getBoundingClientRect().height,
      name: (action.textContent || "").trim().slice(0, 40),
    })));
    for (const { height, name } of actions) {
      if (height === 0) continue;
      expect(roundCssPixels(height), `${route.id}: "${name}" is ${height}px tall`).toBeGreaterThanOrEqual(44);
    }
  });
}

test("the two halves of the trust layer share one gutter", async ({ page }) => {
  // A publication page and the Sources entry it hands off to are one journey.
  // If they sit on different grids the handoff visibly jumps.
  const gutterFor = async (path) => {
    await open(page, path);
    return page.evaluate(() => {
      const main = document.querySelector("main");
      const style = getComputedStyle(main);
      return Math.round(main.getBoundingClientRect().left + parseFloat(style.paddingLeft));
    });
  };
  const publication = await gutterFor("/#/library/publication/nist-800-53");
  const sources = await gutterFor("/#/sources");
  // Equal, not merely close. This used to allow a 28px difference, which is
  // exactly the jump it was supposed to catch.
  expect(
    Math.abs(publication - sources),
    `Publication pages sit at ${publication}px and Sources at ${sources}px.`,
  ).toBeLessThanOrEqual(1);
});

test("the record sidebar uses governed tracks on both sides of its layout breakpoint", async ({ page }) => {
  await open(page, "/#/record/nist-800-53/AC-2", { width: 901, height: 768 });
  const layout = page.locator(".ca-record-layout");
  await expect(layout.locator(".record-template-sidebar")).toBeVisible();
  for (const width of [899, 900, 901]) {
    await page.setViewportSize({ width, height: 768 });
    const metrics = await layout.evaluate((grid) => {
      const body = grid.querySelector(".record-template-main").getBoundingClientRect();
      const rail = grid.querySelector(".record-template-sidebar").getBoundingClientRect();
      const computed = getComputedStyle(grid);
      return {
        bodyBottom: body.bottom,
        bodyRight: body.right,
        tracks: computed.gridTemplateColumns.split(/\s+/),
        railTop: rail.top,
        railLeft: rail.left,
        railWidth: rail.width,
        railMin: parseFloat(computed.getPropertyValue("--ca-record-rail-min")),
        railMax: parseFloat(computed.getPropertyValue("--ca-record-rail-max")),
      };
    });

    if (width <= 900) {
      expect(metrics.tracks, `${width}px stacks the record panels`).toHaveLength(1);
      expect(metrics.railTop).toBeGreaterThanOrEqual(metrics.bodyBottom - 1);
    } else {
      expect(metrics.tracks, `${width}px places the rail beside the record`).toHaveLength(2);
      expect(metrics.railLeft).toBeGreaterThan(metrics.bodyRight);
      expect(metrics.railWidth).toBeGreaterThanOrEqual(metrics.railMin);
      expect(metrics.railWidth).toBeLessThanOrEqual(metrics.railMax);
    }
  }
});

test("long record sidebar scrolls with the document when taller than the viewport below the header", async ({ page }) => {
  const laptop = { width: 1366, height: 640 };
  await open(page, "/#/record/nist-zt/SP180035-E3B1", laptop);

  const sidebar = page.locator(".record-template-sidebar");
  await expect(sidebar).toBeVisible();

  // Exercise a genuinely long rail with the secondary facts and tags open.
  for (const section of await sidebar.locator(":scope > details").all()) {
    if (await section.getAttribute("open") === null) await section.locator(":scope > summary").press("Enter");
    await expect(section).toHaveAttribute("open", "");
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const initial = await page.evaluate(() => {
    const rail = document.querySelector(".record-template-sidebar");
    const header = document.querySelector(".site-header");
    const root = document.documentElement;
    const railRect = rail.getBoundingClientRect();
    const offset = Number.parseFloat(getComputedStyle(root).scrollPaddingTop)
      || (header ? header.getBoundingClientRect().height : 0);
    return {
      panelHeight: Math.ceil(railRect.height),
      panelTop: Math.round(railRect.top),
      stickyOffset: Math.ceil(offset),
      viewportHeight: window.innerHeight,
      scrollHeight: root.scrollHeight,
    };
  });

  expect(
    initial.stickyOffset + initial.panelHeight,
    `Expected E3B1 sidebar (${initial.panelHeight}px + ${initial.stickyOffset}px offset) to exceed ${initial.viewportHeight}px viewport`,
  ).toBeGreaterThan(initial.viewportHeight);
  expect(initial.scrollHeight).toBeGreaterThan(initial.panelTop + initial.panelHeight + initial.viewportHeight);
  await expect(sidebar).toHaveAttribute("data-sticky-fit", "false");
  await expect(sidebar).toHaveCSS("position", "static");

  const scrollTarget = Math.max(0, initial.panelTop + initial.panelHeight - initial.viewportHeight + 40);
  await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), scrollTarget);

  const scrolled = await page.evaluate(() => {
    const rail = document.querySelector(".record-template-sidebar");
    return {
      scrollY: Math.round(window.scrollY),
      maxScroll: Math.round(document.documentElement.scrollHeight - window.innerHeight),
      panelTop: Math.round(rail.getBoundingClientRect().top),
    };
  });
  expect(scrolled.scrollY).toBeGreaterThan(0);
  expect(scrolled.scrollY).toBeLessThan(scrolled.maxScroll - initial.viewportHeight);
  expect(scrolled.panelTop).toBeLessThan(initial.panelTop - 100);

  const lastAction = sidebar.getByRole("link", { name: "Report an issue", exact: true });
  await expect(lastAction).toHaveCount(1);
  await expect(lastAction).toBeVisible();
  await expect(lastAction).toBeInViewport();
  await lastAction.focus();
  await expect(lastAction).toBeFocused();

  const afterFocus = await page.evaluate(() => ({
    scrollY: Math.round(window.scrollY),
    maxScroll: Math.round(document.documentElement.scrollHeight - window.innerHeight),
  }));
  expect(afterFocus.scrollY).toBeLessThan(afterFocus.maxScroll - initial.viewportHeight);

  // Collapsing rail disclosures until the panel fits restores desktop sticky behavior.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  for (const section of ["about-this-record", "in-this-publication", "explore-related"]) {
    const details = sidebar.locator(`details[data-rail-section="${section}"]`);
    if (await details.count() && (await details.getAttribute("open")) !== null) {
      await details.locator("summary").click();
    }
  }
  await expect(sidebar).toHaveAttribute("data-sticky-fit", "true");
  await expect(sidebar).toHaveCSS("position", "sticky");

  const justShortOfFit = await sidebar.evaluate((rail) =>
    Math.floor(rail.getBoundingClientRect().height + parseFloat(getComputedStyle(rail).top)) - 8,
  );
  await page.setViewportSize({ ...laptop, height: justShortOfFit });
  await expect(sidebar).toHaveAttribute("data-sticky-fit", "false");
  await expect(sidebar).toHaveCSS("position", "static");
});

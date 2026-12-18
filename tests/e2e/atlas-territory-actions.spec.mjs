/* global document */
import { expect, test } from "@playwright/test";
import { attachPageDiagnostics, dismissOnboarding, gotoApp, waitForAppReady } from "./support.mjs";

const CONTEXT = "asset.server,product.microsoft-windows,program.stig";
const PINS = JSON.stringify(["cmmc-2", "fedramp-rev5"]);

async function open(page, path, width = 1440) {
  attachPageDiagnostics(page);
  await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
  await gotoApp(page, path);
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page.locator(".atl")).toBeVisible({ timeout: 30000 });
}
const params = (page) => new URLSearchParams(new URL(page.url()).hash.split("?")[1] || "");
const has = (page, ...keys) => keys.map((key) => params(page).has(key));

async function scene(page, extra = {}, width = 1440) {
  const manifest = await (await page.request.get("/data/generated/atlas-territory-manifest.json")).json();
  const q = new URLSearchParams({
    atlasLimb: "atlas:LIMB-IMPLEMENTATION", atlasFramework: "disa-stig", atlasPins: PINS, atlasContext: CONTEXT,
    atlasLayer: "publisher:DISA", atlasDataset: manifest.datasetId, ...extra,
  });
  await open(page, `/#/atlas?${q}`, width);
  return manifest.datasetId;
}
const PATH = { atlasResearch: "path", atlasFrom: "disa-cci", atlasTo: "disa-stig" };

test("RMF offers its first working file before inspector scrolling and restores the journey on Back", async ({ page }) => {
  await open(page, "/#/atlas", 1366);
  await page.setViewportSize({ width: 1366, height: 768 });
  const topic = page.getByRole("button", { name: "RMF & ATO", exact: true });
  await topic.press("Enter");
  const card = page.getByRole("group", { name: "RMF & ATO", exact: true });
  const build = card.getByRole("link", { name: "Build an authorization package", exact: true });
  await expect(build).toBeInViewport();
  await expect(build).toHaveCount(1);
  await expect(card.getByRole("link", { name: "Compare SP 800-53B baselines" })).toHaveCount(1);
  const atlasUrl = page.url();
  expect(params(page).get("atlasJourney")).toBe("rmf");

  await page.getByRole("button", { name: "Close details", exact: true }).focus();
  await page.keyboard.press("Tab");
  // CA-09.2 supersedes the historical file-first tab assertion: all seven
  // process steps now precede files, without losing the original file handoff.
  await expect(card.getByRole("button", { name: "Prepare", exact: true })).toBeFocused();
  for (let index = 0; index < 7; index += 1) await page.keyboard.press("Tab");
  await expect(build).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/build\/tasks\/build-authorization-package/);
  await expect(page.getByRole("heading", { name: "Build an authorization package", exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(atlasUrl);
  await expect(build).toBeInViewport();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".atl--mobile")).toBeVisible();
  await expect(build).toBeVisible();
  const steps = card.getByRole("heading", { name: "RMF steps", exact: true });
  await expect(steps).toBeVisible();
  expect((await steps.boundingBox()).y).toBeLessThan((await build.boundingBox()).y);
});

for (const viewport of [{ width: 1920, height: 911 }, { width: 1366, height: 768 }]) {
  test(`RMF comparison Back restores the inspector before one immediate Select click at ${viewport.width}px`, async ({ page }) => {
    await open(page, "/#/atlas?atlasJourney=rmf", viewport.width);
    await page.setViewportSize(viewport);
    const inspector = page.getByRole("complementary", { name: "Details", exact: true });
    const comparison = inspector.getByRole("link", { name: "Compare SP 800-53B baselines", exact: true });
    await comparison.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => ({ outer: globalThis.scrollY, inner: globalThis.document.querySelector(".atl-inspector").scrollTop }));
    await comparison.click();
    await expect(page.getByRole("combobox", { name: "Baseline A", exact: true })).toBeVisible();
    await page.goBack();
    await expect(comparison).toBeFocused();
    const geometry = await comparison.evaluate(element => {
      const frame = element.closest(".atl-inspector");
      const link = element.getBoundingClientRect();
      const box = frame.getBoundingClientRect();
      const header = globalThis.document.querySelector(".site-header").getBoundingClientRect();
      return { outer: globalThis.scrollY, inner: frame.scrollTop, linkTop: link.top, linkBottom: link.bottom,
        frameTop: box.top + frame.clientTop, frameBottom: box.top + frame.clientTop + frame.clientHeight, headerBottom: header.bottom,
        hit: element.contains(globalThis.document.elementFromPoint(link.x + link.width / 2, link.y + link.height / 2)) };
    });
    expect(geometry.outer).toBeCloseTo(before.outer, 0);
    expect(geometry.inner).toBeCloseTo(before.inner, 0);
    expect(geometry.linkTop).toBeGreaterThanOrEqual(Math.max(geometry.frameTop, geometry.headerBottom));
    expect(geometry.linkBottom).toBeLessThanOrEqual(Math.min(geometry.frameBottom, viewport.height));
    expect(geometry.hit).toBe(true);
    await comparison.click();
    await expect(page.getByRole("combobox", { name: "Baseline A", exact: true })).toBeVisible();
    await page.goBack();
    // No readiness wait or second activation between Back and the actual pointer click.
    await inspector.getByRole("button", { name: "Select", exact: true }).click();
    await expect(page).toHaveURL(/#\/atlas\/nist-800-37:RMF-SELECT\?atlasJourney=rmf/);
    await expect(inspector.getByRole("heading", { name: /RMF-SELECT|Select/i, level: 2 })).toBeVisible();
    const selectBaseline = inspector.getByRole("link", { name: "Compare SP 800-53B baselines", exact: true });
    await expect(selectBaseline).toHaveCount(1);
    await selectBaseline.click();
    await expect(page.getByRole("combobox", { name: "Baseline A", exact: true })).toHaveValue("");
    await page.goBack();
    await expect(page).toHaveURL(/#\/atlas\/nist-800-37:RMF-SELECT\?atlasJourney=rmf/);
    await expect(selectBaseline).toBeFocused();
  });
}

test("Zero Trust publication labels and the Library action stay readable beside the open inspector", async ({ page }) => {
  await open(page, "/#/atlas?atlasLimb=atlas:LIMB-ARCHITECTURE&atlasFramework=dod-zt&atlasJourney=zero-trust", 1366);
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(page.locator("svg.terr")).toHaveAttribute("aria-busy", "false");
  const inspector = page.getByRole("complementary", { name: "Details", exact: true });
  await expect(inspector.getByRole("heading", { name: "DoD Zero Trust", exact: true })).toBeVisible();
  const library = inspector.getByRole("link", { name: "Open in the Library", exact: true });
  await expect(library).toBeInViewport();

  const iot = page.locator('[data-landmark="nist-iot-cybersecurity"] .lm__name, [data-landmark="nist-iot-cybersecurity"] .lm__type');
  const zt = page.locator('[data-landmark="nist-zt"] .lm__name, [data-landmark="nist-zt"] .lm__type');
  const readBoxes = (locator) => locator.evaluateAll((labels) => labels.map((label) => {
    const { top, right, bottom, left } = label.getBoundingClientRect();
    return { top, right, bottom, left };
  }));
  await expect(iot).toHaveCount(2);
  await expect(zt).toHaveCount(2);
  const [first, second] = await Promise.all([readBoxes(iot), readBoxes(zt)]);
  const panel = await inspector.boundingBox();
  for (const a of first) {
    for (const b of second) {
      const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      expect(overlap, `${JSON.stringify(a)} overlaps ${JSON.stringify(b)}`).toBe(false);
    }
  }
  expect(Math.max(...[...first, ...second].map((box) => box.right))).toBeLessThanOrEqual(panel.x);
  const atlasUrl = page.url();
  await library.click();
  await expect(page).toHaveURL(/#\/library\/publication\/dod-zt/);
  await page.goBack();
  await expect(page).toHaveURL(atlasUrl);
  await expect(library).toBeInViewport();
});

test("there is no clear-everything action anywhere, on desktop or phone", async ({ page }) => {
  await scene(page, PATH);
  await expect(page.getByRole("button", { name: /reset/i })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: /reset/i })).toHaveCount(0);
});

test("the open map inspector keeps valid geometry through desktop and phone transitions", async ({ page }) => {
  await page.addInitScript(() => {
    const probe = { frames: 0, invalid: [] };
    globalThis.__atlasGeometryProbe = probe;
    const sample = () => {
      for (const svg of document.querySelectorAll(".atl svg.terr, .atl svg.mini")) {
        const view = svg.getAttribute("viewBox")?.trim().split(/\s+/).map(Number) || [];
        if ((view.length !== 4 || !view.every(Number.isFinite) || view[2] <= 0 || view[3] <= 0) && probe.invalid.length < 5) probe.invalid.push({ view });
        for (const element of svg.querySelectorAll("circle, ellipse, rect, marker")) {
          for (const name of ["r", "rx", "ry", "width", "height", "markerWidth", "markerHeight"]) {
            const value = element.getAttribute(name);
            if (value !== null && (!Number.isFinite(Number(value)) || Number(value) < 0) && probe.invalid.length < 5) probe.invalid.push({ name, value });
          }
        }
      }
    };
    const tick = () => { probe.frames += 1; sample(); probe.frame = globalThis.requestAnimationFrame(tick); };
    probe.observer = new globalThis.MutationObserver(sample);
    probe.observer.observe(document, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["viewBox", "r", "rx", "ry", "width", "height", "markerWidth", "markerHeight"],
    });
    sample();
    probe.frame = globalThis.requestAnimationFrame(tick);
  });
  await scene(page, PATH);
  await expect(page.locator(".atl-inspector")).toBeVisible();
  for (const width of [390, 1440]) {
    const before = await page.evaluate(() => globalThis.__atlasGeometryProbe.frames);
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    await expect(page.locator(width < 768 ? "svg.mini" : "svg.terr")).toBeVisible();
    await page.waitForFunction((count) => globalThis.__atlasGeometryProbe.frames >= count + 35, before);
    if (width >= 768) {
      await expect(page.locator("svg.terr")).toHaveAttribute("aria-busy", "false");
      await expect(page.locator(".atl-inspector")).toBeVisible();
    }
    await expect(page.getByRole("button", { name: "Clear path" })).toBeVisible();
  }
  const geometry = await page.evaluate(() => {
    globalThis.cancelAnimationFrame(globalThis.__atlasGeometryProbe.frame);
    globalThis.__atlasGeometryProbe.observer.disconnect();
    return { frames: globalThis.__atlasGeometryProbe.frames, invalid: globalThis.__atlasGeometryProbe.invalid };
  });
  expect(geometry.frames).toBeGreaterThanOrEqual(70);
  expect(geometry.invalid).toEqual([]);
  await page.getByRole("button", { name: "Clear path" }).click();
  await expect(page.getByRole("button", { name: "Clear path" })).toHaveCount(0);
});

test("irrelevant clear actions are not shown on a plain overview", async ({ page }) => {
  await open(page, "/#/atlas");
  for (const name of ["Clear path", "Clear pins", "Clear layer", "Clear context", "Atlas overview"]) {
    await expect(page.locator(".atl").getByRole("button", { name: new RegExp(`^(◂ )?${name}`) })).toHaveCount(0);
  }
});

test("Clear path removes only the path", async ({ page }) => {
  const dataset = await scene(page, PATH);
  await page.getByRole("button", { name: "Clear path" }).click();
  expect(has(page, "atlasResearch", "atlasFrom", "atlasTo")).toEqual([false, false, false]);
  const p = params(page);
  expect(p.get("atlasLimb")).toBe("atlas:LIMB-IMPLEMENTATION");
  expect(p.get("atlasFramework")).toBe("disa-stig");
  expect(JSON.parse(p.get("atlasPins"))).toEqual(["cmmc-2", "fedramp-rev5"]);
  expect(p.get("atlasContext")).toBe(CONTEXT);
  expect(p.get("atlasLayer")).toBe("publisher:DISA");
  expect(p.get("atlasDataset")).toBe(dataset);
  await expect(page.getByRole("button", { name: "Clear path" })).toHaveCount(0);
  await expect(page.locator(".atl-tray")).toContainText("Pinned · 2");
  await expect(page.getByRole("region", { name: "Current context" })).toContainText("Server");
});

test("Atlas overview keeps pins, context, layer and the data version, and leaves focus and path", async ({ page }) => {
  const dataset = await scene(page, PATH);
  await page.getByRole("button", { name: /Atlas overview/ }).click();
  expect(has(page, "atlasLimb", "atlasFramework", "atlasResearch", "atlasFrom", "atlasTo")).toEqual([false, false, false, false, false]);
  const p = params(page);
  expect(JSON.parse(p.get("atlasPins"))).toEqual(["cmmc-2", "fedramp-rev5"]);
  expect(p.get("atlasContext")).toBe(CONTEXT);
  expect(p.get("atlasLayer")).toBe("publisher:DISA");
  expect(p.get("atlasDataset")).toBe(dataset);
  await expect(page.locator(".atl-tray")).toContainText("Pinned · 2");
});

test("Clear pins leaves shared ground and keeps focus, context, layer and the data version", async ({ page }) => {
  const dataset = await scene(page, { atlasResearch: "shared" });
  await page.getByRole("button", { name: "Clear pins" }).click();
  expect(has(page, "atlasPins", "atlasResearch")).toEqual([false, false]);
  const p = params(page);
  expect(p.get("atlasFramework")).toBe("disa-stig");
  expect(p.get("atlasContext")).toBe(CONTEXT);
  expect(p.get("atlasLayer")).toBe("publisher:DISA");
  expect(p.get("atlasDataset")).toBe(dataset);
  await expect(page.locator(".atl-tray")).toHaveCount(0);
});

test("Clear pins does not touch a path", async ({ page }) => {
  await scene(page, PATH);
  await page.getByRole("button", { name: "Clear pins" }).click();
  expect(params(page).has("atlasPins")).toBe(false);
  expect(params(page).get("atlasResearch")).toBe("path");
  expect(params(page).get("atlasFrom")).toBe("disa-cci");
  expect(params(page).get("atlasContext")).toBe(CONTEXT);
});

test("Clear context removes only the context", async ({ page }) => {
  const dataset = await scene(page, PATH);
  await page.getByRole("region", { name: "Current context" }).getByRole("button", { name: "Clear context" }).click();
  expect(params(page).has("atlasContext")).toBe(false);
  const p = params(page);
  expect(JSON.parse(p.get("atlasPins"))).toEqual(["cmmc-2", "fedramp-rev5"]);
  expect(p.get("atlasResearch")).toBe("path");
  expect([p.get("atlasFrom"), p.get("atlasTo")]).toEqual(["disa-cci", "disa-stig"]);
  expect(p.get("atlasFramework")).toBe("disa-stig");
  expect(p.get("atlasLayer")).toBe("publisher:DISA");
  expect(p.get("atlasDataset")).toBe(dataset);
});

test("Clear layer removes only the publisher layer", async ({ page }) => {
  const dataset = await scene(page, PATH);
  await page.getByRole("button", { name: "Clear layer" }).click();
  expect(params(page).has("atlasLayer")).toBe(false);
  const p = params(page);
  expect(JSON.parse(p.get("atlasPins"))).toEqual(["cmmc-2", "fedramp-rev5"]);
  expect(p.get("atlasContext")).toBe(CONTEXT);
  expect(p.get("atlasResearch")).toBe("path");
  expect(p.get("atlasFramework")).toBe("disa-stig");
  expect(p.get("atlasDataset")).toBe(dataset);
  await expect(page.getByRole("button", { name: "Clear layer" })).toHaveCount(0);
});

test("on a phone the same contextual actions are available and just as isolated", async ({ page }) => {
  await scene(page, PATH, 390);
  const actions = page.locator(".atl-m-actions");
  await expect(actions.getByRole("button", { name: "Atlas overview" })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Clear path" })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Clear layer" })).toBeVisible();
  await actions.getByRole("button", { name: "Clear path" }).click();
  expect(params(page).has("atlasResearch")).toBe(false);
  expect(params(page).get("atlasContext")).toBe(CONTEXT);
  expect(JSON.parse(params(page).get("atlasPins"))).toEqual(["cmmc-2", "fedramp-rev5"]);
  await page.locator(".atl-m-actions").getByRole("button", { name: "Clear layer" }).click();
  expect(params(page).has("atlasLayer")).toBe(false);
  expect(params(page).get("atlasContext")).toBe(CONTEXT);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

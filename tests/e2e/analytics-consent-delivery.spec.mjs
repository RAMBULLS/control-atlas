import { compactInlineScript } from "../../tools/record-delivery.mjs";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { appUrl } from "./support.mjs";

// Delivery proof only. .github/analytics/candidate.mjs retains the complete
// allowed-host qualification with actual SDK/collector and withdrawal checks.
// Every request here is fulfilled or aborted locally; no external service runs.
const source = readFileSync("src/public/analytics-consent.js", "utf8");
const origin = "https://atlas.rambulls.dev";
const beacon = "https://static.cloudflareinsights.com/beacon.min.js";

async function serve(context, page, baseURL, tamper = false) {
  const local = new URL(appUrl("/"), baseURL);
  expect(["localhost", "127.0.0.1", "[::1]"]).toContain(local.hostname);
  const candidate = await page.request.get(local.href);
  expect(candidate.ok()).toBe(true);
  const html = await candidate.text();
  const csp = html.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/g);
  expect(csp).toHaveLength(1);
  const scripts = [...html.matchAll(/<script[^>]*data-inline-consent[^>]*>([\s\S]*?)<\/script>/g)];
  expect(scripts).toHaveLength(1);
  const deliveredSource = compactInlineScript(source);
  expect(scripts[0][1]).toBe(deliveredSource);
  expect(csp[0]).toContain("'sha256-" + createHash("sha256").update(deliveredSource).digest("base64") + "'");
  expect(html).not.toMatch(/<script[^>]*src=["'][^"']*analytics-consent/);
  const stylesheet = await page.request.get(new URL("analytics-consent.css", local).href);
  expect(stylesheet.ok()).toBe(true);
  const css = await stylesheet.text();
  const styles = [...html.matchAll(/<style data-inline-consent-style>([\s\S]*?)<\/style>/g)];
  expect(styles).toHaveLength(1);
  expect(styles[0][1]).toBe(css);
  expect(html).not.toMatch(/<link[^>]*analytics-consent\.css/);
  // The original URL remains an actual served candidate asset for the existing
  // withdrawal qualification; only its automatic HTML dependency is removed.
  const standalone = await page.request.get(new URL("analytics-consent.js", local).href);
  expect(standalone.ok()).toBe(true);
  expect(await standalone.text()).toBe(source);
  const controller = tamper ? scripts[0][0].replace(deliveredSource, deliveredSource + "\n// unadmitted byte") : scripts[0][0];
  // Only the already-built consent element, CSP and stylesheet are isolated;
  // the actual emitted controller is never regenerated or re-hashed here.
  const fixture = `<!doctype html><html><head><meta charset="utf-8">${csp[0]}${styles[0][0]}${controller}</head><body><h1>Consent delivery</h1></body></html>`;
  const requests = [];
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    requests.push(url.href);
    if (url.pathname === "/consent-fixture" && ["atlas.rambulls.dev", "preview.example.test"].includes(url.hostname))
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: fixture });
    if (url.pathname === "/analytics-consent.js") return route.fulfill({ contentType: "application/javascript", body: source });
    if (url.pathname === "/analytics-consent.css") return route.fulfill({ contentType: "text/css", body: css });
    if (url.href === beacon) return route.fulfill({ contentType: "application/javascript", body: "globalThis.__fixtureBeaconLoads = (globalThis.__fixtureBeaconLoads || 0) + 1;" });
    return route.abort();
  });
  return requests;
}

test("first visit keeps the notice legible and all three choices in one row with site styles", async ({ context, page, baseURL }) => {
  const requests = await serve(context, page, baseURL);
  // The site's touch target styles also affect the inline notice. Serve the
  // real bundle in the isolated fixture, without contacting the public host.
  const local = new URL(appUrl("/"), baseURL);
  const bundle = await page.request.get(local.href);
  const html = await bundle.text();
  const styles = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*>/g)];
  expect(styles.length).toBeGreaterThan(0);
  await page.goto(origin + "/consent-fixture");
  for (const [link] of styles) {
    const href = link.match(/\bhref="([^"]+)"/)[1];
    const file = new URL(href, local);
    expect(file.origin).toBe(local.origin);
    const css = await page.request.get(file.href);
    expect(css.ok()).toBe(true);
    const url = new URL(file.pathname + file.search, origin).href;
    await page.route(url, route => route.fulfill({ response: css }));
    await page.addStyleTag({ url });
  }
  const banner = page.getByRole("region", { name: "Optional analytics" });
  const notice = banner.getByRole("link", { name: "Privacy notice" });
  const buttons = banner.getByRole("button");
  await expect(buttons).toHaveCount(3);
  for (const [width, height] of [[320, 568], [390, 844], [568, 320], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect(banner).toBeInViewport({ ratio: 1 });
    await expect(notice).toBeVisible();
    const layout = await buttons.evaluateAll(items => items.map(item => {
      const { top, width, height } = item.getBoundingClientRect();
      return { top, width, height, fits: item.scrollWidth <= item.clientWidth };
    }));
    expect(layout.every(b => b.fits && b.width >= 44 && b.height >= 44 && b.top === layout[0].top)).toBe(true);
    expect(Math.abs(layout[0].width - layout[1].width)).toBeLessThan(1);
    if (width <= 640) {
      const spacing = await notice.evaluate(link => {
        const range = globalThis.document.createRange();
        const text = link.firstChild;
        const start = text.textContent.search(/\S/);
        range.setStart(text, start);
        range.setEnd(text, start + 1);
        return range.getBoundingClientRect().left - link.getBoundingClientRect().left;
      });
      expect(spacing).toBeGreaterThan(0);
    }
  }
  await page.setViewportSize({ width: 320, height: 240 });
  const settings = banner.getByRole("button", { name: "Analytics settings" });
  await settings.click();
  const panel = page.getByRole("dialog", { name: "Analytics settings" });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();
  expect(requests.some(url => /cloudflareinsights|cdn-cgi\/rum/.test(url))).toBe(false);
});

for (const width of [390, 1440]) {
  test(`hashed consent delivery keeps immediate controls and explicit opt-in at ${width}px`, async ({ context, page, baseURL }) => {
    await page.setViewportSize({ width, height: 1000 });
    const requests = await serve(context, page, baseURL);
    await page.goto(origin + "/consent-fixture", { waitUntil: "load" });
    const banner = page.getByRole("region", { name: "Optional analytics", exact: true });
    const settings = page.getByRole("button", { name: "Analytics settings", exact: true });
    await expect(banner).toBeVisible();
    await expect(settings).toBeVisible();
    expect(await page.locator("script[data-inline-consent]").textContent()).toBe(compactInlineScript(source));
    await expect(page.locator("script[data-inline-consent]")).toHaveAttribute("data-hostname", "atlas.rambulls.dev");
    expect(requests.some(url => /analytics-consent\.js|cloudflareinsights/.test(url))).toBe(false);
    await settings.click();
    const panel = page.getByRole("dialog", { name: "Analytics settings", exact: true });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("button", { name: "Allow analytics", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(settings).toBeFocused();
    await banner.getByRole("button", { name: "Allow analytics", exact: true }).click();
    await expect.poll(() => page.evaluate(() => globalThis.__fixtureBeaconLoads || 0)).toBe(1);
    expect(requests.filter(url => url === beacon)).toHaveLength(1);
    await settings.click();
    await panel.getByRole("button", { name: "Decline", exact: true }).click();
    expect(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem("rambulls.analytics.choice")).choice)).toBe("deny");
    expect(await page.evaluate(() => [...globalThis.document.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')].some(meta => meta.getAttribute("content") === "connect-src 'self'"))).toBe(true);
    expect(await page.evaluate(async () => { try { await globalThis.fetch("https://cloudflareinsights.com/cdn-cgi/rum", { method: "POST", body: "{}" }); return false; } catch { return true; } })).toBe(true);
    expect(await page.evaluate(async () => (await globalThis.fetch("/analytics-consent.js")).status)).toBe(200);
    // Reset through a real same-origin second-tab storage event, as in the
    // existing candidate qualification; no synthetic privacy state is inferred.
    await panel.getByRole("button", { name: "Close", exact: true }).click();
    const other = await context.newPage();
    await other.goto(origin + "/consent-fixture");
    await other.evaluate(() => globalThis.localStorage.removeItem("rambulls.analytics.choice"));
    await expect(banner).toBeVisible();
    expect(requests.filter(url => url === beacon)).toHaveLength(1);
    expect(requests.some(url => url.includes("/cdn-cgi/rum"))).toBe(false);
    await other.close();
    // Re-evaluation cannot duplicate controls or restart a withdrawn beacon.
    await page.evaluate(() => {
      const original = globalThis.document.querySelector("script[data-inline-consent]");
      const copy = globalThis.document.createElement("script");
      copy.textContent = original.textContent;
      const host = original.getAttribute("data-hostname");
      const projectKey = original.getAttribute("data-token");
      if (!host || !projectKey) throw new Error("Consent attributes are missing");
      copy.setAttribute("data-hostname", host);
      copy.setAttribute("data-token", projectKey);
      globalThis.document.head.appendChild(copy);
    });
    await expect(page.locator("#rb-analytics-root")).toHaveCount(1);
    expect(requests.filter(url => url === beacon)).toHaveLength(1);
  });
}

test("inline consent preserves privacy signals and unsupported-host guards", async ({ browser, baseURL }) => {
  for (const { url, signal } of [
    { url: "https://preview.example.test/consent-fixture", signal: "" },
    { url: "http://atlas.rambulls.dev/consent-fixture", signal: "" },
    { url: origin + "/consent-fixture", signal: "gpc" },
    { url: origin + "/consent-fixture", signal: "dnt" },
  ]) {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      const page = await context.newPage();
      const requests = await serve(context, page, baseURL);
      if (signal) await page.addInitScript(signal => {
        globalThis.localStorage.setItem("rambulls.analytics.choice", JSON.stringify({ version: 1, choice: "allow", expiresAt: Date.now() + 86400000 }));
        if (signal === "gpc") Object.defineProperty(globalThis.navigator, "globalPrivacyControl", { value: true, configurable: true });
        else Object.defineProperty(globalThis.navigator, "doNotTrack", { value: "1", configurable: true });
      }, signal);
      await page.goto(url, { waitUntil: "load" });
      if (new URL(url).origin === origin) {
        await page.getByRole("button", { name: "Analytics settings", exact: true }).click();
        await expect(page.locator("#rb-panel-allow")).toBeDisabled();
        await expect(page.locator("#rb-analytics-desc")).toContainText("strictly disabled");
      } else await expect(page.locator("#rb-analytics-root")).toHaveCount(0);
      expect(requests.some(url => /analytics-consent\.js|cloudflareinsights/.test(url))).toBe(false);
    } finally { await context.close(); }
  }
});

test("a modified inline controller is blocked by the actual CSP hash", async ({ context, page, baseURL }) => {
  const requests = await serve(context, page, baseURL, true);
  await page.addInitScript(() => {
    globalThis.__consentViolations = [];
    globalThis.document.addEventListener("securitypolicyviolation", event => globalThis.__consentViolations.push({ blocked: event.blockedURI, directive: event.effectiveDirective }));
  });
  await page.goto(origin + "/consent-fixture", { waitUntil: "load" });
  await expect.poll(() => page.evaluate(() => globalThis.__consentViolations.some(event => event.blocked === "inline" && event.directive.startsWith("script-src")))).toBe(true);
  await expect(page.locator("#rb-analytics-root")).toHaveCount(0);
  expect(requests.some(url => /analytics-consent\.js|cloudflareinsights/.test(url))).toBe(false);
});


test("expired and invalid future consent cannot start analytics", async ({ browser, baseURL }) => {
  for (const expiresAt of [Date.now() - 1, Date.now() + 366 * 86400000]) {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      const page = await context.newPage();
      const requests = await serve(context, page, baseURL);
      await page.addInitScript(expiresAt => globalThis.localStorage.setItem("rambulls.analytics.choice", JSON.stringify({ version: 1, choice: "allow", expiresAt })), expiresAt);
      await page.goto(origin + "/consent-fixture", { waitUntil: "load" });
      await expect(page.getByRole("region", { name: "Optional analytics", exact: true })).toBeVisible();
      expect(requests.some(url => /cloudflareinsights/.test(url))).toBe(false);
    } finally { await context.close(); }
  }
});

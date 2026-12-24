import { expect, test } from "@playwright/test";

import { readServedArtifact, attachPageDiagnostics, gotoApp, waitForAppReady } from "./support.mjs";

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("WS1 Home discovery cards lead with the question, not the record count", async ({ page }) => {
  await gotoApp(page, "/#/");
  await waitForAppReady(page, { allowPartial: true });
  const home = page.locator(".home-curated");
  await expect(home.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(home.locator(".home-search input")).toBeVisible();
  await expect(home.locator(".home-cartography [role=button]")).toHaveCount(9);
  await expect(home.locator(".home-library__count, .home-tools, .home-ecosystem-authorities")).toHaveCount(0);
  const hierarchy = await home.evaluate(element => ({
    heading: Number.parseFloat(globalThis.getComputedStyle(element.querySelector('h1')).fontSize),
    supporting: Number.parseFloat(globalThis.getComputedStyle(element.querySelector('.home-map-inspector p')).fontSize),
  }));
  expect(hierarchy.heading).toBeGreaterThan(hierarchy.supporting);
  const topic = home.locator('.home-cartography [role="button"]').first();
  await topic.press("Enter");
  await expect(topic).toHaveAttribute("aria-pressed", "true");
  await expect(home.locator(".home-map-inspector a")).toHaveAttribute("href", /atlasLimb=/);
});

test("WS1 decorative surfaces resolve to one teal accent", async ({ page }) => {
  await gotoApp(page, "/#/");
  await waitForAppReady(page, { allowPartial: true });

  const aliases = await page.evaluate(() => {
    const style = globalThis.getComputedStyle(globalThis.document.documentElement);
    return [
      "--ca-accent",
      "--ca-primary",
      "--ca-secondary",
      "--ca-link",
      "--ca-priority",
      "--ca-info",
    ].map((token) => style.getPropertyValue(token).trim());
  });
  expect(new Set(aliases).size).toBe(1);

  const editorial = await page.evaluate(() =>
    globalThis.getComputedStyle(globalThis.document.documentElement).getPropertyValue("--ca-editorial").trim(),
  );
  expect(editorial).not.toBe(aliases[0]);

  // The two editorial destination actions share the product link accent.
  const cardAccentColors = await page.locator('.home-editorial a[href="#/pulse"], .home-editorial a[href="#/resources"]').evaluateAll(
    (actions) => actions.map((action) => globalThis.getComputedStyle(action).color),
  );
  expect(cardAccentColors.length).toBeGreaterThan(0);
  expect(new Set(cardAccentColors).size).toBe(1);
});

test("WS1 Atlas names every publication with its publisher and counts its authorities", async ({ page }) => {
  test.setTimeout(120_000);
  await gotoApp(page, "/#/atlas");
  await waitForAppReady(page, { allowPartial: true });

  const map = page.locator(".terr");
  await expect(map).toBeVisible({ timeout: 60_000 });

  // Every publication is a landmark that states its name, publisher and territory
  // to assistive technology and never depends on hover.
  const labels = await map.locator(".lm").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") || ""));
  const { atlas_spine } = await readServedArtifact(page, "atlas-spine.json");
  const catalogIds = atlas_spine.entries.filter(entry => entry.node_type === "catalog").map(entry => entry.id.split(":")[0]);
  expect(labels).toHaveLength(catalogIds.length);
  expect(await map.locator(".lm").evaluateAll(elements => elements.map(element => element.getAttribute("data-landmark")).sort())).toEqual(catalogIds.sort());
  for (const label of labels) expect(label).toMatch(/, .+, .+, .+ territory/);
  for (const publisher of ["NIST", "DISA", "MITRE", "FedRAMP"]) {
    expect(labels.some((label) => label.includes(`, ${publisher}`)) || labels.some((label) => label.includes(publisher)), `${publisher} landmark`).toBe(true);
  }

  // Policy documents are obligations, not publishers: counted and listed under a secondary
  // control, never drawn or openable as a place on the map.
  await expect(map.locator('[data-landmark^="authority-"], .shore')).toHaveCount(0);
  const policy = page.getByRole("button", { name: "Policy & directives" });
  await expect(policy).toBeVisible();
  await policy.click();
  const list = page.getByRole("region", { name: /^Policy & directives · \d+$/ });
  await expect(list).toContainText("DoDI 8510.01");
  // The only buttons inside open the publications that cite a document, not the document as a place.
  for (const name of await list.locator("button").allTextContents()) expect(labels.some((label) => label.startsWith(`${name},`))).toBe(true);
});

test("WS1 no palette token lands in the purple range Orbital forbids", async ({ page }) => {
  await gotoApp(page, "/#/atlas");
  await waitForAppReady(page, { allowPartial: true });

  const offenders = await page.evaluate(() => {
    const style = globalThis.getComputedStyle(globalThis.document.documentElement);
    const hueOf = (value) => {
      const match = value.match(/#([0-9a-f]{6})/i);
      if (!match) return null;
      const hex = match[1];
      const red = Number.parseInt(hex.slice(0, 2), 16) / 255;
      const green = Number.parseInt(hex.slice(2, 4), 16) / 255;
      const blue = Number.parseInt(hex.slice(4, 6), 16) / 255;
      const max = Math.max(red, green, blue);
      const min = Math.min(red, green, blue);
      const delta = max - min;
      if (delta < 0.08) return null;
      let hue;
      if (max === red) hue = ((green - blue) / delta) % 6;
      else if (max === green) hue = (blue - red) / delta + 2;
      else hue = (red - green) / delta + 4;
      hue *= 60;
      return hue < 0 ? hue + 360 : hue;
    };
    const found = [];
    for (const sheet of Array.from(globalThis.document.styleSheets)) {
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(rules || [])) {
        const styleRule = /** @type {CSSStyleRule} */ (rule);
        if (!styleRule.style || styleRule.selectorText !== ":root") continue;
        for (const property of Array.from(styleRule.style)) {
          if (!property.startsWith("--")) continue;
          const hue = hueOf(style.getPropertyValue(property).trim());
          if (hue !== null && hue >= 255 && hue <= 330) {
            found.push(`${property}: ${style.getPropertyValue(property).trim()}`);
          }
        }
      }
    }
    return found;
  });

  expect(offenders, `purple tokens: ${offenders.join(", ")}`).toEqual([]);
});

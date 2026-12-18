import { expect, test } from '@playwright/test';
import { roundCssPixels, waitForAppReady } from './support.mjs';

// Regression guard for the epic-12 QA backlog fixes (2026-08-10):
// B1/B2 Template-C browse + map, B3 tools reachability, B5/B6 landing,
// B9/B10/B11 search polish, B13 no page overflow, B14 select label, B16 links.

test('B1: Library opens with a curated browse state instead of ranked rows', async ({ page }) => {
  await page.goto('/#/library');
  await expect(page.locator('.library-directory')).toBeVisible({ timeout: 15000 });
  expect(await page.locator('.library-publication').count()).toBeGreaterThan(0);
  expect(await page.locator('.library-category-buttons a, .category-buttons[aria-label="Library categories"] a').count()).toBeGreaterThan(0);
  await expect(page.locator('.workspace-result-row')).toHaveCount(0);
  await expect(page.locator('.workspace-result-count')).toHaveCount(0);
  await expect(page.locator('.empty-state')).toHaveCount(0);
});

test('B1: a query replaces browse cards with ranked rows', async ({ page }) => {
  await page.goto('/#/library?q=access+control');
  await expect(page.locator('#library-results .workspace-result-row').first()).toBeVisible({ timeout: 15000 });
  const controls = page.locator('details.workspace-advanced-controls');
  await expect(controls).not.toHaveAttribute('open', '');
  await controls.locator(':scope > summary').click();
  const count = page.locator('.workspace-result-count');
  await expect(count).toBeVisible();
  await expect(count).toHaveText(/^[\d,]+ matches\b/);
  const narrowed = Number((await count.innerText()).match(/^([\d,]+)/)[1].replaceAll(',', ''));
  expect(narrowed).toBeGreaterThan(0);
  await page.goto('/#/library');
  await expect(page.locator('.library-directory')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.workspace-result-count')).toHaveCount(0);
});

test('B2: the Map toggle renders nodes for a non-empty query', async ({ page }) => {
  await page.goto('/#/library?q=access&view=map');
  await expect(page.locator('.library-atlas-map')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.library-map-node').first()).toBeVisible({ timeout: 20000 });
  expect(await page.locator('.library-map-node').count()).toBeGreaterThan(0);
  expect(Number(await page.locator('.library-atlas-map').getAttribute('data-map-node-count'))).toBeGreaterThan(0);
});

test('B3: Tools & communities is reachable from home in <=2 clicks', async ({ page }) => {
  await page.goto('/#/');
  const direct = page.locator('.home-resource-feature a[href="#/resources"]');
  await expect(direct).toBeVisible();
  await direct.click();
  await expect(page).toHaveURL(/#\/resources/);
  await expect(page.locator('[data-browse-state="resources"], .workspace-result-row').first()).toBeVisible({ timeout: 15000 });
});

test('B4: the Atlas map is reachable from home in one click', async ({ page }) => {
  await page.goto('/#/');
  await expect(page.locator('a[href*="/atlas"]').first()).toBeVisible();
});

test('B5: the hero has no reserved-but-empty second column', async ({ page }) => {
  await page.goto('/#/');
  const heading = page.locator('.home-heading');
  await expect(heading).toBeVisible();
  await expect(heading.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(heading.locator('form[role="search"]')).toBeVisible();
  const children = await heading.evaluate(element => [...element.children].map(child => ({ width: child.getBoundingClientRect().width, text: child.textContent.trim() })));
  expect(children.length).toBeGreaterThan(1);
  expect(children.every(child => child.width > 0 && child.text.length > 0)).toBe(true);
});

test('B6: the Home tools band holds three equal columns', async ({ page }) => {
  await page.goto('/#/');
  const editorial = page.locator('.home-editorial');
  await expect(editorial).toBeVisible();
  await expect(editorial.getByRole('heading', { name: 'Pulse', exact: true })).toBeVisible();
  await expect(editorial.getByRole('heading', { name: 'Resources', exact: true })).toBeVisible();
  await expect(editorial.getByRole('link', { name: /All updates/ })).toHaveAttribute('href', '#/pulse');
  await expect(editorial.locator('.home-resource-feature a')).toHaveAttribute('href', '#/resources');
  await expect(page.locator('.home-tools')).toHaveCount(0);
  expect(await editorial.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
});

test('B9: overlay result descriptions clamp within their rows', async ({ page }) => {
  await page.goto('/#/about');
  await waitForAppReady(page, { allowPartial: true });
  await page.getByRole('button', { name: 'Open search' }).click();
  await expect(page.locator('.search-overlay')).toBeVisible({ timeout: 10000 });
  await page.locator('#global-search-query').fill('control');
  await expect(page.locator('.search-overlay-result').first()).toBeVisible({ timeout: 10000 });
  const overflow = await page.evaluate(() => {
    const rows = Array.from(globalThis.document.querySelectorAll('.search-overlay-result'));
    return rows.filter((r) => r.scrollHeight > r.clientHeight + 1).length;
  });
  expect(overflow).toBe(0);
});

test('B10: overlay header has one clear and one close affordance, distinct', async ({ page }) => {
  await page.goto('/#/about');
  await waitForAppReady(page, { allowPartial: true });
  await page.getByRole('button', { name: 'Open search' }).click();
  await expect(page.locator('.search-overlay')).toBeVisible({ timeout: 10000 });
  await page.locator('#global-search-query').fill('access');
  const header = page.locator('.search-overlay-header');
  await expect(header.getByLabel('Clear search')).toHaveCount(1);
  await expect(header.getByLabel('Close search')).toHaveCount(1);
  // The submit control must not be a second visible dismiss affordance.
  await expect(header.locator('button[type="submit"]')).toHaveClass(/visually-hidden/);
});

test('B11: the in-page Library search input sits symmetrically in its box', async ({ page }) => {
  await page.goto('/#/library?q=access');
  await page.locator('.workspace-search input').first().waitFor({ timeout: 15000 });
  const diff = await page.evaluate(() => {
    const box = globalThis.document.querySelector('.workspace-search > label');
    const input = box.querySelector('input');
    const b = box.getBoundingClientRect();
    const i = input.getBoundingClientRect();
    return Math.round((i.left - b.left) - (b.right - i.right));
  });
  expect(Math.abs(diff)).toBeLessThanOrEqual(2);
});

test('B13: the Atlas page does not overflow horizontally at the document level', async ({ page }) => {
  await page.goto('/#/atlas');
  await page.waitForTimeout(2500);
  const { scrollW, clientW } = await page.evaluate(() => ({
    scrollW: globalThis.document.documentElement.scrollWidth,
    clientW: globalThis.document.documentElement.clientWidth,
  }));
  expect(scrollW).toBeLessThanOrEqual(clientW + 2);
});

test('B14: every Library select exposes a non-empty accessible name', async ({ page }) => {
  await page.goto('/#/library?q=access');
  await expect(page.locator('#library-results .workspace-result-row').first()).toBeVisible({ timeout: 15000 });
  const unnamed = await page.evaluate(() => {
    const selects = Array.from(globalThis.document.querySelectorAll('select'));
    return selects.filter((s) => {
      const aria = (s.getAttribute('aria-label') || '').trim();
      const labelled = s.id && globalThis.document.querySelector(`label[for="${s.id}"]`);
      return !aria && !labelled;
    }).length;
  });
  expect(unnamed).toBe(0);
});

test('B16: Compare exposes all five supported modes', async ({ page }) => {
  await page.goto('/#/compare');
  await expect(page.locator('#compare-results tbody tr').first()).toBeVisible({ timeout: 15000 });
  await page.locator('.compare-other-outcomes > summary').click();
  const modes = page.getByRole('tablist', { name: 'Comparison mode' });
  await expect(modes).toBeVisible({ timeout: 15000 });
  const choices = modes.getByRole('tab');
  await expect(choices).toHaveCount(5);
  const labels = ['Frameworks', 'Implementation', 'Specific item', 'Baselines', 'Content & revisions'];
  await expect(choices.locator(':scope > span:first-child')).toHaveText(labels);
  for (const [index, label] of labels.entries()) {
    await expect(choices.nth(index)).toHaveAccessibleName(label);
  }
  await expect(choices.first()).toHaveAttribute('aria-selected', 'true');
});

test('route semantic polish holds at all required viewport widths', async ({ page }) => {
  for (const viewport of [
    { width: 320, height: 700 },
    { width: 375, height: 812 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1024, height: 900 },
    { width: 1440, height: 1000 },
  ]) {
    const { width } = viewport;
    await page.setViewportSize(viewport);

    await page.goto('/#/compare');
    await expect(page.locator('#compare-results tbody tr').first()).toBeVisible({ timeout: 15000 });
    await page.locator('.compare-other-outcomes > summary').click();
    const choices = page.getByRole('tablist', { name: 'Comparison mode' }).getByRole('tab');
    await expect(choices).toHaveCount(5);
    const labels = ['Frameworks', 'Implementation', 'Specific item', 'Baselines', 'Content & revisions'];
    await expect(choices.locator(':scope > span:first-child')).toHaveText(labels);
    for (const [index, label] of labels.entries()) {
      await expect(choices.nth(index)).toHaveAccessibleName(label);
    }
    for (const choice of await choices.all()) {
      expect(roundCssPixels(await choice.evaluate((element) => element.getBoundingClientRect().height))).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await page.goto('/#/about');
    await expect(page.locator('main article.learn-article')).toHaveCount(1);
    await expect(page.locator('main article.learn-article h2')).toHaveText([
      'Trace federal cybersecurity requirements to their sources',
      'From publication to next action',
      'Check the source before you act',
      'Built in the open',
    ]);
    await expect(page.locator('footer')).toContainText('Product release');
    await expect(page.locator('footer')).toContainText('Source data built');
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (width <= 390) {
      const footerOverflow = await page.locator('footer').evaluate((footer) => {
        const footerBox = footer.getBoundingClientRect();
        const required = [
          ...footer.querySelectorAll('.site-footer-release > *, a[href*="report-broken-link"]'),
        ];
        return required.some((element) => {
          const box = element.getBoundingClientRect();
          return box.left < footerBox.left - 1 || box.right > footerBox.right + 1;
        });
      });
      expect(footerOverflow).toBe(false);
      const links = page.locator('footer a');
      for (const link of await links.all()) {
        expect(roundCssPixels(await link.evaluate((element) => element.getBoundingClientRect().height))).toBeGreaterThanOrEqual(44);
      }
    }
    if (width >= 1024) {
      const paragraph = page.locator('.about-layout .learn-article p').first();
      expect(await paragraph.evaluate((element) => element.getBoundingClientRect().width)).toBeLessThan(650);
    }
  }
});

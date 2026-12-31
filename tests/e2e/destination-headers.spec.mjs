import { expect, test } from '@playwright/test';
import { SITE_COPY, FIRST_PAINT_ROUTE_COPY } from '../../src/shared/site-copy.mjs';
import { gotoApp, waitForAppReady, dismissOnboarding, readServedArtifact } from './support.mjs';

const destinations = [
  ['atlas', '/atlas'], ['library', '/library'], ['compare', '/compare'],
  ['resources', '/resources'], ['pulse', '/pulse'], ['sources', '/sources'],
];
test('cold and hydrated destination copy share the exact approved title and action sentence', () => {
  for (const [key] of destinations) {
    expect(FIRST_PAINT_ROUTE_COPY[key].title).toBe(SITE_COPY.routes[key].title);
    expect(FIRST_PAINT_ROUTE_COPY[key].summary).toBe(SITE_COPY.routes[key].purpose);
  }
  expect(SITE_COPY.routes.resources.purpose).toBe('Find tools, official sites and practitioner communities.');
  expect(SITE_COPY.routes.sources.purpose).toBe('Browse the original publications and source files.');
});
for (const width of [320, 390, 768, 1058, 1280, 1440]) test(`primary destinations keep shared headers and six native navigation links at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  for (const [key, path] of destinations) {
    await gotoApp(page, '/#' + path);
    await waitForAppReady(page);
    await dismissOnboarding(page);
    await expect(page.getByRole('heading', { level: 1, name: SITE_COPY.routes[key].title, exact: true })).toBeVisible({ timeout: 30000 });
    const summaries = page.locator('[data-route-primary-header] .page-summary');
    await expect(summaries.filter({ hasText: SITE_COPY.routes[key].purpose }).first()).toBeVisible();
    const typography = await page.locator('[data-route-primary-header] h1').evaluate(element => ({
      family: globalThis.getComputedStyle(element).fontFamily,
      left: element.getBoundingClientRect().left,
      width: element.getBoundingClientRect().width,
    }));
    expect(typography.family).toMatch(/Oswald|ca-font-display/);
    expect(typography.left).toBeGreaterThan(0);
    expect(typography.left + typography.width).toBeLessThanOrEqual(width);
    const nav = page.getByRole('navigation', { name: 'Primary navigation', exact: true });
    for (const label of ['Home', 'Atlas', 'Library', 'Compare', 'Resources', 'Pulse']) {
      const link = nav.getByRole('link', { name: label, exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', /^#\//);
      expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.locator('html').evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test('Pulse category and benchmark destination survive a return visit', async ({ page }) => {
  await gotoApp(page, '/#/pulse?category=Databases');
  await waitForAppReady(page);
  const { briefing } = await readServedArtifact(page, 'pulse.json');
  const event = briefing.find(row => row.topic === 'Databases' &&
    row.destination?.patch?.catalog === 'disa-stig' && row.destination.patch.edition);
  const heading = page.getByRole('heading', { name: event.title, exact: true });
  await expect(heading).toBeVisible();
  const open = page.locator('.pulse-date > ul > li').filter({ has: heading })
    .getByRole('link', { name: 'Read in Atlas', exact: true });
  await expect(open).toHaveAttribute('href', /library\/publication\/disa-stig.*family=/);
  await expect(open).toHaveAttribute('href', event.destination.href);
  await open.click();
  await waitForAppReady(page);
  await expect(page).toHaveURL(url => url.hash === event.destination.href);
  const { family, edition } = event.destination.patch;
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toBeVisible();
  expect((await title.getAttribute('title')) || await title.innerText()).toBe(family);
  await expect(page.locator('.catalog-benchmark-scope')).toContainText(edition);
  await page.goBack();
  await waitForAppReady(page);
  await expect(page).toHaveURL(/pulse\?category=Databases/);
  await expect(open).toBeFocused();
});


test('a direct Pulse category and Back reveal the active choice after asynchronous items arrive', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, '/#/pulse?category=Databases');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const nav = page.getByRole('navigation', { name: 'Pulse categories' });
  const selected = nav.getByRole('link', { name: 'Databases', exact: true });
  const fullyVisible = () => selected.evaluate(element => {
    const parent = element.parentElement.getBoundingClientRect();
    const link = element.getBoundingClientRect();
    return link.left >= parent.left - 1 && link.right <= parent.right + 1;
  });
  await expect(selected).toHaveAttribute('aria-current', 'page');
  await expect.poll(fullyVisible).toBe(true);
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Library', exact: true }).click();
  await waitForAppReady(page);
  await page.goBack();
  await waitForAppReady(page);
  await expect(selected).toHaveAttribute('aria-current', 'page');
  await expect.poll(fullyVisible).toBe(true);
  // Moving this strip manually must not move the document or be undone on resize.
  const y = await page.evaluate(() => globalThis.scrollY);
  await nav.hover();
  await page.mouse.wheel(-800, 0);
  await expect.poll(() => nav.evaluate(element => element.scrollLeft)).toBe(0);
  await page.setViewportSize({ width: 375, height: 844 });
  await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))));
  await expect.poll(() => nav.evaluate(element => element.scrollLeft)).toBe(0);
  expect(await page.evaluate(() => globalThis.scrollY)).toBe(y);
});

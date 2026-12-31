import { mkdir } from 'node:fs/promises';
import { citedStigTrail } from './stig-evidence.mjs';
import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { readServedArtifact, dismissOnboarding, waitForAppReady } from './support.mjs';

async function openStableWorkspace(page, route, viewport) {
  await page.setViewportSize(viewport);
  await page.goto(`/${route}`);
  await expect(page.locator('#workspace')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({
    content: `
      .brand-key-word { visibility: hidden !important; }
      *, *::before, *::after {
        animation-duration: 0s !important;
        transition-duration: 0s !important;
      }
    `,
  });
}

test('resource directory desktop composition', async ({ page }) => {
  await openStableWorkspace(page, '#/resources', { width: 1440, height: 1000 });
  await waitForAppReady(page);
  await expect(page.getByRole('heading', { name: 'Resources', exact: true, level: 1 })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Resources', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Resource categories' })).toBeVisible();
  await expect(page.locator('.workspace-result-row--resource').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Browse by Collection' })).toHaveCount(0);
  const masthead = await page.locator('[data-static-route]').boundingBox();
  const workspace = await page.locator('#workspace').boundingBox();
  expect(masthead).not.toBeNull();
  expect(workspace).not.toBeNull();
  const x = Math.floor(Math.min(masthead.x, workspace.x));
  const y = Math.floor(Math.min(masthead.y, workspace.y));
  const right = Math.ceil(Math.max(masthead.x + masthead.width, workspace.x + workspace.width));
  const bottom = Math.ceil(Math.max(masthead.y + masthead.height, workspace.y + workspace.height));
  const rows = page.locator('.resource-catalog-grid [data-resource-id]');
  const index = await readServedArtifact(page, 'commons-search-index.json');
  await expect(rows).toHaveCount(index.documents.length);
  const rowIds = await rows.evaluateAll(elements => elements.map(element => element.getAttribute('data-resource-id')));
  expect(rowIds.sort()).toEqual(index.documents.map(item => item.id).sort());
  // Keep the complete composition at its native scale. Very tall Chromium captures
  // can fail before returning pixels; adjoining tiles keep every pixel under review.
  const samplePath = test.info().snapshotPath('resources-desktop-01.png');
  const suffix = basename(samplePath).split('resources-desktop-01')[1];
  // Read before missing-baseline capture can write anything. A removed whole tile
  // or a changed final tile therefore still requires an explicit review decision.
  await mkdir(dirname(samplePath), { recursive: true });
  const baselineTiles = readdirSync(dirname(samplePath)).filter(name => name.startsWith('resources-desktop-') &&
    name.endsWith(suffix) && /^\d{2,}$/.test(name.slice('resources-desktop-'.length, -suffix.length))).sort();
  const expectedTiles = [];
  let coveredThrough = y;
  for (let top = y, part = 1; top < bottom; part += 1) {
    expect(top).toBe(coveredThrough);
    const viewport = await page.evaluate(async targetTop => {
      const obstruction = () => Math.ceil(Math.max(0, ...[
        ...globalThis.document.querySelectorAll('.site-header, .orbital-context-bar'),
      ].map(element => {
        const style = globalThis.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (style.position === 'fixed' || style.position === 'sticky') && rect.top <= 160 && rect.height > 0
          ? rect.bottom : 0;
      })));
      globalThis.scrollTo({ top: Math.max(0, targetTop - obstruction()), behavior: 'instant' });
      await new Promise(resolve => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)));
      return { scrollY: globalThis.scrollY, height: globalThis.innerHeight, obstruction: obstruction() };
    }, top);
    const clipTop = top - viewport.scrollY;
    expect(clipTop).toBeGreaterThanOrEqual(viewport.obstruction);
    const height = Math.min(viewport.height - clipTop, bottom - top);
    expect(height).toBeGreaterThan(0);
    expect(height).toBeLessThanOrEqual(1000);
    const name = `resources-desktop-${String(part).padStart(2, '0')}.png`;
    expectedTiles.push(basename(test.info().snapshotPath(name)));
    // The installed Playwright viewport path clips relative to the visible viewport.
    // It avoids the failing beyond-viewport capture path without shrinking the image.
    await expect.soft(page).toHaveScreenshot(name, {
      fullPage: false, clip: { x, y: clipTop, width: right - x, height },
    });
    coveredThrough = top + height;
    top = coveredThrough;
  }
  expect(coveredThrough).toBe(bottom);
  expect(baselineTiles).toEqual(expectedTiles.sort());
});

test('source register desktop composition', async ({ page }) => {
  await openStableWorkspace(page, '#/sources', { width: 1440, height: 1000 });
  await expect(page.getByRole('heading', { name: 'Sources' })).toBeVisible();
  await page.locator('.source-title-link').first().click();
  const register = page.locator('.sources-table-panel');
  const evidence = page.locator('.sources-inspector-pane');
  await expect(register).toBeVisible();
  await expect(evidence).toBeVisible();
  const [registerBox, evidenceBox, viewportMetrics] = await Promise.all([
    register.boundingBox(), evidence.boundingBox(),
    page.evaluate(() => ({ clientWidth: globalThis.document.documentElement.clientWidth, scrollWidth: globalThis.document.documentElement.scrollWidth })),
  ]);
  expect(registerBox, 'the publication register needs a measurable desktop region').not.toBeNull();
  expect(evidenceBox, 'the selected-publication evidence panel needs a measurable desktop region').not.toBeNull();
  expect(registerBox.width, 'the publication register should remain the primary reading surface').toBeGreaterThan(evidenceBox.width * 1.75);
  expect(evidenceBox.x - (registerBox.x + registerBox.width), 'the two reading surfaces need a visible gutter').toBeGreaterThanOrEqual(16);
  expect(evidenceBox.x + evidenceBox.width, 'the evidence panel must stay inside the viewport').toBeLessThanOrEqual(viewportMetrics.clientWidth);
  expect(viewportMetrics.scrollWidth, 'the desktop composition must not clip horizontally').toBe(viewportMetrics.clientWidth);
});

test('resource directory mobile composition', async ({ page }) => {
  await openStableWorkspace(page, '#/resources?showAll=true', { width: 390, height: 844 });
  await expect(page.locator('.workspace-result-list')).toBeVisible();
  await expect(page).toHaveScreenshot('resources-mobile.png', { fullPage: false });
});

// New record compositions have no approved committed pixel baseline yet.
// Save review-only evidence in a separate artifact subdirectory; never overwrite
// a committed baseline or call a captured image a visual acceptance result.
// The required issue-254 matrix checks real geometry, interactions and content.
async function captureReviewImage(subject, name) {
  const path = join(import.meta.dirname, 'visual-regression.spec.mjs-snapshots', 'review-only', name);
  await mkdir(dirname(path), { recursive: true });
  await subject.screenshot({ path, animations: 'disabled' });
  await test.info().attach(name, { path, contentType: 'image/png' });
}

const records = [
  ['stig', '#/record/disa-stig/V-205646'],
  ['control', '#/record/nist-800-53/AC-2'],
  ['cci', '#/record/disa-cci/CCI-000366'],
  ['container', '#/record/nist-800-53/FAMILY-AC'],
  ['publication', '#/record/dod-zt/DOC-OVERLAYS'],
  ['assessment', '#/record/nist-800-53a/AC-1'],
  ['implementation', '#/record/nist-zt/SP180035-E1B1'],
];

for (const [name, route] of records) {
  for (const width of [375, 1440]) {
    test(`record visual review evidence: ${name} at ${width}`, async ({ page }) => {
      await openStableWorkspace(page, route, { width, height: width === 375 ? 844 : 1100 });
      await waitForAppReady(page, { allowPartial: true });
      await dismissOnboarding(page);
      await expect(page.locator('[data-template="E"]')).toBeVisible();
      await expect(page.locator('[data-record-source-error]')).toHaveCount(0);
      await captureReviewImage(page, `record-${name}-${width}.png`);
      if (name === 'stig') {
        const rail = page.locator('.record-template-sidebar');
        if (width === 375) {
          await expect(rail.getByRole("link", { name: "Report an issue" })).toBeVisible();
          await expect(rail.locator("details[open]")).toHaveCount(0);
          await captureReviewImage(rail, 'record-stig-mobile-utilities.png');
          await rail.locator('[data-rail-section="about-this-record"] > summary').click();
          await captureReviewImage(rail, 'record-stig-mobile-utilities-expanded.png');
        } else {
          await captureReviewImage(rail, 'record-stig-desktop-utilities.png');
        }
      }
    });
  }
}

test('resource discovery tags share the compact record treatment', async ({ page }) => {
  await openStableWorkspace(page, '#/resources/tool-cisa-cset', { width: 375, height: 844 });
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  await expect(page.locator('[data-discovery-tags]')).toHaveCount(1);
  await captureReviewImage(page.locator('.ca-record-tags'), 'resource-detail-mobile-tags.png');
});

for (const width of [375, 1440]) {
  test(`Atlas research review evidence at ${width}`, async ({ page }) => {
    const { start, cci, control } = citedStigTrail();
    const target = `nist-800-53:${control}`;
    const params = new URLSearchParams({ atlasResearch: 'path', atlasPins: JSON.stringify([start, target]),
      atlasFrom: start, atlasTo: target, atlasHops: '2' });
    await openStableWorkspace(page, `#/atlas?${params}`, { width, height: width === 375 ? 844 : 1100 });
    await waitForAppReady(page);
    await dismissOnboarding(page);
    await expect(page.locator('.atl-steps')).toContainText(cci, { timeout: 60000 });
    await expect(page.locator('.atl-steps li').last().locator('b')).toHaveText(control);
    await captureReviewImage(page, `atlas-research-${width}.png`);
    await captureReviewImage(page.locator('.atl-steps'), `atlas-research-path-${width}.png`);
    await page.locator('.atl-steps__seg').last().click();
    await expect(page.locator('.atl-card').first()).toContainText('Why connected');
    await captureReviewImage(page.locator('.atl-card').first(), `atlas-research-evidence-${width}.png`);
  });
}

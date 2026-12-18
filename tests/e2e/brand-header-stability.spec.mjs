import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {
  attachPageDiagnostics,
  dismissOnboarding,
  gotoApp,
  waitForAppReady,
} from './support.mjs';

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
});

for (const width of [390, 1440]) {
  test(`brand home link keeps decoration separate from its accessible name at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await gotoApp(page, '/#/library');
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const home = page.getByRole('link', { name: 'Control Atlas â€” home', exact: true });
    await expect(home).toHaveAccessibleName('Control Atlas â€” home');
    await expect(page.locator('.brand-name')).toHaveText('Control Atlas');
    const target = await home.boundingBox();
    expect(target.width).toBeGreaterThanOrEqual(44);
    expect(target.height).toBeGreaterThanOrEqual(44);
    await expect(home.locator('.brand-kbd')).toHaveCount(0);
    expect((await new AxeBuilder({ page }).include('.brand').withRules(['label-content-name-mismatch']).analyze()).violations).toEqual([]);
    await home.focus();
    await expect(home).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#\/$/);
    await gotoApp(page, '/#/library');
    await waitForAppReady(page);
    // The stretched link retains the existing full masthead click target.
    await page.locator('.brand').click({ position: { x: 5, y: 5 } });
    await expect(page).toHaveURL(/#\/$/);
  });
}

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`stable header, search and keyboard menus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ['/#/', '/#/library']) {
      await gotoApp(page, route);
      await waitForAppReady(page);
      const header = page.locator('.site-header:visible');
      await expect(header.locator('.brand-name')).toHaveText('Control Atlas');
      await expect(header.locator('.brand-kbd, [data-brand-word]')).toHaveCount(0);
      await expect(header.getByRole('button', { name: 'Open search' })).toBeVisible();
      await expect(page.locator('.home-search input, .workspace-search input').first()).toBeVisible();
      await expect(header.getByRole('link', { name: 'Atlas', exact: true })).toHaveAttribute('href', '#/atlas');
      await expect(header.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link')).toHaveText(['Home', 'Atlas', 'Library', 'Compare', 'Resources', 'Pulse']);
      expect(await header.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const before = await header.boundingBox();
      for (const label of ['Open more pages']) {
        const toggle = header.getByRole('button', { name: label });
        await toggle.focus();
        await page.keyboard.press('Enter');
        const panel = header.locator(':popover-open');
        await expect(panel.getByRole('link')).toHaveText(['Sources', 'About']);
        await page.keyboard.press('Tab');
        await expect(panel.getByRole('link').first()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);
        await expect(toggle).toBeFocused();
        expect(await header.boundingBox()).toEqual(before);
      }
    }
  });
}

for (const panel of ['Library preview', 'publication details', 'Saved records']) {
  test(`Global search replaces the ${panel} and receives keyboard input`, async ({ page }) => {
    if (panel === 'Saved records') {
      await gotoApp(page, '/#/');
      await page.getByRole('button', { name: 'Open more pages' }).click();
      await page.getByRole('button', { name: 'Saved records' }).click();
    } else if (panel === 'Library preview') {
      await gotoApp(page, '/#/library?q=AC-2');
      await waitForAppReady(page);
      await page.locator('[data-record-id="nist-800-53:AC-2"]').getByRole('button', { name: /^Preview / }).click();
    } else {
      const family = 'A10 Networks ADC ALG Security Technical Implementation Guide';
      await gotoApp(page, '/#/library/publication/disa-stig?' + new URLSearchParams({ family, browseAll: 'true' }));
      await page.getByRole('button', { name: 'Details for this publication' }).click();
    }
    await expect(page.locator('.research-pane')).toBeVisible();
    await page.keyboard.press(panel === 'Library preview' ? 'Control+k' : 'Meta+k');
    await expect(page.locator('.research-pane, .research-scrim')).toHaveCount(0);
    const search = page.getByRole('dialog', { name: 'Search Control Atlas' }).getByRole('searchbox');
    await expect(search).toBeFocused();
    await page.keyboard.type('AC-2');
    await expect(search).toHaveValue('AC-2');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

test('SRG benchmark rows show the published severity in words', async ({ page }) => {
  const family = 'Network Device Management Security Requirements Guide';
  await gotoApp(page, '/#/library/publication/disa-srg?' + new URLSearchParams({ family, browseAll: 'true' }));
  const row = page.locator('.catalog-record-list > li').filter({ hasText: 'V-202013' });
  await expect(row.locator('.severity-mark')).toHaveText(/medium severity/i);
});

test('A10 keeps eight full rules in view and the complete citation one click away', async ({ page }) => {
  await page.setViewportSize({ width: 1771, height: 707 });
  const title = 'A10 Networks ADC ALG Security Technical Implementation Guide';
  await gotoApp(page, '/#/library/publication/disa-stig?' + new URLSearchParams({ family: title, browseAll: 'true' }));
  const rows = page.locator('.catalog-record-list > li');
  await expect(rows).toHaveCount(34);
  await expect(rows.nth(7)).toBeInViewport({ ratio: 1 });
  const sourceDetails = page.locator('.catalog-source-actions').getByRole('link', { name: 'Source details', exact: true });
  await expect(sourceDetails).toBeVisible();
  await expect(sourceDetails).toHaveAttribute('href', '#/sources?source=disa-stig-library');
  await page.getByRole('button', { name: 'Details for this publication' }).click();
  const details = page.getByRole('dialog');
  await expect(details.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await expect(details.locator('.catalog-official-title')).toContainText('DISA Public STIG Library');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Details for this publication' })).toBeFocused();
  await page.locator('.catalog-records input[type=search]').fill('V-237032');
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('V-237032');
  await sourceDetails.click();
  await expect(page).toHaveURL(/#\/sources\?source=disa-stig-library$/);
  await expect(page.getByRole('heading', { name: 'Sources', level: 1, exact: true })).toBeVisible();
});

test('Library saves only on request and reopens the saved record from Home', async ({ page }) => {
  await gotoApp(page, '/#/library?q=AC-2');
  await waitForAppReady(page);
  const record = page.locator('[data-record-id="nist-800-53:AC-2"]');
  await record.getByRole('button', { name: /^Preview / }).click();
  const preview = page.getByRole('dialog');
  await expect(preview.getByRole('link', { name: 'Find in Atlas' })).toHaveAttribute('href', /#\/atlas\/nist-800-53:AC-2/);
  await expect(preview.getByRole('heading').getByRole('link', { name: /AC-2/ })).toHaveAttribute('href', /#\/record\/nist-800-53\/AC-2/);
  expect(await page.evaluate(() => localStorage.getItem('atlas.bookmarks.v1'))).toBeNull();
  await preview.getByRole('button', { name: 'Save record' }).click();
  await expect(preview.getByRole('button', { name: 'Remove from saved' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/#/');
  await page.reload();
  await page.getByRole('button', { name: 'Open more pages' }).click();
  await page.getByRole('button', { name: 'Saved records' }).click();
  const list = page.getByRole('dialog', { name: 'Saved records' });
  await expect(list.getByRole('link', { name: /AC-2/ })).toHaveAttribute('href', /#\/record\/nist-800-53\/AC-2/);
  await list.getByRole('button', { name: /^Remove / }).click();
  await expect(list.getByText('No records saved yet.')).toBeVisible();
});


async function installBookmarkStoragePolicy(page, existing = []) {
  await page.addInitScript(({ existing }) => {
    const key = 'atlas.bookmarks.v1';
    const read = globalThis.Storage.prototype.getItem;
    const write = globalThis.Storage.prototype.setItem;
    write.call(globalThis.localStorage, key, JSON.stringify(existing));
    Reflect.set(globalThis, '__bookmarkStoragePolicy', { readDenied: false, writeDenied: false });
    Reflect.set(globalThis, '__bookmarkWriteAttempts', 0);
    globalThis.Storage.prototype.getItem = function (name) {
      if (name === key && Reflect.get(globalThis, '__bookmarkStoragePolicy').readDenied) {
        throw new globalThis.DOMException('Storage read denied by this test fixture', 'SecurityError');
      }
      return read.call(this, name);
    };
    globalThis.Storage.prototype.setItem = function (name, value) {
      if (name === key) {
        Reflect.set(globalThis, '__bookmarkWriteAttempts', Reflect.get(globalThis, '__bookmarkWriteAttempts') + 1);
        if (Reflect.get(globalThis, '__bookmarkStoragePolicy').writeDenied) {
          throw new globalThis.DOMException('Storage write denied by this test fixture', 'QuotaExceededError');
        }
      }
      return write.call(this, name, value);
    };
  }, { existing });
}

async function bookmarkPolicy(page, patch) {
  await page.evaluate(patch => Reflect.set(globalThis, '__bookmarkStoragePolicy', {
    ...Reflect.get(globalThis, '__bookmarkStoragePolicy'), ...patch,
  }), patch);
}

async function openSavedRecords(page) {
  await page.getByRole('button', { name: 'Open more pages', exact: true }).click();
  await page.getByRole('button', { name: 'Saved records', exact: true }).click();
  return page.getByRole('dialog', { name: 'Saved records', exact: true });
}

test('saved records distinguish denied reads from an empty list and recover without losing earlier choices', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const existing = [{ id: 'nist-800-53:IA-5', name: 'IA-5', publication: 'SP 800-53 Rev. 5' }];
  await installBookmarkStoragePolicy(page, existing);
  await gotoApp(page, '/#/');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await bookmarkPolicy(page, { readDenied: true });
  const list = await openSavedRecords(page);
  await expect(list.getByRole('alert')).toHaveText('Your browser could not read saved records.');
  await expect(list.getByText('No records saved yet.', { exact: true })).toHaveCount(0);
  await expect(list.getByRole('link')).toHaveCount(0);
  expect(await list.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await list.getByRole('button', { name: 'Close saved records', exact: true }).click();
  await bookmarkPolicy(page, { readDenied: false });
  const recovered = await openSavedRecords(page);
  await expect(recovered.getByRole('alert')).toHaveCount(0);
  await expect(recovered.getByRole('link', { name: /IA-5/ })).toHaveAttribute('href', '#/record/nist-800-53/IA-5');
  expect(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('atlas.bookmarks.v1')))).toEqual(existing);
});

test('a denied bookmark write reports failure and does not claim a record was saved', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installBookmarkStoragePolicy(page);
  await gotoApp(page, '/#/library?q=AC-2');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await page.locator('[data-record-id="nist-800-53:AC-2"]').getByRole('button', { name: /^Preview / }).click();
  const preview = page.getByRole('dialog');
  await bookmarkPolicy(page, { writeDenied: true });
  await preview.getByRole('button', { name: 'Save record', exact: true }).click();
  await expect(preview.getByRole('alert')).toHaveText('Your browser could not save this change.');
  await expect(preview.getByRole('button', { name: 'Save record', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(preview.getByRole('button', { name: 'Remove from saved', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('atlas.bookmarks.v1')))).toEqual([]);
  await bookmarkPolicy(page, { writeDenied: false });
  await preview.getByRole('button', { name: 'Save record', exact: true }).click();
  await expect(preview.getByRole('button', { name: 'Remove from saved', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(preview.getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('atlas.bookmarks.v1')).map(item => item.id))).toEqual(['nist-800-53:AC-2']);
});

test('losing bookmark read access before Save never overwrites an unknown previous list', async ({ page }) => {
  const existing = [{ id: 'nist-800-53:IA-5', name: 'IA-5', publication: 'SP 800-53 Rev. 5' }];
  await installBookmarkStoragePolicy(page, existing);
  await gotoApp(page, '/#/library?q=AC-2');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await page.locator('[data-record-id="nist-800-53:AC-2"]').getByRole('button', { name: /^Preview / }).click();
  const preview = page.getByRole('dialog');
  await expect(preview.getByRole('button', { name: 'Save record', exact: true })).toBeVisible();
  await bookmarkPolicy(page, { readDenied: true });
  await preview.getByRole('button', { name: 'Save record', exact: true }).click();
  await expect(preview.getByRole('alert')).toHaveText('Your browser could not read saved records.');
  const retry = preview.getByRole('button', { name: 'Try reading saved records', exact: true });
  await expect(retry).not.toHaveAttribute('aria-pressed', /true|false/);
  expect(await page.evaluate(() => Reflect.get(globalThis, '__bookmarkWriteAttempts'))).toBe(0);
  await bookmarkPolicy(page, { readDenied: false });
  await retry.click();
  await expect(preview.getByRole('alert')).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Save record', exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('atlas.bookmarks.v1')))).toEqual(existing);
});

test('a stale saved identifier opens an honest missing record and can be removed without losing valid entries', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const existing = [
    { id: 'nist-800-53:CA-SAVED-MISSING', name: 'Unavailable saved test entry', publication: 'SP 800-53 Rev. 5' },
    { id: 'nist-800-53:AC-2', name: 'AC-2', publication: 'SP 800-53 Rev. 5' },
  ];
  await installBookmarkStoragePolicy(page, existing);
  await gotoApp(page, '/#/');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const list = await openSavedRecords(page);
  await list.getByRole('link', { name: /Unavailable saved test entry/ }).click();
  await expect(page).toHaveURL(/#\/record\/nist-800-53\/CA-SAVED-MISSING$/);
  await expect(page.getByRole('heading', { name: 'Record not found', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Browse the Library', exact: true })).toBeVisible();
  await page.goBack();
  await waitForAppReady(page);
  const returned = await openSavedRecords(page);
  await returned.getByRole('button', { name: 'Remove Unavailable saved test entry', exact: true }).click();
  await expect(returned.getByRole('link', { name: /Unavailable saved test entry/ })).toHaveCount(0);
  await expect(returned.getByRole('link', { name: /AC-2/ })).toHaveAttribute('href', '#/record/nist-800-53/AC-2');
  expect(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('atlas.bookmarks.v1')).map(item => item.id))).toEqual(['nist-800-53:AC-2']);
});

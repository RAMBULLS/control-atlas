import { readFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { expect, test } from '@playwright/test';
import {
  readServedArtifact,
  attachPageDiagnostics,
  dismissOnboarding,
  gotoApp,
  roundCssPixels,
  waitForAppReady,
} from './support.mjs';

async function settledWheel(page, delta) {
  await page.evaluate(() => {
    globalThis.__atlasWheelSettled = new Promise(resolve => {
      let previous = globalThis.scrollY;
      let changed = false;
      let lastChange = globalThis.performance.now();
      const check = () => {
        const current = globalThis.scrollY;
        if (current !== previous) {
          previous = current;
          changed = true;
          lastChange = globalThis.performance.now();
        }
        if (changed && globalThis.performance.now() - lastChange >= 120) resolve(current);
        else globalThis.requestAnimationFrame(check);
      };
      globalThis.requestAnimationFrame(check);
    });
  });
  await page.mouse.wheel(0, delta);
  return Number(await page.evaluate(() => globalThis.__atlasWheelSettled));
}

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
});

test('canonical routes set human-readable document titles', async ({ page }) => {
  /** @type {Array<[string, RegExp]>} */
  const cases = [
    ['/#/', /Control Atlas/],
    ['/#/atlas', /^Atlas.*Control Atlas$/],
    ['/#/library?q=AC-2', /^AC-2.*Library.*Control Atlas$/],
    ['/#/build', /^Templates.*Control Atlas$/],
    ['/#/resources', /^Resources.*Control Atlas$/],
    ['/#/compare', /^Compare.*Control Atlas$/],
    ['/#/about', /^About.*Control Atlas$/],
    ['/#/total-nonsense-xyz', /^Page not found.*Control Atlas$/],
  ];
  for (const [route, titlePattern] of cases) {
    await gotoApp(page, route);
    await expect(page).toHaveTitle(titlePattern, { timeout: 15000 });
  }
});

test('detail titles resolve official entity names instead of IDs', async ({ page }) => {
  await gotoApp(page, '/#/record/nist-800-53/AC-2');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page).toHaveTitle(/^NIST AC-2.*Account Management.*Control Atlas$/, { timeout: 20000 });

  await gotoApp(page, '/#/resources/official-nist-oscal');
  await waitForAppReady(page);
  await expect(page).toHaveTitle(/NIST.*Control Atlas$/, { timeout: 20000 });
});

test('generated record routes keep stable history while browser titles distinguish record type', async ({ page }) => {
  test.setTimeout(120_000);
  const productRoute = '/#/record/nist-zt/PRODUCT-COMPONENT-APPGATE-APPGATE-HEADLESS-CLIENT-RESOURCE-PROTECTION-CL-E65DEBF0E8';
  const iotRoute = '/#/record/nist-iot-cybersecurity/DOMAIN-NON-TECHNICAL-MANUFACTURER-CAPABILITIES-1925D28A4B';

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    await gotoApp(page, productRoute);
    await waitForAppReady(page);
    await dismissOnboarding(page);
    await expect(page).toHaveTitle(
      'Appgate Headless Client — Resource Protection – Cloud Workload Protection — Product component · NIST Zero Trust — Control Atlas',
    );
    await expect(page).toHaveURL(/PRODUCT-COMPONENT-APPGATE-APPGATE-HEADLESS-CLIENT-RESOURCE-PROTECTION-CL-E65DEBF0E8$/);

    await gotoApp(page, iotRoute);
    await waitForAppReady(page);
    await expect(page).toHaveTitle(
      'Non-Technical Manufacturer Capabilities — IoT capability domain · NIST IoT Device Cybersecurity — Control Atlas',
    );
  }

  await page.goBack();
  await expect(page).toHaveURL(/PRODUCT-COMPONENT-APPGATE-APPGATE-HEADLESS-CLIENT-RESOURCE-PROTECTION-CL-E65DEBF0E8$/);
  await expect(page).toHaveTitle(
    'Appgate Headless Client — Resource Protection – Cloud Workload Protection — Product component · NIST Zero Trust — Control Atlas',
  );
  await page.goForward();
  await expect(page).toHaveURL(/DOMAIN-NON-TECHNICAL-MANUFACTURER-CAPABILITIES-1925D28A4B$/);
});

test('Back restores the open connection, evidence and originating link on IA-5', { tag: "@cross-browser" }, async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await gotoApp(page, '/#/library?q=multifactor+authentication');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const searchUrl = page.url();
  const result = page.locator('#library-results a[href="#/record/nist-800-53/IA-5"]').first();
  await result.click();
  await waitForAppReady(page);
  const linkedCapability = page.locator('a[href="#/record/dod-zt/CAP-1-3"]');
  const group = page.locator('details.record-relationship-disclosure').filter({ has: linkedCapability }).first();
  const origin = group.locator('a[href="#/record/dod-zt/CAP-1-3"]').first();
  const evidence = origin.locator('..').locator('details.relationship-source-evidence');
  await group.locator(':scope > summary').press('Enter');
  await evidence.locator('summary').press('Enter');
  await origin.press('Enter');
  await expect(page).toHaveURL(/CAP-1-3$/);

  await page.goBack();
  await expect(page).toHaveURL(/IA-5$/);
  await expect(group).toHaveAttribute('open', '');
  await expect(evidence).toHaveAttribute('open', '');
  await expect(origin).toBeFocused();
  await expect(origin).toBeInViewport({ ratio: 1 });
  const top = await origin.evaluate((link) => link.getBoundingClientRect().top);
  const header = await page.locator('.site-header').evaluate((element) => element.getBoundingClientRect().bottom);
  expect(top).toBeGreaterThanOrEqual(header);

  await page.goBack();
  await expect(page).toHaveURL(searchUrl);
  await expect(result).toBeVisible();
});

test('legacy public aliases canonicalize while retired structural aliases remain not found', async ({ page }) => {
  await gotoApp(page, '/#/atlas-map?node=nist-800-53%3AAC-2&relationshipView=map');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page).toHaveURL(/#\/atlas-map/);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();

  await gotoApp(page, '/#/library?q=AC-2&kind=controls-requirements');
  await expect(page).toHaveURL(/#\/library\?q=AC-2&kind=controls-requirements/);
  await expect(page.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible();
  await expect(page.locator('#library-results')).toContainText('AC-2');

  await gotoApp(page, '/#/commons-detail?id=official-nist-oscal');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('invalid link settings are discarded with visible recovery', async ({ page }) => {
  await gotoApp(page, '/#/explore?relationshipView=unsupported&sourceView=unknown&bogus=value');
  await expect(page).toHaveURL(/#\/atlas$/);
  await expect(page.locator('.route-recovery')).toContainText('unsupported link settings');
});

test('path-style legacy link remains on the static not-found page', async ({ page }) => {
  await page.goto('/explore?q=AC-2');
  await expect(page).toHaveTitle('Page not found | Control Atlas');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'the Control Atlas home page' })).toBeVisible();
});

test('header search submits to canonical Library and carries focus to results', async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, '/#/library');
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await page.getByRole('button', { name: 'Open search' }).click();
  const dialog = page.getByRole('dialog', { name: 'Search Control Atlas' });
  await expect(dialog).toBeVisible();
  const input = dialog.getByRole('searchbox', { name: 'Search Control Atlas' });
  await input.fill('account management');
  await input.press('Enter');

  await expect(page).toHaveURL(/#\/library\?.*q=account/);
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page.locator('#library-results')).toBeFocused({ timeout: 15000 });
});

test('full-page search fields wait for explicit submission', async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 390, height: 844 });

  await gotoApp(page, '/#/library?q=AC-2');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const librarySearch = page.getByRole('searchbox', {
    name: 'Search by ID, title or technology',
  });
  await librarySearch.fill('account management');
  await expect(page).toHaveURL(/#\/library\?q=AC-2/);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/#\/library\?q=account\+management/);

  await gotoApp(page, '/#/resources?q=OSCAL');
  await waitForAppReady(page);
  const resourceSearch = page.getByRole('searchbox', { name: 'Find resources' });
  await resourceSearch.fill('Iron Bank');
  await expect(resourceSearch).toHaveValue('Iron Bank');
  await expect(page).toHaveURL(/#\/resources\?q=OSCAL/);
  await resourceSearch.press('Enter');
  await expect(page).toHaveURL(/#\/resources\?q=Iron\+Bank/);

  await gotoApp(page, '/#/sources?q=NIST');
  await waitForAppReady(page);
  const sourceSearch = page.getByRole('searchbox', { name: 'Search publications' });
  await sourceSearch.fill('FedRAMP');
  await expect(page).toHaveURL(/#\/sources\?q=NIST/);
  await sourceSearch.press('Enter');
  await expect(page).toHaveURL(/#\/sources\?q=FedRAMP/);

  await gotoApp(page, '/#/library/publication/nist-800-53?q=AC-2');
  await waitForAppReady(page);
  const catalogSearch = page.getByRole('searchbox', { name: 'Search SP 800-53 Rev. 5' });
  await catalogSearch.fill('');
  await catalogSearch.pressSequentially('AC-3');
  await expect(catalogSearch).toHaveValue('AC-3');
  await expect(page).toHaveURL(/q=AC-2/);
  await catalogSearch.press('Enter');
  await expect(page).toHaveURL(/q=AC-3/);
});

test('route transition releases after destination commit while data continues loading', async ({ page }) => {
  test.setTimeout(30000);
  await page.route('**/data/generated/catalog-bootstrap.json.gz*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    await route.continue();
  });

  await gotoApp(page, '/');
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Library' }).click();
  await expect(page).toHaveURL(/#\/library/);
  await expect(page.locator('[data-route-transition][role="status"]')).toBeHidden({ timeout: 2000 });
  await waitForAppReady(page);
});

test('Atlas landing renders the territory sheet from its own small index, not the relationship graph bundle', async ({ page }) => {
  test.setTimeout(90000);
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await gotoApp(page, '/#/atlas');
  await waitForAppReady(page);
  await dismissOnboarding(page);

  const sheet = page.locator('.terr');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.district')).toHaveCount(9);
  await expect(sheet.locator('.lm')).toHaveCount((await readServedArtifact(page, "catalog-bootstrap.json")).catalog_bootstrap.catalogs.length);
  // Orientation is SVG and DOM only: no canvas renderer and no flow graph is loaded
  // before the visitor asks for one.
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.locator('.react-flow')).toHaveCount(0);
  expect(requests.some((url) => /RelationshipGraph-|atlas-network|atlas-spine|atlas-research\//.test(url))).toBe(false);
});

test('Back restores a scrolled Library directory anchor', { tag: "@cross-browser" }, async ({ page }) => {
  await gotoApp(page, '/#/library');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const link = page.locator('main a[href*="nist-800-171"]').first();
  await link.scrollIntoViewIfNeeded();
  await link.focus();
  const before = await page.evaluate(() => globalThis.window.scrollY);
  await link.press('Enter');
  await waitForAppReady(page);
  await page.goBack();
  await waitForAppReady(page);
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  await expect.poll(() => page.evaluate(() => globalThis.window.scrollY)).toBeCloseTo(before, -1);
});

test('a shared address starts at the new record and preserves both reading positions', { tag: '@cross-browser' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, '/#/record/nist-800-53/AC-2');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const first = page.locator('[data-record-content="nist-800-53:AC-2"] h1');
  const next = page.locator('[data-record-content="disa-stig:V-205646"] h1');
  const position = () => page.evaluate(() => globalThis.scrollY);
  await expect(first).toBeVisible();
  await page.getByRole('contentinfo').first().scrollIntoViewIfNeeded();
  const origin = await position();
  await expect(first).not.toBeInViewport();

  // Enter a different shared URL in this tab, without an in-app link click.
  await gotoApp(page, '/#/record/disa-stig/V-205646');
  await waitForAppReady(page);
  await expect(next).toBeInViewport();
  await expect.poll(position).toBe(0);
  await page.evaluate(() => globalThis.scrollTo({ top: 760, behavior: 'instant' }));
  const reading = await position();
  expect(reading).toBeGreaterThan(0);
  await page.goBack();
  await expect(first).toBeVisible();
  await expect.poll(position).toBeCloseTo(origin, -1);
  await page.goForward();
  await expect(next).toBeVisible();
  await expect.poll(position).toBeCloseTo(reading, -1);
});

test('Forward retains the reader scroll position after returning to a directory', async ({ page }) => {
  await gotoApp(page, '/#/library');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const origin = page.locator('.library-directory a[data-publication-card="nist-800-53"]').first();
  await origin.click();
  await waitForAppReady(page);
  await page.evaluate(() => globalThis.window.scrollTo({ top: Math.min(600, globalThis.document.documentElement.scrollHeight - globalThis.innerHeight), behavior: "instant" }));
  const before = await page.evaluate(() => globalThis.window.scrollY);
  expect(before).toBeGreaterThan(100);
  await expect.poll(() => page.evaluate(() => globalThis.window.scrollY)).toBe(before);
  await page.goBack();
  await waitForAppReady(page);
  await expect(origin).toBeFocused();
  await page.goForward();
  await waitForAppReady(page);
  await expect.poll(() => page.evaluate(() => globalThis.window.scrollY)).toBeCloseTo(before, -1);
});

test('Forward settles a saved targetless publication position after delayed records enlarge the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 300 });
  let release = () => {};
  const records = new Promise(resolve => { release = () => resolve(undefined); });
  await page.route('**/data/generated/catalog-records/nist-800-53.json*', async route => {
    await records;
    await route.continue();
  });
  try {
    await gotoApp(page, '/#/library');
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const origin = page.locator('.library-directory a[data-publication-card="nist-800-53"]').first();
    await origin.click();
    await expect(page.getByText("Loading this publication's records…")).toBeVisible();
    await page.evaluate(() => globalThis.window.scrollTo({ top: globalThis.document.documentElement.scrollHeight, behavior: "instant" }));
    const before = await page.evaluate(() => globalThis.window.scrollY);
    expect(before).toBeGreaterThan(100);
    await expect.poll(() => page.evaluate(() => globalThis.window.scrollY)).toBe(before);
    await page.goBack();
    await waitForAppReady(page);
    await expect(origin).toBeFocused();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goForward();
    await expect(page.getByText("Loading this publication's records…")).toBeVisible();
    release();
    await waitForAppReady(page);
    await expect.poll(() => page.evaluate(() => globalThis.window.scrollY)).toBeCloseTo(before, -1);
  } finally { release(); }
});

test('malformed document and record identifiers recover without breaking global navigation', async ({ page }) => {
  for (const path of ['/#/build/documents/%', '/#/record/nist-800-53/%', '/#/record/nist-800-53/%00']) {
    await gotoApp(page, path);
    await expect(page.getByRole('heading', { name: 'Page not found', exact: true })).toBeVisible();
    await expect(page.locator('.route-recovery')).toContainText('unreadable identifier');
    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('link', { name: 'Library', exact: true }).click();
    await waitForAppReady(page);
    await expect(page.getByRole('heading', { name: 'Library', exact: true, level: 1 })).toBeVisible();
  }
});

test('expanded Pulse history preserves permalink Back and Forward and respects interrupted scrolling', { tag: '@cross-browser' }, async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await gotoApp(page,'/#/pulse'); await waitForAppReady(page); await dismissOnboarding(page);
  const earlier=page.getByRole('link',{name:'Show earlier updates',exact:true});
  await expect(earlier).toBeVisible(); await earlier.click();
  await expect(page).toHaveURL(/page=2/);
  await expect.poll(()=>page.locator('.pulse-date > ul > li').count()).toBeGreaterThan(40);
  const entry=page.locator('.pulse-date > ul > li').last();
  const id=await entry.getAttribute('id');
  const permalink=entry.getByRole('link',{name:/^Link to /});
  const href=await permalink.getAttribute('href');
  await permalink.scrollIntoViewIfNeeded();
  const position=await page.evaluate(()=>globalThis.scrollY);
  await permalink.click(); await waitForAppReady(page);
  const detailUrl=page.url();
  expect(detailUrl).toContain('event=');
  await expect(page.locator('.pulse-date > ul > li')).toHaveCount(1);
  await page.goBack(); await waitForAppReady(page);
  await expect(page).toHaveURL(/page=2/);
  const returned=page.locator(`[id="${id}"]`).getByRole('link',{name:/^Link to /});
  await expect(returned).toHaveAttribute('href',href);
  await expect(returned).toBeFocused();
  await expect.poll(()=>page.evaluate(()=>globalThis.scrollY)).toBeCloseTo(position,-1);
  await page.goForward(); await waitForAppReady(page);
  await expect(page).toHaveURL(detailUrl);
  await page.goBack();
  await expect.poll(()=>page.locator(".pulse-date > ul > li").count()).toBeGreaterThan(40);
  const beforeWheel=await page.evaluate(()=>globalThis.scrollY);
  const afterWheel = await settledWheel(page, beforeWheel > 600 ? -450 : 600);
  expect(afterWheel).not.toBe(beforeWheel);
  await waitForAppReady(page);
  // Compare only after native wheel animation settles, not during its last frames.
  await page.evaluate(()=>new Promise(resolve=>globalThis.requestAnimationFrame(()=>globalThis.requestAnimationFrame(resolve))));
  expect(await page.evaluate(()=>globalThis.scrollY)).toBeCloseTo(Number(afterWheel),0);
  await expect(page).toHaveURL(/page=2/);
});

test('Pulse bundle choices preserve the exact edition and filtered feed return without losing the activated link', { tag: '@cross-browser' }, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoApp(page, '/#/pulse?category=Networks');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const { briefing } = await readServedArtifact(page, 'pulse.json');
  const event = briefing.find(row => row.topic === 'Networks' && row.benchmark_targets?.length > 1 &&
    row.benchmark_targets.every(target => target.patch.catalog === 'disa-stig' && target.patch.edition));
  const notice = page.locator('.pulse-date > ul > li').filter({
    has: page.getByRole('heading', { name: event.title, exact: true }),
  });
  const action = notice.getByRole('link', { name: 'Open included STIGs', exact: true });
  await expect(action).toHaveAttribute('href', event.destination.href);
  await action.scrollIntoViewIfNeeded();
  const position = await page.evaluate(() => globalThis.scrollY);
  const feedUrl = page.url();
  await action.click();
  const choices = page.getByRole('region', { name: 'Included guides' }).getByRole('link');
  await expect(choices).toHaveText(event.benchmark_targets.map(target => target.label));
  const original = choices.first();
  const href = await original.getAttribute('href');
  const { family, edition } = event.benchmark_targets[0].patch;
  const query = new URLSearchParams(href.split('?')[1]);
  expect(query.get('family')).toBe(family);
  expect(query.get('edition')).toBe(edition);
  await original.click();
  await waitForAppReady(page);
  await expect(page).toHaveURL(url => url.hash === href);
  await expect(page.locator('.catalog-benchmark-scope')).toContainText(edition);
  await page.goBack();
  await expect(original).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(feedUrl);
  await expect(action).toBeFocused();
  await expect.poll(() => page.evaluate(() => globalThis.scrollY)).toBeCloseTo(position, 0);
});

// The previous delivery format still streams the supporting panel. Preserve
// the real record, neighborhood and source register and exercise that fallback
// separately from the current embedded-card journey in bootstrap-payload.
async function useSeparateResourceDelivery(page) {
  await page.route(/\/catalog-bootstrap-record\.json(?:\.gz)?(?:\?|$)/, async route => {
    const response = await route.fetch();
    const original = await response.body();
    const compressed = original[0] === 0x1f && original[1] === 0x8b;
    const artifact = JSON.parse(compressed ? gunzipSync(original) : original);
    expect(artifact.catalog_bootstrap.record_resources["nist-800-53"].items.length).toBeGreaterThan(0);
    delete artifact.catalog_bootstrap.record_resources;
    const bytes = Buffer.from(JSON.stringify(artifact));
    const body = compressed ? gzipSync(bytes) : bytes;
    const headers = { ...response.headers(), "content-length": String(body.length) };
    await route.fulfill({ response, body, headers });
  });
}

test('a native record action opened while supporting context is loading survives its arrival',async({page})=>{
  await useSeparateResourceDelivery(page);
  let release=()=>{}; let held=false;
  const released=new Promise(resolve=>{release=()=>resolve(undefined);});
  await page.route(/\/data\/generated\/resource-context\/nist-800-53\.json(?:\.gz)?(?:\?|$)/,async route=>{
    held=true; await released; await route.continue();
  });
  try{
    await gotoApp(page,'/#/record/nist-800-53/AC-2');
    const menu=page.locator('details.record-actions-menu');
    const summary=menu.locator(':scope > summary');
    await expect(summary).toBeVisible();
    await expect(page.locator('#workspace')).not.toHaveAttribute('inert','');
    // Activate the first interactive native control before waiting for the supporting request.
    await summary.click();
    await expect(menu).toHaveAttribute('open','');
    await expect(summary).toBeFocused();
    const original=await summary.elementHandle();
    await expect.poll(()=>held).toBe(true);
    release();
    // Official-phase readiness precedes this context commit; wait for the actual resource.
    await expect(page.locator('[data-context-resource-id="community-reddit-nistcontrols"]')).toBeVisible();
    await waitForAppReady(page);
    expect(await original.evaluate(element=>element.isConnected)).toBe(true);
    await expect(menu).toHaveAttribute('open','');
    await expect(summary).toBeFocused();
    await expect(menu.getByRole('link',{name:'See connections',exact:true})).toBeVisible();
    await summary.press('Escape');
    await expect(menu).not.toHaveAttribute('open','');
    await expect(summary).toBeFocused();
  }finally{release();}
});


test('a real wheel interruption wins over a targetless restore still awaiting publication records', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 300 });
  let release = () => {};
  const records = new Promise(resolve => { release = () => resolve(undefined); });
  await page.route('**/data/generated/catalog-records/nist-800-53.json*', async route => {
    await records;
    await route.continue();
  });
  try {
    await gotoApp(page, '/#/library');
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const origin = page.locator('.library-directory a[data-publication-card="nist-800-53"]').first();
    await origin.click();
    const loading = page.getByText("Loading this publication's records…");
    await expect(loading).toBeVisible();
    await page.evaluate(() => globalThis.scrollTo({ top: globalThis.document.documentElement.scrollHeight, behavior: "instant" }));
    const saved = await page.evaluate(() => globalThis.scrollY);
    expect(saved).toBeGreaterThan(100);
    await page.goBack();
    await waitForAppReady(page);
    await expect(origin).toBeFocused();
    await page.goForward();
    await expect(loading).toBeVisible();
    await expect.poll(() => page.evaluate(() => globalThis.scrollY)).toBeCloseTo(saved, -1);
    const userPosition = await settledWheel(page, -Math.max(100, saved - 60));
    expect(userPosition).not.toBe(saved);
    // The response is genuinely held until after the trusted movement has settled.
    await expect(loading).toBeVisible();
    release();
    await waitForAppReady(page);
    await expect(page.getByRole('link', { name: /^Family Access Control / })).toBeAttached();
    await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))));
    expect(await page.evaluate(() => globalThis.scrollY)).toBeCloseTo(userPosition, 0);
  } finally { release(); }
});

test('one route restoration owner preserves a full-document reload without native scroll racing Back', async ({ page }) => {
  await gotoApp(page, '/#/library/publication/nist-800-53');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  expect(await page.evaluate(() => globalThis.history.scrollRestoration)).toBe('manual');
  await page.evaluate(() => globalThis.scrollTo({ top: 600, behavior: 'instant' }));
  const before = await page.evaluate(() => globalThis.scrollY);
  expect(before).toBeGreaterThan(100);
  await expect.poll(() => page.evaluate(() => globalThis.history.state?.caScrollY)).toBe(before);
  await page.reload();
  await waitForAppReady(page);
  await expect.poll(() => page.evaluate(() => globalThis.scrollY)).toBeCloseTo(before, -1);
  expect(await page.evaluate(() => globalThis.history.scrollRestoration)).toBe('manual');
});

test('Library refinements preserve only the filter panel and same-workspace search still dismisses', async ({ page }) => {
  await gotoApp(page, '/#/library');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const trigger = page.getByRole('button', { name: 'Filters', exact: true });
  await trigger.click();
  const filters = page.getByRole('dialog', { name: 'Library filters', exact: true });
  const asset = filters.locator('[data-taxonomy-dimension="asset_class"]');
  await asset.locator('summary').click();
  await asset.getByRole('checkbox', { name: /Server/ }).check();
  await expect(page).toHaveURL(/tag=asset\.server/);
  await expect(filters).toBeVisible();
  await expect(asset.getByRole('checkbox', { name: /Server/ })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(filters).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(filters).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.getByRole('button', { name: 'Open search', exact: true }).click();
  const search = page.getByRole('dialog', { name: 'Search Control Atlas', exact: true });
  await search.getByRole('searchbox').fill('access control');
  await search.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL(/#\/library\?q=access\+control/);
  await expect(search).toHaveCount(0);
  await expect(filters).toHaveCount(0);
});

test('ordinary reader content keeps its visible position when related resources arrive', async ({ page }) => {
  await useSeparateResourceDelivery(page);
  await page.setViewportSize({ width: 390, height: 844 });
  let release = () => {};
  let held = false;
  const pending = new Promise(resolve => { release = () => resolve(undefined); });
  await page.route(/\/data\/generated\/resource-context\/nist-800-53\.json(?:\.gz)?(?:\?|$)/, async route => {
    held = true;
    await pending;
    await route.continue();
  });
  try {
    await gotoApp(page, '/#/record/nist-800-53/AC-2');
    const clause = page.locator('[data-source-field="description"] li').first();
    await expect(clause).toBeVisible();
    await waitForAppReady(page);
    await dismissOnboarding(page);
    await page.evaluate(() => globalThis.document.fonts.ready);
    await expect.poll(() => held).toBe(true);
    const anchors = await page.locator('#root').evaluate(element => ({ supported: globalThis.CSS.supports('overflow-anchor', 'auto'), value: globalThis.getComputedStyle(element).getPropertyValue('overflow-anchor') }));
    expect(anchors.value).toBe(anchors.supported ? 'auto' : '');
    await clause.scrollIntoViewIfNeeded();
    const before = await clause.evaluate(element => element.getBoundingClientRect().top);
    release();
    await expect(page.locator('[data-context-resource-id="community-reddit-nistcontrols"]')).toBeAttached();
    await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))));
    expect(await clause.evaluate(element => element.getBoundingClientRect().top)).toBeCloseTo(before, 0);
  } finally { release(); }
});

for (const width of [320, 390]) {
  test(`Resources filter slider and advanced actions share one panel at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await gotoApp(page, '/#/resources');
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const slider = page.getByRole('button', { name: 'Filters', exact: true });
    await expect(slider).toBeVisible();
    const bounds = await slider.evaluate(element => {
      const { width, height } = element.getBoundingClientRect();
      const style = globalThis.getComputedStyle(element);
      return { width, height, cssWidth: Number.parseFloat(style.width), minHeight: Number.parseFloat(style.minHeight) };
    });
    expect(roundCssPixels(bounds.width), JSON.stringify(bounds)).toBeGreaterThanOrEqual(44);
    expect(roundCssPixels(bounds.height), JSON.stringify(bounds)).toBeGreaterThanOrEqual(44);
    expect(bounds.cssWidth).toBeGreaterThanOrEqual(44);
    expect(bounds.minHeight).toBeGreaterThanOrEqual(44);
    await slider.click();
    const filters = page.getByRole('dialog', { name: 'Resource filters', exact: true });
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await filters.locator('summary').filter({ hasText: /^Type/ }).click();
    const tool = filters.getByRole('checkbox', { name: 'Tool', exact: true });
    await tool.check();
    await expect(page).toHaveURL(/resourceType=tool/);
    await expect(filters).toBeVisible();
    await expect(tool).toBeChecked();
    // The native control must respond before an asynchronous route settles,
    // and history remains authoritative over its immediate local feedback.
    await page.goBack();
    await expect(page).not.toHaveURL(/resourceType=tool/);
    await expect(filters).toHaveCount(0);
    await slider.click();
    const type = filters.locator('details').filter({ has: page.locator('summary', { hasText: /^Type/ }) });
    if (!(await type.evaluate(element => element.hasAttribute("open")))) await type.locator(':scope > summary').click();
    await expect(tool).not.toBeChecked();
    await tool.check();
    await expect(tool).toBeChecked();
    await expect(page).toHaveURL(/resourceType=tool/);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await filters.getByRole('button', { name: 'Show results', exact: true }).click();
    await expect(filters).toHaveCount(0);
    await expect(slider).toBeFocused();
    const advanced = page.locator('details.workspace-advanced-controls');
    await advanced.locator(':scope > summary').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await advanced.getByRole('combobox', { name: 'Sort Resource results', exact: true }).selectOption('checked');
    await expect(page).toHaveURL(/sort=checked/);
    await advanced.getByRole('button', { name: 'Compare resources', exact: true }).click();
    const tray = page.getByRole('region', { name: 'Resource comparison selection' });
    await expect(tray).toContainText('0 selected');
    await expect(page.locator('.workspace-result-select input').first()).toBeVisible();
    await tray.getByRole('button', { name: 'Cancel comparison', exact: true }).click();
    await expect(tray).toHaveCount(0);
    await expect(page).toHaveURL(/resourceType=tool/);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });
}


test('AC-2 search links announce their control or assessment publication across Library and global search', async ({ page }) => {
  const cases = [
    ['nist-800-53', /^Open NIST AC-2, Control, (?:NIST )?SP 800-53/],
    ['nist-800-53a', /^Open NIST AC-2, Assessment procedure, (?:NIST )?SP 800-53A/],
  ];
  for (const [catalog, name] of cases) {
    await gotoApp(page, `/#/library?q=AC-2&filter=${catalog}`);
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const link = page.locator('#library-results').getByRole('link', { name });
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href', new RegExp(`record/${catalog}/AC-2(?:$|[?])`));
  }
  await page.getByRole('button', { name: 'Open search', exact: true }).click();
  const search = page.getByRole('dialog', { name: 'Search Control Atlas', exact: true });
  await search.getByRole('searchbox', { name: 'Search Control Atlas' }).fill('AC-2');
  for (const [, name] of cases) await expect(search.getByRole('link', { name })).toHaveCount(1);
});


test('cold Library withdrawal destinations open their exact native record and Back restores both origins', { tag: "@cross-browser" }, async ({ page }) => {
  await gotoApp(page, '/#/library?q=03.01.13&filter=nist-800-171');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const result = page.locator('#library-results a[href="#/record/nist-800-171/3.1.13"]');
  await expect(result).toHaveCount(1);
  await expect(page.locator('#library-results')).toContainText('Withdrawn');
  const libraryUrl = page.url();
  await result.click();
  await expect(page).toHaveURL(/#\/record\/nist-800-171\/3\.1\.13$/);
  const withdrawal = page.locator('[data-source-field="publisher_withdrawal"]');
  const destination = withdrawal.locator('a[href="#/record/nist-800-171/3.13.8"]');
  await expect(destination).toHaveText('03.13.08');
  await expect(withdrawal).not.toContainText('not available here');
  await destination.click();
  await expect(page.locator('h1')).toContainText('3.13.8');
  await page.goBack();
  await expect(destination).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(libraryUrl);
  await expect(result).toBeFocused();
});

test('cold enhanced withdrawal resolves native and cited-publication destinations without raw source labels', async ({ page }) => {
  await gotoApp(page, '/#/record/nist-800-172/3.1.3E');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const withdrawal = page.locator('[data-source-field="publisher_withdrawal"]');
  for (const id of ['3.1.9E', '3.1.10E']) await expect(withdrawal.locator(`a[href="#/record/nist-800-172/${id}"]`)).toHaveCount(1);
  await expect(withdrawal).not.toContainText('SP_800_171_3_0_0');
  await expect(withdrawal).not.toContainText('not available here');
  const target = withdrawal.locator('a[href="#/record/nist-800-172/3.1.9E"]');
  await target.click();
  await expect(page.locator('h1')).toContainText('3.1.9E');
  await page.goBack();
  await expect(target).toBeFocused();
});


test('the first Windows 11 benchmark result accepts keyboard focus as soon as search updates', { tag: '@cross-browser' }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoApp(page, '/#/library/publication/disa-stig');
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  const search = page.getByRole('searchbox', { name: 'Search DISA STIG benchmarks' });
  const windows = page.getByRole('link', { name: /Microsoft Windows 11 Security Technical Implementation Guide/i });
  await search.fill('Windows 11');
  // The same benchmark is present before and after filtering. A late assertion
  // can see the right label even if the first focus attempt was lost.
  await windows.evaluate(link => {
    const { id } = link;
    const results = link.closest('[data-catalog-query]');
    globalThis.benchmarkActivation = new Promise(resolve => {
      const observer = new globalThis.MutationObserver(() => {
        observer.disconnect();
        const match = globalThis.document.getElementById(id);
        match?.focus();
        resolve({
          query: results.getAttribute('data-catalog-query'),
          focused: Boolean(match && match === globalThis.document.activeElement),
        });
      });
      observer.observe(results, { attributes: true, attributeFilter: ['aria-busy', 'data-catalog-query'] });
    });
  });
  await search.press('Enter');
  expect(await page.evaluate(() => globalThis.benchmarkActivation)).toEqual({ query: 'Windows 11', focused: true });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /Microsoft Windows 11/, level: 1 })).toBeVisible();
  expect(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('benchmarkQ')).toBe('Windows 11');
});

test('baseline filtered results preserve search, group, page, focus and position on record return without typing history', { tag: '@cross-browser' }, async ({ page }) => {
  for (const { query, nextPage } of [{ query: 'CA-7', nextPage: false }, { query: 'A', nextPage: true }]) {
    await gotoApp(page, '/#/compare/relationships?source=fedramp-rev5:HIGH&target=nist-800-53b:HIGH&intent=baselines&compareRun=true');
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const search = page.getByRole('searchbox', { name: 'Search results by ID or title' });
    const group = page.getByRole('combobox', { name: 'Result group' });
    const historyLength = await page.evaluate(() => globalThis.history.length);
    await search.pressSequentially(query);
    await group.selectOption('shared');
    const links = page.locator('[data-baseline-result="shared"] a[href^="#/record/"]');
    if (nextPage) {
      const next = page.getByRole('navigation', { name: 'Baseline results', exact: true }).getByRole('button', { name: 'Next page', exact: true });
      // Sample every link in the next frame, before waiting for the results to settle.
      const firstPage = await links.evaluateAll(rows => rows.map(row => row.getAttribute('href')));
      await next.evaluate(button => {
        button.addEventListener('click', () => {
          globalThis.baselinePaint = new Promise(resolve => globalThis.requestAnimationFrame(() => resolve({
            page: new URLSearchParams(globalThis.location.hash.split('?')[1]).get('page'),
            links: Array.from(globalThis.document.querySelectorAll('[data-baseline-result] a[href^="#/record/"]'),
              row => row.getAttribute('href')),
          })));
        }, { once: true });
      });
      await next.click();
      const paint = await page.evaluate(() => globalThis.baselinePaint);
      expect(paint.page).toBe('2');
      expect(firstPage.length).toBeGreaterThan(0);
      expect(paint.links.length).toBeGreaterThan(0);
      expect(paint.links.filter(href => firstPage.includes(href))).toEqual([]);
      expect(await links.evaluateAll(rows => rows.map(row => row.getAttribute('href')))).toEqual(paint.links);
    }
    await expect(search).toHaveValue(query);
    await expect(group).toHaveValue('shared');
    expect(await page.evaluate(() => globalThis.history.length)).toBe(historyLength);
    const link = links.first();
    await link.scrollIntoViewIfNeeded();
    const href = await link.getAttribute('href');
    const origin = page.url();
    if (nextPage) expect(origin).toContain('page=2');
    const position = await page.evaluate(() => globalThis.scrollY);
    await link.click();
    await expect(page).toHaveURL(url => url.hash === href);
    await page.goBack();
    await expect(page).toHaveURL(origin);
    await expect(search).toHaveValue(query);
    await expect(group).toHaveValue('shared');
    await expect(link).toHaveAttribute('href', href);
    await expect(link).toBeFocused();
    await expect.poll(() => page.evaluate(() => globalThis.scrollY)).toBeCloseTo(position, 0);
    if (!nextPage) {
      await search.fill('');
      await expect(search).toHaveValue('');
      await expect.poll(() => page.evaluate(() => new URLSearchParams(globalThis.location.hash.split('?')[1]).get('q'))).toBeNull();
      await search.pressSequentially(query);
      await expect(search).toHaveValue(query);
      await expect.poll(() => page.evaluate(() => new URLSearchParams(globalThis.location.hash.split('?')[1]).get('q'))).toBe(query);
      expect(await page.evaluate(() => globalThis.history.length)).toBe(historyLength + 1);
    }
  }
});

test('implementation comparison presents publisher names and readable workbook locators while retaining exact links', async ({ page }) => {
  await gotoApp(page, '/#/compare/relationships?source=nist-critical-software&target=nist-zt&items=SM-1.1&intent=item-mapping&compareRun=true');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const results = page.locator('#compare-results');
  await expect(results.locator('.target-mapping-line strong').first()).toBeVisible();
  await expect(results).not.toContainText('PRODUCT-COMPONENT-');
  await expect(results.locator('.compare-mapping-total')).toContainText('1 source requirement');
  await results.locator('details.mapping-row-details > summary').click();
  const evidence = results.locator('.mapping-evidence-list');
  await expect(evidence).not.toContainText('PRODUCT-COMPONENT-');
  await expect(evidence.locator('.source-ref-list a').first()).toHaveAttribute('href', /^https:\/\//);
  await expect(evidence).toContainText('Sheet ');
  await expect(evidence).toContainText('Row ');
  await expect(evidence).not.toContainText(' @ https://');
});


test('template source disclosures distinguish a supported model release and use the selected current viewer guide', async ({ page }) => {
  await gotoApp(page, '/#/build/documents/reciprocity_checklist?format=xlsx');
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const published = page.locator('.template-sources-panel');
  await published.locator(':scope > summary').click();
  const oscal = published.locator('article.nexus-card').filter({ has: page.getByRole('link', { name: /Open supported OSCAL release/ }) });
  await expect(oscal).toContainText('Supported edition');
  await expect(oscal).not.toContainText('Official current');
  await expect(oscal).not.toContainText('Current release');
  await gotoApp(page, '/#/build/documents/evidence_expectation_matrix?format=xlsx');
  await waitForAppReady(page);
  await page.locator('.template-sources-panel > summary').click();
  await expect(page.locator('.template-sources-panel a[href*="User_Guide_V1R8.pdf"]')).toHaveCount(1);
  await expect(page.locator('.template-sources-panel a[href*="User_Guide_V1R7.pdf"]')).toHaveCount(0);
});

// Exercise the browser renderer with the same ordered source references
// as the retained publication, including cold entry and client transitions.
test('all critical software measures keep their named references in the reader', async ({ page }) => {
  test.setTimeout(120_000);
  const publication = JSON.parse(readFileSync(new URL('../../data/critical-software.json', import.meta.url), 'utf8'));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let references = 0;
  let clarifications = 0;
  const orderedCitations = field => field.locator(':scope > ul > li').evaluateAll(rows => rows.map(row => ({
    text: row.querySelector(':scope > p')?.textContent,
    links: Array.from(row.querySelectorAll(':scope > ul a'), link => ({
      title: link.textContent, url: link.getAttribute('href'),
    })),
  })));
  for (const record of publication.records) {
    await gotoApp(page, '/#/record/nist-critical-software/' + record.id);
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const field = page.locator('[data-source-field="informative_references"]');
    await expect(page.locator('h1')).toHaveText(record.metadata.publisher_item_id);
    await expect(page.locator('.canonical-breadcrumb')).toContainText(record.family);
    await expect(field).toBeVisible();
    const observed = await orderedCitations(field);
    expect(observed, record.id).toEqual(record.metadata.informative_references);
    const faq = page.locator('[data-source-field="publisher_clarifications"]');
    const notes = record.metadata.publisher_clarifications || [];
    expect(await orderedCitations(faq), record.id).toEqual(notes);
    if (notes.length) {
      await expect(faq).toBeVisible();
      for (const note of notes) expect(note.links[0].url).toMatch(/#Ref_FAQ\d+$/);
      clarifications += notes.length;
    }
    references += observed.length;
    await expect(page.locator('main')).not.toContainText('[object Object]');
  }
  const manifest = JSON.parse(readFileSync("data/curated/reference-catalogs/source-manifest.json", "utf8"));
  expect(publication.records.map(record => record.id).sort()).toEqual([...manifest.catalogs.critical_software.record_ids].sort());
  expect(references).toBe(publication.records.flatMap(record => record.metadata.informative_references).length);
  expect(clarifications).toBe(publication.records.flatMap(record => record.metadata.publisher_clarifications || []).length);
  expect(errors).toEqual([]);
});

for (const width of [390, 1366]) {
  test('Library to preview, published citations, reload and Back at ' + width + 'px', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: width < 900 ? 844 : 768 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const measures = JSON.parse(readFileSync(new URL('../../data/critical-software.json', import.meta.url), 'utf8')).records;
    await gotoApp(page, '/#/library?q=SM-1.1');
    await waitForAppReady(page);
    await dismissOnboarding(page);
    for (const code of ['SM-1.1', 'SM-1.2', 'SM-5.3', 'APP-7']) {
      const mobile = code === 'APP-7';
      const catalog = mobile ? 'nist-mobile-threats' : 'nist-critical-software';
      const input = page.getByRole('searchbox', { name: 'Search by ID, title or technology' });
      const displayId = mobile ? code : code.replace('SM-', 'SM ');
      const query = code === 'SM-5.3' ? displayId : code;
      await input.fill(query);
      await input.press('Enter');
      const row = page.locator('[data-record-id="' + catalog + ':' + code + '"]');
      const link = row.locator('a.workspace-result-row__link');
      await expect(link).toBeVisible();
      await link.scrollIntoViewIfNeeded();
      const origin = page.url();
      const preview = row.getByRole('button', { name: /^Preview/ });
      await preview.press('Enter');
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText(code);
      const measure = measures.find(record => record.id === code);
      if (measure && measure.title === measure.description) {
        await expect(link.locator('.workspace-result-row__official-name')).toHaveText(measure.title);
        await expect(link.locator('.workspace-result-row__snippet')).toHaveCount(0);
        await expect(dialog.locator('p').filter({ hasText: measure.title.slice(0, 50) })).toHaveText([measure.title]);
      }
      await dialog.getByRole('button', { name: 'Close preview' }).press('Enter');
      await expect(preview).toBeFocused();
      await link.focus();
      const top = (await link.boundingBox()).y;
      await link.press('Enter');
      const field = page.locator(mobile ? '[data-source-field="exploit_examples"]' : '[data-source-field="informative_references"]');
      await expect(field).toBeVisible();
      await expect(page.locator('h1')).toContainText(displayId);
      if (code === 'SM-1.1') {
        const jumps = page.getByRole('navigation', { name: 'Record sections' });
        await expect(page.locator('[data-source-field="description"]')).toBeInViewport();
        await page.screenshot({ path: test.info().outputPath('measure-' + width + '.png') });
        await jumps.getByRole('button', { name: 'Federal references' }).press('Enter');
        await expect(field).toBeFocused();
      }
      if (mobile) {
        await expect(field).toContainText('50 Ways to Leak Your Data');
        await expect(field).toContainText('[75]');
        await expect(page.locator('main')).not.toContainText('[object Object]');
      } else {
        const firstCitation = field.locator('a').first();
        await firstCitation.focus();
        await expect(firstCitation).toBeFocused();
        await expect(firstCitation).toHaveAttribute('href', /^https?:/);
      }
      await page.reload();
      await waitForAppReady(page);
      await expect(field).toBeVisible();
      await expect(page.locator('h1')).toContainText(displayId);
      await page.goBack();
      await waitForAppReady(page);
      await expect(page).toHaveURL(origin);
      await expect(input).toHaveValue(query);
      await expect(link).toBeFocused();
      await expect.poll(async () => Math.abs((await link.boundingBox()).y - top)).toBeLessThanOrEqual(4);
    }
    expect(errors).toEqual([]);
  });
}

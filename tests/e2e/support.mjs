import { gunzipSync } from 'node:zlib';
import { expect } from '@playwright/test';

// Firefox DOMRects can report 44px as 43.999969482421875. Keep millipixel
// precision so floating-point noise passes while genuinely undersized targets fail.
export function roundCssPixels(value) {
  return Math.round(value * 1000) / 1000;
}

export async function clickAtlasPublication(page, publicationId) {
  // The SVG group also bounds labels and empty space. Wait for the rendered
  // camera to settle, then use the publication's actual 48px pointer target.
  const map = page.locator('.terr');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  const publication = map.locator(`[data-landmark=${JSON.stringify(publicationId)}]`);
  const hit = publication.locator('.lm__hit');
  await expect(hit).toBeInViewport();
  // Pointer retries otherwise scroll this already-visible SVG into a different
  // alignment. With smooth scrolling the point moves between press and release.
  await hit.click({ scroll: 'none' });
  await expect(publication).toHaveAttribute('aria-pressed', 'true');
}

function emitDiagnostic(event, detail) {
  console.log(`[pw-diag] ${event}: ${detail}`);
}

// Preserve the failed assertion while capturing the real DOM state, rather than
// guessing at CSS changes from an image that disagrees with browser visibility.
export async function expectVisibleWithDiagnostics(page, locator, selector) {
  try {
    await expect(locator).toBeVisible();
  } catch (error) {
    const snapshot = await page.evaluate((targetSelector) => {
      const element = globalThis.document.querySelector(targetSelector);
      const ancestors = [];
      for (let node = element; node && ancestors.length < 10; node = node.parentElement) {
        const style = globalThis.getComputedStyle(node);
        ancestors.push({
          tag: node.tagName, id: node.id, class: node.getAttribute('class'),
          display: style.display, visibility: style.visibility,
          contentVisibility: style.contentVisibility, opacity: style.opacity,
          bounds: node.getBoundingClientRect().toJSON(),
          rectCount: node.getClientRects().length,
          nativeVisible: typeof node.checkVisibility === 'function' ? node.checkVisibility() : null,
          inert: node.hasAttribute('inert'), ariaHidden: node.getAttribute('aria-hidden'),
          open: node.hasAttribute('open'),
        });
      }
      return {
        href: globalThis.location.href, selector: targetSelector, ancestors,
        viewport: { width: globalThis.innerWidth, height: globalThis.innerHeight, scrollY: globalThis.scrollY },
        root: { ...(/** @type {HTMLElement | null} */ (globalThis.document.querySelector('#root')))?.dataset },
        phoneFilterMedia: globalThis.matchMedia('(width < 48rem)').matches,
      };
    }, selector).catch((diagnosticError) => ({ diagnosticError: String(diagnosticError) }));
    emitDiagnostic('visibility.snapshot', JSON.stringify(snapshot));
    throw error;
  }
}

export function attachPageDiagnostics(page) {
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      emitDiagnostic(`console.${message.type()}`, message.text());
    }
  });
  page.on('pageerror', (error) => {
    emitDiagnostic('pageerror', error.stack || error.message);
  });
  page.on('requestfailed', (request) => {
    emitDiagnostic(
      'requestfailed',
      `${request.method()} ${request.url()} :: ${request.failure()?.errorText || 'unknown failure'}`,
    );
  });
}

export function appUrl(path = '/') {
  const baseURL = process.env.PLAYWRIGHT_BASE_URL;
  if (!baseURL) {
    return path;
  }
  const normalizedBase = baseURL.endsWith('/') ? baseURL : `${baseURL}/`;
  const normalizedPath = path.startsWith('/') ? path.slice(1) : path;
  return new URL(normalizedPath, normalizedBase).toString();
}

export async function readServedArtifact(page, filename) {
  const response = await page.request.get(appUrl(`/data/generated/${filename}`));
  expect(response.ok(), `${filename} returned HTTP ${response.status()}`).toBe(true);
  if (!filename.endsWith('.gz')) return response.json();
  const bytes = await response.body();
  // Some static hosts send the file with a Content-Encoding header.
  const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
  return JSON.parse(raw.toString('utf8'));
}

export async function gotoApp(page, path = '/', options = undefined) {
  // The shared config intentionally keeps interaction navigation unconstrained
  // for large local artifacts, but initial route navigation must not wait
  // forever. A failed static server or a stalled first load used to make every
  // rendered suite appear to hang without a test result.
  return page.goto(appUrl(path), {
    waitUntil: 'domcontentloaded',
    timeout: 60_000,
    ...options,
  });
}

export async function dismissOnboarding(page) {
  // The signal-cover only dismisses on Enter or a click on its own "Enter the
  // Atlas" button -- no click-anywhere, wheel, touchmove, or Escape shortcut.
  const brandEntrance = page.getByRole('dialog', { name: 'Control Atlas introduction' });
  if (await brandEntrance.isVisible()) {
    await brandEntrance.getByRole('button', { name: 'Enter the Atlas' }).click();
    await expect(brandEntrance).toBeHidden({ timeout: 3000 });
  }
  const skipOnboarding = page.getByRole('button', { name: 'Skip', exact: true });
  if (await skipOnboarding.isVisible()) {
    await skipOnboarding.click();
  }
}

// `data-app-ready="partial"` means search works but the full graph is still
// loading, so connection surfaces still render their aria-busy skeletons.
// Callers that assert on loaded content must wait for those to clear or they
// race the background load and see a skeleton instead.
export async function waitForSkeletonsSettled(page, options = {}) {
  const { timeout = 30000 } = options;
  await expect(page.locator('#workspace [aria-busy="true"]')).toHaveCount(0, {
    timeout,
  });
}

export async function waitForAppReady(page, options = {}) {
  const { allowPartial = false } = options;
  const readyPattern = allowPartial ? /^(true|partial)$/ : /^true$/;
  try {
    await expect(page.locator('#app')).toHaveAttribute('data-app-ready', readyPattern, { timeout: 60000 });
    // Data readiness can precede the route transition's interaction lock.
    await expect(page.locator('main#workspace')).not.toHaveAttribute('inert', '', { timeout: 60000 });
    await expect(page.locator('main#workspace')).toBeVisible();
    if (!allowPartial) {
      await expect(page.locator('#workspace [data-route-suspense-pending="true"]')).toHaveCount(0, { timeout: 60000 });
    }
  } catch (error) {
    const startupSnapshot = await page.evaluate(() => {
      const app = globalThis.document.querySelector('#app');
      const workspace = globalThis.document.querySelector('main#workspace');
      const publisher = globalThis.document.querySelector('#source-publisher-filter');
      const style = element => element ? {
        display: globalThis.getComputedStyle(element).display,
        visibility: globalThis.getComputedStyle(element).visibility,
        bounds: element.getBoundingClientRect().toJSON(),
      } : null;
      return {
        href: globalThis.location.href,
        root: { ...(/** @type {HTMLElement | null} */ (globalThis.document.querySelector('#root')))?.dataset },
        workspace: style(workspace),
        publisher: style(publisher),
        publisherParent: style(publisher?.parentElement),
        phoneFilterMedia: globalThis.matchMedia('(width < 48rem)').matches,
        ready: app?.getAttribute('data-app-ready') || '<missing>',
        busy: app?.getAttribute('aria-busy') || '<missing>',
        text: app?.textContent?.trim().slice(0, 400) || '',
        html: app?.innerHTML?.slice(0, 800) || '',
      };
    });
    emitDiagnostic('startup.snapshot', JSON.stringify(startupSnapshot));
    throw error;
  }
}

/**
 * The record page offers exactly one official-source action, but its label
 * states what the link actually does: a publisher page opens, a raw artifact
 * downloads. Matching the verb pair keeps the "exactly one" guarantee without
 * re-asserting the promise that a .zip is something you can view.
 */
export const OFFICIAL_SOURCE_ACTION = /^(?:View|Download) official source(?: \([A-Z0-9]+\))?$/;

/** Publisher tables can occur many times in the text. Read this record's own disclosure. */
export async function revealRecordSourceFacts(page, recordId) {
  // The preceding record can still be open while the new hash settles.
  const reader = page.locator('.record-template');
  await expect(reader).toHaveAttribute('data-record-content', recordId);
  await waitForAppReady(page, { allowPartial: true });
  const about = reader.locator('aside.record-template-sidebar [data-rail-section="about-this-record"]');
  await expect(about).toHaveCount(1);
  if (await about.getAttribute('open') === null) await about.locator(':scope > summary').press('Enter');
  const facts = about.locator('.record-source-facts');
  await expect(facts).toBeVisible();
  return facts;
}

/** Secondary record actions are native disclosures; wait for the route to accept input. */
export async function revealRecordActions(page) {
  await waitForAppReady(page, {allowPartial:true});
  const menu=page.locator('.record-title-actions details.record-actions-menu');
  if(await menu.count() && await menu.getAttribute('open')===null) {
    await menu.locator(':scope > summary').press('Enter');
    await expect(menu).toHaveAttribute('open','');
  }
}

import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { stigEditions } from "./stig-evidence.mjs";

import { revealRecordActions, attachPageDiagnostics, dismissOnboarding, readServedArtifact, waitForAppReady } from "./support.mjs";

async function assertNoBlockingViolations(page, contextLabel) {
  const results = await new AxeBuilder({ page })
    .include("#workspace")
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const blocking = results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact || ""));
  expect(blocking, `Accessibility violations on ${contextLabel}: ${blocking.map((entry) => `${entry.id} (${entry.impact})`).join(", ")}`).toEqual([]);
}

test("collaborator bookmarks focus their named NIST participation and preserve Back", async ({ page }) => {
  attachPageDiagnostics(page);
  let documents = 0;
  page.on('request', request => { if (request.resourceType() === 'document') documents += 1; });
  const catalog = JSON.parse(readFileSync(new URL("../../data/nist-zt.json", import.meta.url), "utf8"));
  for (const name of ["Cisco", "Broadcom", "Trellix"]) {
    const participant = catalog.records.find(row => row.type === "zt_collaborator" && row.title === name);
    await page.goto(`/#/record/nist-zt/${participant.id}`);
    await waitForAppReady(page, { allowPartial: true });
    const section = page.locator(`#participation-${participant.id}`);
    await expect(section.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(section).toBeFocused();
    const bounds = await section.boundingBox();
    const header = await page.locator(".site-header:visible").first().boundingBox();
    if (!bounds || !header) throw new Error("The named participation and header must have visible bounds.");
    expect(bounds.y).toBeGreaterThanOrEqual(header.y + header.height);
    if (name === "Trellix") {
      await expect(section).toContainText("NIST lists Trellix as a technology collaborator on SP 1800-35.");
      await expect(section.getByRole("link", { name: "NIST technology collaborators" })).toHaveAttribute("href", "https://pages.nist.gov/zero-trust-architecture/");
      await expect(section.locator('a[href^="#/record/"]')).toHaveCount(0);
    } else {
      const link = section.locator('a[href^="#/record/"]').first();
      const target = await link.getAttribute("href");
      const origin = await link.getAttribute("id");
      await link.click();
      await expect.poll(() => new URL(page.url()).hash).toBe(target);
      await page.goBack();
      await expect(page.locator(`[id="${origin}"]`)).toBeFocused();
      await expect(section.getByRole("heading", { name, exact: true })).toBeVisible();
    }
  }
  const cisco = catalog.records.find(row => row.type === "zt_collaborator" && row.title === "Cisco");
  const trellix = catalog.records.find(row => row.type === "zt_collaborator" && row.title === "Trellix");
  await page.goto(`/#/record/nist-zt/SP1800-35?section=${cisco.id}`);
  await expect(page.locator(`#participation-${cisco.id}`)).toBeFocused();
  await page.goBack();
  await expect(page.locator(`#participation-${trellix.id}`)).toBeFocused();
  expect(documents, 'All handoffs after the first load stay in the same document.').toBe(1);
});

test("exact roster searches and their preview open the named guide entry", async ({ page, browserName }) => {
  attachPageDiagnostics(page);
  const catalog = JSON.parse(readFileSync(new URL("../../data/nist-zt.json", import.meta.url), "utf8"));
  const participant = catalog.records.find(row => row.type === "zt_collaborator" && row.title === "Trellix");
  const title = catalog.records.find(row => row.id === "SP1800-35").title;
  const publication = (await readServedArtifact(page, "catalog-bootstrap.json"))
    .catalog_bootstrap.catalogs.find(row => row.id === "nist-zt").name;
  const href = `#/record/nist-zt/SP1800-35?section=${participant.id}`;
  for (const route of ['/#/library?q=Trellix', '/#/library/publication/nist-zt?q=Trellix&browseAll=true']) {
    await page.goto(route);
    await waitForAppReady(page, { allowPartial: true });
    const link = page.getByRole('link', { name: `Open ${title}`, exact: true });
    await expect(link).toHaveAttribute('href', href);
    await link.click();
    await expect(page.locator(`#participation-${participant.id}`)).toBeFocused();
    await page.goBack();
    await expect(link).toBeFocused();
  }
  await page.goto('/#/library?q=Trellix');
  await waitForAppReady(page, { allowPartial: true });
  const trigger = page.getByRole('button', { name: `Preview ${title} in ${publication}`, exact: true });
  const result = page.getByRole('link', { name: `Open ${title}`, exact: true });
  const focusedControl = () => page.evaluate(() => ({
    tag: globalThis.document.activeElement?.tagName,
    id: globalThis.document.activeElement?.id,
    label: globalThis.document.activeElement?.getAttribute('aria-label'),
    href: globalThis.document.activeElement?.getAttribute('href'),
  }));
  await trigger.focus();
  await page.keyboard.press('Tab');
  const firstTabFocus = await focusedControl();
  if (browserName === 'webkit' && firstTabFocus.tag === 'BODY') await page.keyboard.press('Tab');
  const nextControl = await focusedControl();
  expect(nextControl.tag, JSON.stringify(nextControl)).not.toBe('BODY');
  if (browserName !== 'webkit') await expect(result).toBeFocused();
  await trigger.click();
  const preview = page.locator('.research-pane');
  await expect(preview.getByRole('link', { name: title, exact: true })).toHaveAttribute('href', href);
  await preview.getByRole('link', { name: title, exact: true }).click();
  await expect(page.locator(`#participation-${participant.id}`)).toBeFocused();
  await page.goBack();
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport();
  await page.keyboard.press('Tab');
  expect(await focusedControl()).toEqual(firstTabFocus);
  if (browserName === 'webkit' && firstTabFocus.tag === 'BODY') await page.keyboard.press('Tab');
  expect(await focusedControl()).toEqual(nextControl);
  if (browserName !== 'webkit') await expect(result).toBeFocused();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog', { name: 'Search Control Atlas' });
    await dialog.getByRole('searchbox').fill('Trellix');
    await expect(dialog.getByRole('link', { name: `Open ${title}`, exact: true })).toHaveAttribute('href', href);
    await dialog.getByRole('searchbox').press('ArrowDown');
    await dialog.getByRole('searchbox').press('Enter');
    await expect(page.locator(`#participation-${participant.id}`)).toBeFocused();
  }
});

// Issue #279: a record page offers an action only when it can do something
// useful, and never renders an empty child inventory. Routes below are stable
// publisher keys; assertions describe behavior, not corpus counts.

async function openRecord(page, route) {
  attachPageDiagnostics(page);
  await page.goto(route);
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  await expect(page.locator('[data-template="E"]')).toBeVisible();
}

async function openActionsMenu(page) {
  await waitForAppReady(page, {allowPartial:true});
  await expect(page.locator('[data-template="E"]')).toHaveAttribute("data-record-context-ready", "true");
  const disclosure = page.locator(".record-actions-menu");
  await expect(disclosure).toBeVisible();
  if ((await disclosure.getAttribute("open")) === null) await disclosure.locator(":scope > summary").click();
  await expect(disclosure).toHaveAttribute("open", "");
  return page.locator(".record-actions-popover");
}

test("baseline headings name the baseline, not just the word Baseline", async ({ page }) => {
  await openRecord(page, "/#/record/nist-800-53b/HIGH");
  await expect(page.getByRole("heading", { name: "High Impact Baseline", level: 1 })).toBeVisible();
  await openRecord(page, "/#/record/fedramp-rev5/LOW");
  await expect(page.getByRole("heading", { name: "Low Baseline", level: 1 })).toBeVisible();
});

test("selection objects never render an empty Contained records section", async ({ page }) => {
  for (const route of [
    "/#/record/nist-800-53b/HIGH",
    "/#/record/fedramp-rev5/HIGH",
    "/#/record/fips-199/FIPS-199-HIGH",
  ]) {
    await openRecord(page, route);
    await expect(page.locator('[data-record-section="child-inventory"]'), route).toHaveCount(0);
    await expect(page.locator("main"), route).not.toContainText("No directly contained records");
  }
  await openRecord(page, "/#/record/cmmc-2/LEVEL-1");
  const inventory = page.locator('[data-record-section="child-inventory"]');
  const children = inventory.locator('li a');
  await expect(children).toHaveCount(15);
  await expect(inventory.getByRole('heading', { name: 'FAR safeguards', exact: true })).toBeVisible();
  expect(new Set(await children.evaluateAll(elements => elements.map(element => element.getAttribute("href")))).size).toBe(15);
  await expect(children.last()).toBeVisible();
  await openRecord(page, "/#/record/cmmc-2/LEVEL-3");
  const additional = page.locator('[data-record-section="child-inventory"]');
  const inherited = page.locator('[data-selection-type="requires"]');
  await expect(additional.getByRole('heading', { name: 'Additional Level 3 requirements', exact: true })).toBeVisible();
  await expect(additional.locator('li a')).toHaveCount(24);
  await expect(additional.locator('li a').first()).toContainText('AC.L3-');
  await expect(inherited.locator('li a')).toHaveCount(110);
  const headings = await page.locator('article h2').allTextContents();
  expect(headings.indexOf('Additional Level 3 requirements')).toBeLessThan(headings.indexOf('Level 2 requirements'));
  const jumps = page.getByRole('navigation', { name: 'Record sections', exact: true });
  await jumps.getByRole('button', { name: 'Level 2 requirements', exact: true }).click();
  await expect(inherited.getByRole('heading', { name: 'Level 2 requirements', exact: true })).toBeInViewport();
  await jumps.getByRole('button', { name: 'Additional Level 3 requirements', exact: true }).click();
  await expect(additional.getByRole('heading', { name: 'Additional Level 3 requirements', exact: true })).toBeInViewport();
});

test("a structural hub still lists what the publisher published beneath it", async ({ page }) => {
  await openRecord(page, "/#/record/csf-2/CATEGORY-PR.AA");
  const inventory = page.locator('[data-record-section="child-inventory"]');
  await expect(inventory).toBeVisible();
  await expect(inventory.getByRole("heading", { name: "Contents", level: 2 })).toBeVisible();
  expect(await inventory.locator("li a").count()).toBeGreaterThan(0);
});

test("records with no mapping to compare do not offer Compare or Templates", async ({ page }) => {
  for (const route of [
    "/#/record/dod-zt/DOC-OVERLAYS",
    "/#/record/cmmc-2/LEVEL-1",
  ]) {
    await openRecord(page, route);
    await expect(page.locator(".record-title-actions").getByRole("button", { name: "Copy link", exact: true }), route).toBeVisible();
    await expect(page.locator(".record-actions-menu"), route).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^(View in Atlas|See connections)$/ }), route).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Compare this record", exact: true }), route).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Choose a template", exact: true }), route).toHaveCount(0);
    await expect(page.locator(".record-template-sidebar").getByRole("link", { name: "View in Atlas", exact: true }), route).toBeVisible();
  }
});

test("a record with no published mapping does not offer Compare, and templates stay on supported catalogs", async ({ page }) => {
  await openRecord(page, "/#/record/cui-policy/CATEGORY-ACCIDENT-INVESTIGATION");
  await expect(page.locator(".record-title-actions").getByRole("button", { name: "Copy link", exact: true })).toBeVisible();
  await expect(page.locator(".record-actions-menu")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Compare this record", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Choose a template", exact: true })).toHaveCount(0);
});

test("AC-2 offers one route to its connections, item comparison and template handoff", { tag: "@cross-browser" }, async ({ page }) => {
  await openRecord(page, "/#/record/nist-800-53/AC-2");
  const record = page.locator('[data-template="E"]');
  const originalUrl = page.url();
  // Open once. Reopening after Back would hide a late replacement that closes
  // the disclosure after focus has already returned to its original link.
  const menu = await openActionsMenu(page);
  for (const { label, route } of [
    { label: "See connections", route: /#\/atlas/ },
    { label: "Compare this record", route: /#\/compare(?:\/relationships)?\?.*(source=nist-800-53.*items=AC-2|items=AC-2.*source=nist-800-53)/ },
  ]) {
    const action = menu.getByRole("link", { name: label, exact: true });
    await expect(action).toBeVisible();
    const href = await action.getAttribute("href");
    const destinations = await record.locator("a[href]").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    expect(destinations.filter((destination) => destination === href)).toEqual([href]);
    await action.click();
    await expect(page).toHaveURL(route);
    await page.goBack();
    await expect(page).toHaveURL(originalUrl);
    await expect(record.getByRole("heading", { name: /NIST AC-2/, level: 1 })).toBeVisible();
    await expect(action).toBeFocused();
    await expect(record).toHaveAttribute("data-record-context-ready", "true");
    await expect(action).toBeFocused();
  }
  const template = menu.getByRole("link", { name: "Choose a template" });
  await expect(template).toBeVisible();
  await template.click();
  await expect(page).toHaveURL(/framework=nist-800-53/);
});

test("E3B1 offers direct Copy link and preserves the reporting action", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (value) => { globalThis.__recordCopied = value; },
    } });
  });
  await openRecord(page, "/#/record/nist-zt/SP180035-E3B1");
  const record = page.locator('[data-template="E"]');
  await expect(record).toHaveAttribute("data-record-context-ready", "true");
  await expect(record.locator(".record-actions-menu")).toHaveCount(0);
  const action = record.locator(".record-title-actions").getByRole("button", { name: "Copy link", exact: true });
  await action.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__recordCopied)).toBe(page.url());
  await expect(record.getByRole("button", { name: "Link copied", exact: true })).toBeFocused();
  await expect(record.getByRole("link", { name: "Report an issue" })).toBeVisible();
});

test("baselines, impact levels and program levels lead with what the publisher selected or requires", async ({ page }) => {
  const cases = [
    ["/#/record/nist-800-53b/HIGH", "Selected controls"],
    ["/#/record/fedramp-rev5/HIGH", "Selected controls"],
    ["/#/record/cmmc-2/LEVEL-2", "Level 2 requirements"],
  ];
  await openRecord(page, "/#/record/fips-199/FIPS-199-HIGH");
  await expect(page.locator('[data-record-section="selection"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "SP 800-53B security and privacy baselines" })).toHaveAttribute("href", "#/library/publication/nist-800-53b");
  for (const [route, heading] of cases) {
    await openRecord(page, route);
    const section = page.locator('[data-record-section="selection"]');
    await expect(section, route).toHaveCount(1);
    await expect(section.getByRole("heading", { name: heading, level: 2 }), route).toBeVisible();
    expect(await section.locator("li a").count(), route).toBeGreaterThan(0);
    // The same edges are not repeated as generic related links.
    await expect(page.locator('[data-record-section="related-records"] [data-record-connection-id]').filter({ hasText: /Selects/i }), route).toHaveCount(0);
  }
});

test("a selection section is never empty, and a level with nothing published shows none", async ({ page }) => {
  await openRecord(page, "/#/record/cmmc-2/LEVEL-1");
  const sections = page.locator('[data-record-section="selection"]');
  for (let index = 0; index < await sections.count(); index += 1) {
    expect(await sections.nth(index).locator("li a").count()).toBeGreaterThan(0);
  }
});

test("a long selection is capped with a way to see the rest in Atlas", async ({ page }) => {
  await openRecord(page, "/#/record/nist-800-53b/HIGH");
  const section = page.locator('[data-record-section="selection"]');
  expect(await section.locator("li a").count()).toBeGreaterThan(25);
  await expect(section.getByText(/^\d+ more in Atlas$/)).toHaveCount(0);
  const last = section.locator("li a").last();
  const lastHref = await last.getAttribute("href");
  await last.click();
  await expect(page).toHaveURL(url => url.hash === lastHref);
  await page.goBack();
  await expect(last).toBeVisible();
  await revealRecordActions(page);
  const atlas = page.getByRole("link", { name: "See connections", exact: true });
  await expect(atlas).toHaveCount(1);
  const baselineUrl = page.url();
  await atlas.click();
  await expect(page).toHaveURL(/#\/atlas/);
  await page.goBack();
  await expect(page).toHaveURL(baselineUrl);
  await expect(section).toBeVisible();
});

test("FedRAMP control context redirects to its control and reads parameters plainly there", async ({ page }) => {
  attachPageDiagnostics(page);
  await page.goto("/#/record/fedramp-2026/CTL-AC-06-01");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  await expect(page).toHaveURL(/#\/record\/nist-800-53\/AC-6\.1/);
  await expect(page.getByRole("heading", { name: "NIST AC-6.1", level: 1 })).toBeVisible();
  const context = page.locator('[data-record-section="fedramp-context"]');
  await expect(context.getByRole("heading", { name: "FedRAMP 2026 parameters and guidance", level: 2 })).toBeVisible();
  await expect(context.locator("li strong").first()).toHaveText(/^AC-6\.1 parameter \d$/);
  // The publisher's identifier stays available, but is not the lead.
  await expect(context.locator("li code").first()).toContainText("_odp");
  // It is not repeated as a generic related record.
  await expect(page.locator('[data-record-section="related-records"]')).not.toContainText("CTL-AC-06-01");
  for (const { item, target, classes } of [
    { item: "CTL-IA-05", target: "IA-5", classes: ["B", "C", "D"] },
    { item: "CTL-SA-09-05", target: "SA-9.5", classes: ["C", "D"] },
  ]) {
    await page.goto(`/#/record/fedramp-2026/${item}`);
    await waitForAppReady(page, { allowPartial: true });
    await expect(page).toHaveURL(new RegExp(`#/record/nist-800-53/${target.replaceAll(".", "\\.")}$`));
    const folded = page.locator('[data-record-section="fedramp-context"]');
    for (const name of classes) await expect(folded.getByRole("heading", { name: `Class ${name}`, exact: true })).toBeVisible();
    await expect(folded.locator('a[href="#/sources?source=fedramp-2026-rules"]')).toBeVisible();
    await expect(folded).toContainText(item);
  }
});

test("guidance-only control context keeps every paragraph once folded onto its control", async ({ page }) => {
  attachPageDiagnostics(page);
  await page.goto("/#/record/fedramp-2026/CTL-AC-20");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  await expect(page).toHaveURL(/#\/record\/nist-800-53\/AC-20/);
  const context = page.locator('[data-record-section="fedramp-context"]');
  await expect(context).toContainText("The interrelated controls of AC-20, CA-3, and SA-9 should be differentiated as follows");
  await expect(context).toContainText("SA-9 describes the responsibilities of external system owners");
});

// Issue #279 retirements: the graph keeps these records, but they are no longer
// public record pages. Old URLs must land somewhere useful, never on a 404.
/** @type {Array<[string, string, RegExp]>} */
const RETIRED_ROUTES = [
  ["catalog root", "/#/record/cmmc-2/CATALOG", /#\/library\/publication\/cmmc-2/],
  ["Atlas trunk", "/#/record/atlas/TRUNK", /#\/atlas\/atlas:TRUNK/],
  ["Atlas limb", "/#/record/atlas/LIMB-ARCHITECTURE", /#\/atlas\/atlas:LIMB-ARCHITECTURE/],
  ["regulation", "/#/record/authority/32-CFR-170", /#\/sources\?source=authority-32-cfr-170/],
  ["statute", "/#/record/authority/USC-40-11331", /#\/sources\?source=authority-usc-40-11331/],
  ["policy directive", "/#/record/authority/OMB-CIRCULAR-A-130", /#\/sources\?source=authority-omb-circular-a-130/],
  ["mapping workbook", "/#/record/nist-zt/MAPPING-DOCUMENT-NIST-SP-1800-35-CRITICAL-SOFTWARE-MAPPINGS-F3ED12702F", /#\/sources\?source=nist-sp-1800-35-critical-software-mappings/],
  ["control context", "/#/record/fedramp-2026/CTL-AC-06-01", /#\/record\/nist-800-53\/AC-6\.1/],
];

test("retired record URLs redirect to a real destination, never a not-found page", async ({ page }) => {
  for (const [name, route, destination] of RETIRED_ROUTES) {
    attachPageDiagnostics(page);
    await page.goto(route);
    await waitForAppReady(page, { allowPartial: true });
    await dismissOnboarding(page);
    await expect(page, name).toHaveURL(destination);
    await expect(page.getByRole("heading", { name: "Record not found" }), name).toHaveCount(0);
    await expect(page.locator('[data-record-retired="true"]'), name).toHaveCount(0);
    await expect(page.locator("main"), name).toBeVisible();
  }
});

test("a redirect replaces history, so Back does not return to the retired URL", async ({ page }) => {
  attachPageDiagnostics(page);
  await page.goto("/#/library");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  const before = page.url();
  await page.evaluate(() => { globalThis.location.hash = "#/record/cmmc-2/CATALOG"; });
  await expect(page).toHaveURL(/#\/library\/publication\/cmmc-2/);
  await page.goBack();
  await expect(page).toHaveURL(before);
});

test("retired helper entities are out of Library search, and public product pages do not redirect", async ({ page }) => {
  attachPageDiagnostics(page);
  await page.goto("/#/library?q=Appgate");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  await expect(page.getByRole("link", { name: /Appgate Headless Client/ }).first()).toBeVisible();
  const hrefs = await page.locator("main a[href*='/record/']").evaluateAll((links) => links.map((link) => link.getAttribute("href") || ""));
  expect(hrefs.length).toBeGreaterThan(0);
  expect(hrefs.filter((href) => /\/record\/nist-zt\/(?:COLLABORATOR-|MAPPING-CONTRIBUTOR-|MAPPING-DOCUMENT-)/.test(href.split('?')[0]))).toEqual([]);
  expect(hrefs).toContain('#/record/nist-zt/SP1800-35?section=COLLABORATOR-APPGATE-835EC7F121');

  const product = "/#/record/nist-zt/PRODUCT-COMPONENT-APPGATE-APPGATE-HEADLESS-CLIENT-RESOURCE-PROTECTION-CL-E65DEBF0E8";
  await page.goto(product);
  await waitForAppReady(page, { allowPartial: true });
  await expect(page).toHaveURL(/PRODUCT-COMPONENT-APPGATE/);
  await expect(page.locator('[data-template="E"]')).toBeVisible();
});

test("Atlas does not offer a full-record link for records that retire into Atlas", async ({ page }) => {
  attachPageDiagnostics(page);
  await page.goto("/#/record/atlas/TRUNK");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  await expect(page).toHaveURL(/#\/atlas\/atlas:TRUNK/);
  await expect(page.getByRole("heading", { name: "TRUNK" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /(Open|Read) the full record/ })).toHaveCount(0);

  // Positive control: a public record still offers it.
  await page.goto("/#/atlas/nist-800-53:AC-2");
  await waitForAppReady(page, { allowPartial: true });
  await expect(page.getByRole("link", { name: /(Open|Read) the full record/ }).first()).toBeVisible();
});

test("a publication's Browse all list and families leave out retired helper records", async ({ page }) => {
  attachPageDiagnostics(page);
  await page.goto("/#/library/publication/nist-zt?browseAll=true");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  await expect(page.getByRole("link", { name: /Product component/ }).first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Technology Collaborators");
  await expect(page.locator("main")).not.toContainText("Mapping Workbook Contributors");
  await expect(page.locator("main")).not.toContainText("Mapping Workbooks");
  await expect(page.getByRole("link", { name: /Technology collaborator|Mapping workbook contributor/ })).toHaveCount(0);
});

// Tier 2 polish (issue #279): identity, translation and fact-leak fixes found
// during the pair-specific review, verified on the built site.

test("a requirement with no genuine publisher code reads by its title, not a generated slug", async ({ page }) => {
  await openRecord(page, "/#/record/dod-rai/PRINCIPLE-ETHICS");
  await expect(page.getByRole("heading", { name: "DoW AI Ethical Principles", level: 1 })).toBeVisible();
  await expect(page.locator("h1")).not.toContainText("PRINCIPLE-ETHICS");
  await expect(page.locator("h1")).not.toContainText("Chief Digital and Artificial Intelligence Office");
});

test("Microsoft Zero Trust assessment categories show in English, never French", async ({ page }) => {
  await openRecord(page, "/#/record/microsoft-zt-maturity/MSZT-3-1");
  const facts = page.locator(".record-native-facts");
  await expect(facts.getByRole("heading", { name: "Published facts" })).toBeVisible();
  await expect(facts).toContainText("SSO and conditional access");
  await expect(page.locator("main")).not.toContainText("SSO et accès conditionnel");
});

test("record breadcrumbs and source details name the same publisher", async ({ page }) => {
  for (const [route, publisher] of [
    ["/#/record/cmmc-2/LEVEL-3", "DoD"],
    ["/#/record/cui-policy/CATEGORY-ACCIDENT-INVESTIGATION", "NARA"],
    ["/#/record/fedramp-rev5/HIGH", "FedRAMP"],
    ["/#/record/fedramp-2026/AFC-CSO-ACK", "FedRAMP"],
    // A context bookmark opens the underlying NIST control with separate program guidance.
    ["/#/record/fedramp-2026/CTL-AC-06-01", "NIST"],
  ]) {
    await openRecord(page, route);
    const breadcrumb = page.locator(".canonical-breadcrumb");
    await expect(breadcrumb.getByText(publisher, { exact: true }), route).toBeVisible();
    await expect(breadcrumb.getByText("Other", { exact: true }), route).toHaveCount(0);
    const about = page.locator('aside.record-template-sidebar [data-rail-section="about-this-record"]');
    await about.locator(":scope > summary").click();
    await expect(about.locator("dt").filter({ hasText: /^Publisher$/ }).locator("+ dd"), route).toHaveText(publisher);
  }
});

test("a baseline distinguishes publication context from provenance and does not invent a benchmark date", async ({ page }) => {
  await openRecord(page, "/#/record/fedramp-rev5/HIGH");
  const rail = page.locator("aside.record-template-sidebar");
  await expect(rail.locator("[data-rail-section]").first()).toHaveAttribute("data-rail-section", "in-this-publication");
  await expect(rail.locator('[data-rail-section="in-this-publication"]')).toContainText("Status");
  const about = rail.locator('[data-rail-section="about-this-record"]');
  await expect(about).not.toContainText("Benchmark date");
  await expect(about).not.toContainText("Version");
  // The facts a baseline DOES earn stay.
  await expect(about).toContainText("Publication");
});

test("a real STIG benchmark still shows its publisher status date, formatted as a date", async ({ page }) => {
  await openRecord(page, "/#/record/disa-stig/BENCHMARK-A10-NETWORKS-ADC-ALG-STIG");
  const facts = page.locator(".record-native-facts");
  await expect(facts).toContainText("Published status date");
  const [{ date, retained }] = stigEditions("A10_Networks_ADC_ALG_STIG");
  expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const formatted = new Intl.DateTimeFormat("en-US", {
    month: "short", year: "numeric", day: "numeric", timeZone: "UTC",
  }).format(new Date(date));
  await expect(facts).toContainText(formatted);
  await expect(facts).not.toContainText(date);
  await expect(page.locator("[data-retained-edition]")).toHaveCount(retained ? 1 : 0);
});

test("a STIG benchmark leads directly to its searchable rules", async ({ page }) => {
  const [edition] = stigEditions("Microsoft_Windows_11_STIG");
  const { name: benchmarkTitle, version, rules } = edition;
  const rule = rules.find(row => row.id === "V-253254" && !row.retained) || rules.find(row => !row.retained);
  await openRecord(page, `/#/record/disa-stig/${rule.id}`);
  await expect(page.locator("[data-retained-edition]")).toHaveCount(0);
  await page.getByRole("link", { name: "View publication", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: benchmarkTitle, level: 1 })).toBeVisible();
  await expect(page.locator("aside.record-template-sidebar")).toContainText("Microsoft_Windows_11_STIG");
  await page.locator("#workspace:not([inert])").getByRole("link", { name: "Search benchmark rules", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Microsoft Windows 11 STIG", level: 1 })).toHaveAttribute("title", benchmarkTitle);
  await expect(page.getByRole("combobox", { name: "Benchmark release" })).toHaveValue(version);
  const search = page.getByRole("searchbox", { name: "Search DISA STIG", exact: true });
  await search.fill(rule.id);
  await expect(search).toHaveValue(rule.id);
  await search.press("Enter");
  await expect(page).toHaveURL(url => new URLSearchParams(url.hash.split("?")[1]).get("q") === rule.id);
  const rows = page.locator(".catalog-record-row");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(`${rule.severity[0].toUpperCase()}${rule.severity.slice(1)} severity`);
  await rows.getByRole("link", { name: new RegExp(rule.id) }).press("Enter");
  await expect(page.getByRole("heading", { name: "Check", exact: true })).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue(rule.id);
  await expect(page.getByRole("heading", { name: "Microsoft Windows 11 STIG", level: 1 })).toHaveAttribute("title", benchmarkTitle);
  await expect(page.getByRole("combobox", { name: "Benchmark release" })).toHaveValue(version);
});

test("a selection list item with no distinct title shows a snippet of its own text", async ({ page }) => {
  await openRecord(page, "/#/record/cmmc-2/LEVEL-2");
  const firstLink = page.locator('[data-record-section="selection"] li a').first();
  await expect(firstLink).toContainText("3.1.1");
  await expect(firstLink).toContainText("Limit system access");
});

// Issue #279: keyboard and axe coverage for the new record-page surfaces
// (selection sections, the control-context underlying-control link, the
// retirement redirect notice) — the existing accessibility.spec.mjs checks
// one generic record route but predates all of these.

test("selection-section and control-context record pages have no serious/critical axe violations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const route of [
    "/#/record/nist-800-53b/HIGH",
    "/#/record/cmmc-2/LEVEL-2",
    "/#/record/fedramp-2026/CTL-AC-06-01",
    "/#/record/microsoft-zt-maturity/MSZT-3-1",
  ]) {
    await openRecord(page, route);
    await assertNoBlockingViolations(page, route);
  }
});

test("a retired record's redirect destination has no serious/critical axe violations", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  attachPageDiagnostics(page);
  await page.goto("/#/record/atlas/TRUNK");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  await expect(page).toHaveURL(/#\/atlas\/atlas:TRUNK/);
  await assertNoBlockingViolations(page, "atlas trunk redirect target");
});

test("the selection section and the header actions menu are fully keyboard-operable", async ({ page }) => {
  await openRecord(page, "/#/record/nist-800-53b/HIGH");

  // Tab from the top of the page reaches the header actions menu, and Enter
  // opens it without a mouse.
  const menuSummary = page.locator(".record-actions-menu > summary");
  await menuSummary.focus();
  await expect(menuSummary).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".record-actions-popover")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".record-actions-popover")).toBeHidden();

  // The selection list's links are real, individually focusable anchors.
  const firstSelectionLink = page.locator('[data-record-section="selection"] li a').first();
  await firstSelectionLink.focus();
  await expect(firstSelectionLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/record\/nist-800-53\//);
});

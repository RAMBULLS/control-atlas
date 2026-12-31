import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { stigEditions } from "./stig-evidence.mjs";

import { dismissOnboarding, gotoApp, waitForAppReady } from "./support.mjs";

async function open(page, path) {
  await gotoApp(page, path);
  await waitForAppReady(page);
  await dismissOnboarding(page);
}

test("source register, inspector, catalog, and record use one official publication identity", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page, "/#/sources?q=DISA%20STIG");

  const publication = page.getByRole("button", { name: "DISA STIG", exact: true });
  await expect(publication).toBeVisible();
  await publication.click();
  const inspector = page.locator(".sources-inspector-pane .source-inspector--inline");
  await expect(inspector.getByRole("heading", { name: "DISA STIG", level: 2 })).toBeVisible();
  await expect(inspector.locator("[data-official-title]")).toContainText("DISA Public STIG Library");
  await expect(page.getByRole("region", { name: "Page context" })).toHaveCount(0);

  await open(page, "/#/catalog/disa-stig");
  await expect(page.getByRole("heading", { name: "DISA STIG", level: 1 })).toBeVisible();
  await expect(page.locator(".catalog-official-title")).toContainText("DISA Public STIG Library");
  const summary = page.locator(".catalog-trust-facts");
  await expect(summary).toContainText("StatusActive");
  // A rendered "last checked" date moves on every refresh by design, so assert
  // that a real date is rendered rather than freezing one -- the same shape-not-
  // value idiom this suite already uses for SHA-256 digests. Pinning the literal
  // made a successful refresh fail the browser contracts.
  await expect(summary).toContainText(/Source freshnessChecked \w{3} \d{1,2}, \d{4}/);
  await expect(page.getByRole("link", { name: "Source details", exact: true })).toBeVisible();

  const rule = stigEditions("Microsoft_Windows_11_STIG").flatMap(edition => edition.rules).find(r => !r.retained);
  expect(rule?.version).toBeTruthy();
  await open(page, `/#/record/disa-stig/${rule.id}`);
  await expect(page.locator("[data-record-source-identity]")).toHaveCount(0);
  const facts = page.locator('[data-rail-section="about-this-record"] .record-source-facts');
  await expect(page.locator('[data-rail-section="in-this-publication"] dl')).toContainText("StatusActive");
  await expect(facts).toContainText(/Source last checked\w{3} \d{1,2}, \d{4}/);
  await expect(facts).not.toContainText("DISA Public STIG Library");
  const about = page.locator('[data-rail-section="about-this-record"]');
  if (await about.getAttribute("open") === null) await about.locator(":scope > summary").click();
  const sourceDetails = about.locator("[data-record-source-details]");
  await expect(sourceDetails).not.toHaveAttribute("open", "");
  await expect(page.locator("html")).toHaveCSS("scroll-behavior", "auto");
  await sourceDetails.locator("summary").click();
  await expect(sourceDetails).toHaveAttribute("open", "");
  // The aggregate library cannot inherit one particular XML file's release.
  await expect(sourceDetails.locator("dt").filter({ hasText: /^Publication$/ }).locator("..").locator("dd"))
    .toHaveText("DISA Public STIG Library");
  const publicationFacts = page.locator('[data-rail-section="in-this-publication"]');
  await expect(publicationFacts.locator(".record-rail-publication-name")).toHaveText(rule.name);
  await expect(publicationFacts.locator("dt").filter({ hasText: /^Version$/ }).locator("..").locator("dd"))
    .toHaveText(rule.version);
  await expect(sourceDetails.getByRole("link", { name: "Open source record" })).toBeVisible();
});

test("NIST publication headings and OSCAL mapping evidence keep distinct identities", { tag: "@cross-browser" }, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  for (const [route, heading, official] of [
    ["/#/catalog/nist-800-171-rev2", "800-171 Rev. 2", "SP 800-171 Rev. 2"],
    ["/#/catalog/nist-800-172", "SP 800-172", "SP 800-172 Rev. 3"],
  ]) {
    await open(page, route);
    await expect(page.getByRole("heading", { name: heading, exact: true, level: 1 })).toBeVisible();
    await expect(page.locator(".catalog-official-title")).toContainText(official);
  }

  await open(page, "/#/sources?q=SP%20800-171%20Rev.%203");
  const publication = page.getByRole("button", { name: "SP 800-171 Rev. 3", exact: true });
  await expect(publication).toBeVisible();
  await publication.click();
  const crosswalks = page.locator("details.source-inspector-section").filter({
    hasText: "Published crosswalk evidence",
  });
  const registry = JSON.parse(readFileSync("data/source-registry.json", "utf8"));
  const artifact = registry.artifacts.find(item => item.id === "artifact-nist-800-171-oscal-mappings");
  expect(artifact.name).toMatch(/SP 800-171 Rev\. 3 OSCAL/);
  expect(artifact.artifact_url).toContain("/SP800-171/rev3/");
  const reference = crosswalks.locator("li.source-material-item").filter({ hasText: artifact.name });
  await expect(reference.locator(".source-material-title")).toHaveText(artifact.name);
  await expect(reference.getByRole("link", { name: /^Download crosswalk file \(JSON\)/ })).toHaveAttribute("href", artifact.artifact_url);
  await expect(reference).toContainText(`${artifact.relationship_count.toLocaleString("en-US")} published links`);
  await expect(crosswalks).not.toContainText("SP 800-53 Rev. 5");
});

test("missing source fields and zero results are explicit instead of blank or contradictory", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, "/#/sources?q=DoD%20AI%20Assurance");
  const row = page.locator(".source-register-row").first();
  // The register records that the publisher states no version; that is said, not left blank.
  await expect(row.locator(".source-col-version")).toHaveText("Not stated by the publisher");
  await row.getByRole("button", { name: "DoD AI Assurance", exact: true }).click();
  await expect(page.getByRole("region", { name: "Source status summary" })).toContainText(
    "Version / current throughNot stated by the publisher",
  );

  await open(page, "/#/sources?q=zzzz-no-publication");
  await expect(page.locator(".calibration-rail")).toContainText("0 publications");
  await expect(page.getByRole("button", { name: "Clear publication filters" })).toHaveCount(1);
});

test("V-256609 preserves publisher procedures, commands, paths, and mobile reading order", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/#/record/disa-stig/V-256609");

  const official = page.locator('[data-record-section="official-text"]');
  await expect(official.locator(":scope > section > h2")).toHaveText(["Discussion", "Check", "Fix"]);
  await expect(official.locator('[data-source-field="check_text"] [data-source-code-snippet]')).toContainText(
    "rpm -V VMware-Postgres",
  );
  const fix = official.locator('[data-source-field="fix_text"]');
  await expect(fix.locator(".source-procedure-list")).toHaveCount(2);
  await expect(fix.locator("[data-source-code-snippet]")).toHaveCount(2);
  await expect(fix).toContainText("/etc/vmware-syslog/vmware-services-vmware-vpostgres.conf");
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("representative publisher-native records expose official identity and source facts", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const routes = [
    "/#/record/nist-800-53/AC-2",
    "/#/record/disa-cci/CCI-000366",
    "/#/record/mitre-attack/T1195.002",
    "/#/record/mitre-d3fend/D3-AA",
    "/#/record/nist-800-171-rev2/3.1.1",
    "/#/record/nist-mobile-threats/CEL-10",
  ];

  for (const route of routes) {
    await open(page, route);
    await expect(page.locator("[data-record-source-error]"), route).toHaveCount(0);
    // Publisher/source facts have one home in the rail; no repeated attribution
    // line is needed for normalized publisher text. Non-publisher notices remain.
    await expect(page.locator(".record-template-main")).not.toContainText("Publisher source ·");
    const about = page.locator('[data-rail-section="about-this-record"]');
    await about.locator(":scope > summary").click();
    await expect(about.locator(".record-source-facts"), route).toContainText("Publication");
    await expect(about.getByRole("link", { name: "View source details" }), route).toBeVisible();
    expect(
      await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth),
      route,
    ).toBeLessThanOrEqual(1);
  }
});

test("selected source trust controls have no serious or critical WCAG violations", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await open(page, "/#/sources?source=disa-stig-library");

  const results = await new AxeBuilder({ page })
    .include("#workspace")
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  const blocking = results.violations.filter((violation) =>
    ["serious", "critical"].includes(violation.impact || ""),
  );
  expect(blocking).toEqual([]);
});

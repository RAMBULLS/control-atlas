import { expect, test } from "@playwright/test";

import {
  attachPageDiagnostics,
  dismissOnboarding,
  gotoApp,
  waitForAppReady,
} from "./support.mjs";

const publicationRecords = [
  ["nist-800-53", "AC-1", "NIST SP 800-53 Rev. 5", "NIST OSCAL Content"],
  ["nist-800-53a", "AC-1", "NIST SP 800-53A Assessment Procedures", "NIST OSCAL Content"],
  ["nist-800-171", "3.1.1", "NIST SP 800-171 Rev. 3", "NIST OSCAL Content"],
  [
    "csf-2",
    "CATEGORY-DE.AE",
    "NIST Cybersecurity Framework 2.0",
    "NIST OSCAL Content",
  ],
  [
    "nist-ssdf",
    "GROUP-PREPARE-THE-ORGANIZATION",
    "NIST SP 800-218 Secure Software Development Framework",
    "NIST SSDF OSCAL Content",
  ],
];

const publicationRoutes = [
  ["nist-800-53", "SP 800-53 Rev. 5", "NIST SP 800-53 Rev. 5", "National Institute of Standards and Technology (NIST)", "family", "families"],
  ["csf-2", "CSF 2.0", "NIST Cybersecurity Framework 2.0", "National Institute of Standards and Technology (NIST)", "category", "categories"],
];

test("publication pages lead with the practitioner name, keep the official identity, and use publisher-native tiers", async ({
  page,
}) => {
  test.setTimeout(120_000);
  attachPageDiagnostics(page);

  for (const [catalog, name, official, publisher, tier, tiers] of publicationRoutes) {
    await gotoApp(page, `/#/library/publication/${catalog}`);
    await waitForAppReady(page, { allowPartial: true });
    await dismissOnboarding(page);

    const publication = page.locator(".catalog-detail-page");
    await expect(publication).toBeVisible();
    await expect(publication).not.toHaveClass(/\bpanel\b/);
    await expect(page.locator(".research-pane")).toHaveCount(0);
    await expect(publication.getByRole("heading", { name, level: 1, exact: true })).toBeVisible();
    await expect(publication.locator(".catalog-official-title")).toContainText(official);
    await publication.getByRole("button", { name: "About this publication" }).click();
    await expect(page.locator(".research-pane .catalog-publisher")).toHaveText(`Published by ${publisher}`);
    await page.keyboard.press("Escape");
    await expect(
      publication.getByRole("link", { name: new RegExp(`^Open official publication for ${official.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) }),
    ).toBeVisible();
    await expect(publication.locator(`[data-published-tier="${tier}"]`).first()).toBeVisible();
    await expect(
      publication.getByRole("searchbox", { name: `Search ${name} ${tiers}` }),
    ).toBeVisible();
    await expect(publication).not.toContainText("Control Atlas note:");
    await expect(publication).not.toContainText("Published group");
  }
});

test("OSCAL-fed records display exact publication identity, not ingestion identity", async ({
  page,
}) => {
  attachPageDiagnostics(page);
  await page.setViewportSize({ width: 1440, height: 1000 });

  for (const [catalog, item, publication, ingestion] of publicationRecords) {
    await gotoApp(page, `/#/record/${catalog}/${item}`);
    await waitForAppReady(page);
    await dismissOnboarding(page);

    // The exact source identity now has one home in About, not a repeated
    // publisher line above the source text. Keep the identity distinction strict.
    const about = page.locator('[data-rail-section="about-this-record"]');
    await about.locator(":scope > summary").press("Enter");
    const sourceIdentity = about.locator(".record-source-facts > div").filter({
      has: page.locator("dt", { hasText: /^Publication$/ }),
    }).locator("dd");
    await expect(sourceIdentity).toBeVisible();
    await expect(sourceIdentity).toContainText(publication);
    await expect(sourceIdentity).not.toContainText(ingestion);
    await expect(about.getByRole("link", { name: "View source details" })).toBeVisible();
    await expect(page.locator(".record-template-main")).not.toContainText("Publisher source ·");
  }
});

test("a missing publication identity fails closed without guessed attribution", async ({
  page,
}) => {
  attachPageDiagnostics(page);
  let corruptedPublication = false;
  await page.route(/\/data\/generated\/(?:sources|catalog-bootstrap-record)\.json/, async (route) => {
    if (route.request().url().includes(".json.gz")) {
      await route.fulfill({
        status: 200,
        contentType: "application/gzip",
        body: "invalid gzip fixture",
      });
      return;
    }
    const response = await route.fetch();
    const artifact = await response.json();
    const register = artifact.catalog_bootstrap || artifact;
    if (register.record_source_delivery === "neighborhood-v1") {
      expect(register.source_ids).toContain("nist-csf-2");
      register.source_ids = register.source_ids.filter(id => id !== "nist-csf-2");
    } else {
      expect(register.sources.some(source => source.id === "nist-csf-2")).toBe(true);
      register.sources = register.sources.filter(source => source.id !== "nist-csf-2");
    }
    corruptedPublication = true;
    await route.fulfill({ response, json: artifact });
  });

  await gotoApp(page, "/#/record/csf-2/CATEGORY-DE.AE");
  // This fixture deliberately rejects the atomic register before data readiness.
  // Wait for the explicit fail-closed surface below, never a successful load.
  await dismissOnboarding(page);

  const identityUnavailable = page.getByText("Source identity unavailable", { exact: true });
  const rejectedRegister = page.getByText("Unable to load data", { exact: true });
  await expect(identityUnavailable.or(rejectedRegister)).toBeVisible();
  expect(corruptedPublication).toBe(true);
  if (await rejectedRegister.isVisible()) {
    await expect(page.locator("#app")).toHaveAttribute("data-app-ready", "error");
    await expect(page.locator("main")).toContainText("Something went wrong while loading Control Atlas. Try again in a moment.");
  } else await expect(
    page.getByText(
      "Can't confirm which publisher this came from, so it isn't shown as official yet.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByText(/Source excerpt from/i)).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: /view official source/i }),
  ).toHaveCount(0);
});

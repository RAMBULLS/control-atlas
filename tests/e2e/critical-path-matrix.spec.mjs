import { expect, test } from "@playwright/test";
import {
  revealRecordActions,
  attachPageDiagnostics,
  dismissOnboarding,
  gotoApp,
  waitForAppReady,
} from "./support.mjs";

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
});

test("critical path: Template B landing hero and four entry cards are visible", async ({
  page,
}) => {
  await gotoApp(page, "/");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await expect(
    page.getByRole("heading", {
      name: "Find security controls and guidance.",
    }),
  ).toBeVisible();

  await expect(page.getByRole("searchbox", { name: "Search Control Atlas" })).toBeVisible();
  await expect(page.locator(".home-search").getByRole("button", { name: "Search" })).toBeVisible();
  await expect(page.locator(".home-cartography")).toBeVisible();
  await expect(page.locator(".home-cartography [role=button]")).toHaveCount(9);
  await expect(page.locator(".home-tools, .home-metrics")).toHaveCount(0);
  // #540 replaces the former shortcut band with the Atlas and two direct editorial destinations.
  await expect(page.locator(".home-resource-feature a")).toHaveAttribute("href", "#/resources");
  await expect(page.locator(".home-section-heading a")).toHaveAttribute("href", "#/pulse");
});

test("critical path: the Atlas connection list walks to a published connected record", async ({
  page,
}) => {
  await gotoApp(
    page,
    "/#/explore?node=nist-800-53%3AAC-2&relationshipView=list",
  );
  await waitForAppReady(page);
  await dismissOnboarding(page);

  const table = page.getByRole("table", { name: "Relationship table" });
  await expect(table).toBeVisible({ timeout: 20000 });
  await table.locator("tbody tr").first().getByRole("link").first().click();
  await expect(page).toHaveURL(/#\/record\//);
  await expect(page).not.toHaveURL(/AC-2$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // And back into Atlas for that record's own connections.
  await revealRecordActions(page);
  await page.getByRole("link", { name: "See connections", exact: true }).click();
  await expect(page).toHaveURL(/#\/atlas\//);
  await expect(page.getByRole("link", { name: "Full connection list" })).toBeVisible({ timeout: 20000 });
});

test("critical path: Atlas selected record leaves the map for record detail", async ({
  page,
}) => {
  await gotoApp(page, "/#/explore?node=nist-800-53%3AAC-2");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await page.locator(".atl-inspector").getByRole("link", { name: "Open the full record" }).click();
  await expect(page).toHaveURL(/#\/record\/nist-800-53\/AC-2/);
  await expect(page.locator(".detail-page")).toBeVisible();
  await revealRecordActions(page);
  await expect(page.getByRole("link", { name: "See connections", exact: true })).toBeVisible();
});

test("critical path: browser back returns from a record to the original search", async ({
  page,
}) => {
  await gotoApp(page, "/#/search?q=AC-2");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await page.locator('[data-record-id="nist-800-53:AC-2"] .workspace-result-row__link').click();
  await expect(page.locator(".detail-page")).toBeVisible();
  await page.goBack();

  await expect(page).toHaveURL(/#\/library\?q=AC-2/);
  await expect(page.getByLabel("Search by ID, title or technology")).toHaveValue(
    "AC-2",
  );
});

test("critical path: Compare keeps evidence subordinate to the two-column crosswalk", async ({
  page,
}) => {
  await gotoApp(
    page,
    "/#/compare/relationships?intent=frameworks&source=nist-800-53&target=csf-2",
  );
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await expect(page.getByLabel("From", { exact: true })).toHaveValue("nist-800-53");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("csf-2");
  await page.getByRole("button", { name: "Compare frameworks", exact: true }).click();
  await expect(page.locator("#compare-results")).toBeVisible({
    timeout: 15000,
  });

  const table = page.getByRole("table", { name: "Published crosswalk mappings" });
  await expect(table).toBeVisible();
  await expect(table.locator("thead th")).toHaveText(["From", "Referenced requirements"]);
  const evidence = table.locator("details.mapping-row-details").first();
  await expect(evidence).not.toHaveAttribute("open", "");
  await evidence.locator("summary").click();
  await expect(evidence).toHaveAttribute("open", "");
  await expect(evidence.locator(".mapping-evidence-list")).not.toBeEmpty();
});

/**
 * Relationship-display governance summarises large connection groups behind a
 * disclosure. Open them so assertions cover every published row.
 */
async function openConnectionGroups(page) {
  const groups = page.locator("details:has([data-record-connection-id])");
  for (const group of await groups.all()) {
    await group.evaluate((element) => { element.setAttribute("open", ""); });
  }
}

test("critical path: library detail connections show meaning and source trust text", async ({
  page,
}) => {
  await gotoApp(page, "/#/record/nist-800-53/AC-2");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await expect(
    page.getByRole("heading", { name: "Related records" }).first(),
  ).toBeVisible();
  const relationshipCard = page.locator("[data-record-connection-id]").first();
  await expect(relationshipCard).toBeAttached();
  await openConnectionGroups(page);
  await expect(relationshipCard).toBeVisible();
  await expect(
    relationshipCard.locator(".relationship-meta"),
  ).not.toBeEmpty();
  await expect(
    relationshipCard.locator(".relationship-citation"),
  ).not.toBeEmpty();
});

test("critical path: record reading page uses a list and keeps the graph in Atlas", async ({
  page,
}) => {
  await gotoApp(
    page,
    "/#/record/nist-800-53/AC-2",
  );
  await waitForAppReady(page);
  await dismissOnboarding(page);

  const connections = page.locator('[data-record-section="related-records"]');
  await expect(connections).toBeVisible();
  expect(await connections.locator("ul").count()).toBeGreaterThan(0);
  await openConnectionGroups(page);
  await expect(connections.locator("ul").first()).toBeVisible();
  await expect(page.locator(".record-template .react-flow")).toHaveCount(0);
  await revealRecordActions(page);
  await expect(page.getByRole("link", { name: "See connections", exact: true })).toBeVisible();
});

test("critical path: MITRE library search returns technique with plain-language summary", async ({
  page,
}) => {
  test.setTimeout(120000);
  await gotoApp(page, "/?view=search&q=T1033");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await expect(
    page.locator("#library-results .workspace-result-row__link").first(),
  ).toBeVisible({
    timeout: 90000,
  });
  await page
    .locator("#library-results .workspace-result-row__link")
    .first()
    .click();
  await expect(page).toHaveURL(/record\/mitre-attack|library-detail/);
  await expect(
    page.getByRole("heading", { name: /T1033/, level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Technique Description", exact: true })).toBeVisible();
});

test("critical path: retired Compare workflows recover to the published crosswalk", async ({
  page,
}) => {
  for (const mode of ["baseline-compare", "stig-chain", "threat-chain"]) {
    await gotoApp(
      page,
      `/#/compare/${mode}?chainCatalog=mitre-attack&baselineA=nist-800-53b:LOW`,
    );
    await waitForAppReady(page);
    await dismissOnboarding(page);

    await expect(page).toHaveURL(/#\/compare$/);
    await expect(
      page.getByText(
        "This Compare link used a retired workflow. Start a published crosswalk here.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: "Compare" }),
    ).toBeVisible();
    await expect(page.getByLabel("From", { exact: true })).toHaveValue("nist-800-171");
    await expect(page.getByLabel("To", { exact: true })).toHaveValue("nist-800-53");
    await expect(page.locator("#compare-results tbody tr").first()).toBeVisible();
    await expect(page.locator(".chain-grid")).toHaveCount(0);
    await expect(page.getByLabel("Baseline A")).toHaveCount(0);
  }
});

test("critical path: keyboard focus reaches primary nav and search", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await gotoApp(page, "/?view=explore");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  const primaryNav = page.getByRole("navigation", {
    name: "Primary navigation",
  });
  const library = primaryNav.getByRole("link", {
    name: "Library",
    exact: true,
  });
  await library.focus();
  await expect(library).toBeFocused();
  const atlas = primaryNav.getByRole("link", {
    name: "Atlas",
    exact: true,
  });
  await expect(atlas).toHaveAttribute("href", "#/atlas");
  await atlas.focus();
  await expect(atlas).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Atlas", exact: true }),
  ).toBeVisible();
  await waitForAppReady(page);

  const search = page.getByRole("button", { name: "Open search" });
  await search.focus();
  await expect(search).toBeFocused();
  await page.keyboard.press("Enter");
  try {
    await expect(page.getByRole("searchbox", { name: "Search Control Atlas" })).toBeFocused();
  } catch (error) {
    await test.info().attach("keyboard-search-state", {
      body: JSON.stringify(await page.evaluate(() => ({
        href: globalThis.location.href,
        active: globalThis.document.activeElement?.outerHTML,
        root: { ...(/** @type {HTMLElement | null} */ (globalThis.document.querySelector("#root")))?.dataset },
        app: { ...(/** @type {HTMLElement | null} */ (globalThis.document.querySelector("#app")))?.dataset },
        dialogs: [...globalThis.document.querySelectorAll('[role="dialog"]')].map(node => ({
          label: node.getAttribute("aria-label"), visibility: globalThis.getComputedStyle(node).visibility,
        })),
      }))),
      contentType: "application/json",
    });
    throw error;
  }
});

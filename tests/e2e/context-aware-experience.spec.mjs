import { revealRecordActions } from "./support.mjs";
import { test, expect } from "@playwright/test";

async function open(page, path) {
  await page.goto(path);
  await expect(page.locator('[data-app-ready="true"]')).toBeVisible({ timeout: 30000 });
  if (path.startsWith("/#/record/")) {
    await expect(page.locator('[data-template="E"]')).toBeVisible();
    await expect(page.locator(".route-transition")).toBeHidden();
  }
}

test("Home is a calm, task-focused front door", async ({ page }) => {
  await open(page, "/#/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Find security controls and guidance.",
  );
  await expect(page.locator(".home-map-inspector")).toContainText("Select a topic to explore related publications.");
  await expect(page.getByRole("searchbox", { name: "Search Control Atlas" })).toBeVisible();
  await expect(page.locator(".home-search").getByRole("button", { name: "Search" })).toBeVisible();
  for (const entrance of ["Atlas", "Library", "Resources", "Pulse"]) {
    await expect(page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: entrance, exact: true })).toBeVisible();
  }
  await expect(page.locator(".home-cartography [role=button]")).toHaveCount(9);
  await expect(page.locator(".home-map-inspector").getByRole("link", { name: "Open the Atlas", exact: true })).toBeVisible();
  // #540 replaces the former shortcut band with the Atlas and two direct editorial destinations.
  await expect(page.locator(".home-resource-feature a")).toHaveAttribute("href", "#/resources");
  await expect(page.locator(".home-section-heading a")).toHaveAttribute("href", "#/pulse");
});

test("record leads with publisher text and contains no generated guidance", async ({ page }) => {
  await open(page, "/#/record/nist-800-53/AC-2");
  await expect(page.getByRole("heading", { name: "Control Statement", exact: true })).toBeVisible();
  const statement = page.locator('[data-source-field="description"] .source-text-blocks');
  await expect(statement).not.toBeEmpty();
  await expect(statement.locator('[data-source-clause="ac-2_smt.a"]')).toContainText("Define and document the types of accounts allowed");
  await expect(page.locator('[data-editorial-boundary="explicit"]')).toHaveCount(0);
  await expect(page.getByText(/What this is|What you need to do|How to satisfy it/i)).toHaveCount(0);
});

test("record template stays inside the mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, "/#/record/nist-800-53/AC-2");
  const overflow = await page.evaluate(() => ({
    body: globalThis.document.body.scrollWidth - globalThis.document.body.clientWidth,
    document: globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
  }));
  const templateRegions = page.locator(".record-template-grid, .record-official-text, .record-connections");
  expect(overflow.body).toBe(0);
  expect(overflow.document).toBe(0);
  expect(await templateRegions.count()).toBe(3);
  expect(await templateRegions.evaluateAll((groups) =>
    groups.map((group) => group.scrollWidth - group.clientWidth),
  )).toEqual([0, 0, 0]);
});

test("record actions preserve durable context across features", async ({ page }) => {
  await open(page, "/#/record/nist-800-53/AC-2");
  await revealRecordActions(page);
  await page.getByRole("link", { name: "See connections", exact: true }).click();
  await expect(page).toHaveURL(/#\/atlas\/nist-800-53(?::|%3A)AC-2/);

  await open(page, "/#/record/nist-800-53/AC-2");
  // The retained same-record entry can already have an open native disclosure.
  // Its captured input snapshot showed that clicking again correctly closed it.
  await revealRecordActions(page);
  await expect(page.locator(".record-actions-menu")).toHaveAttribute("open", "");
  await page.locator(".record-actions-popover").getByRole("link", { name: "Compare this record", exact: true }).click();
  await expect(page).toHaveURL(/#\/compare(?:\/relationships)?\?.*(source=nist-800-53.*items=AC-2|items=AC-2.*source=nist-800-53)/);
});

test("record types show source-native publisher fields", { tag: "@cross-browser" }, async ({ page }) => {
  const cases = [
    ["/#/record/disa-cci/CCI-000001", "Requirement", "The organization develops an access control policy"],
    ["/#/record/disa-stig/V-222387", "Discussion", "Application management includes the ability to control"],
    ["/#/record/nist-800-171/3.17.1", "Requirement", "Develop a plan for managing supply chain risks"],
    ["/#/record/mitre-attack/T1195.002", "Technique Description", "Adversaries may manipulate application software"],
  ];
  for (const [path, section, text] of cases) {
    await open(page, path);
    // The publisher can supply paragraphs or a structured list of clauses.
    const description = page.locator('[data-source-field="description"]');
    await expect(description.getByRole("heading", { name: section, exact: true })).toBeVisible();
    await expect(description.getByText(text).first()).toBeVisible();
  }
});

test("Library and Resources keep their result kinds distinct", async ({ page }) => {
  await open(page, "/#/library?q=access");
  await expect(page.locator('[data-result-class="published-record"]').first()).toBeVisible();
  await expect(page.locator('[data-result-class="resource"]')).toHaveCount(0);

  await open(page, "/#/resources?q=NISTControls");
  await expect(page.locator('[data-result-class="resource"]').first()).toBeVisible();
});

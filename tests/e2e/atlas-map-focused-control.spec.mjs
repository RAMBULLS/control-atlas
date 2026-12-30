// A focused record on the Atlas territory sheet, and its full connection list (#282 retired the
// classic record workspace; these protect the user jobs it served, not its panels).
import { expect, test } from "@playwright/test";
import {
  attachPageDiagnostics,
  dismissOnboarding,
  waitForAppReady,
} from "./support.mjs";

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
});

const overflow = (page) => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);

test("focused Atlas opens straight to the record, not a structural page", async ({ page }) => {
  // A saved classic "map" link lands on the record focus of the territory sheet.
  await page.goto("/#/explore?node=nist-800-53%3AAC-2&relationshipView=map");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await expect(page).toHaveURL(/#\/atlas\/nist-800-53:AC-2$/);
  await expect(page.getByRole("heading", { name: "Atlas", level: 1 })).toBeVisible();
  const details = page.locator(".atl-inspector");
  await expect(details).toContainText("AC-2", { timeout: 20000 });
  await expect(details).toContainText("SP 800-53 Rev. 5");
  await expect(details.getByRole("link", { name: "Full connection list" })).toBeVisible();
  await expect(details.getByRole("link", { name: "Open the full record" })).toBeInViewport();
  await expect(details.locator(".contextual-resources")).toBeVisible();
  expect(await details.evaluate(panel => panel.querySelector(".atl-actions").getBoundingClientRect().bottom <=
    panel.querySelector(".contextual-resources").getBoundingClientRect().top)).toBe(true);
  await expect(details.getByRole("link", { name: "Open the full record" })).toHaveAttribute("href", /#\/record\/nist-800-53\/AC-2/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator("#atl-focus")).toContainText("AC-2");
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test("focused record map keeps its labels clear of the tools and inspector when resized or reopened", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/#/atlas/nist-800-53:AC-2");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const atlas = page.locator(".atl-map");
  const details = atlas.locator(".atl-inspector");
  const checkLabels = async () => {
    await expect(details).toContainText("AC-2");
    await expect.poll(() => atlas.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const panel = element.querySelector(".atl-inspector")?.getBoundingClientRect();
      const labels = Array.from(element.querySelectorAll("svg.terr text"));
      const named = labels.filter(label => label.matches(".lm__name, .lm__type, .rec__code, .dname__text") ||
        (label.matches(".dname__blurb") && Number(globalThis.getComputedStyle(label).opacity) > 0));
      const markers = Array.from(element.querySelectorAll(".lm__dot"));
      const problems = [];
      for (const [index, label] of named.entries()) {
        const a = label.getBoundingClientRect();
        for (const other of [...named.slice(index + 1), ...markers]) {
          const b = other.getBoundingClientRect();
          if (Math.min(a.right, b.right) > Math.max(a.left, b.left) + 1 &&
            Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) + 1) {
            problems.push([element.clientWidth, label.textContent, other.textContent || other.closest("[data-landmark]")?.getAttribute("data-landmark"), a.toJSON(), b.toJSON()]);
          }
        }
      }
      for (const name of ["AC-2", "SP 800-53 Rev. 5", "RISK", "ARCHITECTURE", "DISA STIG"]) {
        const label = labels.find((candidate) => candidate.textContent === name);
        const position = label?.getBoundingClientRect();
        if (!position || !panel || position.top < bounds.top || position.bottom > bounds.bottom ||
          position.left < bounds.left || position.right > panel.left) problems.push(name);
      }
      return problems;
    })).toEqual([]);
  };
  await expect(details).toContainText("AC-2");
  await page.evaluate(() => globalThis.document.fonts.ready);
  await atlas.screenshot({ path: test.info().outputPath("focused-map.png") });
  await checkLabels();
  await page.setViewportSize({ width: 1280, height: 800 });
  await checkLabels();
  await details.getByRole("button", { name: "Close details" }).click();
  await expect(details).toHaveCount(0);
  await atlas.getByRole("button", { name: "Record AC-2", exact: true }).press("Enter");
  await checkLabels();
});

test("List uses the same published set and exposes traceable source references", async ({ page }) => {
  await page.goto("/#/explore?node=nist-800-53%3AAC-2&relationshipView=list");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  const table = page.getByRole("table", { name: "Relationship table" });
  await expect(table).toBeVisible({ timeout: 20000 });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  await expect(table.getByText("Evidence", { exact: true }).first()).toBeVisible();
  await expect(table).not.toContainText("Expanded item");
  await expect(table).not.toContainText("nist-olir-");
  // Each row says which relationship class it is and which way it runs.
  await expect(table.getByRole("columnheader", { name: "Class and direction" })).toBeVisible();
  await expect(table.locator("tbody tr").first()).toContainText(
    /Structure|Applicability|Correlation|Implementation|Assessment|Process|Cross-framework|Threat/,
  );
  await expect(table.locator("tbody tr").first()).toContainText(/From selected record|To selected record/);
});

test("AC-2 desktop list masks the map and gives connected items room and publication context", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/#/atlas/nist-800-53:AC-2?relationshipView=list");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const region = page.getByRole("region", { name: "All connections · AC-2" });
  const table = region.getByRole("table", { name: "Relationship table" });
  await expect(table).toBeVisible();
  await expect(page.locator("svg.terr")).toHaveCount(0);
  await expect(page.locator(".atl > .atlas-sidebar")).toHaveCount(0);
  await expect(page.locator(".atl > .atl-map__actions")).toHaveCount(0);
  await expect(page.locator(".atl")).not.toHaveClass(/atl--rail/);
  await expect(table.locator("tbody tr").nth(2)).toBeInViewport({ ratio: 1 });
  const requirement = table.getByRole("link", { name: /^3\.1\.1 — / }).first();
  await expect(requirement.locator("..")).toContainText(/800-171/);
  await expect(region.getByLabel("Relationship", { exact: true })).toBeInViewport();
  const evidence = table.locator("details.relationship-source-refs").filter({ has: page.locator("li") }).first();
  await evidence.locator("summary").press("Enter");
  await expect(evidence.locator("li").first()).toBeVisible();
  await region.getByRole("button", { name: "Back to the map" }).press("Enter");
  await expect(page).toHaveURL(/#\/atlas\/nist-800-53:AC-2$/);
  const fullList = page.getByRole("link", { name: "Full connection list" });
  await expect(fullList).toBeFocused();
  await fullList.press("Enter");
  await expect(region.getByRole("heading", { name: "All connections · AC-2" })).toBeFocused();
});

test("zero-published-edge records render an honest empty list", async ({ page }) => {
  await page.goto("/#/atlas/disa-cci:CCI-000220?relationshipView=list");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  const list = page.getByRole("region", { name: /All connections/ });
  await expect(list).toContainText("No published connections for", { timeout: 20000 });
  await expect(page.getByRole("table", { name: "Relationship table" })).toHaveCount(0);
});

test("the connection list reads on a phone without page overflow", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/#/atlas/nist-800-53:AC-2?relationshipView=list");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await expect(page.getByRole("table", { name: "Relationship table" })).toBeVisible({ timeout: 20000 });
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Back to the map" }).click();
  await expect(page.getByRole("link", { name: "Full connection list" })).toBeVisible();
});

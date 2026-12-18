import { expect, test } from "@playwright/test";
import {
  attachPageDiagnostics,
  dismissOnboarding,
  waitForAppReady,
} from "./support.mjs";

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
});

test("landing presents Template B search, four destinations, and governed tag browsing", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await expect(
    page.getByRole("heading", {
      name: "Find security controls and guidance.",
    }),
  ).toBeVisible();

  await expect(page.getByRole("searchbox", { name: "Search Control Atlas" })).toBeVisible();
  await expect(page.locator(".home-search").getByRole("button", { name: "Search" })).toBeVisible();
  await expect(page.locator(".site-header .brand-name")).toHaveText("Control Atlas");
  await expect(page.locator("[data-brand-word]")).toHaveCount(0);
  await expect(page.locator(".home-cartography [role=button]")).toHaveCount(9);
  await expect(page.locator(".home-tools, .home-metrics")).toHaveCount(0);
  // #540 replaces the former shortcut band with the Atlas and two direct editorial destinations.
  await expect(page.locator(".home-resource-feature a")).toHaveAttribute("href", "#/resources");
  await expect(page.locator(".home-section-heading a")).toHaveAttribute("href", "#/pulse");
  await expect(page.locator(".home-ecosystem, .home-capability-preview")).toHaveCount(0);

  const urlBeforeSkip = page.url();
  await page.locator(".skip-link").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#workspace")).toBeFocused();
  expect(page.url()).toBe(urlBeforeSkip);
});

test("the local release server mirrors production compression for built styles", async ({
  request,
}) => {
  const home = await request.get("/", {
    headers: { "Accept-Encoding": "gzip" },
  });
  const stylesheet = (await home.text()).match(/href="\.\/(assets\/[^"]+\.css)"/)?.[1];
  expect(stylesheet).toBeTruthy();

  const response = await request.get(`/${stylesheet}`, {
    headers: { "Accept-Encoding": "gzip" },
  });
  expect(response.headers()["content-encoding"]).toBe("gzip");
});

test("Brand stays still and native Home history remains coherent", async ({
  page,
}) => {
  await page.goto("/");
  await waitForAppReady(page);

  await expect(page.locator("[data-brand-word]")).toHaveCount(0);

  await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Library", exact: true }).click();
  await waitForAppReady(page);
  await expect(page).toHaveURL(/#\/library/);

  await page.goBack();
  await waitForAppReady(page);
  await expect(
    page.getByRole("heading", {
      name: "Find security controls and guidance.",
    }),
  ).toBeVisible();

  await page.goForward();
  await waitForAppReady(page);
  await expect(page).toHaveURL(/#\/library/);
});

test("landing search and brand-home flow work without legacy onboarding surfaces", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.goto("/?view=explore");
  await dismissOnboarding(page);

  await expect(
    page.getByRole("heading", { name: "Library", level: 1 }).first(),
  ).toBeVisible({
    timeout: 90000,
  });

  await page
    .locator('[data-react-root] header.site-header .brand-home')
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Find security controls and guidance.",
    }),
  ).toBeVisible({
    timeout: 15000,
  });
  // "Novice" is retired product vocabulary; it must not return anywhere.
  await expect(page.getByText(/novice/i)).toHaveCount(0);
  await expect(page.getByText("Expert Mode")).toHaveCount(0);
});

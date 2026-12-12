import { expect, test } from "@playwright/test";
import {
  attachPageDiagnostics,
  dismissOnboarding,
  gotoApp,
  waitForAppReady,
} from "./support.mjs";

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("Starting an authorization links to the next guide and working task", async ({ page }) => {
  await gotoApp(page, "/#/guides?pattern=starting-an-authorization");
  await dismissOnboarding(page);
  const nextSteps = page.getByRole("navigation", { name: "Next steps" });
  const selectingControls = nextSteps.getByRole("link", { name: "Selecting controls", exact: true });
  const authorizationPackage = nextSteps.getByRole("link", { name: "Build an authorization package", exact: true });

  await selectingControls.click();
  await expect(page.getByRole("heading", { name: "Selecting controls", level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Starting an authorization", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Official references", exact: true })).toBeVisible();

  await authorizationPackage.click();
  await expect(page).toHaveURL(/#\/build\/tasks\/build-authorization-package/);
});

test("a visitor can start from Guides on Home without opening the header menu", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await gotoApp(page, "/");
  await dismissOnboarding(page);
  const guides = page.getByRole("main").getByRole("link", { name: "Start with Guides", exact: true });
  await expect(guides).toBeInViewport();
  await guides.click();
  await expect(page.getByRole("heading", { name: "Guides", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /Starting an authorization/i })).toBeVisible();
});

test("a publication opened from a guide keeps a contextual return alongside Library browsing", async ({ page }) => {
  await gotoApp(page, "/#/guides?pattern=starting-an-authorization");
  await dismissOnboarding(page);
  await page.getByRole("link", { name: "Browse SP 800-37 in Catalog", exact: true }).click();
  await expect(page).toHaveURL(/#\/library\/publication\/nist-800-37.*fromGuide=starting-an-authorization/);
  const backToGuide = page.getByRole("link", { name: "Back to Starting an authorization", exact: true });
  await expect(backToGuide).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Library", exact: true })).toBeVisible();
  await backToGuide.click();
  await expect(page.getByRole("heading", { name: "Starting an authorization", level: 1 })).toBeVisible();
});

test("an unavailable Guide points readers to the current directory", async ({ page }) => {
  await gotoApp(page, "/#/guides?pattern=unavailable-guide");
  await expect(page.getByText("This guide is unavailable. Choose a guide below.", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: /Starting an authorization/i }).click();
  await expect(page.getByRole("heading", { name: "Starting an authorization", level: 1 })).toBeVisible();
});

test("WS5 Home implements Template B with one search, the Atlas, three tools, and Library discovery", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await gotoApp(page, "/");
  await waitForAppReady(page, { allowPartial: true });

  const template = page.locator('[data-template="B"]');
  await expect(template).toBeVisible();
  await expect(template.locator(".home-hero")).toHaveCount(1);
  await expect(template.locator(".home-search")).toHaveCount(1);
  await expect(template.locator(".home-tools .home-tool")).toHaveCount(3);
  await expect(template.locator(".home-tool__label")).toHaveText(["Compare", "Templates", "Resources"]);
  await expect(template.getByRole("link", { name: "Open the Atlas", exact: true })).toHaveAttribute("href", "#/atlas");
  await expect(template.locator(".home-start__link")).toHaveCount(0);
  await expect(template.getByRole("heading", { name: "Make federal cybersecurity make sense.", level: 1 })).toBeVisible();
  await expect(template.locator(".home-lead")).toContainText("Search controls, STIGs, and guidance. Follow their connections back to the source.");
  await expect(template.getByText(/publisher|provenance|mapping/i)).toHaveCount(0);
  await expect(template.locator(".home-ecosystem, .home-primary-actions")).toHaveCount(0);
  await expect(template.getByText("Start with your work", { exact: true })).toHaveCount(0);

  const libraryDiscovery = template.getByRole("region", { name: "Browse the Library" });
  const discoveryLinks = libraryDiscovery.locator(".home-library__item");
  await expect(libraryDiscovery.getByRole("heading", { name: "Browse the Library", level: 2 })).toBeVisible();
  await expect(discoveryLinks).toHaveCount(5);
  // The practitioner question leads and the collection name is the headline;
  // the record count is footer metadata, never the reason to look.
  await expect(discoveryLinks.locator(".home-library__question")).toHaveText([
    "What you have to do",
    "What applies to your system",
    "How it gets checked",
    "How systems get hardened",
    "What it defends against",
  ]);
  await expect(discoveryLinks.locator(".home-library__label")).toHaveText([
    "Controls & requirements",
    "Baselines & profiles",
    "Assessment & process",
    "Configuration rules",
    "Threats & defenses",
  ]);
  const discoveryCounts = await discoveryLinks.locator(".home-library__count").allTextContents();
  expect(discoveryCounts).toHaveLength(5);
  expect(discoveryCounts.every((count) => /^\d[\d,]* records\s*→?$/.test(count))).toBe(true);
  await expect(libraryDiscovery.getByRole("link", { name: "All records", exact: true })).toBeVisible();
  await expect(template.getByText(/more records|bigger tag/i)).toHaveCount(0);
  await expect(template.locator("[data-tag-count-scale]")).toHaveCount(0);
  await expect(template.locator(".home-area-browse, .home-ecosystem-areas, .home-area-link")).toHaveCount(0);
  // One taxonomy only: every card filters by record kind, never by tag.
  expect(await discoveryLinks.evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual([
    "#/library?kind=requirements",
    "#/library?kind=baselines-profiles",
    "#/library?kind=process-methods",
    "#/library?kind=technical-rules",
    "#/library?kind=threats-defenses",
  ]);

  const accentColors = await template.locator(".home-tool__action").evaluateAll((actions) => (
    actions.map((action) => globalThis.getComputedStyle(action).color)
  ));
  expect(new Set(accentColors).size).toBe(1);
});

test("WS5 Library discovery cards open the counted canonical filter states", async ({ page }) => {
  // Five full app loads and five Library data loads in one test. That fits the
  // 30s default alone but not beside three other workers, and the filter chip
  // is the first thing rendered after the Library's own data lands — so the
  // assertion below was racing that load on a 5s default rather than testing
  // the product.
  test.setTimeout(120_000);
  const discoveries = [
    ["Controls & requirements", "Requirements"],
    ["Baselines & profiles", "Baselines & profiles"],
    ["Assessment & process", "Process & methods"],
    ["Configuration rules", "Technical rules"],
    ["Threats & defenses", "Threats & defenses"],
  ];

  for (const [label, filterLabel] of discoveries) {
    await gotoApp(page, "/");
    await waitForAppReady(page, { allowPartial: true });
    const discovery = page.locator(".home-library__item").filter({ hasText: label });
    const count = (await discovery.locator(".home-library__count").innerText()).replace(/\s+records\s*→?$/i, "");
    expect(count).toMatch(/^\d[\d,]*$/);
    await discovery.click();

    await expect(page).toHaveURL(/#\/library\?kind=/);
    await expect(
      page.getByLabel("Active filters").getByRole("button", { name: filterLabel }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("status")).toContainText(count);
    await expect(page.getByRole("list", { name: "Search results" }).getByRole("listitem").first()).toBeVisible();
  }
});

test("WS5 Library discovery remains bounded and usable at all supported widths", async ({ page }) => {
  test.setTimeout(90_000);
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    await gotoApp(page, "/");
    await waitForAppReady(page, { allowPartial: true });

    const navigation = page.getByRole("region", { name: "Browse the Library" });
    await expect(navigation.locator(".home-library__item")).toHaveCount(5);
    expect(
      await page.locator("html").evaluate((element) => element.scrollWidth - element.clientWidth),
      `${width}px Home overflow`,
    ).toBeLessThanOrEqual(1);
    const targets = await navigation.locator(".home-library__item").evaluateAll((links) => links.map((link) => {
      const box = link.getBoundingClientRect();
      return { height: box.height, width: box.width };
    }));
    expect(targets.every((target) => target.height >= 44 && target.width >= 44), `${width}px discovery targets`).toBe(true);
  }
});

test("WS6 About tells the product story with its source boundary", async ({ page }) => {
  await gotoApp(page, "/#/about");
  await waitForAppReady(page);
  const article = page.getByRole("article");
  await expect(page.locator('[data-page-template="knowledge-base"]')).toBeVisible();
  await expect(page.locator(".about-card-grid, .summary-card")).toHaveCount(0);
  await expect(article).toContainText("Control Atlas is a free research tool for people working with federal cybersecurity requirements.");
  await expect(article).toContainText("Publisher text and published connections stay separate from Control Atlas explanations and navigation.");
  await expect(article).toContainText("It does not decide what applies to your system");
  const contents = page.getByRole("navigation", { name: "Jump to About section" });
  for (const title of [
    "Trace federal cybersecurity requirements to their sources",
    "From publication to next action",
    "Check the source before you act",
    "Built in the open",
  ]) {
    const heading = article.getByRole("heading", { level: 2, name: title });
    await expect(heading).toBeVisible();
    const jump = contents.getByRole("button", { name: `Jump to ${title}`, exact: true });
    await expect(jump).toHaveText(title);
    await jump.press("Enter");
    await expect(heading.locator("..")).toBeFocused();
  }
  await expect(article.locator(":scope > section")).toHaveCount(4);
  await expect(page.getByRole("complementary", { name: "On this page" })).toBeVisible();
  const sourceSummary = await article.getByText(/The source register lists/).innerText();
  const sourceLine = sourceSummary.match(/[\d,]+ publications and policy documents\./)?.[0] ?? "";
  expect(sourceLine).not.toBe("");
  await article.getByRole("link", { name: "Sources", exact: true }).click();
  await expect(page.getByText(sourceLine, { exact: true })).toBeVisible();
});

test("WS5 Guides implements a numbered, icon-bearing, whole-card Template F directory", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await gotoApp(page, "/#/guides");
  await waitForAppReady(page);

  const template = page.locator('[data-template="F"]');
  await expect(template).toBeVisible();
  await expect(template.getByRole("heading", { name: "Guides", level: 1 })).toBeVisible();

  const cards = template.locator("a.guide-card");
  await expect(cards).toHaveCount(11);
  await expect(cards.locator(".guide-card__icon svg")).toHaveCount(11);
  await expect(cards.locator(".bucket-tag")).toHaveCount(11);
  await expect(cards.locator(".guide-card__number")).toHaveText(
    Array.from({ length: 11 }, (_, index) => `Guide ${String(index + 1).padStart(2, "0")}`),
  );

  const iconShapes = await cards.locator(".guide-card__icon svg").evaluateAll((icons) => (
    icons.map((icon) => icon.innerHTML)
  ));
  expect(new Set(iconShapes).size).toBe(11);

  const firstCard = cards.first();
  const firstTitle = await firstCard.locator("strong").innerText();
  await firstCard.click();
  await expect(page).toHaveURL(/#\/guides\?pattern=starting-an-authorization/);
  await expect(page.getByRole("heading", { name: firstTitle, level: 1 })).toBeVisible();
  await expect(page.locator('[data-page-template="knowledge-base"]')).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Guide context" })).toContainText("Guide 01 of 11");
  const article = page.getByRole("article");
  for (const title of ["When it matters", "What this means", "Limitations", "Official references"]) {
    await expect(article.getByRole("heading", { name: title, level: 2 })).toBeVisible();
  }
  await expect(article.locator(".summary-card")).toHaveCount(1);
  const contents = page.getByRole("complementary", { name: "Guide contents" });
  await expect(contents).toBeVisible();
  await expect(contents).toContainText("Prepare, Categorize, and Select");
  await expect(contents).not.toContainText("Risk Management Framework for Information Systems");
  await contents.getByRole("button", { name: "Jump to Official references", exact: true }).press("Enter");
  const references = article.locator("#guide-references");
  await expect(references).toBeFocused();
  await expect(references.getByRole("link", { name: /SP 800-37 Rev\. 2/ })).toHaveAttribute(
    "href",
    "https://csrc.nist.gov/pubs/sp/800/37/r2/final",
  );
});

test("WS5 Home and Guides stack without horizontal overflow below 640 pixels", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });

  for (const path of ["/", "/#/guides"]) {
    await gotoApp(page, path);
    await waitForAppReady(page, { allowPartial: true });
    await expect(page.evaluate(() => (
      globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth
    ))).resolves.toBe(true);
  }

  const cards = page.locator("a.guide-card");
  await expect(cards).toHaveCount(11);
  const firstLeft = await cards.first().evaluate((card) => card.getBoundingClientRect().left);
  const secondLeft = await cards.nth(1).evaluate((card) => card.getBoundingClientRect().left);
  expect(Math.abs(firstLeft - secondLeft)).toBeLessThanOrEqual(1);
});

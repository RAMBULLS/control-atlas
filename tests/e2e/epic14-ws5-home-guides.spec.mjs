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
  const guides = page.getByRole("navigation", { name: "Footer navigation" }).getByRole("link", { name: "Guides", exact: true });
  await expect(guides).toHaveAttribute("href", "#/guides");
  await expect(page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link")).toHaveText(["Home", "Atlas", "Library", "Compare", "Resources", "Pulse"]);
  await guides.click();
  await expect(page.getByRole("heading", { name: "Guides", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: /Starting an authorization/i })).toBeVisible();
  await page.goBack();
  await waitForAppReady(page);
  await expect(guides).toBeFocused();
  await expect(page.locator("#workspace .home-map")).toBeVisible();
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
  const home = page.locator(".home-curated");
  await expect(home).toBeVisible();
  await expect(home.locator(".home-search")).toHaveCount(1);
  await expect(home.locator(".home-search input[type=search]")).toBeVisible();
  await expect(home.locator(".home-cartography")).toBeVisible();
  await expect(home.locator('.home-cartography [role="button"]')).toHaveCount(9);
  await expect(home.locator(".home-map-inspector").getByRole("link", { name: "Open the Atlas", exact: true })).toHaveAttribute("href", "#/atlas");
  await expect(home.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(home.locator(".home-editorial").getByRole("heading", { name: "Pulse", exact: true })).toBeVisible();
  await expect(home.locator(".home-editorial").getByRole("link", { name: /All updates/ })).toHaveAttribute("href", "#/pulse");
  await expect(home.locator(".home-resource-feature").getByRole("link")).toHaveAttribute("href", "#/resources");
  await expect(home.locator(".home-tools, .home-library__list, .home-start__link, [data-tag-count-scale]")).toHaveCount(0);
  const mapBounds = await home.locator(".home-cartography").boundingBox();
  const editorialBounds = await home.locator(".home-editorial").boundingBox();
  expect(mapBounds.width).toBeGreaterThanOrEqual(1000);
  expect(editorialBounds.y).toBeGreaterThanOrEqual(mapBounds.y + mapBounds.height);
  const reset = home.getByRole("button", { name: "Reset map", exact: true });
  await expect(reset).toBeDisabled();
  const topic = home.locator('.home-cartography [role="button"]').first();
  await topic.press("Space");
  await expect(topic).toBeFocused();
  await expect(topic).toHaveAttribute("aria-pressed", "true");
  await expect(reset).toBeEnabled();
  await expect(home.locator(".home-map-inspector a")).toHaveAttribute("href", /atlasLimb=/);
  await reset.click();
  await expect(home.locator('.home-cartography [aria-pressed="true"]')).toHaveCount(0);
  await expect(reset).toBeDisabled();
  const search = home.locator(".home-search input");
  await search.fill("MySQL");
  await search.press("Enter");
  await expect(page).toHaveURL(/#\/library\?q=MySQL/);
});

test("WS5 Library discovery cards open the counted canonical filter states", async ({ page }) => {
  test.setTimeout(120_000);
  const scopes = [
    ["controls", "requirements"], ["frameworks", "baselines-profiles"],
    ["assessment", "process-methods"], ["configuration", "technical-rules"], ["threats", "threats-defenses"],
  ];
  for (const [collection, legacyKind] of scopes) {
    await gotoApp(page, "/#/library");
    await waitForAppReady(page, { allowPartial: true });
    const category = page.getByRole("navigation", { name: "Library categories" }).locator(`#library-category-${collection}`);
    await category.click();
    await expect(page).toHaveURL(new RegExp("collection=" + collection));
    await expect(category).toHaveAttribute("aria-current", "page");
    const publication = page.locator(".library-directory a.library-publication").first();
    await expect(publication).toBeVisible();
    const destination = await publication.getAttribute("href");
    await publication.click();
    await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe(destination);
    // Older public kind links remain valid even though Home no longer advertises a shortcut strip.
    await gotoApp(page, "/#/library?kind=" + legacyKind);
    await waitForAppReady(page);
    await expect(page.getByRole("list", { name: "Search results" }).getByRole("listitem").first()).toBeVisible();
  }
});

test("WS5 Library discovery remains bounded and usable at all supported widths", async ({ page }) => {
  test.setTimeout(90_000);
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    await gotoApp(page, "/#/library");
    await waitForAppReady(page);
    const directory = page.getByRole("navigation", { name: "Publications", exact: true });
    await expect(directory).toBeVisible();
    await expect(directory.locator('a[data-publication-card="disa-stig"]')).toBeVisible();
    await expect(directory.locator('a[data-publication-card="disa-srg"]')).toBeVisible();
    expect(await directory.locator("a.library-publication").count()).toBeGreaterThan(6);
    expect(await page.locator("html").evaluate(element => element.scrollWidth - element.clientWidth), `${width}px Library overflow`).toBeLessThanOrEqual(1);
    const targets = await directory.locator("a.library-publication").evaluateAll(links => links.map(link => ({ height: link.getBoundingClientRect().height, width: link.getBoundingClientRect().width })));
    expect(targets.every(target => target.height >= 44 && target.width >= 44), `${width}px directory targets`).toBe(true);
    await expect(page.locator(".library-constellation")).toBeVisible();
    const search = page.locator(".workspace-search input");
    await search.fill("AC-2");
    await expect(page.locator(".library-constellation")).toHaveCount(0);
    await search.fill("");
    await expect(page.locator(".library-constellation")).toBeVisible();
    await expect(directory).toBeVisible();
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

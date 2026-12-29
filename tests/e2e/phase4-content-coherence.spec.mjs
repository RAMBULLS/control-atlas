import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import {
  attachPageDiagnostics,
  dismissOnboarding,
  waitForAppReady,
} from "./support.mjs";

test.beforeEach(async ({ page }) => {
  attachPageDiagnostics(page);
});

test("Phase 4 Guides provide a complete procedural handoff", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/guides?pattern=starting-an-authorization");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  const article = page.getByRole("article");
  for (const heading of [
    "Goal",
    "When it matters",
    "Before you start",
    "Steps",
    "Output and checks",
    "What this means",
    "Limitations",
    "Official references",
  ]) {
    await expect(article.getByRole("heading", { name: heading, level: 2 })).toBeVisible();
  }
  await expect(article.locator(".guide-procedure-steps > li")).toHaveCount(3);
  await expect(article.getByText("Expected output:")).toBeVisible();
  expect(await page.evaluate(() => (
    globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth
  ))).toBe(true);

  const contents = page.getByRole("complementary", { name: "Guide contents", includeHidden: true });
  await page.setViewportSize({ width: 1023, height: 768 });
  await expect(contents).toBeHidden();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(contents).toHaveCSS("width", "200px");
});

test("Phase 4 Templates expose setup and output, then preview document structure", async ({ page }) => {
  await page.goto("/#/build/documents");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  const firstDocument = page.locator(".template-card-details").first();
  const setup = page.locator(".template-card-disclosure").first();
  await expect(setup).not.toHaveAttribute("open", "");
  await setup.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(setup).toHaveAttribute("open", "");
  await expect(firstDocument).toContainText("Setup:");
  await expect(firstDocument).toContainText("Output:");

  await page.goto("/#/build/documents/security_plan_starter?framework=nist-800-53&baseline=MODERATE");
  await waitForAppReady(page);
  const preview = page.locator(".template-document-preview");
  await expect(preview).toBeVisible();
  await expect(preview.locator(".template-document-preview-summary")).toContainText("Sections");
  await expect(preview.locator(".template-document-preview-outline li")).toHaveCount(16);
  await expect(preview.locator(".template-document-preview-outline")).toContainText("Selected Control Scope");
  await expect(preview.locator("table")).toHaveCount(1);
  const context = page.getByRole("complementary", { name: "Current document" });
  const selectedContext = context.locator(".compare-scope-list > div").filter({ hasText: "Selected context" });
  const artifactBasis = context.locator(".compare-scope-list > div").filter({ hasText: "Artifact basis" });
  await expect(selectedContext).toContainText("SP 800-53 Rev. 5");
  await expect(selectedContext).toContainText("Moderate baseline");
  // The file is built on NIST RMF concepts. A FedRAMP source that happens to be
  // first in a list must not be presented as the basis of an SP 800-53 file.
  await expect(artifactBasis).toContainText("NIST SP 800-37 Rev. 2");
  await expect(artifactBasis).not.toContainText("FedRAMP");
  // The published-source list follows the same rule: no FedRAMP resources on an
  // SP 800-53 file until FedRAMP is the selected program.
  const publishedSources = context.locator(".template-sources-panel");
  await expect(publishedSources).not.toHaveAttribute("open", "");
  const sourceToggle = publishedSources.locator(":scope > summary");
  await expect(sourceToggle).toHaveText(/^Published sources \([1-9]\d*\)$/);
  await sourceToggle.press("Enter");
  await expect(publishedSources).toHaveAttribute("open", "");
  await expect(publishedSources).not.toContainText("FedRAMP");
  await sourceToggle.press("Space");
  await expect(context).not.toContainText("Source publication");
  await expect(page.getByText("Include STIG/SRG cross-reference table")).toHaveCount(0);

  const flow = page.locator(".template-flow");
  await page.setViewportSize({ width: 1023, height: 768 });
  await expect(flow).toHaveCSS("grid-template-columns", /^\d+(?:\.\d+)?px$/);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(flow).toHaveCSS("grid-template-columns", /^\d+(?:\.\d+)?px \d+(?:\.\d+)?px$/);
  expect((await context.boundingBox()).width).toBeGreaterThanOrEqual(320);
});

test("Phase 4 Library sort stays in place without route-blocking feedback", async ({ page }) => {
  await page.goto("/#/library?q=access");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await page.evaluate(() => {
    globalThis.__phase4TransitionCount = 0;
    globalThis.addEventListener("control-atlas:route-transition-start", () => {
      globalThis.__phase4TransitionCount += 1;
    });
  });

  await revealLibraryControls(page);
  await page.getByRole("combobox", { name: "Sort Library results" }).selectOption("title");
  await expect(page).toHaveURL(/sort=title/);
  await expect(page.locator(".route-transition")).toBeHidden();
  expect(await page.evaluate(() => globalThis.__phase4TransitionCount)).toBe(0);
});

test("Phase 4 route feedback honors reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await page.evaluate(() => {
    globalThis.__phase4MotionProbe = null;
    globalThis.addEventListener("control-atlas:route-transition-start", () => {
      const overlay = globalThis.document.querySelector("[data-route-transition]");
      const mark = overlay?.querySelector(".route-transition__mark");
      globalThis.__phase4MotionProbe = {
        overlay: overlay ? globalThis.getComputedStyle(overlay).animationName : "missing",
        mark: mark ? globalThis.getComputedStyle(mark).animationName : "missing",
      };
    }, { once: true });
  });

  await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Atlas", exact: true }).click();
  await waitForAppReady(page);
  expect(await page.evaluate(() => globalThis.__phase4MotionProbe)).toEqual({
    overlay: "none",
    mark: "none",
  });
});

test("Phase 4 Search teaches its real keyboard shortcut in context", async ({ page }) => {
  await page.goto("/#/");
  await waitForAppReady(page);
  await dismissOnboarding(page);

  await page.getByRole("button", { name: "Open search" }).click();
  const dialog = page.getByRole("dialog", { name: "Search Control Atlas" });
  await expect(dialog).toContainText("Ctrl+K opens search from anywhere. Esc closes it.");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

const READY_HARDWARE = "/#/build/documents/hardware_baseline?environment=Generic&format=xlsx";

for (const width of [375, 1440]) {
  test(`template cards keep navigation and secondary setup separate at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/#/build/documents");
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const hardware = page.locator('.intent-grid a[href*="/hardware_baseline"]');
    const software = page.locator('.intent-grid a[href*="/software_baseline"]');
    await expect(hardware).not.toContainText("FedRAMP");
    await expect(software).not.toContainText("FedRAMP");
    await expect(page.locator(".intent-grid a a, .intent-grid a details")).toHaveCount(0);
    const card = hardware.locator("..");
    const details = card.locator("details");
    await expect(details).not.toHaveAttribute("open", "");
    const original = page.url();
    await details.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(details.locator(".template-card-details")).toBeVisible();
    await expect(page).toHaveURL(original);
    const filters = page.getByRole("group", { name: "Filter by category" });
    for (const button of await filters.getByRole("button").all()) {
      // Firefox exposes float rounding below 44 for an actual 44px CSS box.
      expect(await button.evaluate((element) => Number.parseFloat(globalThis.getComputedStyle(element).height))).toBeGreaterThanOrEqual(44);
    }
    await expect(filters.getByRole("button", { name: "All categories" })).toHaveAttribute("aria-pressed", "true");
    const destination = await hardware.getAttribute("href");
    await hardware.click();
    await expect.poll(() => new URL(page.url()).hash).toBe(destination);
    await waitForAppReady(page);
    await page.getByRole("heading", { name: "What this template is for" }).waitFor({ state: "visible" });
    await expect(page.getByRole("heading", { name: "What this template is for" })).toBeVisible();
  });

  test(`template card modified navigation opens the selected template at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/#/build/documents");
    await waitForAppReady(page);
    await dismissOnboarding(page);
    const hardware = page.locator('.intent-grid a[href*="/hardware_baseline"]');
    const original = page.url();
    const destination = await hardware.getAttribute("href");
    await page.bringToFront();
    await expect.poll(() => page.evaluate(() => globalThis.document.hasFocus())).toBe(true);
    const [newTab] = await Promise.all([
      context.waitForEvent("page"),
      hardware.click({ modifiers: ["Control"] }),
    ]);
    await newTab.bringToFront();
    await expect(newTab.locator("#app")).toHaveAttribute("data-view", "templates");
    await waitForAppReady(newTab);
    await expect.poll(() => new URL(newTab.url()).hash).toBe(destination);
    await expect(newTab.getByRole("heading", { name: "What this template is for" })).toBeVisible();
    await expect(page).toHaveURL(original);
    await newTab.close();
  });
}

test("Phase 4 a template download fires once per click, even on a fast double click", async ({ page }) => {
  await page.goto(READY_HARDWARE);
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const download = page.locator("#document-download-action");
  await expect(download).toBeEnabled();

  let downloads = 0;
  page.on("download", () => {
    downloads += 1;
  });
  await download.dispatchEvent("click");
  await download.dispatchEvent("click");
  await expect(page.getByText(/Download started for hardware-baseline-.*\.xlsx/)).toBeVisible();
  await expect(download).toContainText("Download Hardware Baseline");
  await page.waitForTimeout(600);
  expect(downloads).toBe(1);
});

test("Phase 4 a failed file build says so and can be retried", async ({ page }) => {
  await page.route(/office-export[^/]*\.js/, (route) => route.abort());
  await page.goto(READY_HARDWARE);
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const download = page.locator("#document-download-action");
  await expect(download).toBeEnabled();
  await download.click();
  await expect(page.getByText("The document could not be prepared in this browser")).toBeVisible();
  await expect(download).toBeEnabled();
});

test("Phase 4 the template workflow fits a phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/#/build/documents/implementation_statement_worksheet?framework=nist-800-53&baseline=MODERATE&format=xlsx");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page.locator("#document-download-action")).toBeEnabled();
  await expect(page.getByRole("navigation", { name: "Step progress" })).toContainText("Review & download");
  const overflow = await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const context = page.getByRole("complementary", { name: "Current document" });
  await expect(context).toContainText("Moderate baseline");
});

test("worksheet setup keeps its required fields reachable and rebuilds after a catalog change", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  const catalog = page.getByRole("combobox", { name: "Catalog or program", exact: true });
  const baseline = page.getByRole("combobox", { name: "Baseline", exact: true });
  const download = page.getByRole("button", { name: /Download Implementation Statement Worksheet/ });
  const preview = page.locator(".template-document-preview");
  const checkFirstField = async () => {
    await expect(catalog).toBeInViewport({ ratio: 1 });
    const labelTop = await catalog.evaluate((element) => element.closest("label")?.getBoundingClientRect().top ?? -1);
    const headerBottom = await page.locator(".site-header").evaluate((element) => element.getBoundingClientRect().bottom);
    expect(labelTop).toBeGreaterThanOrEqual(headerBottom);
  };

  await page.goto("/#/build/documents/implementation_statement_worksheet");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await checkFirstField();
  for (const field of [catalog, baseline]) {
    await expect(field).toHaveJSProperty("required", true);
    await expect(field).toHaveAttribute("aria-required", "true");
    await expect(field.locator("..").getByText("(required)", { exact: true })).toBeVisible();
  }
  await expect(baseline).toHaveAccessibleDescription("Choose a published baseline or All controls.");
  await expect(download).toBeDisabled();
  await catalog.selectOption("fedramp-rev5");
  await baseline.selectOption("ALL");
  await expect(preview).toBeVisible();
  await expect(download).toBeEnabled();
  const scope = page.getByRole("complementary", { name: "Current document" });
  await expect(scope).toContainText("All controls");
  await expect(scope).toContainText(/Legacy|Historical/i);
  await expect(scope).toContainText("Maintained community implementation");
  await catalog.selectOption("nist-800-53");
  await expect(baseline).toHaveValue("");
  await expect(preview).toHaveCount(0);
  await expect(download).toBeDisabled();
  await expect(scope).not.toContainText("All controls");

  await page.goto("/#/build");
  await waitForAppReady(page);
  const workingFile = page.getByRole("link", { name: /^Implementation Statement Worksheet/ }).first();
  await workingFile.scrollIntoViewIfNeeded();
  await workingFile.click();
  await waitForAppReady(page);
  await checkFirstField();
});

test("generation failure removes stale preview and keeps download disabled", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto(
    "/?view=templates&templateType=security_plan_starter&framework=nist-800-53&baseline=NOT-REAL&environment=NOT-REAL",
  );
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page).toHaveURL(/#\/build\/documents\/security_plan_starter\?/);

  const preview = page.locator(".template-document-preview");
  const download = page.getByRole("button", { name: /Download Security Plan Starter \(/ });
  const baseline = page.getByRole("combobox", { name: "Baseline", exact: true });
  const environment = page.getByRole("combobox", { name: "Environment", exact: true });
  await expect(preview).toHaveCount(0);
  await expect(download).toBeDisabled();
  await expect(baseline).toHaveAttribute("aria-invalid", "true");
  await expect(baseline).toHaveAccessibleDescription("Choose a published baseline or All controls. Choose an available option.");
  await expect(environment).toHaveAttribute("aria-invalid", "true");
  await expect(environment).toHaveJSProperty("required", false);
  await expect(environment).not.toHaveAttribute("aria-required");
  await expect(environment.locator("..").getByText("(required)", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Current document" })).not.toContainText("NOT-REAL");
  await expect(page.locator(".generation-status")).toContainText(
    /invalid inputs: baseline, environment/i,
  );

  await baseline.selectOption("MODERATE");
  await expect(baseline).not.toHaveAttribute("aria-invalid", "true");
  await expect(download).toBeDisabled();
  await expect(environment.locator("option:checked")).toHaveText("Unavailable choice");
  await environment.selectOption("");
  await expect(preview).toBeVisible();
  await expect(download).toBeEnabled();

  await page.goBack();
  await expect(baseline).toHaveValue("MODERATE");
  await expect(environment).toHaveAttribute("aria-invalid", "true");
  await expect(preview).toHaveCount(0);
  await expect(download).toBeDisabled();
  await page.goForward();
  await expect(environment).toHaveValue("");
  await expect(download).toBeEnabled();
});

test("Phase 4 the ready template page has no serious accessibility violations on a phone and a desktop", async ({ page }) => {
  for (const size of [{ width: 375, height: 812 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(size);
    await page.goto("/#/build/documents/implementation_statement_worksheet?framework=nist-800-53&baseline=MODERATE&format=xlsx");
    await waitForAppReady(page);
    await dismissOnboarding(page);
    await expect(page.locator("#document-download-action")).toBeEnabled();
    const results = await new AxeBuilder({ page }).include("#workspace").withTags(["wcag2a", "wcag2aa"]).analyze();
    const blocking = results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact || ""));
    expect(blocking, `${size.width}px: ${blocking.map((entry) => `${entry.id} -> ${entry.nodes.map((node) => `${node.target.join(" ")} ${node.any[0]?.message || ""}`).join(" | ")}`).join("; ")}`).toEqual([]);
  }
});

test("a phone visitor can jump to a working file and still browse by task", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/build");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const jump = page.getByRole("button", { name: "Jump to working files" });
  await expect(jump).toBeInViewport();
  await jump.press("Enter");
  await expect(page.locator("#available-working-files")).toBeFocused();
  const hardware = page.getByRole("link", { name: /^Hardware Baseline\b/i });
  await expect(hardware).toBeInViewport();
  await hardware.click();
  await expect(page).toHaveURL(/#\/build\/documents\/hardware_baseline/);
  await page.getByRole("link", { name: "By task", exact: true }).click();
  await expect(page).toHaveURL(/#\/build\/tasks/);
  await expect(page.getByRole("heading", { name: "Tasks by outcome" })).toBeVisible();
});

test("desktop Templates show the first file before scrolling and keep category and task browse available", async ({ page }) => {
  test.setTimeout(90_000);
  for (const viewport of [{ width: 1280, height: 800 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/#/build");
    await waitForAppReady(page);
    await dismissOnboarding(page);
    await expect(page.getByRole("button", { name: "Jump to working files" })).toBeHidden();
    const hardware = page.getByRole("link", { name: /^Hardware Baseline\b/i });
    await expect(hardware.getByText("Hardware Baseline", { exact: true })).toBeInViewport({ ratio: 1 });
    const filter = page.getByRole("group", { name: "Filter by category" });
    const baselineCategory = filter.getByRole("button", { name: "Build hardware and software baselines" });
    await baselineCategory.press("Enter");
    await expect(baselineCategory).toHaveAttribute("aria-pressed", "true");
    await hardware.press("Enter");
    await expect(page.getByRole("heading", { name: "Set up your file" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Step progress" })).toContainText("Set up");
    await page.getByRole("link", { name: "By task", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Tasks by outcome" })).toBeVisible();
  }
});

async function expectTaskHeadingBelowHeader(page) {
  await waitForAppReady(page);
  await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(
    () => globalThis.requestAnimationFrame(() => resolve(null)),
  )));
  const heading = page.getByRole("heading", { name: "Build an authorization package", level: 1, exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => {
    const title = await heading.boundingBox();
    const header = await page.locator(".site-header:visible").first().boundingBox();
    return title && header ? title.y - (header.y + header.height) : -1;
  }).toBeGreaterThanOrEqual(0);
}

async function taskScrollAtActivation(link) {
  return link.evaluateHandle(element => {
    const position = { scrollY: Number.NaN };
    element.addEventListener("click", () => { position.scrollY = globalThis.scrollY; }, { capture: true, once: true });
    return position;
  });
}

async function expectTaskScrollRestored(page, savedScroll) {
  await expect.poll(async () => Math.abs((await page.evaluate(() => globalThis.scrollY)) - savedScroll)).toBeLessThanOrEqual(1);
  const restoredScroll = await page.evaluate(() => globalThis.scrollY);
  await test.info().attach("task-return-scroll", {
    body: JSON.stringify({ activation: savedScroll, restored: restoredScroll }),
    contentType: "application/json",
  });
}

test("the authorization task starts with its first step and restores the task after opening its file", { tag: "@cross-browser" }, async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/#/build");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await page.getByRole("link", { name: "By task", exact: true }).press("Enter");
  const task = page.getByRole("link", { name: /^Build an authorization package\b/ });
  await task.focus();
  const listUrl = page.url();
  await task.press("Space");
  await expect(page).toHaveURL(listUrl);
  await expect(task).toBeFocused();
  await task.press("Enter");

  await expect(page.getByRole("heading", { name: "Build an authorization package", level: 1, exact: true })).toBeInViewport({ ratio: 1 });
  await expectTaskHeadingBelowHeader(page);
  await expect(page.getByRole("heading", { name: "Tasks", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Browse tasks", exact: true })).toHaveCount(0);
  const firstStep = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: "Choose the governing path", exact: true }),
  });
  const starter = firstStep.getByRole("link", { name: "Security Plan Starter", exact: true });
  await expect(firstStep.getByRole("heading", { name: "Choose the governing path" })).toBeInViewport({ ratio: 1 });
  await expect(starter).toBeInViewport({ ratio: 1 });
  await expect(starter).toHaveCSS("text-decoration-line", "underline");
  expect(await firstStep.locator("p, a").allTextContents()).toEqual([
    expect.stringMatching(/^Identify the authorizing program/),
    "Security Plan Starter",
    expect.stringMatching(/^Handoff check: The package owner/),
  ]);
  await expect(page.getByRole("link", { name: /^Security Plan Starter\b/ })).toHaveCount(1);
  const evidenceStep = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: "Build and assess the evidence chain", exact: true }),
  });
  await expect(evidenceStep.getByRole("link")).toHaveText([
    "Evidence Expectation Matrix",
    "Assessment Planning Worksheet",
    "POA&M Working Register",
  ]);
  const taskUrl = page.url();
  const origin = await taskScrollAtActivation(starter);
  await starter.press("Enter");
  const savedScroll = await origin.evaluate(position => position.scrollY);
  expect(Number.isFinite(savedScroll)).toBe(true);
  await origin.dispose();
  await expect(page).toHaveURL(/#\/build\/documents\/security_plan_starter/);
  await expect(page.getByRole("heading", { name: "Set up your file" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(taskUrl);
  await expect(starter).toBeInViewport({ ratio: 1 });
  await expect(starter).toBeFocused();
  await expectTaskScrollRestored(page, savedScroll);

  await expect(page.getByRole("article", { name: "Handoff checks", exact: true })).toContainText("governing source and version");
  const supportingFiles = page.getByRole("region", { name: "Working files", exact: true });
  await expect(supportingFiles.getByRole("heading", { name: "Other working files", exact: true })).toBeVisible();
  await expect(supportingFiles.getByRole("link", { name: /^Hardware Baseline\b/ })).toBeVisible();
  await expect(supportingFiles.getByRole("link", { name: /^Security Plan Starter\b/ })).toHaveCount(0);
});

test("task pointer navigation keeps its title below the header and restores the working-file link", { tag: "@cross-browser" }, async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/#/build");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await page.getByRole("link", { name: "By task", exact: true }).click();
  const task = page.getByRole("link", { name: /^Build an authorization package\b/ });
  await task.focus();
  // A real Space scroll can move the link out from under the pointer between
  // press and release. Keep the click native, then deliver the residual scroll
  // on the next frame, after the route reset and before heading focus.
  const motion = await task.evaluateHandle(link => {
    const position = { scrollY: 0 };
    link.addEventListener("click", () => globalThis.requestAnimationFrame(() => {
      globalThis.scrollTo({ top: globalThis.innerHeight / 2, behavior: "instant" });
      position.scrollY = globalThis.scrollY;
    }), { once: true, capture: true });
    return position;
  });
  await task.click();
  await expect.poll(() => motion.evaluate(position => position.scrollY)).toBeGreaterThan(0);
  await motion.dispose();
  await expectTaskHeadingBelowHeader(page);
  const starter = page.getByRole("link", { name: "Security Plan Starter", exact: true });
  const taskUrl = page.url();
  const origin = await taskScrollAtActivation(starter);
  await starter.click();
  const savedScroll = await origin.evaluate(position => position.scrollY);
  expect(Number.isFinite(savedScroll)).toBe(true);
  await origin.dispose();
  await expect(page).toHaveURL(/#\/build\/documents\/security_plan_starter/);
  await page.goBack();
  await expect(page).toHaveURL(taskUrl);
  await expect(starter).toBeFocused();
  await expect(starter).toBeInViewport({ ratio: 1 });
  await expectTaskScrollRestored(page, savedScroll);
});

test("a task without step-linked files still opens its declared working file", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/build/tasks/create-update-poam");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page.getByRole("heading", { name: "Create or update a POA&M", level: 1, exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Working files for this step" })).toHaveCount(0);
  const companion = page.getByRole("region", { name: "Create POA&M Working Register", exact: true });
  await companion.getByRole("link", { name: /^POA&M Working Register\b/ }).click();
  await expect(page.getByRole("heading", { name: "Set up your file" })).toBeVisible();
});

test("Phase 4 Templates start from the job to be done and say what each file is not", async ({ page }) => {
  await page.goto("/#/build/documents");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const nav = page.getByRole("navigation", { name: "Template sections" });
  await expect(nav.getByRole("link")).toHaveText(["By task", "All working files"]);
  await expect(nav.getByRole("link", { name: "Resources" })).toHaveCount(0);
  for (const heading of ["Build hardware and software baselines", "Draft control implementation", "Track POA&M remediation"]) {
    await expect(page.getByRole("heading", { name: heading, level: 3 })).toBeVisible();
  }
  await page.locator(".template-card-disclosure").first().locator("summary").click();
  await expect(page.getByText("Not a replacement for:").first()).toBeVisible();
  await expect(page.locator("body")).toContainText("Your CMDB or eMASS.");
});

test("Templates find work files by title words and clear an empty search", async ({ page }) => {
  await page.goto("/#/build/documents?q=evidence+matrix");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const search = page.getByRole("searchbox", { name: "Search", exact: true });
  await expect(search).toHaveValue("evidence matrix");
  await expect(page.getByRole("link", { name: /^Evidence Expectation Matrix\b/i })).toBeVisible();

  await search.fill("POA&M Working Register");
  await expect(page.getByRole("link", { name: /^POA&M Working Register\b/i })).toBeVisible();
  await search.fill("Security Plan Starter");
  await expect(page.getByRole("link", { name: /^Security Plan Starter\b/i })).toBeVisible();

  await search.fill("zzzz no working file");
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(search).toHaveValue("");
  await expect(page.getByRole("link", { name: /^Evidence Expectation Matrix\b/i })).toBeVisible();
});

async function revealLibraryControls(page) {
  const controls = page.locator("details.workspace-advanced-controls");
  await expect(controls).toBeVisible();
  if (!(await controls.evaluate(element => element.hasAttribute("open")))) {
    await controls.locator(":scope > summary").click();
  }
  await expect(controls).toHaveJSProperty("open", true);
}

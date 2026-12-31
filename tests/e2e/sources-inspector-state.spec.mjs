import { readFileSync } from "node:fs";
import { mergeResourceMembership } from "../../src/shared/resource-membership.mjs";
import { expect, test } from "@playwright/test";

import { gotoApp, waitForAppReady, readServedArtifact, expectVisibleWithDiagnostics } from "./support.mjs";

test.describe("Sources Inspector State & Trust Workflow", () => {
  test("the Sources header opens the supporting inventory and offers a keyboard path back", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await gotoApp(page, "/#/sources");
    await waitForAppReady(page);

    const url = page.url();
    const trigger = page.getByRole("button", { name: "Supporting files", exact: true });
    await expect(trigger).toBeInViewport();
    await trigger.press("Enter");

    const supportingFiles = page.locator("#supporting-source-inventory");
    const summary = supportingFiles.locator("summary");
    await expect(supportingFiles).toHaveAttribute("open", "");
    await expect(summary).toBeInViewport();
    await expect(summary).toBeFocused();
    await expect(supportingFiles.getByRole("table", { name: "Supporting source inventory" })).toBeVisible();

    await page.keyboard.press("Tab");
    await expect(supportingFiles.getByRole("button", { name: "Back to Sources overview" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeInViewport();
    expect(page.url()).toBe(url);
  });

  test("1440px desktop uses master-detail layout without occluding the register", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await gotoApp(page, "/#/sources");
    await waitForAppReady(page);

    // Initial state: the register uses the full workspace until a row is selected.
    const table = page.locator(".source-table");
    await expect(table).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sources");
    await expect(page.locator(".sources-page .page-header")).toContainText(
      "Browse the original publications and source files.",
    );
    await expect(table.getByRole("columnheader")).toHaveText([
      "Publication",
      "Publisher",
      "Version / current through",
      "Source freshness",
      "Status",
    ]);
    await expect(page.locator(".sources-page")).not.toContainText("Catalog profile");
    await expect(page.locator(".sources-inspector-pane")).toHaveCount(0);
    await expect(page.locator(".sources-inspector-pane .source-inspector")).toHaveCount(0);

    // Select the CDAO publication: the practitioner name leads, the official title sits beside it.
    const rowButton = page.getByRole("button", { name: "DoD AI Assurance", exact: true });
    await expect(page.locator(".source-register-row").filter({ has: rowButton })).toContainText("CDAO AI Assurance Toolkit");
    await expect(rowButton).toBeVisible();
    await rowButton.click();
    await waitForAppReady(page);

    // Both register and inspector are visible side-by-side in master-detail layout
    await expect(table).toBeVisible();
    const inspector = page.locator(".sources-inspector-pane .source-inspector--inline");
    await expect(inspector).toBeVisible();
    await expect(inspector.getByRole("button", { name: "Close publication details" })).toBeVisible();

    // The register measurement stays visible and is not covered.
    await expect(page.locator(".calibration-rail")).toBeVisible();
    await expect(inspector).not.toHaveAttribute("role", "dialog");
  });

  test("1024px moves publication details to a modal instead of cramping the register", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await gotoApp(page, "/#/sources");
    await waitForAppReady(page);

    await page.getByRole("button", { name: "DoD AI Assurance", exact: true }).click();
    await waitForAppReady(page);

    // The register remains visually present behind the modal, but the modal's
    // inert boundary correctly removes it from the accessibility tree.
    const table = page.locator(".source-table");
    await expect(table).toBeVisible();
    await expect(page.locator(".sources-inspector-pane .source-inspector--inline")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveClass(/source-inspector--modal/);
  });

  test("390px uses a focus-trapped modal inspector and returns focus to the row", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page, "/#/sources");
    await waitForAppReady(page);

    const rowButton = page.getByRole("button", { name: "DoD AI Assurance", exact: true });
    await expect(rowButton).toBeVisible();
    await rowButton.click();
    await waitForAppReady(page);

    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveClass(/source-inspector--modal/);
    await expect(drawer).toHaveAttribute("aria-modal", "true");
    await expect(page.locator(".source-inspector-dialog-backdrop")).toBeVisible();
    await expect(page.locator("#app")).toHaveAttribute("aria-hidden", "true");
    await expect(page.locator("#app")).toHaveAttribute("inert", "");

    const closeButton = drawer.getByRole("button", { name: "Close inspector" });
    await expect(closeButton).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    expect(await page.locator(".source-inspector--modal :focus").count()).toBe(1);

    await page.keyboard.press("Escape");
    await waitForAppReady(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(rowButton).toBeFocused();

    await expect(page.locator(".source-register-row").nth(0).locator(".source-mobile-meta")).toBeVisible();
    expect(await page.locator("html").evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("390px direct link to a source opens its details on top, not after the register", async ({ page }) => {
    // `.panel { position: relative }` once beat the modal's position: fixed, so
    // the "modal" rendered in flow after every other source. toBeVisible() still
    // passed; only geometry catches it.
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page, "/#/sources?source=disa-cci-list");
    await waitForAppReady(page);

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS("position", "fixed");
    await expect(dialog.getByRole("heading", { name: "DISA CCI" })).toBeInViewport();
    const heading = await dialog.getByRole("heading", { name: "DISA CCI" }).boundingBox();
    expect(heading.y).toBeLessThan(200);
    const primary = dialog.locator(".source-inspector-official-link").first();
    await expect(primary).toBeInViewport();
    expect((await primary.boundingBox()).y + 44).toBeLessThan(844);
    expect(await page.locator("html").evaluate((element) => element.ownerDocument.defaultView.scrollY)).toBe(0);

    // Closing keeps the deep link honest: the register comes back list-first.
    await page.keyboard.press("Escape");
    await waitForAppReady(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).not.toHaveURL(/source=/);
    await expect(page.getByRole("button", { name: "DISA CCI", exact: true })).toBeFocused();

    // Without a selection, nothing overlays the list.
    await gotoApp(page, "/#/sources");
    await waitForAppReady(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".source-register-row").first()).toBeVisible();
  });

  for (const width of [320, 375, 390, 768, 1440]) {
    test(`${width}px filters by publisher or issuer with one labelled selector`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const overflow = () => page.locator("html").evaluate((element) => element.scrollWidth - element.clientWidth);

      for (const view of [
        { path: "/#/sources", label: "Publisher", all: /^All publishers/, pick: "NIST", nav: "Publishers" },
        { path: "/#/sources?layer=policy", label: "Issuer", all: /^All issuers/, pick: "Department of Defense", nav: "Issuers" },
      ]) {
        await gotoApp(page, view.path);
        await waitForAppReady(page);

        // Exactly one publisher/issuer control is shown, and it says what it filters.
        const select = page.getByLabel(view.label, { exact: true });
        await expectVisibleWithDiagnostics(page, select, '#source-publisher-filter');
        await expect(select.locator("option").first()).toHaveText(view.all);
        await expect(page.getByRole("navigation", { name: view.nav })).toBeHidden();
        expect(await overflow()).toBeLessThanOrEqual(0);

        const firstRow = page.locator(".source-register-row").first();
        const compactTop = (await firstRow.boundingBox()).y;
        if (width < 768) {
          // Compare with the previous layout using the same option labels,
          // counts and wrapping styles without shipping a duplicate filter.
          const bandsTop = await select.evaluate(element => {
            const wrapper = element.closest(".source-publisher-select");
            if (!(element instanceof globalThis.HTMLSelectElement) || !(wrapper instanceof globalThis.HTMLElement)) {
              throw new Error("Expected the publisher selector inside its labeled filter");
            }
            const bands = globalThis.document.createElement("nav");
            bands.className = "workspace-result-groups";
            bands.style.cssText = "display:flex;flex-wrap:wrap";
            for (const option of element.options) {
              const button = globalThis.document.createElement("button");
              button.className = "workspace-result-group";
              button.textContent = option.textContent.replace(/ \([\d,]+\)$/, "");
              const count = globalThis.document.createElement("small");
              count.textContent = option.textContent.match(/\(([\d,]+)\)$/)[1];
              button.append(count);
              bands.append(button);
            }
            wrapper.style.display = "none";
            wrapper.parentElement.after(bands);
            const top = globalThis.document.querySelector(".source-register-row").getBoundingClientRect().top;
            bands.remove();
            wrapper.style.removeProperty("display");
            return top;
          });
          expect(bandsTop - compactTop, `${view.label} at ${width}px`).toBeGreaterThanOrEqual(100);
        } else {
          const search = page.locator("#source-search");
          expect(compactTop - (await search.boundingBox()).y).toBeLessThan(240);
        }
        if (width >= 375) await expect(firstRow).toBeInViewport();
        await select.selectOption(view.pick);
        await waitForAppReady(page);
        await expect.poll(() => page.evaluate(() =>
          new URLSearchParams(globalThis.location.hash.split("?")[1]).get("publisher"),
        )).toBe(view.pick);
        await expect(page.locator(".calibration-rail")).toContainText(/Showing 1–\d+ of \d+/);
        expect(await overflow()).toBeLessThanOrEqual(0);

        // Back clears it; forward and a reload restore it.
        await page.goBack();
        await waitForAppReady(page);
        await expect(select).toHaveValue("");
        await page.goForward();
        await waitForAppReady(page);
        await expect(page.getByLabel(view.label, { exact: true })).toHaveValue(view.pick);
        await page.reload();
        await waitForAppReady(page);
        await expect(page.getByLabel(view.label, { exact: true })).toHaveValue(view.pick);
      }
    });
  }

  test("the complete publisher list matches the source register and restores the selection", async ({ page }) => {
    for (const width of [768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await gotoApp(page, "/#/sources");
      await waitForAppReady(page);
      const publisher = page.getByRole("combobox", { name: "Publisher" });
      const counts = await page.locator(".source-register-row .source-col-publisher").evaluateAll(cells => {
        const totals = new Map();
        for (const cell of cells) {
          const value = cell.textContent.trim();
          if (value) totals.set(value, (totals.get(value) || 0) + 1);
        }
        return [...totals].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([value, count]) => `${value} (${count})`);
      });
      expect(counts.length).toBeGreaterThan(1);
      expect((await publisher.locator("option").allTextContents()).slice(1)).toEqual(counts);
      await gotoApp(page, "/#/sources?publisher=NIST");
      await waitForAppReady(page);
      await expect(publisher).toHaveValue("NIST");
      await page.getByRole("button", { name: "Reset filters" }).click();
      await expect(publisher).toHaveValue("");
      await expect(page).not.toHaveURL(/publisher=/);
    }
  });

  test("search commits immediately on Enter without duplicating result counts", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await gotoApp(page, "/#/sources");
    await waitForAppReady(page);

    const search = page.getByRole("searchbox", { name: "Search publications" });
    await search.fill("DoD AI Assurance");
    await search.press("Enter");

    await expect(page).toHaveURL(/q=DoD(?:%20|\+)AI(?:%20|\+)Assurance/);
    await expect(page.locator(".calibration-rail")).toHaveCount(1);
    await expect(page.locator(".calibration-rail")).toContainText("Showing 1–1 of 1");
    await expect(page.getByRole("button", { name: "DoD AI Assurance", exact: true })).toBeVisible();
  });

  test("zero results use a truthful count and one primary recovery action", async ({ page }) => {
    await gotoApp(page, "/#/sources?q=zzzz-no-publication");
    await waitForAppReady(page);

    await expect(page.locator(".calibration-rail")).toContainText("0 publications");
    await expect(page.getByRole("heading", { name: "No publications match these filters." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Clear publication filters" })).toHaveCount(1);
  });

  test("register rows use the same publication identity as the inspector", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await gotoApp(page, "/#/sources?q=DISA%20STIG");
    await waitForAppReady(page);

    const publication = page.getByRole("button", { name: "DISA STIG", exact: true });
    await expect(publication).toBeVisible();
    await expect(page.locator(".source-register-row").filter({ has: publication })).toContainText("DISA Public STIG Library");
    await publication.click();
    const inspector = page.locator(".sources-inspector-pane .source-inspector--inline");
    await expect(inspector.getByRole("heading", { name: "DISA STIG", level: 2 })).toBeVisible();
    await expect(inspector.locator("[data-official-title]")).toContainText("DISA Public STIG Library");
    await expect(inspector).toContainText("Defense Information Systems Agency (DISA)");
    await expect(page.getByRole("region", { name: "Page context" })).toHaveCount(0);
  });

  test("768px keeps publication details in the modal inspector", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await gotoApp(page, "/#/sources");
    await waitForAppReady(page);

    await page.getByRole("button", { name: "DoD AI Assurance", exact: true }).click();
    await waitForAppReady(page);

    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator(".sources-inspector-pane .source-inspector--inline")).toHaveCount(0);
  });

  test("row attachment count reconciles exactly to rendered inspector items", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await gotoApp(page, "/#/sources?source=dod-rai-toolkit");
    await waitForAppReady(page);

    // The row count must reconcile to the normalized source ledger.
    const pill = page.locator(".source-register-row--selected .source-attached-pill");
    await expect(pill).toBeVisible();
    const pillTitle = await pill.getAttribute("title");
    const sourceCount = Number(pillTitle?.match(/^(\d+) source files?/)?.[1]);
    expect(sourceCount).toBeGreaterThan(0);

    // The inspector visibly exposes exactly that many source files.
    const inspector = page.locator(".sources-inspector-pane .source-inspector--inline");
    await expect(inspector).toBeVisible();

    await expect(inspector.locator(".source-status-overview ~ .source-inspector-actions")).toBeVisible();
    const fileItems = inspector
      .locator(".source-inspector-actions ~ details.source-inspector-section")
      .filter({ hasText: /^Source files \(\d+\)/ })
      .locator(".source-material-item");
    await expect(fileItems).toHaveCount(sourceCount);

    // Verify details & field provenance disclosure exists
    const techDetails = inspector.locator(".source-inspector-provenance");
    await expect(techDetails).toBeVisible();
    await techDetails.locator("summary").click();
    await expect(techDetails.locator(".source-inspector-id-block")).toBeVisible();
  });

  test("reference material and mapping aliases resolve to their canonical publication", async ({ page }) => {
    // Test mapping evidence alias resolution
    await gotoApp(page, "/#/sources?source=disa-cci-nist-references");
    await waitForAppReady(page);

    const inspector = page.locator(".sources-inspector-pane .source-inspector--inline");
    await expect(inspector).toBeVisible();
    await expect(page.locator(".sources-page")).toContainText("DISA CCI");
  });

  test("Sources page never displays duplicate eyebrow and title on first paint or hydration", async ({ page }) => {
    await gotoApp(page, "/#/sources");

    // Check before hydration if static eyebrow is present
    const eyebrow = page.locator("[data-static-route-eyebrow]");
    if ((await eyebrow.count()) > 0) {
      const isHidden = await eyebrow.first().getAttribute("hidden", { timeout: 1000 }).catch(() => null);
      const text = await eyebrow.first().textContent({ timeout: 1000 }).catch(() => null);
      if (!isHidden && text) {
        expect(text.trim().toLowerCase()).not.toBe("sources");
      }
    }

    await waitForAppReady(page);

    // Check after hydration
    const pageHeader = page.locator(".sources-page .page-header");
    await expect(pageHeader).toBeVisible();
    const renderedEyebrows = pageHeader.locator(".eyebrow");
    if (await renderedEyebrows.count()) {
      for (const el of await renderedEyebrows.all()) {
        const text = await el.textContent();
        expect(text?.trim().toLowerCase()).not.toBe("sources");
      }
    }
  });

  test("build SHA and runtime cache version diagnostics are present in document", async ({ page }) => {
    await gotoApp(page, "/#/");
    const metaSha = page.locator('meta[name="control-atlas-build-sha"]');
    await expect(metaSha).toHaveCount(1);
    const shaVal = await metaSha.getAttribute("content");
    expect(shaVal).toBeTruthy();

    const diag = page.locator("#control-atlas-diagnostics");
    await expect(diag).toHaveCount(1);
    expect(await diag.getAttribute("data-build-sha")).toBeTruthy();
    expect(await diag.getAttribute("data-cache-version")).toBeTruthy();
  });
});


test("all canonical sources are visible without reveal controls and categories remain filters", async ({ page }) => {
  const { identities } = await readServedArtifact(page, "publication-identity-index.json");
  await gotoApp(page, "/#/sources");
  await waitForAppReady(page);
  await expect(page.locator(".source-register-row")).toHaveCount(identities.length);
  await expect(page.getByRole("button", { name: /Show.*more publications/ })).toHaveCount(0);
  const views = page.getByRole("navigation", { name: "Source register views" });
  await views.getByRole("button", { name: /^Policy & directives/ }).click();
  const { sources } = await readServedArtifact(page, "sources.json");
  const policyIds = new Set(sources.filter(row => row.metadata?.authority_node_id).map(row => row.id));
  const renderedIds = () => page.locator(".source-register-row .source-title-link")
    .evaluateAll(rows => rows.map(row => row.id.replace(/^source-trigger-/, "")).sort());
  const expected = identities.map(row => row.id);
  await expect.poll(renderedIds).toEqual(expected.filter(id => policyIds.has(id)).sort());
  await views.getByRole("button", { name: /^Publications/ }).click();
  await expect.poll(renderedIds).toEqual(expected.filter(id => !policyIds.has(id)).sort());
  await views.getByRole("button", { name: /^All sources/ }).click();
  await expect(page.locator(".source-register-row")).toHaveCount(identities.length);
  await page.getByRole("searchbox", { name: "Search publications" }).fill("cyber-mil-stig-downloads");
  await page.getByRole("searchbox", { name: "Search publications" }).press("Enter");
  await expect(page.locator('[data-supporting-source-id="cyber-mil-stig-downloads"]')).toBeVisible();
});

test("Resources to Sources waits for metadata instead of painting missing fields and active statuses", async ({ page }) => {
  await gotoApp(page, "/#/resources");
  await waitForAppReady(page);
  let release = () => {};
  const gate = new Promise((resolve) => { release = () => resolve(undefined); });
  await page.route(/\/data\/generated\/sources\.json(?:\.gz)?(?:\?|$)/, async (route) => {
    await gate;
    await route.continue();
  });
  try {
    await page.evaluate(() => { globalThis.location.hash = "#/sources"; });
    await expect(page.getByText("Loading recorded source versions, check dates, and status.")).toBeVisible();
    await expect(page.locator(".source-register-row")).toHaveCount(0);
    await expect(page.locator("#app")).not.toHaveAttribute("data-app-ready", "true");
  } finally {
    release();
  }
  await waitForAppReady(page);
  const { identities } = await readServedArtifact(page, "publication-identity-index.json");
  await expect(page.locator(".source-register-row")).toHaveCount(identities.length);
  const { sources } = await readServedArtifact(page, "sources.json");
  const retired = sources.find((source) => source.id === "fedramp-rev5"
    && identities.some((identity) => identity.id === source.id));
  expect(retired).toBeTruthy();
  const row = page.locator(".source-register-row").filter({ has: page.locator(`[id="source-trigger-${retired.id}"]`) });
  await expect(row.locator(".source-col-status")).not.toHaveText("Active");
  await expect(row.locator(".source-col-status")).not.toHaveText("Not recorded");
});

test("Resources lists every matching entry without Show more and retains type filtering", async ({ page }) => {
  const resources = JSON.parse(readFileSync("data/commons-resource-dataset.json", "utf8")).resources;
  const registry = JSON.parse(readFileSync("data/compliance-tool-registry.json", "utf8"));
  const membership = mergeResourceMembership(resources, registry);
  expect(membership.resources).toHaveLength(resources.length + membership.additions.length);
  expect(membership.audit.map(item => item.toolId).sort()).toEqual(registry.tools.map(tool => tool.tool_id).sort());
  expect(membership.additions.map(resource => resource.id).sort()).toEqual(
    membership.audit.filter(item => item.disposition === "added").map(item => {
      if (!("resourceId" in item) || !item.resourceId) throw new Error("Added Resource has no directory ID");
      return item.resourceId;
    }).sort(),
  );
  const collectPages = async (path, expected) => {
    await gotoApp(page, path);
    await waitForAppReady(page);
    const rows = page.locator('[data-result-class="resource"]');
    await expect(rows).toHaveCount(expected.length);
    const ids = await rows.evaluateAll(elements => elements.map(element => element.getAttribute("data-resource-id")));
    expect(new Set(ids).size).toBe(expected.length);
    expect(ids.sort()).toEqual(expected.map(resource => resource.id).sort());
    await expect(page.getByRole("button", { name: /^Show \d+ more$/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Next page", exact: true })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Resource pages" })).toHaveCount(0);
    for (const id of ids) expect(id).toBeTruthy();
  };
  await collectPages("/#/resources?showAll=true", membership.resources);
  const served = await readServedArtifact(page, "commons-search-index.json");
  expect(served.documents.map(resource => resource.id).sort()).toEqual(membership.resources.map(resource => resource.id).sort());
  expect(served.membershipAudit).toHaveLength(registry.tools.length);
  await collectPages("/#/resources?showAll=true&resourceType=template", membership.resources.filter(resource => resource.resourceType === "template"));
});


test("Sources loading failures retain an honest empty register and recover through retry", async ({ page }) => {
  test.setTimeout(90_000);
  let failSources = true;
  await page.route(/\/data\/generated\/sources\.json(?:\.gz)?(?:\?|$)/, async (route) => {
    if (failSources) await route.abort();
    else await route.continue();
  });
  await gotoApp(page, "/#/sources");
  await expect(page.getByText("Unable to load data", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".source-register-row")).toHaveCount(0);
  await expect(page.locator(".source-col-status")).toHaveCount(0);
  const retry = page.getByRole("button", { name: "Try loading again", exact: true });
  await expect(retry).toBeVisible();
  failSources = false;
  await retry.click();
  await waitForAppReady(page);
  const { identities } = await readServedArtifact(page, "publication-identity-index.json");
  await expect(page.locator(".source-register-row")).toHaveCount(identities.length);
});


test("accepted CCI and D3FEND source links use the exact admitted downloads", async ({ page }) => {
  test.setTimeout(90_000);
  const registry = JSON.parse(readFileSync("data/source-registry.json", "utf8"));
  const admittedUrl = artifactId => registry.artifacts.find(artifact => artifact.id === artifactId).artifact_url;
  const cci = admittedUrl("artifact-disa-cci-list");
  const mappings = admittedUrl("artifact-mitre-d3fend-mappings");
  const served = await readServedArtifact(page, "sources.json");
  expect(Array.isArray(served.sources)).toBe(true);
  for (const [id, url] of [["disa-cci-list", cci], ["disa-cci-nist-references", cci], ["mitre-d3fend-mappings", mappings]]) {
    const source = served.sources.find(row => row.id === id);
    expect(source.artifact_url).toBe(url);
    expect(source.catalog_browse_url).toBe(url);
  }
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const id of ["disa-cci-list", "disa-cci-nist-references", "mitre-d3fend-mappings"]) {
      await gotoApp(page, `/#/sources?source=${id}`);
      await waitForAppReady(page);
      const inspector = page.locator(".source-inspector");
      await expect(inspector).toBeVisible();
      const link = inspector.locator(`a[href="${id.startsWith("disa-") ? cci : mappings}"]`).first();
      if (!await link.isVisible()) {
        const detail = inspector.locator("details").filter({ has: link });
        await detail.locator(":scope > summary").click();
      }
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("target", "_blank");
      if (id.startsWith("disa-")) {
        await expect(inspector.locator(".source-inspector-official-link")).toHaveAttribute("href", cci);
      }
    }
  }
});

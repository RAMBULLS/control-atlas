import { expect, test } from "@playwright/test";
import { gunzipSync } from "node:zlib";
import { atlasNeighborhoodShardId } from "../../src/app/atlas-neighborhood.mjs";

import { revealRecordActions, revealRecordSourceFacts, attachPageDiagnostics, dismissOnboarding, OFFICIAL_SOURCE_ACTION, waitForAppReady } from "./support.mjs";

async function openRecord(page, route) {
  attachPageDiagnostics(page);
  await page.goto(route);
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
}

test("a direct Windows STIG finding opens its verified publication from the phone breadcrumb", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRecord(page, "/#/record/disa-stig/V-243447");
  const breadcrumb = page.getByRole("navigation", { name: "Canonical breadcrumb", exact: true });
  const publication = breadcrumb.getByRole("link", { name: /PAW.*STIG/i });
  await expect(publication).toBeVisible();
  await expect(breadcrumb.locator("span[aria-current=page]")).toContainText("V-243447");

  const railPublication = page.getByRole("link", { name: "View publication", exact: true, includeHidden: true });
  const destination = await railPublication.getAttribute("href");
  expect(destination).toMatch(/^#\/.*disa-stig/);
  await expect(publication).toHaveAttribute("href", destination);

  const openedRecord = page.url();
  await publication.press("Enter");
  await expect(page).not.toHaveURL(openedRecord);
  await page.goBack();
  await expect(page).toHaveURL(openedRecord);
});

test("WS2 record template leads with qualified identity and one source action", async ({ page }) => {
  await openRecord(page, "/#/record/nist-800-171-rev2/3.1.1");

  const template = page.locator('[data-template="E"]');
  await expect(template).toBeVisible();
  await expect(page.locator("main")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "NIST AC 3.1.1", level: 1 })).toBeVisible();
  await expect(page.locator("[data-canonical-breadcrumb]"))
    .toHaveAttribute("data-canonical-breadcrumb", /3\.1\.1$/);
  await expect(page.locator(".record-official-name")).toHaveCount(0);
  await page.locator('[data-rail-section="explore-related"] > summary').press("Enter");
  const discoveryTags = page.locator(".record-discovery-tags");
  await expect(discoveryTags).toBeVisible();
  await expect(page.locator(".related-in-atlas")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("Explore by context");
  await expect(page.locator("main")).not.toContainText("source-backed facets");
  await expect(discoveryTags.getByRole("link", { name: "Filter the Library by Access Control", exact: true })).toBeVisible();
  await expect(page.locator('[data-rail-section="about-this-record"] .record-source-facts')).toContainText("Record type");
  await expect(page.getByRole("link", { name: OFFICIAL_SOURCE_ACTION })).toHaveCount(1);

  await expect(page.getByRole("heading", { name: "Requirement", level: 2 })).toBeVisible();
  await expect(page.locator('[data-source-field="description"]')).toContainText(
    /Limit system access to authorized users, processes acting on behalf/,
  );
  await expect(page.getByRole("heading", { name: "About this record", exact: true })).toBeVisible();
  await expect(page.getByText(/What this is|What you need to do|How to satisfy it/i)).toHaveCount(0);
});

test("generated record identities stay human-first at every governed width", async ({ page }) => {
  test.setTimeout(180_000);
  const generatedRecords = [
    {
      route: "/#/record/nist-zt/PRODUCT-COMPONENT-APPGATE-APPGATE-HEADLESS-CLIENT-RESOURCE-PROTECTION-CL-E65DEBF0E8",
      primary: "Appgate Headless Client — Resource Protection – Cloud Workload Protection",
      context: "Product component · NIST Zero Trust",
      stableId: "PRODUCT-COMPONENT-APPGATE-APPGATE-HEADLESS-CLIENT-RESOURCE-PROTECTION-CL-E65DEBF0E8",
    },
    {
      route: "/#/record/nist-iot-cybersecurity/DOMAIN-NON-TECHNICAL-MANUFACTURER-CAPABILITIES-1925D28A4B",
      primary: "Non-Technical Manufacturer Capabilities",
      context: "IoT capability domain · NIST IoT Device Cybersecurity",
      stableId: "DOMAIN-NON-TECHNICAL-MANUFACTURER-CAPABILITIES-1925D28A4B",
    },
  ];

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    for (const record of generatedRecords) {
      await page.goto(record.route);
      await waitForAppReady(page);
      await dismissOnboarding(page);
      await expect(page.getByRole("heading", { name: record.primary, level: 1 })).toBeVisible();
      await expect(page.locator(".record-identity-context")).toHaveText(record.context);
      await expect(page.locator("h1")).not.toContainText(record.stableId);
      expect(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
        ),
        `${width}px overflow on ${record.route}`,
      ).toBeLessThanOrEqual(1);
    }
  }
});

test("publisher-native record headings remain identifier-led at every governed width", async ({ page }) => {
  test.setTimeout(120_000);
  /** @type {Array<[string, RegExp]>} */
  const nativeRecords = [
    ["/#/record/nist-800-53/AC-2", /NIST AC-2/],
    ["/#/record/disa-cci/CCI-000366", /DISA Policy and Technical CCI-000366/],
    ["/#/record/disa-stig/V-256609", /^V-256609$/],
  ];

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    for (const [route, heading] of nativeRecords) {
      await page.goto(route);
      await waitForAppReady(page);
      await dismissOnboarding(page);
      await expect(page.locator("h1")).toContainText(heading);
      await expect(page.getByText("Control Atlas stable ID", { exact: true })).toHaveCount(0);
      expect(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
        ),
        `${width}px overflow on ${route}`,
      ).toBeLessThanOrEqual(1);
    }
  }
});

test("WS2 related records exclude structural parents and public pages expose no developer fields", async ({ page }) => {
  await openRecord(page, "/#/record/nist-800-53/AC-2");

  const connections = page.locator('[data-record-section="related-records"]');
  await expect(connections).toBeVisible();
  await expect(connections.getByRole("heading", { name: "Related records", exact: true })).toBeVisible();
  await expect(connections).toContainText("Formal published links to other publications.");
  await expect(connections).not.toContainText("Contains");
  await expect(connections).not.toContainText("FAMILY-ACCESS-CONTROL");
  const governedGroup = connections.locator("details.record-relationship-disclosure").first();
  await expect(governedGroup).toBeVisible();
  await governedGroup.locator(":scope > summary").click();
  const connectionRows = governedGroup.locator("[data-record-connection-id]");
  expect(await connectionRows.count()).toBeGreaterThan(0);
  const connectionIds = await connectionRows.evaluateAll((rows) =>
    rows.map((row) => row.getAttribute("data-record-connection-id")),
  );
  expect(new Set(connectionIds).size).toBe(connectionIds.length);
  for (const row of await connectionRows.all()) {
    await expect(row.locator(".relationship-meta")).toContainText("Published connection");
    await expect(row.locator(".relationship-citation")).toContainText("Source");
    await expect(row.locator("details.relationship-source-evidence")).toHaveCount(1);
  }
  const sourceEvidence = connectionRows.first().locator("details.relationship-source-evidence");
  expect(await sourceEvidence.getAttribute("open")).toBeNull();
  await expect(sourceEvidence.getByText("How the connection was established", { exact: true })).toBeHidden();
  await sourceEvidence.locator("summary").click();
  await expect(sourceEvidence.getByText("How the connection was established", { exact: true })).toBeVisible();

  const visibleText = await page.locator("main").innerText();
  expect(visibleText).not.toContain("nist-800-53:AC-2");
  expect(visibleText).not.toMatch(/\/data\/|Node ID/);
  await expect(page.getByText("Developer details", { exact: true })).toHaveCount(0);
});

test("STIG overview labels and values line up across the four findings fields", async ({ page }) => {
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const id of ["V-243447", "V-253254"]) {
      await openRecord(page, `/#/record/disa-stig/${id}`);
      // Neighborhoods ship gzip-only; the raw duplicate is deliberately absent.
      const url = new URL(`./data/generated/atlas-neighborhood/${atlasNeighborhoodShardId("disa-stig:" + id)}.json.gz`, page.url().split("#")[0]);
      const response = await page.request.get(url.href);
      expect(response.ok(), "the exact served neighborhood is available").toBe(true);
      const bytes = await response.body();
      const artifact = JSON.parse((bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString("utf8"));
      const metadata = artifact.atlas_neighborhood_shard.records["disa-stig:" + id].center_node.metadata;
      const overview = page.locator("#section-overview .record-source-facts");
      const fields = [["Finding / Vuln ID", "vuln_id"], ["Rule ID", "rule_id"], ["STIG ID", "stig_id"], ["Severity", "severity"]];
      await expect(overview.locator("dt")).toHaveText(fields.map(([label]) => label));
      await expect(overview.locator(":scope > div")).toHaveCount(4);
      for (const [label, field] of fields) {
        const row = overview.locator(":scope > div").filter({ has: page.locator("dt", { hasText: new RegExp("^" + label + "$") }) });
        await expect(row.locator("dt")).toBeVisible();
        await expect(row.locator("dd")).toBeVisible();
        expect(metadata[field], `${id} publisher ${field}`).toBeTruthy();
        await expect(row.locator("dd")).toHaveText(String(metadata[field]));
        const fit = await row.evaluate(element => {
          const row = element.getBoundingClientRect(), label = element.querySelector("dt").getBoundingClientRect(), value = element.querySelector("dd").getBoundingClientRect();
          return { separate: value.left >= label.right - 1 || value.top >= label.bottom - 1,
            contained: [label, value].every(box => box.left >= row.left - 1 && box.right <= row.right + 1 && box.top >= row.top - 1 && box.bottom <= row.bottom + 1),
            overflow: element.querySelector("dd").scrollWidth - element.querySelector("dd").clientWidth };
        });
        expect(fit.separate, `${id} ${label} and value never overlap`).toBe(true);
        expect(fit.contained, `${id} ${label} stays in its own row`).toBe(true);
        expect(fit.overflow).toBeLessThanOrEqual(1);
      }
      expect(await page.locator("html").evaluate(root => root.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
});

test("AC-2 shows NIST Zero Trust connection directions and counts while collapsed", async ({ page }) => {
  await openRecord(page, "/#/record/nist-800-53/AC-2");
  const related = page.locator('[data-record-section="related-records"]');
  for (const direction of ["Supported by", "Supports"]) {
    const summary = related.locator("details.record-relationship-disclosure > summary").filter({
      hasText: new RegExp(`^NIST Zero Trust · ${direction} · [1-9][0-9]*$`),
    });
    const group = summary.locator("..");
    await expect(summary).toBeVisible();
    await expect(group).not.toHaveAttribute("open", "");
    const triggerHeight = (await summary.boundingBox()).height;
    expect(triggerHeight).toBeGreaterThanOrEqual(44);
    expect((await group.boundingBox()).height - triggerHeight).toBeLessThanOrEqual(2);
    await summary.press("Enter");
    await expect(group).toHaveAttribute("open", "");
    await expect(group.getByRole("heading", { name: await summary.innerText(), exact: true })).toBeVisible();
    const evidence = group.locator(".relationship-source-evidence > summary").first();
    await evidence.press("Enter");
    await expect(group.getByText("How the connection was established", { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "AC-2 — Account Management Assessment Procedure", exact: true })).toHaveCount(1);
});

test("WS2 keeps governed related-record samples human-readable and bounded at every governed width", async ({ page }) => {
  test.setTimeout(120_000);
  const stableId = "PRODUCT-COMPONENT-APPGATE-APPGATE-HEADLESS-CLIENT-RESOURCE-PROTECTION-CL-E65DEBF0E8";
  const accessibleName = /Open Appgate Headless Client.*Product component, NIST Zero Trust/;

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    // A same-hash page.goto() is a no-op after the first iteration, so isolate
    // each viewport from the disclosure state opened by the previous sample.
    await page.goto("about:blank");
    await openRecord(page, "/#/record/nist-800-53/SC-3");
    const related = page.locator('[data-record-section="related-records"]');
    await related.scrollIntoViewIfNeeded();
    const groups = related.locator("details.record-relationship-disclosure");
    await expect(groups.first()).toBeAttached();
    expect(await groups.count()).toBeGreaterThan(0);
    let appgateGroup;
    for (const group of await groups.all()) {
      await expect(group).not.toHaveAttribute("open", "");
      expect(await group.locator("[data-record-connection-id]").count()).toBeLessThanOrEqual(5);
      if (await group.locator('a[aria-label^="Open Appgate Headless Client"]').count()) appgateGroup = group;
    }
    expect(appgateGroup).toBeTruthy();
    await appgateGroup.locator(":scope > summary").click();
    const link = appgateGroup.getByRole("link", { name: accessibleName });
    await expect(link).toBeVisible();
    await expect(link).toContainText("Appgate Headless Client");
    await expect(link).toContainText("Product component · NIST Zero Trust");
    await expect(related).not.toContainText(stableId);
    await revealRecordActions(page);
    await expect(page.getByRole("link", { name: "See connections", exact: true })).toBeVisible();
    expect(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
      ),
      `${width}px related-record overflow`,
    ).toBeLessThanOrEqual(1);
  }
});

test("WS2 CCI records expose publisher references and a bounded first set of connected records", async ({ page }) => {
  await openRecord(page, "/#/record/disa-cci/CCI-000366");

  const source = page.locator('[data-record-section="official-text"]');
  await expect(source.getByRole("heading", { name: "Requirement", exact: true })).toBeVisible();
  await expect(source.getByRole("heading", { name: "Publisher References", exact: true })).toBeVisible();
  await expect(source.locator('[data-source-field="references"] li')).toHaveCount(4);
  await expect(source.locator(":scope > section > h2")).toHaveText(["Requirement", "Publisher References"]);

  const connected = page.locator('[data-record-section="related-records"]');
  await expect(connected.getByRole("heading", { name: "Related records", exact: true })).toBeVisible();
  await expect(connected).toContainText("Formal published links to other publications.");
  await expect(connected.locator('[data-record-connection-id]')).toHaveCount(12);
  await expect(connected.locator(".relationship-meta").first()).toContainText("Published connection");
  await expect(connected.locator(".relationship-citation").first()).toContainText("Source");
  await expect(connected.locator("details.relationship-source-evidence")).toHaveCount(12);
  await revealRecordActions(page);
  await expect(page.getByRole("link", { name: "See connections", exact: true })).toBeVisible();
});

test("WS2 NIST Mobile records show publisher fields without adapter-generated threat prose", async ({ page }) => {
  await openRecord(page, "/#/record/nist-mobile-threats/APP-0");

  await expect(page.locator("[data-record-source-error]")).toHaveCount(0);
  await expect(page.getByText("Eavesdropping on Unencrypted App Traffic", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Possible Countermeasures", exact: true })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Threat APP-0 published in the NIST Mobile Threat Catalogue.");
});

test("WS2 NIST Mobile title-only records explain the publisher field boundary", async ({ page }) => {
  await openRecord(page, "/#/record/nist-mobile-threats/CEL-10");

  await expect(page.locator("[data-record-source-error]")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "NIST Consumer-grade Femtocell CEL-10", level: 1 })).toBeVisible();
  await expect(page.getByText(/weaker, nonstandard handset authentication/i)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Publisher Field Availability", exact: true })).toBeVisible();
  await expect(page.getByText(/NIST publishes a title for this threat/i)).toBeVisible();
});

test("WS2 preserves source-specific STIG fields and responsive flow", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openRecord(page, "/#/record/disa-stig/V-222387");

  await expect(page.getByRole("heading", { name: "Discussion", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Check", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Fix", level: 2 })).toBeVisible();
  await expect(page.locator('[data-source-field="fix_text"]')).not.toBeEmpty();
  const overflow = await page.evaluate(() =>
    globalThis.document.documentElement.scrollWidth -
      globalThis.document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await expect(page.locator(".record-template-sidebar")).toHaveCSS("position", "static");
});

test("WS2 turns clear DISA commands and file procedures into copyable source formatting", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (value) => { globalThis.__copiedSourceSnippet = value; } },
    });
  });
  await openRecord(page, "/#/record/disa-stig/V-256609");

  const check = page.locator('[data-source-field="check_text"]');
  await expect(check.locator("[data-source-code-snippet]")).toHaveCount(1);
  await check.getByRole("button", { name: "Copy", exact: true }).click();
  await expect.poll(() => page.evaluate(() => globalThis.__copiedSourceSnippet)).toMatch(/rpm -V VMware-Postgres/);

  const fix = page.locator('[data-source-field="fix_text"]');
  await expect(fix.locator(".source-procedure-list")).toHaveCount(2);
  await expect(fix.locator("[data-source-code-snippet]")).toHaveCount(2);
  await expect(fix.locator(".source-procedure-list__code-step > [data-source-code-snippet]")).toHaveCount(2);
  await expect(fix.locator(":scope > .source-text-blocks > [data-source-code-snippet]")).toHaveCount(0);

  for (const snippet of await page.locator("[data-source-code-snippet] pre").all()) {
    const snippetOverflow = await snippet.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(snippetOverflow).toBeLessThanOrEqual(1);
  }

  await page.setViewportSize({ width: 375, height: 812 });
  for (const copyButton of await page.getByRole("button", { name: "Copy", exact: true }).all()) {
    expect(
      await copyButton.evaluate((element) => ({
        fits: element.scrollWidth <= element.clientWidth,
        whiteSpace: globalThis.getComputedStyle(element).whiteSpace,
      })),
    ).toEqual({ fits: true, whiteSpace: "nowrap" });
  }
  for (const codeStep of await fix.locator(".source-procedure-list__code-step").all()) {
    expect(
      await codeStep.evaluate((element) => ({
        display: globalThis.getComputedStyle(element).display,
        marker: globalThis.getComputedStyle(element).listStyleType,
      })),
    ).toEqual({ display: "list-item", marker: "disc" });
  }
  const overflow = await page.evaluate(() =>
    globalThis.document.documentElement.scrollWidth -
      globalThis.document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("WS2 exposes governed publication names, not raw catalog identifiers", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openRecord(page, "/#/record/nist-mobile-threats/APP-0");
  await waitForAppReady(page);
  const mobile = await revealRecordSourceFacts(page, "nist-mobile-threats:APP-0");
  await expect(mobile).toContainText("NIST Mobile Threat Catalogue");
  await expect(mobile).not.toContainText("nist-mobile-threats");
  await expect(page.locator("[data-canonical-breadcrumb]")).toContainText("NIST Mobile Threat Catalogue");
  await expect(page.locator("[data-canonical-breadcrumb]")).not.toContainText("nist-mobile-threats");
  await openRecord(page, "/#/record/nist-zt/SP800-207");
  const architecture = await revealRecordSourceFacts(page, "nist-zt:SP800-207");
  await expect(architecture).toContainText("NIST SP 800-207 Zero Trust Architecture");
  await expect(architecture).not.toContainText("nist-zt");
  await expect(page.locator("[data-canonical-breadcrumb]")).toContainText("NIST Zero Trust");
  await expect(page.locator("[data-canonical-breadcrumb]")).not.toContainText("nist-zt");
});

test("WS2 keeps every published record form readable at compact width", async ({ page }) => {
  const records = [
    ["assessment procedure", "/#/record/nist-800-53a/AC-1", "Objectives"],
    ["ATT&CK technique", "/#/record/mitre-attack-ics/T0800", "Technique Description"],
    ["baseline", "/#/record/fedramp-rev5/HIGH", "Baseline"],
    ["control", "/#/record/nist-800-53/AC-1", "Control Statement"],
    ["control enhancement", "/#/record/nist-800-53/AC-11.1", "Control Statement"],
    ["D3FEND countermeasure", "/#/record/mitre-d3fend/D3-AA", "Countermeasure Description"],
    ["impact category", "/#/record/fips-199/FIPS-199-HIGH", "Impact Category"],
    ["policy", "/#/record/cui-policy/CATEGORY-ACCIDENT-INVESTIGATION", "Category scope"],
    ["program", "/#/record/cmmc-2/LEVEL-1", "Program Level"],
    ["requirement", "/#/record/csf-2/DE.AE-02", "Outcome"],
    ["RMF step", "/#/record/nist-800-37/RMF-ASSESS", "RMF Step"],
    ["SRG requirement", "/#/record/disa-srg/V-202013", "Discussion"],
    ["STIG rule", "/#/record/disa-stig/V-213117", "Discussion"],
    ["Zero Trust activity", "/#/record/dod-zt/ACT-1-1-1", "Activity"],
    ["Zero Trust capability", "/#/record/dod-zt/CAP-1-1", "Capability"],
    ["Zero Trust document", "/#/record/dod-zt/DOC-OVERLAYS", "Document Summary"],
    ["NIST Zero Trust publication", "/#/record/nist-zt/SP800-207", "Publication Summary"],
    ["NIST Zero Trust logical component", "/#/record/nist-zt/SP800207-COMPONENT-POLICY-ENGINE-PE", "Logical Component"],
    ["NIST Zero Trust implementation", "/#/record/nist-zt/SP180035-E1B1", "Implementation Summary"],
    ["Zero Trust assessment question", "/#/record/microsoft-zt-maturity/MSZT-2-1", "Assessment Guidance"],
    ["Zero Trust pillar", "/#/record/dod-zt/PILLAR-1", "Pillar Summary"],
    ["Zero Trust tenet", "/#/record/dod-zt/TENET-1", "Tenet"],
  ];

  await page.setViewportSize({ width: 390, height: 844 });
  for (const [form, route, heading] of records) {
    await openRecord(page, route);
    await expect(page.locator("[data-record-source-error]"), `${form} source data`).toHaveCount(0);
    await expect(page.getByRole("heading", { name: heading, level: 2 }).first(), `${form} heading`).toBeVisible();
    await expect(page.locator(".record-official-text > section").first(), `${form} published text`).toBeVisible();
    const overflow = await page.evaluate(() =>
      globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
    );
    expect(overflow, `${form} horizontal overflow`).toBeLessThanOrEqual(1);
  }
});

test("WS2 desktop uses the locked two-column reading layout", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openRecord(page, "/#/record/nist-800-53/AC-2");

  const columns = await page.locator(".record-template-grid").evaluate((element) =>
    globalThis.getComputedStyle(element).gridTemplateColumns.split(" ").filter(Boolean),
  );
  expect(columns).toHaveLength(2);
  const sidebar = page.locator(".record-template-sidebar");
  await expect(sidebar).toBeVisible();
  // Fit is measured against the final sidebar, including the real scoped help.
  await expect(sidebar.locator('[data-context-resource-id="community-reddit-nistcontrols"]')).toBeVisible();
  await page.evaluate(() => globalThis.document.fonts.ready);
  const fitHeight = await sidebar.evaluate((element) => {
    const rootStyle = globalThis.getComputedStyle(globalThis.document.documentElement);
    const safeOffset = parseFloat(rootStyle.scrollPaddingTop) || 0;
    const header = globalThis.document.querySelector(".site-header");
    const headerHeight = header?.getBoundingClientRect().height ?? 0;
    return Math.ceil(element.getBoundingClientRect().height + Math.max(safeOffset, headerHeight));
  });
  await page.setViewportSize({ width: 1440, height: fitHeight - 24 });
  await expect(sidebar).toHaveCSS("position", "static");
  await page.setViewportSize({ width: 1440, height: fitHeight + 24 });
  await expect(sidebar).toHaveAttribute("data-sticky-fit", "true");
  await expect(sidebar).toHaveCSS("position", "sticky");
});

test("WS6 record identities and derived category explanations stay source-truthful", async ({ page }) => {
  const identities = [
    ["/#/record/disa-cci/CCI-000001", "DISA Policy CCI-000001"],
    ["/#/record/disa-cci/CCI-000015", "DISA Technical CCI-000015"],
    ["/#/record/disa-cci/CCI-000099", "DISA Policy and Technical CCI-000099"],
    // ATT&CK techniques belong to every tactic MITRE lists, so the tactic is a
    // published fact on the record rather than part of its identity.
    ["/#/record/mitre-attack/T1195.002", "MITRE T1195.002"],
    ["/#/record/mitre-d3fend/D3-AA", "MITRE Harden D3-AA"],
    ["/#/record/disa-stig/V-256876", "V-256876"],
  ];
  for (const [route, identity] of identities) {
    await openRecord(page, route);
    await expect(page.getByRole("heading", { name: identity, level: 1 })).toBeVisible();
    await expect(page.locator("[data-record-source-error]")).toHaveCount(0);
  }

  await openRecord(page, "/#/record/disa-cci/CCI-000001");
  const acronym = page.locator("h1 abbr", { hasText: "DISA" });
  await acronym.focus();
  await expect(acronym).toHaveAttribute("data-tooltip", "Defense Information Systems Agency");
  await page.locator('[data-rail-section="explore-related"] > summary').press("Enter");
  const discoveryTags = page.locator(".record-discovery-tags");
  await expect(discoveryTags).toBeVisible();
  await expect(discoveryTags.getByRole("link", { name: "Filter the Library by Access Control", exact: true })).toBeVisible();
  await expect(discoveryTags).not.toContainText("Implementation");
});

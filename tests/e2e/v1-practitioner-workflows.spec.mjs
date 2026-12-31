import { expect, test } from "@playwright/test";

import { dismissOnboarding, gotoApp, readServedArtifact, revealRecordSourceFacts, waitForAppReady } from "./support.mjs";

async function open(page, route) {
  await gotoApp(page, route);
  await waitForAppReady(page);
  await dismissOnboarding(page);
}

test("V1 workflow 01 — find a known identifier", async ({ page }) => {
  await open(page, "/#/");
  await page.getByRole("button", { name: "Open search" }).click();
  const search = page.getByRole("dialog", { name: "Search Control Atlas" })
    .getByRole("searchbox", { name: "Search Control Atlas" });
  await search.fill("AC-2");
  await search.press("Enter");
  await expect(page).toHaveURL(/#\/library\?q=AC-2/);
  await expect(page.locator('[data-record-id="nist-800-53:AC-2"]')).toBeVisible();
});

test("V1 workflow 02 — search a topic without an identifier", async ({ page }) => {
  await open(page, "/#/search?q=account%20management");
  await expect(page.getByLabel("Search by ID, title or technology")).toHaveValue(
    "account management",
  );
  await expect(page.locator("#library-results .workspace-result-row").first()).toBeVisible();
});

test("V1 workflow 03 — distinguish exact, ambiguous, and honest zero results", async ({
  page,
}) => {
  await open(page, "/#/search?q=AC-2");
  await expect(page.locator('[data-record-id="nist-800-53:AC-2"]')).toBeVisible();

  await open(page, "/#/search?q=account");
  await expect
    .poll(() => page.locator("#library-results .workspace-result-row").count())
    .toBeGreaterThan(1);

  await open(page, "/#/search?q=qzxv9417nohit");
  await expect(
    page.getByRole("heading", { name: "No records found." }),
  ).toBeVisible();
});

test("V1 workflow 04 — verify official record identity and source", async ({ page }) => {
  await open(page, "/#/record/nist-800-53/AC-2");
  await expect(
    page.getByRole("heading", { name: "NIST AC-2", level: 1 }),
  ).toBeVisible();
  await expect(page.locator(".record-official-name")).toHaveText("Account Management");
  await expect(page.getByRole("heading", { name: "Control Statement", exact: true })).toBeVisible();
  const facts = await revealRecordSourceFacts(page, "nist-800-53:AC-2");
  await expect(facts).toContainText("Publisher");
  await expect(facts).toContainText("NIST");
  await expect(facts).toContainText("Publication");
  await expect(facts).toContainText(/Revision 5|Rev\. 5/);
  // Retrieval/currentness provenance now lives on the Sources page; the record
  // sidebar stays user-first (who published it, which publication, how current).
  await expect(facts).toContainText("Source last checked");
  await expect(facts).not.toContainText("Publication currentness review");

  await open(page, "/#/record/nist-mobile-threats/CEL-1");
  const retrievedOnlyFacts = await revealRecordSourceFacts(page, "nist-mobile-threats:CEL-1");
  await expect(retrievedOnlyFacts).toContainText("Publisher");
  await expect(retrievedOnlyFacts).not.toContainText("Publication currentness review");
});

test("V1 workflow 05 — follow a record and return without losing search state", async ({
  page,
}) => {
  await open(page, "/#/search?q=AC-2");
  await page.locator('[data-record-id="nist-800-53:AC-2"] .workspace-result-row__link').click();
  await expect(page).toHaveURL(/#\/record\/nist-800-53\/AC-2/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/library\?q=AC-2/);
  await expect(page.getByLabel("Search by ID, title or technology")).toHaveValue("AC-2");
});

test("V1 workflow 06 — explore one record on the map, through its full connection list, to its record page", async ({
  page,
}) => {
  // A saved classic hierarchy link still opens the record, now on the territory sheet.
  await open(page, "/#/atlas?node=nist-800-53%3AAC-2&relationshipView=path");
  await expect(page).toHaveURL(/#\/atlas\/nist-800-53:AC-2$/);

  const details = page.locator(".atl-inspector");
  await expect(details).toContainText("AC-2", { timeout: 20000 });
  // Orientation stays on screen without opening anything.
  await expect(page.getByRole("navigation", { name: "Where you are" })).toContainText("SP 800-53 Rev. 5");

  // The complete list sits over the map it came from and returns to it.
  await details.getByRole("link", { name: "Full connection list" }).click();
  await expect(page).toHaveURL(/relationshipView=list/);
  await expect(page.getByRole("table", { name: "Relationship table" })).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: "Back to the map" }).click();
  await expect(page).not.toHaveURL(/relationshipView=/);

  // The record page carries the publisher's structure and full text.
  await details.getByRole("link", { name: "Open the full record" }).click();
  await expect(page).toHaveURL(/#\/record\/nist-800-53\/AC-2/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("AC-2");
});

test("V1 workflow 07 — compare with a shareable explicit configuration", async ({
  page,
}) => {
  await open(
    page,
    "/#/compare/relationships?intent=frameworks&source=nist-800-53&target=csf-2",
  );
  await expect(page).toHaveURL(/#\/compare\/relationships\?/);
  await expect(page).toHaveURL(/source=nist-800-53/);
  await expect(page).toHaveURL(/target=csf-2/);
  await page.locator(".compare-other-outcomes summary").click();
  await expect(
    page.getByRole("tab", { name: "Frameworks" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("combobox", { name: "From", exact: true })).toHaveValue("nist-800-53");
  await expect(page.getByRole("combobox", { name: "To", exact: true })).toHaveValue("csf-2");
  await expect(page.getByText("Crosswalk source", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Compare frameworks" }).click();
  await expect(page).toHaveURL(/compareRun=true/);
  await page.locator(".compare-secondary-controls summary").click();
  await expect(page.locator(".compare-crosswalk-source")).toContainText(
    "NIST CSF 2.0",
    { timeout: 30_000 },
  );
  await expect(
    page.getByRole("table", { name: "Published crosswalk mappings" }),
  ).toBeVisible({ timeout: 30_000 });

  await page.goBack();
  await waitForAppReady(page);
  await expect(page.locator("#compare-results")).toHaveCount(0);
  // The target field is a searchable publication picker like step 1, so it
  // shows the publication's name rather than its catalog id.
  await expect(page.getByRole("combobox", { name: "To", exact: true })).toHaveValue("csf-2");
  await page.goForward();
  await waitForAppReady(page);
  await expect(
    page.getByRole("table", { name: "Published crosswalk mappings" }),
  ).toBeVisible({ timeout: 30_000 });
});

test("V1 workflow 08 — inspect a source and how it is used", async ({ page }) => {
  await open(page, "/#/sources?q=NIST");
  await expect(page.getByRole("table", { name: "Control Atlas publication register" })).toBeVisible();
  await expect(page.getByLabel("Search publications")).toHaveValue("NIST");
  await expect(page.locator(".source-register-row").first()).toBeVisible();

  await open(
    page,
    "/#/sources?source=nist-iot-device-cybersecurity-requirement-catalogs",
  );
  const iotDetail = page.getByRole("region", { name: "Source status summary" });
  await expect(iotDetail).toContainText("Version / current through");
  await expect(iotDetail).toContainText("Spring 2021");
  await expect(iotDetail).toContainText("Source freshness");
  // No verification check is recorded for this source. The register reports the
  // retrieval date and labels it as retrieval, so the cell is neither blank nor
  // a check date the evidence does not support.
  await expect(iotDetail).toContainText("Retrieved");
  await expect(iotDetail).not.toContainText("undefined");

  await open(page, "/#/sources?source=nist-800-53");
  const checkedDetail = page.getByRole("region", { name: "Source status summary" });
  await expect(checkedDetail).toContainText("Source freshness");
  // Browser jobs consume the accepted site artifact, so its source evidence is
  // the oracle even when the refresh candidate differs from the Git checkout.
  const { sources } = await readServedArtifact(page, "sources.json");
  const checkedSources = sources.filter((source) => source.id === "nist-800-53");
  expect(checkedSources).toHaveLength(1);
  const lastChecked = checkedSources[0].last_checked;
  expect(lastChecked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const checkedDate = new Date(`${lastChecked}T00:00:00.000Z`);
  expect(Number.isNaN(checkedDate.getTime())).toBe(false);
  expect(checkedDate.toISOString().slice(0, 10)).toBe(lastChecked);
  const formattedCheckedDate = new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(checkedDate);
  await expect(checkedDetail.locator('[data-freshness="checked"]')).toHaveText(
    `Checked ${formattedCheckedDate}`,
  );

  await open(page, "/#/sources?source=nist-800-53a-assessment-procedures");
  const assessmentDetail = page.getByRole("region", { name: "Source status summary" });
  const assessment = (await readServedArtifact(page, "catalog-bootstrap.json"))
    .catalog_bootstrap.catalogs.find(row => row.id === "nist-800-53a");
  expect(assessment.leaf_record_count).toBeGreaterThan(0);
  await expect(assessmentDetail).toContainText(assessment.source_version);
  // Shape, not a frozen value: this date advances with every source refresh.
  await expect(assessmentDetail).toContainText(/\w{3} \d{1,2}, \d{4}/);
  await expect(assessmentDetail).toContainText(`${assessment.leaf_record_count.toLocaleString("en-US")} records indexed`);
});

test("source detail routes use specific identity at every governed width", async ({ page, context, browserName }) => {
  test.setTimeout(120_000);
  const sources = [
    // The inspector leads with the practitioner name; the page title keeps the exact official title.
    { id: "nist-800-53", name: "NIST SP 800-53 Rev. 5", heading: "SP 800-53 Rev. 5" },
    {
      id: "nist-iot-device-cybersecurity-requirement-catalogs",
      name: "NIST IoT Device Cybersecurity Requirement Catalogs",
      heading: "NIST IoT",
    },
  ];
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  }

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    for (const source of sources) {
      await gotoApp(page, `/#/sources?source=${source.id}`);
      await waitForAppReady(page);
      await dismissOnboarding(page);
      const inspector = page.locator(".source-inspector");
      await expect(inspector.getByRole("heading", { name: source.heading, level: 2 })).toBeVisible();
      await expect(inspector.locator("[data-official-title]")).toContainText(source.name);
      await expect(page).toHaveTitle(`${source.name} — Control Atlas`);
      const technicalDetails = inspector.locator("details.source-inspector-provenance");
      if ((await technicalDetails.getAttribute("open")) === null) {
        await technicalDetails.locator("summary").click();
      }
      await expect(technicalDetails).toHaveAttribute("open", "");
      const copy = technicalDetails.getByRole("button", { name: /^Copy source ID / });
      await expect(copy).toBeVisible();
      expect(await page.evaluate(() =>
        globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
      )).toBeLessThanOrEqual(1);
    }
  }

  await gotoApp(page, `/#/sources?source=${sources[0].id}`);
  await waitForAppReady(page);
  await gotoApp(page, `/#/sources?source=${sources[1].id}`);
  await waitForAppReady(page);
  await page.goBack();
  await waitForAppReady(page);
  await expect(page.getByRole("heading", { name: sources[0].heading, level: 2 })).toBeVisible();
  await expect(page).toHaveTitle(`${sources[0].name} — Control Atlas`);
  await page.goForward();
  await waitForAppReady(page);
  await expect(page.getByRole("heading", { name: sources[1].heading, level: 2 })).toBeVisible();
  await expect(page).toHaveTitle(`${sources[1].name} — Control Atlas`);

  const inspector = page.locator(".source-inspector");
  const technicalDetails = inspector.locator("details.source-inspector-provenance");
  if ((await technicalDetails.getAttribute("open")) === null) {
    await technicalDetails.locator("summary").click();
  }
  const copy = technicalDetails.getByRole("button", { name: `Copy source ID ${sources[1].id}` });
  await copy.click();
  await expect(copy).toHaveText("Copied");
  if (browserName === "chromium") {
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(sources[1].id);
  }
});

test("a supplemental source material resolves to its parent publication's identity", async ({
  page,
}) => {
  // cyber-mil-stig-downloads and cyber-mil-stig-compilations are supplemental
  // materials attached to the disa-stig-library publication identity
  // (Phase 2 T2.2 consolidation), not standalone publication landmarks —
  // deep-linking to either now opens the parent publication's inspector
  // (Phase 7 T7.1: one publication register, one scoped inspector) rather
  // than a dedicated per-material page.
  for (const materialId of ["cyber-mil-stig-downloads", "cyber-mil-stig-compilations"]) {
    await open(page, `/#/sources?source=${materialId}`);
    await expect(
      page.getByRole("heading", { name: "DISA STIG", level: 2 }),
    ).toBeVisible();
    const inspector = page.locator(".source-inspector");
    const technicalDetails = inspector.locator("details.source-inspector-provenance");
    if ((await technicalDetails.getAttribute("open")) === null) {
      await technicalDetails.locator("summary").click();
    }
    await expect(technicalDetails.getByRole("button", { name: "Copy source ID disa-stig-library" })).toBeVisible();
  }
});

test("source detail has one return action and preserves the Sources workspace", async ({ page }) => {
  test.setTimeout(120_000);
  const detailPath = "/#/sources?q=DISA&source=cyber-mil-stig-downloads&publisher=DISA";

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    await gotoApp(page, detailPath);
    await waitForAppReady(page);
    await dismissOnboarding(page);

    await expect(page.locator(".sources-page .page-header")).toBeVisible();
    expect(
      await page.evaluate(() =>
        globalThis.document.documentElement.scrollWidth -
        globalThis.document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);

    const dialog = page.getByRole("dialog");
    if (width < 1200) await expect(dialog).toBeVisible();
    else await expect(page.getByRole("button", { name: "Close publication details" })).toBeVisible();
    // A click that lands before the page has attached its handlers is lost on a slow runner.
    // Close again while the control is still there, then assert the state.
    await expect(async () => {
      const closer = width < 1200
        ? dialog.getByRole("button", { name: "Close inspector" })
        : page.getByRole("button", { name: "Close publication details" });
      if (await closer.count()) await closer.click();
      expect(await page.evaluate(() =>
        new URLSearchParams(globalThis.location.hash.split("?")[1]).has("source"),
      )).toBe(false);
    }).toPass({ timeout: 30_000 });
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("#app")).not.toHaveAttribute("inert", "");
    await waitForAppReady(page);
    await expect(page.getByRole("heading", { name: "Sources", level: 1 })).toBeVisible();
    await expect(page.locator("#source-search")).toHaveValue("DISA");
    await expect(page.getByRole("combobox", { name: "Publisher", exact: true })).toHaveValue("DISA");
    expect(
      await page.evaluate(() =>
        new URLSearchParams(globalThis.location.hash.split("?")[1]).has("source"),
      ),
    ).toBe(false);

    await page.goBack();
    await waitForAppReady(page);
    await expect(
      page.getByRole("heading", { name: "DISA STIG", level: 2 }),
    ).toBeVisible();

    await page.goForward();
    await waitForAppReady(page);
    await expect(page.getByRole("heading", { name: "Sources", level: 1 })).toBeVisible();
    await expect(page.locator("#source-search")).toHaveValue("DISA");
  }
});

test("unknown Source detail links fail closed and preserve recovery state", async ({ page }) => {
  test.setTimeout(120_000);
  const sourceId = `not-a-real-source-${"x".repeat(140)}`;
  const detailPath =
    `/#/sources?q=DISA&source=${encodeURIComponent(sourceId)}&publisher=DISA`;

  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    await gotoApp(page, detailPath);
    await waitForAppReady(page);
    await dismissOnboarding(page);
    await page.reload();
    await waitForAppReady(page);

    await expect(page.getByRole("heading", { name: "Sources", level: 1 })).toBeVisible();
    await expect(page).toHaveTitle("Source not found — Control Atlas");
    await expect(
      page.getByText(
        "This link points to a publication that is not in the current public register.",
      ),
    ).toBeVisible();
    await expect(page.locator(".source-not-found-banner")).not.toContainText(sourceId);
    await expect(page.locator(".source-not-found-banner code")).toHaveCount(0);
    // The register stays visible so the user can search/browse while seeing
    // the not-found message — it does not empty out or disappear.
    await expect(page.getByRole("table", { name: "Control Atlas publication register" })).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Source register layers" })).toHaveCount(0);

    const returnButton = page.getByRole("button", { name: "Return to the publication register" });
    await expect(returnButton).toHaveCount(1);
    const target = await returnButton.boundingBox();
    expect(target).not.toBeNull();
    if (width <= 390) expect(target.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() =>
        globalThis.document.documentElement.scrollWidth -
        globalThis.document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);

    await returnButton.click();
    await waitForAppReady(page);
    await expect(page.getByRole("heading", { name: "Sources", level: 1 })).toBeVisible();
    await expect(page.locator("#source-search")).toHaveValue("DISA");
    await expect(page.getByRole("combobox", { name: "Publisher", exact: true })).toHaveValue("DISA");

    await page.goBack();
    await waitForAppReady(page);
    await expect(page.getByRole("heading", { name: "Sources", level: 1 })).toBeVisible();
    await expect(page.locator(".source-not-found-banner")).toContainText(
      "This link points to a publication that is not in the current public register.",
    );
    await expect(page.locator(".source-not-found-banner")).not.toContainText(sourceId);
    await page.goForward();
    await waitForAppReady(page);
    await expect(page.getByRole("heading", { name: "Sources", level: 1 })).toBeVisible();
  }
});

test("source and record provenance stay distinct at every governed width", async ({
  page,
}) => {
  test.setTimeout(120_000);
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 1024 });
    await open(
      page,
      "/#/sources?source=nist-iot-device-cybersecurity-requirement-catalogs",
    );
    const facts = page.getByRole("region", { name: "Source status summary" });
    await expect(facts).toContainText("Version / current throughSpring 2021");
    await expect(facts).toContainText("Source freshnessRetrieved");
    expect(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth -
          globalThis.document.documentElement.clientWidth,
      ),
      `${width}px document overflow`,
    ).toBe(0);

    // The record sidebar is user-first: publisher, publication, and how current
    // it is. Detailed field-by-field provenance stays on the Sources page
    // (asserted above), not repeated on every record.
    await open(page, "/#/record/nist-800-53/AC-2");
    const recordFacts = await revealRecordSourceFacts(page, "nist-800-53:AC-2");
    await expect(recordFacts).toContainText("Publisher");
    await expect(recordFacts).toContainText(/Source last checked|Source retrieved/);
    await expect(recordFacts).not.toContainText("Publication currentness review");
    expect(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth -
          globalThis.document.documentElement.clientWidth,
      ),
      `${width}px record document overflow`,
    ).toBe(0);
  }
});

test("source review presents lifecycle and version disposition honestly", async ({
  page,
}) => {
  await open(page, "/#/sources?source=nist-800-171-rev2");
  const { sources } = await readServedArtifact(page, "sources.json");
  const revision = sources.find(row => row.id === "nist-800-171-rev2");
  const assessment = sources.find(row => row.id === "nist-800-53a-assessment-procedures");
  expect(revision.version).toMatch(/^\d{4}-\d{2}$/);
  expect(assessment.version).toMatch(/^Revision 5, Release \d+\.\d+\.\d+$/);
  await expect(page.getByRole("region", { name: "Source status summary" })).toContainText(
    `Version / current through${revision.version}`,
  );
  await expect(page.getByRole("region", { name: "Source status summary" })).toContainText(
    // nist-800-171-rev2 is auto_synced, so its checked date
    // advances with every refresh. Assert the rendered shape, not a frozen day.
    /Source freshnessChecked\s+\w{3} \d{1,2}, \d{4}/,
  );

  await open(page, "/#/record/nist-800-171-rev2/3.1.1");
  await expect(await revealRecordSourceFacts(page, "nist-800-171-rev2:3.1.1")).toContainText("Source last checked");

  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 844 : 1024 });
    await open(
      page,
      "/#/sources?source=nist-800-53a-assessment-procedures",
    );
    const facts = page.getByRole("region", { name: "Source status summary" });
    await expect(facts).toContainText(assessment.version);
    await expect(facts).toContainText(/\w{3} \d{1,2}, \d{4}/);
    expect(
      await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth -
          globalThis.document.documentElement.clientWidth,
      ),
      `${width}px multi-review document overflow`,
    ).toBe(0);
  }
});

test("V1 workflow 09 — find an external tool or starter resource", async ({ page }) => {
  await open(page, "/#/resources?q=OSCAL");
  await expect(page).toHaveURL(/#\/resources\?q=OSCAL/);
  await expect(page.getByRole("heading", { name: "Resources", level: 1 })).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Find resources" })).toHaveValue("OSCAL");
  await expect(page.locator(".workspace-result-row--resource").first()).toBeVisible();
});

test("V1 workflow 10 — recover from invalid settings, missing records, and empty filters", async ({
  page,
}) => {
  await open(page, "/#/explore?relationshipView=unsupported&bogus=value");
  await expect(page.locator(".route-recovery")).toContainText("unsupported link settings");
  await open(page, "/#/record/nist-800-53/NOT-A-REAL-CONTROL");
  await expect(page.getByRole("heading", { name: "Record not found" })).toBeVisible();
});

test("V1 workflow 11 — refresh and browser history preserve valid URL state", async ({
  page,
}) => {
  await open(page, "/#/library?q=AC-2&kind=requirements&sort=identifier");
  await revealLibraryControls(page);
  const kindFilter = page.getByRole("group", { name: "Content kind" }).getByRole("checkbox", { name: /Requirements/ });
  const sort = page.getByLabel("Sort Library results");
  await expect(kindFilter).toBeChecked();
  await expect(sort).toHaveValue("identifier");
  await page.reload();
  await waitForAppReady(page);
  await revealLibraryControls(page);
  await expect(kindFilter).toBeChecked();
  await expect(sort).toHaveValue("identifier");
  await sort.selectOption("title");
  await expect(page).toHaveURL(/sort=title/);
  await page.goBack();
  await revealLibraryControls(page);
  await expect(kindFilter).toBeChecked();
  await expect(sort).toHaveValue("identifier");
});

test("V1 workflow 12 — defining work reflows at mobile, tablet, and desktop widths", async ({
  page,
}) => {
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await open(page, "/#/");
    await expect(page.locator(".site-header:visible .brand-name").last()).toBeVisible();
    await expect(page.locator(".site-header").getByRole("button", { name: "Open search", exact: true })).toBeVisible();
    await expect(page.getByRole("search", { name: "Global" })).toHaveCount(0);
    const homeSearch = page.getByRole("search", { name: "Search the Library" });
    await expect(homeSearch).toBeVisible();
    await expect(homeSearch).toHaveJSProperty("tagName", "FORM");
    await expect(homeSearch.getByRole("searchbox", { name: "Search Control Atlas" })).toBeVisible();
    await expect(homeSearch.getByRole("button", { name: "Search", exact: true })).toHaveAttribute("type", "submit");
    const dimensions = await page.evaluate(() => ({
      client: globalThis.document.documentElement.clientWidth,
      scroll: globalThis.document.documentElement.scrollWidth,
    }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
  }
});

test("opening Setup and use on Hardware Baseline preserves Software Baseline geometry", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/#/build");

  const cards = page.locator(".intent-grid > div");
  const hardwareCard = cards.filter({ hasText: "Hardware Baseline" }).first();
  const softwareCard = cards.filter({ hasText: "Software Baseline" }).first();

  await expect(hardwareCard).toBeVisible();
  await expect(softwareCard).toBeVisible();

  const softwareAction = softwareCard.locator("a").first();
  const softwareSummary = softwareCard.locator(".template-card-disclosure > summary");

  const documentBox = (locator) => locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { y: rect.top + globalThis.window.scrollY, height: rect.height };
  });
  const beforeActionBox = await documentBox(softwareAction);
  const beforeSummaryBox = await documentBox(softwareSummary);

  await hardwareCard.locator(".template-card-disclosure > summary").click();
  await expect(hardwareCard.locator(".template-card-disclosure[open]")).toBeVisible();

  const afterActionBox = await documentBox(softwareAction);
  const afterSummaryBox = await documentBox(softwareSummary);

  expect(Math.abs(afterActionBox.y - beforeActionBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(afterActionBox.height - beforeActionBox.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(afterSummaryBox.y - beforeSummaryBox.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(afterSummaryBox.height - beforeSummaryBox.height)).toBeLessThanOrEqual(1);
});

async function revealLibraryControls(page) {
  const controls = page.locator("details.workspace-advanced-controls");
  await expect(controls).toBeVisible();
  if (!(await controls.evaluate(element => element.hasAttribute("open")))) {
    await controls.locator(":scope > summary").click();
  }
  await expect(controls).toHaveJSProperty("open", true);
}

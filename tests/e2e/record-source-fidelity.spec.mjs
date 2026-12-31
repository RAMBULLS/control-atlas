import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fedrampRuleExamples } from "./fedramp-evidence.mjs";
import { publishedCategories } from "../helpers/cui-evidence.mjs";
import { stigEditions } from "./stig-evidence.mjs";

import { attachPageDiagnostics, dismissOnboarding, OFFICIAL_SOURCE_ACTION, revealRecordSourceFacts, waitForAppReady } from "./support.mjs";

async function openRecord(page, route) {
  attachPageDiagnostics(page);
  await page.goto(route);
  await waitForAppReady(page);
  await dismissOnboarding(page);
  await expect(page.locator("[data-record-source-error]")).toHaveCount(0);
}

const categories = publishedCategories(JSON.parse(readFileSync(new URL("../../data/nara-cui-registry-manifest.json", import.meta.url), "utf8")));
function cuiBookmark(id) {
  const source = categories.get(id);
  if (!source) throw new Error("Missing publisher detail for " + id);
  return ["cui-policy/" + id, source.banner_marking || "Not stated",
    ...Object.values(source.alternative_banner_markings || {}),
    ...source.authorities.flatMap(item => [item.authority_citation, item.banner_marking, item.sanctions]).filter(Boolean),
  ].map(text => text.replace(/\s+/g, " ").trim());
}

// #541 bookmarks and the admitted CISA goal. A working route alone cannot
// establish that the cited condition, marking or successor survived delivery.
const publicationBookmarks = [
  ["cmmc-2/LEVEL-3", "24 requirements", "February 2021"],
  ["csf-2/DE.AE-02", "Potentially adverse events"],
  cuiBookmark("CATEGORY-AMMONIUM-NITRATE"),
  ["disa-cci/CCI-000001", "develops an access control policy"],
  ["disa-srg/V-204636", "SRG-APP-000023-AAA-000030", "Enterprise environments"],
  ["disa-stig/V-237032", "AADC-AG-000018", "SP 800-52"],
  ["dod-rai/SHIELD-SET", "Set Foundations", "statements of concern"],
  ["dod-zt/ACT-1-1-1", "Inventory User", "authoritative source"],
  ["fedramp-2026/AFC-CSO-ACK", "Acknowledge Receipt", "automatically acknowledge"],
  ["fedramp-rev5/HIGH", "High Baseline", "AC-2"],
  ["fips-199/FIPS-199-HIGH", "High Impact", "confidentiality"],
  ["fips-200/AC", "transactions and functions that authorized users are permitted to exercise"],
  ["microsoft-zt-maturity/MSZT-1-1", "Azure AD", "Synchronizing identities"],
  ["mitre-attack/T1001", "Data Obfuscation", "obfuscate command and control traffic"],
  ["mitre-attack-ics/T0800", "Activate Firmware Update Mode", "prevent expected response"],
  ["mitre-d3fend/D3-AA", "Agent Authentication", "identities of agents"],
  ["nist-800-171/3.1.13", "Withdrawn", "03.13.08"],
  ["nist-800-171-rev2/3.1.1", "Limit system access to authorized users"],
  ["nist-800-172/3.1.3E", "Withdrawn", "03.01.09E", "03.01.10E"],
  ["nist-800-37/RMF-ASSESS", "Assess", "implemented controls"],
  ["nist-800-53/AC-2", "Account Management", "Define and document"],
  ["nist-800-53a/AC-2", "Assessment Procedure", "account types allowed"],
  ["nist-800-53b/HIGH", "High Impact Baseline", "AC-2"],
  ["nist-ai-rmf/GOVERN%201.1", "regulatory requirements involving AI"],
  ["nist-critical-software/SM-1.1", "verifier impersonation-resistant", "Federal references"],
  ["nist-csf-1.1/DE.AE-1", "baseline of network operations"],
  ["nist-iot-cybersecurity/CAPABILITY-NON-TECHNICAL-MANUFACTURER-CAPABILITIES-A-DOCUMENTATIO-25CA234639", "Documentation from the Manufacturer", "Draft NIST workbooks"],
  ["nist-mobile-threats/APP-0", "Eavesdropping on Unencrypted App Traffic"],
  ["nist-ssdf/PO.1.1", "Identify and document all security requirements"],
  ["nist-zt/PRODUCT-COMPONENT-AWS-AMAZON-VPC-LATTICE-PDP-DECIDES-WHETHER-TO-GRANT-DE-F04A4DB87E", "Amazon VPC Lattice", "grant, deny, or revoke"],
  ["cisa-cpg/3.F", "Implement Multi-factor Authentication", "critical, additional layer"],
  ["nist-800-171-rev2/3.1.13", "protect the confidentiality of remote access sessions"],
  cuiBookmark("CATEGORY-CHEMICAL-TERRORISM-VULNERABILITY-INFORMATION"),
  ["nist-iot-cybersecurity/ELEMENT-TECHNICAL-CAPABILITIES-DEVICE-IDENTITY-IDENTIFIER-MANA-C6B5404EB0", "Draft NIST workbooks", "NIST SP 800-53", "IA-3", "NIST CSF 1.1", "PR.AC-1"],
];

const successors = {
  "nist-800-171/3.1.13": [["03.13.08", "3.13.8"]],
  "nist-800-172/3.1.3E": [["03.01.09E", "3.1.9E"], ["03.01.10E", "3.1.10E"]],
};

// Check a real destination in each supported publication. These are navigation
// aids. The relationship graph and the publication remain independent.
const scopedResources = {
  "cmmc-2": "portal-dod-cmmc-documentation",
  "cui-policy": "official-cui-registry",
  "disa-srg": "portal-dod-stig-srg",
  "disa-stig": "tool-disa-stig-viewer",
  "fedramp-2026": "official-fedramp-20x",
  "fedramp-rev5": "official-fedramp-marketplace",
  "mitre-attack": "dataset-mitre-attack-json",
  "mitre-d3fend": "dataset-mitre-d3fend-json",
  "nist-800-171": "community-reddit-nistcontrols",
  "nist-800-171-rev2": "community-reddit-nistcontrols",
  "nist-800-37": "service-dod-rmf-knowledge-service",
  "nist-800-53": "tool-compliance-as-code",
  "nist-800-53a": "tool-mitre-heimdall",
};
const directory = JSON.parse(readFileSync("data/commons-resource-dataset.json", "utf8")).resources;

for (const [index, [path, ...answers]] of publicationBookmarks.entries()) {
  test(`published answer survives the shared bookmark for ${path}`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewportSize(index % 2 ? { width: 1440, height: 930 } : { width: 390, height: 844 });
    await openRecord(page, "/#/record/" + path);
    const reader = page.locator(".record-template");
    await expect(reader).toBeVisible();
    await expect(reader).toHaveAttribute("data-record-content", decodeURIComponent(path).replace("/", ":"));
    const heading = reader.locator("h1");
    await expect(heading).toHaveCount(1);
    const subject = (await heading.innerText()).trim();
    expect(subject).not.toBe("");
    const breadcrumb = reader.locator(".canonical-breadcrumb");
    await expect(breadcrumb).toBeVisible();
    await expect(breadcrumb).not.toContainText("› Other ›");
    const catalog = path.split("/")[0];
    const resource = scopedResources[catalog];
    if (resource) {
      const target = directory.find(item => item.id === resource);
      const entry = reader.locator(`[data-context-resource-id="${resource}"]`);
      await expect(entry).toBeVisible();
      await expect(entry.locator('a[target="_blank"]')).toHaveAttribute("href", target.canonicalUrl);
      await expect(entry.locator('a[href^="#/resources/"]')).toHaveAttribute("href", new RegExp("^#/resources/" + resource + "[?]"));
      if (resource.startsWith("community-")) await expect(entry).toContainText("Independent community");
      if (resource === "service-dod-rmf-knowledge-service") await expect(entry).toContainText("CAC or other authorized DoD credentials");
    } else if (catalog === "mitre-attack-ics" || catalog === "fips-199") {
      await expect(reader.locator("[data-context-resource-id]")).toHaveCount(0);
    }
    const text = (await reader.innerText()).replace(/\s+/g, " ").toLowerCase();
    for (const answer of answers) expect(text.includes(answer.toLowerCase()), path + " should include " + answer).toBe(true);
    expect(text).not.toContain("[object object]");
    for (const [published, id] of successors[path] ?? []) {
      const notice = reader.locator('[data-source-field="publisher_withdrawal"]');
      await expect(notice.getByRole("link", { name: published, exact: true })).toHaveAttribute("href", `#/record/${catalog}/${id}`);
    }
    if (catalog === "nist-iot-cybersecurity") {
      const element = path.includes("/ELEMENT-");
      if (element) {
        const mappings = reader.locator('[data-source-field="publisher_mappings"]');
        await expect(mappings).not.toContainText(/nist-800-53|nist-csf-1.1/);
        await expect(mappings).toContainText("Maps to NIST SP 800-53 · IA-3");
        await expect(mappings).toContainText("Maps to NIST CSF 1.1 · PR.AC-1");
      }
      const about = reader.locator('[data-rail-section="about-this-record"]');
      await about.locator("summary").first().click();
      const prefix = "https://pages.nist.gov/IoT-Device-Cybersecurity-Requirement-Catalogs/InformativeReferences/files/DRAFT_NIST_IoT_Device_Cybersecurity_Requirements_Catalog_to_";
      const files = about.locator('a[href$=".xlsx"]');
      await expect(files).toHaveCount(2);
      await expect(files.filter({ hasText: "SP 800-53" })).toHaveAttribute("href", prefix + "800-53.xlsx");
      await expect(files.filter({ hasText: "CSF 1.1" })).toHaveAttribute("href", prefix + "Cybersecurity_Framework.xlsx");
      await expect(about).toContainText(element ? "Technical Capabilities 800-53 · D2" : "Non Technical Manufacturers · A2");
    }
    expect(await reader.locator(".record-official-name").allInnerTexts()).not.toContain(subject);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });
}

test("an unmatched draft IoT citation does not become a CSF mapping", async ({ page }) => {
  await openRecord(page, "/#/record/nist-iot-cybersecurity/SUBELEMENT-NON-TECHNICAL-MANUFACTURER-CAPABILITIES-A-DOCUMENTATIO-27A12EEA46");
  const mappings = page.locator('[data-source-field="publisher_mappings"]');
  await expect(mappings).toContainText("Maps to NIST SP 800-53 · SI-12");
  await expect(mappings).toContainText("Maps to NIST CSF 1.1 · PR.DS-1");
  const unmatched = mappings.getByRole("listitem").filter({ hasText: "PT.PT-1" });
  await expect(unmatched).toContainText("Unmatched citation");
  await expect(unmatched).toContainText("NIST CSF 1.1 · PT.PT-1");
  await expect(unmatched).not.toContainText(/Maps to|PR\.PT-1/);
  await expect(unmatched.locator("a")).toHaveCount(0);
});

const roleRecords = [
  ["atomic_record", "/#/record/csf-2/PR.AA-01"],
  ["container", "/#/record/csf-2/CATEGORY-PR.AA"],
  ["publication_document", "/#/record/dod-zt/DOC-OVERLAYS"],
  ["assessment_question", "/#/record/microsoft-zt-maturity/MSZT-1-1"],
  ["implementation_artifact", "/#/record/nist-zt/SP180035-E1B1"],
];

test("NIST IA-5 discussion links to verified controls in the same publication", async ({ page }) => {
  await openRecord(page, "/#/record/nist-800-53/IA-5");
  const discussion = page.locator('[data-source-field="discussion"]');
  for (const id of ["PL-4", "PS-6", "AC-3", "AC-6", "SC-28"]) {
    await expect(discussion.getByRole("link", { name: id, exact: true })).toHaveAttribute("href", `#/record/nist-800-53/${id}`);
  }
  await expect(discussion).not.toContainText("](#");
  const reference = discussion.getByRole("link", { name: "PL-4", exact: true });
  await reference.focus();
  await expect(reference).toBeFocused();
  await reference.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("NIST PL-4");
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("NIST IA-5");
  await expect(reference).toBeVisible();
});

test("DoD capability text reflows while retaining paragraph text and publisher identity", async ({ page }) => {
  for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await openRecord(page, "/#/record/dod-zt/CAP-1-3");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^CAP-1-3 — (?:1\.3 )?Multi-Factor Authentication/);
    const paragraph = page.locator('#section-description .source-text-blocks > p').first();
    await expect(paragraph).toHaveCSS("white-space", "normal");
    expect(await paragraph.textContent()).toContain("resources.");
    await expect(await revealRecordSourceFacts(page, "dod-zt:CAP-1-3")).toContainText("Department of Defense Chief Information Officer");
    expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBeLessThanOrEqual(viewport.width);
  }
});

test("AC-2 assessment preserves the published objective boundaries and assessment methods", async ({ page }) => {
  const catalog = JSON.parse(readFileSync("data/controls-800-53.json", "utf8"));
  const assessment = catalog.records.find((record) => record.id === "AC-2").metadata.assessment;
  await openRecord(page, "/#/record/nist-800-53a/AC-2");
  const procedure = page.locator('[data-source-field="procedure_text"]');
  await expect(procedure).toHaveCount(0);
  const objectives = page.locator('[data-source-field="assessment_objectives"]');
  await expect(objectives.getByRole("heading", { name: "Objectives" })).toBeVisible();
  await expect(objectives).toContainText(assessment.objectives[0].label);
  for (const objective of assessment.objectives) {
    await expect(objectives).toContainText(objective.label);
    await expect(objectives).toContainText(objective.prose);
  }
  for (const method of assessment.methods) {
    await expect(page.locator('[data-source-field="assessment_method_details"]')).toContainText(method.method);
  }
  await openRecord(page, "/#/record/nist-800-53/AC-2");
  await expect(page.getByRole("heading", { name: "Control Statement", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Assessment Procedure", exact: true })).toHaveCount(0);
});

test("FedRAMP records render the exact publisher bullet lists and notes", async ({ page }) => {
  const examples = fedrampRuleExamples();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const record of examples) {
      await openRecord(page, `/#/record/fedramp-2026/${record.id}`);
      const list = page.locator('[data-source-field="following_information_bullets"]');
      const bullets = record.metadata?.following_information_bullets || [];
      if (bullets.length) {
        await expect(list.locator("ul > li")).toHaveText(bullets.map(bullet => bullet.replaceAll("**", "")));
        const labels = bullets.flatMap(bullet => Array.from(bullet.matchAll(/\*\*([^*]+)\*\*/g), match => match[1]));
        await expect(list.locator("li strong")).toHaveText(labels);
      } else {
        await expect(list).toHaveCount(0);
      }
      const discussion = page.locator('[data-source-field="discussion"]');
      if (record.discussion) {
        await expect(discussion.locator("p")).toHaveText(record.discussion.split(/\n\n+/));
      } else {
        await expect(discussion).toHaveCount(0);
      }
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    }
  }
});

test("every public semantic role uses the governed universal record shell", async ({ page }) => {
  for (const [role, route] of roleRecords) {
    await openRecord(page, route);
    await expect(page.locator(`.record-template[data-page-role="${role}"]`)).toBeVisible();
    if (role === "container") {
      await expect(page.locator('[data-record-section="child-inventory"]')).toBeVisible();
    } else {
      await expect(page.locator('[data-record-section="official-text"]')).toBeVisible();
    }
    if (route.endsWith("/DOC-OVERLAYS")) {
      const registry = JSON.parse(readFileSync("data/source-registry.json", "utf8"));
      const overlay = registry.publications.find(source => source.id === "dod-zt-overlays-2024");
      const archive = overlay.metadata.source_recovery.archival_corroboration;
      expect(archive.acquisition_kind).toBe("public_archival_mirror");
      await expect(page.getByRole("link", { name: "Open archived copy (PDF)", exact: true })).toHaveAttribute("href", archive.url);
      await expect(page.getByRole("link", { name: OFFICIAL_SOURCE_ACTION })).toHaveCount(0);
    } else await expect(page.getByRole("link", { name: OFFICIAL_SOURCE_ACTION })).toHaveCount(1);
  }
});

for (const viewport of [
  { name: "mobile", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 1000 },
]) {
  test(`CSF source fields and hierarchy remain ordered at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openRecord(page, "/#/record/csf-2/PR.AA-01");
    const official = page.locator('[data-record-section="official-text"]');
    await expect(official.locator(":scope > section > h2")).toHaveText(["Outcome", "Implementation Examples", "Informative References", "CSF transition", "Submitted references"]);
    const hierarchy = page.locator('[data-record-section="publisher-hierarchy"]');
    await expect(hierarchy).toContainText("PROTECT");
    await expect(hierarchy).toContainText("Identity Management, Authentication, and Access Control");
    const collapsed = page.locator("details.record-relationship-disclosure");
    await expect(collapsed.first()).toBeAttached();
    expect(await collapsed.count()).toBeGreaterThan(0);
    for (const group of await collapsed.all()) {
      await expect(group).not.toHaveAttribute("open", "");
      expect(await group.locator("[data-record-connection-id]").count()).toBeLessThanOrEqual(5);
    }
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });
}

test("CSF category is a bounded publisher-native container", async ({ page }) => {
  await openRecord(page, "/#/record/csf-2/CATEGORY-PR.AA");
  await expect(page).toHaveURL(/#\/record\/csf-2\/CATEGORY-PR\.AA$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("PR.AA — Identity Management, Authentication, and Access Control");
  await expect(page.locator('[data-record-section="publisher-hierarchy"]')).toContainText("PROTECT");
  const inventory = page.locator('[data-record-section="child-inventory"]');
  await expect(inventory).toContainText("PR.AA-01");
  expect(await inventory.locator("li").count()).toBeGreaterThan(1);
  for (const group of await page.locator('[data-relationship-treatment="SUMMARIZE"]').all()) {
    expect(await group.locator("[data-record-connection-id]").count()).toBeLessThanOrEqual(3);
  }
});

test("ATT&CK tactic uses publisher identity without changing its stable route", async ({ page }) => {
  await openRecord(page, "/#/record/mitre-attack/TACTIC-TA0001");
  await expect(page).toHaveURL(/#\/record\/mitre-attack\/TACTIC-TA0001$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("TA0001 — Initial Access");
  await expect(page.locator('[data-record-section="child-inventory"] li').first()).toBeVisible();
});

test("DISA rule and benchmark expose native identity, release, and inventory facts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openRecord(page, "/#/record/disa-stig/V-256609");
  const facts = page.locator('[data-record-section="native-facts"]');
  for (const label of ["Finding / Vuln ID", "Rule ID", "STIG ID", "Severity"]) {
    await expect(facts.getByText(label, { exact: true })).toBeVisible();
  }
  // Primary benchmark identity/version remain visible. Secondary source facts
  // move behind the owner's requested disclosure rather than disappearing.
  const about = page.locator('[data-rail-section="about-this-record"]');
  const publication = page.locator('[data-rail-section="in-this-publication"]');
  await expect(publication.locator(".record-rail-publication-name"))
    .toHaveText("VMware vSphere 7.0 vCenter Appliance PostgreSQL Security Technical Implementation Guide");
  const version = publication.locator("dl > div").filter({ has: page.getByText("Version", { exact: true }) });
  await expect(version.locator("dt")).toBeVisible();
  await expect(version.locator("dd")).not.toBeEmpty();
  await about.locator(":scope > summary").press("Enter");
  const sourceDetails = about.locator("[data-record-source-details]");
  await expect(sourceDetails).not.toHaveAttribute("open", "");
  await sourceDetails.locator("summary").click();
  for (const label of ["Benchmark date", "Publication"]) {
    const field = sourceDetails.locator("dl > div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) });
    await expect(field.locator("dt")).toBeVisible();
    await expect(field.locator("dd")).not.toBeEmpty();
  }
  await expect(sourceDetails.getByRole("link", { name: "Open source record" })).toBeVisible();
  await expect(facts.getByText("Benchmark", { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-record-section="official-text"] > section > h2')).toHaveText(["Discussion", "Check", "Fix"]);
  await openRecord(page, "/#/record/disa-stig/BENCHMARK-VMW-VSPHERE-7-0-VCA-POSTGRESQL-STIG");
  await expect(page.locator('[data-page-role="container"]')).toBeVisible();
  await expect(page.locator('[data-record-section="native-facts"]')).toContainText("Version / release");
  await expect(page.locator('[data-record-section="native-facts"]')).toContainText("Severity distribution");
  await expect(page.locator('[data-record-section="child-inventory"] li').first()).toBeVisible();
});

test("high-risk records retain role, hierarchy, and governed relationship behavior", async ({ page }) => {
  const records = [
    ["/#/record/nist-800-53/AC-2", "atomic_record"],
    ["/#/record/mitre-attack/T1059", "atomic_record"],
    ["/#/record/mitre-attack/T1059.001", "atomic_record"],
    ["/#/record/nist-zt/SP180035-E1B1", "implementation_artifact"],
  ];
  for (const [route, role] of records) {
    await openRecord(page, route);
    await expect(page.locator(`[data-page-role="${role}"]`)).toBeVisible();
    await expect(page.locator('[data-record-section="publisher-hierarchy"]')).toBeVisible();
    expect(await page.locator('[data-relationship-treatment="PROMOTE"] [data-record-connection-id]').count()).toBeLessThanOrEqual(5);
    expect(await page.locator('[data-relationship-treatment="SUMMARIZE"] [data-record-connection-id]').count()).toBeLessThanOrEqual(3);
  }
});

test("collapsed relationship groups are keyboard-operable and bounded by default", async ({ page }) => {
  await openRecord(page, "/#/record/nist-800-53/AC-2");
  const disclosure = page.locator("details.record-relationship-disclosure").first();
  await expect(disclosure).toBeVisible();
  const summary = disclosure.locator(":scope > summary");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(disclosure).toHaveAttribute("open", "");
  await expect(disclosure.locator("[data-record-connection-id]").first()).toBeVisible();

  await openRecord(page, "/#/record/csf-2/PR.AA-01");
  await expect(page.locator('[data-relationship-treatment="ATLAS_ONLY"]')).toHaveCount(0);
  await expect(page.locator("details.record-relationship-disclosure").first()).toBeAttached();
  expect(await page.locator("details.record-relationship-disclosure").count()).toBeGreaterThan(0);
  await expect(page.locator("details.record-relationship-disclosure").first()).not.toHaveAttribute("open", "");
});

test("short record headers do not absorb the height of the desktop rail", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const [, route] of roleRecords) {
    await openRecord(page, route);
    const header = await page.locator(".record-title-block").boundingBox();
    const main = await page.locator(".record-template-main").boundingBox();
    expect(main.y - (header.y + header.height), `Excessive title-to-content gap on ${route}`).toBeLessThanOrEqual(40);
    expect(main.y).toBeGreaterThanOrEqual(header.y + header.height);
  }
});

test("a publication's raw catalog record redirects to its publication page", async ({ page }) => {
  attachPageDiagnostics(page);
  await page.goto("/#/record/csf-2/CATALOG");
  await waitForAppReady(page, { allowPartial: true });
  await dismissOnboarding(page);
  await expect(page).toHaveURL(/#\/library\/publication\/csf-2/);
  await expect(page.locator('[data-page-role="publication_document"]')).toHaveCount(0);
  // The publisher's first function is still a public container page.
  await openRecord(page, "/#/record/csf-2/FUNCTION-GV");
  await expect(page.locator('[data-page-role="container"]')).toBeVisible();
});

test("finding cleanup trims repetition without removing tags, source facts, or the utility rail", async ({ page }) => {
  test.setTimeout(180_000);
  const rule = stigEditions("Windows_Server_2019_STIG").flatMap(edition => edition.rules).find(row => row.id === "V-205646");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/library?q=V-205646");
  await waitForAppReady(page);
  await dismissOnboarding(page);
  const result = page.locator('[data-record-id="disa-stig:V-205646"]');
  await expect(result).toBeVisible();
  if (rule.retained) await expect(result).toContainText("Historical ·");
  else await expect(result).not.toContainText("Historical ·");
  for (const width of [320, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width < 900 ? 844 : 1000 });
    // A new document resets disclosure state even for repeated same-hash URLs.
    await page.goto("about:blank");
    await openRecord(page, "/#/record/disa-stig/V-205646");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("V-205646");
    await expect(page.locator(".record-official-name")).toHaveText(rule.title);
    const retained = page.locator("[data-retained-edition]");
    await expect(retained).toHaveCount(rule.retained ? 1 : 0);
    if (rule.retained) {
      await expect(retained).toContainText("Historical ·");
      await expect(retained).not.toContainText(/unknown/i);
      await expect(page.locator(".record-template-sidebar")).not.toContainText("Current status unknown");
    }
    const crumbs = (await page.locator('[data-canonical-breadcrumb] > :not([aria-hidden="true"]):not(.visually-hidden)').allTextContents()).map(text => text.trim());
    expect(crumbs).toHaveLength(3);
    expect((await page.locator("[data-canonical-breadcrumb]").getAttribute("data-canonical-breadcrumb")).split(" › ")).toHaveLength(4);
    expect(crumbs[0]).toBe("Implementation");
    expect(crumbs[1]).toBe("DISA");
    expect(crumbs[2]).toMatch(/Windows Server 2019.*STIG/);
    await expect(page.locator("[data-canonical-breadcrumb] [aria-current=page]")).toHaveText("V-205646");
    await expect(page.locator("[data-canonical-breadcrumb] [aria-current=page]")).toHaveClass(/visually-hidden/);
    await expect(page.locator(".record-discovery-tag__label")).toHaveText([
      "DISA", "STIG", "Microsoft", "Microsoft Windows", "Server", "Operating system",
    ]);
    await expect(page.locator("[data-record-source-identity]")).toHaveCount(0);
    await expect(page.locator('[data-record-section="official-text"] > section > h2')).toHaveText(["Discussion", "Check", "Fix"]);
    await expect(page.locator('[data-record-section="related-records"]')).toContainText("CCI-000185");
    await expect(page.locator(".record-template-sidebar > details[data-rail-section]")).toHaveCount(3);
    await expect(page.locator(".ca-record-report")).toBeVisible();

    const about = page.locator('[data-rail-section="about-this-record"]');
    await expect(about).not.toHaveAttribute("open", "");
    await about.locator(":scope > summary").click();
    await expect(about.locator(".record-source-facts dt")).toHaveText([
      "Record type", "Publisher", "Source last checked",
    ]);
    const publication = page.locator('[data-rail-section="in-this-publication"]');
    if (width <= 768) await publication.locator(":scope > summary").press("Enter");
    await expect(publication.locator(".record-rail-publication-name"))
      .toHaveText(rule.name);
    await expect(publication.locator("dd").first()).toHaveText(rule.version);
    if (rule.retained) await expect(publication.locator("dd").last()).toHaveText("Historical");
    await expect(publication.locator("dt")).toHaveText(["Version", "Status"]);
    const details = about.locator("[data-record-source-details]");
    await expect(details).not.toHaveAttribute("open", "");
    await expect(details.locator("dl")).toBeHidden();
    await details.locator(":scope > summary").focus();
    await page.keyboard.press("Enter");
    await expect(details).toHaveAttribute("open", "");
    const file = details.locator("dt").filter({ hasText: "DISA package" });
    await expect(details.locator("dt")).toHaveText(["Benchmark date", "Publication",
      ...(rule.retained ? ["DISA inventory checked"] : []), ...(await file.count() ? ["DISA package"] : [])]);
    if (rule.retained && /Sunset/.test(await retained.innerText())) {
      await expect(file.locator("..").locator("dd")).toContainText(/\.zip · File-\d+/);
    }
    // Issue #279: benchmark_status_date renders as a plain date, not raw ISO.
    await expect(details.locator("dd").first()).toHaveText(/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);
    await expect(details.locator("dt").filter({ hasText: /^Publication$/ }).locator("..").locator("dd")).toHaveText("DISA Public STIG Library");
    await expect(details.getByRole("link", { name: "Open source record" })).toHaveAttribute("href", /sources\?source=/);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
  await page.getByRole("link", { name: "Open source record" }).click();
  await waitForAppReady(page);
  await expect(page).toHaveURL(/sources\?source=/);
});

test("compact finding identity generalizes to SRGs without changing other record roles", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openRecord(page, "/#/record/disa-srg/V-202013");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("V-202013");
  await expect(page.locator('[data-source-field="description"]')).not.toBeEmpty();
  await openRecord(page, "/#/record/nist-800-53/AC-2");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("NIST AC-2");
});


test("CA-04.3 CCI-000185 preserves four edition-specific references and distinguishes assessment from control destinations", { tag: "@cross-browser" }, async ({ page }) => {
  const catalog = JSON.parse(readFileSync("data/ccis.json", "utf8"));
  const record = catalog.records.find(record => record.id === "CCI-000185");
  expect(record.references.map(reference => [reference.title, reference.version, reference.index])).toEqual([
    ["NIST SP 800-53", "3", "IA-5 (2)"],
    ["NIST SP 800-53A", "1", "IA-5 (2).1"],
    ["NIST SP 800-53 Revision 4", "4", "IA-5 (2) (a)"],
    ["NIST SP 800-53 Revision 5", "5", "IA-5 (2) (b) (1)"],
  ]);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await openRecord(page, "/#/record/disa-cci/CCI-000185");
    const references = page.locator('[data-source-field="references"]');
    await expect(references.getByRole("heading", { name: "Publisher References", exact: true })).toBeVisible();
    const entries = references.getByRole("listitem");
    await expect(entries).toHaveCount(4);
    for (const [index, reference] of record.references.entries()) {
      const entry = entries.nth(index);
      await expect(entry).toContainText(reference.title);
      await expect(entry).toContainText(reference.index);
      await expect(entry).toContainText(new RegExp("(?:Version|Revision|Rev\\.?)\\s*" + reference.version, "i"));
      await expect(entry).toContainText(reference.title.includes("53A") ? /assessment (?:procedure|objective)/i : /control requirement/i);
      const destination = reference.version === "5" ? entry.locator('a[href="#/record/nist-800-53/IA-5.2"]') : entry.getByRole("link");
      await expect(destination).toHaveCount(1);
      if (reference.version === "5") {
        // The cited clause belongs to this retained enhancement; it is not a new equivalence.
        await expect(destination).toHaveAttribute("href", "#/record/nist-800-53/IA-5.2");
        await expect(entry).toContainText("IA-5 (2) (b) (1)");
      } else {
        // Older source editions are not silently replaced by a current control or procedure.
        await expect(entry).toContainText(/edition.*not.*(?:Atlas|retained|imported)|not.*(?:retained|imported)/i);
        await expect(destination).toHaveAccessibleName(new RegExp(reference.title, "i"));
        const editions = ["https://csrc.nist.gov/pubs/sp/800/53/r3/upd3/final", "https://csrc.nist.gov/pubs/sp/800/53/a/r1/final", "https://csrc.nist.gov/pubs/sp/800/53/r4/upd3/final"];
        await expect(destination).toHaveAttribute("href", editions[index]);
        await expect(entry).toContainText(/NIST marks this edition withdrawn/);
        await expect(destination).not.toHaveAttribute("href", /PubsSPs\.html|#\/record\/nist-800-53a?\//i);
      }
    }
    await expect(references).not.toContainText(/equivalent to|satisfies this CCI|implements this CCI/i);
    const current = entries.nth(3).getByRole("link");
    await current.focus();
    await expect(current).toBeFocused();
    await current.press("Enter");
    await expect(page).toHaveURL(/#\/record\/nist-800-53\/IA-5\.2$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("IA-5.2");
    await expect(page.getByRole("heading", { name: "Control Statement", exact: true })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#\/record\/disa-cci\/CCI-000185$/);
    await expect(entries).toHaveCount(4);
    await expect(current).toBeFocused();
    await expect(current).toBeInViewport();
    await expect(entries.nth(3)).toContainText("IA-5 (2) (b) (1)");
    expect(await page.locator("html").evaluate(root => root.scrollWidth - root.clientWidth)).toBeLessThanOrEqual(1);
  }
});

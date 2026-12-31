import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildLibrarySearch } from "../scripts/build-framework-data.mjs";
import { RETIRED_RECORD_TYPES } from "../src/shared/record-acceptance.mjs";
import { NON_RECORD_NODE_TYPES } from "../src/shared/record-presentation.mjs";

import {
  SITE_COPY,
  FIRST_PAINT_ROUTE_COPY,
  PROHIBITED_PRIMARY_SURFACE_PATTERNS,
  UI_COPY_CONTRACT,
  formatRecordCount,
  formatConnectionCount,
  formatRecordTypeLabel,
} from "../src/shared/site-copy.mjs";
import { provenanceDescriptionMap } from "../src/content/copy.mjs";
import { findProhibitedCopy } from "../tools/lib/public-copy-scan.mjs";

const read = (path) => readFileSync(path, "utf8");
const PUBLIC_COPY_FILES = [
  "src/shared/home-content.mjs",
  "src/shared/disclaimer.mjs",
  "src/app/help-data.mjs",
  "src/app/learn-content.mjs",
  "src/app/start-here-compatibility.mjs",
  "src/app/template-engine.mjs",
  "src/index.html",
  "src/main.tsx",
  "src/public/progressive-shell.js",
  "src/ui/components/SearchOverlay.tsx",
  "src/ui/components/SiteFooter.tsx",
  "src/ui/App.tsx",
  "src/ui/components/atlas-territory/JourneyPanels.tsx",
  "src/ui/components/atlas-territory/ConnectionList.tsx",
  "src/ui/lib/atlasJourneys.ts",
  "src/ui/pages/AboutPage.tsx",
  "src/ui/pages/AtlasTerritoryPage.tsx",
  "src/ui/pages/CatalogDetailPage.tsx",
  "src/ui/pages/CommonsDetailPage.tsx",
  "src/ui/pages/CommonsPage.tsx",
  "src/ui/pages/ComparePage.tsx",
  "src/ui/pages/ExplorePage.tsx",
  "src/ui/pages/HomePage.tsx",
  "src/ui/pages/ObjectDetailPage.tsx",
  "src/ui/pages/PlaybooksPage.tsx",
  "src/ui/pages/SourcesPage.tsx",
  "src/ui/pages/TemplatesPage.tsx",
  // The trust layer writes the most process-flavoured copy in the product —
  // freshness, limitations, lifecycle, coverage notes — and none of it was
  // covered here while it was being written (#284).
  "src/ui/components/PublicationOverview.tsx",
  "src/ui/components/PublicationTrust.tsx",
  "src/ui/lib/publicationIdentity.ts",
  "src/ui/lib/publicationActions.ts",
  "src/ui/lib/sourceRegister.ts",
  "src/ui/lib/sourcePresentation.ts",
  // Registry notes are authored here and rendered verbatim on publication
  // pages, so they are product copy even though they live in a build script.
  "scripts/migrate-source-truth-profiles.mjs",
  "src/ui/lib/buildRouteState.ts",
  "src/ui/lib/catalogProfiles.ts",
  "src/ui/lib/pagePrimitives.tsx",
  "src/ui/lib/recordPrimitives.tsx",
  "src/ui/lib/recordTitle.ts",
  "src/shared/product-identity.ts",
  "data/curated/authority-spine.json",
];

test("site copy keeps every approved anchor exact", () => {
  assert.equal(SITE_COPY.home.headline, "Find security controls and guidance.");
  assert.equal(SITE_COPY.home.definition, "Understand what applies, what it means, and what to do next.");
  assert.equal(SITE_COPY.product.searchPlaceholder, "Search by ID, title or technology");
  assert.equal(SITE_COPY.product.definition, "Control Atlas is a public research tool for federal cybersecurity requirements, controls, techniques, and guidance.");
  assert.equal(SITE_COPY.product.boundary, "Use Control Atlas for research, not compliance or authorization decisions.");
  // Home (#283), owner-approved copy.
  assert.equal(
    SITE_COPY.home.lead,
    "Search controls, STIGs, and guidance. Follow their connections back to the source.",
  );
  assert.equal(SITE_COPY.home.searchPlaceholder, "Topic, title, or ID");
  assert.equal(SITE_COPY.home.atlas.heading, "See how federal cybersecurity fits together.");
  assert.equal(SITE_COPY.home.atlas.topicsLabel, "Atlas topics");
  assert.equal(SITE_COPY.home.start, undefined);
  assert.deepEqual(
    SITE_COPY.home.tools.map(({ label, description, action }) => [label, description, action]),
    [
      ["Compare", "Follow published crosswalks between frameworks and controls.", "Compare frameworks"],
      ["Templates", "Working files for RMF, authorization, assessment, and DoD cyber work.", "Find a template"],
      ["Resources", "Tools, training, references, and guidance worth keeping close.", "Browse resources"],
    ],
  );
  assert.equal(SITE_COPY.home.library.lead, "Find controls, baselines, assessment procedures, STIGs, threats, and more.");
});

test("third-party federal-use provenance is described without changing its publisher", () => {
  assert.equal(
    provenanceDescriptionMap.federal_utilized,
    "Used in federal work but not published by a federal agency.",
  );
});

test("product-authored route copy excludes banned metaphor, process narration and generated guidance", () => {
  // Authored strings only. A raw file scan reported a parameter named
  // `quarantine` and a `normalized` variable as public copy, and a check that
  // cries wolf is a check people delete.
  const violations = findProhibitedCopy(PUBLIC_COPY_FILES, PROHIBITED_PRIMARY_SURFACE_PATTERNS, read);
  assert.deepEqual(
    violations,
    [],
    `Prohibited public copy:\n${violations.map((v) => `  ${v.file}:${v.line}  ${v.pattern}\n    "${v.text}"`).join("\n")}`,
  );
});

test("interface narration is caught, while ordinary verbs with a concrete object are not", () => {
  // The rule is "describe the job, the subject and the payoff, not the
  // interface". The phrase list must catch the phrasing, never the verb.
  const matches = (text) => PROHIBITED_PRIMARY_SURFACE_PATTERNS.some((pattern) => pattern.test(text));
  for (const narration of [
    "Explore by what you’re working on.",
    "Start with what you're working on",
    "Start with what you came to find.",
    "Grouped by what each document is, who issues it, or what you're trying to get done.",
    "Ways to work",
    "This page lets you compare frameworks.",
    "This section shows recent changes.",
    "Use this map to find a publication.",
    "Records grouped by the question they answer.",
    "Control Atlas accepted 31 new records from DISA.",
  ]) {
    assert.ok(matches(narration), `expected interface narration to be caught: "${narration}"`);
  }
  for (const concrete of [
    "Explore the Atlas.",
    "Browse controls and requirements.",
    "Browse the Library",
    "Start guided setup",
    "Use Control Atlas for research, not compliance or authorization decisions.",
    "See how federal cybersecurity fits together.",
    "Follow published crosswalks between frameworks and controls.",
    "Open the official source.",
    "Grouped by Control Atlas for navigation. Not a publisher mapping.",
  ]) {
    assert.ok(!matches(concrete), `ordinary practitioner copy must stay legal: "${concrete}"`);
  }
});

test("product-authored Resource collection summaries stay short and task-focused", () => {
  const dataset = JSON.parse(read("data/commons-resource-dataset.json"));
  for (const collection of dataset.collections) {
    assert.match(collection.summary, /^(?:Find|Check)\b/);
    assert.ok(
      collection.summary.trim().split(/\s+/).length <= 12,
      `${collection.id} summary is longer than one useful task sentence`,
    );
    assert.doesNotMatch(collection.summary, /(?:,[^,]+){2,}/);
  }
});

test("record page is contract-driven and contains no generic source or advice fallback", () => {
  const recordPage = read("src/ui/pages/ObjectDetailPage.tsx");
  assert.match(recordPage, /recordPresentationContract/);
  // The official-source action label now resolves through one shared module so
  // a download is never labelled "View". The record page must route through it
  // rather than hardcoding a label of its own.
  assert.match(recordPage, /officialSourceActionLabel/);
  assert.doesNotMatch(recordPage, /"View official source"/);
  assert.match(read("src/ui/lib/officialSource.ts"), /View official source/);
  assert.match(recordPage, /See connections/);
  assert.match(recordPage, /About (?:this|This) [rR]ecord/);
  assert.doesNotMatch(recordPage, />Official text</i);
  assert.doesNotMatch(recordPage, /What this is|What you need to do|How to satisfy it/i);
});

test("generation excludes structural scaffolding from public records", () => {
  const types = [...new Set([...NON_RECORD_NODE_TYPES, ...RETIRED_RECORD_TYPES])];
  const nodes = types.map(node_type => ({ id: "sample:" + node_type, node_type, metadata: { catalog_id: "sample" } }));
  nodes.push({ id: "sample:AC-2", node_type: "control", metadata: { catalog_id: "sample" } });
  const search = buildLibrarySearch({ nodes, edges: [], sources: [] });
  assert.deepEqual(search.documents.map(document => document.id), ["sample:AC-2"]);
  assert.deepEqual(search.facets.objectTypes, ["control"]);
  assert.deepEqual(search.browse_counts.object_types, { control: 1 });
});

test("Home has one centralized React and first-paint copy source", () => {
  assert.match(read("src/ui/pages/HomePage.tsx"), /HOME_CONTENT/);
  assert.match(read("vite.config.ts"), /HOME_CONTENT/);
  assert.doesNotMatch(read("src/ui/pages/HomePage.tsx"), /Make federal cybersecurity make sense/);
  assert.doesNotMatch(read("vite.config.ts"), /Make federal cybersecurity make sense/);
});

test("FIRST_PAINT_ROUTE_COPY omits duplicate eyebrows that match the title", () => {
  for (const [routeKey, routeCopy] of Object.entries(FIRST_PAINT_ROUTE_COPY)) {
    if (routeCopy.eyebrow) {
      assert.notEqual(
        routeCopy.eyebrow.trim().toLowerCase(),
        routeCopy.title.trim().toLowerCase(),
        `Route ${routeKey} has eyebrow "${routeCopy.eyebrow}" matching title "${routeCopy.title}"`,
      );
    }
  }
});

test("UI copy contract formatters provide clean human-readable record types and formatted counts", () => {
  assert.equal(formatRecordTypeLabel("control"), "Control");
  assert.equal(formatRecordTypeLabel("disa-cci", "cci"), "CCI");
  assert.equal(formatRecordTypeLabel("csf-2", "csf-subcategory"), "CSF Subcategory");
  assert.equal(formatRecordTypeLabel("nist-ssdf", "ssdf-task"), "SSDF Task");
  assert.equal(formatRecordTypeLabel("stig_rule"), "STIG Rule");
  assert.equal(formatRecordTypeLabel("control_enhancement"), "Control Enhancement");

  assert.equal(formatRecordCount(1), "1 record");
  assert.equal(formatRecordCount(324), "324 records");

  assert.equal(formatConnectionCount(1), "1 published connection");
  assert.equal(formatConnectionCount(156, 8), "156 published connections across 8 groups");
});

test("UI copy contract state messages and action labels are non-empty and task-first", () => {
  for (const [key, action] of Object.entries(UI_COPY_CONTRACT.actions)) {
    assert.ok(typeof action === "string" && action.length > 0, `Action ${key} is empty`);
    assert.doesNotMatch(action, /[\u00c2\u00c3]|\u00e2\u20ac/);
  }
  for (const [key, message] of Object.entries(UI_COPY_CONTRACT.stateMessages)) {
    assert.ok(typeof message === "string" && message.length > 0, `State message ${key} is empty`);
    assert.doesNotMatch(message, /[\u00c2\u00c3]|\u00e2\u20ac/);
  }
});


test('federal program provenance covers requirements without claiming every record is a baseline', () => {
  assert.match(provenanceDescriptionMap.federal_program, /requirement/);
  assert.match(provenanceDescriptionMap.federal_program, /baseline/);
  assert.match(provenanceDescriptionMap.federal_program, /overlay/);
  assert.doesNotMatch(provenanceDescriptionMap.federal_program, /^A baseline or overlay/);
});

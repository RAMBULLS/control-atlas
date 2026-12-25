import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const compareHelpers = readFileSync("src/ui/lib/compareHelpers.tsx", "utf8");
const tokens = [
  readFileSync("node_modules/orbital-archive-no-01/tokens/dist/tokens.css", "utf8"),
  readFileSync("styles/tokens.css", "utf8"),
].join("\n");
const baseCss = readFileSync("styles/base.css", "utf8");
const componentsCss = readFileSync("styles/components.css", "utf8");
const surfacesCss = readFileSync("styles/surfaces.css", "utf8");
const buttonComponent = readFileSync(
  "src/ui/components/lsm/Button.tsx",
  "utf8",
);
const provenanceBadge = readFileSync(
  "src/ui/components/ProvenanceBadge.tsx",
  "utf8",
);
const accessibleTerm = readFileSync(
  "src/ui/components/AccessibleTerm.tsx",
  "utf8",
);

test("acronyms expose their meaning on hover, focus, and tap without changing the visible identity", () => {
  assert.match(accessibleTerm, /<abbr/);
  assert.match(accessibleTerm, /title=\{props\.explanation\}/);
  assert.match(accessibleTerm, /data-tooltip=\{props\.explanation\}/);
  assert.match(accessibleTerm, /tabIndex=\{0\}/);
  assert.doesNotMatch(accessibleTerm, /aria-label=\{props\.explanation\}/);
});

test("provenance badges always render text labels alongside tone classes", () => {
  const provenanceTerm = readFileSync(
    "src/ui/components/ProvenanceTerm.tsx",
    "utf8",
  );
  assert.match(compareHelpers, /function PublicationStatusBadge/);
  assert.match(compareHelpers, /Candidate mapping/);
  assert.match(compareHelpers, /Published mapping/);
  assert.match(compareHelpers, /function ProvenanceBadge/);
  assert.match(compareHelpers, /ProvenanceTerm/);
  assert.match(provenanceBadge, /entry\.label/);
  assert.match(provenanceTerm, /displayNameFor\("provenance_class"/);
});

test("provenance tokens stay distinct from Orbital action and status meanings", () => {
  // 2026-08-03: this used to pin --ca-prov-fedramp to --lsm-dust. That value
  // was one way to satisfy the rule this test is named for, but it also meant
  // DISA, FedRAMP and community all rendered colourless, which the owner
  // rejected. Enforce the rule itself: a publisher hue may never reuse an
  // action (teal) or status (rust/fault) token.
  for (const publisher of ["disa", "fedramp", "community", "mitre"]) {
    const value = tokens.match(
      new RegExp(
        `--ca-prov-${publisher}:\\s*var\\((--lsm-[a-z-]+)\\)`,
        "i",
      ),
    );
    assert.ok(value, `--ca-prov-${publisher} must be defined`);
    assert.ok(
      !["--lsm-teal", "--lsm-rust", "--lsm-fault"].includes(value[1]),
      `--ca-prov-${publisher} reuses the action/status token ${value[1]}`,
    );
  }
  assert.match(tokens, /--ca-accent:\s*var\(--lsm-teal\)/i);
  assert.match(tokens, /--ca-primary:\s*var\(--ca-accent\)/i);
  assert.match(tokens, /--ca-warning:\s*var\(--lsm-rust\)/i);
  assert.match(tokens, /--ca-danger:\s*var\(--lsm-fault\)/i);
  assert.doesNotMatch(tokens, /(?:7c3aed|d8b4fe|6366f1)/i);
});

test("relationship graph surfaces include accessible table fallback and provenance legend", () => {
  const explorer = readFileSync(
    "src/ui/components/RelationshipExplorer.tsx",
    "utf8",
  );
  const table = readFileSync(
    "src/ui/components/RelationshipGraphTable.tsx",
    "utf8",
  );
  assert.match(explorer, /Explore/);
  assert.match(explorer, /role="tablist"/);
  assert.match(explorer, /Map legend/);
  assert.match(table, /aria-label="Relationship table"/);
  assert.match(table, /ProvenanceBadge/);
  assert.match(table, /paginateRows\(rows, String\(page\), 50\)/);
  assert.match(table, /ListPagination label="Connection pages"/);
  assert.match(table, /total=\{rows\.length\}/);
  const pagination = readFileSync("src/ui/components/ListPagination.tsx", "utf8");
  assert.match(pagination, /<nav aria-label=\{props\.label\}/);
  assert.match(pagination, /role="status"/);
  assert.match(pagination, /Previous page/);
  assert.match(pagination, /Next page/);
  assert.match(pagination, /Last page/);
});

test("compare view state and provenance term support accessible descriptions", () => {
  const viewState = readFileSync("src/ui/lib/viewState.ts", "utf8");
  const provenanceTerm = readFileSync(
    "src/ui/components/ProvenanceTerm.tsx",
    "utf8",
  );
  assert.match(viewState, /compareView/);
  assert.match(provenanceTerm, /aria-describedby/);
  assert.match(provenanceTerm, /visually-hidden/);
});

test("full PRD provenance color tokens are defined", () => {
  for (const token of [
    "--ca-prov-official",
    "--ca-prov-dod",
    "--ca-prov-nist",
    "--ca-prov-disa",
    "--ca-prov-fedramp",
    "--ca-prov-mitre",
    "--ca-prov-community",
    "--ca-prov-inferred",
    "--ca-prov-deprecated",
  ]) {
    assert.match(tokens, new RegExp(`${token}:`));
  }
});

test("reduced motion preferences disable transitions and animations", () => {
  assert.match(baseCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(baseCss, /animation-duration: 0\.01ms !important/);
  assert.match(baseCss, /transition-duration: 0\.01ms !important/);
});

test("hash router shim redirects legacy view query params", () => {
  const hashRoutes = readFileSync("src/ui/lib/hashRoutes.ts", "utf8");
  assert.match(hashRoutes, /applyLegacyQueryRedirect/);
  assert.match(hashRoutes, /serializeHashLocation/);
});

function hexToRgb(hex) {
  const normalized = hex.replace("#", "");
  return [0, 2, 4].map((offset) =>
    Number.parseInt(normalized.slice(offset, offset + 2), 16),
  );
}

function relativeLuminance(hex) {
  const channels = hexToRgb(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4;
  });
  return (
    0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
  );
}

function contrastRatio(foreground, background) {
  const values = [
    relativeLuminance(foreground),
    relativeLuminance(background),
  ].sort((left, right) => right - left);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function mixHex(foreground, background, foregroundWeight) {
  const mixed = hexToRgb(foreground).map((channel, index) =>
    Math.round(
      channel * foregroundWeight
      + hexToRgb(background)[index] * (1 - foregroundWeight),
    ),
  );
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function tokenValue(name, seen = new Set()) {
  assert.ok(!seen.has(name), `Circular token reference at ${name}`);
  seen.add(name);
  const valueMatch = tokens.match(
    new RegExp(`${name}:\\s*([^;]+);`, "i"),
  );
  assert.ok(valueMatch, `Missing ${name}`);
  const value = valueMatch[1].trim();
  const hexMatch = value.match(/^#[0-9a-f]{6}$/i);
  if (hexMatch) return hexMatch[0];
  const aliasMatch = value.match(/^var\((--[a-z0-9-]+)\)$/i);
  assert.ok(aliasMatch, `${name} must resolve to a solid color token`);
  return tokenValue(aliasMatch[1], seen);
}

test("primary actions use one authored AA contrast pair", () => {
  assert.ok(
    contrastRatio(
      tokenValue("--ca-on-primary"),
      tokenValue("--ca-action-primary"),
    ) >= 4.5,
    "Primary action text must meet 4.5:1",
  );
  assert.ok(
    contrastRatio(
      tokenValue("--ca-on-primary"),
      tokenValue("--ca-action-primary-hover"),
    ) >= 4.5,
    "Primary action hover text must meet 4.5:1",
  );
  assert.match(buttonComponent, /primary:\s*"ca-button-primary"/);
  assert.match(
    componentsCss,
    /\.ca-button-primary\s*\{[^}]*background:\s*var\(--ca-action-primary\)[^}]*color:\s*var\(--ca-on-primary\)/s,
  );
});

test("textual accent stays distinct from decorative teal and clears Resources hover contrast", () => {
  assert.equal(tokenValue("--ca-accent").toLowerCase(), "#5ca3a6");
  assert.equal(tokenValue("--ca-accent-text"), tokenValue("--lsm-teal-text"));
  assert.notEqual(tokenValue("--ca-accent-text"), tokenValue("--ca-accent"));

  const resourceHoverSurface = mixHex(
    tokenValue("--ca-type-portal"),
    tokenValue("--ca-surface-raised"),
    0.05,
  );
  assert.equal(resourceHoverSurface, "#384c56");
  assert.ok(
    contrastRatio(tokenValue("--ca-accent-text"), resourceHoverSurface) >= 4.5,
    "Textual accent must meet 4.5:1 on the Resources hover surface",
  );
  // Library/Resources rules load with those pages, not the shared entry (issue 411).
  assert.match(
    readFileSync("styles/library-workspace.css", "utf8"),
    /\.workspace-result-row:hover h3,[\s\S]*?\.workspace-result-row:focus-within h3\s*\{[^}]*color:\s*var\(--ca-accent-text\)/,
  );
});

test("secondary text and provenance badge text meet WCAG AA contrast", () => {
  const surface = tokenValue("--ca-surface");
  assert.ok(
    contrastRatio(tokenValue("--ca-text-subtle"), surface) >= 4.5,
    "Secondary text must meet 4.5:1 on cards",
  );

  for (const token of [
    "--ca-prov-official-text",
    "--ca-prov-dod-text",
    "--ca-prov-nist-text",
    "--ca-prov-disa-text",
    "--ca-prov-fedramp-text",
    "--ca-prov-mitre-text",
    "--ca-prov-community-text",
    "--ca-prov-inferred-text",
    "--ca-prov-deprecated-text",
    "--ca-prov-active-text",
  ]) {
    assert.ok(
      contrastRatio(tokenValue(token), surface) >= 4.5,
      `${token} must meet 4.5:1 on cards`,
    );
    assert.match(componentsCss, new RegExp(`color:\\s*var\\(${token}\\)`));
  }
});

test("search and glossary dialogs expose accessible control names", () => {
  const searchOverlay = readFileSync(
    "src/ui/components/SearchOverlay.tsx",
    "utf8",
  );
  const glossaryDrawer = readFileSync(
    "src/ui/components/GlossaryDrawer.tsx",
    "utf8",
  );
  assert.match(searchOverlay, /aria-label="Search Control Atlas"/);
  assert.match(glossaryDrawer, /aria-label="Close glossary"/);
  assert.match(glossaryDrawer, /<Dialog\.Title>Glossary<\/Dialog\.Title>/);
  assert.match(glossaryDrawer, /htmlFor="glossary-search"/);
  assert.match(glossaryDrawer, /id="glossary-search"/);
});

test("Template B Home exposes one search, governed destinations, and labelled governed-tag navigation", () => {
  const homePage = readFileSync("src/ui/pages/HomePage.tsx", "utf8");
  // #540 keeps accessible native search and replaces the retired card band.
  assert.match(homePage, /aria-labelledby="home-title"/);
  assert.match(homePage, /<form\s+className="home-search"\s+role="search"\s+aria-label="Search the Library"/);
  assert.match(homePage, /<button type="submit">Search/);
  assert.match(homePage, /aria-label="Search Control Atlas"[^>]*type="search"/);
  assert.match(homePage, /Search Control Atlas/);
  assert.match(homePage, /HOME_SURFACE\.map\.areas\.map/);
  assert.match(homePage, /role="button"\s+tabIndex=\{0\}/);
  assert.match(homePage, /aria-label=\{`Select \$\{homeAreaLabel\(item\.name\.lines\)/);
  assert.match(homePage, /HOME_SURFACE\.topics\.map/);
  assert.match(homePage, /aria-label="Atlas topics"/);
  assert.match(homePage, /data-route-return-focus/);
  assert.match(homePage, /event\.key === "Enter" \|\| event\.key === " "/);
  assert.doesNotMatch(homePage, /data-record-count|tag-count-scale|More records, bigger tag/);
  assert.equal((homePage.match(/onOpenSearch/g) || []).length >= 2, true);
  assert.doesNotMatch(homePage, /home-ecosystem-authorities|home-start-here/);
  assert.doesNotMatch(homePage, /home-tools|home-metrics/);
  assert.doesNotMatch(homePage, /Choose a starting point/);
});

test("high-density task surfaces expose bounded results and name complete download actions", () => {
  const comparePage = readFileSync("src/ui/pages/ComparePage.tsx", "utf8");
  const templatesPage = readFileSync("src/ui/pages/TemplatesPage.tsx", "utf8");
  assert.match(comparePage, /data-continuous-results/);
  assert.match(comparePage, /Search results by ID or title/);
  assert.match(comparePage, /Evidence for \{targets\.length\.toLocaleString\(\)\} mapping/);
  assert.match(comparePage, /Mapping result pages/);
  assert.match(comparePage, /Previous page/);
  assert.match(comparePage, /Next page/);
  assert.match(comparePage, /Counts and exports cover all/);
  assert.match(templatesPage, /Download \$\{selectedTemplate\.display_name\}/);
  assert.match(templatesPage, /template-essential-options/);
});

test("Compare modes are accessible tabs and About is a navigable article", () => {
  const comparePage = readFileSync("src/ui/pages/ComparePage.tsx", "utf8");
  const aboutPage = readFileSync("src/ui/pages/AboutPage.tsx", "utf8");
  const primitives = readFileSync("src/ui/lib/pagePrimitives.tsx", "utf8");

  const modeTabs = readFileSync("src/ui/components/CompareModeTabs.tsx", "utf8");
  assert.match(comparePage, /<CompareModeTabs\b/);
  assert.match(modeTabs, /aria-label="Comparison mode"[^\n]+role="tablist"/);
  assert.match(modeTabs, /aria-selected=\{mode === entry\.id\}/);
  assert.match(modeTabs, /aria-describedby=\{outcomeId\}/);
  assert.match(modeTabs, /role="tab"/);
  assert.doesNotMatch(comparePage, /className="intent-card intent-card-button"/);
  assert.match(aboutPage, /<article className="learn-article">/);
  assert.match(aboutPage, /<h2>\{ABOUT_SECTIONS\.purpose\.label\}<\/h2>/);
  assert.match(aboutPage, /<h2>\{ABOUT_SECTIONS\.project\.label\}<\/h2>/);
  assert.match(aboutPage, /aria-label="On this page"/);
  assert.match(aboutPage, /PageJumpNav ariaLabel="Jump to About section"/);
  assert.match(primitives, /aria-labelledby=\{props\.headingLevel \? titleId : undefined\}/);
  assert.match(primitives, /aria-label=\{props\.headingLevel \? undefined : props\.title\}/);
});

test("Templates exposes Tasks, Templates, and Resources without an interstitial", () => {
  const buildPage = readFileSync("src/ui/pages/TemplatesPage.tsx", "utf8");
  const buildState = readFileSync("src/ui/lib/buildRouteState.ts", "utf8");
  const viewState = readFileSync("src/ui/lib/viewState.ts", "utf8");
  // The three lanes stay reachable from every Templates state, but as a local
  // nav rather than a landing page whose cards led back to this same page.
  assert.match(buildPage, /<BuildLocalNav/);
  assert.doesNotMatch(buildPage, /className="build-lane-grid"/);
  assert.match(buildState, /label: "Tasks"/);
  assert.match(buildState, /label: "Templates"/);
  assert.match(buildState, /label: "Resources"/);
  // /build lands on the document browser, so no "overview" state remains.
  assert.doesNotMatch(viewState, /"overview"/);
  assert.doesNotMatch(buildPage, /Choose a task first/);
});

test("compact icon and chip controls retain 44 pixel touch targets", () => {
  const block = surfacesCss.match(/\.icon-button,\s*\.chip\s*\{([^}]*)\}/);
  assert.ok(block, "Missing shared icon and chip control rule");
  assert.match(block[1], /min-height:\s*44px;/);
  assert.match(block[1], /min-width:\s*44px;/);

  // Each Home Library row is one link spanning its question, name, description and count.
  const homeLibraryItem = surfacesCss.match(/\.home-entry \.home-library__list \.home-library__item\s*\{([^}]*)\}/);
  assert.ok(homeLibraryItem, "Missing Home Library row link rule");
  assert.match(homeLibraryItem[1], /display:\s*grid;/);
  assert.match(homeLibraryItem[1], /padding:\s*var\(--ca-space-6\) 0;/);
});

test("sticky surfaces and in-page jumps share one header-safe offset", () => {
  const topNav = readFileSync("src/ui/components/TopNav.tsx", "utf8");
  assert.match(tokens, /--ca-header-height:\s*68px;/);
  assert.match(
    tokens,
    /--ca-header-safe-offset:\s*calc\(var\(--ca-header-height\) \+ var\(--ca-space-4\)\);/,
  );
  assert.match(topNav, /ResizeObserver/);
  assert.match(topNav, /--ca-header-height/);
  assert.match(surfacesCss, /scroll-padding-top:\s*var\(--ca-header-safe-offset\);/);
  assert.match(surfacesCss, /:where\(main \[id\], \.header-offset-target\)/);

  for (const selector of [
    ".page-sidebar",
    ".catalog-filter-bar",
  ]) {
    const escaped = selector.replace(".", "\\.");
    assert.match(
      surfacesCss,
      new RegExp(
        `${escaped}\\s*\\{[^}]*top:\\s*var\\(--ca-header-safe-offset\\);`,
      ),
      `${selector} must clear the shared header offset`,
    );
  }
});

test("connection transparency distinguishes inventory from completeness", () => {
  // CATL coverage blocker: low-coverage catalogs stay visible but must be
  // labelled so users do not read a missing link as proof of no relationship.
  const catalogCoverage = readFileSync(
    "src/ui/lib/catalogCoverage.ts",
    "utf8",
  );
  const sourcesPage = readFileSync("src/ui/pages/SourcesPage.tsx", "utf8");
  const explorePage = readFileSync("src/ui/pages/ExplorePage.tsx", "utf8");

  // isLowCatalogCoverage flags any catalog at or below the 75% coverage
  // threshold (inclusive, so an exactly-75% catalog still gets flagged).
  assert.match(catalogCoverage, /export function isLowCatalogCoverage/);
  assert.match(catalogCoverage, /coverage\.pct\s*<=\s*75/);

  // SourcesPage is a factual trust register and never presents a traffic-light
  // completeness judgment.
  assert.match(sourcesPage, /buildPublicationRegister/);
  assert.match(sourcesPage, /Publisher/);
  assert.match(sourcesPage, /Version \/ current through/);
  assert.match(sourcesPage, /Source freshness/);
  assert.match(sourcesPage, /Control Atlas coverage/);
  assert.doesNotMatch(sourcesPage, /Catalog profile/);
  assert.doesNotMatch(sourcesPage, /Publication currentness review/);
  assert.doesNotMatch(sourcesPage, /Preview \/ low coverage/);
  assert.doesNotMatch(sourcesPage, /data-level=/);
  assert.doesNotMatch(sourcesPage, /catalog\.pct/);

  // Result cards distinguish cross-publication connectivity from complete
  // native record coverage and avoid a completeness badge on connected rows.
  assert.match(explorePage, /catalogCoverageForId\(catalogCoverage/);
  assert.match(explorePage, /crossPublicationCoverageNote/);
  assert.doesNotMatch(explorePage, /Limited coverage/);
});

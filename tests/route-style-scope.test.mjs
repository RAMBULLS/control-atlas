import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

/**
 * Route styles stay with their routes, and the stylesheet Home pays for does
 * not grow because somewhere else got a new look.
 *
 * Home is the entry route: it loads the shared stylesheet on first paint,
 * before any route chunk. Every rule added to a shared sheet for one route is
 * bytes and parse time on every other route, Home most of all. The #284 pass
 * caught this once by moving the publication and Sources styles into their own
 * sheet; this keeps it caught.
 */

const read = (path) => readFileSync(path, "utf8");

/** Stylesheets every route loads. Adding to this list is a deliberate act. */
const SHARED_STYLESHEETS = [
  "orbital-archive-no-01/css",
  "orbital-archive-no-01/fonts.css",
  "../styles/tokens.css",
  "../styles/base.css",
  "../styles/components.css",
  "../styles/surfaces.css",
  "../styles/tailwind.css",
  "../styles/orbital.css",
  // Record pages are the release LCP route (issue 411). As a route sheet this was
  // requested only after the record script ran, the last step before the
  // record text painted. It adds about 2.5 KB gzip to Home, and every rule is
  // scoped to .ca-record-* or .ca-tag-explanations.
  "../styles/record-detail.css",
  // Shared navigation, static Home and the common dialog. Each workspace
  // keeps its own layout rules in the route sheets below.
  "../styles/research.css",
];

/** Route-scoped stylesheets and the page modules allowed to import them. */
const ROUTE_STYLESHEETS = {
  "styles/home-entry.css": ["src/ui/pages/HomePage.tsx"],
  "styles/publication-trust.css": ["src/ui/pages/CatalogDetailPage.tsx", "src/ui/pages/SourcesPage.tsx"],
  "styles/atlas-territory.css": ["src/ui/pages/AtlasTerritoryPage.tsx"],
  "styles/resources.css": ["src/ui/pages/CommonsPage.tsx", "src/ui/pages/CommonsDetailPage.tsx"],
  // Moved out of the shared entry sheets so the record page (issue 411) does
  // not download them before its first paint.
  "styles/library-workspace.css": ["src/ui/pages/CommonsPage.tsx", "src/ui/pages/ExplorePage.tsx"],
  "styles/templates.css": ["src/ui/pages/TemplatesPage.tsx"],
  "styles/compare.css": ["src/ui/pages/ComparePage.tsx"],
  "styles/playbooks.css": ["src/ui/pages/PlaybooksPage.tsx"],
};

test("main.tsx loads the shared stylesheets and nothing route-specific", () => {
  const main = read("src/main.tsx");
  const imported = [...main.matchAll(/^import\s+["']([^"']+\.css|[^"']*\/css)["'];?$/gm)].map((match) => match[1]);
  assert.deepEqual(
    imported,
    SHARED_STYLESHEETS,
    "src/main.tsx stylesheet imports changed. A route-specific sheet imported here loads on Home.",
  );
});

test("route stylesheets are imported only by the routes that own them", () => {
  const sources = readdirSync("src/ui/pages")
    .filter((name) => name.endsWith(".tsx"))
    .map((name) => join("src/ui/pages", name).replaceAll("\\", "/"));
  const scanned = [...sources, "src/main.tsx", "src/ui/App.tsx"];

  for (const [stylesheet, owners] of Object.entries(ROUTE_STYLESHEETS)) {
    const basename = stylesheet.split("/").pop();
    const importers = scanned.filter((file) => new RegExp(`import\\s+["'][^"']*${basename.replace(".", "\\.")}["']`).test(read(file)));
    assert.deepEqual(
      importers.sort(),
      [...owners].sort(),
      `${stylesheet} is imported by the wrong set of routes`,
    );
  }
});

test("route-scoped rules do not leak into the shared sheets by selector", () => {
  // Cheap containment check on source, so it fails in lint/unit rather than
  // only after a build. These prefixes belong to one route each.
  const shared = ["styles/base.css", "styles/components.css", "styles/surfaces.css", "styles/orbital.css", "styles/research.css"];
  const ROUTE_ONLY_PREFIXES = [".catalog-about__", ".catalog-work-group", ".publication-dates", ".publication-limitations", ".source-register-views"];
  for (const file of shared) {
    const css = read(file);
    for (const prefix of ROUTE_ONLY_PREFIXES) {
      assert.ok(
        !css.includes(prefix),
        `${file} contains ${prefix}, which belongs to the publication/Sources stylesheet.`,
      );
    }
  }
});

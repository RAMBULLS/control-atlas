import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'node-html-parser';
import { HOME_CONTENT, HOME_TOOLS } from '../src/shared/home-content.mjs';
import { SITE_COPY } from '../src/shared/site-copy.mjs';

const html = readFileSync('src/index.html', 'utf8');
const css = readFileSync('styles/tokens.css', 'utf8');
const orbitalCss = readFileSync('styles/orbital.css', 'utf8');
const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));

test('browser manifest expectations read the served immutable artifact rather than ignored generation output', () => {
  const ignoredGeneratedRead = /readFile(?:Sync)?\(\s*(?:new URL\(\s*)?[`"'](?:\.\.\/|\.\/)*data\/generated\//;
  assert.match("readFile('data/generated/catalog-bootstrap.json')", ignoredGeneratedRead);
  assert.match("readFileSync(new URL('../../data/generated/catalog-bootstrap.json', import.meta.url))", ignoredGeneratedRead);
  assert.doesNotMatch("readFile('dist/site/data/generated/catalog-bootstrap.json')", ignoredGeneratedRead);
  assert.doesNotMatch("page.request.get('/data/generated/catalog-bootstrap.json')", ignoredGeneratedRead);
  for (const name of readdirSync('tests/e2e', { recursive: true, encoding: 'utf8' }).filter(name => /\.spec\.(?:mjs|ts)$/.test(name))) {
    const source = readFileSync(`tests/e2e/${name}`, 'utf8');
    assert.doesNotMatch(source, ignoredGeneratedRead, name);
  }
});

const mainEntrypoint = existsSync('src/main.tsx') ? readFileSync('src/main.tsx', 'utf8') : '';
const reactApp = existsSync('src/ui/App.tsx') ? readFileSync('src/ui/App.tsx', 'utf8') : '';
const router = existsSync('src/ui/lib/hashRoutes.ts')
  ? readFileSync('src/ui/lib/hashRoutes.ts', 'utf8')
  : existsSync('src/ui/lib/viewState.ts')
    ? readFileSync('src/ui/lib/viewState.ts', 'utf8')
    : '';
const runtimeLoader = existsSync('src/ui/lib/runtimeLoader.ts')
  ? readFileSync('src/ui/lib/runtimeLoader.ts', 'utf8')
  : '';
const relationshipExplorer = existsSync('src/ui/components/RelationshipExplorer.tsx')
  ? readFileSync('src/ui/components/RelationshipExplorer.tsx', 'utf8')
  : '';
const relationshipGraph = existsSync('src/ui/components/RelationshipGraph.tsx')
  ? readFileSync('src/ui/components/RelationshipGraph.tsx', 'utf8')
  : '';
const graphLayout = existsSync('src/ui/lib/graphLayout.ts')
  ? readFileSync('src/ui/lib/graphLayout.ts', 'utf8')
  : '';

test('tracked product and documentation files forbid the obsolete public hostname', () => {
  const obsoleteUrl = ['https://', 'ash', 'bryant.github.io/control-atlas'].join('');
  const textExtensions = new Set(['.css', '.html', '.js', '.json', '.md', '.mjs', '.ts', '.tsx', '.yaml', '.yml']);
  const trackedFiles = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .filter((path) => textExtensions.has(path.slice(path.lastIndexOf('.'))))
    .filter((path) => existsSync(path));
  const offenders = trackedFiles.filter((path) => readFileSync(path, 'utf8').includes(obsoleteUrl));

  assert.deepEqual(offenders, [], `obsolete public hostname found in: ${offenders.join(', ')}`);
});

test('shell identifies Control Atlas and progressively boots the React workspace', () => {
  assert.match(html, /Control Atlas/);
  assert.match(html, /name="application-name" content="Control Atlas"/);
  assert.match(html, /CONTROL_ATLAS_PRODUCT_DESCRIPTION/);
  assert.match(html, /rel="canonical" href="https:\/\/atlas\.rambulls\.dev\/"/);
  assert.match(html, /type="application\/ld\+json"/);
  assert.match(html, /A RAM\.BULLS project/);
  assert.equal(SITE_COPY.product.definition, 'Control Atlas is a public research tool for federal cybersecurity requirements, controls, techniques, and guidance.');
  assert.match(html, /id="root"/);
  assert.ok(existsSync('src/main.tsx'), 'src/main.tsx must exist');
  assert.ok(existsSync('src/ui/App.tsx'), 'src/ui/App.tsx must exist');
  assert.match(mainEntrypoint, /createRoot/);
  assert.match(mainEntrypoint, /StrictMode/);
  assert.match(mainEntrypoint, /import\('react'\)/);
  assert.match(mainEntrypoint, /import\('react-dom\/client'\)/);
  assert.doesNotMatch(mainEntrypoint, /from ['"]react['"]/);
  assert.doesNotMatch(mainEntrypoint, /from ['"]react-dom\/client['"]/);
  assert.match(html, /data-view="home"/);
  assert.match(html, /data-static-home hidden/);
  assert.match(html, /data-app-ready="false"/);
  assert.match(mainEntrypoint, /setAttribute\('data-app-ready', 'true'\)/);
  assert.match(
    mainEntrypoint,
    /\['true', 'partial', 'error'\]\.includes\(app\.dataset\.appReady/,
  );
  assert.equal(packageJson.dependencies['react-router'], undefined);
});

test('shell groups tools together and keeps reference pages in overflow', () => {
  assert.doesNotMatch(html, /btn-toggle-mode/);
  assert.doesNotMatch(html, /Plain labels/);
  assert.doesNotMatch(html, /Technical labels/);
  const navigation = readFileSync('src/ui/lib/navigation.ts', 'utf8');
  const routeIdentity = readFileSync('src/ui/lib/routeIdentity.ts', 'utf8');
  assert.match(navigation, /PRIMARY_NAV_ITEMS/);
  assert.match(navigation, /routeIdentityFor/);
  assert.match(routeIdentity, /label: "Atlas"/);
  assert.match(routeIdentity, /label: "Library"/);
  assert.match(routeIdentity, /label: "Resources"/);
  assert.match(routeIdentity, /label: "Guides"/);
  assert.match(routeIdentity, /templates: \{[^}]*label: "Templates"/);
  assert.match(routeIdentity, /Sources/);
  assert.match(routeIdentity, /About/);
  const staticPrimaryNav = html.match(/<nav aria-label="Primary navigation"[\s\S]*?<\/nav>/)?.[0] || "";
  assert.match(staticPrimaryNav, /#\/atlas[\s\S]*#\/library[\s\S]*#\/compare[\s\S]*#\/resources[\s\S]*#\/pulse/);
  assert.doesNotMatch(staticPrimaryNav, /#\/(?:build|guides)/);
  assert.match(staticPrimaryNav, /href="#\/"/);
  assert.doesNotMatch(staticPrimaryNav, /#\/start/);
  assert.match(navigation, /PRIMARY_SECTION_LABEL = "Explore"/);
  assert.match(navigation, /UTILITY_SECTION_LABEL = "Reference"/);
  assert.match(navigation, /PRIMARY_NAV_ITEMS[\s\S]*view: "home"[\s\S]*view: "atlas-map"[\s\S]*view: "search"[\s\S]*view: "matrix"[\s\S]*view: "commons"[\s\S]*view: "pulse"/);
  assert.doesNotMatch(
    navigation.match(/PRIMARY_NAV_ITEMS:[\s\S]*?\n\];/)?.[0] || "",
    /view: "patterns"/,
  );
  assert.match(navigation, /OVERFLOW_NAV_ITEMS[\s\S]*UTILITY_NAV_ITEMS/);
  assert.doesNotMatch(navigation.match(/OVERFLOW_NAV_ITEMS:[\s\S]*?\n\];/)?.[0] || "", /TEMPLATES_NAV_ITEM/);
  assert.match(navigation, /MOBILE_NAV_SECTIONS[\s\S]*TOOLKIT_SECTION_LABEL[\s\S]*TOOLKIT_NAV_ITEMS, GUIDES_NAV_ITEM[\s\S]*UTILITY_SECTION_LABEL/);
  assert.match(navigation, /UTILITY_NAV_ITEMS[\s\S]*view: "sources"[\s\S]*view: "about"/);
  assert.doesNotMatch(navigation, /The framework/);
  assert.doesNotMatch(navigation, /NAV_GROUPS/);
  assert.doesNotMatch(navigation, /Crosswalks/);
});

test('frontend foundation uses React, Vite, TypeScript, and Radix primitives', () => {
  assert.equal(typeof packageJson.dependencies.react, 'string');
  assert.equal(typeof packageJson.dependencies['react-dom'], 'string');
  assert.equal(typeof packageJson.devDependencies.vite, 'string');
  assert.equal(typeof packageJson.devDependencies['@vitejs/plugin-react'], 'string');
  assert.equal(typeof packageJson.dependencies['@radix-ui/react-accordion'], 'string');
  assert.ok(existsSync('vite.config.ts'), 'vite.config.ts must exist');
  assert.ok(existsSync('src/ui/lib/viewState.ts'), 'src/ui/lib/viewState.ts must exist');
});

test('brand identity is immediate, generated, decorative, and motion-safe', () => {
  const brandMarkup = parse(html).querySelector('[data-static-header] .brand');
  const homeLink = brandMarkup.querySelector('a.brand-home');
  const name = homeLink.getAttribute('aria-labelledby').split(' ')
    .map(id => brandMarkup.querySelector(`#${id}`).textContent).join(' ');
  assert.equal(name, 'Control Atlas — home');
  assert.equal(homeLink.getAttribute('href'), '#/');
  assert.equal(homeLink.querySelector('.brand-kbd'), null);
  assert.equal(brandMarkup.querySelector('.brand-kbd'), null);
  assert.ok(brandMarkup.querySelector('.brand-icon-mark[aria-hidden="true"]'));
  const brand = readFileSync('src/ui/components/BrandLockup.tsx', 'utf8');
  const header = readFileSync('src/ui/components/TopNav.tsx', 'utf8');
  assert.match(header, /<BrandMark/);
  assert.doesNotMatch(brand + header + mainEntrypoint + html, /data-brand-word|BrandFlourish|subscribeBrandRotation|createBrandSignalPicker/);
  assert.equal(typeof packageJson.dependencies['@xyflow/react'], 'string');
  assert.equal(typeof packageJson.dependencies.elkjs, 'string');
  assert.equal(packageJson.dependencies.cytoscape, undefined);
  assert.equal(packageJson.dependencies['react-force-graph-2d'], undefined);
  assert.match(relationshipExplorer, /lazy\(\(\) => import\(/);
  assert.match(relationshipExplorer, /useClusteredGraph/);
  assert.match(relationshipGraph, /from "@xyflow\/react"/);
  assert.match(relationshipGraph, /import\("elkjs\/lib\/elk\.bundled\.js"\)/);
  assert.match(relationshipGraph, /<ReactFlow/);
  assert.match(relationshipGraph, /<MiniMap/);
  assert.match(relationshipGraph, /<Controls/);
  assert.match(relationshipGraph, /elk\s*\.\s*layout/);
});

test('route transitions use the canonical Control Atlas mark', () => {
  const transitionMarkup = html.match(
    /<span aria-hidden="true" class="brand-icon-mark route-transition__mark">[\s\S]*?<\/span>/,
  )?.[0];

  assert.ok(transitionMarkup, 'the route transition must render the brand mark');
  assert.match(transitionMarkup, /M 61\.2 61\.2 A 30 30 0 1 1 61\.2 18\.8/);
  assert.match(transitionMarkup, /M 31 31 L 53 40 L 43 43 L 40 53 Z/);
  assert.doesNotMatch(html, /route-transition__circuit/);
  assert.match(orbitalCss, /\.route-transition__mark[\s\S]*route-transition-mark-pulse/);
  assert.match(orbitalCss, /prefers-reduced-motion: reduce[\s\S]*\.route-transition__mark/);
});

test('map foundation uses the approved React Flow and ELK stack', () => {
  for (const dependency of [
    '@xyflow/react',
    'elkjs',
  ]) {
    assert.equal(
      typeof packageJson.dependencies[dependency],
      'string',
      `${dependency} must be installed`,
    );
  }

  for (const prohibited of [
    'cytoscape',
    'cytoscape-fcose',
    'cytoscape-dagre',
    'cytoscape-popper',
    'yfiles',
    'react-force-graph-2d',
    '@popperjs/core',
    'tippy.js',
    'cytoscape-navigator',
    'cytoscape-expand-collapse',
    'cytoscape-cola',
    'cytoscape-cose-bilkent',
    'cytoscape-elk',
    'cytoscape-automove',
    'cytoscape-cxtmenu',
  ]) {
    assert.equal(packageJson.dependencies[prohibited], undefined);
    assert.equal(packageJson.devDependencies[prohibited], undefined);
  }
});

test('graph implementation references are documented', () => {
  assert.ok(existsSync('src/ui/graph/GRAPH_REFERENCES.md'));
  const references = readFileSync('src/ui/graph/GRAPH_REFERENCES.md', 'utf8');
  for (const link of [
    'https://reactflow.dev/',
    'https://reactflow.dev/learn',
    'https://github.com/xyflow/xyflow',
    'https://github.com/kieler/elkjs',
    'https://attack.mitre.org/',
    'https://github.com/mitre-attack/attack-stix-data',
    'https://d3fend.mitre.org/',
    'https://d3fend.mitre.org/resources/',
    'https://github.com/usnistgov/oscal-content',
    'https://www.nist.gov/cyberframework',
    'https://csrc.nist.gov/projects/olir',
  ]) {
    assert.ok(references.includes(link), `missing graph reference: ${link}`);
  }
});

test('static artifact loading caches requests and scopes initial data by route', () => {
  assert.match(runtimeLoader, /new Map<.*Promise/);
  assert.match(runtimeLoader, /artifactCache\.get/);
  assert.match(runtimeLoader, /artifactCache\.set/);
  assert.match(runtimeLoader, /runtimeArtifactPlan/);
  assert.match(runtimeLoader, /catalog-bootstrap\.json/);
  assert.match(runtimeLoader, /catalog-records/);
  assert.match(reactApp, /requiresFullGraph\(viewState\)/);
  assert.match(
    reactApp,
    /viewState\.catalog}:\$\{viewState\.family \|\| "all"}/,
    'switching a publisher-native group must trigger its scoped artifact load',
  );
});

test('secondary route pages are lazy loaded behind a suspense fallback', () => {
  // Routes load through lazyRoute, which wraps React.lazy so a chunk 404 left
  // by a deploy reloads instead of reporting that the workspace stopped. The
  // guarantee under test is code splitting, so assert the wrapper delegates to
  // lazy() rather than pinning how each call site is spelled.
  assert.match(reactApp, /function lazyRoute[\s\S]{0,200}?return lazy\(/);
  assert.match(reactApp, /lazyRoute\(\(\) =>\s*import\("\.\/pages\/AtlasTerritoryPage"\)/);
  assert.match(reactApp, /lazyRoute\(\(\) =>\s*import\("\.\/pages\/ComparePage"\)/);
  const recordModule = readFileSync('src/ui/lib/recordRouteModule.ts', 'utf8');
  assert.match(reactApp, /const LazyObjectDetailPage = lazyRoute\(\(\) =>\s*recordRouteModule\.load\(\)/);
  assert.match(recordModule, /\(\) => import\("\.\.\/pages\/ObjectDetailPage"\)/);
  assert.doesNotMatch(recordModule, /^\s*import\s+(?!type\b)/m, 'record warming must not eagerly import its page or React');
  assert.match(reactApp, /<Suspense/);
  assert.match(reactApp, /fallback=\{<LoadingStatusPanel/);
});

test('persistent footer uses the approved short disclaimer', () => {
  const footer = readFileSync('src/ui/components/SiteFooter.tsx', 'utf8');
  const identity = readFileSync('src/shared/product-identity.ts', 'utf8');
  assert.match(footer, /PRODUCT_FOOTER_NOTICE/);
  assert.match(identity, /SITE_COPY\.product\.footer/);
  assert.equal(SITE_COPY.product.footer, 'Free and open source. Not a government system.');
  assert.match(html, /Free and open source\. Not a government system\./);
});

test('query-string deep link compatibility moves into typed React adapters', () => {
  assert.ok(existsSync('src/ui/lib/hashRoutes.ts'), 'src/ui/lib/hashRoutes.ts must exist');
  assert.match(router, /parseViewState/);
  assert.match(router, /serializeHashLocation/);
  assert.match(router, /serializeHashUrl/);
  assert.match(router, /applyLegacyQueryRedirect/);
});

test('path-style legacy URLs stop at the static not-found page instead of redirecting', () => {
  const redirectPage = readFileSync('src/public/404.html', 'utf8');
  assert.match(redirectPage, /<title>Page not found \| Control Atlas<\/title>/);
  assert.match(redirectPage, /This link is no longer available/);
  assert.match(redirectPage, /name="robots" content="noindex"/);
  assert.doesNotMatch(redirectPage, /<script/);
  assert.doesNotMatch(redirectPage, /l\.replace\(/);
});

test('Orbital Archive visual system remains active in the shared stylesheet', () => {
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /fonts\.googleapis\.com/);
  assert.doesNotMatch(html, /fonts\.gstatic\.com/);
  assert.equal(
    packageJson.dependencies['orbital-archive-no-01'],
    'https://github.com/rambulls/orbital-archive-no-01/archive/refs/tags/v1.8.0.tar.gz',
  );
  assert.match(mainEntrypoint, /orbital-archive-no-01\/css/);
  assert.match(mainEntrypoint, /orbital-archive-no-01\/fonts\.css/);
  assert.match(css, /--lsm-orbit:\s*var\(--lsm-color-palette-orbit\)/i);
  assert.match(css, /--lsm-graphite:\s*var\(--lsm-color-palette-graphite\)/i);
  assert.match(css, /--lsm-slate:\s*var\(--lsm-color-palette-slate\)/i);
  assert.match(css, /--lsm-relay:\s*#54bcd9/i);
  assert.match(css, /--lsm-gold:\s*var\(--lsm-color-palette-gold\)/i);
  assert.match(css, /--lsm-orange:\s*var\(--lsm-color-palette-orange\)/i);
  assert.match(css, /--lsm-signal:\s*var\(--lsm-color-palette-signal\)/i);
  assert.match(css, /--lsm-rust:\s*var\(--lsm-color-palette-rust\)/i);
  assert.match(css, /--lsm-fault:\s*var\(--lsm-color-palette-fault\)/i);
  assert.match(css, /Oswald/);
  assert.match(css, /Inter/);
  assert.match(css, /IBM Plex Mono/);
  assert.doesNotMatch(css, /#[a-f\d]{0,2}(?:7c3aed|d8b4fe|6366f1)/i);
  assert.match(mainEntrypoint, /styles\/orbital\.css/);
  assert.match(orbitalCss, /\.orbital-context/);
  assert.match(orbitalCss, /\.landing-signal-grid/);
});

test('all route contexts and user-facing styles stay inside the Orbital system', () => {
  const contextBar = readFileSync(
    'src/ui/components/OrbitalContextBar.tsx',
    'utf8',
  );
  for (const view of [
    'home',
    'start-here',
    'atlas-map',
    'search',
    'catalog-detail',
    'library-detail',
    'matrix',
    'patterns',
    'templates',
    'sources',
    'commons',
    'commons-detail',
    'about',
    'retired',
    'not-found',
  ]) {
    assert.match(contextBar, new RegExp(`case "${view}"`));
  }

  const implementationFiles = [
    ...readdirSync('src/ui', { recursive: true })
      .map((path) => String(path))
      .filter((path) => /\.(?:css|ts|tsx)$/.test(path))
      .map((path) => readFileSync(`src/ui/${path}`, 'utf8')),
    ...readdirSync('styles')
      .filter((path) => path.endsWith('.css'))
      .map((path) => readFileSync(`styles/${path}`, 'utf8')),
  ].join('\n');
  assert.doesNotMatch(
    implementationFiles,
    /(?:purple|violet|pink|magenta|#(?:7c3aed|d8b4fe|6366f1|4f46e5|a5b4fc))/i,
  );
});

test('shared shell exposes visible search access and valid intent-card markup', () => {
  const topNav = readFileSync('src/ui/components/TopNav.tsx', 'utf8');
  const explorePage = readFileSync('src/ui/pages/ExplorePage.tsx', 'utf8');
  const surfaces = readFileSync('styles/surfaces.css', 'utf8');
  const templatesPage = readFileSync('src/ui/pages/TemplatesPage.tsx', 'utf8');
  const intentCard = readFileSync('src/ui/components/QuickIntentCard.tsx', 'utf8');
  assert.match(topNav, /onClick=\{onOpenSearch\}/);
  assert.match(topNav, /aria-label="Open search"/);
  assert.match(topNav, /<nav aria-label="Primary navigation"/);
  assert.match(topNav, /PRIMARY_NAV_ITEMS\.map/);
  assert.match(topNav, /aria-current=\{activeView === item\.view/);
  assert.match(surfaces, /\.primary-nav/);
  assert.match(topNav, /<AppLink/);
  assert.doesNotMatch(topNav, /<Tabs/);
  assert.equal(SITE_COPY.routes.documents.title, "Templates");
  assert.equal(
    SITE_COPY.routes.documents.purpose,
    "Working files for RMF and DoD cybersecurity tasks. Pick the job, set up the file, download it.",
  );
  // Templates lands on the document browser, so the page no longer carries a
  // button whose only job was to reach the page the visitor is already on.
  assert.match(templatesPage, /<BuildLocalNav/);
  assert.doesNotMatch(templatesPage, />\s*Choose a template\s*<\/AppLink>/);
  assert.doesNotMatch(intentCard, /<h[1-6]>/);
  assert.match(intentCard, /text-\[var\(--ca-accent-text\)\]/);
  assert.match(explorePage, /aria-label="Primary taxonomy filters"[^>]*role="group"/);
});

test('landing page states what the product is before asking for action', () => {
  const homePage = readFileSync('src/ui/pages/HomePage.tsx', 'utf8');
  const homeContent = readFileSync('src/shared/home-content.mjs', 'utf8');
  const viteConfig = readFileSync('vite.config.ts', 'utf8');
  // #540 replaces the old Template B card band with the approved VIII map entrance.
  assert.match(homePage, /HOME_CONTENT\.headlineLead/);
  // The restored owner-approved cover may use real scope values; the Home entrance stays metric-free.
  assert.match(homePage, /renderSignalCover/);
  assert.doesNotMatch(homePage, /home-metrics/);
  assert.match(homeContent, /SITE_COPY\.home/);
  assert.equal(HOME_CONTENT.headline, 'Find security controls and guidance.');
  assert.equal(HOME_CONTENT.headlineLead + ' ' + HOME_CONTENT.headlineSignal, HOME_CONTENT.headline);
  assert.match(homePage, /aria-label="Search Control Atlas"/);
  assert.match(homePage, /aria-labelledby="home-title"/);
  assert.match(html, /CONTROL_ATLAS_HOME/);
  assert.match(viteConfig, /renderStaticHome\(\)/);
  assert.match(viteConfig, /map\.areas\.map/);
  assert.match(viteConfig, /HOME_CONTENT\.headlineLead/);
  assert.match(viteConfig, /data-home-search/);
  assert.match(viteConfig, /renderSignalCover/);
  const cover = readFileSync('src/shared/signal-cover.mjs', 'utf8');
  assert.match(cover, /data-signal-cover hidden role="dialog" aria-modal="true"/);
  assert.match(cover, /data-signal-cover-enter/);
  assert.match(viteConfig, /\.replace\('<!-- CONTROL_ATLAS_HOME -->'/);
  assert.deepEqual(HOME_TOOLS.map(({ label }) => label), ['Compare', 'Templates', 'Resources']);
  assert.doesNotMatch(homePage, /home-ecosystem-authorities/);
  assert.match(homePage, /HOME_SURFACE\.map\.areas\.map/);
  assert.match(homePage, /aria-pressed=\{selected === item\.id\}/);
  assert.match(homePage, /event\.key === "Enter" \|\| event\.key === " "/);
  assert.match(homePage, /HOME_SURFACE\.pulse\.changes\.map/);
  assert.match(homePage, /className="home-resource-feature"/);
  assert.doesNotMatch(homePage, /Start with what you came to find/);
  assert.doesNotMatch(homePage, /data-record-count|tag-count-scale|More records, bigger tag/);
});

test('About and footer expose one quiet, safe project-support link each', () => {
  const about = readFileSync('src/ui/pages/AboutPage.tsx', 'utf8');
  const footer = readFileSync('src/ui/components/SiteFooter.tsx', 'utf8');
  for (const surface of [about, footer]) {
    assert.match(surface, /https:\/\/buymeacoffee\.com\/ram\.bulls/);
    assert.match(surface, /rel="noopener noreferrer"/);
    assert.match(surface, /target="_blank"/);
  }
  assert.doesNotMatch(mainEntrypoint, /buymeacoffee\.com/);
});

test('Guides implement the numbered Template F directory contract', () => {
  const playbooksPage = readFileSync('src/ui/pages/PlaybooksPage.tsx', 'utf8');
  assert.match(playbooksPage, /data-template="F"/);
  assert.match(playbooksPage, /data-page-template="directory"/);
  assert.match(playbooksPage, /practitionerGuides\.map\(\(article, index\)/);
  assert.match(playbooksPage, /className="guide-card"/);
  assert.match(playbooksPage, /Guide \{String\(index \+ 1\)\.padStart\(2, "0"\)\}/);
  assert.match(playbooksPage, /<BucketTag area=\{presentation\.area\}/);
  assert.match(playbooksPage, /const \{ Icon \} = presentation/);
});

test('skip links focus the workspace without turning the target into an application route', () => {
  assert.match(html, /data-skip-workspace href="#workspace"/);
  assert.match(html, /id="workspace" tabindex="-1"/);
  assert.match(mainEntrypoint, /event\.preventDefault\(\)/);
  assert.match(mainEntrypoint, /querySelector<HTMLElement>\('#workspace'\)\?\.focus\(\)/);
  assert.match(reactApp, /document\.getElementById\("workspace"\)\?\.focus\(\)/);
  assert.match(reactApp, /<main(?=\s)[^>]*\sid="workspace"[^>]*\stabIndex=\{-1\}[^>]*>/);
});

test('mounted record surfaces render official descriptions rather than synthetic translations', () => {
  const detailPage = readFileSync('src/ui/pages/ObjectDetailPage.tsx', 'utf8');
  const publishedText = readFileSync('src/ui/components/RecordPublishedText.tsx', 'utf8');
  const surfaces = [detailPage, readFileSync('src/ui/pages/CatalogDetailPage.tsx', 'utf8'), readFileSync('src/ui/pages/AtlasTerritoryPage.tsx', 'utf8'), readFileSync('src/ui/pages/ExplorePage.tsx', 'utf8'), readFileSync('src/ui/components/SearchOverlay.tsx', 'utf8')].join('\n');
  assert.match(detailPage, /recordPresentationContract/);
  assert.match(detailPage, /<RecordPublishedText/);
  assert.match(publishedText, /data-source-text="published"/);
  assert.match(publishedText, /data-claim-origin=\{props\.claimOrigin\}/);
  assert.doesNotMatch(surfaces, /No narrative description was published for this record/);
  assert.doesNotMatch(surfaces, /plain_language_summary|plain_action/);
});

test('concise DISA CCI records orient the user before the publisher requirement', () => {
  const detail = readFileSync('src/ui/pages/ObjectDetailPage.tsx', 'utf8');
  const publishedText = readFileSync('src/ui/components/RecordPublishedText.tsx', 'utf8');
  const startHere = detail.indexOf('CCI records deliberately publish a concise requirement');
  const sourceExcerpt = detail.indexOf('data-record-source-identity');
  assert.ok(startHere >= 0, 'CCI records need an explicit source-first orientation');
  assert.ok(sourceExcerpt > startHere, 'CCI orientation must appear before the terse publisher requirement');
  assert.match(detail, />See connections</);
  assert.match(detail, />Compare this record</);
  assert.match(publishedText, /props\.kind === "references"/);
  assert.match(detail, />Related records</);
  assert.match(detail, />Source evidence</);
  assert.doesNotMatch(detail, /Explore all connections in Atlas|Compare this CCI/);
});

test('Catalog controls stay anchored to the records section', () => {
  const catalogPage = readFileSync('src/ui/pages/CatalogDetailPage.tsx', 'utf8');
  assert.match(catalogPage, /aria-label="Catalog record controls"/);
  assert.match(catalogPage, /className="catalog-record-toolbar"/);
  assert.doesNotMatch(catalogPage, />Published group</);
  // The publication action label resolves through the shared official-source
  // module so a raw download is never labelled "Open". The publication page's
  // next-action contract (#284) must route through it rather than hardcoding
  // its own label, and the page must render that contract.
  const overview = readFileSync('src/ui/components/PublicationOverview.tsx', 'utf8');
  assert.match(readFileSync('src/ui/lib/publicationActions.ts', 'utf8'), /OFFICIAL_PUBLICATION_VERBS/);
  assert.match(overview, /publicationNextActions/);
  assert.match(catalogPage, /<PublicationOverview/);
  assert.match(
    readFileSync('src/ui/lib/officialSource.ts', 'utf8'),
    /Open official publication/,
  );
  assert.match(catalogPage, /Search records/);
  assert.match(catalogPage, /Search \$\{tierLabelPlural/);
  assert.match(catalogPage, /data-published-tier/);
  assert.match(overview, /className="catalog-source-link"/);
  assert.match(readFileSync('styles/surfaces.css', 'utf8'), /\.catalog-record-toolbar\s*\{/);
  // Publication-page rules load with that page, not the shared entry (issue 411).
  const publicationCss = readFileSync('styles/publication-trust.css', 'utf8');
  assert.match(publicationCss, /\.catalog-source-link\s*\{[^}]*justify-self:\s*start;/s);
});

test('result-affecting controls have one visible workbench owner', () => {
  const primitives = readFileSync('src/ui/lib/pagePrimitives.tsx', 'utf8');
  const catalog = readFileSync('src/ui/pages/CatalogDetailPage.tsx', 'utf8');
  const compare = readFileSync('src/ui/pages/ComparePage.tsx', 'utf8');
  const resources = readFileSync('src/ui/pages/CommonsPage.tsx', 'utf8');
  const workspaceTemplate = readFileSync('src/ui/components/WorkspaceTemplate.tsx', 'utf8');
  const sources = readFileSync('src/ui/pages/SourcesPage.tsx', 'utf8');
  const record = readFileSync('src/ui/pages/ObjectDetailPage.tsx', 'utf8');
  const surfaces = readFileSync('styles/surfaces.css', 'utf8');

  assert.match(primitives, /export function WorkbenchControlSurface/);
  assert.match(primitives, /aria-controls=\{props\.targetId\}/);
  assert.match(primitives, /data-controls-for=\{props\.targetId\}/);
  assert.match(primitives, /workbench-controls-title/);
  assert.match(surfaces, /\.workbench-controls\s*\{[^}]*border:/s);

  for (const [source, target] of [
    [catalog, 'catalog-inventory-results'],
  ]) {
    assert.match(source, new RegExp(`targetId="${target}"`));
    assert.match(source, new RegExp(`id="${target}"`));
    assert.match(source, /data-control-results/);
  }
  assert.match(resources, /resultsId="resources-results"/);
  assert.match(workspaceTemplate, /id=\{props\.resultsId\}/);
  assert.match(resources, /data-control-results/);

  assert.match(catalog, /targetId="catalog-record-results"/);
  assert.match(
    catalog,
    /data-control-results id="catalog-record-results"/,
  );

  assert.match(compare, /id="compare-workspace"/);
  assert.match(compare, /<CompareModeTabs\b/);
  const modeTabs = readFileSync('src/ui/components/CompareModeTabs.tsx', 'utf8');
  assert.match(modeTabs, /className=\{.compare-mode-tabs.*role="tablist"/);
  assert.match(compare, /className="compare-pair-selectors"/);
  assert.match(compare, /<details className="compare-other-outcomes">/);
  assert.match(compare, /mode !== "frameworks" && !showResults/);
  assert.match(compare, /data-control-results/);
  assert.match(compare, /data-continuous-results/);
  assert.match(compare, /id="compare-results"/);
  assert.match(compare, /<th scope="col">From<\/th>/);
  assert.match(compare, /<th scope="col">\{requestedPair\?\.scope === "implementation" \? "Related component or outcome" : "Referenced requirements"\}<\/th>/);
  assert.match(record, /buildRecordConnectionGroups/);
  assert.doesNotMatch(record, /RelationshipExplorer|SelectField/);
});

test('Templates stays locally coherent while Resources owns resource discovery', () => {
  const localNav = readFileSync('src/ui/components/BuildLocalNav.tsx', 'utf8');
  const buildRouteState = readFileSync('src/ui/lib/buildRouteState.ts', 'utf8');
  const buildPage = readFileSync('src/ui/pages/TemplatesPage.tsx', 'utf8');
  const resourcesPage = readFileSync('src/ui/pages/CommonsPage.tsx', 'utf8');
  const resourceDetail = readFileSync('src/ui/pages/CommonsDetailPage.tsx', 'utf8');
  assert.match(localNav, /aria-label="Template sections"/);
  assert.match(localNav, /aria-current/);
  assert.match(localNav, /BUILD_LANES/);
  assert.match(buildRouteState, /label: "Tasks"/);
  assert.match(buildRouteState, /label: "Templates"/);
  assert.match(buildRouteState, /label: "Resources"/);
  assert.match(buildPage, /<BuildLocalNav/);
  assert.doesNotMatch(resourcesPage, /BuildLocalNav/);
  assert.doesNotMatch(resourceDetail, /BuildLocalNav/);
  assert.match(resourcesPage, /title="Resources"/);
  assert.doesNotMatch(
    resourceDetail,
    /<AppLink[^>]+view="commons"[^>]*>.*(?:Back|Return to Resources).*<\/AppLink>/s,
  );
});

test('route interactions keep canonical context and synchronize visible state', () => {
  const searchOverlay = readFileSync('src/ui/components/SearchOverlay.tsx', 'utf8');
  const atlasPage = readFileSync('src/ui/pages/AtlasTerritoryPage.tsx', 'utf8');
  const connectionList = readFileSync('src/ui/components/atlas-territory/ConnectionList.tsx', 'utf8');
  const explore = readFileSync('src/ui/pages/ExplorePage.tsx', 'utf8');
  assert.match(searchOverlay, /onOpenNode\(nodeId\)/);
  // A record's full connection list is native to the territory sheet: the same neighborhood shard
  // and relationship groups, opened by relationshipView=list so every saved list link still resolves.
  assert.match(connectionList, /loadAtlasNeighborhood\(nodeId\)/);
  assert.match(connectionList, /buildAtlasContextGroups\(record, filters\)/);
  assert.match(connectionList, /buildAtlasContextRows\(record, filters\)/);
  assert.match(atlasPage, /state\.relationshipView === "list"/);
  assert.match(atlasPage, /Full connection list/);
  assert.doesNotMatch(atlasPage, /RelationshipExplorer/);
  assert.match(explore, /<WorkspaceTemplate/);
  assert.match(explore, /rows\.slice\(0, visibleCount\)/);
  assert.match(explore, /recordIdentityPresentationFor/);
  assert.match(explore, /catalogDisplayNameFor/);
  assert.match(explore, /areaPresentationForCatalog/);
  assert.match(explore, /data-result-class="published-record"/);
  assert.doesNotMatch(explore, /searchExploreResources|searchResourceDocuments/);
  assert.match(searchOverlay, /Search Control Atlas/);
  assert.match(searchOverlay, /Records \(\{results\.libraryResults\.length\}\)/);
  assert.match(searchOverlay, /Tools and resources/);
  assert.match(searchOverlay, /Communities/);
  assert.match(searchOverlay, /document\.resourceType === "community_forum"/);
  assert.match(searchOverlay, /resourceTypeLabel\(doc\.resourceType\)/);
  assert.match(searchOverlay, /resourceAccessLabel\(doc\)/);
  assert.doesNotMatch(searchOverlay, /doc\.resourceLane\.replaceAll/);
  assert.doesNotMatch(searchOverlay, />\{doc\.resourceType\}</);
  assert.match(explore, /SITE_COPY\.routes\.library\.purpose/);
  assert.match(explore, /<LibraryEntrance/);
  assert.match(explore, /libraryEntranceDocuments\(bundle\.runtime\.dataset\.librarySearch\)/);
  const entrance = readFileSync('src/ui/components/LibraryEntrance.tsx', 'utf8');
  assert.match(entrance, /aria-label="Publications"/);
  assert.match(entrance, /data-publication-card=\{catalog\.id\}/);
  assert.match(entrance, /<CategoryButtons/);
  assert.match(explore, /Nothing matches these filters\./);
  assert.match(explore, /No records found\./);
});

test('template setup uses shared field definitions and associated hints', () => {
  const templatesPage = readFileSync('src/ui/pages/TemplatesPage.tsx', 'utf8');
  const setupFields = readFileSync('src/ui/lib/templateGenerationState.ts', 'utf8');
  assert.doesNotMatch(templatesPage, /defaultValue="options"/);
  assert.match(templatesPage, /CURRENT DOCUMENT \/ \$\{selectedTemplate\.display_name\}/);
  assert.match(templatesPage, /Set up your file/);
  assert.match(templatesPage, /Selected context/);
  assert.match(templatesPage, />Review and download<\/h2>/);
  assert.match(templatesPage, /Download \$\{selectedTemplate\.display_name\}/);
  assert.match(templatesPage, /documentSelectionMountedRef/);
  assert.doesNotMatch(templatesPage, /<Panel[^>]*>/);
  assert.match(setupFields, /framework:\s*\{[^}]*hint: "Which control catalog/);
  assert.match(setupFields, /environment_archetype:\s*\{[^}]*hint: "Where the system runs/);
  assert.match(templatesPage, /hint=\{field\.hint\}/);
  assert.match(templatesPage, /required=\{field\.required\}/);
  // CATL-09: Format help is per-template/per-format, not a single generic
  // "Markdown, CSV, or JSON" string.
  assert.match(templatesPage, /FORMAT_HELP\[activeFormat\]/);
  assert.doesNotMatch(templatesPage, /Markdown, CSV, or JSON/);
  // Interoperability wording is one of three labels, never "Control Atlas companion".
  assert.doesNotMatch(templatesPage, /control atlas companion/i);
  assert.match(templatesPage, /field_aligned/);
  assert.doesNotMatch(templatesPage, /Search companions by name or purpose/);
});

test('Guides remain source-bounded procedures while product help stays in About', () => {
  const playbooksPage = readFileSync('src/ui/pages/PlaybooksPage.tsx', 'utf8');
  assert.match(playbooksPage, /Control Atlas explanation/);
  assert.match(playbooksPage, /Official references/);
  assert.match(playbooksPage, /Limitations/);
  assert.match(playbooksPage, /<h2>Goal<\/h2>/);
  assert.match(playbooksPage, /<h2>Steps<\/h2>/);
  assert.match(playbooksPage, /<h2>Output and checks<\/h2>/);
  assert.doesNotMatch(playbooksPage, /learnArticles\.map/);
  const glossary = readFileSync('src/ui/components/GlossaryDrawer.tsx', 'utf8');
  const about = readFileSync('src/ui/pages/AboutPage.tsx', 'utf8');
  assert.doesNotMatch(glossary, /learnArticles\.map|<Dialog\.Title>Help|>Help</);
  assert.match(about, /Control Atlas is a free research tool/);
  assert.match(about, /Control Atlas is not a government system/);
  assert.match(about, /It does not decide what/);
  assert.doesNotMatch(playbooksPage, /Recommended for new users|No public playbooks are available yet/);
});


test('small Sources and Resources lists show every match while source metadata has explicit readiness', () => {
  const sources = readFileSync('src/ui/pages/SourcesPage.tsx', 'utf8');
  const resources = readFileSync('src/ui/pages/CommonsPage.tsx', 'utf8');
  const app = readFileSync('src/ui/App.tsx', 'utf8');
  const loader = readFileSync('src/ui/lib/runtimeLoader.ts', 'utf8');
  assert.match(sources, /filteredPublicationRows\.map/);
  assert.match(resources, /filtered\.map/);
  assert.doesNotMatch(sources, /SOURCE_PAGE_SIZE|visibleLimit|more publications/);
  assert.doesNotMatch(resources, /RESOURCE_LIST_STEP|visibleCount|Show.*more/);
  assert.match(app, /if \(!bundle\?\.sourcesReady\)/);
  assert.match(loader, /sourcesReady: false/);
  assert.match(loader, /let completeSources = Boolean\(sourcesArtifact\)/);
  assert.match(loader, /sourcesReady: Boolean\(sourcesArtifact\) \|\| \(completeSources && catalogBootstrap\.record_source_delivery !== "neighborhood-v1"\)/);
  assert.match(loader, /recordContextReady: plan\.recordNodeId \? completeSources : undefined/);
  assert.match(loader, /completeSources = recordSources\.complete/);
});


test('static Library reference fallback follows the admitted native CISA catalog boundary', () => {
  const config = readFileSync('vite.config.ts', 'utf8');
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  assert.equal(registry.catalog_source_bundles.filter(bundle => bundle.catalog_id === 'cisa-cpg').length, 1);
  assert.match(config, /const librarySourceRegistry = JSON\.parse\(readFileSync\(resolve\(rootDir, 'data\/source-registry\.json'/);
  assert.match(config, /const nativeCisa = librarySourceRegistry\.catalog_source_bundles/);
  assert.match(config, /bundle\.catalog_id === 'cisa-cpg'/);
  assert.match(config, /entry\.id === 'authority-usc-44-3554'/);
  assert.match(config, /FISMA federal agency responsibilities \(44 USC 3554\)/);
  assert.match(config, /cisaReference && !nativeCisa \? \[/);
  assert.match(config, /libraryReferenceDestinations/);
});

import { runtimeRecordTypeDispositions } from "./src/shared/record-acceptance.mjs";
import { curatedAuthorityTraceEvidence } from "./src/ui/lib/atlasTreeModel";
import { renderSignalCover } from './src/shared/signal-cover.mjs';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { ATLAS_NEIGHBORHOOD_SHARD_COUNT } from './src/app/atlas-neighborhood.mjs';
import { buildRouteChoices } from './src/shared/build-route-choices.mjs';
import { inlineAnalyticsStyles, inlineAnalyticsConsent, inlineArrivalDelivery, inlineOrbitalFontStyles, materializeOrbitalFonts, planInteractiveDelivery, recordChunkGroups, verifyRecordDelivery } from './tools/record-delivery.mjs';
import { HOME_CONTENT } from './src/shared/home-content.mjs';
import { FIRST_PAINT_ROUTE_COPY, SITE_COPY } from './src/shared/site-copy.mjs';
import {
  deriveAtlasScopeMetrics,
  buildAtlasBrandSignals,
} from './src/shared/brand-signals.mjs';

import { JOURNEYS } from './src/ui/lib/atlasJourneys.ts';
import { TERRITORY_GEOMETRY } from './src/ui/lib/atlasTerritoryGeography.ts';
import { AREA_PRESENTATIONS } from './src/ui/lib/areaVisualLanguage.ts';
import { serializeHashUrl } from './src/ui/lib/hashRoutes.ts';
import { normalizeViewState } from './src/ui/lib/viewState.ts';
import { buildHomeSurface } from './src/shared/home-surface-build.ts';
import { homeAreaLabel, type HomeSurface } from './src/shared/home-surface.ts';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const orbitalFonts = materializeOrbitalFonts(rootDir);
// Keep the direct publisher fallback only when no admitted native CPG reader exists.
const cisaReference = JSON.parse(readFileSync(resolve(rootDir, 'data/resource-ecosystem-disposition.json'), 'utf8')).candidates
  .find((entry: any) => entry.candidate === 'CISA Cross-Sector Cybersecurity Performance Goals (CPGs)');
const librarySourceRegistry = JSON.parse(readFileSync(resolve(rootDir, 'data/source-registry.json'), 'utf8'));
const nativeCisa = librarySourceRegistry.catalog_source_bundles
  .some((bundle: { catalog_id: string }) => bundle.catalog_id === 'cisa-cpg');
const fismaResponsibilities = librarySourceRegistry.publications.find((entry: { id: string }) => entry.id === 'authority-usc-44-3554');
const libraryReferenceDestinations = [
  ...(cisaReference && !nativeCisa ? [{ name: cisaReference.candidate, href: cisaReference.canonicalUrl }] : []),
  ...(fismaResponsibilities ? [{ name: 'FISMA federal agency responsibilities (44 USC 3554)', href: fismaResponsibilities.artifact_url }] : []),
];


function readGeneratedJson(relativePath: string) {
  return JSON.parse(readFileSync(resolve(rootDir, 'data/generated', relativePath), 'utf8'));
}

// These three artifacts are the count authorities for presentation. The
// helper validates their internal totals and fails the build instead of
// publishing a plausible-looking zero when an input is missing or malformed.
const librarySearchIndex = readGeneratedJson('library-search-index.json');
const connectionInventory = readGeneratedJson('connection-inventory.json');
const publicationIdentityIndex = readGeneratedJson('publication-identity-index.json');
const atlasScopeMetrics = deriveAtlasScopeMetrics({
  librarySearchIndex,
  connectionInventory,
  publicationIdentityIndex,
});
const atlasBrandSignals=buildAtlasBrandSignals({
  publicationIdentityIndex,
  tagCounts:new Map(Object.entries(readGeneratedJson('library-search.json').library_search?.browse_counts?.tags || {})),
  capabilities:{search:atlasScopeMetrics.records>0,sources:atlasScopeMetrics.publications>0,compare:atlasScopeMetrics.connections>0,connections:atlasScopeMetrics.connections>0,guides:Boolean(SITE_COPY.routes.guides?.title)},
});
const DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
  year: 'numeric',
});

// Home (#283): topics, the Atlas map and source changes, computed once and used
// by both the static first paint below and React (via the define). Pulse is
// built from accepted lifecycle evidence by scripts/build-pulse-artifact.mjs,
// which build:site runs before this config.
let pulseArtifact;
try {
  pulseArtifact = readGeneratedJson('pulse.json');
} catch {
  throw new Error('data/generated/pulse.json is missing: run `node --import tsx scripts/build-pulse-artifact.mjs --output data/generated` (build:site does this).');
}
const homeSurface: HomeSurface = buildHomeSurface({
  journeys: JOURNEYS,
  journeyHref: (id) => serializeHashUrl(normalizeViewState('atlas-map', { atlasJourney: id })),
  shownTopics: HOME_CONTENT.atlas.shownTopics,
  geometry: TERRITORY_GEOMETRY,
  areaTokens: Object.fromEntries(AREA_PRESENTATIONS.map((area) => [area.id, area.token])),
  pulse: pulseArtifact,
});
const homeMetrics = `${atlasScopeMetrics.compact.records} records · ${atlasScopeMetrics.compact.publications} sources`;

function formatBuildDate(value: string | undefined) {
  return value ? DATE_FORMATTER.format(new Date(value)) : 'local development build';
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] || character);
}

/** Must match HomeAtlasMap in HomePage.tsx exactly. */
function renderHomeMap() {
  const { map } = homeSurface;
  const area = (token: string) => `style="--ca-area-color-on-dark: var(${token}-on-dark);--home-area:var(${token}-on-dark)"`;
  const areas = map.areas.map(a => `<g role="button" tabindex="0" aria-pressed="false" aria-label="Select ${escapeHtml(homeAreaLabel(a.name.lines))}" data-home-area="${escapeHtml(a.id)}" ${area(a.token)}><path class="home-map__area" d="${a.d}"></path><text class="home-map__name" x="${a.name.x}" y="${a.name.y}">${a.name.lines.map((line,index)=>`<tspan x="${a.name.x}" dy="${index ? 34 : 0}">${escapeHtml(line)}</tspan>`).join('')}</text></g>`).join('');
  const marks = map.landmarks.map(l => `<g class="home-map__landmark" aria-hidden="true"><circle class="home-map__point" cx="${l.x}" cy="${l.y}" r="6"></circle><text class="home-map__alias" x="${l.x + 16}" y="${l.y + 8}">${escapeHtml(l.alias)}</text></g>`).join('');
  return `<svg role="group" aria-label="Atlas topics" preserveAspectRatio="xMidYMid meet" viewBox="${map.viewBox}"><path class="home-map__coast" d="${map.coast}"></path>${areas}${marks}</svg>`;
}

// Must match HomePage.tsx exactly: any difference here is a visible swap when
// React takes over the pre-rendered shell. tests/e2e/home-atlas-pulse.spec.mjs
// compares the two.
function renderStaticHome() {
  const link = (href: string, text: string) => `<a data-route="${escapeHtml(href)}" href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
  const updates = homeSurface.pulse.changes.map(change => `<li><time datetime="${change.date}">${escapeHtml(change.dateLabel)}</time><div><strong>${escapeHtml(change.title)}</strong><div class="home-briefing-actions">${link(change.href, change.linkLabel)}${change.download ? `<a href="${escapeHtml(change.download.href)}">${escapeHtml(change.download.label)}</a>` : ''}</div></div></li>`).join('');
  const topics = homeSurface.topics.map(topic => `<a id="home-topic-${escapeHtml(topic.id)}" tabindex="0" data-route-return-focus data-route="${escapeHtml(topic.href)}" href="${escapeHtml(topic.href)}">${escapeHtml(topic.label)}</a>`).join('');
  return `${renderSignalCover({metrics:atlasScopeMetrics,signals:atlasBrandSignals,sourceDate:formatBuildDate(globalThis.process.env.VITE_CONTROL_ATLAS_SOURCE_DATA_DATE)})}<section class="home-entry home-curated" data-visual-identity="universal-front-door" aria-labelledby="home-title"><div class="home-wrap">
    <div class="home-heading"><h1 id="home-title">${escapeHtml(HOME_CONTENT.headlineLead)} <span>${escapeHtml(HOME_CONTENT.headlineSignal)}</span></h1><div>
      <form class="home-search" data-home-search role="search" aria-label="Search the Library"><svg aria-hidden="true" width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg><input aria-label="Search Control Atlas" name="query" placeholder="ID, title or technology" type="search"><button type="submit">Search</button></form>
      <div class="examples">Try ${link('#/library?q=AC-2','AC-2')}${link('#/library?q=MySQL','MySQL')}${link('#/resources?q=STIG','STIG tools')}</div></div></div>
    <section class="home-cartography" aria-label="Atlas preview"><div class="home-map-stage home-map">${renderHomeMap()}
      <div class="home-map-inspector" aria-live="polite"><div><h2>Atlas</h2><p>${escapeHtml(SITE_COPY.routes.atlas.purpose)}</p></div><a data-route="#/atlas" href="#/atlas" aria-label="Open the Atlas">Open the Atlas →</a><button type="button" data-home-reset disabled>Reset map</button></div></div>
      <details class="home-topic-list" data-home-topics><summary>Browse Atlas topics</summary><nav aria-label="Atlas topics">${topics}</nav></details></section>
    <div class="home-editorial"><section aria-labelledby="home-pulse-heading"><div class="home-section-heading"><h2 id="home-pulse-heading">Pulse</h2>${link('#/pulse','All updates →')}</div>${updates ? `<ol class="home-briefing">${updates}</ol>` : `<p>${escapeHtml(HOME_CONTENT.pulse.quiet)}</p>`}</section>
      <aside class="home-resource-feature"><h2>Resources</h2><p>Checklist viewers, automated checks and practitioner communities.</p>${link('#/resources','Find your resources →')}</aside></div>
  </div></section>`;
}

function getBuildSha(): string {
  if (globalThis.process.env.VITE_CONTROL_ATLAS_BUILD_SHA) {
    return globalThis.process.env.VITE_CONTROL_ATLAS_BUILD_SHA;
  }
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return 'development';
  }
}

const RUNTIME_CACHE_VERSION = getBuildSha();

const interactiveDelivery = {
  interactive: new Set<string>(), warmup: new Set<string>(),
  renderer: new Set<string>(),
  recordSupport: new Set<string>(), resourceSupport: new Set<string>(),
};

export default defineConfig(({ command }) => ({
  resolve: { alias: [{ find: /^orbital-archive-no-01\/fonts\.css$/, replacement: command === 'build' ? '\0control-atlas-inline-fonts.css' : orbitalFonts.stylesheet }] },
  base: './',
  root: resolve(rootDir, 'src'),
  define: {
    "globalThis.__CONTROL_ATLAS_DATA_REVISION__": JSON.stringify(RUNTIME_CACHE_VERSION),
    "globalThis.__CONTROL_ATLAS_RECORD_DECISIONS_COMPILED__": "true",
    "globalThis.__CONTROL_ATLAS_RECORD_DECISIONS__": JSON.stringify(runtimeRecordTypeDispositions()),
    __CONTROL_ATLAS_AUTHORITY_TRACE_COMPILED__: 'true',
    __CONTROL_ATLAS_AUTHORITY_TRACE__: JSON.stringify(curatedAuthorityTraceEvidence(
      JSON.parse(readFileSync(resolve(rootDir, 'data/curated/authority-spine.json'), 'utf8')),
    )),
    __CONTROL_ATLAS_BUILD_ROUTE_CHOICES_COMPILED__: 'true',
    __CONTROL_ATLAS_BUILD_ROUTE_CHOICES__: JSON.stringify(buildRouteChoices(
      JSON.parse(readFileSync(resolve(rootDir, 'data/template-registry.json'), 'utf8')),
      JSON.parse(readFileSync(resolve(rootDir, 'data/compliance-workflows.json'), 'utf8')),
    )),
    'globalThis.__ATLAS_SCOPE_METRICS__': JSON.stringify(atlasScopeMetrics),
    'globalThis.__ATLAS_BRAND_SIGNALS__': JSON.stringify(atlasBrandSignals),
    'globalThis.__SIGNAL_COVER_SOURCE_DATE__': JSON.stringify(formatBuildDate(globalThis.process.env.VITE_CONTROL_ATLAS_SOURCE_DATA_DATE)),
    'globalThis.__HOME_SURFACE__': JSON.stringify(homeSurface),
    'globalThis.__LIBRARY_REFERENCE_DESTINATIONS__': JSON.stringify(libraryReferenceDestinations),
  },
  plugins: [
    {
      name: 'control-atlas-runtime-cache-version',
      transformIndexHtml(html) {
        const buildSha = RUNTIME_CACHE_VERSION;
        return {
          html: html
            .replace('<!-- CONTROL_ATLAS_HOME -->', renderStaticHome())
            .replace(
              '<!-- CONTROL_ATLAS_COPY -->',
              `<script id="control-atlas-copy" type="application/json">${JSON.stringify(FIRST_PAINT_ROUTE_COPY).replace(/</g, '\\u003c')}</script>`,
            )
            .replaceAll('CONTROL_ATLAS_PRODUCT_DESCRIPTION', escapeHtml(SITE_COPY.product.definition))
            .replaceAll('CONTROL_ATLAS_RELEASE_DATE', escapeHtml(formatBuildDate(globalThis.process.env.VITE_CONTROL_ATLAS_RELEASE_DATE)))
            .replaceAll('CONTROL_ATLAS_SOURCE_DATA_DATE', escapeHtml(formatBuildDate(globalThis.process.env.VITE_CONTROL_ATLAS_SOURCE_DATA_DATE)))
            .replaceAll('CONTROL_ATLAS_BUILD_SHA', escapeHtml(buildSha))
            .replaceAll('CONTROL_ATLAS_CACHE_VERSION', escapeHtml(RUNTIME_CACHE_VERSION)),
          tags: [
            {
              tag: 'meta',
              attrs: {
                name: 'control-atlas-runtime-cache-version',
                content: RUNTIME_CACHE_VERSION,
              },
              injectTo: 'head',
            },
            {
              tag: 'meta',
              attrs: {
                name: 'control-atlas-build-sha',
                content: buildSha,
              },
              injectTo: 'head',
            },
          ],
        };
      },
    },
    {
      name: 'record-delivery-boundaries',
      resolveId(id) { if (id === '\0control-atlas-inline-fonts.css') return id; },
      load(id) { if (id === '\0control-atlas-inline-fonts.css') return ''; },
      buildStart() {
        if (command !== 'build') return;
        for (const [digest, bytes] of orbitalFonts.fonts) {
          this.emitFile({ type: 'asset', fileName: `fonts/${digest}.woff2`, source: bytes });
        }
      },
      buildEnd(error) {
        if (error) return;
        const plan = planInteractiveDelivery(this.getModuleIds(), id => this.getModuleInfo(id), rootDir);
        interactiveDelivery.interactive = plan.interactive;
        interactiveDelivery.warmup = plan.warmup;
        interactiveDelivery.renderer = plan.renderer;
        interactiveDelivery.recordSupport = plan.recordSupport;
        interactiveDelivery.resourceSupport = plan.resourceSupport;
      },
      transformIndexHtml: {
        order: 'post',
        handler(_html, context) {
          if (!context.bundle) return [];
          return {
            html: inlineArrivalDelivery(inlineAnalyticsConsent(
              inlineAnalyticsStyles(inlineOrbitalFontStyles(_html, orbitalFonts.css),
                readFileSync(resolve(rootDir, 'src/public/analytics-consent.css'), 'utf8')),
              readFileSync(resolve(rootDir, 'src/public/analytics-consent.js'), 'utf8'),
            ), context.bundle, rootDir,
              { version: RUNTIME_CACHE_VERSION, shardCount: ATLAS_NEIGHBORHOOD_SHARD_COUNT },
              readFileSync(resolve(rootDir, 'src/public/progressive-shell.js'), 'utf8')),
            tags: [],
          };
        },
      },
      generateBundle(_options, bundle) {
        const report = verifyRecordDelivery(bundle, rootDir);
        this.emitFile({ type: 'asset', fileName: 'record-delivery-chunks.json', source: JSON.stringify(report, null, 2) });
      },
    },
    tailwindcss(),
    react(),
  ],
  build: {
    outDir: resolve(rootDir, 'dist/site'),
    emptyOutDir: globalThis.process.env.CONTROL_ATLAS_REUSE_STAGED_DATA !== '1',
    sourcemap: false,
    assetsDir: 'assets',
    rolldownOptions: {
      preserveEntrySignatures: false,
      output: {
        strictExecutionOrder: true,
        codeSplitting: { groups: recordChunkGroups(rootDir, interactiveDelivery) },
      },
    },
  },
}));

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import ts from 'typescript';
import { startRoutePrefetch, takeRouteResponse, waitForStaticRoutePaint, warmOrbitalFonts } from '../src/shared/route-prefetch.mjs';
import { recordBootstrapSources } from '../src/shared/record-source-bootstrap.mjs';
import { decompressArtifactResponse } from '../src/shared/gzip-response.mjs';
import { buildRouteChoices } from '../src/shared/build-route-choices.mjs';
import * as acceptance from '../src/shared/record-acceptance.mjs';
import { atlasNeighborhoodShardId, atlasNeighborhoodSourceIds, ATLAS_NEIGHBORHOOD_SHARD_COUNT } from '../src/app/atlas-neighborhood.mjs';
import { compactInlineScript, externalizeOrbitalFonts, inlineArrivalDelivery, inlineAnalyticsConsent, inlineAnalyticsStyles, inlineOrbitalFontStyles, HOME_SHELL_MODULES, ORBITAL_FONT_HASHES, planInteractiveDelivery, recordChunkGroups, RECORD_UI_MODULES, verifyRecordDelivery } from '../tools/record-delivery.mjs';

const require = createRequire(import.meta.url);
const css = readFileSync(require.resolve('orbital-archive-no-01/fonts.css'), 'utf8');
const consentSource = readFileSync(new URL('../src/public/analytics-consent.js', import.meta.url), 'utf8');
const progressiveShell = readFileSync(new URL('../src/public/progressive-shell.js', import.meta.url), 'utf8');
const root = '/workspace/control-atlas';

test('compiled record decisions preserve every semantic field and native audit reasons', async () => {
  const modules = Object.fromEntries(await Promise.all([
    'compare-capability', 'record-control-context', 'record-fact-labels', 'record-presentation',
  ].map(async name => [`./${name}.mjs`, await import(`../src/shared/${name}.mjs`)])));
  const source = readFileSync('src/shared/record-acceptance.mjs', 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const decisions = acceptance.runtimeRecordTypeDispositions();
  const run = compiled => {
    const exports = {};
    const context = { exports, require: name => modules[name],
      __CONTROL_ATLAS_RECORD_DECISIONS_COMPILED__: compiled,
      __CONTROL_ATLAS_RECORD_DECISIONS__: decisions };
    runInNewContext(code, context);
    return exports;
  };
  const native = run(false), compiled = run(true);
  assert.ok(Object.values(native.RECORD_TYPE_DISPOSITIONS).every(entry => typeof entry.reason === 'string' && entry.reason.length > 10));
  assert.ok(Object.values(compiled.RECORD_TYPE_DISPOSITIONS).every(entry => !Object.hasOwn(entry, 'reason')));
  for (const pair of acceptance.registeredRecordPairs()) {
    const original = native.dispositionFor(pair.catalogId, pair.recordType);
    const semantic = Object.fromEntries(Object.entries(original).filter(([key]) => key !== 'reason'));
    assert.equal(JSON.stringify(compiled.dispositionFor(pair.catalogId, pair.recordType)), JSON.stringify(semantic), pair.key);
    assert.equal(compiled.isRetiredRecordPair(pair.catalogId, pair.recordType), native.isRetiredRecordPair(pair.catalogId, pair.recordType), pair.key);
  }
  assert.deepEqual([...compiled.RETIRED_RECORD_TYPES].sort(), [...native.RETIRED_RECORD_TYPES].sort());
  const config = readFileSync('vite.config.ts', 'utf8');
  assert.match(config, /"globalThis\.__CONTROL_ATLAS_RECORD_DECISIONS_COMPILED__": "true"/);
  assert.match(config, /"globalThis\.__CONTROL_ATLAS_RECORD_DECISIONS__": JSON\.stringify\(runtimeRecordTypeDispositions\(\)\)/);
});

test('native and installed fallback gzip decoders retain complete artifact bytes', async () => {
  assert.equal(typeof DecompressionStream, 'function');
  const native = Object.getOwnPropertyDescriptor(globalThis, 'DecompressionStream');
  const bytes = Buffer.from(JSON.stringify({ fixture: ['Complete publisher text', { evidence: 'Exact reference', unknown: null }] }));
  try {
    for (const fallback of [false, true]) {
      if (fallback) Object.defineProperty(globalThis, 'DecompressionStream', { configurable: true, value: undefined });
      const response = await decompressArtifactResponse(new Response(new Uint8Array(gzipSync(bytes))));
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    }
  } finally {
    if (native) Object.defineProperty(globalThis, 'DecompressionStream', native);
    else Reflect.deleteProperty(globalThis, 'DecompressionStream');
  }
});

test('installed fallback rejects unavailable gzip contents rather than inventing data', async () => {
  const native = Object.getOwnPropertyDescriptor(globalThis, 'DecompressionStream');
  try {
    Object.defineProperty(globalThis, 'DecompressionStream', { configurable: true, value: undefined });
    await assert.rejects(decompressArtifactResponse(new Response(new Uint8Array([1, 2, 3]))));
  } finally {
    if (native) Object.defineProperty(globalThis, 'DecompressionStream', native);
    else Reflect.deleteProperty(globalThis, 'DecompressionStream');
  }
});
const fontAssets = () => Object.fromEntries([...externalizeOrbitalFonts(css).fonts].map(([digest, bytes]) => [
  `${digest}.woff2`, { type: 'asset', fileName: `${digest}.woff2`, source: bytes },
]));
const chunk = (fileName, modules, imports = []) => ({ type: 'chunk', fileName, name: fileName.replace(/\.js$/, ''), imports,
  code: 'export {};', isEntry: fileName === 'main.js',
  modules: Object.fromEntries(modules.map(id => [`${root}/${id}`, {}])) });
const bundle = () => ({
  'main.js': chunk('main.js', ['src/main.tsx']),
  'loader.js': chunk('loader.js', ['src/ui/lib/runtimeLoader.ts']),
  'record.js': chunk('record.js', ['src/ui/pages/ObjectDetailPage.tsx'], ['record-ui.js']),
  'compare.js': chunk('compare.js', ['src/ui/pages/ComparePage.tsx']),
  'record-ui.js': chunk('record-ui.js', ['src/ui/components/AppLink.tsx']),
  ...fontAssets(),
});

test('head delivery configures the parsed route shell before deferred modules, without waiting for DOMContentLoaded', () => {
  const geography = JSON.parse(readFileSync(new URL('../data/curated/atlas-territory-geography.json', import.meta.url), 'utf8'));
  const index = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const primaryMarkup = index.match(/<nav[^>]*class="primary-nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
  const primaryHrefs = [...primaryMarkup.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
  for (const hash of ['#/resources', '#/record/nist-800-53/AC-2', '#/']) {
    const listeners = new Map();
    // Each element owns its children and attributes. Unknown selectors return
    // null rather than silently manufacturing a shared element for every scope.
    const element = (tag, initial = {}, children = []) => {
      const attrs = new Map(Object.entries(initial));
      const classes = new Set(String(initial.class || '').split(/\s+/).filter(Boolean));
      const node = { tag, dataset: {}, children, parentElement: null, textContent: '', disabled: false, removed: false,
        setAttribute(name, value) { attrs.set(name, String(value)); },
        getAttribute(name) { return attrs.get(name) ?? null; },
        removeAttribute(name) { attrs.delete(name); },
        toggleAttribute(name, force = !attrs.has(name)) { if (force) attrs.set(name, ''); else attrs.delete(name); return force; },
        remove() { this.removed = true; },
        matches(selector) {
          if (selector.startsWith('.')) return classes.has(selector.slice(1));
          if (selector.startsWith('[')) return attrs.has(selector.slice(1, -1));
          return tag.toLowerCase() === selector.toLowerCase();
        },
        closest(selector) {
          for (let current = this; current; current = current.parentElement)
            if (selector.split(',').some(part => current.matches(part.trim()))) return current;
          return null;
        },
        querySelectorAll(selector) {
          const result = [];
          const visit = child => {
            if (child.removed) return;
            const matches = selector === '.primary-nav a[href]'
              ? child.tag === 'a' && child.getAttribute('href') !== null && child.parentElement?.matches('.primary-nav')
              : child.matches(selector);
            if (matches) result.push(child);
            child.children.forEach(visit);
          };
          this.children.forEach(visit);
          return result;
        },
        querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
      };
      node.classList = {
        contains: name => classes.has(name),
        toggle(name, force = !classes.has(name)) {
          if (force) classes.add(name); else classes.delete(name);
          attrs.set('class', [...classes].join(' '));
          return force;
        },
      };
      Object.defineProperty(node, 'hidden', { get: () => attrs.has('hidden'), set: value => { if (value) attrs.set('hidden', ''); else attrs.delete('hidden'); } });
      children.forEach(child => { child.parentElement = node; });
      return node;
    };
    const links = primaryHrefs.map(href => element('a', { href }));
    const globalQuery = element('form', { 'data-global-search': '' });
    const header = element('header', { 'data-static-header': '' }, [element('nav', { class: 'primary-nav' }, links), globalQuery]);
    const title = element('h1', { 'data-static-route-title': '' });
    const companions = element('nav', { 'data-static-resource-companions': '' });
    const shell = element('section', { 'data-static-route': '' }, [element('span', { 'data-static-route-eyebrow': '' }), title, element('p', { 'data-static-route-summary': '' }), companions]);
    const search = element('section', { 'data-static-search': '' }, [element('input', { 'data-static-search-input': '' })]);
    const areas = geography.territories.map(area => element('g', { 'data-home-area': area.id, 'aria-label': 'Select ' + area.name.lines.join(' '), 'aria-pressed': 'false' }, [element('path', { class: 'home-map__area' })]));
    const heading = element('h2');
    const purpose = element('p');
    const open = element('a', { href: '#/atlas', 'data-route': '#/atlas', 'aria-label': 'Open the Atlas' });
    const reset = element('button', { 'data-home-reset': '' });
    reset.disabled = true;
    const inspector = element('div', { class: 'home-map-inspector' }, [heading, purpose, open, reset]);
    const home = element('section', { class: 'home-curated' }, [element('svg', {}, areas), inspector]);
    const root = element('div', {}, [header, shell, search, element('div', { 'data-static-home': '' }, [home])]);
    assert.notEqual(title, heading);
    assert.notEqual(areas[0].querySelector('path'), areas[1].querySelector('path'));
    let parsed = false;
    const document = {
      readyState: 'loading',
      getElementById: id => id === 'root' && parsed ? root : null,
      addEventListener: (name, listener) => listeners.set(name, listener),
      removeEventListener: (name, listener) => { assert.equal(listeners.get(name), listener); listeners.delete(name); },
    };
    const location = { hash, origin: 'https://example.test' };
    runInNewContext(progressiveShell, { document, window: { location }, URL, URLSearchParams });
    assert.equal(root.dataset.staticRouteKind, undefined);
    assert.deepEqual([...listeners.keys()], ['click', 'keydown', 'readystatechange']);
    const click = listeners.get('click'), keydown = listeners.get('keydown');
    listeners.get('readystatechange')();
    assert.equal(listeners.size, 3, 'loading events must not consume the initialization');
    parsed = true;
    const fire = (type, target, key) => {
      let prevented = false;
      listeners.get(type)({ type, target, key, preventDefault() { prevented = true; } });
      return prevented;
    };
    const assertSelection = area => {
      const id = area?.getAttribute('data-home-area') || '';
      const name = area?.getAttribute('aria-label').replace(/^Select /, '') || '';
      assert.deepEqual(areas.map(node => node.getAttribute('aria-pressed')), areas.map(node => node === area ? 'true' : 'false'));
      for (const node of areas) assert.equal(node.querySelector('path').classList.contains('is-selected'), node === area);
      assert.equal(heading.textContent, name || 'Atlas');
      assert.equal(purpose.textContent, name ? `Explore publications about ${name.toLowerCase()}.` : 'Select a topic to explore related publications.');
      const href = id ? '#/atlas?atlasLimb=' + encodeURIComponent(id).replace(/%3A/g, ':') : '#/atlas';
      assert.equal(open.getAttribute('href'), href);
      assert.equal(open.getAttribute('data-route'), href);
      assert.equal(open.getAttribute('aria-label'), name ? `Open ${name}` : 'Open the Atlas');
      assert.equal(open.textContent, (name ? `Open ${name}` : 'Open the Atlas') + ' →');
      assert.equal(reset.disabled, !id);
      assert.equal(location.hash, hash, 'preview choices never navigate');
    };
    if (hash === '#/') {
      // Real head-registered delegates handle an SVG path before parser-ready.
      const risk = areas.find(area => area.getAttribute('data-home-area') === geography.territories.find(area => area.key === 'risk').id);
      const others = areas.filter(area => area !== risk);
      assert.equal(document.readyState, 'loading');
      assert.equal(fire('click', risk.querySelector('path')), true);
      assertSelection(risk);
      assert.equal(fire('keydown', others[0].querySelector('path'), 'Enter'), true);
      assertSelection(others[0]);
      assert.equal(fire('keydown', others[1], ' '), true);
      assertSelection(others[1]);
      assert.equal(fire('keydown', risk, 'ArrowDown'), false);
      assertSelection(others[1]);
      const nativeResourceLink = links.find(link => link.getAttribute('href') === '#/resources');
      assert.equal(fire('click', nativeResourceLink), false);
      assert.equal(fire('keydown', nativeResourceLink, 'Enter'), false);
      assert.equal(nativeResourceLink.getAttribute('href'), '#/resources');
      assertSelection(others[1]);
      assert.equal(fire('click', reset), true);
      assertSelection(null);
    }
    document.readyState = 'interactive';
    listeners.get('readystatechange')();
    assert.equal(listeners.size, 2, 'only the parser listener is removed after initialization');
    assert.equal(listeners.get('click'), click);
    assert.equal(listeners.get('keydown'), keydown);
    const current = hash === '#/' ? '#/' : hash === '#/resources' ? '#/resources' : '#/library';
    assert.deepEqual(links.map(link => link.getAttribute('aria-current')), primaryHrefs.map(href => href === current ? 'page' : null));
    assert.equal(header.getAttribute('data-view'), hash === '#/' ? 'home' : hash === '#/resources' ? 'resources' : 'record');
    assert.equal(globalQuery.hidden, hash === '#/', 'cold Home uses the same single main search as React');
    if (hash === '#/') {
      assert.equal(shell.removed, true);
      assert.equal(search.removed, true);
      assert.equal(fire('click', areas[0].querySelector('path')), true);
      assertSelection(areas[0]);
      assert.equal(fire('click', reset), true);
      assertSelection(null);
    } else {
      assert.equal(root.dataset.staticRouteKind, hash === '#/resources' ? 'resources' : 'record');
      assert.equal(title.textContent, hash === '#/resources' ? 'Resources' : 'AC-2');
      assert.equal(companions.hidden, hash !== '#/resources');
    }
  }
});

test('resolved static graph batches interactive code while preserving Home, warm-up and lazy page boundaries', () => {
  const id = path => `${root}/${path}`;
  const imports = new Map([
    [id('src/main.tsx'), [id('src/shared/navigation-events.ts')]],
    [id('src/ui/App.tsx'), [id('src/shared/navigation-events.ts'), id('src/ui/lib/hashRoutes.ts'), id('src/ui/components/TopNav.tsx'), id('src/ui/lib/recordRouteModule.ts')]],
    [id('src/ui/lib/runtimeLoader.ts'), [id('src/app/runtime.mjs')]],
    [id('src/ui/lib/hashRoutes.ts'), [id('src/shared/navigation-events.ts'), id('data/template-registry.json'), id('data/compliance-workflows.json'), id('data/curated/authority-spine.json')]],
    [id('src/ui/pages/ObjectDetailPage.tsx'), [id('node_modules/@tabler/icons-react/dist/esm/icons/IconBook2.mjs'), id('src/ui/components/RecordPublishedText.tsx')]],
    [id('src/ui/components/RecordPublishedText.tsx'), [id('src/ui/lib/publisherName.ts')]],
    [id('src/ui/pages/CommonsPage.tsx'), [id('src/ui/lib/commonsPresentation.ts'), id('src/ui/lib/publisherName.ts')]],
    [id('node_modules/react-dom/client.js'), [id('node_modules/react/index.js')]],
    [id('node_modules/@tabler/icons-react/dist/esm/icons/IconBook2.mjs'), [id('node_modules/react/index.js')]],
  ]);
  const ids = new Set([...imports.keys(), ...[...imports.values()].flat()]);
  const plan = planInteractiveDelivery(ids, key => ({ importedIds: imports.get(key) ?? [] }), root);
  // Exercise the real Vite hook without running a site build. A correct helper
  // plan is insufficient if the configuration drops a new cohort on the floor.
  const config = ts.createSourceFile('vite.config.ts', readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
  let initializer;
  let hook;
  const visit = node => {
    if (ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration => declaration.name.getText(config) === 'interactiveDelivery')) initializer = node;
    if (ts.isMethodDeclaration(node) && node.name.getText(config) === 'buildEnd') hook = node;
    ts.forEachChild(node, visit);
  };
  visit(config);
  assert.ok(initializer && hook, 'the actual Vite delivery initializer and hook must exist');
  const context = { rootDir: root, planInteractiveDelivery, result: null,
    graph: { getModuleIds: () => ids.values(), getModuleInfo: key => ({ importedIds: imports.get(key) ?? [] }) } };
  const code = `${initializer.getText(config)}\n(function (${hook.parameters.map(parameter => parameter.getText(config)).join(', ')}) ${hook.body.getText(config)}).call(graph);\nresult = interactiveDelivery;`;
  runInNewContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  for (const key of ['interactive', 'warmup', 'renderer', 'recordSupport', 'resourceSupport']) {
    assert.ok(context.result[key] instanceof Set || context.result[key]?.[Symbol.iterator], key);
    assert.deepEqual([...context.result[key]], [...plan[key]], `Vite must retain the resolved ${key} cohort`);
  }
  const groups = recordChunkGroups(root, plan);
  const shell = groups.find(group => group.name === 'interactive-shell');
  const warmup = groups.find(group => group.name === 'data-warmup');
  const renderer = groups.find(group => group.name === 'renderer');
  const recordUi = groups.find(group => group.name === 'record-ui');
  const resourcesUi = groups.find(group => group.name === 'resources-ui');
  for (const path of ['src/ui/components/RecordPublishedText.tsx', 'src/ui/lib/publisherName.ts']) {
    assert.equal(recordUi.test(id(path)), true, path);
    assert.equal(resourcesUi.test(id(path)), false, 'shared support has one owner');
  }
  assert.equal(resourcesUi.test(id('src/ui/lib/commonsPresentation.ts')), true);
  for (const group of [recordUi, resourcesUi]) {
    for (const path of ['src/main.tsx', 'src/ui/App.tsx', 'src/ui/lib/runtimeLoader.ts', 'src/ui/lib/recordRouteModule.ts', 'src/ui/pages/ObjectDetailPage.tsx', 'src/ui/pages/CommonsPage.tsx', 'node_modules/react/index.js']) {
      assert.equal(group.test(id(path)), false, path);
    }
  }
  for (const path of ['src/ui/App.tsx', 'src/ui/components/TopNav.tsx', 'node_modules/@tabler/icons-react/dist/esm/icons/IconBook2.mjs']) assert.equal(shell.test(id(path)), true, path);
  for (const path of ['node_modules/react-dom/client.js', 'node_modules/react/index.js']) {
    assert.equal(shell.test(id(path)), false, path);
    assert.equal(renderer.test(id(path)), true, path);
  }
  for (const path of ['data/template-registry.json', 'data/compliance-workflows.json', 'data/curated/authority-spine.json']) {
    for (const group of [warmup, shell, recordUi, resourcesUi]) assert.equal(group.test(id(path)), false, path);
  }
  for (const path of ['src/main.tsx', 'src/shared/navigation-events.ts', 'src/ui/lib/runtimeLoader.ts', 'src/ui/lib/hashRoutes.ts', 'src/ui/lib/recordRouteModule.ts', 'src/ui/pages/ObjectDetailPage.tsx', 'src/ui/pages/ComparePage.tsx']) assert.equal(shell.test(id(path)), false, path);
  assert.equal(warmup.test(id('src/ui/lib/runtimeLoader.ts')), true);
  assert.equal(warmup.test(id('src/app/runtime.mjs')), true);
  assert.equal(warmup.test(id('src/ui/lib/recordRouteModule.ts')), true, 'one shared cache arrives in the already-required React-free data chunk');
  assert.equal(plan.recordSupport.has(id('src/ui/lib/recordRouteModule.ts')), false);
  assert.equal(plan.resourceSupport.has(id('src/ui/lib/recordRouteModule.ts')), false);
  assert.equal(warmup.test(id('src/ui/pages/ObjectDetailPage.tsx')), false, 'the record page remains lazy');
  assert.equal(groups.find(group => group.name === 'home-shell').test(id('src/ui/lib/recordRouteModule.ts')), false, 'Home does not acquire the record cache');
  assert.equal(warmup.test(id('src/shared/navigation-events.ts')), false);
  assert.equal(warmup.test(id('node_modules/react/index.js')), false);
  assert.throws(() => planInteractiveDelivery([], () => null, root), /missing/);
});

test('first-paint fonts retain every declaration and warm their actual faces without new bytes', async () => {
  const external = externalizeOrbitalFonts(css);
  const html = inlineOrbitalFontStyles('<title>Control Atlas</title>', external.css);
  const inline = html.match(/<style data-orbital-fonts>([\s\S]*?)<\/style>/)[1];
  assert.equal(inline.replace(/\.\/fonts\/([a-f0-9]{64})\.woff2/g, './$1.woff2?no-inline'), external.css);
  assert.equal((inline.match(/@font-face/g) || []).length, 5);
  assert.throws(() => inlineOrbitalFontStyles('<title>Control Atlas</title>', '</style>'), /end tag/);
  assert.throws(() => inlineOrbitalFontStyles('<title>Control Atlas</title>', ''), /Incomplete/);
  const loads = [];
  warmOrbitalFonts({ fonts: { load: face => { loads.push(face); return face.startsWith('700') ? Promise.reject(new Error('fixture font retrieval failure')) : Promise.resolve([]); } } });
  warmOrbitalFonts({});
  await Promise.resolve();
  assert.deepEqual(loads, ['400 1em "IBM Plex Mono"', '600 1em "IBM Plex Mono"', '600 1em "Oswald"', '700 1em "Oswald"']);
});

test('actual Vite build hook emits exactly four pinned font assets and keeps dev emission off', () => {
  const config = ts.createSourceFile('vite.config.ts', readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
  let plugin;
  const visit = node => {
    if (ts.isObjectLiteralExpression(node) && node.properties.some(property => ts.isPropertyAssignment(property) && property.name.getText(config) === 'name' && property.initializer.getText(config) === "'record-delivery-boundaries'")) plugin = node;
    ts.forEachChild(node, visit);
  };
  visit(config);
  assert.ok(plugin);
  const method = name => plugin.properties.find(property => ts.isMethodDeclaration(property) && property.name.getText(config) === name);
  for (const command of ['build', 'serve']) {
    const emitted = [];
    const context = { command, orbitalFonts: externalizeOrbitalFonts(css), graph: { emitFile: file => emitted.push(file) }, id: '\0control-atlas-inline-fonts.css', result: null };
    const hook = method('buildStart');
    runInNewContext(ts.transpileModule(`(function() ${hook.body.getText(config)}).call(graph);`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
    assert.equal(emitted.length, command === 'build' ? 4 : 0);
    for (const asset of emitted) assert.equal(asset.fileName, `fonts/${createHash('sha256').update(asset.source).digest('hex')}.woff2`);
    for (const name of ['resolveId', 'load']) {
      const hook = method(name);
      runInNewContext(`result = (function(id) ${hook.body.getText(config)})(id);`, context);
      assert.equal(context.result, name === 'resolveId' ? '\0control-atlas-inline-fonts.css' : '');
    }
  }
});

test('inline delivery admits only its exact bytes and starts the renderer first on mirror record routes', async () => {
  const current = bundle();
  current['renderer.js'] = chunk('renderer.js', ['node_modules/react/index.js']);
  current['data-warmup.js'] = { ...current['loader.js'], fileName: 'data-warmup.js', name: 'data-warmup' };
  delete current['loader.js'];
  current['interactive-shell.js'] = chunk('interactive-shell.js', ['src/ui/App.tsx']);
  current['resources-detail.js'] = chunk('resources-detail.js', ['src/ui/pages/CommonsDetailPage.tsx']);
  const html = '<meta http-equiv="Content-Security-Policy" content="script-src \'self\'; style-src \'self\' \'unsafe-inline\';"><title>Control Atlas</title><script src="./progressive-shell.js"></script>';
  const shell = 'window.controlAtlasSyncFirstPaintShell = () => {};';
  const output = inlineArrivalDelivery(html, current, root, { version: 'fixture', shardCount: ATLAS_NEIGHBORHOOD_SHARD_COUNT }, shell);
  const source = output.match(/<script data-arrival-delivery>([\s\S]*?)<\/script>/)[1];
  const digest = createHash('sha256').update(source).digest('base64');
  assert.ok(output.includes(`'sha256-${digest}'`));
  assert.doesNotMatch(output.match(/script-src [^;]+;/)[0], /unsafe-inline/);
  assert.doesNotMatch(output, /src="\.\/progressive-shell/);
  assert.throws(() => inlineArrivalDelivery(html, current, root, { version: 'fixture', shardCount: 8 }, '</script>'), /end tag/);
  for (const hash of ['#/', '#/resources', '#/record/nist-800-53/AC-2']) {
    const links = [], requests = [], fonts = [];
    const document = { currentScript: { src: '' }, baseURI: 'https://example.test/mirror/',
      fonts: { load: face => { fonts.push(face); return Promise.resolve([]); } },
      createElement: () => ({}), head: { appendChild: link => links.push(link) }, addEventListener: () => {} };
    const environment = { document, location: { hash }, fetch: async url => { requests.push(url); return new Response('fixture'); } };
    runInNewContext(source, { ...environment, globalThis: environment, window: {}, URL, AbortController, setTimeout, clearTimeout });
    await Promise.resolve();
    if (hash.startsWith('#/record/')) {
      assert.equal(fonts.length, 0, 'record CSS chooses its actually used faces without forced weight requests');
      assert.equal(links[0].href, 'https://example.test/mirror/renderer.js');
      const hints = links.map(link => new URL(link.href).pathname);
      assert.deepEqual(hints, [
        '/mirror/renderer.js', '/mirror/data-warmup.js', '/mirror/interactive-shell.js',
        '/mirror/main.js', '/mirror/record.js', '/mirror/record-ui.js',
      ]);
      assert.ok(requests.every(url => url.startsWith('https://example.test/mirror/data/')));
    } else { assert.equal(links.length, 0); assert.equal(requests.length, 0); assert.equal(fonts.length, 4); }
  }
});

test('actual Vite HTML hook returns iterable tags and the bound pinned font and CSP source', () => {
  const config = ts.createSourceFile('vite.config.ts', readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
  let handler;
  const visit = node => {
    if (ts.isObjectLiteralExpression(node) && node.properties.some(property => ts.isPropertyAssignment(property) && property.name.getText(config) === 'name' && property.initializer.getText(config) === "'record-delivery-boundaries'")) {
      const transform = node.properties.find(property => property.name.getText(config) === 'transformIndexHtml');
      handler = transform.initializer.properties.find(property => property.name.getText(config) === 'handler');
    }
    ts.forEachChild(node, visit);
  };
  visit(config);
  assert.ok(handler);
  const current = bundle();
  current['renderer.js'] = chunk('renderer.js', ['node_modules/react/index.js']);
  current['data-warmup.js'] = { ...current['loader.js'], fileName: 'data-warmup.js', name: 'data-warmup' };
  delete current['loader.js'];
  current['interactive-shell.js'] = chunk('interactive-shell.js', ['src/ui/App.tsx']);
  current['resources-detail.js'] = chunk('resources-detail.js', ['src/ui/pages/CommonsDetailPage.tsx']);
  const environment = { result: null, inlineArrivalDelivery, inlineAnalyticsConsent, inlineAnalyticsStyles, inlineOrbitalFontStyles, rootDir: root,
    RUNTIME_CACHE_VERSION: 'fixture', ATLAS_NEIGHBORHOOD_SHARD_COUNT,
    orbitalFonts: externalizeOrbitalFonts(css), context: { bundle: current },
    html: readFileSync(new URL('../src/index.html', import.meta.url), 'utf8').replace('src="/analytics-consent.js"', 'src="./analytics-consent.js"'),
    resolve: (...parts) => parts.join('/'),
    readFileSync: path => {
      if (path === `${root}/src/public/analytics-consent.js`) return consentSource;
      if (path === `${root}/src/public/analytics-consent.css`) return readFileSync(new URL('../src/public/analytics-consent.css', import.meta.url), 'utf8');
      assert.equal(path, `${root}/src/public/progressive-shell.js`); return progressiveShell;
    } };
  const execute = () => runInNewContext(`result = (function(_html, context) ${handler.body.getText(config)})(html, context);`, environment);
  execute();
  assert.ok(Array.isArray(environment.result.tags));
  assert.deepEqual([...environment.result.tags], [], 'Vite iterates tags even when only HTML was changed');
  assert.match(environment.result.html, /<style data-orbital-fonts>/);
  assert.equal(environment.result.html.match(/<style data-inline-consent-style>([\s\S]*?)<\/style>/)[1], readFileSync(new URL('../src/public/analytics-consent.css', import.meta.url), 'utf8'));
  assert.match(environment.result.html, /<script data-arrival-delivery>/);
  assert.equal(environment.result.html.match(/<script[^>]*data-inline-consent>([\s\S]*?)<\/script>/)[1], compactInlineScript(consentSource));
  assert.doesNotMatch(environment.result.html, /<script[^>]*src=["'][^"']*analytics-consent/);
  assert.ok(environment.result.html.includes("'sha256-" + createHash('sha256').update(compactInlineScript(consentSource)).digest('base64') + "'"));
  assert.match(environment.result.html, /\.fonts\.load/);
  environment.context = {};
  execute();
  assert.deepEqual([...environment.result], [], 'development retains its ordinary stylesheet');
});

test('early route requests reuse exact cached responses and preserve Home and mirror paths', async () => {
  const config = { modules: ['assets/data-warmup.js', 'assets/interactive-shell.js'], routeModules: { record: ['assets/record.js', 'assets/interactive-shell.js'], 'resource-detail': ['assets/resource-detail.js'] }, version: 'fixture', shardCount: ATLAS_NEIGHBORHOOD_SHARD_COUNT };
  const links = [], requests = [];
  const environment = { location: { hash: '#/' }, document: {
    currentScript: { src: 'https://example.test/control-atlas/progressive-shell-delivery.js' },
    createElement: () => ({}), head: { appendChild: link => links.push(link) },
  }, fetch: async url => { requests.push(url); return new Response('fixture'); } };
  startRoutePrefetch(config, environment);
  assert.equal(links.length, 0);
  assert.equal(requests.length, 0);
  environment.location.hash = '#/record/nist-800-53/AC-2';
  startRoutePrefetch(config, environment);
  assert.deepEqual(requests, [
    'https://example.test/control-atlas/data/generated/catalog-bootstrap-record.json.gz?v=fixture',
    `https://example.test/control-atlas/data/generated/atlas-neighborhood/${atlasNeighborhoodShardId('nist-800-53:AC-2')}.json.gz?v=fixture`,
  ]);
  assert.ok(links.every(link => link.rel === 'modulepreload' && link.crossOrigin === 'anonymous'));
  assert.equal(links.length, 3, 'the selected route closure is hinted without duplicate shared modules');
  assert.equal(links.at(-1).href, 'https://example.test/control-atlas/assets/record.js');
  const responses = [...environment.__ATLAS_ROUTE_PREFETCH__.values()];
  startRoutePrefetch(config, environment);
  assert.equal(requests.length, 2);
  assert.equal(await (await responses[0]).text(), 'fixture');
  const priorLinks = links.length;
  environment.location.hash = '#/resources';
  startRoutePrefetch(config, environment);
  assert.equal(links.length, priorLinks, 'directory enhancement cannot compete with its existing first-paint masthead');
  assert.equal(requests.length, 2);
  environment.location.hash = '#/resources/resource/fixture';
  startRoutePrefetch(config, environment);
  assert.equal(links.at(-1).href, 'https://example.test/control-atlas/assets/resource-detail.js');
  await Promise.all(environment.__ATLAS_ROUTE_PREFETCH__.values());
  environment.location.hash = '#/record/%invalid/AC-2';
  startRoutePrefetch(config, environment);
  assert.equal(requests.length, 2);
});

test('static directory enhancement yields frame opportunities and has a background-tab deadline', async () => {
  const frames = new Map(), timers = new Map();
  let nextId = 0;
  const environment = {
    requestAnimationFrame: callback => { const id = ++nextId; frames.set(id, callback); return id; },
    cancelAnimationFrame: id => frames.delete(id),
    setTimeout: (callback, timeout) => { assert.equal(timeout, 1_000); const id = ++nextId; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id),
  };
  const advanceFrame = () => { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback()); };
  let ready = false;
  const paint = waitForStaticRoutePaint(environment).then(() => { ready = true; });
  advanceFrame();
  await Promise.resolve();
  assert.equal(ready, false);
  advanceFrame();
  await paint;
  assert.equal(ready, true);
  assert.equal(frames.size, 0);
  assert.equal(timers.size, 0);
  const background = waitForStaticRoutePaint(environment);
  const finish = [...timers.values()][0];
  finish();
  await background;
  assert.equal(frames.size, 0, 'the deadline cancels suspended frame callbacks');
  assert.equal(timers.size, 0);
});

test('static enhancement observes real content paint, buffered paint and deadline cleanup', async () => {
  for (const mode of ['pending', 'buffered', 'deadline']) {
    const frames = new Map(), timers = new Map();
    let nextId = 0, notify, disconnected = 0;
    class PaintObserver {
      static supportedEntryTypes = ['paint'];
      constructor(callback) { notify = callback; }
      observe(options) { assert.deepEqual(options, { type: 'paint', buffered: true }); }
      disconnect() { disconnected += 1; }
    }
    const environment = { PerformanceObserver: PaintObserver,
      performance: { getEntriesByName: name => { assert.equal(name, 'first-contentful-paint'); return mode === 'buffered' ? [{}] : []; } },
      requestAnimationFrame: callback => { const id = ++nextId; frames.set(id, callback); return id; },
      cancelAnimationFrame: id => frames.delete(id),
      setTimeout: callback => { const id = ++nextId; timers.set(id, callback); return id; }, clearTimeout: id => timers.delete(id) };
    const paint = waitForStaticRoutePaint(environment);
    if (mode === 'deadline') {
      [...timers.values()][0](); await paint;
      notify({ getEntries: () => [{ name: 'first-contentful-paint' }] });
      assert.equal(frames.size, 0, 'late paint cannot revive an expired observer');
    } else {
      if (mode === 'pending') {
        assert.equal(frames.size, 0);
        notify({ getEntries: () => [{ name: 'first-paint' }] }); assert.equal(frames.size, 0);
        notify({ getEntries: () => [{ name: 'first-contentful-paint' }] });
      }
      for (let index = 0; index < 2; index += 1) { const callbacks = [...frames.values()]; frames.clear(); callbacks.forEach(callback => callback()); }
      await paint;
    }
    assert.equal(timers.size, 0);
    assert.equal(frames.size, 0);
    assert.ok(mode === 'buffered' ? disconnected === 0 : disconnected > 0);
  }
});

test('early responses retain the consuming loader deadline after their headers resolve', async () => {
  let aborts = 0;
  let failBody;
  const body = new ReadableStream({ start(controller) { failBody = () => controller.error(new Error('body aborted')); } });
  const response = Object.assign(Promise.resolve(new Response(body)), { abort: () => { aborts += 1; failBody(); } });
  const pending = new Map([['fixture', response]]);
  const controller = new AbortController();
  assert.equal(takeRouteResponse(pending, 'missing', controller.signal), null);
  assert.equal(takeRouteResponse(pending, 'fixture', controller.signal), response);
  assert.equal(pending.size, 0);
  const reading = (await response).text();
  controller.abort();
  await assert.rejects(reading, /body aborted/);
  assert.equal(aborts, 1);
  const expired = new AbortController();
  expired.abort();
  let expiredAborts = 0;
  const already = Object.assign(Promise.resolve(new Response('fixture')), { abort: () => { expiredAborts += 1; } });
  takeRouteResponse(new Map([['fixture', already]]), 'fixture', expired.signal);
  assert.equal(expiredAborts, 1);
});

test('a direct IoT heading carries its draft workbooks even without a mapping edge', () => {
  const source = 'nist-iot-device-cybersecurity-requirement-catalogs';
  const ids = ['nist-iot-requirements-80053-mapping-draft', 'nist-iot-requirements-csf11-mapping-draft'];
  const records = { heading: { center_node: { source_id: source, metadata: {
    catalog_id: 'nist-iot-cybersecurity',
    source_fragments: [...ids, ids[0]].map(source_key => ({ source_key, field: 'capability' })),
  } }, edges: [] } };
  const expected = atlasNeighborhoodSourceIds(records);
  assert.deepEqual(expected, [source, ...ids]);
  const bootstrap = { record_bootstrap: 'catalog-bootstrap-record.json', record_source_delivery: 'neighborhood-v1', source_ids: expected };
  const cohort = { source_ids: expected, expected_source_ids: expected, sources: expected.map(id => ({ id })) };
  assert.deepEqual(recordBootstrapSources(bootstrap, source, cohort), cohort.sources);
  const changed = [source, ids[0], 'unrelated'];
  assert.throws(() => recordBootstrapSources(bootstrap, source, {
    ...cohort, source_ids: changed, sources: changed.map(id => ({ id })),
  }), /scope/);
});

test('cohort source registration requires all actual references and exact global admission', () => {
  const sources = [{ id: 'one', title: 'Full selected publisher text' }, { id: 'two', title: 'Full related publisher text' }];
  const bootstrap = { record_bootstrap: 'catalog-bootstrap-record.json', record_source_delivery: 'neighborhood-v1', source_ids: ['one', 'two', 'unrelated'] };
  const cohort = { source_ids: ['one', 'two'], expected_source_ids: ['one', 'two'], sources };
  assert.equal(recordBootstrapSources(bootstrap, 'one', cohort), sources);
  assert.deepEqual(recordBootstrapSources(bootstrap, '', { source_ids: [], expected_source_ids: [], sources: [] }), []);
  for (const invalid of [
    undefined,
    { ...cohort, sources: sources.slice(0, 1) },
    { ...cohort, source_ids: ['one'], sources: sources.slice(0, 1) },
    { ...cohort, source_ids: ['one', 'one'] },
    { ...cohort, source_ids: ['one', 'unrelated'] },
    { ...cohort, expected_source_ids: ['one', 'one'] },
    { ...cohort, sources: [sources[0], { id: 'unadmitted' }] },
  ]) assert.throws(() => recordBootstrapSources(bootstrap, 'one', invalid), /Record bootstrap source register/);
  assert.throws(() => recordBootstrapSources({ ...bootstrap, source_ids: ['one'] }, 'one', cohort), /scope/);
  assert.throws(() => recordBootstrapSources({ ...bootstrap, record_source_delivery: 'unrecognized' }, 'one', cohort), /capability/);
  for (const invalid of [{ ...bootstrap, record_bootstrap: undefined }, { ...bootstrap, sources }, { ...bootstrap, source_records: {} }]) {
    assert.throws(() => recordBootstrapSources(invalid, 'one', cohort), /capability/);
  }
});

test('atomic record bootstrap preserves every complete admitted source and legacy absence', () => {
  const sources = [{ id: 'one', title: 'Fixture', metadata: { currentness: null, reason: 'Not published' } }, { id: 'two', retained: ['full', 'metadata'] }];
  const bootstrap = { source_records: { one: 'one.json', two: 'two.json' }, sources };
  assert.equal(recordBootstrapSources(bootstrap, 'one'), sources);
  assert.equal(recordBootstrapSources(bootstrap, 'two')[1], sources[1]);
  assert.equal(recordBootstrapSources({ source_ids: ['one', 'two'], sources }, 'one'), sources);
  assert.equal(recordBootstrapSources({ source_records: bootstrap.source_records }, 'one'), null);
  for (const invalid of [
    { ...bootstrap, sources: {} },
    { sources, source_ids: ['one', 'one'] },
    { ...bootstrap, source_records: undefined },
    { ...bootstrap, sources: [sources[0]] },
    { ...bootstrap, sources: [sources[0], sources[0]] },
    { ...bootstrap, sources: [sources[0], { id: 'unadmitted' }] },
    { ...bootstrap, sources: undefined, record_bootstrap: 'catalog-bootstrap-record.json' },
    { ...bootstrap, record_bootstrap: 'unadmitted.json' },
  ]) assert.throws(() => recordBootstrapSources(invalid, 'one'), /Record bootstrap source register/);
  assert.throws(() => recordBootstrapSources(bootstrap, 'unadmitted'), /incomplete/);
});

test('compiled route choices preserve the real validator behavior without publication descriptions', () => {
  const templates = { templates: [{ name: 'Fixture form', supported_formats: ['xlsx', 'csv'], description: 'Not routing data' }] };
  const workflows = { workflows: [{ workflow_id: 'fixture-task', description: 'Not routing data' }] };
  const choices = buildRouteChoices(templates, workflows);
  assert.deepEqual(choices, { templates: [{ name: 'Fixture form', supported_formats: ['xlsx', 'csv'] }], workflowIds: ['fixture-task'] });
  const source = readFileSync(new URL('../src/ui/lib/buildRouteState.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const run = compiled => {
    const exports = {};
    const context = { exports, require: name => name.includes('template-registry') ? { __esModule: true, default: templates }
      : name.includes('compliance-workflows') ? { __esModule: true, default: workflows } : { buildRouteChoices },
    };
    if (compiled) {
      context.__CONTROL_ATLAS_BUILD_ROUTE_CHOICES__ = choices;
      context.__CONTROL_ATLAS_BUILD_ROUTE_CHOICES_COMPILED__ = true;
    }
    runInNewContext(code, context);
    return exports;
  };
  const baseline = run(false), compiled = run(true);
  for (const value of ['', 'Fixture form', 'unknown']) {
    assert.equal(compiled.isKnownBuildDocument(value), baseline.isKnownBuildDocument(value));
    for (const format of ['', 'csv', 'xlsx', 'unknown']) assert.equal(compiled.isValidBuildFormat(format, value), baseline.isValidBuildFormat(format, value));
  }
  for (const value of ['', 'fixture-task', 'unknown']) assert.equal(compiled.isKnownBuildTask(value), baseline.isKnownBuildTask(value));
});

test('finite groups coalesce shared record UI and exact icons without capturing dependencies', () => {
  const groups = recordChunkGroups(root);
  const ui = groups.find(group => group.name === 'record-ui');
  const icons = groups.find(group => group.name === 'record-icons');
  assert.ok(RECORD_UI_MODULES.every(path => ui.test(`${root}/${path}`)));
  assert.equal(ui.test(`${root}/src/ui/lib/taxonomyContext.ts`), true);
  assert.equal(icons.test(`${root}/node_modules/@tabler/icons-react/dist/esm/icons/IconBook2.mjs`), true);
  for (const path of [
    'src/main.tsx', 'src/ui/App.tsx', 'src/ui/lib/runtimeLoader.ts', 'src/ui/lib/recordRouteModule.ts',
    'src/app/runtime.mjs', 'src/shared/record-control-context.mjs',
    'src/ui/pages/ObjectDetailPage.tsx', 'src/ui/pages/ComparePage.tsx', 'src/ui/pages/TemplatesPage.tsx',
    'src/ui/lib/compareExport.ts', 'node_modules/react/index.js',
    'node_modules/@tabler/icons-react/dist/esm/createReactComponent.mjs',
    'node_modules/@tabler/icons-react/dist/esm/icons/IconHome.mjs',
    'node_modules/@xyflow/react/dist/esm/index.js',
  ]) {
    for (const group of [ui, icons]) assert.equal(group.test(`${root}/${path}`), false, path);
  }
  for (const group of [ui, icons]) {
    assert.equal(group.includeDependenciesRecursively, false);
    assert.equal(group.entriesAware, false);
    assert.equal(group.minShareCount, 1);
  }
  const windowsGroups = recordChunkGroups('C:\\work\\control-atlas');
  const windowsUi = windowsGroups.find(group => group.name === 'record-ui');
  const windowsIcons = windowsGroups.find(group => group.name === 'record-icons');
  assert.equal(windowsUi.test('C:\\work\\control-atlas\\src\\ui\\components\\AppLink.tsx'), true);
  assert.equal(windowsUi.test('C:\\work\\control-atlas\\src\\shared\\record-control-context.mjs'), false);
  assert.equal(windowsIcons.test('C:\\work\\control-atlas\\node_modules\\@tabler\\icons-react\\dist\\esm\\icons\\IconBook2.mjs'), true);
});

test('font delivery changes only URLs and preserves all five declarations and exact pinned bytes', () => {
  const result = externalizeOrbitalFonts(css);
  assert.equal(result.fonts.size, 4);
  assert.equal((result.css.match(/@font-face/g) || []).length, 5);
  assert.equal((result.css.match(/font-display:swap/g) || []).length, 5);
  const originalDeclarations = css.replace(/url\([^)]*\)/g, 'url(FONT)');
  const deliveredDeclarations = result.css.replace(/url\([^)]*\)/g, 'url(FONT)');
  assert.equal(deliveredDeclarations, originalDeclarations);
  const declared = [...result.css.matchAll(/\.\/([a-f0-9]{64})\.woff2\?no-inline/g)].map(match => match[1]);
  assert.deepEqual(declared, ORBITAL_FONT_HASHES);
  for (const [digest, bytes] of result.fonts) {
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
    assert.equal(bytes.subarray(0, 4).toString('ascii'), 'wOF2');
  }
  assert.throws(() => externalizeOrbitalFonts(css.replace(/base64,./, 'base64,!')), /changed/);
  assert.throws(() => externalizeOrbitalFonts(`${css}\n@font-face{src:url(data:font/woff2;base64,d09GMg==);}`), /changed/);
});

test('Home group contains only its finite non-React shell closure', () => {
  const home = recordChunkGroups(root).find(group => group.name === 'home-shell');
  assert.ok(HOME_SHELL_MODULES.every(path => home.test(`${root}/${path}`)));
  assert.equal(home.test('\0vite/preload-helper.js'), true);
  for (const path of [
    'src/main.tsx', 'src/ui/App.tsx', 'src/ui/pages/HomePage.tsx', 'src/ui/pages/ObjectDetailPage.tsx',
    'src/ui/lib/runtimeLoader.ts', 'src/app/runtime.mjs', 'node_modules/react/index.js',
    ...RECORD_UI_MODULES,
  ]) assert.equal(home.test(`${root}/${path}`), false, path);
  assert.equal(home.includeDependenciesRecursively, false);
  assert.equal(home.entriesAware, false);
  assert.equal(home.minShareCount, 1);
});

test('Home emitted entry budget counts a facade and every shared module', () => {
  const current = bundle();
  current['main.js'].isEntry = false;
  current['entry.js'] = { ...chunk('entry.js', [], ['main.js']), isEntry: true };
  current['main.js'].imports.push('runtime.js');
  current['runtime.js'] = chunk('runtime.js', []);
  assert.equal(verifyRecordDelivery(current, root).homeEntryClosures[0].chunks.length, 3);
  current['main.js'].imports.push('presentation.js');
  current['presentation.js'] = chunk('presentation.js', ['src/shared/atlas-presentation.ts']);
  assert.throws(() => verifyRecordDelivery(current, root), /Home entry exceeds three module scripts/);
});

test('emitted graph rejects UI in Home or data warm-up, merged pages, and changed font bytes', () => {
  const valid = bundle();
  const report = verifyRecordDelivery(valid, root);
  assert.equal(report.pages.length, 2);
  assert.equal(report.fontHashes.length, 4);
  assert.deepEqual(report.homeEntryClosures[0], { entry: 'main.js', chunks: [{
    file: 'main.js', name: 'main', bytes: 10, imports: [], modules: ['src/main.tsx'],
  }] });
  const facade = bundle();
  facade['main.js'].isEntry = false;
  facade['entry.js'] = { ...chunk('entry.js', [], ['main.js']), isEntry: true };
  assert.deepEqual(verifyRecordDelivery(facade, root).homeEntryClosures[0].chunks.map(entry => entry.file), ['entry.js', 'main.js']);
  facade['entry.js'].imports.push('react.js');
  facade['react.js'] = chunk('react.js', ['node_modules/react/index.js']);
  assert.throws(() => verifyRecordDelivery(facade, root), /Home entry statically imports route UI or React/);
  for (const name of ['main.js', 'loader.js']) {
    const contaminated = bundle();
    contaminated[name].imports.push('record-ui.js');
    assert.throws(() => verifyRecordDelivery(contaminated, root), /statically imports route UI/);
    const react = bundle();
    react[name].imports.push('react.js');
    react['react.js'] = chunk('react.js', ['node_modules/react/index.js']);
    assert.throws(() => verifyRecordDelivery(react, root), /statically imports route UI/);
    const descriptions = bundle();
    descriptions[name].modules[`${root}/data/compliance-workflows.json`] = { renderedLength: 100 };
    assert.throws(() => verifyRecordDelivery(descriptions, root), /includes full task descriptions/);
  }
  const merged = bundle();
  merged['record.js'].modules[`${root}/src/ui/pages/ComparePage.tsx`] = {};
  delete merged['compare.js'];
  assert.throws(() => verifyRecordDelivery(merged, root), /Page entries were coalesced/);
  const directory = bundle();
  directory['resources-ui.js'] = { ...chunk('resources-ui.js', ['src/content/copy.mjs']), name: 'resources-ui' };
  directory['record-ui.js'].imports.push('resources-ui.js');
  directory['record.js'].imports.push('record-ui.js');
  assert.throws(() => verifyRecordDelivery(directory, root), /Record arrival statically imports the Resources directory UI/);
  const changed = bundle();
  delete changed[`${ORBITAL_FONT_HASHES[0]}.woff2`];
  assert.throws(() => verifyRecordDelivery(changed, root), /font asset was omitted/);
});

test('existing data preloader is queued before the record route import and every budget stays strict', () => {
  const main = readFileSync('src/main.tsx', 'utf8');
  const warm = main.slice(main.indexOf('function warmInteractiveRoute()'), main.indexOf('async function start()'));
  assert.ok(warm.indexOf("import('./ui/lib/runtimeLoader')") < warm.indexOf('recordRouteModule.load()'));
  assert.match(warm, /const dataModules = Promise\.all/);
  assert.ok(warm.indexOf("import('./ui/lib/runtimeLoader')") < warm.indexOf('void loadReactModules()'));
  assert.ok(warm.indexOf('void loadReactModules()') < warm.indexOf('preloader = await dataModules'));
  assert.match(warm, /void runtime\.preloadRuntimeArtifacts/);
  assert.doesNotMatch(warm, /await runtime\.preloadRuntimeArtifacts/);
  assert.doesNotMatch(main, /import \{ recordRouteModule \} from/);
  assert.match(main, /await warmInteractiveRoute\(\);[\s\S]*void bootReactApp\(\);/);
  const config = JSON.parse(readFileSync('.lighthouserc.ci.json', 'utf8'));
  assert.equal(config.ci.collect.numberOfRuns, 3);
  assert.equal(config.ci.collect.url.length, 3);
  assert.deepEqual(config.ci.assert.assertions['largest-contentful-paint'], ['error', { maxNumericValue: 2500, aggregationMethod: 'median' }]);
  assert.deepEqual(config.ci.assert.assertions['total-blocking-time'], ['error', { maxNumericValue: 200, aggregationMethod: 'median' }]);
  assert.deepEqual(config.ci.assert.assertions['cumulative-layout-shift'], ['error', { maxNumericValue: 0.1, aggregationMethod: 'median' }]);
});


test('consent inlining preserves actual source bytes, attributes, position and an exact CSP hash', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const original = readFileSync(new URL('../src/public/analytics-consent.js', import.meta.url));
  const source = original.toString('utf8');
  const result = inlineAnalyticsConsent(html, source);
  const match = result.match(/(<script[^>]*data-inline-consent>)([\s\S]*?)<\/script>/);
  assert.ok(match);
  assert.equal(match[2], compactInlineScript(source));
  assert.ok(gzipSync(match[2]).length < gzipSync(original).length, 'the delivered script reduces first-response bytes');
  assert.ok(match[1].includes('data-hostname="atlas.rambulls.dev"'));
  assert.ok(match[1].includes(html.match(/data-token="[^"]+"/)[0]));
  assert.equal((result.match(/data-inline-consent/g) || []).length, 1);
  assert.doesNotMatch(result, /<script[^>]*src=["'][^"']*analytics-consent/);
  const policy = result.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.ok(policy.includes("'sha256-" + createHash('sha256').update(match[2]).digest('base64') + "'"));
  assert.doesNotMatch(policy.match(/script-src[^;]*/)[0], /unsafe-inline|unsafe-eval/);
  assert.ok(result.indexOf('http-equiv="Content-Security-Policy"') < result.indexOf('data-inline-consent'));
  assert.ok(result.indexOf('analytics-consent.css') < result.indexOf('data-inline-consent'));
  assert.ok(result.indexOf('data-inline-consent') < result.indexOf('</head>'));
  assert.throws(() => inlineAnalyticsConsent(result, source), /exactly one external|unchanged external/);
});

test('consent inlining fails closed for ambiguous tags, mutated bytes and insufficient CSP', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const source = readFileSync(new URL('../src/public/analytics-consent.js', import.meta.url), 'utf8');
  const tag = html.match(/<script defer src="\/analytics-consent.js"[^>]*><\/script>/)[0];
  for (const value of ['', null, undefined]) assert.throws(() => inlineAnalyticsConsent(html, value), /nonempty source/);
  for (const value of ['</script><script>bad()</script>', '<ScRiPt>bad</ScRiPt>', source + '\r\n', source + '\u0000'])
    assert.throws(() => inlineAnalyticsConsent(html, value), /exact LF/);
  for (const value of [html.replace(tag, ''), html + tag, html.replace('src="/analytics-consent.js"', 'src="/analytics-consent.js?v=other"'), html.replace(/data-token="[^"]+"/, '')])
    assert.throws(() => inlineAnalyticsConsent(value, source), /external consent|unchanged external/);
  const meta = html.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)[0];
  for (const value of [html.replace(meta, ''), html + meta, html.replace(meta, '').replace('</head>', meta + '</head>')])
    assert.throws(() => inlineAnalyticsConsent(value, source), /preceding CSP/);
  for (const policy of ["default-src 'self';", "script-src 'self' 'unsafe-inline';", "script-src 'self' 'unsafe-eval';", "script-src 'self';script-src 'self';", "script-src 'self';script-src-elem 'self';", "default-src 'self';default-src 'none';script-src 'self';"])
    assert.throws(() => inlineAnalyticsConsent(html.replace(meta, `<meta http-equiv="Content-Security-Policy" content="${policy}">`), source), /strict script-src|unambiguous CSP/);
});


test('consent delivery accepts the exact Vite public-base rewrite without accepting another URL', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const transformed = html.replace('src="/analytics-consent.js"', 'src="./analytics-consent.js"');
  const source = readFileSync(new URL('../src/public/analytics-consent.js', import.meta.url), 'utf8');
  const output = inlineAnalyticsConsent(transformed, source);
  assert.equal(output.match(/<script[^>]*data-inline-consent>([\s\S]*?)<\/script>/)[1], compactInlineScript(source));
  assert.doesNotMatch(output, /<script[^>]*src=["'][^"']*analytics-consent/);
  for (const path of ['../analytics-consent.js', './analytics-consent.js?other', 'https://example.test/analytics-consent.js']) {
    assert.throws(() => inlineAnalyticsConsent(html.replace('src="/analytics-consent.js"', `src="${path}"`), source), /unchanged external/);
  }
});

test('consent stylesheet inlining preserves exact bytes, cascade position, CSP and served source', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/public/analytics-consent.css', import.meta.url), 'utf8');
  const output = inlineAnalyticsStyles(html, css);
  const style = output.match(/<style data-inline-consent-style>([\s\S]*?)<\/style>/g);
  assert.equal(style.length, 1);
  assert.equal(style[0], '<style data-inline-consent-style>' + css + '</style>');
  assert.equal(output.replace(style[0], '<link rel="stylesheet" href="/analytics-consent.css">'), html);
  assert.equal(output.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)[0], html.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)[0]);
  assert.doesNotMatch(output, /<link[^>]*analytics-consent\.css/);
  assert.equal(inlineAnalyticsStyles(html.replace('href="/analytics-consent.css"', 'href="./analytics-consent.css"'), css), output);
  for (const invalid of ['', null, undefined]) assert.throws(() => inlineAnalyticsStyles(html, invalid), /nonempty/);
  for (const invalid of [css + '\r', css + '\u0000', css + '</style>']) assert.throws(() => inlineAnalyticsStyles(html, invalid), /exact LF/);
  for (const invalid of ['@import "other.css";', 'body { background: url(./image.png); }']) assert.throws(() => inlineAnalyticsStyles(html, invalid), /URL dependencies/);
  for (const invalid of [output, html.replace('href="/analytics-consent.css"', 'href="https://example.test/analytics-consent.css"')]) assert.throws(() => inlineAnalyticsStyles(invalid, css), /unchanged stylesheet/);
  assert.throws(() => inlineAnalyticsStyles(html.replace("style-src 'self' 'unsafe-inline'", "style-src 'self'"), css), /inline style policy/);
  assert.throws(() => inlineAnalyticsStyles(html.replace("style-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'; style-src-elem 'self'"), css), /inline style policy/);
});


test('inline minification preserves observable script behavior and rejects invalid input', () => {
  const source = `(() => {
    const events = [];
    const state = { get value() { events.push('read'); return 3; } };
    window.openWorkspace = () => { events.push(state.value); return events.slice(); };
    window.results = window.openWorkspace();
  })();`;
  const run = code => {
    const window = {};
    runInNewContext(code, { window });
    return JSON.stringify([window.results, window.openWorkspace()]);
  };
  assert.equal(run(compactInlineScript(source)), run(source));
  assert.throws(() => compactInlineScript('function {'), /minification failed/);
});

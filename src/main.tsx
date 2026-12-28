import { connectSignalCover } from './shared/signal-cover-controller';
import {
  beginRouteTransition,
  completeRouteTransition,
  requestSearchOverlayOpen,
  notifyRouteCommitted,
  ROUTE_COMMITTED_EVENT,
  ROUTE_TRANSITION_END_EVENT,
  SEARCH_RESULTS_FOCUS_EVENT,
} from './shared/navigation-events';
import { beginRouteRestoration, connectRouteRestoration, connectHomeDisclosure, rememberHomeArea, getNavigationKey, nextNavigationKey, saveScrollPosition, rememberActivatedNavigationOrigin, trackStaticHeaderPress } from './ui/lib/homeDisclosure';
import { waitForStaticRoutePaint } from './shared/route-prefetch.mjs';
// Orbital Archive No. 01 is the visual authority, not a copied palette. The
// official release supplies the base recipes, DTCG tokens, and embedded fonts;
// Control Atlas styles below are semantic/product adapters only.
import 'orbital-archive-no-01/css';
import 'orbital-archive-no-01/fonts.css';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/components.css';
import '../styles/surfaces.css';
import '../styles/tailwind.css';
import '../styles/orbital.css';
// Record styles ship with the first stylesheet. As a route chunk they were
// found only after the record script ran, which delayed the record text.
import '../styles/record-detail.css';
import '../styles/research.css';

// Anti-framing guard (TRUST-002): GitHub Pages cannot send response headers,
// so frame-ancestors/X-Frame-Options are unavailable. Break out of hostile
// frames before doing any other work; a cross-origin top throws on access,
// in which case hide the document instead.
if (window.top !== null && window.self !== window.top) {
  try {
    window.top.location.replace(window.self.location.href);
  } catch {
    document.documentElement.hidden = true;
  }
}

const rootElement = document.getElementById('root');
const reactRootElement = rootElement?.querySelector<HTMLElement>('[data-react-root]');

if (!rootElement || !reactRootElement) {
  throw new Error('Control Atlas root elements are missing.');
}

let reactBoot: Promise<boolean> | null = null;
let reactModules: Promise<
  [
    typeof import('react'),
    typeof import('react-dom/client'),
    typeof import('./ui/App'),
  ]
> | null = null;
function isPlainPrimaryNavigation(event: Event) {
  if (!(event instanceof MouseEvent)) return false;
  const target = event.currentTarget as HTMLAnchorElement | null;
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    target?.target !== '_blank' &&
    !target?.hasAttribute('download')
  );
}

function isHomeHash() {
  const route = window.location.hash.replace(/^#/, '');
  return route === '' || route === '/' || route.startsWith('/?');
}

function isSearchHash() {
  return window.location.hash.replace(/^#/, '').startsWith('/library');
}

function staticSearchQuery() {
  const hash = window.location.hash.replace(/^#/, '');
  const queryIndex = hash.indexOf('?');
  if (queryIndex === -1) return '';
  return new URLSearchParams(hash.slice(queryIndex + 1)).get('q') || '';
}

type StaticRouteIdentity = {
  eyebrow: string;
  kind: string;
  summary: string;
  title: string;
};

declare global {
  interface Window {
    controlAtlasProgressiveRouteIdentity?: () => StaticRouteIdentity | null;
    controlAtlasSyncFirstPaintShell?: () => void;
  }
}

function progressiveRouteIdentity(): StaticRouteIdentity | null {
  return window.controlAtlasProgressiveRouteIdentity?.() ?? null;
}

function syncStaticRouteShell() {
  const shell = rootElement.querySelector<HTMLElement>('[data-static-route]');
  if (!shell) return;
  const identity = progressiveRouteIdentity();
  if (identity) {
    rootElement.dataset.staticRouteKind = identity.kind;
    shell.querySelector<HTMLElement>('[data-static-resource-companions]')?.toggleAttribute('hidden', identity.kind !== 'resources');
    const eyebrow = shell.querySelector<HTMLElement>('[data-static-route-eyebrow]');
    const title = shell.querySelector<HTMLElement>('[data-static-route-title]');
    const summary = shell.querySelector<HTMLElement>('[data-static-route-summary]');
    if (eyebrow && eyebrow.textContent !== identity.eyebrow) {
      eyebrow.textContent = identity.eyebrow;
    }
    if (title && title.textContent !== identity.title) {
      title.textContent = identity.title;
    }
    if (summary && summary.textContent !== identity.summary) {
      summary.textContent = identity.summary;
    }
  } else {
    delete rootElement.dataset.staticRouteKind;
  }
  const active =
    !isHomeHash() && !isSearchHash() &&
    (rootElement.dataset.routeHydrated !== 'true' || identity?.kind === 'resources');
  shell.toggleAttribute('hidden', !active);
  if (!active) {
    delete rootElement.dataset.staticRouteActive;
    return;
  }
  if (rootElement.dataset.routeHydrated !== 'true') rootElement.dataset.staticRouteActive = 'true';
  shell.removeAttribute('aria-hidden');
  shell.removeAttribute('inert');
  if (rootElement.dataset.routeHydrated !== 'true') shell.setAttribute('role', 'status');
  else shell.removeAttribute('role');
}

function observeRouteHydration() {
  const reactRouteOwnsSurface = (app: HTMLElement) =>
    ['true', 'partial', 'error'].includes(app.dataset.appReady || '');
  const markHydrated = () => {
    const app = reactRootElement.querySelector<HTMLElement>('#app');
    if (!app || !reactRouteOwnsSurface(app)) return false;
    // A static route can be ready before its lazy page has committed. Keep the
    // first-paint identity until real content (or its recovery UI) owns it.
    if (reactRootElement.querySelector('[data-route-suspense-pending="true"]')) {
      return false;
    }
    if (
      app.dataset.appReady !== 'error' &&
      app.dataset.view === 'atlas-map' &&
      app.dataset.hasSubject === 'true' &&
      !reactRootElement.querySelector('[data-route-content-ready="true"]')
    ) {
      return false;
    }
    rootElement.dataset.routeHydrated = 'true';
    delete rootElement.dataset.staticRouteActive;
    const workspace = reactRootElement.querySelector<HTMLElement>('#workspace');
    if (workspace && workspace.dataset.routeTransitionInert !== 'true') workspace.inert = false;
    const shell = rootElement.querySelector<HTMLElement>('[data-static-route]');
    if (rootElement.dataset.staticRouteKind === 'resources') {
      rootElement.dataset.staticRoutePersistent = 'resources';
      shell?.removeAttribute('role');
    }
    else shell?.remove();
    return true;
  };
  const scheduleHydration = () => {
    const app = reactRootElement.querySelector<HTMLElement>('#app');
    if (!app || !reactRouteOwnsSurface(app)) return;
    if (markHydrated()) observer.disconnect();
  };
  const observer = new MutationObserver(() => {
    scheduleHydration();
  });
  observer.observe(reactRootElement, {
    attributes: true,
    attributeFilter: ['data-app-ready'],
    childList: true,
    subtree: true,
  });
  scheduleHydration();
  window.setTimeout(() => {
    if (markHydrated()) observer.disconnect();
  }, 15_000);
}

function rememberStaticHome() {
  const selected = rootElement.querySelector<HTMLElement>('[data-static-home] [data-home-area][aria-pressed="true"]');
  rememberHomeArea(getNavigationKey(), selected?.dataset.homeArea || '');
}

function navigateFromStaticHome(target: string) {
  if (!beginRouteTransition("Opening Control Atlas", target)) return;
  if (window.location.hash !== target) {
    saveScrollPosition();
    rememberStaticHome();
    window.history.pushState(
      { controlAtlasInternalNavigation: true, caNavKey: nextNavigationKey() },
      '', target,
    );
    notifyRouteCommitted();
  }
  void bootReactApp();
}

let cancelSearchResultsFocus = () => {};
function focusSearchResultsWhenReady() {
  cancelSearchResultsFocus();
  const requestedHash = window.location.hash;
  let canceled = false;
  let observer: MutationObserver | null = null;
  let timeout = 0;
  const interrupts = ["pointerdown", "keydown", "wheel", "touchstart"];
  const cleanup = () => {
    canceled = true;
    observer?.disconnect();
    window.removeEventListener(ROUTE_TRANSITION_END_EVENT, focusResults);
    for (const type of interrupts) window.removeEventListener(type, interrupt, true);
    window.clearTimeout(timeout);
  };
  const interrupt = (event: Event) => { if (event.isTrusted) cleanup(); };
  cancelSearchResultsFocus = cleanup;
  const focusResults = () => {
    if (canceled) return false;
    if (window.location.hash !== requestedHash) { cleanup(); return false; }
    const results = reactRootElement.querySelector<HTMLElement>('#library-results');
    if (!results || results.closest('[inert]')) return false;
    results.focus();
    if (document.activeElement !== results) return false;
    cleanup();
    return true;
  };
  if (focusResults()) return;
  for (const type of interrupts) window.addEventListener(type, interrupt, { capture: true, passive: true });

  observer = new MutationObserver(() => {
    focusResults();
  });
  observer.observe(reactRootElement, {
    attributes: true,
    childList: true,
    subtree: true,
  });
  window.addEventListener(ROUTE_TRANSITION_END_EVENT, focusResults);
  timeout = window.setTimeout(cleanup, 15_000);
}

function connectStaticSearch() {
  rootElement
    .querySelector<HTMLElement>('[data-static-search-catalog]')
    ?.addEventListener('click', () => navigateFromStaticHome('#/library'));
  rootElement
    .querySelector<HTMLFormElement>('[data-static-search-form]')
    ?.addEventListener('submit', (event) => {
      event.preventDefault();
      const input = rootElement.querySelector<HTMLInputElement>(
        '[data-static-search-input]',
      );
      const query = input?.value.trim() || '';
      const target = `#/library${query ? `?q=${encodeURIComponent(query)}` : ''}`;
      focusSearchResultsWhenReady();
      navigateFromStaticHome(target);
    });
}

function syncProgressiveShell() {
  const home = isHomeHash();
  const search = isSearchHash();
  rootElement.dataset.reactActive =
    rootElement.dataset.reactShellReady === 'true' ? 'true' : 'false';
  if (rootElement.dataset.progressiveShellReleased === 'true') {
    delete rootElement.dataset.staticRouteActive;
    if (rootElement.dataset.staticRoutePersistent === 'resources') {
      const resourcesActive = progressiveRouteIdentity()?.kind === 'resources';
      rootElement.querySelector<HTMLElement>('[data-static-route]')?.toggleAttribute('hidden', !resourcesActive);
      if (resourcesActive) {
        rootElement.dataset.staticRouteKind = 'resources';
        rootElement.dataset.routeHydrated = 'true';
      } else {
        delete rootElement.dataset.staticRouteKind;
      }
      delete rootElement.dataset.staticSearchActive;
      return;
    }
    delete rootElement.dataset.staticRouteKind;
    delete rootElement.dataset.staticRoutePersistent;
    delete rootElement.dataset.staticSearchActive;
    return;
  }
  if (search) {
    rootElement.dataset.staticSearchActive = 'true';
  } else {
    delete rootElement.dataset.staticSearchActive;
  }

  rootElement
    .querySelector<HTMLElement>('[data-static-search]')
    ?.toggleAttribute('hidden', !search);
  syncStaticRouteShell();
  const input = rootElement.querySelector<HTMLInputElement>(
    '[data-static-search-input]',
  );
  if (input && document.activeElement !== input) {
    input.value = staticSearchQuery();
  }
}

let disconnectSignalCover=()=>{};

async function connectStaticHome() {
  if(isHomeHash() && !reactBoot) disconnectSignalCover=connectSignalCover(rootElement.querySelector<HTMLElement>('[data-signal-cover]'));
  try {
    await import('../styles/home-entry.css');
  } catch {
    // Preserve usable native search and navigation if only the route stylesheet fails.
    rootElement.dataset.homeStyleError = 'true';
  }
  if (!isHomeHash() || reactBoot) return;
  rootElement.querySelector<HTMLElement>('[data-static-home]')?.removeAttribute('hidden');
  rootElement
    .querySelector<HTMLElement>('[data-skip-workspace]')
    ?.addEventListener('click', (event) => {
      event.preventDefault();
      rootElement.querySelector<HTMLElement>('#workspace')?.focus();
    });

  rootElement.querySelectorAll<HTMLElement>('[data-static-home] [data-route]').forEach((control) => {
    control.addEventListener('click', (event) => {
      if (!isPlainPrimaryNavigation(event)) return;
      event.preventDefault();
      const target = control.dataset.route;
      if (target) {
        if (control instanceof HTMLAnchorElement) rememberActivatedNavigationOrigin(control);
        navigateFromStaticHome(target);
      }
    });
  });
  const topics = rootElement.querySelector<HTMLDetailsElement>('[data-static-home] [data-home-topics]');
  if (topics) connectHomeDisclosure(topics);

  rootElement
    .querySelector<HTMLFormElement>('[data-home-search]')
    ?.addEventListener('submit', (event) => {
      event.preventDefault();
      const query = new FormData(event.currentTarget as HTMLFormElement).get('query');
      if (typeof query === 'string' && query.trim()) {
        navigateFromStaticHome(`#/library?q=${encodeURIComponent(query.trim())}`);
      } else {
        rootElement.querySelector<HTMLButtonElement>('[data-static-search-open]')?.click();
      }
    });

  window.addEventListener('keydown', onStaticSearchShortcut);
  rootElement
    .querySelector<HTMLElement>('.app-shell')
    ?.setAttribute('data-app-ready', 'true');
}

function connectStaticHeader() {
  const header = rootElement.querySelector<HTMLElement>('[data-static-header]');
  if (header) trackStaticHeaderPress(header);
  rootElement.querySelector('[data-open-saved]')?.addEventListener('click', () => {
    if (!beginRouteTransition('Opening saved records', 'static:saved')) return;
    rootElement.setAttribute('data-show-saved', '');
    void bootReactApp().then((booted) => {
      if (!booted) rootElement.removeAttribute('data-show-saved');
      completeRouteTransition();
    });
  });
  rootElement
    .querySelectorAll<HTMLElement>('[data-static-header] [data-route]')
    .forEach((control) => {
      control.addEventListener('click', (event) => {
        if (!isPlainPrimaryNavigation(event)) return;
        event.preventDefault();
        const target = control.dataset.route;
        if (target) {
        if (control instanceof HTMLAnchorElement) rememberActivatedNavigationOrigin(control);
        navigateFromStaticHome(target);
      }
      });
    });
  rootElement.querySelector<HTMLFormElement>('[data-global-search]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = new FormData(event.currentTarget as HTMLFormElement).get('query');
    const term = typeof query === 'string' ? query.trim() : '';
    navigateFromStaticHome(term ? `#/library?q=${encodeURIComponent(term)}` : '#/library');
  });
  rootElement
    .querySelector<HTMLElement>('[data-static-search-open]')
    ?.addEventListener('click', () => {
      if (!beginRouteTransition('Opening search', 'static:search')) return;
      void bootReactApp().then((booted) => {
        if (!booted) return;
        completeRouteTransition();
        requestSearchOverlayOpen();
      });
    });
}

// React (and its Ctrl+K listener in App.tsx) does not mount at all while on
// Home, per syncProgressiveShell's reactActive flag below — so the shortcut
// the masthead advertises would otherwise do nothing on the one page whose
// hero prints it. Boot React, then ask it to open the overlay once mounted.
function onStaticSearchShortcut(event: KeyboardEvent) {
  if(document.querySelector('body > [data-signal-cover]')) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    void bootReactApp().then((booted) => {
      if (!booted) return;
      requestSearchOverlayOpen();
    });
  }
}

async function bootReactApp() {
  if (reactBoot) return reactBoot;
  disconnectSignalCover();

  window.removeEventListener('keydown', onStaticSearchShortcut);
  const staticHome = rootElement.querySelector<HTMLElement>('[data-static-home]');
  if (staticHome && isHomeHash()) rememberStaticHome();
  staticHome?.remove();
  // React owns the complete route once it boots. Removing the static Home node
  // atomically prevents its landmark from surviving beside the route landmark.
  syncProgressiveShell();
  window.removeEventListener('hashchange', onLocationChange);
  window.removeEventListener('popstate', onLocationChange);

  reactBoot = loadReactModules()
    .then(([react, reactDom, appModule]) => {
      reactDom.createRoot(reactRootElement).render(
        react.createElement(
          react.StrictMode,
          null,
          react.createElement(appModule.App),
        ),
      );
      observeRouteHydration();
      return true;
    })
    .catch((error: unknown) => {
      reactBoot = null;
      reactModules = null;
      const recoveringHome = isHomeHash();
      if (recoveringHome && staticHome && !staticHome.isConnected) {
        rootElement.insertBefore(staticHome, reactRootElement);
      }
      completeRouteTransition();
      if (recoveringHome && staticHome) {
        const homeMain = staticHome.querySelector<HTMLElement>('main');
        let status = staticHome.querySelector<HTMLElement>('[data-home-boot-status]');
        if (!status && homeMain) {
          status = document.createElement('p');
          status.className = 'home-boot-status';
          status.dataset.homeBootStatus = 'true';
          homeMain.append(status);
        }
        if (status) {
          status.textContent =
            'Interactive features did not load. Reload the page to try again.';
          status.setAttribute('role', 'alert');
        }
      }
      if (recoveringHome) {
        staticHome?.removeAttribute('hidden');
        rootElement.dataset.reactActive = 'false';
        window.addEventListener('keydown', onStaticSearchShortcut);
      }
      rootElement.dataset.reactBootError = "true";
      const routeSummary = rootElement.querySelector<HTMLElement>(
        '[data-static-route-summary]',
      );
      if (routeSummary) {
        routeSummary.textContent =
          'The interactive workspace could not load. Reload this page to try again.';
        routeSummary.setAttribute('role', 'alert');
      }
      return false;
    });

  syncProgressiveShell();
  return reactBoot;
}

function loadReactModules() {
  if (reactModules) return reactModules;
  reactModules = Promise.all([
    import('react'),
    import('react-dom/client'),
    import('./ui/App'),
  ]).catch((error) => {
    reactModules = null;
    throw error;
  });
  return reactModules;
}

function onLocationChange() {
  if (rootElement.dataset.reactActive !== 'true') {
    beginRouteTransition("Opening the selected workspace", window.location.hash);
  }
  if (!isHomeHash()) void bootReactApp();
}

async function warmInteractiveRoute() {
  // Queue the pure data module first. Its network work and the bounded shell
  // can overlap; selected page imports still follow the data request setup.
  let preloader: [
    typeof import('./ui/lib/hashRoutes'),
    typeof import('./ui/lib/runtimeLoader'),
  ] | undefined;
  try {
    const dataModules = Promise.all([
      import('./ui/lib/hashRoutes'),
      import('./ui/lib/runtimeLoader'),
    ]);
    // The bounded shell is now one request. Queue the pure data module first,
    // then overlap its download with React instead of serializing both bundles.
    void loadReactModules().catch(() => undefined);
    preloader = await dataModules;
  } catch {
    // The interactive loader still owns error and retry presentation.
  }
  // Navigation during that module wait wins. Never start the former record's
  // data or route module after the reader has returned to the static Home.
  if (isHomeHash()) return;
  const hashRoute = window.location.hash.replace(/^#/, '') || '/';
  const queryIndex = hashRoute.indexOf('?');
  const routeUrl = {
    pathname: queryIndex < 0 ? hashRoute : hashRoute.slice(0, queryIndex),
    search: queryIndex < 0 ? '' : hashRoute.slice(queryIndex),
  };
  if (preloader) {
    const [routes, runtime] = preloader;
    // Speculative data warmup must never prevent the real renderer from presenting recovery.
    try {
      void runtime.preloadRuntimeArtifacts(
        routes.parseHashLocation(routeUrl.pathname, routeUrl.search),
      ).catch(() => undefined);
    } catch {
      // The route parser and app recovery own malformed identifiers.
    }
  }
  // The selected record starts after its data requests, while the shell's
  // already-started download continues in parallel.
  switch (routeUrl.pathname.split('/')[1]) {
    case 'search':
      void import('./ui/pages/ExplorePage').catch(() => undefined);
      break;
    case 'atlas':
    case 'explore':
      void import('./ui/pages/AtlasTerritoryPage').catch(() => undefined);
      break;
    case 'catalog':
      void import('./ui/pages/CatalogDetailPage').catch(() => undefined);
      break;
    case 'record':
      void import('./ui/lib/recordRouteModule')
        .then(({ recordRouteModule }) => recordRouteModule.load())
        .catch(() => undefined);
      break;
    case 'resources':
      if (routeUrl.pathname.split('/')[2]) void import('./ui/pages/CommonsDetailPage').catch(() => undefined);
      else void import('./ui/pages/CommonsPage').catch(() => undefined);
      break;
  }

}

async function start() {
  const hasLegacyQuery =
    window.location.search.length > 1 &&
    !window.location.hash.replace(/^#\/?/, '').length;
  if (hasLegacyQuery) {
    const { applyLegacyQueryRedirect } = await import('./ui/lib/hashRoutes');
    applyLegacyQueryRedirect();
  }

  connectRouteRestoration();
  connectStaticSearch();
  connectStaticHeader();
  syncProgressiveShell();
  window.addEventListener('hashchange', syncProgressiveShell);
  // This lightweight listener survives the asynchronous cold-to-React handoff.
  window.addEventListener('popstate', beginRouteRestoration);
  window.addEventListener('popstate', syncProgressiveShell);
  window.addEventListener(ROUTE_COMMITTED_EVENT, syncProgressiveShell);
  window.addEventListener(
    SEARCH_RESULTS_FOCUS_EVENT,
    focusSearchResultsWhenReady,
  );

  // Home stays on the static shell until a real interaction (nav click,
  // search submit, Ctrl+K, or saved records) boots React — that is
  // the whole point of the static shell, and tests/e2e/bootstrap-payload.spec
  // enforces it (exactly one script requested on first paint). The static
  // header carries the persistent nav markup so Home is never without
  // navigation even before that boot (see src/index.html's <header
  // class="site-header">); every other route boots immediately after the
  // initial paint, same as before.
  if (isHomeHash()) {
    window.addEventListener('hashchange', onLocationChange);
    window.addEventListener('popstate', onLocationChange);
    await connectStaticHome();
    return;
  }

  // Resources' real masthead and companion links can paint independently of
  // the directory. Do not let directory downloads/evaluation compete with it.
  if (progressiveRouteIdentity()?.kind === 'resources') await waitForStaticRoutePaint();

  // Start fetching the interactive route immediately behind the stable
  // first-paint shell. Waiting for window.load created a full network
  // waterfall: CSS and the entry module finished before the React route and
  // its data even started. Home keeps its one-script static boundary above.
  // The classic progressive shell has already revealed the route identity.
  // Start the cached data requests before route/framework imports compete for
  // the connection. Data and UI then download together behind that stable shell.
  await warmInteractiveRoute();
  if (isHomeHash() && !reactBoot) {
    window.addEventListener('hashchange', onLocationChange);
    window.addEventListener('popstate', onLocationChange);
    await connectStaticHome();
    return;
  }
  void bootReactApp();
}

void start();

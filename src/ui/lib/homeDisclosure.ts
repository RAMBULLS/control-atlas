/**
 * The Home topic list is a native <details>, so it opens and closes with the
 * keyboard and without JavaScript. This adds what <details> does not do on its
 * own: Escape closes it and returns focus to the trigger, and a click outside
 * it or tabbing past its last link closes it. Used by the static first paint
 * (main.tsx) and by React (HomePage.tsx), so both behave the same.
 */
export function connectHomeDisclosure(details: HTMLDetailsElement): () => void {
  const summary = details.querySelector("summary");
  const close = () => {
    details.open = false;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !details.open) return;
    event.stopPropagation();
    close();
    summary?.focus();
  };
  const onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null;
    if (details.open && next && !details.contains(next)) close();
  };
  const onPointerDown = (event: PointerEvent) => {
    if (details.open && !details.contains(event.target as Node)) close();
  };
  details.addEventListener("keydown", onKeyDown);
  details.addEventListener("focusout", onFocusOut);
  document.addEventListener("pointerdown", onPointerDown);
  return () => {
    details.removeEventListener("keydown", onKeyDown);
    details.removeEventListener("focusout", onFocusOut);
    document.removeEventListener("pointerdown", onPointerDown);
  };
}

// Register before the asynchronous React download. Replacing the pressed
// header between pointerdown and click would discard the native activation.
let headerPress: PointerEvent | undefined;
const pressListeners = new Set<() => void>();
export function staticHeaderPressed() { return Boolean(headerPress); }
export function subscribeStaticHeaderPress(listener: () => void) {
  pressListeners.add(listener);
  return () => { pressListeners.delete(listener); };
}
export function trackStaticHeaderPress(header: HTMLElement) {
  const finish = (event: Event) => {
    const press = headerPress;
    if (!press || ("pointerId" in event && event.pointerId !== press.pointerId)) return;
    window.removeEventListener("pointerup", finish, true);
    window.removeEventListener("pointercancel", finish, true);
    window.removeEventListener("blur", finish);
    // Let the browser finish click dispatch (including modified clicks).
    // A release outside the link or a cancellation must never navigate.
    window.requestAnimationFrame(() => {
      if (headerPress !== press) return;
      headerPress = undefined;
      pressListeners.forEach(listener => listener());
    });
  };
  header.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    headerPress = event;
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", finish, true);
    window.addEventListener("blur", finish);
    pressListeners.forEach(listener => listener());
  }, true);
}

// One in-memory selection per browser history entry, shared by cold and React Home.
const homeAreaSelections = new Map<number, string>();
export function selectedHomeArea(navigationKey: number): string {
  return homeAreaSelections.get(navigationKey) || "";
}
export function rememberHomeArea(navigationKey: number, value: string): void {
  homeAreaSelections.set(navigationKey, value);
}

// The cold shell saves only the native history handoff. React owns restoration.
export const routeScrollPositions = new Map<number, number>();
export const routeReturnFocusTargets = new Map<number, { id?: string; href?: string; occurrence?: number; inspectorScrollTop?: number }>();
let lastNavigationKey = 0;
let activeEntryKey: number | null = null;
export function getNavigationKey(): number {
  const key = typeof window === "undefined" ? undefined : window.history.state?.caNavKey;
  return typeof key === "number" ? key : 0;
}

export function nextNavigationKey(): number {
  lastNavigationKey = Math.max(lastNavigationKey, getNavigationKey()) + 1;
  activeEntryKey = lastNavigationKey;
  return lastNavigationKey;
}

let activatedNavigationOrigin: HTMLElement | null = null;

/** Mouse activation does not necessarily focus links in WebKit. */
export function rememberActivatedNavigationOrigin(origin: HTMLElement): void {
  activatedNavigationOrigin = origin;
  queueMicrotask(() => { if (activatedNavigationOrigin === origin) activatedNavigationOrigin = null; });
}

export function saveScrollPosition(): void {
  // Even a same-document visit to the current hash can leave an unkeyed
  // entry. Stamp it before pushing so Back can recognize the saved origin.
  if (typeof window.history.state?.caNavKey !== "number") {
    const state = window.history.state;
    try {
      window.history.replaceState({ ...(state && typeof state === "object" ? state : {}), caNavKey: nextNavigationKey() }, "");
    } catch {
      // Do not overwrite the initial entry's focus or block native navigation.
      activatedNavigationOrigin = null;
      return;
    }
  }
  const key = getNavigationKey();
  activeEntryKey = key;
  routeScrollPositions.set(key, window.scrollY);
  const active = activatedNavigationOrigin?.isConnected ? activatedNavigationOrigin : document.activeElement;
  activatedNavigationOrigin = null;
  rememberEntryFocus(key, active);
  persistEntryScrollPosition(true);
}

function rememberEntryFocus(key: number, active: Element | null): void {
  if (!active) { routeReturnFocusTargets.delete(key); return; }
  if (active instanceof HTMLElement && active.matches("[data-route-return-focus][id]")) {
    routeReturnFocusTargets.set(key, { id: active.id });
  } else if (active instanceof HTMLAnchorElement && active.hasAttribute("href")) {
    const href = active.getAttribute("href")!;
    const matches = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")]
      .filter(link => link.getAttribute("href") === href);
    routeReturnFocusTargets.set(key, { href, occurrence: matches.indexOf(active) });
  } else {
    routeReturnFocusTargets.delete(key);
  }
  const target = routeReturnFocusTargets.get(key);
  const inspector = active instanceof HTMLElement ? active.closest<HTMLElement>(".atl-inspector") : null;
  if (target && inspector) target.inspectorScrollTop = inspector.scrollTop;
}

export const routeRestoration: { key: number | null; attempt: number; interrupted: boolean; removeListeners: () => void } = {
  key: null, attempt: 0, interrupted: false, removeListeners: () => {},
};

/** User input after Back wins over a late catalog or record response. */
export function beginRouteRestoration(event?: Event): void {
  // Back can revisit the same history entry before the previous frames run.
  routeRestoration.attempt++;
  if (event?.type === "popstate" && typeof (event as PopStateEvent).state?.caNavKey !== "number") {
    // A newly entered hash has no saved Atlas entry. It must not reuse key 0
    // or an interrupted Back position from the page it just left.
    if (activeEntryKey !== null && routeRestoration.key === null) {
      routeScrollPositions.set(activeEntryKey, window.scrollY);
      rememberEntryFocus(activeEntryKey, typeof document === "undefined" ? null : document.activeElement);
    }
    routeRestoration.removeListeners();
    routeRestoration.key = null;
    routeRestoration.interrupted = false;
    const state = window.history.state;
    try {
      window.history.replaceState({ ...(state && typeof state === "object" ? state : {}), caNavKey: nextNavigationKey() }, "");
    } catch {
      // A denied history write must not turn a new hash into a saved Back entry.
    }
    // Entering an Atlas address in this tab keeps the outgoing viewport.
    // Reset it once, after saving the origin and before the new reader loads.
    if (window.location.hash.startsWith("#/")) window.scrollTo({ top: 0, behavior: "instant" });
    return;
  }
  const nextKey = getNavigationKey();
  // popstate has already selected its destination history entry, while the
  // viewport still belongs to the outgoing page. A scroll event can be queued
  // behind this event, so capture that entry before applying the destination.
  if (activeEntryKey !== null && activeEntryKey !== nextKey && routeRestoration.key === null) {
    routeScrollPositions.set(activeEntryKey, window.scrollY);
  }
  activeEntryKey = nextKey;
  // A reload discards the in-memory maps. Back still supplies the exact
  // origin entry, including its own scroll and the record that was followed.
  const state = window.history.state;
  const saved = state?.caScrollY;
  if (!routeScrollPositions.has(nextKey) && Number.isFinite(saved) && saved >= 0) {
    routeScrollPositions.set(nextKey, saved);
  }
  const record = state?.caRecordOrigin;
  if (!routeReturnFocusTargets.has(nextKey) && isRecordLink(record?.href) &&
    Number.isSafeInteger(record.occurrence) && record.occurrence >= 0) {
    routeReturnFocusTargets.set(nextKey, { href: record.href, occurrence: record.occurrence });
  }
  routeRestoration.removeListeners();
  routeRestoration.key = nextKey;
  routeRestoration.interrupted = false;
  const interrupt = (event: Event) => {
    if (!event.isTrusted) return;
    routeRestoration.interrupted = true;
    routeRestoration.key = null;
    routeRestoration.removeListeners();
  };
  const events = ["wheel", "touchstart", "pointerdown", "keydown"];
  for (const event of events) window.addEventListener(event, interrupt, { passive: true, capture: true });
  routeRestoration.removeListeners = () => {
    for (const event of events) window.removeEventListener(event, interrupt, true);
  };
}

/** The app restores route entries. Native auto restoration must not race it.
 * Keep full-document reload/return positions in this entry's own history state. */
export function connectRouteRestoration(): void {
  if (typeof window.history.state?.caNavKey !== "number") {
    try { window.history.replaceState({ ...(window.history.state || {}), caNavKey: getNavigationKey() }, ""); }
    catch { /* Keep the existing native fallback when history writes are denied. */ }
  }
  activeEntryKey = getNavigationKey();
  try {
    window.history.scrollRestoration = "manual";
  } catch {
    // Older/embedded browsers can retain their native fallback.
  }
  const saved = window.history.state?.caScrollY;
  if (typeof saved === "number" && Number.isFinite(saved) && saved >= 0) {
    routeScrollPositions.set(getNavigationKey(), saved);
    beginRouteRestoration();
  }
  // Persist the first movement and the settled position of each scroll gesture.
  // Reload can capture its entry before pagehide's history mutation is retained.
  let scrolling = false;
  let settleTimer = 0;
  const settled = () => {
    scrolling = false;
    window.clearTimeout(settleTimer);
    persistEntryScrollPosition();
  };
  window.addEventListener("scroll", () => {
    if (!scrolling) { scrolling = true; persistEntryScrollPosition(); }
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(settled, 120);
  }, { passive: true });
  window.addEventListener("scrollend", settled, { passive: true });
  window.addEventListener("pagehide", saveScrollPosition);
}

function isRecordLink(value: unknown): value is string {
  return typeof value === "string" && /^#\/record\/[^/?#]+\/[^?#]+$/.test(value);
}

function persistEntryScrollPosition(leaving = false): void {
  // A temporarily clamped loading shell must never replace the saved reader position.
  if (routeRestoration.key !== null) return;
  const y = window.scrollY;
  const state = window.history.state;
  if (!leaving && state?.caScrollY === y) return;
  const next = { ...(state && typeof state === "object" ? state : {}), caScrollY: y };
  if (leaving) {
    // Only retain a canonical internal record destination and its occurrence.
    // Never copy query strings, external URLs or page text into history state.
    const target = routeReturnFocusTargets.get(getNavigationKey());
    if (isRecordLink(target?.href)) next.caRecordOrigin = { href: target.href, occurrence: target.occurrence };
    else delete next.caRecordOrigin;
  }
  try {
    window.history.replaceState(next, "");
  } catch {
    // In-memory restoration still works when entry persistence is denied.
  }
}

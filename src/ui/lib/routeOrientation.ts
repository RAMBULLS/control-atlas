/**
 * Orbital route-orientation contract (P2-06).
 *
 * Centralizes five route-transition concerns:
 * 1. Scroll-to-top on push navigation
 * 2. Scroll save/restore for back/forward navigation
 * 3. Heading focus after push navigation
 * 4. Document title (handled by routeDocumentTitle — not duplicated here)
 * 5. Transition overlay (handled by navigation-events.ts — not duplicated here)
 */

const scrollPositions = new Map<number, number>();
type ReturnFocusTarget = { id?: string; href?: string; occurrence?: number };
const returnFocusTargets = new Map<number, ReturnFocusTarget>();
let lastNavigationKey = 0;
let restoringKey: number | null = null;
let restorationInterrupted = false;
let removeInterruptionListeners = () => {};

/** User input after Back wins over a late catalog or record response. */
export function beginRouteRestoration(): void {
  removeInterruptionListeners();
  restoringKey = getNavigationKey();
  restorationInterrupted = false;
  const interrupt = (event: Event) => {
    if (!event.isTrusted) return;
    restorationInterrupted = true;
    restoringKey = null;
    removeInterruptionListeners();
  };
  const events = ["wheel", "touchstart", "pointerdown", "keydown"];
  for (const event of events) window.addEventListener(event, interrupt, { passive: true, capture: true });
  removeInterruptionListeners = () => {
    for (const event of events) window.removeEventListener(event, interrupt, true);
  };
}

export function getNavigationKey(): number {
  const key = typeof window === "undefined" ? undefined : window.history.state?.caNavKey;
  return typeof key === "number" ? key : 0;
}

/** Keep Forward positions as the reader scrolls, without replacing an async Back target. */
export function trackRouteScroll(): () => void {
  const remember = () => {
    if (restoringKey === null) scrollPositions.set(getNavigationKey(), window.scrollY);
  };
  window.addEventListener("scroll", remember, { passive: true });
  return () => window.removeEventListener("scroll", remember);
}

export function nextNavigationKey(): number {
  lastNavigationKey = Math.max(lastNavigationKey, getNavigationKey()) + 1;
  return lastNavigationKey;
}

export function saveScrollPosition(): void {
  const key = getNavigationKey();
  scrollPositions.set(key, window.scrollY);
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.matches("[data-route-return-focus][id]")) {
    returnFocusTargets.set(key, { id: active.id });
  } else if (active instanceof HTMLAnchorElement && active.hasAttribute("href")) {
    const href = active.getAttribute("href")!;
    const matches = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")]
      .filter(link => link.getAttribute("href") === href);
    returnFocusTargets.set(key, { href, occurrence: matches.indexOf(active) });
  } else {
    returnFocusTargets.delete(key);
  }
}

export function restoreSavedRouteFocus(): void {
  const key = getNavigationKey();
  if (restoringKey !== key || restorationInterrupted) return;
  const target = returnFocusTargets.get(key);
  if (!target) return;
  const element = target.id
    ? document.getElementById(target.id)
    : [...document.querySelectorAll<HTMLAnchorElement>("a[href]")]
      .filter(link => link.getAttribute("href") === target.href)[target.occurrence ?? 0];
  if (!element || element.closest("[inert]")) return;
  // A clicked link was visible inside its disclosure. Reopen that same ancestry on Back.
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
  }
  if (!element.getClientRects().length) return;
  const y = scrollPositions.get(key);
  if (y !== undefined) window.scrollTo({ top: y, behavior: "auto" });
  element.focus({ preventScroll: true });
  if (document.activeElement === element) {
    restoringKey = null;
    removeInterruptionListeners();
  }
}

/** A Forward destination may have a saved position without an originating link.
 * Only App's ready-state effect calls this, after the loading layout has grown. */
export function restoreReadyRoutePosition(): void {
  const key = getNavigationKey();
  if (restoringKey !== key || restorationInterrupted || returnFocusTargets.has(key)) return;
  const y = scrollPositions.get(key);
  if (y !== undefined) window.scrollTo({ top: y, behavior: "auto" });
  restoringKey = null;
  removeInterruptionListeners();
}

export function restoreScrollPosition(): boolean {
  const key = getNavigationKey();
  const y = scrollPositions.get(key);
  if (y != null && restoringKey === key && !restorationInterrupted) {
    window.requestAnimationFrame(() => {
      if (getNavigationKey() === key && restoringKey === key && !restorationInterrupted)
        window.scrollTo({ top: y, behavior: "auto" });
    });
    return true;
  }
  return false;
}

export function scrollToTop(): void {
  window.scrollTo({ top: 0, behavior: "auto" });
}

export function focusRouteHeading(): void {
  // App calls this after its two-frame route commit, immediately after removing
  // inert. Finish focus in that same turn: another frame can steal focus from a
  // user who has already moved to the search button on the interactive page.
  const heading = [...document.querySelectorAll<HTMLElement>(
    "#workspace h1, [data-static-route]:not([hidden]) h1, [data-static-search] h1",
  )].find(element => element.getClientRects().length > 0 &&
    window.getComputedStyle(element).visibility !== "hidden");
  if (heading) {
    if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  } else {
    document.getElementById("workspace")?.focus({ preventScroll: true });
  }
}

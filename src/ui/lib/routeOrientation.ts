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
const returnFocusIds = new Map<number, string>();
let lastNavigationKey = 0;

export function getNavigationKey(): number {
  const key = window.history.state?.caNavKey;
  return typeof key === "number" ? key : 0;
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
    returnFocusIds.set(key, active.id);
  } else {
    returnFocusIds.delete(key);
  }
}

export function restoreSavedRouteFocus(): void {
  const key = getNavigationKey();
  const id = returnFocusIds.get(key);
  const element = id ? document.getElementById(id) : null;
  if (!element || element.closest("[inert]")) return;
  window.scrollTo({ top: scrollPositions.get(key), behavior: "auto" });
  element.focus({ preventScroll: true });
  if (document.activeElement === element) returnFocusIds.delete(key);
}

export function restoreScrollPosition(): boolean {
  const key = getNavigationKey();
  const y = scrollPositions.get(key);
  if (y != null) {
    window.requestAnimationFrame(() =>
      window.scrollTo({ top: y, behavior: "auto" }),
    );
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

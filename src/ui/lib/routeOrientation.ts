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

import { getNavigationKey, routeRestoration, routeScrollPositions as scrollPositions, routeReturnFocusTargets as returnFocusTargets } from "./homeDisclosure";
export { beginRouteRestoration, getNavigationKey, nextNavigationKey, routeRestoration, saveScrollPosition } from "./homeDisclosure";
export function isRouteRestorationPending(expectedKey = getNavigationKey(), attempt = routeRestoration.attempt): boolean {
  return getNavigationKey() === expectedKey && routeRestoration.attempt === attempt &&
    routeRestoration.key === expectedKey && !routeRestoration.interrupted;
}

/** Keep Forward positions as the reader scrolls, without replacing an async Back target. */
export function trackRouteScroll(): () => void {
  const remember = () => {
    if (routeRestoration.key === null && typeof window.history.state?.caNavKey === "number")
      scrollPositions.set(getNavigationKey(), window.scrollY);
  };
  window.addEventListener("scroll", remember, { passive: true });
  return () => window.removeEventListener("scroll", remember);
}

/** A measured layout can finish rendering after the user leaves and returns. */
export function scheduleSavedRouteFocus(): (() => void) | undefined {
  const key = getNavigationKey();
  const attempt = routeRestoration.attempt;
  if (!isRouteRestorationPending(key, attempt)) return;
  const frame = window.requestAnimationFrame(() => {
    if (isRouteRestorationPending(key, attempt)) restoreSavedRouteFocus();
  });
  return () => window.cancelAnimationFrame(frame);
}

export function restoreSavedRouteFocus(): void {
  const key = getNavigationKey();
  if (routeRestoration.key !== key || routeRestoration.interrupted) return;
  const target = returnFocusTargets.get(key);
  if (!target) return;
  let element = target.id
    ? document.getElementById(target.id)
    : [...document.querySelectorAll<HTMLAnchorElement>("a[href]")]
      .filter(link => link.getAttribute("href") === target.href)[target.occurrence ?? 0];
  if (!element || element.closest("[inert]")) return;
  // A clicked link was visible inside its disclosure. Reopen that same ancestry on Back.
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
  }
  if (!element.getClientRects().length && target.href) {
    // A cold-shell link can have a visible hydrated counterpart after Back.
    // Preserve exact IDs and disclosure ancestry first; only replace a still-hidden shell link.
    element = [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].find(link =>
      link.getAttribute("href") === target.href && link.getClientRects().length > 0 && !link.closest("[inert]"));
  }
  if (!element || !element.getClientRects().length) return;
  const y = scrollPositions.get(key);
  if (y !== undefined) window.scrollTo({ top: y, behavior: "instant" });
  element.focus({ preventScroll: true });
  if (document.activeElement === element) {
    const headerBottom = visibleHeaderBottom();
    const inspector = element.closest<HTMLElement>(".atl-inspector");
    if (inspector) {
      // The Atlas inspector scrolls independently. Moving the document cannot
      // reveal a link clipped inside it and can put the map under the header.
      const saved = target.inspectorScrollTop;
      const maximum = Math.max(0, inspector.scrollHeight - inspector.clientHeight);
      if (typeof saved === "number" && Number.isFinite(saved) && saved >= 0 && saved <= maximum) {
        inspector.scrollTop = saved;
      }
      const frame = inspector.getBoundingClientRect();
      const top = Math.max(headerBottom, frame.top + inspector.clientTop);
      const bottom = Math.min(window.innerHeight, frame.top + inspector.clientTop + inspector.clientHeight);
      const bounds = element.getBoundingClientRect();
      if (bounds.top < top) inspector.scrollBy({ top: bounds.top - top, behavior: "instant" });
      else if (bounds.bottom > bottom) inspector.scrollBy({ top: bounds.bottom - bottom, behavior: "instant" });
    } else {
      const bounds = element.getBoundingClientRect();
      // Browser scroll positions can round a fractional edge to a whole pixel.
      // Add breathing room only when the restored link is actually clipped.
      if (bounds.top <= headerBottom - 1) window.scrollBy({ top: bounds.top - headerBottom - 8, behavior: "instant" });
      else if (bounds.bottom >= window.innerHeight + 1) window.scrollBy({ top: bounds.bottom - window.innerHeight + 8, behavior: "instant" });
    }
    routeRestoration.key = null;
    routeRestoration.removeListeners();
  }
}

/** A Forward destination may have a saved position without an originating link.
 * Only App's ready-state effect calls this, after the loading layout has grown. */
export function restoreReadyRoutePosition(): void {
  const key = getNavigationKey();
  if (routeRestoration.key !== key || routeRestoration.interrupted || returnFocusTargets.has(key)) return;
  const y = scrollPositions.get(key);
  // Keep intent when an asynchronous page has not grown to its saved position.
  // Trusted input still cancels this before a later content commit can move it.
  const available = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  if (y !== undefined && y > available + 1) return;
  if (y !== undefined) window.scrollTo({ top: y, behavior: "instant" });
  routeRestoration.key = null;
  routeRestoration.removeListeners();
}

export function restoreScrollPosition(): boolean {
  const key = getNavigationKey();
  const attempt = routeRestoration.attempt;
  const y = scrollPositions.get(key);
  if (y != null && isRouteRestorationPending(key, attempt)) {
    window.requestAnimationFrame(() => {
      if (isRouteRestorationPending(key, attempt))
        window.scrollTo({ top: y, behavior: "instant" });
    });
    return true;
  }
  return false;
}

export function scrollToTop(): void {
  window.scrollTo({ top: 0, behavior: "instant" });
}

function visibleHeaderBottom(): number {
  return [...document.querySelectorAll<HTMLElement>(".site-header")]
    .map(header => header.getBoundingClientRect()).find(rect => rect.height > 0)?.bottom || 0;
}

export type RouteHeadingRequest = { path: string; startAtTop?: boolean };

/** A previous route's frames or listeners can outlive the next push. Only
 * consume the request that was present when this destination committed. */
export function scheduleRouteHeadingFocus(
  pending: { current: RouteHeadingRequest | null },
  path: string,
  ready: boolean,
): (() => void) | undefined {
  const request = pending.current;
  if (!request || request.path !== path) return;
  const entry = request.startAtTop ? getNavigationKey() : null;
  let frame: number | undefined;
  const cancel = () => {
    if (pending.current === request) pending.current = null;
    detach();
  };
  const events = ["focusin", "pointerdown", "keydown", "wheel", "touchstart", "popstate", "hashchange"] as const;
  const options = { capture: true, passive: true };
  const listen = () => {
    for (const event of events) window.addEventListener(event, cancel, options);
  };
  const detach = () => {
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    for (const event of events) window.removeEventListener(event, cancel, options);
  };
  listen();
  // Input during loading still wins over late content. A ready commit will
  // schedule the frames if this request is still current.
  if (!ready) return detach;
  frame = window.requestAnimationFrame(() => {
    frame = window.requestAnimationFrame(() => {
      detach();
      if (pending.current !== request) return;
      pending.current = null;
      const heading = focusRouteHeading();
      if (entry === null || !heading || document.activeElement !== heading) return;

      // A previous Space scroll can resume after both scrollend at zero and
      // heading focus. Keep focus immediate. Settle only this push after the
      // viewport holds still across two paints, yielding to any reader input.
      listen();
      let previous = window.scrollY;
      let stable = false;
      const settle = () => {
        const unchanged = previous === window.scrollY;
        if (!stable || !unchanged) {
          previous = window.scrollY;
          stable = unchanged;
          frame = window.requestAnimationFrame(settle);
          return;
        }
        detach();
        if (pending.current || entry !== getNavigationKey() || routeRestoration.key !== null ||
            document.activeElement !== heading || window.scrollY <= 0) return;
        if (heading.getBoundingClientRect().top < visibleHeaderBottom()) scrollToTop();
      };
      frame = window.requestAnimationFrame(settle);
    });
  });
  return detach;
}

export function focusRouteHeading(): HTMLElement | undefined {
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
    return heading;
  }
  document.getElementById("workspace")?.focus({ preventScroll: true });
  return undefined;
}

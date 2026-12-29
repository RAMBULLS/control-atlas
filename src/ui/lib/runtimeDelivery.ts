import type { RuntimeBundle } from "./runtimeLoader";
import type { ViewState } from "./viewState";

// The key describes which data can be reused. The request object identifies
// one load, including retries and a second visit to the very same URL.
type Request = { scopeKey: string; view: ViewState["view"] };
type Delivery = {
  request: Request | null;
  bundle: (RuntimeBundle & { loadedScopeKey: string }) | null;
};
type Update =
  | { phase: "begin"; request: Request | null; snapshot: Delivery["bundle"] }
  | { phase: "search" | "full"; request: Request; result: RuntimeBundle };

export function runtimeDelivery(current: Delivery, update: Update): Delivery {
  // An older transition can replay *before* this action. Keep the bundle
  // visible when the new request began, even if that replay changed current.
  if (update.phase === "begin") return { request: update.request, bundle: update.snapshot };
  const { request, result } = update;
  if (current.request !== request) return current;

  const previous = current.bundle;
  // The record and catalog shells carry fresh route-specific content.
  // Elsewhere, a partial result must not downgrade a complete graph.
  if (update.phase === "search" && request.view !== "library-detail" &&
      request.view !== "catalog-detail" && previous?.graphReady &&
      previous.loadedScopeKey === request.scopeKey) return current;

  const next = previous?.atlasSpine && !result.atlasSpine
    ? { ...result, atlasSpine: previous.atlasSpine }
    : result;
  return { request, bundle: { ...next, loadedScopeKey: request.scopeKey } };
}

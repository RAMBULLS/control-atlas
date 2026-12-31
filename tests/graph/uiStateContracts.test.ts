import * as recordPrimitives from "../../src/ui/lib/recordPrimitives";
import * as pagePrimitives from "../../src/ui/lib/pagePrimitives";
import { RecordJumpButton } from "../../src/ui/components/RecordDetailSupport";
import { PRODUCT_DEFINITION, PRODUCT_HERO } from "../../src/shared/product-identity";
import { SITE_COPY as productCopy } from "../../src/shared/product-copy.mjs";
import { connectSignalCover } from '../../src/shared/signal-cover-controller';
import { staticHeaderPressed, subscribeStaticHeaderPress, trackStaticHeaderPress } from "../../src/ui/lib/homeDisclosure";
import { renderSignalCover } from '../../src/shared/signal-cover.mjs';
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { AppLink, appHref } from "../../src/ui/components/AppLink";
import { buildLibraryEntrance, libraryEntranceDestination } from "../../src/shared/library-entrance.mjs";
import { LibraryEntrance } from "../../src/ui/components/LibraryEntrance";
import { normalizeViewState } from "../../src/ui/lib/viewState";
import { parseHashLocation } from "../../src/ui/lib/hashRoutes";
import { JourneyCard } from "../../src/ui/components/atlas-territory/JourneyPanels";
import { JOURNEYS } from "../../src/ui/lib/atlasJourneys";
import { isRouteRestorationPending, restoreSavedRouteFocus, restoreScrollPosition, scheduleRouteHeadingFocus, trackRouteScroll } from "../../src/ui/lib/routeOrientation";
import { beginRouteRestoration, getNavigationKey, nextNavigationKey, rememberActivatedNavigationOrigin, routeRestoration, routeReturnFocusTargets, routeScrollPositions, saveScrollPosition } from "../../src/ui/lib/homeDisclosure";

import {
  UI_WORKFLOW_STATES,
  resolveWorkflowState,
  shouldRenderControl,
  shouldDisableControl,
  filterDependentOptions,
} from "../../src/shared/state-contract.mjs";
import {
  PageHeader,
  EmptyState,
  StepIndicator,
  FilterBar,
  SelectField,
  SourceProvenanceSummary,
  stepEyebrow,
} from "../../src/ui/lib/pagePrimitives";

test("static header handoff waits through release and never substitutes for a click", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const header = new EventTarget();
  const events = new EventTarget();
  const frames: Array<() => void> = [];
  const paint = () => frames.splice(0).forEach(frame => frame());
  const pointer = (type: string, pointerId = 1, button = 0) =>
    Object.assign(new Event(type), { pointerId, button, isPrimary: true });
  const changes: boolean[] = [];
  let clicks = 0;
  header.addEventListener("click", () => { clicks++; });
  Object.defineProperty(globalThis, "window", { configurable: true, value: Object.assign(events, {
    requestAnimationFrame(fn: () => void) { frames.push(fn); return frames.length; },
  }) });
  const unsubscribe = subscribeStaticHeaderPress(() => changes.push(staticHeaderPressed()));
  try {
    trackStaticHeaderPress(header as Parameters<typeof trackStaticHeaderPress>[0]);
    header.dispatchEvent(pointer("pointerdown", 1, 2));
    assert.equal(staticHeaderPressed(), false);
    header.dispatchEvent(pointer("pointerdown"));
    assert.equal(staticHeaderPressed(), true, "a delayed app mount sees the held press");
    events.dispatchEvent(pointer("pointerup", 2));
    paint();
    assert.equal(staticHeaderPressed(), true);
    events.dispatchEvent(pointer("pointerup"));
    assert.equal(staticHeaderPressed(), true, "the link still owns native click dispatch");
    header.dispatchEvent(new Event("click"));
    paint();
    assert.deepEqual(changes, [true, false]);
    header.dispatchEvent(pointer("pointerdown"));
    events.dispatchEvent(pointer("pointercancel"));
    header.dispatchEvent(pointer("pointerdown"));
    paint();
    assert.equal(staticHeaderPressed(), true, "a canceled press cannot release a later one");
    events.dispatchEvent(new Event("blur"));
    paint();
    assert.equal(staticHeaderPressed(), false);
    assert.equal(clicks, 1);
  } finally {
    unsubscribe();
    events.dispatchEvent(new Event("blur"));
    paint();
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("a departing ready observer cannot consume the next history entry restoration", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previous = { ...routeRestoration };
  let key = 41;
  Object.defineProperty(globalThis, "window", {
    configurable: true, value: { history: { get state() { return { caNavKey: key }; } } },
  });
  try {
    routeRestoration.key = 41;
    routeRestoration.interrupted = false;
    assert.equal(isRouteRestorationPending(41), true);
    key = 42;
    routeRestoration.key = 42;
    assert.equal(isRouteRestorationPending(41), false);
    assert.equal(isRouteRestorationPending(42), true);
    assert.equal(isRouteRestorationPending(), true);
    routeRestoration.interrupted = true;
    assert.equal(isRouteRestorationPending(42), false);
    routeRestoration.interrupted = false;
    routeRestoration.key = null;
    assert.equal(isRouteRestorationPending(42), false);
  } finally {
    Object.assign(routeRestoration, previous);
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("a second Back to the same record rejects the first visit's unfinished scroll and observer", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previous = { ...routeRestoration };
  const key = 448;
  const original = routeScrollPositions.get(key);
  const moves: number[] = [];
  const frames: Array<() => void> = [];
  const listeners = new Map<string, (event: Event) => void>();
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    history: { state: { caNavKey: key } }, scrollY: 0,
    requestAnimationFrame(callback: () => void) { frames.push(callback); return frames.length; },
    scrollTo({ top }: { top: number }) { moves.push(top); },
    addEventListener(type: string, listener: (event: Event) => void) { listeners.set(type, listener); },
    removeEventListener(type: string) { listeners.delete(type); },
  } });
  try {
    beginRouteRestoration();
    const first = routeRestoration.attempt;
    routeScrollPositions.set(key, 125);
    assert.equal(restoreScrollPosition(), true);
    // The history key and URL are identical after leaving via a different link.
    beginRouteRestoration();
    routeScrollPositions.set(key, 727);
    assert.equal(restoreScrollPosition(), true);
    frames.splice(0).forEach(frame => frame());
    assert.deepEqual(moves, [727]);
    assert.equal(isRouteRestorationPending(key, first), false);
    assert.equal(isRouteRestorationPending(key, routeRestoration.attempt), true);
    assert.equal(restoreScrollPosition(), true);
    listeners.get("pointerdown")!({ isTrusted: true } as Event);
    frames.splice(0).forEach(frame => frame());
    assert.deepEqual(moves, [727]);
    assert.equal(isRouteRestorationPending(), false);
    assert.equal(listeners.size, 0);
  } finally {
    routeRestoration.removeListeners();
    Object.assign(routeRestoration, previous);
    if (original === undefined) routeScrollPositions.delete(key);
    else routeScrollPositions.set(key, original);
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("Atlas return restores its saved inspector scrollport without moving the document to reveal clipped links", () => {
  const names = ["window", "document", "HTMLElement", "HTMLAnchorElement", "HTMLDetailsElement"];
  const descriptors = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  const previous = { ...routeRestoration };
  const key = 901;
  const priorTarget = routeReturnFocusTargets.get(key);
  const priorPosition = routeScrollPositions.get(key);
  const inspector = {
    scrollTop: 900, scrollHeight: 2000, clientHeight: 400, clientTop: 1,
    getBoundingClientRect: () => ({ top: 200, bottom: 602 }),
    scrollBy: ({ top }: { top: number }) => { inspector.scrollTop += top; },
  };
  class Element {
    parentElement = null;
    matches() { return false; }
    closest(selector: string) { return selector === ".atl-inspector" ? inspector : null; }
    getClientRects() { return [{}]; }
  }
  class Anchor extends Element {
    isConnected = true;
    hasAttribute(name: string) { return name === "href"; }
    getAttribute() { return "#/compare?intent=baseline"; }
    getBoundingClientRect() { const top = 201 + 1000 - inspector.scrollTop; return { top, bottom: top + 44 }; }
    focus() { doc.activeElement = this; }
  }
  class Button extends Element {
    id = 'record-preview-return';
    isConnected = true;
    matches(selector?: string) { return selector === '[data-route-return-focus][id]'; }
    closest() { return null; }
    top = 120;
    getBoundingClientRect() { return { top: this.top, bottom: this.top + 44 }; }
    focus() { doc.activeElement = this; }
  }
  const anchor = new Anchor();
  const button = new Button();
  const doc = {
    activeElement: anchor as Anchor | Button | null,
    getElementById: (id: string) => id === button.id ? button : null,
    querySelectorAll: (selector: string) => selector === "a[href]" ? [anchor] : [{ getBoundingClientRect: () => ({ bottom: 80, height: 80 }) }],
  };
  const outerMoves: number[] = [];
  const adjustments: number[] = [];
  const values = [
    { history: { state: { caNavKey: key, caScrollY: 0 } }, scrollY: 0, innerHeight: 844,
      scrollTo: ({ top }: { top: number }) => { outerMoves.push(top); },
      scrollBy: ({ top }: { top: number }) => {
        assert.equal(doc.activeElement, button, "A clipped inspector link must not scroll the document");
        adjustments.push(top);
      } },
    doc, Element, Anchor, class Details extends Element {},
  ];
  names.forEach((name, index) => Object.defineProperty(globalThis, name, { configurable: true, value: values[index] }));
  try {
    routeRestoration.key = null;
    routeRestoration.interrupted = false;
    saveScrollPosition();
    assert.equal(routeReturnFocusTargets.get(key)?.inspectorScrollTop, 900);
    // WebKit pointer clicks need not focus the activated native link.
    doc.activeElement = null;
    let navigations = 0, prevented = false;
    const link = AppLink({ view: "matrix", onNavigate: () => { navigations += 1; saveScrollPosition(); } });
    link.props.onClick({ currentTarget: anchor, button: 0, defaultPrevented: false,
      altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
      preventDefault: () => { prevented = true; } });
    assert.equal(navigations, 1);
    assert.equal(prevented, true);
    assert.equal(routeReturnFocusTargets.get(key)?.href, "#/compare?intent=baseline");
    assert.equal(routeReturnFocusTargets.get(key)?.inspectorScrollTop, 900);
    inspector.scrollTop = 0;
    doc.activeElement = null;
    routeRestoration.key = key;
    restoreSavedRouteFocus();
    assert.equal(inspector.scrollTop, 900);
    assert.equal(doc.activeElement, anchor);
    assert.deepEqual(outerMoves, [0]);
    assert.equal(routeRestoration.key, null);
    const bounds = anchor.getBoundingClientRect();
    assert.ok(bounds.top >= 201 && bounds.bottom <= 601);
    // A saved link exactly at the inner edge is already visible: do not add padding drift.
    routeReturnFocusTargets.get(key)!.inspectorScrollTop = 644;
    inspector.scrollTop = 0;
    routeRestoration.key = key;
    restoreSavedRouteFocus();
    assert.equal(inspector.scrollTop, 644);
    assert.equal(anchor.getBoundingClientRect().bottom, 601);
    // Old entries without inner-position metadata still reveal the actual link.
    routeReturnFocusTargets.set(key, { href: "#/compare?intent=baseline", occurrence: 0 });
    inspector.scrollTop = 0;
    routeRestoration.key = key;
    restoreSavedRouteFocus();
    assert.ok(anchor.getBoundingClientRect().bottom <= 601);
    doc.activeElement = null;
    rememberActivatedNavigationOrigin(button as unknown as Parameters<typeof rememberActivatedNavigationOrigin>[0]);
    saveScrollPosition();
    assert.deepEqual(routeReturnFocusTargets.get(key), { id: button.id });
    routeRestoration.key = key;
    restoreSavedRouteFocus();
    assert.equal(doc.activeElement, button, 'A preview returns to its persistent trigger after its portal is gone.');
    for (const top of [800, 80, 800.25, 79.75, 120]) {
      button.top = top;
      routeRestoration.key = key;
      restoreSavedRouteFocus();
    }
    assert.deepEqual(adjustments, [], "Subpixel rounding must preserve the saved return position");
    for (const top of [801, 79, 810, 70]) {
      button.top = top;
      routeRestoration.key = key;
      restoreSavedRouteFocus();
    }
    assert.deepEqual(adjustments, [9, -9, 18, -18], "Reveal a clipped trigger below the header or above the lower edge");
    // A real input cancellation must continue to win over delayed restoration.
    routeRestoration.key = key;
    routeRestoration.interrupted = true;
    inspector.scrollTop = 0;
    doc.activeElement = null;
    restoreSavedRouteFocus();
    assert.equal(inspector.scrollTop, 0);
    assert.equal(doc.activeElement, null);
  } finally {
    Object.assign(routeRestoration, previous);
    if (priorTarget) routeReturnFocusTargets.set(key, priorTarget); else routeReturnFocusTargets.delete(key);
    if (priorPosition !== undefined) routeScrollPositions.set(key, priorPosition); else routeScrollPositions.delete(key);
    names.forEach((name, index) => {
      if (descriptors[index]) Object.defineProperty(globalThis, name, descriptors[index]!);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
});

test("JourneyPanels leads with RMF steps or publication evidence and preserves every working file", () => {
  const navigate = () => {};
  const publications = new Map(JOURNEYS.flatMap(journey => journey.publications.map(publication =>
    [publication.id, { name: publication.id, publisher: "Test publisher" }] as const)));
  const model = { publicationById: publications, routeByKey: new Map(), alias: (id: string) => id } as any;
  for (const journey of JOURNEYS) {
    const root = parse(renderToStaticMarkup(React.createElement(JourneyCard, { journey, model, policy: () => null, onNavigate: navigate, onPublication: navigate, onRecord: navigate })));
    const headings = root.querySelectorAll("h3").map(heading => heading.textContent);
    assert.equal(root.querySelector(".atl-eyebrow"), null);
    const card = root.querySelector(".atl-journey")!;
    const introduction = root.querySelector(".atl-journey__intro")!;
    assert.ok(introduction.textContent.includes(journey.summary), journey.id);
    if (journey.expansion) assert.ok(introduction.textContent.includes(journey.expansion), journey.id);
    const children = card.childNodes;
    const filesSection = card.querySelectorAll("section").find(section => section.querySelector("h3")?.textContent === "Working files");
    if (journey.steps) {
      assert.ok(children.indexOf(filesSection!) < children.indexOf(introduction));
      assert.ok(card.classNames.includes("atl-journey--steps"));
    } else {
      assert.equal(children[1], introduction, journey.id);
      assert.equal(card.classNames.includes("atl-journey--steps"), false);
    }
    const files = root.querySelectorAll("a").filter(link => link.getAttribute("href")?.startsWith("#/build/"));
    assert.equal(files.length, journey.tasks.length + journey.templates.length, journey.id);
    if (journey.id === "rmf") {
      assert.deepEqual(headings.slice(0, 2), ["RMF steps", "Working files"]);
      assert.deepEqual(root.querySelectorAll(".atl-journey__steps button").map(button => button.textContent),
        ["Prepare", "Categorize", "Select", "Implement", "Assess", "Authorize", "Monitor"]);
    } else if (journey.id === "working-files") {
      assert.equal(headings[0], "Working files");
    } else if (journey.publications.length) {
      assert.equal(headings[0], "Publications", journey.id);
    }
  }
});

test("LibraryEntrance renders a safe static first frame and decorative trace without claiming mappings", () => {
  const root = parse(renderToStaticMarkup(React.createElement(LibraryEntrance, {
    catalogs: [], projection: { terms: [{ identity: "publication:nist-800-53", label: "SP 800-53" }] },
    category: "", hidden: false, state: normalizeViewState("search", {}) as any,
    references: [], onNavigate: () => {},
  })));
  const field = root.querySelector('[aria-label="Explore Library terms"]')!;
  assert.equal(field.getAttribute("data-paused"), "true");
  assert.equal(field.getAttribute("data-engaged"), "false");
  assert.equal(field.querySelector("svg")!.getAttribute("aria-hidden"), "true");
  assert.ok(field.querySelector(".library-passing-trace"));
  assert.match(field.textContent, /decorative and do not represent mappings/);
  assert.ok(field.querySelector(".library-motion-control")!.hasAttribute("disabled"));
});

test("fresh and cached family terms render the actual exact catalog route without a free-text query", () => {
  const family = "Apple iOS/iPadOS 27 Security Technical Implementation Guide";
  const catalogs = [{ id: "disa-stig", name: "DISA STIG" }];
  const term = buildLibraryEntrance([{ id: "disa-stig:V-288302", item_id: "V-288302", catalog_id: "disa-stig", control_family: family }], catalogs).terms.find(entry => entry.category === "family")!;
  for (const entry of [term, { ...term, view: "search", patch: { query: family, filter: "disa-stig" } }]) {
    const destination = libraryEntranceDestination(entry, catalogs);
    const root = parse(renderToStaticMarkup(React.createElement(AppLink, { ...destination, onNavigate: () => {}, children: entry.label })));
    const href = root.querySelector("a")!.getAttribute("href")!;
    assert.equal(href.split("?")[0], "#/library/publication/disa-stig");
    const query = new URLSearchParams(href.split("?")[1]);
    assert.equal(query.get("family"), family);
    assert.equal(query.get("browseAll"), "true");
    assert.equal(query.has("q"), false);
    assert.equal(query.has("filter"), false);
    assert.equal(entry.identity, "family:disa-stig:" + family);
  }
  // The existing benchmark UI carries its search only as the serialized return hint.
  const benchmarkHref = appHref("catalog-detail", { ...term.patch, benchmarkQuery: "Apple iOS/iPadOS 27" });
  const benchmarkParams = new URLSearchParams(benchmarkHref.split("?")[1]);
  assert.equal(benchmarkParams.has("q"), false);
  assert.equal(benchmarkParams.get("benchmarkQ"), "Apple iOS/iPadOS 27");
});

test("repeated select labels have separate descriptions and keep their native required state", () => {
  const choice = { value: "", options: [{ value: "ALL", label: "All controls" }], onChange: () => {} };
  const root = parse(renderToStaticMarkup(React.createElement(React.Fragment, null,
    React.createElement(SelectField, { ...choice, label: "Baseline", hint: "First field help", error: "Choose an available option.", required: true }),
    React.createElement(SelectField, { ...choice, label: "Baseline", hint: "Second field help" }),
  )));
  const [first, second] = root.querySelectorAll("select");
  assert.notEqual(first.id, second.id);
  assert.equal(root.querySelectorAll("label")[0].getAttribute("for"), first.id);
  assert.equal(root.querySelectorAll("label")[1].getAttribute("for"), second.id);
  assert.equal(first.hasAttribute("required"), true);
  assert.equal(first.getAttribute("aria-required"), "true");
  assert.equal(first.getAttribute("aria-invalid"), "true");
  assert.equal(second.hasAttribute("required"), false);
  const descriptions = first.getAttribute("aria-describedby")!.split(" ");
  assert.deepEqual(descriptions.map((id) => root.querySelector(`[id="${id}"]`)?.textContent), ["First field help", "Choose an available option."]);
  assert.equal(root.querySelector(`[id="${second.getAttribute("aria-describedby")}"]`)?.textContent, "Second field help");
});

test("UI_WORKFLOW_STATES covers all required standardized lifecycle states", () => {
  assert.deepEqual(UI_WORKFLOW_STATES, [
    "initial",
    "loading",
    "ready",
    "empty",
    "blocked",
    "unavailable",
    "error",
  ]);
});

test("resolveWorkflowState returns correct state for all lifecycle permutations", () => {
  assert.equal(
    resolveWorkflowState({ hasError: true }),
    "error",
    "Error must take highest precedence",
  );
  assert.equal(
    resolveWorkflowState({ isUnavailable: true }),
    "unavailable",
    "Unavailable takes precedence over loading/configuration",
  );
  assert.equal(
    resolveWorkflowState({ isLoading: true }),
    "loading",
    "Loading state takes precedence over configuration",
  );
  assert.equal(
    resolveWorkflowState({ hasPrerequisite: false }),
    "blocked",
    "Missing prerequisite yields blocked state",
  );
  assert.equal(
    resolveWorkflowState({ isConfigured: false }),
    "initial",
    "Unconfigured workflow yields initial state",
  );
  assert.equal(
    resolveWorkflowState({ isConfigured: true, hasResults: false }),
    "empty",
    "Configured workflow with 0 results yields empty state",
  );
  assert.equal(
    resolveWorkflowState({ isConfigured: true, hasResults: true }),
    "ready",
    "Configured workflow with results yields ready state",
  );
});

test("shouldRenderControl enforces state-appropriate control visibility", () => {
  // Error / unavailable state
  assert.equal(shouldRenderControl("error", "recovery"), true);
  assert.equal(shouldRenderControl("error", "action"), false);
  assert.equal(shouldRenderControl("unavailable", "navigation"), true);
  assert.equal(shouldRenderControl("unavailable", "results-filter"), false);

  // Loading state
  assert.equal(shouldRenderControl("loading", "status"), true);
  assert.equal(shouldRenderControl("loading", "action"), false);

  // Initial state
  assert.equal(shouldRenderControl("initial", "results-filter"), false);
  assert.equal(shouldRenderControl("initial", "action"), true);

  // Ready / empty state
  assert.equal(shouldRenderControl("ready", "action"), true);
  assert.equal(shouldRenderControl("ready", "results-filter"), true);
  assert.equal(shouldRenderControl("empty", "recovery"), true);
});

test("shouldDisableControl only disables when purpose is clear and completion is possible", () => {
  // If prerequisite is not visible or action cannot complete, should not disable (hide instead)
  assert.equal(
    shouldDisableControl({ isActionable: false, hasVisiblePrerequisite: false }),
    false,
  );
  assert.equal(
    shouldDisableControl({ isActionable: false, canComplete: false }),
    false,
  );

  // When prerequisite is visible and action can complete but is not ready: disable
  assert.equal(
    shouldDisableControl({ isActionable: false, hasVisiblePrerequisite: true, canComplete: true }),
    true,
  );

  // When ready and actionable: enable
  assert.equal(
    shouldDisableControl({ isActionable: true, hasVisiblePrerequisite: true, canComplete: true }),
    false,
  );
});

test("filterDependentOptions filters downstream selector options cleanly", () => {
  const allTargets = [
    { id: "csf-2", connectedTo: ["nist-800-53", "nist-800-171"] },
    { id: "cui-policy", connectedTo: ["nist-800-171"] },
    { id: "cmmc-2", connectedTo: [] },
  ];

  const forNist53 = filterDependentOptions(allTargets, (t) =>
    t.connectedTo.includes("nist-800-53"),
  );
  assert.deepEqual(forNist53.map((t) => t.id), ["csf-2"]);

  const forNist171 = filterDependentOptions(allTargets, (t) =>
    t.connectedTo.includes("nist-800-171"),
  );
  assert.deepEqual(forNist171.map((t) => t.id), ["csf-2", "cui-policy"]);

  // Edge cases
  assert.deepEqual(filterDependentOptions(null as any, () => true), []);
  assert.deepEqual(filterDependentOptions(allTargets, null as any), allTargets);
});

test("PageHeader automatically suppresses duplicate eyebrow when it matches title", () => {
  // Case 1: Duplicate eyebrow and title (e.g. "Atlas" & "Atlas")
  const duplicateMarkup = renderToStaticMarkup(
    React.createElement(PageHeader, {
      eyebrow: "Atlas",
      title: "Atlas",
      summary: "Start with a topic.",
    }),
  );
  assert.doesNotMatch(
    duplicateMarkup,
    /class="eyebrow page-header-eyebrow"/,
    "Duplicate eyebrow must be omitted",
  );
  assert.match(duplicateMarkup, /<h1>Atlas<\/h1>/);

  // Case 2: Distinct eyebrow providing real location/scope
  const distinctMarkup = renderToStaticMarkup(
    React.createElement(PageHeader, {
      eyebrow: "Practitioner guide",
      title: "Using FedRAMP Inheritance",
      summary: "Understanding inherited cloud controls.",
    }),
  );
  assert.match(
    distinctMarkup,
    /<span class="eyebrow page-header-eyebrow">Practitioner guide<\/span>/,
    "Distinct eyebrow must be preserved",
  );
  assert.match(distinctMarkup, /<h1>Using FedRAMP Inheritance<\/h1>/);
});

test("EmptyState renders accessible status and actionable recovery", () => {
  let clicked = false;
  const markup = renderToStaticMarkup(
    React.createElement(EmptyState, {
      title: "No matching records",
      message: "Try adjusting your search terms or clearing active filters.",
      actionLabel: "Reset filters",
      onAction: () => { clicked = true; },
      tone: "default",
    }),
  );

  assert.match(markup, /role="status"/);
  assert.match(markup, /<h3 class="empty-state-title">No matching records<\/h3>/);
  assert.match(markup, /<p class="empty-state-message">Try adjusting your search terms or clearing active filters.<\/p>/);
  assert.match(markup, /<button.*?>Reset filters<\/button>/);
});

test("StepIndicator renders ordered, non-interactive progress with done, current and future steps", () => {
  const steps = [
    { id: "mode", label: "Select Mode" },
    { id: "source", label: "Choose Source" },
    { id: "results", label: "Review Mappings" },
  ];

  const markup = renderToStaticMarkup(
    React.createElement(StepIndicator, {
      steps,
      currentStep: 2,
    }),
  );

  assert.match(markup, /<nav aria-label="Step progress" class="staged-flow-steps"><ol class="step-list"/);
  assert.match(markup, /--step-count:3;--step-progress:0.5/, "the line is drawn from the real position");
  assert.match(markup, /class="step-item is-done"/, "Step 1 should be done");
  assert.match(markup, /aria-current="step" class="step-item is-current"/, "Step 2 is the current step");
  assert.match(markup, /class="step-item is-future"/, "Step 3 is still ahead");
  assert.equal((markup.match(/aria-current=/g) || []).length, 1, "exactly one current step");
  // State is carried by more than color: a check mark and hidden text for done.
  assert.match(markup, /<svg[^>]*tabler-icon-check/, "done steps show a check mark");
  assert.match(markup, /<span class="visually-hidden"> \(done\)<\/span>/);
  // Steps are status, not controls.
  assert.doesNotMatch(markup, /<(a|button)\b/);
});

test("StepIndicator supports any step count and draws the outcome step without a number", () => {
  const steps = [
    { id: "a", label: "One" },
    { id: "b", label: "Two" },
    { id: "c", label: "Three" },
    { id: "d", label: "Four" },
    { id: "plan", label: "Your plan", outcome: true },
  ];
  const first = renderToStaticMarkup(React.createElement(StepIndicator, { steps, currentStep: 1 }));
  const last = renderToStaticMarkup(React.createElement(StepIndicator, { steps, currentStep: 5 }));

  assert.match(first, /--step-count:5;--step-progress:0"/);
  assert.match(last, /--step-progress:1"/);
  assert.match(last, /class="step-item is-current is-outcome"/);
  assert.equal((last.match(/class="step-number"/g) || []).length, 4, "the outcome is not numbered");
});

test("stepEyebrow derives a panel label from the same step definitions", () => {
  const steps = [
    { id: "choose", label: "Choose" },
    { id: "set-up", label: "Set up" },
    { id: "plan", label: "Your plan", outcome: true },
  ];
  assert.equal(stepEyebrow(steps, "set-up"), "02 / Set up");
  assert.equal(stepEyebrow(steps, "plan"), "Your plan");
  assert.equal(stepEyebrow(steps, "missing"), "");
});

test("FilterBar renders controls container and clear action when filters are active", () => {
  const withActive = renderToStaticMarkup(
    React.createElement(FilterBar, {
      activeCount: 3,
      onReset: () => {},
      resetLabel: "Clear all filters",
      children: React.createElement("input", { placeholder: "Search..." }),
    }),
  );
  assert.match(withActive, /<button class="filter-bar-reset".*?>Clear all filters<\/button>/);

  const withoutActive = renderToStaticMarkup(
    React.createElement(FilterBar, {
      activeCount: 0,
      onReset: () => {},
      children: React.createElement("input", { placeholder: "Search..." }),
    }),
  );
  assert.doesNotMatch(withoutActive, /filter-bar-reset/);
});

test("SourceProvenanceSummary formats publisher metadata concisely", () => {
  const markup = renderToStaticMarkup(
    React.createElement(SourceProvenanceSummary, {
      owner: "NIST",
      version: "Rev. 5",
      lastChecked: "2026-08-01",
      officialUrl: "https://csrc.nist.gov/publications/detail/sp/800-53/rev-5/final",
    }),
  );
  assert.match(markup, /<span class="source-provenance-owner">NIST<\/span>/);
  assert.match(markup, /<span class="source-provenance-version"> · Rev. 5<\/span>/);
  assert.match(markup, /<span class="source-provenance-checked"> · Checked 2026-08-01<\/span>/);
  assert.match(markup, /href="https:\/\/csrc.nist.gov\/publications\/detail\/sp\/800-53\/rev-5\/final"/);
});


test("restored Orbital cover keeps original hierarchy, escaped data and a hidden no-JS fallback",()=>{
  const root=parse(renderSignalCover({metrics:{compact:{records:'Records fixture',connections:'Connections fixture',publications:'Sources fixture'}},signals:[{label:'NIST'},{label:'<unsafe>'}],sourceDate:'Source date fixture'}));
  const cover=root.querySelector('[data-signal-cover]')!;
  assert.ok(cover.hasAttribute('hidden'));
  assert.equal(cover.getAttribute('role'),'dialog');
  assert.equal(cover.getAttribute('aria-modal'),'true');
  assert.equal(cover.querySelector('h1')!.textContent.replace(/\s+/g,' ').trim(),'Make federal cybersecurity make sense.');
  assert.equal(cover.querySelector('[data-signal-cover-enter]')!.textContent,'Enter the Atlas');
  assert.ok(cover.querySelector('.signal-cover__flightplan[aria-hidden="true"]'));
  assert.match(cover.textContent,/Ctrl\+Alt\+/);
  assert.match(cover.textContent,/Records fixture/);
  assert.match(cover.textContent,/Source date fixture/);
  assert.equal(cover.querySelector('unsafe'),null);
});


test("the Home cover cannot take over a first-entry Library deep link",()=>{
  const previousDocument=globalThis.document,previousLocation=globalThis.location;
  let removed=0;
  try{
    Object.assign(globalThis,{document:{querySelector:()=>null},location:{hash:'#/library?q=AC-2'}});
    const cleanup=connectSignalCover({remove:()=>removed++} as unknown as Parameters<typeof connectSignalCover>[0]);
    assert.equal(removed,1);
    assert.equal(typeof cleanup,'function');
    cleanup();
    assert.equal(removed,1);
  }finally{Object.assign(globalThis,{document:previousDocument,location:previousLocation});}
});


test("Home SSR retains the curated search, Atlas and Resources beneath its hidden introduction",async()=>{
  await import('../helpers/register-ssr-css.mjs');
  const {HomePage}=await import('../../src/ui/pages/HomePage');
  const root=parse(renderToStaticMarkup(React.createElement(HomePage,{onNavigate:()=>{},onOpenSearch:()=>{}})));
  assert.equal(root.querySelectorAll('[data-signal-cover]').length,1);
  assert.ok(root.querySelector('[data-signal-cover]')!.hasAttribute('hidden'));
  assert.ok(root.querySelector('.home-curated .home-search input[aria-label="Search Control Atlas"]'));
  assert.ok(root.querySelector('.home-curated [aria-label="Atlas preview"]'));
  assert.equal(root.querySelector('.home-resource-feature a')!.getAttribute('href'),'#/resources');
  assert.equal(root.querySelector('.home-section-heading a')!.getAttribute('href'),'#/pulse');
});


test("small record primitives preserve every existing shared helper export", () => {
  for (const name of ['Badge', 'copyText', 'formatRelationshipLabel', 'scrollElementBelowHeader'] as const) {
    assert.equal(recordPrimitives[name], pagePrimitives[name], name);
  }
});

test("record section actions and shared identity retain their existing reader contract", () => {
  const root = parse(renderToStaticMarkup(React.createElement(RecordJumpButton, { targetId: "record-sources", children: "Sources" })));
  assert.equal(root.querySelector("button")?.getAttribute("type"), "button");
  assert.equal(root.textContent, "Sources");
  assert.equal(PRODUCT_DEFINITION, productCopy.product.definition);
  assert.equal(PRODUCT_HERO, productCopy.home.definition);
});

test("Back recognizes a repeated hash visit even when the browser dropped the entry key", () => {
  const globals = ["window", "document", "HTMLElement", "HTMLAnchorElement"] as const;
  const descriptors = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  const previous = { ...routeRestoration };
  const initial = routeScrollPositions.get(0);
  const listeners = new Map<string, () => void>();
  class Anchor {
    matches() { return false; }
    closest() { return null; }
    hasAttribute(name: string) { return name === "href"; }
    getAttribute() { return "#/record/nist-800-53/IA-5.2"; }
  }
  const anchor = new Anchor();
  const history = {
    state: { caScrollY: 1036, unrelated: "retain" } as Record<string, unknown>,
    replaceState(next: Record<string, unknown>) { this.state = next; },
  };
  const values = [{
    history, scrollY: 1036,
    addEventListener(name: string, listener: () => void) { listeners.set(name, listener); },
    removeEventListener(name: string) { listeners.delete(name); },
  }, { activeElement: anchor, querySelectorAll: () => [anchor] }, Anchor, Anchor];
  globals.forEach((name, index) => Object.defineProperty(globalThis, name, { configurable: true, value: values[index] }));
  let saved = 0;
  try {
    routeRestoration.key = null;
    routeScrollPositions.set(0, 210);
    const detach = trackRouteScroll();
    listeners.get("scroll")!();
    detach();
    assert.equal(routeScrollPositions.get(0), 210);
    saveScrollPosition();
    saved = getNavigationKey();
    assert.ok(saved > 0);
    assert.equal(history.state.unrelated, "retain");
    const origin = structuredClone(history.state);
    assert.deepEqual(origin.caRecordOrigin, { href: anchor.getAttribute(), occurrence: 0 });
    history.state = { caNavKey: nextNavigationKey() };
    // A full reload forgets the originating document's in-memory maps.
    routeReturnFocusTargets.delete(saved);
    routeScrollPositions.delete(saved);
    history.state = origin;
    beginRouteRestoration(Object.assign(new Event("popstate"), { state: origin }));
    assert.equal(isRouteRestorationPending(saved), true);
    assert.equal(routeScrollPositions.get(saved), 1036);
    assert.deepEqual(routeReturnFocusTargets.get(saved), { href: anchor.getAttribute(), occurrence: 0 });
  } finally {
    routeRestoration.removeListeners();
    Object.assign(routeRestoration, previous);
    if (saved) { routeReturnFocusTargets.delete(saved); routeScrollPositions.delete(saved); }
    if (initial === undefined) routeScrollPositions.delete(0);
    else routeScrollPositions.set(0, initial);
    globals.forEach((name, i) => {
      if (descriptors[i]) Object.defineProperty(globalThis, name, descriptors[i]!);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
});

test("only the committed destination can consume heading focus and reader input wins while loading", () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const events = new EventTarget();
  const frames = new Map<number, () => void>();
  let sequence = 0, moves = 0;
  const paint = () => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach(callback => callback());
  };
  const target = { getClientRects: () => [1], hasAttribute: () => true, focus: () => { moves++; } };
  Object.defineProperty(globalThis, "window", { configurable: true, value: Object.assign(events, {
    requestAnimationFrame(fn: () => void) { frames.set(++sequence, fn); return sequence; },
    cancelAnimationFrame(id: number) { frames.delete(id); },
    getComputedStyle() { return { visibility: "visible" }; },
  }) });
  Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelectorAll: () => [target] } });
  const path = "/build/tasks/build-authorization-package";
  const pending: { current: { path: string } | null } = { current: { path: "/build/tasks" } };
  try {
    const old = scheduleRouteHeadingFocus(pending, "/build/tasks", true)!;
    paint();
    const next = { path };
    pending.current = next;
    events.dispatchEvent(new Event("focusin"));
    paint();
    old();
    assert.equal(pending.current, next);
    assert.equal(moves, 0);
    const clean = scheduleRouteHeadingFocus(pending, path, true)!;
    paint();
    assert.equal(moves, 0);
    paint();
    clean();
    assert.equal(moves, 1);
    assert.equal(pending.current, null);
    for (const name of ["focusin", "pointerdown", "keydown", "wheel", "touchstart"]) {
      pending.current = { path };
      const stop = scheduleRouteHeadingFocus(pending, path, false)!;
      events.dispatchEvent(new Event(name));
      stop();
      assert.equal(pending.current, null, name);
      assert.equal(scheduleRouteHeadingFocus(pending, path, true), undefined);
    }
    pending.current = { path };
    const dispose = scheduleRouteHeadingFocus(pending, path, true)!;
    paint();
    dispose();
    paint();
    events.dispatchEvent(new Event("keydown"));
    assert.deepEqual(pending.current, { path });
    assert.equal(moves, 1);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test('a workspace push settles native scroll without overriding the reader or Back', () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const events = new EventTarget();
  let sequence = 0, focusCount = 0, position = 0;
  const frames = new Map<number, () => void>();
  const send = (name: string) => events.dispatchEvent(new Event(name));
  const paint = () => {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(callback => callback());
  };
  const history = { state: { caNavKey: 302 } };
  const view = Object.assign(events, {
    history, onscrollend: null,
    requestAnimationFrame(fn: () => void) { frames.set(++sequence, fn); return sequence; },
    cancelAnimationFrame(id: number) { frames.delete(id); },
    getComputedStyle() { return { visibility: 'visible' }; },
    scrollTo({ top, behavior }: { top: number; behavior: string }) {
      assert.equal(behavior, 'instant');
      position = top;
    },
  });
  Object.defineProperty(view, 'scrollY', { get: () => position });
  const header = { getBoundingClientRect: () => ({ height: 68, bottom: 68 }) };
  const heading = {
    getClientRects: () => [1], hasAttribute: () => true,
    getBoundingClientRect: () => ({ top: 181 - position, bottom: 225 - position }),
    focus() { focusCount++; doc.activeElement = heading; send('focusin'); },
  };
  const doc = {
    activeElement: null as unknown,
    querySelectorAll: (selector: string) => selector.includes('site-header') ? [header] : [heading],
  };
  const released = () => {
    for (const name of ['focusin', 'pointerdown', 'wheel', 'touchstart', 'keydown', 'hashchange', 'popstate', 'scroll', 'scrollend']) {
      assert.equal(getEventListeners(events, name).length, 0, name);
    }
    assert.equal(frames.size, 0);
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: view });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  const path = '/build/tasks/build-authorization-package';
  const start = ({ startAtTop = true, ended = 'pending', distance = 147 } = {}) => {
    position = focusCount = 0;
    doc.activeElement = null;
    const pending = { current: { path, startAtTop } };
    const clean = scheduleRouteHeadingFocus(pending, path, true)!;
    // Firefox emitted scrollend at zero, then resumed the previous Space scroll.
    send('scrollend');
    paint();
    position = distance;
    if (ended === 'before-scroll') send('scrollend');
    if (distance) send('scroll');
    if (ended === 'after-scroll') send('scrollend');
    paint();
    assert.equal(focusCount, 1);
    assert.equal(doc.activeElement, heading);
    assert.equal(pending.current, null);
    return clean;
  };
  const finish = () => {
    position = 607;
    send('scroll');
    if ('onscrollend' in view) send('scrollend');
    paint();
    paint();
    paint();
    assert.equal(focusCount, 1);
    assert.equal(frames.size, 0);
  };
  try {
    let clean = start();
    finish();
    assert.equal(position, 0);
    released();
    assert.ok(heading.getBoundingClientRect().top >= header.getBoundingClientRect().bottom);
    finish();
    assert.equal(position, 607, 'the next scroll belongs to the reader');
    clean();
    clean = start({ ended: 'after-scroll', distance: 536 });
    paint();
    paint();
    assert.equal(position, 0, 'motion that finished before focus');
    clean();
    clean = start({ ended: 'before-scroll', distance: 421 });
    paint();
    paint();
    assert.equal(position, 0, 'the trailing scroll at the settled position cannot restart motion');
    released();
    clean();
    clean = start({ ended: 'after-scroll', distance: 10 });
    paint();
    paint();
    assert.equal(position, 10, 'leave a fully visible heading alone');
    clean();
    clean = start({ distance: 147 });
    paint();
    position = 233;
    paint();
    assert.equal(position, 233, 'do not correct during a moving frame');
    finish();
    assert.equal(position, 0, 'wait for a stable position');
    released();
    clean();
    clean = start({ distance: 121 });
    paint();
    paint();
    assert.equal(position, 0, 'an interrupted scroll may end behind the header without a final scrollend');
    released();
    clean();
    clean = start({ distance: 0 });
    paint();
    paint();
    released();
    finish();
    assert.equal(position, 607, 'cancelled motion cannot claim a later scrollbar drag');
    clean();
    clean = start({ distance: 0 });
    send('scrollend');
    finish();
    assert.equal(position, 0, 'the first scroll can arrive after heading focus and a reset at zero');
    released();
    clean();
    clean = start({ distance: 0 });
    send('keydown');
    finish();
    assert.equal(position, 607, 'the next key after focus cancels delayed motion handling');
    released();
    clean();
    clean = start({ startAtTop: false });
    finish();
    assert.equal(position, 607, 'a section link owns its own position');
    clean();
    for (const event of ['pointerdown', 'wheel', 'keydown', 'touchstart', 'focusin', 'popstate', 'hashchange', 'cleanup', 'new entry']) {
      clean = start();
      if (event === 'cleanup') clean();
      else if (event === 'new entry') history.state.caNavKey++;
      else send(event);
      finish();
      assert.equal(position, 607, event);
      released();
      clean();
    }
    Reflect.deleteProperty(view, 'onscrollend');
    clean = start({ distance: 0 });
    paint();
    finish();
    assert.equal(position, 0, 'delayed motion without native scrollend');
    released();
    clean();
    clean = start({ distance: 536 });
    paint();
    paint();
    assert.equal(position, 0, 'a clipped title can be revealed on focus without native scrollend');
    released();
    clean();
    clean = start();
    finish();
    assert.equal(position, 0, 'motion can also finish after focus without native scrollend');
    released();
    clean();
    clean = start();
    send('wheel');
    finish();
    assert.equal(position, 607);
    released();
    clean();
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('new native hash entries cannot consume saved Back positions or focus', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previous = { ...routeRestoration };
  let state: any = { caNavKey: 400 };
  const location = { hash: '#/record/disa-stig/V-205646' };
  const scrolls: unknown[] = [];
  const listeners = new Map<string, (event: Event) => void>();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location, scrollTo(options: unknown) { scrolls.push(options); },
    scrollY: 3172, history: { get state() { return state; }, replaceState(next: unknown) { state = next; } },
    addEventListener(name: string, listener: (event: Event) => void) { listeners.set(name, listener); },
    removeEventListener(name: string) { listeners.delete(name); },
  } });
  try {
    nextNavigationKey();
    state = null;
    routeRestoration.key = 400;
    routeScrollPositions.set(400, 900);
    routeRestoration.interrupted = false;
    routeRestoration.removeListeners = () => {};
    beginRouteRestoration(Object.assign(new Event('popstate'), { state: null }));
    const fresh = getNavigationKey();
    assert.ok(fresh > 400);
    assert.deepEqual(scrolls, [{ top: 0, behavior: 'instant' }], 'A new address cannot inherit the previous viewport.');
    assert.equal(isRouteRestorationPending(), false);
    assert.equal(routeRestoration.key, null);
    assert.equal(routeScrollPositions.get(400), 900, 'A clamped outgoing layout cannot overwrite pending Back intent.');
    state = { caNavKey: 400 };
    beginRouteRestoration(Object.assign(new Event('popstate'), { state }));
    assert.equal(isRouteRestorationPending(), true);
    assert.equal(routeRestoration.key, 400);
    assert.equal(scrolls.length, 1, 'Back must retain its saved destination.');
    const pointer = listeners.get('pointerdown');
    assert.ok(pointer);
    pointer({ isTrusted: true } as Event);
    assert.equal(isRouteRestorationPending(), false);
    assert.equal(routeRestoration.interrupted, true);
    location.hash = '#section-discussion';
    state = null;
    beginRouteRestoration(Object.assign(new Event('popstate'), { state }));
    assert.equal(scrolls.length, 1, 'Native document anchors keep browser positioning.');
  } finally {
    routeRestoration.removeListeners();
    Object.assign(routeRestoration, previous);
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test("DISA history survives canonical Library and benchmark links without changing other routes", () => {
  for (const href of [
    appHref("search", { query: "Windows", disaHistory: "true" }),
    appHref("catalog-detail", { catalog: "disa-stig", family: "Example", edition: "V1R1", disaHistory: "true" }),
  ]) {
    const [path, query] = href.slice(1).split("?");
    const restored = parseHashLocation(path, `?${query}`);
    assert.equal("disaHistory" in restored && restored.disaHistory, "true");
    const regular = parseHashLocation(path, `?${query.replace("disaHistory=true", "disaHistory=no")}`);
    assert.ok(!("disaHistory" in regular) || !regular.disaHistory);
  }
});

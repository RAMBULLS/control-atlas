import assert from "node:assert/strict";
import test from "node:test";

import { normalizeViewState, parseViewState, serializeViewState } from "../../src/ui/lib/viewState";
import { canonicalizeHashLocation } from "../../src/ui/lib/routeIdentity";

test("Library area facets survive normalize, serialize, and parse", () => {
  const state = normalizeViewState("search", {
    view: "search",
    area: "atlas:LIMB-ASSESSMENT",
    query: "assessment",
  });

  assert.equal(state.view, "search");
  assert.equal(state.area, "atlas:LIMB-ASSESSMENT");
  const parsed = parseViewState(serializeViewState(state));
  assert.equal(parsed.view, "search");
  assert.equal(parsed.area, "atlas:LIMB-ASSESSMENT");
});

test("Library publication grouping survives a copied Map link with its query and scope", () => {
  const state = normalizeViewState("search", {
    query: "phishing", sort: "identifier", kind: "requirements", viewMode: "map",
    groupBy: "publication", publicationGroup: "disa-stig",
  });
  assert.equal(state.view, "search");
  const parsed = parseViewState(serializeViewState(state));
  assert.equal(parsed.view, "search");
  for (const key of ["groupBy", "publicationGroup", "sort", "query", "kind", "viewMode"] as const) {
    assert.equal(parsed[key], state[key]);
  }
  assert.equal(canonicalizeHashLocation("/library?q=phishing&group=publication&publicationGroup=disa-stig&view=map").requiresReplace, false);
});

test("Resources map view survives normalize, serialize, and parse", () => {
  const state = normalizeViewState("commons", {
    view: "commons",
    query: "OSCAL",
    viewMode: "map",
  });

  assert.equal(state.view, "commons");
  assert.equal(state.viewMode, "map");
  const parsed = parseViewState(serializeViewState(state));
  assert.equal(parsed.view, "commons");
  assert.equal(parsed.viewMode, "map");
  assert.deepEqual(canonicalizeHashLocation("/resources?viewMode=map"), {
    canonicalPath: "/resources?viewMode=map",
    recoveryMessage: "",
    requiresReplace: false,
  });
});

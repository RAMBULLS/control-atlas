import { RESOURCE_CATEGORIES as routeCategories, resourceCategoryId as routeCategoryId, resourceCategoryFor as routeCategoryFor } from "../src/shared/resource-categories.mjs";
import { RESOURCE_CATEGORIES, resourceCategoryFor } from "../src/ui/lib/resourcesDirectory.mjs";
import assert from "node:assert/strict";
import { mergeResourceMembership } from "../src/shared/resource-membership.mjs";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import {
  PRIMARY_BROWSE_CATEGORIES,
  filterDirectoryResources,
  primaryBrowseCategory,
  primaryBrowseCategoryCounts,
  searchDirectoryResources,
  sortDirectoryResources,
} from "../src/ui/lib/resourcesDirectory.mjs";
import { contextualResourceRecommendations } from "../src/ui/lib/contextualResourceRecommendations.mjs";

const dataset = JSON.parse(readFileSync(resolve("data/commons-resource-dataset.json"), "utf8"));
const resources = dataset.resources;

test("CA-RES-001/002: Resources retains its directory identity, expanded collections, and complete browse taxonomy", () => {
  assert.equal(resources.length, 202);
  assert.equal(dataset.collections.length, 17);
  const categories = resources.map(primaryBrowseCategory);
  assert.equal(categories.filter(Boolean).length, resources.length);
  assert.deepEqual(
    primaryBrowseCategoryCounts(resources).map(({ id, count }) => [id, count]),
    [["rules", 1], ["catalogs", 45], ["templates", 5], ["tools", 106], ["community", 33], ["reference", 12]],
  );
  assert.equal(new Set(PRIMARY_BROWSE_CATEGORIES.map(({ id }) => id)).size, 6);
});

test("CA-RES-003: directory search establishes match eligibility before ordering", () => {
  assert.deepEqual(searchDirectoryResources(resources, "zzzzqqqq"), []);
  assert.ok(searchDirectoryResources(resources, "OSCAL").some((resource) => resource.id === "official-nist-oscal"));
});

test("clearing a query restores the previous browse scope", () => {
  const scope = filterDirectoryResources(resources, { category: "tools", lane: "open_source" });
  const searched = searchDirectoryResources(scope, "STIG");
  assert.ok(searched.length > 0);
  assert.deepEqual(searchDirectoryResources(scope, "").map((resource) => resource.id), scope.map((resource) => resource.id));
});

test("mixed-case facet values match resource metadata case-insensitively", () => {
  const owner = "National Institute of Standards and Technology";
  const matches = filterDirectoryResources(resources, { owner });
  assert.ok(matches.length > 0);
  assert.ok(matches.every((resource) => resource.publisher === owner));
});

test("contextual recommendations expose derived provenance without structural parentage", () => {
  const recommendations = contextualResourceRecommendations({
    resources,
    contextType: "template",
    contextId: "security-plan-starter",
    maxItems: 3,
  });
  assert.ok(recommendations.length > 0);
  for (const recommendation of recommendations) {
    assert.match(recommendation.target, /^template:/);
    assert.equal(recommendation.relation, "contextual metadata match");
    assert.match(recommendation.reason, /^Derived from /);
    assert.equal(recommendation.provenance, "Derived from existing Resources metadata");
    assert.match(recommendation.reviewDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(recommendation.structural, false);
    assert.equal("parent" in recommendation, false);
  }
});

test("the six direct resource categories partition every admitted entry without hiding unknown or historical types", () => {
  assert.deepEqual(RESOURCE_CATEGORIES.map(group => group.label), ['Tools','Communities','Portals & services','Training','Datasets','References & ecosystems']);
  const ids = new Set(RESOURCE_CATEGORIES.map(group => group.id));
  assert.ok(resources.every(resource => ids.has(resourceCategoryFor(resource))));
  assert.equal(resourceCategoryFor({ resourceType: 'restricted_service' }), 'portals');
  assert.equal(resourceCategoryFor({ resourceType: 'historical_reference' }), 'references');
  assert.equal(resourceCategoryFor({ resourceType: 'unknown_future_type' }), 'references');
  const partition = RESOURCE_CATEGORIES.flatMap(group => filterDirectoryResources(resources, { browseCategory: group.id }));
  assert.equal(partition.length, resources.length);
  assert.equal(new Set(partition.map(resource => resource.id)).size, resources.length);
});


test("merged Resources order covers every admitted tool and never promotes retrieval-only entries as recently checked", () => {
  const registry = JSON.parse(readFileSync("data/compliance-tool-registry.json", "utf8"));
  const merged = mergeResourceMembership(resources, registry);
  const before = merged.resources.map(resource => resource.id);
  const alphabetic = sortDirectoryResources(merged.resources, "name");
  assert.equal(alphabetic.length, 206);
  assert.deepEqual(sortDirectoryResources(merged.resources).map(resource => resource.id), alphabetic.map(resource => resource.id));
  assert.deepEqual([...alphabetic.map(resource => resource.id)].sort(), [...before].sort());
  for (const resource of merged.additions) assert.ok(alphabetic.indexOf(resource) < alphabetic.findIndex(item => item.id === "tool-zeek"), resource.id);
  const checked = sortDirectoryResources(merged.resources, "checked");
  assert.deepEqual(checked.slice(-4).map(resource => resource.id).sort(), merged.additions.map(resource => resource.id).sort());
  assert.ok(checked.slice(0, -4).every(resource => resource.lastCheckedAt));
  assert.deepEqual(merged.resources.map(resource => resource.id), before, "sorting never mutates accepted membership order");
  const matches = searchDirectoryResources(merged.resources, "STIG");
  assert.deepEqual(sortDirectoryResources(matches, "relevance", "STIG"), matches, "a query retains its actual relevance rank");
});

test("route category validation shares the complete directory taxonomy without importing search", () => {
  assert.equal(routeCategories, RESOURCE_CATEGORIES);
  assert.equal(routeCategoryFor, resourceCategoryFor);
  for (const category of RESOURCE_CATEGORIES) assert.equal(routeCategoryId(category.id), category.id);
  for (const value of ["", "unknown", null, undefined]) assert.equal(routeCategoryId(value), "");
  assert.equal(routeCategoryFor({ resourceType: "tool" }), "tool");
  assert.equal(routeCategoryFor({ resourceType: "official_portal" }), "portals");
  assert.equal(routeCategoryFor({ resourceType: "archived_reference" }), "references");
});

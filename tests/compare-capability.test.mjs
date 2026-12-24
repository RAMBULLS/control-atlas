import assert from "node:assert/strict";
import test from "node:test";

import { isComparisonCapableEdge, mappingSourceIdsForEdge, } from "../src/shared/compare-capability.mjs";

function edge(overrides = {}) {
  return {
    publication_status: "published",
    relationship_type: "maps_to",
    relationship_class: "correlation",
    source_refs: [{ source_id: "some-source" }],
    ...overrides,
  };
}

test("isComparisonCapableEdge requires publication_status published", () => {
  assert.equal(isComparisonCapableEdge(edge({ publication_status: "candidate" })), false);
  assert.equal(isComparisonCapableEdge(edge({ publication_status: "editorial" })), false);
  assert.equal(isComparisonCapableEdge(edge()), true);
});

test("capability excludes withdrawn or historical endpoints on either side and fails closed on missing nodes", () => {
  const active = { lifecycle_status: 'active' };
  assert.equal(isComparisonCapableEdge(edge(), active, active), true);
  for (const unavailable of [undefined, { lifecycle_status: 'withdrawn' }, { lifecycle_status: 'historical' }, { metadata: { publisher_withdrawal: { status: 'withdrawn' } } }]) {
    assert.equal(isComparisonCapableEdge(edge(), active, unavailable), false);
    assert.equal(isComparisonCapableEdge(edge(), unavailable, active), false);
  }
});

test("isComparisonCapableEdge excludes issued_under (a legal-authority pointer, not a crosswalk)", () => {
  assert.equal(
    isComparisonCapableEdge(
      edge({ relationship_type: "issued_under", relationship_class: undefined }),
    ),
    false,
  );
});

test("isComparisonCapableEdge requires the correlation class (default-derived when absent)", () => {
  assert.equal(
    isComparisonCapableEdge(edge({ relationship_class: "structural" })),
    false,
  );
  assert.equal(
    isComparisonCapableEdge(edge({ relationship_class: "organizing" })),
    false,
  );
  // No explicit class stamped: derived from relationship_type via
  // defaultRelationshipClass, which falls through to "correlation" for an
  // ordinary mapping type like "maps_to".
  assert.equal(
    isComparisonCapableEdge(edge({ relationship_class: undefined })),
    true,
  );
});

test("isComparisonCapableEdge rejects a missing/null edge", () => {
  assert.equal(isComparisonCapableEdge(null), false);
  assert.equal(isComparisonCapableEdge(undefined), false);
});

test("mappingSourceIdsForEdge dedupes and accepts either source_id or sourceId spelling", () => {
  assert.deepEqual(
    mappingSourceIdsForEdge(
      edge({
        source_refs: [
          { source_id: "a" },
          { sourceId: "a" },
          { source_id: "b" },
          {},
        ],
      }),
    ).sort(),
    ["a", "b"],
  );
  assert.deepEqual(mappingSourceIdsForEdge(edge({ source_refs: [] })), []);
  assert.deepEqual(mappingSourceIdsForEdge(edge({ source_refs: undefined })), []);
});


test("unknown predicates cannot become comparison capability through the default correlation class", () => {
  assert.equal(isComparisonCapableEdge(edge({ relationship_type: "unreviewed_relation", relationship_class: undefined })), false);
});


test("publication-level program context cannot establish framework coverage in either direction", () => {
  const catalog = { node_type: "catalog" };
  const designation = { node_type: "policy" };
  for (const [from, to] of [[catalog, designation], [designation, catalog]]) {
    assert.equal(isComparisonCapableEdge(edge({ relationship_type: "protects" }), from, to), false);
    assert.equal(isComparisonCapableEdge(edge({ relationship_type: "supports", relationship_class: "applicability" }), from, to), false);
  }
  assert.equal(isComparisonCapableEdge(edge({ relationship_type: "concept_crosswalk" }), { node_type: "category" }, { node_type: "requirement" }), true);
});

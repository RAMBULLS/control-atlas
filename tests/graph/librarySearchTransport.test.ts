import assert from "node:assert/strict";
import test from "node:test";

import { compactLibrarySearchTransport, expandLibrarySearchTransport, LIBRARY_DOCUMENT_FIELDS, } from "../../src/ui/lib/librarySearchTransport";

test("library search transport preserves every result-answer field", async () => {
  const document = {
    id: "nist-800-53:AC-2",
    item_id: "AC-2",
    search_aliases: ['NIST AC-2'],
    title: "Account Management",
    description_available: true,
    official_text_preview: "Manage system accounts, including establishing, activating, modifying, reviewing, disabling, and removing accounts.",
    object_type: "control",
    source_id: "nist-800-53",
    source_name: "SP 800-53 Rev. 5",
    publisher_name: "NIST",
    source_class: "federal_published",
    catalog_id: "nist-800-53",
    control_family: "Access Control",
    identity_category: "",
    classification_provenance: "publisher",
    related_categories: [
      {
        code: "AC",
        label: "Access Control",
        provenance: "referenced",
      },
    ],
    taxonomy_tags: [
      {
        id: "atlas:technology:identity",
        kind: "atlas_evidence",
      },
    ],
    severity: "",
    lifecycle_status: "withdrawn",
    lifecycle_summary: "Withdrawn. Addressed by 03.13.08.",
    published_connection_count: 7,
    published_cross_catalog_connection_count: 5,
    published_connection_catalog_count: 4,
  };
  const artifact = {
    schema_version: "1.0",
    library_search: {
      document_count: 1,
      facets: { publishers: ["NIST"] },
      documents: [document],
    },
  };

  const compacted = compactLibrarySearchTransport(artifact) as {
    library_search: {
      documents?: unknown;
      transport_columns: unknown[][];
      transport_format: string;
    };
  };
  assert.equal(compacted.library_search.documents, undefined);
  assert.equal(compacted.library_search.transport_format, "columns-v1");
  assert.equal(
    compacted.library_search.transport_columns.length,
    LIBRARY_DOCUMENT_FIELDS.length,
  );

  const expanded = await expandLibrarySearchTransport(compacted) as typeof artifact;
  assert.deepEqual(expanded.library_search.documents, [document]);
  assert.deepEqual(expanded.library_search.facets.publishers, ["NIST"]);
  for (const removed of [1, 2]) {
    const oldColumns = structuredClone(compacted);
    oldColumns.library_search.transport_columns.splice(-removed);
    const legacy = await expandLibrarySearchTransport(oldColumns) as typeof artifact;
    const omittedFields = new Set(LIBRARY_DOCUMENT_FIELDS.slice(-removed));
    const expected = Object.fromEntries(Object.entries(document).filter(([field]) => !omittedFields.has(field as typeof LIBRARY_DOCUMENT_FIELDS[number])));
    assert.deepEqual(legacy.library_search.documents, [expected]);
  }
  const oldColumns = structuredClone(compacted);
  oldColumns.library_search.transport_columns.splice(-3);
  const legacy = await expandLibrarySearchTransport(oldColumns) as typeof artifact;
  const { search_aliases: omitted, lifecycle_status: omittedStatus, lifecycle_summary: omittedSummary, ...oldDocument } = document;
  assert.deepEqual(legacy.library_search.documents, [oldDocument]);
  assert.deepEqual(omitted, ['NIST AC-2']);
  assert.equal(omittedStatus, 'withdrawn');
  assert.equal(omittedSummary, 'Withdrawn. Addressed by 03.13.08.');
});

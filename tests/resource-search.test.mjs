import assert from "node:assert/strict";
import test from "node:test";

import { searchResourceDocuments } from "../src/ui/lib/resourceSearch.mjs";

const documents = [
  {
    id: "acme",
    name: "ACME Scanner",
    shortName: "ACME",
    summary: "Checks configuration files.",
    whyIncluded: "Published open-source utility.",
    searchableText: "scanner configuration",
  },
  {
    id: "oscal",
    name: "OSCAL Tools",
    shortName: "OSCAL",
    summary: "Works with OSCAL documents.",
    whyIncluded: "Public schema tooling.",
    searchableText: "oscal schema document",
  },
];

test("resource Search uses one MiniSearch owner with stable match evidence", () => {
  const result = searchResourceDocuments(documents, "OSCAL");
  assert.equal(result[0].document.id, "oscal");
  assert.ok(result[0].evidence.length > 0);
  assert.equal(searchResourceDocuments(documents, "not-present").length, 0);
});


test("exact resource names retain their identity instead of expanding domain tokens", () => {
  const resources = [
    { id: "ecosystem-abuse-ch", name: "abuse.ch", shortName: "abuse.ch", summary: "Threat intelligence", searchableText: "" },
    { id: "check", name: "Configuration Checker", shortName: "Checker", summary: "Checks configuration", searchableText: "" },
    { id: "stig", name: "STIG Viewer", shortName: "Viewer", summary: "STIG tools for checklists", searchableText: "STIG tools" },
  ];
  for (const query of ["abuse.ch", " ABUSE.CH "]) {
    assert.deepEqual(searchResourceDocuments(resources, query).map(row => row.document.id), ["ecosystem-abuse-ch"]);
    assert.deepEqual(searchResourceDocuments(resources, query)[0].evidence, ["name", "shortName"]);
  }
  assert.deepEqual(searchResourceDocuments(resources, "STIG tools").map(row => row.document.id), ["stig"]);
  assert.ok(searchResourceDocuments(resources, "Check").some(row => row.document.id === "check"));
});


test("a named tool family keeps the exact match first and distinct titles available", () => {
  const family = [
    { id: "modules", name: "STIG Manager Client Modules" },
    { id: "mentions", name: "Unrelated client", summary: "Imports STIG Manager data" },
    { id: "manager", name: "STIG Manager Orchestration System", shortName: "STIG Manager" },
    { id: "near", name: "STIG Managers Forum" },
  ];
  const results = searchResourceDocuments(family, "  stig manager ");
  assert.deepEqual(results.map(row => row.document.id), ["manager", "modules"]);
  assert.deepEqual(results.map(row => row.evidence), [["shortName"], ["name"]]);
  assert.deepEqual(searchResourceDocuments(family, "STIG Manager", 1), [results[0]]);
  assert.deepEqual(searchResourceDocuments(family, "STIG Manager Client Modules"), [results[1]]);
});

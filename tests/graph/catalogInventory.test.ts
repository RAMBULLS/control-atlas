import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";

import { catalogRecordPreview, paginateCatalogRecords, publicationSourceForCatalog } from "../../src/ui/lib/catalogInventory";

test("catalog identity resolves only from the catalog root publication source", () => {
  const sources = new Map([
    ["nist-oscal", { id: "nist-oscal" }],
    ["nist-csf-2", { id: "nist-csf-2" }],
  ]);
  const runtime = {
    getNodes: () => [
      {
        node_type: "catalog",
        source_id: "nist-csf-2",
        metadata: { catalog_id: "csf-2" },
      },
    ],
    getSource: (id: string) => sources.get(id),
  };

  assert.equal(
    publicationSourceForCatalog(runtime, "csf-2")?.id,
    "nist-csf-2",
  );
});

test("catalog identity fails closed when the catalog root has no exact source", () => {
  const runtime = {
    getNodes: () => [
      {
        node_type: "catalog",
        metadata: { catalog_id: "csf-2" },
      },
    ],
    getSource: () => ({ id: "nist-oscal" }),
  };
  assert.equal(publicationSourceForCatalog(runtime, "csf-2"), null);
});

test("catalog pagination exposes every eligible record exactly once", () => {
  const records = Array.from({ length: 237 }, (_, index) => `record-${index}`);
  const first = paginateCatalogRecords(records, 1, 100);
  const second = paginateCatalogRecords(records, 2, 100);
  const third = paginateCatalogRecords(records, 3, 100);

  assert.equal(first.pageCount, 3);
  assert.deepEqual(
    [...first.records, ...second.records, ...third.records],
    records,
  );
  assert.equal(new Set([...first.records, ...second.records, ...third.records]).size, 237);
  assert.equal(paginateCatalogRecords(records, 4, 100).valid, false);
});


test("catalog previews retain concise statements and bound long publisher text without title repetition", () => {
  const requirement = "Limit system access to authorized users, processes acting on behalf of authorized users, and devices.";
  assert.equal(catalogRecordPreview({ label: "3.1.1", metadata: { title: "3.1.1", description: requirement } }), requirement);
  assert.equal(catalogRecordPreview({ label: "AC-2", metadata: { description: "AC-2" } }), "");
  assert.equal(catalogRecordPreview({ metadata: { title: "Authorize\naccess", description: "Authorize access" } }), "");
  for (const text of ["A long STIG discussion. ".repeat(100), "An assessment objective. ".repeat(100)]) {
    const preview = catalogRecordPreview({ metadata: { description: text } });
    assert.ok(preview.length <= 240);
    assert.ok(preview.endsWith("…"));
    assert.ok(text.startsWith(preview.slice(0, -1)));
  }
});


test("real long STIG and assessment previews stay compact while Rev. 2 keeps its statement", () => {
  const wanted = new Set(['disa-stig:V-245807', 'nist-800-53a:AC-2', 'nist-800-171-rev2:3.1.1']);
  const selected = new Map<string, Parameters<typeof catalogRecordPreview>[0]>();
  for (const file of readdirSync('data/generated/graph-data/nodes').filter(file => file.endsWith('.json'))) {
    for (const node of JSON.parse(readFileSync(`data/generated/graph-data/nodes/${file}`, 'utf8')).nodes) {
      if (!wanted.has(node.id)) continue;
      assert.equal(typeof node.metadata?.description, 'string');
      selected.set(node.id, node);
    }
  }
  assert.equal(selected.size, wanted.size);
  for (const id of ['disa-stig:V-245807', 'nist-800-53a:AC-2']) {
    const node = selected.get(id)!;
    assert.ok(node.metadata!.description!.length > 600, `${id} exercises actual long text`);
    assert.ok(catalogRecordPreview(node).length <= 240);
    const field = id.startsWith('nist-800-53a:') ? 'procedure_text' : 'description';
    assert.ok(node.claim_evidence?.some(claim => claim.field_path === `/metadata/${field}`), `${id} preview retains field evidence`);
    assert.ok(node.metadata![field]!.replace(/\s+/g, ' ').trim().startsWith(catalogRecordPreview(node).slice(0, -1)));
  }
  const requirement = selected.get('nist-800-171-rev2:3.1.1')!;
  assert.equal(catalogRecordPreview(requirement), requirement.metadata!.description);
  assert.match(catalogRecordPreview(requirement), /^Limit system access to authorized users/);
});

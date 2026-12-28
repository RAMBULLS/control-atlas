import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCompareExportData } from "../../src/ui/lib/compareExport";
import { completeCompareInventory, filterReferencePresence } from "../../src/ui/lib/compareInventory";
import { buildMappingInventoryRows } from "../../src/shared/content-comparison.mjs";

const record = (id: string) => ({ id: `nist-800-171:${id}`, node_type: "requirement",
  label: id, metadata: { catalog_id: "nist-800-171", item_id: id } });

describe("whole-publication inventory", () => {
  it("retains mapped rows and includes admitted requirements without references", () => {
    const mapped = [{ from_id: "nist-800-171:3.1.1", from_item_id: "3.1.1",
      targets: [{ to_id: "nist-800-53:AC-2" }] }];
    const rows = completeCompareInventory(mapped, [record("3.1.1"), record("3.1.2")], "nist-800-171");
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0].targets, mapped[0].targets);
    assert.deepEqual(filterReferencePresence(rows, "unmapped").map((row) => row.from_item_id), ["3.1.2"]);
    assert.equal(filterReferencePresence(rows, "mapped").length, 1);
  });
  it("does not invent counterparts for an admitted empty mapping set", () => {
    const rows = completeCompareInventory([], [record("3.1.1")], "nist-800-171");
    assert.deepEqual(rows[0].targets, []);
    assert.deepEqual(filterReferencePresence(rows, "mapped"), []);
    assert.deepEqual(completeCompareInventory([], [], "nist-800-171"), []);
  });

  it("distinguishes a filtered-out reference from a genuine gap on screen and in exports", () => {
    const before = new Set(["nist-800-171:3.1.1"]);
    const rows = completeCompareInventory([], [record("3.1.1"), record("3.1.2")], "nist-800-171", before);
    assert.deepEqual(filterReferencePresence(rows, "unmapped").map((row) => row.from_item_id), ["3.1.2"]);
    assert.deepEqual(filterReferencePresence(rows, "mapped"), []);
    const exported = buildCompareExportData({ rows, buildLabel: "fixture", generatedAt: "2026-12-23T00:00:00Z",
      sourceCatalog: { id: "nist-800-171" }, targetCatalog: { id: "nist-800-53" }, resolveSource: () => null });
    assert.equal(exported.mappingCount, 0);
    assert.deepEqual(exported.crosswalk.slice(1).map(row => row[4]),
      ["No reference matches the selected filters", "No documented reference in this crosswalk"]);
  });

  it("honors publisher-only withdrawals on either side of the inventory", () => {
    const retired = record("3.1.13");
    const withdrawn = { ...retired, metadata: { ...retired.metadata, publisher_withdrawal: { status: "withdrawn" } } };
    const current = record("3.1.1");
    for (const [a, b] of [[withdrawn, current], [current, withdrawn]]) {
      const rows = buildMappingInventoryRows([a], [b], [{ edge_id: "old", from_id: a.id, to_id: b.id }]);
      assert.deepEqual(rows.map(row => row.group).sort(), [a === withdrawn ? "only_b" : "only_a", "withdrawn"]);
      assert.match(rows.find(row => row.group === "withdrawn")?.alignment, /Withdrawn in this edition/);
    }
  });
});


  it("withdrawn rows stay reachable but cannot count as current mappings or mapping gaps", () => {
    const withdrawn = { ...record("3.1.13"), lifecycle_status: "withdrawn", metadata: { ...record("3.1.13").metadata,
      publisher_withdrawal: { status: "withdrawn", references: [{ relationship: "addressed_by", href: "03.13.08", target_id: "3.13.8", target_catalog: "nist-800-171" }] } } };
    const rows = completeCompareInventory([{ from_id: withdrawn.id, targets: [{ to_id: "nist-800-53:AC-1" }] }], [withdrawn, record("3.1.1")], "nist-800-171");
    assert.equal(rows.length, 2);
    assert.deepEqual(filterReferencePresence(rows, "mapped"), []);
    assert.deepEqual(filterReferencePresence(rows, "unmapped").map((row) => row.from_item_id), ["3.1.1"]);
    const historical = filterReferencePresence(rows, "withdrawn");
    assert.equal(historical.length, 1);
    assert.deepEqual(historical[0].targets, []);
    assert.equal(historical[0].publisher_withdrawal?.references[0].target_id, "3.13.8");
    const inventory = buildMappingInventoryRows([withdrawn], [record("3.1.1")], [{ edge_id: "old-reference", from_id: withdrawn.id, to_id: record("3.1.1").id }]);
    assert.equal(inventory.some((row) => row.group === "mapped"), false);
    assert.equal(inventory.find((row) => row.a?.id === withdrawn.id)?.group, "withdrawn");
    const exported = buildCompareExportData({ buildLabel: "fixture", generatedAt: "2026-12-23T00:00:00Z", rows: historical,
      sourceCatalog: { id: "nist-800-171", name: "SP 800-171 Rev. 3" }, targetCatalog: { id: "nist-800-53", name: "SP 800-53" }, resolveSource: () => null });
    assert.equal(exported.mappingCount, 0);
    assert.match(exported.crosswalk[1][4], /Withdrawn in this edition; addressed_by: 03.13.08/);
    assert.ok(!exported.crosswalk[1].join(" ").includes("No documented reference"));
  });

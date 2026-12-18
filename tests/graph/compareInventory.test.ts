import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { completeCompareInventory, filterReferencePresence } from "../../src/ui/lib/compareInventory";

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
});

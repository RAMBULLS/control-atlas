import test from "node:test";
import assert from "node:assert/strict";
import { attachNistControlReferences, attachWithdrawalDestinations } from "../src/shared/nist-control-references.mjs";

test("attachNistControlReferences attaches only same-publication resolved anchors and leaves source text unchanged", () => {
  const originalDiscussion =
    "See [PL-4](#pl-4), [PS-6](#ps-6), [PL-4 again](#PL-4), [IA-5(1)](#ia-5.1), [missing](#zz-99), [other-pub](#only-53a), and [external](https://example.com#pl-4).";

  const nodes = [
    {
      id: "nist-800-53:IA-5",
      node_type: "control",
      metadata: {
        catalog_id: "nist-800-53",
        item_id: "IA-5",
        discussion: originalDiscussion,
      },
    },
    {
      id: "nist-800-53:PL-4",
      node_type: "control",
      metadata: {
        catalog_id: "nist-800-53",
        item_id: "PL-4",
        discussion: "No local references here.",
      },
    },
    {
      id: "nist-800-53:PS-6",
      node_type: "control",
      metadata: {
        catalog_id: "nist-800-53",
        item_id: "PS-6",
      },
    },
    {
      id: "nist-800-53:IA-5(1)",
      node_type: "control_enhancement",
      metadata: {
        catalog_id: "nist-800-53",
        item_id: "IA-5(1)",
      },
    },
    {
      id: "nist-800-53a:ONLY-53A",
      node_type: "control",
      metadata: {
        catalog_id: "nist-800-53a",
        item_id: "ONLY-53A",
        discussion: "Cross-ref [PL-4](#pl-4) should not be attached to non-800-53.",
      },
    },
  ];

  attachNistControlReferences(nodes);

  // Source text remains literally unchanged.
  assert.equal(nodes[0].metadata.discussion, originalDiscussion);

  // Only resolved same-publication controls/enhancements are attached.
  assert.deepEqual(nodes[0].metadata.publisher_control_references, {
    "pl-4": "nist-800-53:PL-4",
    "ps-6": "nist-800-53:PS-6",
    "ia-5.1": "nist-800-53:IA-5(1)",
  });

  // Records with no resolved references or outside nist-800-53 do not get the field.
  assert.equal("publisher_control_references" in nodes[1].metadata, false);
  assert.equal("publisher_control_references" in nodes[4].metadata, false);
});


test("withdrawal binding rejects absent controls and missing clauses while preserving the actual family destination", () => {
  const node = { id: 'nist-800-53:AC-2.10', metadata: { catalog_id: 'nist-800-53', publisher_withdrawal: { references: [
    { href: 'AC-2_SMT.K', target_catalog: 'nist-800-53', target_id: 'AC-2', clause_id: 'ac-2_smt.k' },
    { href: 'SR', target_catalog: 'nist-800-53', target_id: 'FAMILY-SR' },
    { href: 'ZZ-99', target_catalog: 'nist-800-53', target_id: 'ZZ-99' },
  ] } } };
  const control = { id: 'nist-800-53:AC-2', metadata: { catalog_id: 'nist-800-53', source_text_presentation: { description: { blocks: [{ roots: [{ id: 'ac-2_smt', children: [{ id: 'ac-2_smt.a' }] }] }] } } } };
  const family = { id: 'nist-800-53:FAMILY-SR', metadata: { catalog_id: 'nist-800-53' } };
  attachWithdrawalDestinations([node, control, family]);
  assert.deepEqual(node.metadata.publisher_control_references, { sr: family.id });
  control.metadata.source_text_presentation.description.blocks[0].roots[0].children.push({ id: 'ac-2_smt.k' });
  attachWithdrawalDestinations([node, control, family]);
  assert.deepEqual(node.metadata.publisher_control_references, { sr: family.id, 'ac-2_smt.k': control.id });
});

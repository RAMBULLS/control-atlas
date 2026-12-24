/** Compare scope is about what the endpoints represent, not the size of a file. */
const IMPLEMENTATION_TYPES = new Set([
  "zt_reference_component", "zt_product_component", "zt_logical_component",
  "zt_build", "zt_collaborator", "zt_mapping_contributor", "zt_assessment_question",
]);

export function comparisonPairKey(source, target) {
  if (!source || !target || source === target) return "";
  return [source, target].sort().join("|");
}

export function comparisonScopeForNodes(nodes) {
  return nodes.some((node) => IMPLEMENTATION_TYPES.has(node.node_type))
    ? "implementation" : "frameworks";
}

export function comparisonScopeAllowed(scope, intent) {
  return intent === "item-mapping" || scope === (intent || "frameworks");
}

export function comparisonExcerptFor(node) {
  const metadata = node?.metadata;
  // Rev. 2 identifies requirements by number alone. Keep context in the
  // compact comparison artifact without copying every record's full text.
  if (metadata?.catalog_id !== "nist-800-171-rev2" ||
      (metadata.title && metadata.title !== metadata.item_id)) return "";
  if (typeof metadata.comparison_excerpt === "string") return metadata.comparison_excerpt;
  const text = typeof metadata.description === "string" ? metadata.description.replace(/\s+/g, " ").trim() : "";
  if (text.length <= 120) return text;
  const end = text.lastIndexOf(" ", 119);
  return `${text.slice(0, end > 0 ? end : 119)}…`;
}

// Reversing columns does not reverse the publisher's assertion. These are
// display predicates only; every result also retains the native endpoints,
// predicate, qualifiers and source locators for inspection/export.
const INVERSE = Object.freeze({
  supports: "supported_by", supported_by: "supports",
  references: "referenced_by", referenced_by: "references",
  assesses: "assessed_by", assessed_by: "assesses",
  selects: "selected_by", selected_by: "selects",
  mitigates: "mitigated_by", mitigated_by: "mitigates",
  requires: "required_by", required_by: "requires",
  depends_on: "dependency_of", dependency_of: "depends_on",
  uses: "used_by", used_by: "uses", protects: "protected_by", protected_by: "protects",
  extends: "extended_by", extended_by: "extends", describes: "described_by", described_by: "describes",
  subset_of: "superset_of", superset_of: "subset_of", applies_to: "applied_by",
  maps_to: "maps_to", concept_crosswalk: "concept_crosswalk", equivalent: "equivalent",
});

export function orientedRelationshipType(type, reversed) {
  if (!reversed) return type;
  // An unknown directed predicate must not acquire an invented inverse.
  return INVERSE[type] || `inverse_of_${type}`;
}


/** Preserve old comparison bookmarks as truthful program context, not coverage gaps. */
export function programComparisonContext(source, target) {
  const pair = new Set([source, target]);
  if (pair.has('cui-policy') && ['nist-800-171', 'nist-800-171-rev2', 'nist-800-172'].some(id => pair.has(id))) {
    return { kind: 'cui', title: 'CUI program context',
      description: 'These publications describe protection of CUI. The program-level reference does not map individual requirements or establish coverage gaps.',
      catalogs: [source, target] };
  }
  if (pair.has('cmmc-2') && ['nist-800-171', 'nist-800-171-rev2', 'nist-800-172'].some(id => pair.has(id))) {
    return { kind: 'cmmc', title: 'CMMC requirements by level',
      description: 'Level 2 uses the 110 requirements in SP 800-171 Rev. 2. Level 3 adds 24 selected requirements from the February 2021 edition of SP 800-172. SP 800-171 Rev. 3 does not replace the cited Rev. 2 requirements in this CMMC rule.',
      catalogs: ['cmmc-2', 'nist-800-171-rev2'] };
  }
  return null;
}

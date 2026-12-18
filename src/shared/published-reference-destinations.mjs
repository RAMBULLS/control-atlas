/** An edition-aware citation destination is navigation, never an equivalence.
 * @param {any} reference
 * @param {(id: string) => boolean} [hasRecord]
 */
export function publishedReferenceDestination(reference, hasRecord = () => false) {
  if (!/^NIST SP 800-53(?:A)?(?:\s|$)/i.test(String(reference.title || ""))) return null;
  const assessment = /800-53A/i.test(reference.title);
  const version = String(reference.version || "");
  if (assessment ? version !== "1" : !["3", "4", "5"].includes(version)) return null;
  const purpose = assessment ? "Assessment procedure" : "Control requirement";
  const match = String(reference.index || "").match(/^([A-Z]{2}-\d+)(?:\s*\((\d+)\))?/);
  const node = !assessment && version === "5" && match
    ? `nist-800-53:${match[1]}${match[2] ? "." + match[2] : ""}` : "";
  if (node && hasRecord(node)) return { purpose, node, note: "The cited clause is within this retained control." };
  // Exact historical landing pages verified against NIST, not inferred from URL patterns.
  const historical = assessment && version === "1" ? "https://csrc.nist.gov/pubs/sp/800/53/a/r1/final"
    : !assessment && version === "3" ? "https://csrc.nist.gov/pubs/sp/800/53/r3/upd3/final"
      : !assessment && version === "4" ? "https://csrc.nist.gov/pubs/sp/800/53/r4/upd3/final" : "";
  const fallback = historical || (!assessment && version === "5" ? "https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final" : "");
  return { purpose, node: "", fallback,
    label: `Find ${reference.title}${version ? " · Version " + version : ""} at NIST`,
    note: version === "5" && !assessment ? "This cited control is not available in this view."
      : historical ? "This cited edition is not retained in Atlas. NIST marks this edition withdrawn." : "This cited edition is not available in this view." };
}

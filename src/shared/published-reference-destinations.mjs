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


// Same publisher workbook and admitted digest; its submitted location is
// retained as provenance, while access uses the publisher's public repository.
export const PSSCRM_WORKBOOK = Object.freeze({
  submission: 194,
  original: 'https://p-sscrm.github.io/assets/data/P-SSCRM_to_SSDF_CROSSWALK_20260219.xlsx',
  url: 'https://raw.githubusercontent.com/p-sscrm/p-sscrm.github.io/main/static/data/P-SSCRM_to_SSDF_CROSSWALK_20260219.xlsx',
  sha256: 'sha256:6cf6178d0e19c782c35bcf03ffae8cc41a06362a8c9ae5aef15ae94b473db898',
  byte_length: 16571,
});

/** Access navigation never changes the submitted citation or its receipt. */
export function submittedReferenceDestination(source) {
  // A retained submission cites the original address. A successful recovery
  // records the verified repository URL. Both require the same exact bytes.
  if (source.id === PSSCRM_WORKBOOK.submission &&
    [PSSCRM_WORKBOOK.original, PSSCRM_WORKBOOK.url].includes(source.artifact_url)) {
    return source.sha256 === PSSCRM_WORKBOOK.sha256
      ? { url: PSSCRM_WORKBOOK.url, label: 'Open the submitted workbook in the publisher repository' } : null;
  }
  return /^https:\/\//.test(source.artifact_url || '')
    ? { url: source.artifact_url, label: 'Open the submitted reference' } : null;
}

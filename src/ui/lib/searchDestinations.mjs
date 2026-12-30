const TEMPLATE_ALIASES = new Map([
  ["poam", "poam_starter"],
  ["poam working register", "poam_starter"],
  ["evidence matrix", "evidence_expectation_matrix"],
  ["evidence expectation matrix", "evidence_expectation_matrix"],
  ["ssp", "security_plan_starter"],
  ["system security plan", "security_plan_starter"],
  ["security plan starter", "security_plan_starter"],
  ["how do i write a system security plan", "security_plan_starter"],
]);

const RESOURCE_ALIASES = new Map([
  ["emass", "service-dcsa-nisp-emass"],
  ["nisp emass", "service-dcsa-nisp-emass"],
]);

/** An exact publisher roster name opens its named entry; other searches open the guide normally.
 * @param {{id: string, catalog_id?: string, item_id?: string, record_sections?: Array<{id: string, name: string}>, metadata?: {catalog_id?: string, item_id?: string, participation?: {participants: Array<{id: string, name: string}>}}}} document
 * @param {string} query
 * @returns {{node: string, recordSection?: string}}
 */
export function recordSearchPatch(document, query) {
  const patch = { node: document.id };
  if (document.id !== 'nist-zt:SP1800-35' || (document.catalog_id || document.metadata?.catalog_id) !== 'nist-zt' ||
      (document.item_id || document.metadata?.item_id) !== 'SP1800-35') return patch;
  const normalized = normalizeQuery(query);
  if (!normalized) return patch;
  const sections = document.record_sections || document.metadata?.participation?.participants || [];
  const names = Array.isArray(sections) ? sections : [];
  const participant = names.find(entry => entry && normalizeQuery(entry.name) === normalized && /^COLLABORATOR-[A-Z0-9-]+$/.test(entry.id));
  return participant ? { ...patch, recordSection: participant.id } : patch;
}

// Whole publication names and explicitly scoped tasks only. A topic mention
// within a longer query should continue through ordinary records search.
/** @type {Array<[RegExp, Array<[string, string?, string?, string?]>]>} */
const PUBLICATION_QUERIES = [
  [/^(?:cisa )?(?:cpgs?|cross-sector cybersecurity performance goals)(?: 2\.0)?$/, [['cisa-cpg']]],
  [/^fisma(?: references?)?$/, [["fips-199"], ["nist-800-53b"]]],
  [/^(?:nist )?(?:sp )?800[- ]53(?: rev\.? ?5)?$/, [["nist-800-53"], ["nist-800-53a"]]],
  [/^(?:nist )?(?:sp )?800[- ]53a(?: rev\.? ?5)?$|^assessment procedures?$/, [["nist-800-53a"]]],
  [/^(?:nist )?(?:sp )?800[- ]171$/, [["nist-800-171"], ["nist-800-171-rev2"]]],
  [/^(?:nist )?(?:sp )?800[- ]171 rev\.? ?3$/, [["nist-800-171"]]],
  [/^(?:nist )?(?:sp )?800[- ]171 rev\.? ?2$/, [["nist-800-171-rev2"]]],
  [/^ac$/, [["nist-800-53", "Access Control"], ["nist-800-53a", "Access Control"]]],
  [/^(?:nist )?csf(?: 2(?:\.0)?)?$|^nist cybersecurity framework(?: 2\.0)?$/, [["csf-2"], ["nist-csf-1.1"]]],
  [/^(?:nist )?csf 1\.1$/, [["nist-csf-1.1"]]],
  [/^(?:mitre )?att&ck$/, [["mitre-attack"], ["mitre-attack-ics"]]],
  [/^rmf$|^(?:nist )?(?:sp )?800[- ]37(?: rev\.? ?2)?$/, [["nist-800-37"]]],
  [/^(?:disa )?srg$/, [["disa-srg"]]],
  [/^(?:disa )?stigs?$/, [["disa-stig"]]],
  [/^(?:microsoft )?windows 11(?: stig| security technical implementation guide)$/, [["disa-stig", "", "Windows 11"]]],
  [/^(?:microsoft )?windows server 2022(?: stig| security technical implementation guide)$/, [["disa-stig", "", "Windows Server 2022"]]],
  [/^(?:rhel|red hat enterprise linux) 9(?: stig| security technical implementation guide)$/, [["disa-stig", "", "Red Hat Enterprise Linux 9"]]],
  [/^zero trust$/, [["nist-zt"], ["dod-zt"]]],
  [/^cui$/, [["cui-policy"], ["nist-800-171"]]],
  [/^fedramp moderate$/, [["fedramp-rev5", "", "MODERATE", "MODERATE"]]],
  [/^cmmc level 2$/, [["cmmc-2", "", "LEVEL-2", "LEVEL-2"]]],
  [/^cmmc$/, [["cmmc-2"]]],
  [/^(?:fips )?199$/, [["fips-199"]]],
];

/**
 * @param {string} query
 * @param {ReadonlyArray<{id: string, name?: string, catalogName?: string, officialTitle?: string, source_id?: string, record_count?: number, leaf_record_count?: number}>} catalogs
 * @param {(id: string) => {id?: string, title?: string} | null | undefined} [getRecord]
 * @returns {{id: string, name: string, family: string, query: string, recordId?: string}[]}
 */
export function searchPublicationDestinations(query, catalogs, getRecord) {
  const normalized = normalizeQuery(query);
  if (!normalized) return [];
  // Keep scoped tasks and ambiguous edition choices. Otherwise match only
  // complete, published names from the active directory, never a topic mention.
  const choice = PUBLICATION_QUERIES.find(([pattern]) => pattern.test(normalized));
  /** @type {Array<[string, string?, string?, string?]>} */
  const targets = choice ? choice[1] : catalogs
    .filter((catalog) => [catalog.name, catalog.catalogName, catalog.officialTitle]
      .some((name) => name && normalizeQuery(name) === normalized))
    .map((catalog) => [catalog.id]);
  const destinations = [];
  for (const [id, family = "", term = "", itemId] of targets) {
    const catalog = catalogs.find((item) => item.id === id);
    if (!catalog) continue;
    if (id === 'cisa-cpg' && (catalog.source_id !== 'cisa-cpg' || !((catalog.leaf_record_count ?? catalog.record_count) > 0))) continue;
    const qualifiedId = itemId ? `${id}:${itemId}` : "";
    const record = qualifiedId && getRecord?.(qualifiedId);
    if (record && record.id === qualifiedId && record.title) {
      destinations.push({ id, name: record.title, family, query: term, recordId: qualifiedId });
    } else {
      destinations.push({ id, name: catalog.name || "", family, query: term });
    }
  }
  return destinations;
}

/**
 * @param {{id: string, family: string, query: string, recordId?: string}} publication
 * @returns {{view: "library-detail", patch: {node: string}} | {view: "catalog-detail", patch: {catalog: string, family: string, query: string, browseAll: string}}}
 */
export function publicationSearchDestination(publication) {
  if (publication.recordId) return { view: "library-detail", patch: { node: publication.recordId } };
  return {
    view: "catalog-detail",
    patch: {
      catalog: publication.id,
      family: publication.family,
      query: publication.query,
      browseAll: publication.family || (publication.query && publication.id !== "disa-stig") ? "true" : "",
    },
  };
}

/**
 * Normalize a search query for exact whole-phrase alias matching.
 *
 * @param {unknown} query
 * @returns {string}
 */
function normalizeQuery(query) {
  if (typeof query !== "string") {
    return "";
  }
  return query
    .trim()
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/\?$/, "")
    .replace(/poa&m/g, "poam");
}

/**
 * Resolve an exact verified search destination for a query when present
 * in the supplied active template or resource records.
 *
 * @param {string} query
 * @param {ReadonlyArray<Record<string, unknown>>} [templates]
 * @param {ReadonlyArray<{ id: string, name?: string }>} [resources]
 * @returns {{ kind: "template" | "resource", id: string, label: string } | null}
 */
export function searchDestinationFor(query, templates = [], resources = []) {
  const normalized = normalizeQuery(query);
  if (!normalized) {
    return null;
  }

  const templateId = TEMPLATE_ALIASES.get(normalized);
  if (templateId) {
    const list = Array.isArray(templates) ? templates : [];
    const match = list.find((record) => record && record.name === templateId);
    if (typeof match?.display_name !== "string" || !match.display_name.trim()) {
      return null;
    }
    return {
      kind: "template",
      id: templateId,
      label: match.display_name,
    };
  }

  const resourceId = RESOURCE_ALIASES.get(normalized);
  if (resourceId) {
    const list = Array.isArray(resources) ? resources : [];
    const match = list.find((record) => record && record.id === resourceId);
    if (!match?.name) {
      return null;
    }
    return {
      kind: "resource",
      id: match.id,
      label: match.name,
    };
  }

  return null;
}

/** Match only publisher references already selected by the build's disposition.
 * @param {string} query
 * @param {Array<{name: string, href: string}>} references
 * @returns {Array<{name: string, href: string}>}
 */
export function matchingLibraryReferenceDestinations(query, references) {
  const normalized = normalizeQuery(query);
  return references.filter(reference => {
    const name = String(reference.name || '').toLowerCase();
    if (!normalized || name.includes(normalized)) return true;
    return /^(?:cisa )?cpgs?$/.test(normalized) && name.includes('cybersecurity performance goals');
  });
}

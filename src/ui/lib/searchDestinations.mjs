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

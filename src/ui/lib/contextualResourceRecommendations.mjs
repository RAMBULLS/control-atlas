import { resourceAccessLabel, resourceOriginLabel } from "./resourceLabels.mjs";
import { resourceTaskContext } from "../../shared/practitioner-resource-context.mjs";

function textMatch(value, query) {
  return String(value || "").toLowerCase().includes(query);
}

function metadataMatch(resource, contextType, query) {
  if (contextType === "template") {
    return resource.resourceType === "template" || (resource.artifactTypes || []).includes("template")
      ? "resource type or artifact metadata"
      : "";
  }
  if (contextType === "stig") {
    return textMatch(resource.id, "stig") || (resource.frameworks || []).some((value) => textMatch(value, "stig"))
      ? "resource ID or framework metadata"
      : "";
  }
  if (contextType === "workforce") {
    return ["8140", "nice", "dcwf"].some((value) => textMatch(resource.id, value) || (resource.frameworks || []).some((framework) => textMatch(framework, value)))
      ? "resource ID or framework metadata"
      : "";
  }
  if (!query) return "";
  if (textMatch(resource.name, query) || textMatch(resource.shortName, query)) return "resource name metadata";
  if ((resource.frameworks || []).some((value) => textMatch(value, query))) return "framework metadata";
  if ((resource.searchKeywords || []).some((value) => textMatch(value, query))) return "search keyword metadata";
  if (textMatch(resource.summary, query)) return "resource summary metadata";
  return "";
}

export function contextualResourceRecommendations({ resources, contextType, contextId = "", query = "", framework = "", maxItems = 3, context = "" }) {
  if (context) return contextualResourceSet(resources, context).slice(0, maxItems);
  const normalizedQuery = String(query || contextId || framework).toLowerCase().trim();
  return resources
    .map((resource) => ({ resource, match: metadataMatch(resource, contextType, normalizedQuery) }))
    .filter(({ match }) => Boolean(match))
    .sort((left, right) => {
      if (left.resource.resourceLane === "official" && right.resource.resourceLane !== "official") return -1;
      if (right.resource.resourceLane === "official" && left.resource.resourceLane !== "official") return 1;
      return left.resource.name.localeCompare(right.resource.name);
    })
    .slice(0, maxItems)
    .map(({ resource, match }) => ({
      resource,
      target: `${contextType}:${contextId || query || framework || "current"}`,
      relation: "contextual metadata match",
      reason: `Derived from ${match}.`,
      provenance: "Derived from existing Resources metadata",
      reviewDate: resource.lastCheckedAt,
      structural: false,
    }));
}

const normalized = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const scopes = {
  "cui-policy": { query: "CUI", aliases: ["CUI", "CUI Registry", "NARA CUI Registry"] },
  "disa-stig": { query: "STIG", aliases: ["DISA STIG", "DoD STIG", "STIG"] },
  "disa-srg": { query: "SRG", aliases: ["DISA SRG", "SRG"] },
  "nist-800-53": { query: "800-53", aliases: ["NIST SP 800-53", "NIST 800-53", "800-53"] },
  "nist-800-53a": { query: "800-53A", aliases: ["NIST SP 800-53A", "NIST 800-53A", "800-53A"] },
  "nist-800-171": { query: "800-171", aliases: ["NIST SP 800-171", "NIST 800-171", "800-171"] },
  "nist-800-171-rev2": { query: "800-171", aliases: ["NIST SP 800-171", "NIST 800-171", "800-171"] },
  "nist-800-37": { query: "RMF", aliases: ["NIST SP 800-37", "NIST 800-37", "DoD RMF", "RMF"] },
  "fedramp-2026": { query: "FedRAMP", aliases: ["FedRAMP", "FedRAMP 20x", "FedRAMP 2026"] },
  "fedramp-rev5": { query: "FedRAMP", aliases: ["FedRAMP", "FedRAMP Rev5", "FedRAMP Rev. 5"] },
  "cmmc-2": { query: "CMMC", aliases: ["CMMC", "CMMC 2.0"] },
  "mitre-attack": { query: "ATT&CK", aliases: ["MITRE ATT&CK", "ATT&CK"] },
  "mitre-d3fend": { query: "D3FEND", aliases: ["MITRE D3FEND", "D3FEND"] },
};

/** Explicit structured associations qualify a suggestion. Prose overlap cannot. */
function qualification(resource, catalog, aliases) {
  if (catalog !== "fedramp-rev5" && ["template-fedramp-ssp-rev5", "template-fedramp-poam-rev5"].includes(resource.id)) return "";
  if (catalog === "cmmc-2" && resource.id === "service-sprs-cyber-reports") return "";
  const frameworks = (resource.frameworks || []);
  const values = [...frameworks, ...(resource.programs || []), ...(resource.controlFamilies || [])];
  if (catalog === "fedramp-2026" && frameworks.some(value => /fedramprev5/.test(normalized(value))) &&
      !frameworks.some(value => /fedramp(?:20x|2026)/.test(normalized(value)))) return "";
  if (catalog === "fedramp-rev5" && frameworks.some(value => /fedramp20x/.test(normalized(value))) &&
      !frameworks.some(value => /fedramprev5/.test(normalized(value)))) return "";
  const found = values.find(value => aliases.some(alias => {
    const key = normalized(alias), actual = normalized(value);
    return actual === key || new RegExp("^" + key + "(?:rev(?:ision)?[0-9]|[0-9])").test(actual);
  }));
  if (found) return `Lists ${found} in its framework or program coverage.`;
  if (catalog === "disa-stig" && (resource.artifactTypes || []).some((value) => /^stig_/.test(value)))
    return "Lists STIG assessment artifacts as supported inputs or outputs.";
  return "";
}


/** Full eligible set shared by contextual modules and the Resources directory. */
export function contextualResourceSet(resources, context) {
  const task=resourceTaskContext(context);
  if(task) return task.resources.flatMap(reference=>{
    const resource=resources.find(entry=>entry.id===reference.id);
    return resource ? [{resource,reason:"Selected for the existing assessment preparation task.",target:task.id,
      relation:"reviewed task reference",provenance:"Control Atlas assessment journey",structural:false}] : [];
  });
  const catalog = String(context || '').split(':')[0];
  const scope = scopes[catalog];
  if (!scope) return [];
  const seen = new Set();
  return resources.flatMap(resource => {
    const reason = qualification(resource, catalog, scope.aliases);
    if (!reason || seen.has(resource.id)) return [];
    seen.add(resource.id);
    return [{ resource, reason, target: 'catalog:' + catalog, relation: 'contextual metadata match',
      provenance: 'Derived from explicit Resources coverage metadata', structural: false }];
  }).sort((left, right) => {
    const priority = entry => catalog === 'disa-stig' && ['tool-disa-stig-viewer', 'tool-disa-scap-compliance-checker'].includes(entry.resource.id) ? 3 : entry.resource.resourceLane === 'official' ? entry.resource.resourceType === 'tool' ? 2 : 1 : 0;
    return priority(right) - priority(left) || left.resource.name.localeCompare(right.resource.name);
  });
}
export function eligibleContextualResources(resources, context) {
  return contextualResourceSet(resources, context).map(entry => entry.resource);
}
export function contextualScopeLabel(context) {
  return resourceTaskContext(context)?.label || scopes[String(context || '').split(':')[0]]?.query || '';
}


/** One eligibility owner for small contextual delivery and the full directory. */
export const RESOURCE_CONTEXT_IDS = Object.freeze([...Object.keys(scopes), "task:assessment"]);
export function resourceContextId(value) {
  const task = resourceTaskContext(value);
  if (task) return task.id;
  const catalog = String(value || "").split(":")[0];
  return Object.hasOwn(scopes, catalog) ? catalog : "";
}
export function resourceContextFile(value) {
  const context = resourceContextId(value);
  return context ? `resource-context/${context.replace(/:/g, "-")}.json` : "";
}
export function contextualResourceProjection(resources, context) {
  const searchOnly = new Set(["searchableText", "claimEvidence", "searchAliases", "searchKeywords", "whyIncluded"]);
  return eligibleContextualResources(resources, context).map(resource =>
    Object.fromEntries(Object.entries(resource).filter(([key]) => !searchOnly.has(key))));
}

// The reader and static generator use the same ordering and public labels.
export function sidebarMatches(resources, contextId, maxItems) {
  if (!contextualScopeLabel(contextId)) return [];
  const eligible = contextualResourceSet(resources, contextId);
  // Use the cross-platform content before a vendor guide on a short list.
  // This changes only the order of existing metadata-qualified matches.
  const catalog = contextId.split(":")[0];
  if (catalog === "nist-800-53" && maxItems < eligible.length) {
    const index = eligible.findIndex(entry => entry.resource.id === "tool-compliance-as-code");
    if (index > 0 && eligible[0].resource.resourceLane !== "official") eligible.unshift(...eligible.splice(index, 1));
  }
  // Prefer the two primary program destinations over discussion for CMMC.
  const community = catalog !== "cmmc-2" && eligible.find((entry) => entry.resource.resourceType === "community_forum");
  const selected = eligible.slice(0, maxItems);
  if (community && maxItems > (catalog === "disa-stig" ? 2 : 1) && !selected.some((entry) => entry.resource.id === community.resource.id))
    selected[selected.length - 1] = community;
  return selected;
}

// Short task labels for the sidebar only. Full descriptions, attribution,
// access instructions and tool history stay on the linked resource page.
// These labels never qualify a resource for a publication or record.
const resourceActions = new Map([
  ["tool-disa-stig-viewer", "Review findings and manage checklists manually."],
  ["tool-disa-scap-compliance-checker", "Run automated checks on supported platforms with SCAP content."],
  ["portal-dod-stig-srg", "Find DISA guidance and downloads."],
  ["tool-mitre-vulcan", "Develop STIG guidance from SRGs."],
  ["portal-dod-cmmc", "Check program status and scope."],
  ["portal-dod-cmmc-documentation", "Find scoping and assessment guides."],
  ["official-cui-registry", "Check category markings and authorities."],
  ["official-fedramp-20x", "Explore cloud authorization under 20x."],
  ["official-fedramp-marketplace", "Look up cloud offerings and assessors."],
  ["community-reddit-fedramp", "Discuss FedRAMP authorizations."],
  ["community-reddit-nistcontrols", "Discuss SP 800-53 and SP 800-171."],
  ["community-reddit-cmmc", "Discuss CMMC with other practitioners."],
  ["tool-compliance-as-code", "Find SCAP profiles and Ansible automation for Linux."],
  ["commercial-aws-govcloud-docs", "Read AWS guidance for FedRAMP and DoD workloads."],
  ["dataset-mitre-attack-json", "Download Enterprise techniques in STIX format."],
  ["dataset-mitre-d3fend-json", "Download the countermeasure graph."],
  ["tool-mitre-heimdall", "Visualize security assessment results."],
  ["tool-mitre-saf-cli", "Convert STIGs and process scan results."],
]);

export function sidebarCard(resource) {
  const name = resource.id === "tool-disa-scap-compliance-checker" ? "DISA SCAP Compliance Checker" : resource.shortName || resource.name;
  const origin = resource.resourceType === "community_forum" && resource.resourceLane === "practitioner"
    ? "Independent community" : resourceOriginLabel(resource.resourceLane);
  const access = resource.resourceType === "restricted_service"
    ? resource.publicAccessNotes || "Restricted access"
    : resource.toolRegistry?.statusLabel === "Restricted access"
      ? resource.toolRegistry.accessRequirements?.join(" ") || "Restricted access"
      : resourceAccessLabel(resource);
  const maintenance = [resource.maintenanceStatus, resource.lifecycle?.status]
    .filter(status => status && !["active", "maintained", "unknown"].includes(status));
  return {
    id: resource.id, name, canonicalUrl: resource.canonicalUrl,
    purpose: resourceActions.get(resource.id) || resource.cardPurpose || resource.summary,
    label: [origin, ...new Set(maintenance), access !== "Public" && access].filter(Boolean).join(" · "),
  };
}

export function recordResourcePreviews(resources) {
  return Object.fromEntries([...new Set(RESOURCE_CONTEXT_IDS.map(resourceContextId))].map(context => {
    const limit = resourceTaskContext(context)?.resources.length ?? 2;
    const matches = sidebarMatches(resources, context, limit);
    const items = matches.map(({ resource }) => sidebarCard(resource));
    return [context, { context, items, totalCount: eligibleContextualResources(resources, context).length }];
  }));
}

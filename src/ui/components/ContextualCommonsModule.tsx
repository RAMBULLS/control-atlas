import React, { useMemo } from "react";
import { IconExternalLink } from "@tabler/icons-react";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import type { ViewState } from "../lib/viewState";
import { contextualResourceRecommendations, contextualScopeLabel, eligibleContextualResources } from "../lib/contextualResourceRecommendations.mjs";
import { resourceAccessLabel, resourceOriginLabel } from "../lib/resourceLabels.mjs";
import { resourceTaskContext } from "../../shared/practitioner-resource-context.mjs";
import { AppLink } from "./AppLink";
type ContextualCommonsModuleProps = {
  bundle: RuntimeBundle | null;
  contextType: "control" | "catalog" | "stig" | "template" | "compare" | "guide" | "workforce";
  contextId?: string;
  query?: string;
  framework?: string;
  onNavigate?: (view: ViewState["view"], patch?: Partial<ViewState>) => void;
  title?: string;
  maxItems?: number;
};
export function contextualCommonsMatches({ bundle, contextType, contextId = "", maxItems = 3 }: ContextualCommonsModuleProps): any[] {
  const resources = (bundle?.commonsSearchIndex?.documents || bundle?.commonsDataset?.resources || []) as Array<any>;
  if (!contextualScopeLabel(contextId))
    return [];
  const eligible = contextualResourceRecommendations({ resources, contextType, contextId, context: contextId, maxItems: resources.length });
  // Use the cross-platform content before a vendor guide on a short list.
  // This changes only the order of existing metadata-qualified matches.
  const catalog = contextId.split(":")[0];
  if (catalog === "nist-800-53" && maxItems < eligible.length) {
    const index = eligible.findIndex(entry => entry.resource.id === "tool-compliance-as-code");
    if (index > 0 && eligible[0].resource.resourceLane !== "official") eligible.unshift(...eligible.splice(index, 1));
  }
  // Prefer the two primary program destinations over discussion for CMMC.
  const community = catalog !== "cmmc-2" && eligible.find((entry: any) => entry.resource.resourceType === "community_forum");
  const selected = eligible.slice(0, maxItems);
  if (community && maxItems > (catalog === "disa-stig" ? 2 : 1) && !selected.some((entry: any) => entry.resource.id === community.resource.id))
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

export function ContextualCommonsModule({ bundle, contextType, contextId = "", onNavigate, maxItems }: ContextualCommonsModuleProps) {
  const task = resourceTaskContext(contextId);
  const limit = maxItems ?? (task ? task.resources.length : 2);
  const catalog = task?.id || contextId.split(":")[0];
  const scopeLabel = contextualScopeLabel(catalog);
  const recommendations = useMemo(() => contextualCommonsMatches({ bundle, contextType, contextId, maxItems: limit }), [bundle, contextType, contextId, limit]);
  const hasMore = eligibleContextualResources(bundle?.commonsSearchIndex?.documents || bundle?.commonsDataset?.resources || [], catalog).length > recommendations.length;
  if (!recommendations.length)
    return null;
  return <aside
    className="contextual-resources"
    aria-label="Related resources"
    data-context-catalog={catalog}>
    <h3>{task ? onNavigate ? <AppLink tabIndex={0} onNavigate={onNavigate} view="atlas-map" patch={{ atlasJourney: "assessment" }}>{task.label}</AppLink> : task.label : "Related resources"}</h3>
    <ul>{recommendations.map(({ resource }) => {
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
      const external = `Open ${name} in a new tab`;
      return <li key={resource.id} data-context-resource-id={resource.id}>
        {onNavigate ? <AppLink
          tabIndex={0}
          id={`context-resource-${contextId}-${resource.id}`}
          data-route-return-focus
          onNavigate={onNavigate}
          view="commons-detail"
          patch={{ id: resource.id, context: catalog }}>{name}</AppLink> : <strong>{name}</strong>}
        <a tabIndex={0} className="contextual-resource-external" aria-label={external} title={external}
          href={resource.canonicalUrl} rel="noopener noreferrer" target="_blank"><IconExternalLink aria-hidden="true" size={17} /></a>
        <p>{resourceActions.get(resource.id) || resource.cardPurpose || resource.summary}</p>
        <p className="contextual-resources-label">{[origin, ...new Set(maintenance), access !== "Public" && access].filter(Boolean).join(" · ")}</p>
      </li>;
    })}</ul>
    {onNavigate && hasMore ? <AppLink tabIndex={0} id={`context-resources-more-${contextId}`} data-route-return-focus onNavigate={onNavigate} view="commons" patch={{ context: catalog, query: "" }}>More resources for {scopeLabel}</AppLink> : null}
  </aside>;
}

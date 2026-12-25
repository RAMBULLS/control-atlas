import React, { useMemo } from "react";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import type { ViewState } from "../lib/viewState";
import { contextualResourceRecommendations, contextualScopeLabel, eligibleContextualResources } from "../lib/contextualResourceRecommendations.mjs";
import { resourceAccessLabel, resourceOriginLabel, resourceTypeLabel } from "../lib/resourceLabels.mjs";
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
  const community = eligible.find((entry: any) => entry.resource.resourceType === "community_forum");
  const selected = eligible.slice(0, maxItems);
  if (community && maxItems > (contextId.split(":")[0] === "disa-stig" ? 2 : 1) && !selected.some((entry: any) => entry.resource.id === community.resource.id))
    selected[selected.length - 1] = community;
  return selected;
}
export function ContextualCommonsModule({ bundle, contextType, contextId = "", onNavigate, maxItems = 3 }: ContextualCommonsModuleProps) {
  const task = resourceTaskContext(contextId);
  const catalog = task?.id || contextId.split(":")[0];
  const scopeLabel = contextualScopeLabel(catalog);
  const recommendations = useMemo(() => contextualCommonsMatches({ bundle, contextType, contextId, maxItems }), [bundle, contextType, contextId, maxItems]);
  const hasMore = eligibleContextualResources(bundle?.commonsSearchIndex?.documents || bundle?.commonsDataset?.resources || [], catalog).length > recommendations.length;
  if (!recommendations.length)
    return null;
  return <aside
    className="contextual-resources space-y-3"
    aria-label="Related resources"
    data-context-catalog={catalog}>
    <h3>{task ? onNavigate ? <AppLink onNavigate={onNavigate} view="atlas-map" patch={{ atlasJourney: "assessment" }}>{task.label}</AppLink> : task.label : "Related resources"}</h3>
    <ul className="space-y-4">{recommendations.map(({ resource }) => {
      const registry = resource.toolRegistry;
      const identity = resource.resourceType === "community_forum" && resource.resourceLane === "practitioner"
        ? "Independent community" : [resourceOriginLabel(resource.resourceLane), registry ? "Tool registry" : resourceTypeLabel(resource.resourceType)].filter(Boolean).join(" · ");
      const access = registry ? registry.accessRequirements?.join(" ") : resourceAccessLabel(resource);
      return <li key={resource.id} data-context-resource-id={resource.id}>
        {onNavigate ? <AppLink
          id={`context-resource-${contextId}-${resource.id}`}
          data-route-return-focus
          onNavigate={onNavigate}
          view="commons-detail"
          patch={{ id: resource.id, context: catalog }}>{resource.name}</AppLink> : <strong>{resource.name}</strong>}
        <p>{identity}{resource.publisher ? ` · ${resource.publisher}` : ""}</p>
        <p>{resource.cardPurpose || resource.summary}</p>
        {access ? <p>{access}</p> : null}
        {registry?.statusLabel ? <p>{registry.statusLabel}</p> : null}
        {resource.maintenanceStatus && !["active", "maintained", "unknown"].includes(resource.maintenanceStatus) ? <p>{resource.maintenanceStatus}</p> : null}
        {resource.lifecycle?.status && !["active", "unknown"].includes(resource.lifecycle.status) ? <p>{resource.lifecycle.status}</p> : null}
        {registry?.retrievedOn ? <p>Tool information retrieved <time dateTime={registry.retrievedOn}>{registry.retrievedOn}</time>.</p> : null}
        <a href={resource.canonicalUrl} rel="noopener noreferrer" target="_blank">Open {resourceTypeLabel(resource.resourceType).toLowerCase()} ↗</a>
      </li>;
    })}</ul>
    {onNavigate && hasMore ? <AppLink id={`context-resources-more-${contextId}`} data-route-return-focus onNavigate={onNavigate} view="commons" patch={{ context: catalog, query: "" }}>More resources for {scopeLabel}</AppLink> : null}
  </aside>;
}

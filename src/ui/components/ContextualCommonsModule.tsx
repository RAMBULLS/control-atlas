import React, { useMemo } from "react";
import { IconExternalLink } from "@tabler/icons-react";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import type { ViewState } from "../lib/viewState";
import { contextualScopeLabel, eligibleContextualResources, sidebarMatches, sidebarCard } from "../lib/contextualResourceRecommendations.mjs";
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
export function contextualCommonsMatches({ bundle, contextId = "", maxItems = 3 }: ContextualCommonsModuleProps): any[] {
  const resources = (bundle?.commonsSearchIndex?.documents || bundle?.commonsDataset?.resources || []) as Array<any>;
  return sidebarMatches(resources, contextId, maxItems);
}

export function ContextualCommonsModule({ bundle, contextType, contextId = "", onNavigate, maxItems }: ContextualCommonsModuleProps) {
  const task = resourceTaskContext(contextId);
  const limit = maxItems ?? (task ? task.resources.length : 2);
  const catalog = task?.id || contextId.split(":")[0];
  const scopeLabel = contextualScopeLabel(catalog);
  const preview = bundle?.recordResourcePreview?.context === catalog && maxItems == null
    ? bundle.recordResourcePreview : undefined;
  const cards = useMemo(() => preview?.items ?? contextualCommonsMatches({ bundle, contextType, contextId, maxItems: limit })
    .map(({ resource }) => sidebarCard(resource)), [preview, bundle, contextType, contextId, limit]);
  const hasMore = (preview?.totalCount ?? eligibleContextualResources(bundle?.commonsSearchIndex?.documents || bundle?.commonsDataset?.resources || [], catalog).length) > cards.length;
  if (!cards.length)
    return null;
  return <aside
    className="contextual-resources"
    aria-label="Related resources"
    data-context-catalog={catalog}>
    <h3>{task ? onNavigate ? <AppLink tabIndex={0} onNavigate={onNavigate} view="atlas-map" patch={{ atlasJourney: "assessment" }}>{task.label}</AppLink> : task.label : "Related resources"}</h3>
    <ul>{cards.map(resource => {
      const { name } = resource;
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
        <p>{resource.purpose}</p>
        <p className="contextual-resources-label">{resource.label}</p>
      </li>;
    })}</ul>
    {onNavigate && hasMore ? <AppLink tabIndex={0} id={`context-resources-more-${contextId}`} data-route-return-focus onNavigate={onNavigate} view="commons" patch={{ context: catalog, query: "" }}>More resources for {scopeLabel}</AppLink> : null}
  </aside>;
}

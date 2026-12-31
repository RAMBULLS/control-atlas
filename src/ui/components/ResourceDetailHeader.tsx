import { IconCheck, IconCopy, IconExternalLink, IconFlag } from "@tabler/icons-react";
import type { ResourceIdentity, ToolRegistryFacts } from "../lib/commonsTypes";
import { resourceDateLabel, resourceSummaryPresentation } from "../lib/commonsPresentation.mjs";
import { serializeHashLocation } from "../lib/hashRoutes";
import { useCopyFeedback } from "../lib/recordPrimitives";
import { resourceAccessLabel, resourceFieldLabel, resourceOriginLabel } from "../lib/resourceBrands.mjs";
import { normalizeViewState } from "../lib/viewState";
import { AppLink, type AppNavigate } from "./AppLink";
import { ResourceIdentityMark } from "./CommonsResourceCard";
import { resourcePurpose } from "./ResourcePurpose";

// Explicit publication handoffs only. These are reading destinations, not
// claims of equivalence between an indexed edition and a rolling download.
export const resourcePublications = new Map([
  ["dataset-mitre-attack-json", { catalog: "mitre-attack", label: "Browse Enterprise ATT&CK" }],
  ["dataset-mitre-d3fend-json", { catalog: "mitre-d3fend", label: "Browse D3FEND" }],
  ["tool-disa-stig-viewer", { catalog: "disa-stig", label: "Browse DISA STIGs" }],
  ["tool-disa-scap-compliance-checker", { catalog: "disa-stig", label: "Browse DISA STIGs" }],
]);

function actionLabel(resource: ResourceIdentity) {
  if (resource.id === "tool-disa-stig-viewer") return "Open DISA tools";
  if (resource.id === "tool-disa-scap-compliance-checker") return "Open DISA SCAP page";
  const path = resource.canonicalUrl.split(/[?#]/)[0].toLowerCase();
  if (resource.resourceType === "dataset" && path.endsWith(".json")) return "Open publisher JSON";
  if (resource.resourceType === "template" && path.endsWith(".docx")) return "Download DOCX";
  if (resource.resourceType === "template" && path.endsWith(".xlsx")) return "Download XLSX";
  return resource.repositoryUrl === resource.canonicalUrl ? "Open repository" : "Open resource";
}

export function ResourceDetailHeader({ resource, registry, onNavigate }: {
  resource: ResourceIdentity;
  onNavigate: AppNavigate;
  registry?: ToolRegistryFacts;
}) {
  const { id } = resource;
  const publication = resourcePublications.get(id);
  const { copy, copied, failed } = useCopyFeedback(id);
  const summary = resourceSummaryPresentation(resource);
  const lifecycleStatus = resource.lifecycle?.status || "unknown";
  const showLifecycle = !["active", "unknown"].includes(lifecycleStatus)
    && !(resource.resourceLane === "legacy" && lifecycleStatus === "historical");
  const accessLabel = resourceAccessLabel(resource);
  const restrictedAccess = resource.resourceType === "restricted_service";
  const copyLink = () => {
    void copy(`${window.location.origin}${window.location.pathname}#${serializeHashLocation(normalizeViewState("commons-detail", { id }))}`);
  };
  return (
    <header className="resource-detail-hero">
      <ResourceIdentityMark resource={resource} />
      <div>
        <p className="eyebrow">{resourceOriginLabel(resource.resourceLane)}</p>
        {showLifecycle ? <span className="badge tone-warning">{resourceFieldLabel(lifecycleStatus)}</span> : null}
        <h1>{resource.name}</h1>
        <p className="resource-detail-owner">Publisher <strong>{resource.publisher}</strong></p>
        <div className="resource-summary-copy resource-summary-copy--hero">
          <span className="resource-summary-copy__label">{summary.label}</span>
          <p className="resource-detail-summary">{resourcePurpose(summary.text)}</p>
        </div>
        {resource.currentVersion ? <p className="resource-recorded-release">
          Recorded release <strong>{resource.currentVersion}</strong>
          {resource.lastReleaseAt && resourceDateLabel(resource.lastReleaseAt)
            ? <time dateTime={resource.lastReleaseAt}>{resourceDateLabel(resource.lastReleaseAt)}</time> : null}
        </p> : null}
        {registry && (registry.status === "access_restricted" || registry.status === "historical_reference") ? <div id="resource-access-summary" className="resource-tool-access">
          <strong>{registry.statusLabel}</strong>
          {registry.status === "access_restricted" ? registry.accessRequirements.map(note => <p key={note}>{note}</p>) : null}
        </div> : null}
        {restrictedAccess && (accessLabel || resource.publicAccessNotes) ? (
          <div id="resource-access-summary">
            <dl className="resource-detail-brief"><div><dt>Access</dt><dd>{accessLabel || resource.publicAccessNotes}</dd></div></dl>
            {accessLabel && resource.publicAccessNotes ? <p>{resource.publicAccessNotes}</p> : null}
          </div>
        ) : null}
        {publication && resource.resourceType === "dataset" ? <p className="resource-edition-note">
          Atlas shows the indexed edition. The publisher’s feed can change independently.
        </p> : null}
        <div className="resource-detail-actions">
          {publication ? <AppLink className="resource-primary-link" onNavigate={onNavigate}
            patch={{ catalog: publication.catalog }} view="catalog-detail">{publication.label}</AppLink> : null}
          <a aria-describedby={registry || (restrictedAccess && (accessLabel || resource.publicAccessNotes)) ? "resource-access-summary" : undefined} className={publication ? undefined : "resource-primary-link"} href={resource.canonicalUrl} rel="noopener noreferrer" target="_blank">{actionLabel(resource)} <IconExternalLink aria-hidden="true" size={16} /></a>
          {resource.repositoryUrl && resource.repositoryUrl !== resource.canonicalUrl ? <a href={resource.repositoryUrl} rel="noopener noreferrer" target="_blank">Source repository <IconExternalLink aria-hidden="true" size={15} /></a> : null}
        </div>
        <nav aria-label="Resource detail actions" className="resource-detail-nav">
          <div>
            <button onClick={copyLink} type="button">{copied ? <IconCheck aria-hidden="true" size={15} /> : <IconCopy aria-hidden="true" size={15} />}{copied ? "Link copied" : "Copy link"}</button>
            <a href="https://github.com/rambulls/control-atlas/issues/new?template=report-broken-link.yml" rel="noopener noreferrer" target="_blank"><IconFlag aria-hidden="true" size={15} />Report a problem</a>
          </div>
          <span aria-live="polite" className={failed ? "support-meta" : "visually-hidden"}>
            {failed ? "Could not copy. Copy the link from your browser’s address bar." : copied ? "Link copied" : ""}
          </span>
        </nav>
      </div>
    </header>
  );
}

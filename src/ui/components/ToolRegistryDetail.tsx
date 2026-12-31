import { AppLink, type AppNavigate } from "./AppLink";
import { resourceDateLabel } from "../lib/commonsPresentation.mjs";
import type { ResourceIdentity, ToolRegistryFacts as RegistryFacts } from "../lib/commonsTypes";
import { ResourceDetailHeader } from "./ResourceDetailHeader";
import type { ViewState } from "../lib/viewState";
/** Registry facts have their own provenance and never acquire Commons claims. */
export function ToolRegistryDetail({ resource, onNavigate }: {
  resource: ResourceIdentity & { toolRegistry: RegistryFacts };
  state: Extract<ViewState, { view: "commons-detail" }>;
  onNavigate: AppNavigate;
}) {
  const tool = resource.toolRegistry;
  return <div className="resource-detail-page">
    <article className="ca-content-container resource-detail-shell resource-registry-detail">
      <ResourceDetailHeader onNavigate={onNavigate} resource={resource} registry={tool} />
      <ToolRegistryFacts tool={tool} accessInHeader={tool.status === "access_restricted"} />
      {resource.license ? <section className="resource-detail-section">
        <h2>License</h2>
        <p>{resource.license}</p>
        {resource.licenseUrl ? <a href={resource.licenseUrl} rel="noopener noreferrer" target="_blank">Read license ↗</a> : null}
      </section> : null}
      <AppLink className="resource-sources-link" onNavigate={onNavigate} view="sources">Sources</AppLink>
    </article>
  </div>;
}

/** The same dated registry facts accompany matched and registry-only tools. */
export function ToolRegistryFacts({ tool, accessInHeader }: { tool: RegistryFacts; accessInHeader?: boolean }) {
  const sections: Array<[string, string[]]> = [
    ["Inputs", tool.supportedInputs], ["Outputs", tool.supportedOutputs],
    ["Access", accessInHeader ? [] : tool.accessRequirements], ["Limitations", tool.limitations],
  ];
  return <section className="resource-detail-section" id="tool-compatibility">
    <h2>Recorded tool compatibility</h2>
    <p>Tool information retrieved {tool.retrievedOn ? <time dateTime={tool.retrievedOn}>{resourceDateLabel(tool.retrievedOn) || tool.retrievedOn}</time> : "date not recorded"}.{tool.status === "maintained" || tool.status === "actively_published" ? ` At that time the registry listed the tool as ${tool.statusLabel}.` : null}</p>
    {tool.versionOrRelease && !tool.versionOrRelease.startsWith("Repository current on ") ? <p>{tool.versionOrRelease}</p> : null}
    {sections.filter(([, items]) => items.length).map(([title, items]) => (
      <section className={title === "Inputs" || title === "Outputs" ? "tool-format-list" : undefined} key={title}>
        <h3>{title}</h3>
        <ul>{items.map(item => <li key={item}>{item}</li>)}</ul>
      </section>
    ))}
    {tool.provenanceNote ? <p>{tool.provenanceNote}</p> : null}
  </section>;
}

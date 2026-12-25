import { AppLink, type AppNavigate } from "./AppLink";
import { MissionPage, MissionPageHeader } from "../lib/pagePrimitives";
import type { ToolRegistryFacts as RegistryFacts } from "../lib/commonsTypes";
import type { ViewState } from "../lib/viewState";
/** Registry facts have their own provenance and never acquire Commons claims. */
export function ToolRegistryDetail({ resource, onNavigate }: {
  resource: any;
  state: Extract<ViewState, {
    view: "commons-detail";
  }>;
  onNavigate: AppNavigate;
}) {
  const tool = resource.toolRegistry;
  const sections = [
    ["Inputs", tool.supportedInputs], ["Outputs", tool.supportedOutputs],
    ["Access", tool.accessRequirements], ["Limitations", tool.limitations],
  ] as Array<[
    string,
    string[]
  ]>;
  return <MissionPage maxWidth="reading">
    <MissionPageHeader primary title={resource.name} summary={resource.summary} />
    <p>{resource.publisher} · {tool.statusLabel}</p>
    <div className="card-actions"><a href={resource.canonicalUrl}>Open project ↗</a>{resource.repositoryUrl && resource.repositoryUrl !== resource.canonicalUrl ? <a href={resource.repositoryUrl}>Source repository ↗</a> : null}</div>
    {tool.versionOrRelease ? <p>{tool.versionOrRelease}</p> : null}
    {sections.filter(([, items]) => items?.length).map(([title, items]) => <section key={title}><h2>{title}</h2><ul>{items.map(item => <li key={item}>{item}</li>)}</ul></section>)}
    {resource.license ? <section><h2>License</h2><p>{resource.license}</p>{resource.licenseUrl ? <a href={resource.licenseUrl}>Read license ↗</a> : null}</section> : null}
    <section><h2>Source</h2>{tool.provenanceNote ? <p>{tool.provenanceNote}</p> : null}<p>Tool information retrieved {tool.retrievedOn ? <time dateTime={tool.retrievedOn}>{tool.retrievedOn}</time> : "date not recorded"}.</p><AppLink onNavigate={onNavigate} view="sources">Sources</AppLink></section>
  </MissionPage>;
}


/** The same dated registry facts accompany matched and registry-only tools. */
export function ToolRegistryFacts({ tool }: { tool: RegistryFacts }) {
  const sections: Array<[string, string[]]> = [
    ["Inputs", tool.supportedInputs], ["Outputs", tool.supportedOutputs],
    ["Access", tool.accessRequirements], ["Limitations", tool.limitations],
  ];
  return <section className="resource-detail-section" id="tool-compatibility">
    <h2>Recorded tool compatibility</h2>
    {tool.versionOrRelease ? <p>{tool.versionOrRelease}</p> : null}
    {sections.filter(([, items]) => items.length).map(([title, items]) => <section key={title}><h3>{title}</h3><ul>{items.map(item => <li key={item}>{item}</li>)}</ul></section>)}
    {tool.provenanceNote ? <p>{tool.provenanceNote}</p> : null}
    <p>Tool information retrieved {tool.retrievedOn ? <time dateTime={tool.retrievedOn}>{tool.retrievedOn}</time> : "date not recorded"}.</p>
  </section>;
}

import "../../../styles/category-buttons.css";
import {
  IconApps, IconTool, IconUsersGroup, IconWorld, IconSchool, IconDatabase, IconBooks,
  IconArrowRight, IconExternalLink,
  IconFlag,
  IconGitCompare,
  IconList,
  IconMap,
  IconPlus,
  IconX,
} from "@tabler/icons-react";
import { SITE_COPY } from "../../shared/site-copy.mjs";
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { resourcePurpose } from "../components/ResourcePurpose";

import "../../../styles/library-workspace.css";
import "../../../styles/resources.css";
import { eligibleContextualResources, contextualScopeLabel } from "../lib/contextualResourceRecommendations.mjs";
import { CategoryButtons } from "../components/CategoryButtons";
import { AppLink } from "../components/AppLink";
import { CollectionIcon } from "../components/CollectionIcon";
import { LibraryAtlasMap, type LibraryMapItem } from "../components/LibraryAtlasMap";
import { ResourceTypeIcon } from "../components/ResourceTypeIcon";
import {
  CheckboxFacet,
  TypeaheadFacet,
  WorkspaceTemplate,
} from "../components/WorkspaceTemplate";
import { Button } from "../components/lsm";
import type { CommonsCollection, CommonsResource } from "../lib/commonsTypes";
import { resourceAccessLabel, resourceFieldLabel, resourceOriginLabel, resourceTypeLabel } from "../lib/resourceBrands.mjs";
import { resourceDateLabel, resourceSummaryPresentation } from "../lib/commonsPresentation.mjs";
import {
  RESOURCE_CATEGORIES, resourceCategoryFor,
  filterDirectoryResources,
  searchDirectoryResources,
  sortDirectoryResources,
} from "../lib/resourcesDirectory.mjs";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import type { ViewState } from "../lib/viewState";

type CommonsState = Extract<ViewState, { view: "commons" }>;

const RESOURCE_MAP_LIMIT = 75;

const EMPTY_STATE: CommonsState = {
  view: "commons",
  selectedResources: "",
  compareResources: "",
  query: "",
  lane: "all",
  framework: "",
  lifecycle: "",
  audience: "",
  accessType: "",
  resourceType: "",
  category: "",
  context: "",
  collection: "",
  owner: "",
  costType: "",
  sort: "relevance",
  showAll: "",
  viewMode: "list",
};

function resourceAccessNote(resource: CommonsResource) {
  const text = resource.resourceType === "restricted_service" ? resource.publicAccessNotes?.trim() || "" : "";
  const suffix = resource.id === "service-dcsa-nisp-emass" ? "; this is a government workflow, not a paid product."
    : resource.id === "service-sprs-cyber-reports" ? "; this is not a paid product." : "";
  return suffix && text.endsWith(suffix) ? text.slice(0, -suffix.length) + "." : text;
}

function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))].sort((left, right) => left.localeCompare(right));
}

function comparisonList(items: string[] = []) {
  const values = [...new Set(items.filter(Boolean))];
  if (values.length < 2) return values[0] || null;
  return <ul>{values.map(value => <li key={value}>{value}</li>)}</ul>;
}

function recordedRelease(resource: CommonsResource) {
  if (resource.currentVersion) {
    const date = resourceDateLabel(resource.lastReleaseAt);
    return <>{resource.currentVersion}{date && resource.lastReleaseAt
      ? <time dateTime={resource.lastReleaseAt}>{date}</time> : null}</>;
  }
  const note = resource.toolRegistry?.versionOrRelease;
  // Repository activity alone does not establish a release number.
  return note && !/^(?:Repository current on|Source last pushed)/.test(note) ? note : null;
}

function ResourceComparison({ resources }: { resources: CommonsResource[] }) {
  const fields: Array<[string, (resource: CommonsResource) => ReactNode]> = [
    ["Purpose", resource => resourcePurpose(resource.cardPurpose || resource.summary)],
    ["Type", resource => resourceTypeLabel(resource.resourceType)],
    ["Owner", resource => resource.publisher],
    ["Recorded release", recordedRelease],
    ["License", resource => resource.license],
    ["Inputs", resource => comparisonList(resource.toolRegistry?.supportedInputs)],
    ["Outputs", resource => comparisonList(resource.toolRegistry?.supportedOutputs)],
    ["Access", resource => comparisonList([resourceAccessLabel(resource), ...(resource.toolRegistry?.accessRequirements || [])])],
    ["Tool limitations", resource => comparisonList(resource.toolRegistry?.limitations)],
    ["Maintenance", resource => {
      if (resource.maintenanceStatus) return resourceFieldLabel(resource.maintenanceStatus);
      if (resource.resourceLane === "legacy") return "Historical reference";
      const date = resourceDateLabel(resource.lastCommitAt);
      return date && resource.lastCommitAt
        ? <>Last push <time dateTime={resource.lastCommitAt}>{date}</time></> : null;
    }],
    ["Tool information retrieved", resource => {
      const date = resource.toolRegistry?.retrievedOn;
      return date ? <time dateTime={date}>{resourceDateLabel(date) || date}</time> : null;
    }],
  ];
  const pair = resources.length === 2;
  return <div className="resource-comparison__scroll" data-pair={pair || undefined}
    role={pair ? undefined : "region"} tabIndex={pair ? undefined : 0}
    aria-label={pair ? undefined : "Compare resources. Scroll horizontally for more columns."}>
    <table aria-label="Resource details">
      <thead><tr>
        <th scope="col">Field</th>
        {resources.map(resource => <th key={resource.id} scope="col">{resource.name}</th>)}
      </tr></thead>
      <tbody>
        {fields.map(([label, present]) => {
          const values = resources.map(present);
          return values.some(Boolean) ? <tr key={label}>
            <th scope="row">{label}</th>
            {values.map((value, index) => <td key={resources[index].id}>{value || "Not recorded"}</td>)}
          </tr> : null;
        })}
      </tbody>
    </table>
  </div>;
}

export function CommonsPage(props: {
  bundle: RuntimeBundle | null;
  viewState: ViewState;
  onNavigate: (view: ViewState["view"], patch?: Partial<ViewState>) => void;
}) {
  const { bundle, viewState, onNavigate } = props;
  const state = viewState.view === "commons" ? viewState : EMPTY_STATE;
  const [queryDraft, setQueryDraft] = useState(state.query);
  const effectiveSort = state.sort === "relevance" && !state.query.trim() ? "name" : state.sort;
  const [selectionDraft, setSelectionDraft] = useState(state.selectedResources || "");
  const compareMode = state.compareResources === "true";
  const selectedResourceIds = selectionDraft.split(",").filter(Boolean);
  const directoryAvailable = Boolean(bundle?.commonsSearchIndex || bundle?.commonsDataset);
  const resources = (bundle?.commonsSearchIndex?.documents || bundle?.commonsDataset?.resources || []) as CommonsResource[];
  const collections = (bundle?.commonsSearchIndex?.collections || bundle?.commonsDataset?.collections || []) as CommonsCollection[];
  const update = (patch: Partial<CommonsState>) => {
    const changesResults = ["query", "collection", "owner", "resourceType", "category", "context", "sort"].some((key) => key in patch);
    onNavigate("commons", { ...state, ...patch, ...(changesResults ? { page: "1" } : {}) });
  };

  useLayoutEffect(() => setQueryDraft(state.query), [state.query]);
  useLayoutEffect(() => setSelectionDraft(state.selectedResources || ""), [state.selectedResources]);

  const filtered = useMemo(() => {
    const scoped = state.context ? eligibleContextualResources(resources, state.context) : resources;
    const eligible = filterDirectoryResources(scoped, {
      collection: state.collection,
      owner: state.owner,
      resourceType: state.resourceType,
      browseCategory: state.category,
    });
    return sortDirectoryResources(searchDirectoryResources(eligible, state.query), effectiveSort, state.query);
  }, [resources, state.collection, state.owner, state.query, state.resourceType, state.category, state.context, effectiveSort]);

  // Preserve old page bookmarks as return context; the full directory is directly visible.
  const page = state.page || "1";

  const resourceTypes = useMemo(() => unique(resources.map((resource) => resource.resourceType)), [resources]);
  const owners = useMemo(() => unique(resources.map((resource) => resource.publisher)), [resources]);
  const activeFilters = [
    state.context && { key: "context", label: contextualScopeLabel(state.context) || "Unrecognized publication" },
    state.category && { key: "category", label: RESOURCE_CATEGORIES.find(group => group.id === state.category)?.label || state.category },
    state.collection && { key: "collection", label: collections.find((collection) => collection.id === state.collection)?.title || state.collection },
    state.resourceType && { key: "resourceType", label: resourceTypeLabel(state.resourceType) },
    state.owner && { key: "owner", label: state.owner },
  ].filter(Boolean) as Array<{ key: keyof CommonsState; label: string }>;
  const resultsVisible = true;
  const selectedResources = resources.filter((resource) => selectedResourceIds.includes(resource.id));
  const comparisonHeading = useRef<HTMLHeadingElement>(null);
  const collectionTitles = useMemo(() => new Map(collections.map((collection) => [collection.id, collection.title])), [collections]);
  const mapItems: LibraryMapItem[] = useMemo(() => state.viewMode !== "map" ? [] : filtered.slice(0, RESOURCE_MAP_LIMIT).map((resource) => ({
    id: resource.id,
    kind: resourceTypeLabel(resource.resourceType),
    label: resource.name,
    group: resource.featuredCollections?.map((id) => collectionTitles.get(id)).find(Boolean) || resource.publisher,
    destination: {
      view: "commons-detail" as const,
      patch: {
        view: "commons-detail" as const,
        id: resource.id,
        query: state.query,
        resourceType: state.resourceType,
        category: state.category, context: state.context || "", page: String(page),
        selectedResources: state.selectedResources, compareResources: state.compareResources,
        collection: state.collection,
        owner: state.owner,
        sort: state.sort,
        showAll: state.showAll,
        viewMode: state.viewMode,
      },
    },
  })), [collectionTitles, filtered, state.collection, state.owner, state.query, state.resourceType, state.category, state.context, state.showAll, state.sort, state.viewMode, page, state.selectedResources, state.compareResources]);
  const resultCountLabel = state.viewMode === "map" && filtered.length > mapItems.length
    ? `${filtered.length.toLocaleString()} results · mapping ${mapItems.length.toLocaleString()}`
    : `${filtered.length.toLocaleString()} result${filtered.length === 1 ? "" : "s"}`;

  const reset = () => {
    setQueryDraft("");
    update({ ...EMPTY_STATE });
  };
  const switchView = (viewMode: string) => update({ viewMode: viewMode === "map" ? "map" : "list" });
  const renderFacets = (scope: "desktop" | "mobile") => (
    <div className="workspace-facet-controls" data-facet-set="collection,type,owner">
      {activeFilters.length ? <button className="workspace-clear-filters" onClick={() => update({ context: "", category: "", collection: "", owner: "", resourceType: "" })} type="button">Clear all filters</button> : null}
      <CheckboxFacet
        label="Collection"
        onChange={(collection) => update({ collection, showAll: collection ? "true" : state.showAll })}
        options={collections.map((collection) => ({
          count: collection.resourceIds.length,
          label: collection.title,
          textLabel: collection.title,
          value: collection.id,
        }))}
        value={state.collection}
      />
      <CheckboxFacet
        label="Type"
        onChange={(resourceType) => update({ resourceType })}
        options={resourceTypes.map((resourceType) => ({
          count: resources.filter((resource) => resource.resourceType === resourceType).length,
          label: resourceTypeLabel(resourceType),
          textLabel: resourceTypeLabel(resourceType),
          value: resourceType,
        }))}
        value={state.resourceType}
      />
      <TypeaheadFacet
        id={`resources-${scope}-owner`}
        label="Owner"
        onChange={(owner) => update({ owner })}
        options={owners.map((owner) => ({ label: owner, value: owner }))}
        value={state.owner}
      />
    </div>
  );

  if (!directoryAvailable) {
    return (
      <section className="workspace-template">
        <header className="page-header" data-route-primary-header="true"><div className="page-header-title"><h1>Resources</h1></div></header>
        <section className="empty-state" data-control-results id="resources-results">
          <h2>Resources did not load.</h2>
          <p>Reload the page to try again.</p>
          <Button onClick={() => window.location.reload()} type="button" variant="secondary">Reload page</Button>
        </section>
      </section>
    );
  }

  return (
    <WorkspaceTemplate
      activeFilters={activeFilters.length ? (
        <div aria-label="Active filters" className="active-filter-row">
          {activeFilters.map((filter) => (
            <button className="active-filter-chip" key={filter.key} onClick={() => update({ [filter.key]: "" })} type="button">
              {filter.label}<IconX aria-hidden="true" size={13} />
            </button>
          ))}
          <button className="clear-filter-link" onClick={() => update({ context: "", category: "", collection: "", owner: "", resourceType: "" })} type="button">Clear all</button>
        </div>
      ) : null}
      compareControl={!compareMode ? (
        <button
          aria-controls={compareMode ? "resource-compare-selection" : undefined}
          aria-expanded={compareMode}
          className={`resource-compare-toggle${compareMode ? " is-active" : ""}`}
          onClick={() => {
            update({ compareResources: compareMode ? "" : "true", selectedResources: "", ...(!compareMode && state.viewMode === "map" ? { viewMode: "list" } : {}) });
          }}
          type="button"
        >
          <IconGitCompare aria-hidden="true" size={17} />
          Compare resources
        </button>
      ) : null}
      compareTray={compareMode ? (
        <div aria-label="Resource comparison selection" className="compare-tray" id="resource-compare-selection" role="region">
          <button className="clear-filter-link" type="button" onClick={() => {
            setSelectionDraft("");
            update({ compareResources: "", selectedResources: "" });
          }}>Cancel comparison</button>
          <div className="compare-tray__status">
            <strong role="status">{selectedResources.length} selected</strong>
            {selectedResources.length >= 2 ? (
              <button className="clear-filter-link" onClick={() => {
                comparisonHeading.current?.focus();
                comparisonHeading.current?.scrollIntoView({ block: "center" });
              }} type="button">View comparison</button>
            ) : (
              <span className="compare-tray__hint">{selectedResources.length ? "Select one more resource." : "Select at least two resources to compare their details."}</span>
            )}
          </div>
        </div>
      ) : null}
      advancedMode="disclosure"
      entrance={<CategoryButtons label="Resource categories" selected={state.category || (state.resourceType ? resourceCategoryFor({ resourceType: state.resourceType }) : "")} onNavigate={onNavigate}
        items={[{ value: "", label: "All resources", view: "commons", patch: { ...state, page: "1", category: "", resourceType: "", showAll: "true" }, icon: <IconApps size={17} aria-hidden="true" /> },
          ...RESOURCE_CATEGORIES.filter(group => resources.some(resource => resourceCategoryFor(resource) === group.id)).map(group => {
            const Icon = ({ tool: IconTool, community_forum: IconUsersGroup, portals: IconWorld, training: IconSchool, dataset: IconDatabase, references: IconBooks } as Record<string, typeof IconTool>)[group.id];
            return { value: group.id, label: group.label, view: "commons" as const, patch: { ...state, page: "1", category: group.id, resourceType: "", showAll: "true" }, icon: <Icon size={17} aria-hidden="true" />, id: "resource-category-" + group.id };
          })]} />}
      facetLabel="Resource filters"

      onClearQuery={() => {
        setQueryDraft("");
        update({ query: "", showAll: activeFilters.length ? state.showAll : "" });
      }}
      onQueryDraftChange={setQueryDraft}
      onSearch={() => update({ query: queryDraft.trim(), showAll: queryDraft.trim() ? "true" : state.showAll })}
      onSortChange={(sort) => update({ sort })}
      onViewChange={switchView}
      purpose={SITE_COPY.routes.resources.purpose}
      queryDraft={queryDraft}
      renderFacets={renderFacets}
      resultCountLabel={resultCountLabel}
      resultsId="resources-results"
      searchLabel="Find resources"
      searchPlaceholder="Name, topic, owner"
      showResultBar={resultsVisible || compareMode}
      sortLabel="Sort Resource results"
      sortOptions={[
        { label: "Relevance", value: "relevance" },
        { label: "Name", value: "name" },
        { label: "Recently checked", value: "checked" },
      ]}
      sortValue={effectiveSort}
      title="Resources"
      viewLabel="Resources view"
      viewOptions={[
        { icon: <IconList aria-hidden="true" size={16} />, label: "List", value: "list" },
        { icon: <IconMap aria-hidden="true" size={16} />, label: "Map", value: "map" },
      ]}
      viewValue={state.viewMode}
    >
      <>
      <AppLink className="resource-sources-link" onNavigate={onNavigate} view="sources"><IconBooks aria-hidden="true" size={18} />Original sources</AppLink>
      {compareMode && selectedResources.length >= 2 ? (
        <section aria-labelledby="resource-comparison-heading" className="resource-comparison">
          <h2 id="resource-comparison-heading" ref={comparisonHeading} tabIndex={-1}>Selected resources</h2>
          <ResourceComparison resources={selectedResources} />
        </section>
      ) : null}
      {!resultsVisible ? (
        <section aria-labelledby="resource-collections-heading" className="workspace-browse-state" data-browse-state="resources">
          <div className="workspace-browse-heading">
            <div><h2 id="resource-collections-heading">Browse by Collection</h2></div>
            <button onClick={() => update({ showAll: "true" })} type="button">Browse all {resources.length} resources <IconArrowRight aria-hidden="true" size={16} /></button>
          </div>
          <div className="workspace-browse-grid">
            {collections.map((collection) => (
              <button className="workspace-browse-card workspace-browse-card--collection" key={collection.id} onClick={() => update({ collection: collection.id, showAll: "true" })} type="button">
                <CollectionIcon collectionId={collection.id} />
                <strong>{collection.title}</strong>
                <span>{collection.summary}</span>
                <small>{collection.resourceIds.length} resources</small>
              </button>
            ))}
          </div>
        </section>
      ) : state.viewMode === "map" ? (
        <LibraryAtlasMap
          ariaLabel="Map of Resource results"
          description={filtered.length > mapItems.length
            ? `Showing the first ${mapItems.length.toLocaleString()} results, grouped by collection or owner. Refine the search or filters to change this map.`
            : "Results are grouped by collection or owner."}
          emptyMessage="No resources match this view."
          eyebrow="Resource map"
          groupOverflowLabel="group"
          heading={filtered.length > mapItems.length
            ? `${mapItems.length.toLocaleString()} of ${filtered.length.toLocaleString()} resources mapped`
            : "Resource map"}
          items={mapItems}
          onNavigate={onNavigate}
          overviewAction={null}
        />
      ) : filtered.length ? (
        <>
          {/* The result cards are h3, so without a heading of their own they
              hung straight off the page h1 and skipped a level for anyone
              navigating by heading. */}
          <h2 className="visually-hidden" id="resource-results-heading">Resources</h2>
          <ul aria-labelledby="resource-results-heading" className="workspace-result-list resource-catalog-grid">
            {filtered.map((resource) => {
              const selected = selectedResourceIds.includes(resource.id);
              const toolRegistry = (resource as any).toolRegistry;
              const summary = resourceSummaryPresentation(resource);
              const accessNote = resourceAccessNote(resource);
              const registryStatus = toolRegistry?.status === "access_restricted" || toolRegistry?.status === "historical_reference"
                ? toolRegistry.statusLabel : null;
              const accessNoteId = accessNote ? `resource-access-${resource.id}` : undefined;
              return (
                <li key={resource.id}>
                  <article
                    className="workspace-result-row workspace-result-row--resource"
                    data-resource-id={resource.id}
                    data-resource-type={resource.resourceType}
                    data-result-class="resource"
                  >
                    {compareMode ? (
                      <label className="workspace-result-select">
                        <input
                          aria-label={`Select ${resource.name} for comparison`}
                          checked={selected}
                          onChange={event => {
                            const next = (event.currentTarget.checked
                              ? [...new Set([...selectedResourceIds, resource.id])]
                              : selectedResourceIds.filter(id => id !== resource.id)).join(",");
                            // Native checked state must commit before the URL is parsed by the route effect.
                            setSelectionDraft(next);
                            update({ selectedResources: next });
                          }}
                          type="checkbox"
                        />
                      </label>
                    ) : null}
                    <AppLink
                      aria-describedby={accessNoteId}
                      aria-label={`View details for ${resource.name}`}
                      className="workspace-result-row__link"
                      id={`resource-detail-${resource.id}`}
                      data-route-return-focus
                      onNavigate={onNavigate}
                      patch={{
                        view: "commons-detail",
                        id: resource.id,
                        query: state.query,
                        resourceType: state.resourceType,
                        category: state.category,
                        context: state.context || "",
                        page: String(page),
                        selectedResources: state.selectedResources,
                        compareResources: state.compareResources,
                        collection: state.collection,
                        owner: state.owner,
                        sort: state.sort,
                        showAll: state.showAll,
                        viewMode: state.viewMode,
                      }}
                      view="commons-detail"
                    >
                      <div className="workspace-resource-row__identity"><ResourceTypeIcon resourceType={resource.resourceType} /></div>
                      <div className="workspace-result-row__content">
                        <div className="workspace-result-row__meta">
                          <span className="workspace-kind-tag">{resourceTypeLabel(resource.resourceType)}</span>
                          <span>{toolRegistry && !resource.resourceLane ? "Publisher" : resourceOriginLabel(resource.resourceLane)} · {resource.publisher}</span>
                        </div>
                        <h3>{resource.name}</h3>
                        <div className="resource-summary-copy resource-summary-copy--row" data-summary-origin={summary.origin} title={summary.label}>
                          <p className="workspace-result-row__snippet">{resourcePurpose(summary.text)}</p>
                        </div>
                        {accessNote ? (
                          <div className="resource-result-access">
                            <p id={accessNoteId}>{accessNote}</p>
                            <span>Review access details</span>
                          </div>
                        ) : null}
                        {registryStatus || resourceAccessLabel(resource) || resource.maintenanceStatus ? <div className="workspace-result-row__signals">
                          {registryStatus ? <span>{registryStatus}</span> : null}
                          {resourceAccessLabel(resource) ? <span>{resourceAccessLabel(resource)}</span> : null}
                          {resource.maintenanceStatus ? <span>{resourceFieldLabel(resource.maintenanceStatus)}</span> : null}
                        </div> : null}
                      </div>
                    </AppLink>
                    {/^https?:\/\//i.test(resource.canonicalUrl || "") ? <a className="resource-open-link" aria-label={`Open ${resource.name}`} aria-describedby={accessNoteId} href={resource.canonicalUrl} target="_blank" rel="noopener noreferrer">
                      Open<IconExternalLink aria-hidden="true" size={15} />
                    </a> : null}
                  </article>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <section className="empty-state" data-control-results>
          <h2>No resources match.</h2>
          <p>Clear a filter or search by name, topic, or owner.</p>
          <button onClick={reset} type="button">Clear filters</button>
        </section>
      )}
      <section aria-labelledby="resource-contribute-heading" className="resource-contribute">
        <div>
          <h2 id="resource-contribute-heading">Contribute</h2>
          <p>Help keep this directory useful and current.</p>
        </div>
        <div className="resource-contribute__actions">
          <a href="https://github.com/rambulls/control-atlas/issues/new?template=submit-resource.yml" rel="noopener noreferrer" target="_blank"><IconPlus aria-hidden="true" size={16} />Submit resource</a>
          <a href="https://github.com/rambulls/control-atlas/issues/new?template=report-broken-link.yml" rel="noopener noreferrer" target="_blank"><IconFlag aria-hidden="true" size={16} />Report a problem</a>
        </div>
      </section>
      </>
    </WorkspaceTemplate>
  );
}

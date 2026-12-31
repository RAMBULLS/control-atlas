import { requestSearchResultsFocus } from "../../shared/navigation-events";
import "../../../styles/library-entrance.css";
import "../../../styles/category-buttons.css";
import { buildLibraryEntrance, libraryEntranceDocuments, LIBRARY_COLLECTIONS } from "../../shared/library-entrance.mjs";
import { LibraryEntrance } from "../components/LibraryEntrance";
import { RecordPreview } from "../components/RecordPreview";
import "../../../styles/library-workspace.css";
import {
  IconGitCompare,
  IconList,
  IconMap,
  IconX,
} from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { displayNameFor } from "../../app/display-names.mjs";
import { SITE_COPY } from "../../shared/site-copy.mjs";
import { LibraryAtlasMap, type LibraryMapItem } from "../components/LibraryAtlasMap";
import { AppLink } from "../components/AppLink";
import { AtlasTag } from "../components/AtlasTag";
import { BucketTag } from "../components/TaxonomyTag";
import {
  CheckboxFacet,
  TagFacet,
  TypeaheadFacet,
  WorkspaceTemplate,
} from "../components/WorkspaceTemplate";
import { Button } from "../components/lsm";
import {
  AREA_PRESENTATIONS,
  areaPresentationForCatalog,
} from "../lib/areaVisualLanguage";
import { buildCatalogCoverageList, catalogCoverageForId, isLowCatalogCoverage } from "../lib/catalogCoverage";
import { catalogDisplayNameFor } from "../lib/catalogProfiles";
import { publicationDirectoryFor } from "../lib/publicationIdentity";
import { LIBRARY_KINDS, libraryKindForRawType, libraryKindLabel, rawTypesForKind } from "../lib/informationArchitecture";
import { selectLibraryResultTags } from "../lib/libraryResultTags";
import { queryDiscoveryIndex } from "../../shared/discovery-index.mjs";
import {
  TAXONOMY_CONTRACT,
  TAXONOMY_TAG_BY_ID,
} from "../../shared/taxonomy-contract.mjs";
import {
  recordIdentityPresentationFor,
  recordLinkLabel,
  recordPublisherName,
} from "../lib/recordTitle";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import { publicationSearchDestination, recordSearchPatch, searchDestinationFor, searchPublicationDestinations } from "../lib/searchDestinations.mjs";
import {
  connectionSummary, crossPublicationCoverageNote,
  MarkedSearchText,
  searchPreviewText,
} from "../lib/searchPresentation";
import type { ViewState } from "../lib/viewState";

type SearchState = Extract<ViewState, { view: "search" }>;

const PRIMARY_TAXONOMY_DIMENSION_IDS = [
  "asset_class",
  "domain",
  "vendor_brand",
  "program",
] as const;

// The tray keeps its own label copy so a selected record stays legible after
// the user changes the query or filters and its row leaves the result list.
type SelectedRecord = {
  id: string;
  identity: string;
  publication: string;
};

// Compare's "item-mapping" mode needs intent + source + items + target; a link
// carrying only `items` lands in Frameworks mode with empty selectors, which is
// what made Library Compare a dead end. Derive the whole handoff from the
// selection: the first catalog is the source, the second is the target, and the
// items are the selected records belonging to the source catalog.
function compareHandoffFor(selected: SelectedRecord[]) {
  const catalogs: string[] = [];
  for (const entry of selected) {
    const catalog = entry.id.split(":")[0];
    if (catalog && !catalogs.includes(catalog)) catalogs.push(catalog);
  }
  const source = catalogs[0] || "";
  const target = catalogs[1] || "";
  const items = selected
    .filter((entry) => entry.id.startsWith(`${source}:`))
    .map((entry) => entry.id)
    .join(",");
  return {
    catalogs,
    patch: {
      crosswalk: "relationships",
      intent: "item-mapping",
      source,
      target,
      items,
      // Only auto-run when the pair is fully determined. With one catalog there
      // is no target yet, so the user lands on the target step instead of on an
      // unrunnable "results" state.
      compareRun: target ? "true" : "",
    },
  };
}

function taxonomyTagGroups(selected: string[]) {
  const groups = new Map<string, string[]>();
  for (const id of selected) {
    const definition = TAXONOMY_TAG_BY_ID.get(id);
    if (!definition) continue;
    const values = groups.get(definition.dimension) || [];
    values.push(id);
    groups.set(definition.dimension, values);
  }
  return [...groups.values()];
}

/** Below this many results the list is scannable and the kind band is noise. */

export function ExplorePage(props: {
  bundle: RuntimeBundle;
  graphReady: boolean;
  state: SearchState;
  onNavigate: (view: ViewState["view"], patch?: Partial<ViewState>) => void;
  onOpenNode: (nodeId: string) => void;
  onRequestFullGraph: () => void;
  onOpenGlossary: (termId?: string) => void;
}) {
  const { bundle, graphReady, state, onNavigate, onRequestFullGraph } = props;
  const resultsRef = useRef<HTMLUListElement>(null);
  const [queryDraft, setQueryDraft] = useState(state.query);
  const [detailsReady, setDetailsReady] = useState(false);
  const [visibleCount, setVisibleCount] = useState(0);
  const [compareMode, setCompareMode] = useState(false);
  // Keyed by the qualified `catalog:item` record id, not the bare item id:
  // the same identifier exists in several catalogs (AC-2 is both an SP 800-53
  // control and an SP 800-53A assessment procedure), so a bare id collapsed
  // those rows into one selection and the comparison could never reach two.
  const [selectedRecords, setSelectedRecords] = useState<SelectedRecord[]>([]);
  const connectedOnly = state.connectedOnly === "true";
  const historicalDisa = state.disaHistory === "true";
  // Narrow a chosen benchmark archive in place. A new global search still
  // spans publishers so a prior DISA visit cannot hide unrelated records.
  const archiveFor = (filter: string) =>
    (filter === "disa-stig" || filter === "disa-srg") ? state.disaHistory : "";
  const runtimeCatalogs = useMemo(() => bundle.runtime.getCatalogs(), [bundle.runtime]);
  // Keep the selected scope even when another filter reduces it to zero.
  const selectedPublicationGroup = state.groupBy === "publication" && !state.filter && state.publicationGroup
    ? runtimeCatalogs.find((catalog: any) => catalog.id === state.publicationGroup)
    : undefined;
  const hasFilters = Boolean(state.filter || selectedPublicationGroup || state.publisher || state.kind || state.area || state.collection || state.tags.length || connectedOnly);
  const searchStarted = Boolean(state.query.trim() || hasFilters || historicalDisa);
  const workDestination = searchDestinationFor(
    state.query,
    bundle.templateRegistry?.templates,
    bundle.commonsSearchIndex?.documents ?? [],
  );
  // Tag-scoped results reach beyond publications, so the Library's own empty
  // state must not report "nothing" while tagged resources and templates exist.
  const crossContentEntries = useMemo(
    () => (state.tags.length > 0
      ? queryDiscoveryIndex(state.tags).filter((entry: any) => entry.content_type !== "record")
      : []),
    [state.tags],
  );
  const crossContentCount = crossContentEntries.length;
  const libraryFacets = useMemo(() => bundle.runtime.getLibraryFacets(), [bundle.runtime]);
  const libraryBrowseCounts = useMemo(
    () => (bundle.runtime as any).getLibraryBrowseCounts?.() || { object_types: {}, tags: {} },
    [bundle.runtime],
  );
  const catalogNames = useMemo(
    () => new Map<string, string>(runtimeCatalogs.map((catalog: any) => [
      String(catalog.id),
      catalogDisplayNameFor(String(catalog.id), String(catalog.name || "")),
    ])),
    [runtimeCatalogs],
  );
  const catalogCoverage = useMemo(
    () => buildCatalogCoverageList(runtimeCatalogs, 1),
    [runtimeCatalogs],
  );
  const selectedAreaCatalogIds = useMemo(() => {
    const collection = LIBRARY_COLLECTIONS.find((group: any) => group.id === state.collection);
    const known = new Set(LIBRARY_COLLECTIONS.flatMap((group: any) => group.ids));
    return !state.area && !collection ? [] : runtimeCatalogs
      .filter((catalog: any) => (!state.area || areaPresentationForCatalog(catalog.id)?.id === state.area) &&
        (!collection || collection.ids.includes(catalog.id) || (collection.id === "references" && !known.has(catalog.id))))
      .map((catalog: any) => String(catalog.id));
  }, [runtimeCatalogs, state.area, state.collection]);

  useEffect(() => setQueryDraft(state.query), [state.query]);

  useEffect(() => {
    setDetailsReady(false);
    setVisibleCount(searchStarted ? 25 : 0);
    if (!searchStarted) return;
    const frame = window.requestAnimationFrame(() => setDetailsReady(true));
    return () => window.cancelAnimationFrame(frame);
  }, [searchStarted, historicalDisa, state.area, state.collection, state.connectedOnly, state.filter, state.kind, state.publisher, state.query, state.sort, state.groupBy, state.publicationGroup]);

  const baseLibraryFilters = useMemo(() => ({
    catalog_id: state.filter || undefined,
    catalog_ids: (state.area || state.collection) && !selectedAreaCatalogIds.length ? [""] : selectedAreaCatalogIds,
    connected_only: connectedOnly,
    disa_scope: historicalDisa ? "history" : hasFilters ? "current" : "search",
    object_types: state.kind ? [...rawTypesForKind(state.kind)] : [],
    publisher_name: state.publisher || undefined,
  }), [connectedOnly, historicalDisa, hasFilters, selectedAreaCatalogIds, state.filter, state.kind, state.publisher]);

  const publicationGroups = useMemo(() => {
    if (!searchStarted || state.filter) return [];
    return bundle.runtime.getLibraryPublicationContext(state.query, {
      ...baseLibraryFilters,
      taxonomy_tag_groups: taxonomyTagGroups(state.tags),
    });
  }, [baseLibraryFilters, bundle.runtime, searchStarted, state.filter, state.query, state.tags]);
  const visiblePublicationGroups = selectedPublicationGroup && !publicationGroups.some((group) => group.id === selectedPublicationGroup.id)
    ? [...publicationGroups, { id: selectedPublicationGroup.id, count: 0 }]
    : publicationGroups;
  const resultsFilters = useMemo(() => ({
    ...baseLibraryFilters,
    catalog_id: selectedPublicationGroup?.id || baseLibraryFilters.catalog_id,
    taxonomy_tag_groups: taxonomyTagGroups(state.tags),
  }), [baseLibraryFilters, selectedPublicationGroup, state.tags]);
  const referenceResources = useMemo(() => (bundle.commonsSearchIndex?.documents || [])
    .filter((entry: any) => ["specification", "documentation", "historical_reference"].includes(entry.resourceType))
    .filter((entry: any) => !queryDraft.trim() || `${entry.name} ${entry.summary || ""}`.toLowerCase().includes(queryDraft.trim().toLowerCase())),
    [bundle.commonsSearchIndex, queryDraft]);
  const directoryCatalogs = useMemo(() => publicationDirectoryFor(bundle.runtime)
    .sort((left: any, right: any) => right.leaf_record_count - left.leaf_record_count || left.name.localeCompare(right.name)), [bundle.runtime]);
  const publicationDestinations = useMemo(
    () => state.collection === "references" ? [] : searchPublicationDestinations(state.query, directoryCatalogs, bundle.runtime.getLibraryDocument),
    [bundle.runtime, directoryCatalogs, state.query, state.collection],
  );

  const documents = useMemo(() => {
    if (!searchStarted || (state.collection === "references" && !selectedAreaCatalogIds.length)) return [];
    const matches = bundle.runtime.searchLibrary(state.query, resultsFilters);
    return [...new Map(matches.map((item: any) => [item.id, item] as const)).values()];
  }, [bundle.runtime, resultsFilters, searchStarted, state.query, state.collection, selectedAreaCatalogIds.length]);

  const resultContext = useMemo(() => {
    if (!searchStarted) return { result_count: 0, tags: {} as Record<string, number> };
    return (bundle.runtime as any).getLibraryTagContext?.(state.query, resultsFilters) || { result_count: documents.length, tags: {} };
  }, [bundle.runtime, documents.length, resultsFilters, searchStarted, state.query]);

  /**
   * The kinds this query actually found, largest first. Corpus-wide counts
   * beside a search claimed thousands of requirements while the query had
   * returned a few hundred configuration rules.
   */
  const kindContext = useMemo(() => {
    if (!searchStarted) return null;
    // Counted without the kind filter, so choosing one narrows the results
    // without collapsing the band that offers the alternatives. Every other
    // active filter still applies.
    return (bundle.runtime as any).getLibraryKindContext?.(state.query, {
      ...resultsFilters,
      object_types: [],
    }) || null;
  }, [bundle.runtime, resultsFilters, searchStarted, state.query]);

  /**
   * Recovery for a search that found nothing. Every option is counted against the
   * real index, so a suggestion is offered only when it would return records.
   */
  const emptyRecovery = useMemo(() => {
    if (!searchStarted || documents.length > 0) return null;
    const count = (query: string, filters: Record<string, unknown>) =>
      Number((bundle.runtime as any).getLibraryTagContext?.(query, filters)?.result_count || 0);
    const words = state.query.trim().split(/\s+/).filter(Boolean);
    const withoutWord = words.length < 2 ? [] : words
      .map((word, index) => {
        const query = words.filter((_, at) => at !== index).join(" ");
        return { word, query, count: count(query, resultsFilters) };
      })
      .filter((option) => option.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);
    const withoutFilters = hasFilters && state.query.trim() ? count(state.query, {}) : 0;
    return { withoutWord, withoutFilters };
  }, [bundle.runtime, documents.length, hasFilters, resultsFilters, searchStarted, state.query]);

  const rows = useMemo(() => {
    const prepared = documents.map((document: any) => {
      const relationshipCount = Number(document.published_connection_count || 0);
      const crossFrameworkCount = Number(document.published_cross_catalog_connection_count || 0);
      const crossFrameworkCatalogCount = Number(document.published_connection_catalog_count || 0);
      const itemId = String(document.item_id || document.id || "");
      const source = bundle.runtime.getSource(document.source_id);
      const publisher = recordPublisherName(
        document.publisher_name,
        source?.owner,
        source?.publisher,
      );
      const publication = catalogNames.get(document.catalog_id) ||
        catalogDisplayNameFor(document.catalog_id, document.catalog_name || "");
      const identity = recordIdentityPresentationFor({
        publisher,
        catalogId: document.catalog_id || "",
        publicationName: publication,
        family: document.control_family || "",
        itemId,
        title: String(document.title || ""),
        objectType: document.object_type || "",
        metadata: { identity_category: document.identity_category || "" },
      });
      const resultTags = selectLibraryResultTags({
        publication,
        publisher,
        taxonomyTags: document.taxonomy_tags || [],
        title: String(document.title || ""),
      });
      return {
        accessibleName: identity.accessibleName,
        area: areaPresentationForCatalog(document.catalog_id),
        crossFrameworkCatalogCount,
        crossFrameworkCount,
        document,
        identifier: itemId,
        identity: identity.primary,
        coverageNote: document.lifecycle_status === 'withdrawn' ? '' : crossPublicationCoverageNote(relationshipCount, isLowCatalogCoverage(catalogCoverageForId(catalogCoverage, document.catalog_id))),
        publication,
        publisher,
        relationshipCount,
        resultTags,
        sortTitle: identity.secondary || identity.primary,
        title: identity.secondary,
      };
    });
    const by = (key: "identifier" | "sortTitle" | "publication") => (left: any, right: any) =>
      String(left[key]).localeCompare(String(right[key]), undefined, { numeric: true, sensitivity: "base" });
    if (state.sort === "identifier") return prepared.sort(by("identifier"));
    if (state.sort === "title") return prepared.sort(by("sortTitle"));
    if (state.sort === "publication") return prepared.sort(by("publication"));
    // The shared search runtime owns relevance, including aliases and publication matches.
    return prepared;
  }, [bundle.runtime, catalogCoverage, catalogNames, documents, state.query, state.sort]);

  const entranceProjection = useMemo(() => searchStarted ? null : buildLibraryEntrance(
    libraryEntranceDocuments(bundle.runtime.dataset.librarySearch), runtimeCatalogs, TAXONOMY_TAG_BY_ID),
    [bundle.runtime, runtimeCatalogs, searchStarted]);
  const publishers = libraryFacets.publishers || [];
  const areaCounts = useMemo(() => AREA_PRESENTATIONS.map((area) => ({
    ...area,
    count: runtimeCatalogs
      .filter((catalog: any) => areaPresentationForCatalog(catalog.id)?.id === area.id)
      .reduce((total: number, catalog: any) => total + Number(catalog.leaf_record_count || 0), 0),
  })).filter((area) => area.count > 0), [runtimeCatalogs]);
  const kindCounts = useMemo(() => {
    const scoped = kindContext?.object_types as Record<string, number> | undefined;
    const corpus = (libraryBrowseCounts.object_types || {}) as Record<string, number>;
    const totalFor = (counts: Record<string, number>, kindId: string) =>
      Object.entries(counts)
        .filter(([rawType]) => libraryKindForRawType(rawType) === kindId)
        .reduce((total, [, count]) => total + Number(count), 0);
    // The set of kinds is fixed by the corpus so a filter never vanishes while
    // someone is typing; only the counts follow the query. Corpus-wide counts
    // beside a search were the misleading part — a kind reading zero for this
    // query is useful information, a kind that disappears is not.
    return LIBRARY_KINDS.filter((kind) => totalFor(corpus, kind.id) > 0).map((kind) => ({
      ...kind,
      count: scoped ? totalFor(scoped, kind.id) : totalFor(corpus, kind.id),
    }));
  }, [kindContext, libraryBrowseCounts]);
  /**
   * Shown above the results when a query spans more than one kind. Ordered by
   * how many of each the query found, so the dominant kind is named rather than
   * left to be inferred from scrolling.
   */
  const kindGroups = useMemo(() => {
    if (!kindContext) return [];
    // A band chip reading zero is a dead end, so the band shows only kinds this
    // query actually found. The facet rail keeps the full, stable list.
    return kindCounts
      .filter((kind) => kind.count > 0)
      .sort((left, right) => right.count - left.count);
  }, [kindContext, kindCounts]);

  const tagFacetOptions = useMemo(
    () =>
      TAXONOMY_CONTRACT.dimensions
        .map((dimension) => {
          const selectedOutsideDimension = state.tags.filter(
            (id) => TAXONOMY_TAG_BY_ID.get(id)?.dimension !== dimension.id,
          );
          const contextualCounts = searchStarted
            ? ((bundle.runtime as any).getLibraryTagContext?.(state.query, {
                ...resultsFilters,
                taxonomy_tag_groups: taxonomyTagGroups(selectedOutsideDimension),
              })?.tags || {})
            : libraryBrowseCounts.tags || {};
          const options = TAXONOMY_CONTRACT.tags
            .filter((tag) => tag.dimension === dimension.id)
            .map((tag) => ({
              aliases: tag.aliases,
              count: Number(contextualCounts[tag.id] || 0),
              label: tag.label,
              value: tag.id,
            }))
            .filter((tag) => tag.count > 0)
            .sort(
              (left, right) =>
                right.count - left.count || left.label.localeCompare(right.label),
            );
          return { ...dimension, options };
        })
        .filter((dimension) => dimension.options.length > 0),
    [
      resultsFilters,
      bundle.runtime,
      libraryBrowseCounts,
      searchStarted,
      state.query,
      state.tags,
    ],
  );
  const primaryTagFacetOptions = PRIMARY_TAXONOMY_DIMENSION_IDS.flatMap((dimensionId) => {
    const dimension = tagFacetOptions.find((candidate) => candidate.id === dimensionId);
    return dimension ? [dimension] : [];
  });
  const advancedTagFacetOptions = tagFacetOptions.filter(
    (dimension) => !PRIMARY_TAXONOMY_DIMENSION_IDS.includes(
      dimension.id as (typeof PRIMARY_TAXONOMY_DIMENSION_IDS)[number],
    ),
  );

  const mapItems: LibraryMapItem[] = useMemo(() => state.viewMode !== "map" ? [] : rows.slice(0, 75).map((row: any) => ({
    id: row.document.id,
    kind: row.document.lifecycle_status === "historical"
      ? row.document.lifecycle_summary || "Historical"
      : displayNameFor("object_type", row.document.object_type),
    label: row.identity,
    group: row.publication,
    destination: { view: "library-detail" as const, patch: recordSearchPatch(row.document, state.query) },
  })), [rows, state.viewMode, state.query]);
  const visibleResultCount = Math.min(visibleCount, rows.length);
  // The cap is already stated at the foot of the list, but a reader who never
  // scrolls 100 rows only ever sees this header. Naming the way to the rest
  // here means the count never reads as "these are all of them".
  const resultCountLabel = resultContext.result_count > rows.length
    ? `${resultContext.result_count.toLocaleString()} matches · showing ${visibleResultCount.toLocaleString()} of the ${rows.length.toLocaleString()} most relevant · narrow with filters to reach the rest`
    : visibleResultCount < rows.length
      ? `${rows.length.toLocaleString()} results · showing ${visibleResultCount.toLocaleString()}`
      : `${rows.length.toLocaleString()} result${rows.length === 1 ? "" : "s"}`;
  const activeViewCountLabel = state.viewMode === "map"
    ? `${mapItems.length.toLocaleString()} of ${resultContext.result_count.toLocaleString()} matches mapped`
    : resultCountLabel;

  const activeFilters = [
    state.filter && { key: "filter", label: catalogNames.get(state.filter) || state.filter },
    selectedPublicationGroup && { key: "publicationGroup", label: catalogNames.get(selectedPublicationGroup.id) || selectedPublicationGroup.id },
    state.publisher && { key: "publisher", label: state.publisher },
    state.kind && { key: "kind", label: libraryKindLabel(state.kind) },
    state.collection && { key: "collection", label: LIBRARY_COLLECTIONS.find((g: any) => g.id === state.collection)?.name || state.collection },
    state.area && { key: "area", label: AREA_PRESENTATIONS.find((area) => area.id === state.area)?.label || state.area },
    ...state.tags.flatMap((id) => {
      const tag = TAXONOMY_TAG_BY_ID.get(id);
      return tag ? [{ key: "tags" as const, label: tag.label, tagId: id }] : [];
    }),
    connectedOnly && { key: "connectedOnly", label: "Has published connections" },
  ].filter(Boolean) as Array<{ key: keyof SearchState; label: string; tagId?: string }>;

  const clearFilters = () => onNavigate("search", {
    collection: "",
    area: "",
    connectedOnly: "",
    disaHistory: "",
    filter: "",
    kind: "",
    publicationGroup: "",
    publisher: "",
    tags: [],
  });
  const switchView = (viewMode: string) => {
    const scrollY = window.scrollY;
    onNavigate("search", { viewMode: viewMode === "map" ? "map" : "list" });
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => window.scrollTo({ top: scrollY, behavior: "auto" })));
  };
  const advancedFiltersActive = Boolean(
    state.publisher || connectedOnly || state.tags.some((tagId) => {
      const dimensionId = TAXONOMY_TAG_BY_ID.get(tagId)?.dimension;
      return advancedTagFacetOptions.some((dimension) => dimension.id === dimensionId);
    }),
  );
  const renderTagFacet = (
    dimension: (typeof tagFacetOptions)[number],
    compact = false,
  ) => (
    <TagFacet
      compact={compact}
      dimensionId={dimension.id}
      key={dimension.id}
      label={dimension.label}
      onChange={(tags) => onNavigate("search", {
        tags: [
          ...state.tags.filter((id) => TAXONOMY_TAG_BY_ID.get(id)?.dimension !== dimension.id),
          ...tags,
        ].sort(),
      })}
      options={dimension.options}
      selected={state.tags.filter((id) => TAXONOMY_TAG_BY_ID.get(id)?.dimension === dimension.id)}
    />
  );
  const renderFacets = (scope: "desktop" | "mobile") => (
    <div className="workspace-facet-controls" data-facet-set="publication,kind,area,asset_class,domain,vendor_brand,program">
      {activeFilters.length ? <button className="workspace-clear-filters" onClick={clearFilters} type="button">Clear all filters</button> : null}
      <TypeaheadFacet
        id={`library-${scope}-publication`}
        label="Publication"
        onChange={(filter) => onNavigate("search", { filter, disaHistory: archiveFor(filter), publicationGroup: "" })}
        options={runtimeCatalogs.map((catalog: any) => ({ label: catalog.name, value: catalog.id }))}
        value={state.filter}
      />
      <CheckboxFacet
        label="Content kind"
        onChange={(kind) => onNavigate("search", { kind })}
        options={kindCounts.map((kind) => ({ count: kind.count, label: kind.label, textLabel: kind.label, value: kind.id }))}
        value={state.kind}
      />
      <CheckboxFacet
        countScope="across the Library"
        label="Area"
        onChange={(area) => onNavigate("search", { area })}
        options={areaCounts.map((area) => ({
          count: area.count,
          label: <BucketTag area={area.id}>{area.label}</BucketTag>,
          textLabel: area.label,
          value: area.id,
        }))}
        value={state.area}
      />
      <div aria-label="Primary taxonomy filters" className="workspace-primary-taxonomy-facets" role="group">
        {primaryTagFacetOptions.map((dimension) => renderTagFacet(dimension, true))}
      </div>
      <details
        className="workspace-advanced-facets"
        data-advanced-facet-set="publisher,technology,product,framework,organization,environment,connections"
        open={advancedFiltersActive ? true : undefined}
      >
        <summary>Advanced filters</summary>
        <div className="workspace-advanced-facet-controls">
          <TypeaheadFacet
            id={`library-${scope}-publisher`}
            label="Publisher"
            onChange={(publisher) => onNavigate("search", { publisher })}
            options={publishers.map((publisher) => ({ label: publisher, value: publisher }))}
            value={state.publisher}
          />
          {advancedTagFacetOptions.map((dimension) => renderTagFacet(dimension))}
          <label className="workspace-boolean-facet">
            <input
              checked={connectedOnly}
              onChange={(event) => {
                onNavigate("search", { connectedOnly: event.target.checked ? "true" : "" });
                if (event.target.checked && !graphReady) onRequestFullGraph();
              }}
              type="checkbox"
            />
            <span>Has published connections</span>
          </label>
        </div>
      </details>
    </div>
  );

  return (
    <WorkspaceTemplate
      activeFilters={activeFilters.length ? (
        <div aria-label="Active filters" className="active-filter-row">
          {activeFilters.map((filter) => (
            <button
              aria-label={`Remove ${filter.label} filter`}
              className="active-filter-chip"
              key={filter.tagId || filter.key}
              onClick={() => filter.tagId
                ? onNavigate("search", { tags: state.tags.filter((id) => id !== filter.tagId) })
                : onNavigate("search", { [filter.key]: "" })}
              type="button"
            >
              {filter.label}<IconX aria-hidden="true" size={13} />
            </button>
          ))}
          <button className="clear-filter-link" onClick={clearFilters} type="button">Clear all</button>
        </div>
      ) : null}
      mobilePrimaryFilters={state.query.trim()
        ? undefined
        : primaryTagFacetOptions.map((dimension) => renderTagFacet(dimension, true))}
      compareControl={(
        <>
          <Button
            aria-controls={compareMode ? "library-compare-selection" : undefined}
            aria-expanded={compareMode}
            onClick={() => {
              setCompareMode((value) => !value);
              setSelectedRecords([]);
              if (!compareMode && state.viewMode === "map") switchView("list");
            }}
            type="button"
            variant="secondary"
          >
            <IconGitCompare aria-hidden="true" size={17} />
            {compareMode ? "Cancel comparison" : "Compare records"}
          </Button>
        </>
      )}
      compareTray={compareMode ? (() => {
        const handoff = compareHandoffFor(selectedRecords);
        const [sourceCatalog, targetCatalog] = handoff.catalogs;
        const hint = selectedRecords.length === 0
          ? "Select records to compare. Published mappings run between two publications."
          : !targetCatalog
            ? `All from ${catalogDisplayNameFor(sourceCatalog)}. Add a record from another publication, or choose a target on the next step.`
            : handoff.catalogs.length > 2
              ? `Compares ${catalogDisplayNameFor(sourceCatalog)} to ${catalogDisplayNameFor(targetCatalog)}. Records from your other selected publications are not included.`
              : `Compares ${catalogDisplayNameFor(sourceCatalog)} to ${catalogDisplayNameFor(targetCatalog)}.`;
        return (
        <div aria-label="Record comparison selection" className="compare-tray" id="library-compare-selection" role="region">
          <div className="compare-tray__status">
            <strong role="status">{selectedRecords.length} selected</strong>
            <span className="compare-tray__hint">{hint}</span>
          </div>
          {selectedRecords.length > 0 ? (
            <ul className="compare-tray__items">
              {selectedRecords.map((entry) => (
                <li key={entry.id}>
                  <span className="compare-tray__chip">
                    <span className="compare-tray__chip-identity">{entry.identity}</span>
                    <span className="compare-tray__chip-publication">{entry.publication}</span>
                    <button
                      aria-label={`Remove ${entry.identity} from the comparison`}
                      className="compare-tray__remove"
                      onClick={() => setSelectedRecords((items) => items.filter((item) => item.id !== entry.id))}
                      type="button"
                    >
                      <IconX aria-hidden="true" size={14} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="compare-tray__actions">
            {selectedRecords.length > 0 ? (
              <Button onClick={() => setSelectedRecords([])} type="button" variant="secondary">
                Clear
              </Button>
            ) : null}
            {selectedRecords.length >= 1 ? (
              <AppLink
                onNavigate={onNavigate}
                patch={handoff.patch}
                variant="primary"
                view="matrix"
              >
                Compare {selectedRecords.length}
              </AppLink>
            ) : null}
          </div>
        </div>
        );
      })() : null}
      entrance={<LibraryEntrance catalogs={directoryCatalogs.filter((catalog: any) => !state.area || areaPresentationForCatalog(catalog.id)?.id === state.area)} projection={state.area ? null : entranceProjection}
        state={state} references={referenceResources} category={state.collection} hidden={Boolean(queryDraft.trim() || state.filter || state.kind || state.publisher || state.tags.length || connectedOnly)}
        onNavigate={onNavigate} />}
      advancedMode={(compareMode || queryDraft.trim() || state.filter || state.kind || state.publisher || state.tags.length || connectedOnly || state.area) ? "disclosure" : "hidden"}
      secondaryControls={<>
        {publicationGroups.length > 1 || selectedPublicationGroup ? (
          <nav aria-label="Group results by publication" className="workspace-result-groups">
            <button
              aria-pressed={state.groupBy === "publication"}
              className="workspace-result-group"
              onClick={() => onNavigate("search", state.groupBy === "publication"
                ? { groupBy: undefined, publicationGroup: "" }
                : { groupBy: "publication", publicationGroup: publicationGroups[0].id })}
              type="button"
            >
              Group by publication
            </button>
            {state.groupBy === "publication" ? (
              <>
                <button aria-pressed={!selectedPublicationGroup} className="workspace-result-group"
                  onClick={() => onNavigate("search", { publicationGroup: "" })} type="button">
                  All results<small>{publicationGroups.reduce((total, group) => total + group.count, 0).toLocaleString()}</small>
                </button>
                {visiblePublicationGroups.map((group) => (
                  <button aria-pressed={selectedPublicationGroup?.id === group.id} className="workspace-result-group"
                    key={group.id} onClick={() => onNavigate("search", { publicationGroup: group.id })} type="button">
                    {catalogDisplayNameFor(group.id, catalogNames.get(group.id))}<small>{group.count.toLocaleString()}</small>
                  </button>
                ))}
              </>
            ) : null}
          </nav>
        ) : null}
        {kindGroups.length > 1 ? (
          <nav aria-label="Result kinds" className="workspace-result-groups" data-group-count={kindGroups.length}>
            <button
              aria-pressed={!state.kind}
              className="workspace-result-group"
              onClick={() => onNavigate("search", { kind: "" })}
              type="button"
            >
              All results<small>{(kindContext?.result_count ?? resultContext.result_count).toLocaleString()}</small>
            </button>
            {kindGroups.map((kind) => (
              <button
                aria-pressed={state.kind === kind.id}
                className="workspace-result-group"
                key={kind.id}
                onClick={() => onNavigate("search", { kind: state.kind === kind.id ? "" : kind.id })}
                type="button"
              >
                {kind.label}<small>{kind.count.toLocaleString()}</small>
              </button>
            ))}
          </nav>
        ) : null}
      </>}
      facetLabel="Library filters"
      onClearQuery={() => {
        setQueryDraft("");
        onNavigate("search", { query: "", disaHistory: archiveFor(state.filter), publicationGroup: "" });
      }}
      onQueryDraftChange={(query) => {
        setQueryDraft(query);
        if (!query && state.query) onNavigate("search", { query: "", disaHistory: archiveFor(state.filter), publicationGroup: "" });
      }}
      onSearch={() => {
        const query = queryDraft.trim();
        onNavigate("search", { query, disaHistory: query === state.query ? state.disaHistory : archiveFor(state.filter), publicationGroup: query === state.query ? state.publicationGroup : "" });
        requestSearchResultsFocus();
      }}
      onSortChange={(sort) => onNavigate("search", { sort })}
      onViewChange={switchView}
      purpose={SITE_COPY.routes.library.purpose}
      queryDraft={queryDraft}
      renderFacets={renderFacets}
      resultCountLabel={activeViewCountLabel}
      resultsId="library-results"
      searchLabel="Search by ID, title or technology"
      searchPlaceholder="ID, title or technology"
      showResultBar={(searchStarted && state.collection !== "references") || compareMode}
      sortLabel="Sort Library results"
      sortOptions={[
        { label: "Relevance", value: "relevance" },
        { label: "Identifier", value: "identifier" },
        { label: "Publication", value: "publication" },
        { label: "Title", value: "title" },
      ]}
      sortValue={state.sort || "relevance"}
      title="Library"
      viewLabel="Library view"
      viewOptions={[
        { icon: <IconList aria-hidden="true" size={16} />, label: "List", value: "list" },
        { icon: <IconMap aria-hidden="true" size={16} />, label: "Map", value: "map" },
      ]}
      viewValue={state.viewMode}
    >
      {historicalDisa || (resultContext.historical_disa_count > 0 && !resultContext.historical_disa_only) ? (
        <nav aria-label="DISA editions" className="workspace-result-groups">
          <button type="button" className="workspace-result-group workspace-history-choice"
            onClick={() => onNavigate("search", { disaHistory: historicalDisa ? "" : "true", publicationGroup: "" })}>
            {historicalDisa ? "Return to regular results" : resultContext.result_count > 0 && resultContext.historical_disa_family
              ? `Historical DISA matches including ${resultContext.historical_disa_family}`
              : "Historical DISA matches"}
            {!historicalDisa ? <small>{resultContext.historical_disa_count.toLocaleString()}</small> : null}
          </button>
        </nav>
      ) : null}
      {workDestination ? (
        <nav aria-label="Matching tools and files" className="workspace-result-groups">
          {workDestination.kind === "template" ? (
            <AppLink className="workspace-result-group" onNavigate={onNavigate}
              patch={{ buildSection: "documents", query: state.query, templateType: workDestination.id }} view="templates">
              {workDestination.label} (Templates)
            </AppLink>
          ) : (
            <AppLink className="workspace-result-group" onNavigate={onNavigate}
              patch={{ id: workDestination.id }} view="commons-detail">
              {workDestination.label} (Resources)
            </AppLink>
          )}
        </nav>
      ) : null}
      {publicationDestinations.length > 0 ? (
        <nav aria-label="Matching publications" className="workspace-result-groups">
          {publicationDestinations.map((publication) => (
            <AppLink className="workspace-result-group" key={publication.id} onNavigate={onNavigate}
              id={`library-publication-result-${publication.id}`} data-route-return-focus
              {...publicationSearchDestination(publication)}>
              {publication.recordId ? publication.name : catalogDisplayNameFor(publication.id, publication.name)}
              {!publication.recordId && (publication.family || publication.query) ? <small>{publication.family || publication.query}</small> : null}
            </AppLink>
          ))}
        </nav>
      ) : null}
      {!searchStarted || state.collection === "references" ? null : state.viewMode === "map" ? (
        <LibraryAtlasMap
          eyebrow={historicalDisa || resultContext.historical_disa_only ? "Historical DISA matches" : "Map"}
          description={rows.length > mapItems.length
            ? `Showing the ${mapItems.length.toLocaleString()} most relevant loaded records, grouped by publication. Refine the query or filters to change this map.`
            : "The current Library query is grouped by publication. Open any record to see its details."}
          heading={rows.length > mapItems.length
            ? `${mapItems.length.toLocaleString()} of ${rows.length.toLocaleString()} loaded records mapped`
            : undefined}
          items={mapItems}
          onNavigate={onNavigate}
        />
      ) : (
        <>
        {/* Each result card titles itself with an h3. Without this heading the
            nearest one above was the page h1, so a screen-reader user paging by
            heading level met up to 100 cards nested under nothing. */}
        <h2 className={historicalDisa || resultContext.historical_disa_only ? "workspace-result-history" : "visually-hidden"} id="workspace-results-heading">
          {historicalDisa || resultContext.historical_disa_only ? "Historical DISA matches" : "Search results"}
        </h2>
        <ul aria-busy={visibleCount > 0 && !detailsReady} aria-labelledby="workspace-results-heading" className="workspace-result-list" ref={resultsRef} tabIndex={-1}>
          {connectedOnly && !graphReady ? <li className="notice-inline" role="status">Loading connection data for this filter…</li> : null}
          {rows.slice(0, visibleCount).map((row: any) => {
            const recordType = displayNameFor("object_type", row.document.object_type);
            const previewText = searchPreviewText(row.document, row.identity, row.title);
            const selected = selectedRecords.some((entry) => entry.id === row.document.id);
            return (
              <li key={row.document.id}>
                <article className="workspace-result-row" data-published-connection-count={row.relationshipCount} data-published-mapping-count={row.crossFrameworkCount} data-record-id={row.document.id} data-result-class="published-record">
                  {compareMode ? (
                    <label className="workspace-result-select">
                      <input
                        aria-label={`Select ${row.accessibleName} for comparison`}
                        checked={selected}
                        onChange={() => setSelectedRecords((items) => selected
                          ? items.filter((entry) => entry.id !== row.document.id)
                          : [...items, { id: row.document.id, identity: row.identity, publication: row.publication }])}
                        type="checkbox"
                      />
                    </label>
                  ) : null}
                  <div className="workspace-result-row__body">
                    {!compareMode ? <RecordPreview
                      id={row.document.id} name={row.identity} title={row.title} publication={row.publication}
                      summary={previewText} connections={connectionSummary(row.crossFrameworkCount, row.crossFrameworkCatalogCount)}
                      onNavigate={onNavigate}
                      recordSection={recordSearchPatch(row.document, state.query).recordSection}
                    /> : null}
                    <AppLink
                      aria-label={recordLinkLabel(row.accessibleName, row.document.lifecycle_status, row.document.lifecycle_summary)}
                      className="workspace-result-row__link"
                      onNavigate={onNavigate}
                      patch={recordSearchPatch(row.document, state.query)}
                      view="library-detail"
                    >
                      <div className="workspace-result-row__meta">
                        <span className="workspace-kind-tag">{row.document.lifecycle_status === "withdrawn" ? "Withdrawn · " : ""}{recordType}</span>
                        <span>{row.publication}</span>
                      </div>
                      <h3><MarkedSearchText query={state.query} text={row.identity} /></h3>
                      {row.title ? <p className="workspace-result-row__official-name"><MarkedSearchText query={state.query} text={row.title} /></p> : null}
                      {detailsReady && previewText ? <p className="workspace-result-row__snippet"><MarkedSearchText query={state.query} text={previewText} /></p> : null}
                    </AppLink>
                    {detailsReady ? (
                      <div className="workspace-result-row__signals">
                        {connectionSummary(row.crossFrameworkCount, row.crossFrameworkCatalogCount) ? <span>{connectionSummary(row.crossFrameworkCount, row.crossFrameworkCatalogCount)}</span> : null}
                        <BucketTag area={row.area.id}>{row.area.label}</BucketTag>
                        {row.resultTags.length > 0 ? (
                          <span className="workspace-result-row__taxonomy">
                            {row.resultTags.map((tag: any) => (
                              <AtlasTag
                                ariaLabel={`Filter by ${tag.label}`}
                                key={tag.id}
                                onNavigate={onNavigate}
                                patch={{
                                  ...state,
                                  tags: state.tags.includes(tag.id)
                                    ? state.tags.filter((id) => id !== tag.id)
                                    : [...state.tags, tag.id],
                                }}
                                size="sm"
                                tagId={tag.id}
                              />
                            ))}
                          </span>
                        ) : null}
                        {row.coverageNote ? <span className="workspace-coverage-note">{row.coverageNote}</span> : null}
                      </div>
                    ) : null}
                  </div>
                </article>
              </li>
            );
          })}
          {visibleCount > 0 && rows.length > visibleCount ? (
            <li className="workspace-result-list__action"><Button onClick={() => setVisibleCount((count) => count + 25)} type="button" variant="secondary">Show 25 more</Button></li>
          ) : null}
          {visibleCount >= rows.length && resultContext.result_count > rows.length ? (
            <li className="workspace-result-list__scope-note">
              The {rows.length.toLocaleString()} most relevant matches are loaded. Narrow the query or filters to reach the remaining {(resultContext.result_count - rows.length).toLocaleString()}.
            </li>
          ) : null}
          {rows.length === 0 ? (
            <li>
              <section className="empty-state">
                {resultContext.historical_disa_count > 0 && !historicalDisa ? (
                  <h2>Only historical DISA records match.</h2>
                ) : crossContentCount > 0 ? (
                  <>
                    <h2>No publications carry this tag yet.</h2>
                    <p>
                      {crossContentCount === 1
                        ? "One related item below is tagged this way."
                        : `${crossContentCount} related items below are tagged this way.`}
                    </p>
                  </>
                ) : (
                  <>
                    <h2>{activeFilters.length ? "Nothing matches these filters." : "No records found."}</h2>
                    <p>{activeFilters.length ? "Clear one and try again." : "Every word you type must appear in a record. Try another identifier or keyword."}</p>
                    {emptyRecovery && (emptyRecovery.withoutWord.length > 0 || emptyRecovery.withoutFilters > 0) ? (
                      <ul className="empty-state__options">
                        {emptyRecovery.withoutWord.map((option) => (
                          <li key={option.query}>
                            <button className="clear-filter-link" onClick={() => onNavigate("search", { query: option.query })} type="button">
                              Try without “{option.word}” · {option.count.toLocaleString()} {option.count === 1 ? "result" : "results"}
                            </button>
                          </li>
                        ))}
                        {emptyRecovery.withoutFilters > 0 ? (
                          <li>Without the filters, this search has {emptyRecovery.withoutFilters.toLocaleString()} {emptyRecovery.withoutFilters === 1 ? "result" : "results"}.</li>
                        ) : null}
                      </ul>
                    ) : null}
                  </>
                )}
                {state.query.trim() ? (
                  <p>
                    Library search covers records. Tools, portals and other resources have their own search.
                    {" "}<AppLink onNavigate={onNavigate} patch={{ query: state.query.trim(), showAll: "true" }} view="commons">
                      Search Resources for “{state.query.trim()}”
                    </AppLink>
                  </p>
                ) : null}
                <Button onClick={activeFilters.length ? clearFilters : () => onNavigate("search", { query: "", disaHistory: "", publicationGroup: "" })}
                  type="button" variant="primary">{activeFilters.length ? "Clear filters" : "Clear search"}</Button>
              </section>
            </li>
          ) : null}
        </ul>
        {state.tags.length > 0 ? (() => {
          const crossContent = crossContentEntries;
          const groups = [
            { type: "catalog", label: "Catalogs" },
            { type: "guide", label: "Guides" },
            { type: "resource", label: "Resources" },
            { type: "template", label: "Templates" },
          ].map((group) => ({
            ...group,
            entries: crossContent.filter((entry: any) => entry.content_type === group.type),
          })).filter((group) => group.entries.length > 0);
          if (groups.length === 0) return null;
          return (
            <section className="cross-content-discovery" aria-label="Related content across Control Atlas">
              <h2>Also in Control Atlas</h2>
              {groups.map((group) => (
                <div key={group.type}>
                  <h3>{group.label} ({group.entries.length})</h3>
                  <ul className="cross-content-list">
                    {group.entries.map((entry: any) => (
                      <li key={entry.content_id}>
                        {entry.content_type === "resource" ? (
                          <AppLink onNavigate={onNavigate} patch={{ id: entry.content_id }} view="commons-detail">{entry.title}</AppLink>
                        ) : entry.content_type === "template" ? (
                          <AppLink onNavigate={onNavigate} patch={{ templateType: entry.template_name, buildSection: "documents" }} view="templates">{entry.title}</AppLink>
                        ) : entry.content_type === "catalog" ? (
                          <AppLink onNavigate={onNavigate} patch={{ catalog: entry.catalog_id }} view="catalog-detail">{entry.title}</AppLink>
                        ) : (
                          <AppLink onNavigate={onNavigate} patch={{ pattern: entry.content_id.replace(/^guide:/, "") }} view="patterns">{entry.title}</AppLink>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          );
        })() : null}
        </>
      )}
    </WorkspaceTemplate>
  );
}

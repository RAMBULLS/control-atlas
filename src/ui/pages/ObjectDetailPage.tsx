import { isRouteRestorationPending } from "../lib/routeOrientation";
import { ROUTE_COMMITTED_EVENT } from "../../shared/navigation-events";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconBook2, IconCompass, IconExternalLink, IconInfoCircle } from "@tabler/icons-react";

import { displayNameFor } from "../../app/display-names.mjs";
import {
  missingRequiredRecordFields,
  PAGE_ROLES,
  RELATIONSHIP_TREATMENTS,
  recordPresentationContract,
  relationshipTreatmentFor,
} from "../../shared/record-presentation.mjs";
import { isComparisonCapableEdge } from "../../shared/compare-capability.mjs";
import { editionLabel, isRetainedDisaEntry, recordActionPolicy, recordRetirement, recordShowsChildInventory, recordPublisherSource } from "../../shared/record-acceptance.mjs";
import { CONTROL_CONTEXT_RELATIONSHIP_TYPE } from "../../shared/record-control-context.mjs";
import authoritySpine from "../../../data/curated/authority-spine.json";
import { AcronymText } from "../components/AccessibleTerm";
import { AppLink, shouldInterceptAppLink } from "../components/AppLink";
import { ContextualCommonsModule } from "../components/ContextualCommonsModule";
import { CanonicalBreadcrumb } from "../components/CanonicalBreadcrumb";
import { Button, ButtonLink } from "../components/lsm";
import { fromDraftIotWorkbooks, publishedSectionsWithContent, RecordNativeFacts, RecordPublishedText, SourceSectionContent } from "../components/RecordPublishedText";
import { RecordJumpButton, RecordRailSection, RecordSectionNavigation, rememberRelatedRecord, restoreRelatedRecord } from "../components/RecordDetailSupport";
import { TaxonomyContext } from "../components/TaxonomyContext";
import { catalogDisplayNameFor, catalogProfileFor } from "../lib/catalogProfiles";
import { curatedAuthorityTraceEvidence, extendCuratedAuthorityTrace, type AuthorityTraceEvidence, type AtlasTraceHop } from "../lib/atlasTreeModel";
import { serializeHashUrl } from "../lib/hashRoutes";
import { officialSourceActionLabel, officialSourceFor } from "../lib/officialSource";
import { Badge, copyText, formatRelationshipLabel, scrollElementBelowHeader } from "../lib/recordPrimitives";
import {
  buildRecordConnectionGroups,
  humanReadableEvidenceLocator,
  recordIdentityPresentationFor,
  recordDisplayTitle,
  recordPublisherName,
} from "../lib/recordTitle";
import { extractGovernedRecordTaxonomy, extractOrderedRecordDiscoveryTags, buildExploreRelatedPivots } from "../lib/taxonomyContext";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import { runtimeRecordIdentityFor } from "../lib/runtimeRecordIdentity";
import { normalizeViewState, type ViewState } from "../lib/viewState";
import { recordCommitToken } from "../lib/waitForRecordPaint";
import { formatSourceDate, sourceFreshnessPresentation, sourceLifecycleDisplayName, sourcePublicationTitle } from "../lib/sourcePresentation";

declare const __CONTROL_ATLAS_AUTHORITY_TRACE_COMPILED__: boolean;
declare const __CONTROL_ATLAS_AUTHORITY_TRACE__: AuthorityTraceEvidence;
const authorityTrace = typeof __CONTROL_ATLAS_AUTHORITY_TRACE_COMPILED__ !== "undefined" && __CONTROL_ATLAS_AUTHORITY_TRACE_COMPILED__
  ? __CONTROL_ATLAS_AUTHORITY_TRACE__ : curatedAuthorityTraceEvidence(authoritySpine);

function sentenceCaseKind(kind: string): string {
  return /[A-Z]/.test(kind.slice(1)) ? kind : kind.toLocaleLowerCase();
}

type WorkbookFragment = { source_key: string; sheet: string; cell: string; field: string };

function DraftWorkbookSources({ fragments, runtime }: { fragments: WorkbookFragment[]; runtime: RuntimeBundle["runtime"] }) {
  // A heading can span hundreds of rows. Cite its first occurrence in each
  // source sheet without presenting every repeated heading as new evidence.
  const firstBySource = new Map<string, WorkbookFragment>();
  for (const fragment of fragments) {
    if (fragment.field !== "mapping" && !firstBySource.has(fragment.source_key)) {
      firstBySource.set(fragment.source_key, fragment);
    }
  }
  return <>{Array.from(firstBySource, ([id, { sheet, cell }]) => {
    const workbook = runtime.getSource(id);
    const file = officialSourceFor(workbook);
    return (
      <div key={id}>
        <dt>Draft workbook</dt>
        <dd>
          {file.isDownload && file.url ? (
            <a tabIndex={0} href={file.url} rel="noopener noreferrer" target="_blank">{workbook?.name} ({file.formatLabel})</a>
          ) : workbook?.name}
          <div>First entry · {sheet.trim()} · {cell}</div>
        </dd>
      </div>
    );
  })}</>;
}

function RecordNotFound(props: {
  attemptedId: string;
  commitToken: string;
  onNavigate: (view: ViewState["view"], patch?: Partial<ViewState>) => void;
}) {
  const attempted = String(props.attemptedId || "");
  const seed = attempted.includes(":") ? attempted.split(":").slice(1).join(":") : attempted;
  const [query, setQuery] = useState(seed);
  return (
    <section className="notice" data-record-content={props.attemptedId} data-record-commit={props.commitToken}>
      <h1>Record not found</h1>
      <p>{seed
        ? `Nothing in the Library matches "${seed}". Search for it, or browse from the Library.`
        : "Search for another identifier or keyword, or browse from the Library."}</p>
      <form className="record-not-found-search" onSubmit={(event) => {
        event.preventDefault();
        props.onNavigate("search", { query: query.trim() });
      }} role="search">
        <label htmlFor="record-not-found-query">Search Control Atlas</label>
        <input id="record-not-found-query" name="q" onChange={(event) => setQuery(event.target.value)} type="search" value={query} />
        <Button type="submit" variant="primary">Search</Button>
      </form>
      <AppLink onNavigate={props.onNavigate} variant="secondary" view="search">Browse the Library</AppLink>
    </section>
  );
}

function RecordTitleActions({ primary, secondary, getUrl }: {
  primary: ReactNode;
  secondary?: ReactNode;
  getUrl: () => string;
}) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = setTimeout(() => setStatus("idle"), 1800);
    return () => clearTimeout(timer);
  }, [status]);

  const copyLink = (
    <Button onClick={async (event) => {
      // WebKit pointer activation need not focus a button. Own this action's
      // focus so Escape reaches its disclosure without moving the viewport.
      event.currentTarget.focus({ preventScroll: true });
      try {
        const copied = await copyText(getUrl());
        setStatus(copied ? "copied" : "error");
      } catch {
        setStatus("error");
      }
    }} type="button" variant="secondary">{status === "copied" ? "Link copied" : "Copy link"}</Button>
  );
  return (
    <div className="record-title-actions" data-route-primary-support="true">
      {primary}
      {secondary ? (
        <details className="record-actions-menu" onKeyDown={(event) => {
          if (event.key !== "Escape" || !event.currentTarget.open) return;
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector<HTMLElement>("summary")?.focus();
        }}>
          <summary>More actions</summary>
          <div className="record-actions-popover">{secondary}{copyLink}</div>
        </details>
      ) : copyLink}
      <span aria-live="polite" className={status === "error" ? "support-meta" : "visually-hidden"}>
        {status === "copied" ? "Link copied" : status === "error" ? "Copy failed. Use your browser’s share menu." : ""}
      </span>
    </div>
  );
}

export function ObjectDetailPage(props: {
  bundle: RuntimeBundle;
  contextUnavailable?: boolean;
  onRetryContext?: () => void;
  state: Extract<ViewState, { view: "library-detail" }>;
  onNavigate: (view: ViewState["view"], patch?: Partial<ViewState>, reset?: boolean, replace?: boolean) => void;
  onOpenGlossary: (termId?: string) => void;
  onOpenNode: (nodeId: string) => void;
}) {
  const { bundle, state, onNavigate } = props;
  const node = bundle.runtime.getNode(state.node);
  const document = bundle.runtime.getLibraryDocument(state.node);
  const RECORD_GROUP_SAMPLE = 5;
  const sidebarRef = useRef<HTMLElement | null>(null);

  // A retired record keeps its data but not its page: send the old URL to the
  // destination that does the job, replacing history so Back is not trapped.
  const retirement = node && document ? recordRetirement({
    catalogId: document.catalog_id, recordType: String(node.node_type || document.object_type || ""),
    id: node.id, sourceId: String(document.source_id || node.source_id || ""),
    title: String(node.metadata?.title || document.title || ""),
  }) : null;
  const retirementKey = retirement ? `${retirement.view}:${JSON.stringify(retirement.patch)}` : "";
  useEffect(() => {
    if (retirement) onNavigate(retirement.view as ViewState["view"], retirement.patch as Partial<ViewState>, true, true);
  }, [retirementKey]);

  const hasActiveRecord = Boolean(node && document && !retirement);
  useEffect(() => {
    const section = state.recordSection;
    if (!hasActiveRecord || node?.id !== "nist-zt:SP1800-35" || !section) return;
    if (!node.metadata?.participation?.participants.some((entry: { id: string }) => entry.id === section)) return;
    let frame = 0, completion = 0;
    const hash = serializeHashUrl(state);
    const cancel = () => { window.cancelAnimationFrame(frame); window.cancelAnimationFrame(completion); };
    const orient = () => {
      cancel();
      if (window.location.hash !== hash || isRouteRestorationPending()) return;
      frame = window.requestAnimationFrame(() => {
        completion = window.requestAnimationFrame(() => {
          if (window.location.hash !== hash || isRouteRestorationPending()) return;
          const target = window.document.getElementById(`participation-${section}`);
          if (target) {
            target.focus({ preventScroll: true });
            scrollElementBelowHeader(target, "auto");
          }
        });
      });
    };
    const inputs = ["pointerdown", "keydown", "wheel", "touchstart"];
    window.addEventListener(ROUTE_COMMITTED_EVENT, orient);
    for (const event of inputs) window.addEventListener(event, cancel, { capture: true, passive: true });
    orient();
    return () => {
      cancel();
      window.removeEventListener(ROUTE_COMMITTED_EVENT, orient);
      for (const event of inputs) window.removeEventListener(event, cancel, true);
    };
  }, [hasActiveRecord, state.node, state.recordSection]);

  useLayoutEffect(() => {
    const sidebar = sidebarRef.current;
    if (!hasActiveRecord || !sidebar) return;
    const root = window.document.documentElement;
    const header = root.querySelector<HTMLElement>("[data-react-root] .site-header");

    const evaluateFit = () => {
      const panelHeight = sidebar.getBoundingClientRect().height;
      const viewportHeight = Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight);
      const safeOffset = Number.parseFloat(window.getComputedStyle(root).scrollPaddingTop) || 0;
      const topOffset = Math.max(safeOffset, header?.getBoundingClientRect().height ?? 0);
      sidebar.dataset.stickyFit = String(panelHeight > 0 && topOffset + panelHeight <= viewportHeight);
    };

    // The observer delivers its initial measurement. Avoid forcing the same
    // full-record layout once during commit and again in that delivery.
    const resizeObserver = new ResizeObserver(evaluateFit);
    resizeObserver.observe(sidebar);
    if (header) resizeObserver.observe(header);
    window.addEventListener("resize", evaluateFit);
    window.visualViewport?.addEventListener("resize", evaluateFit);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", evaluateFit);
      window.visualViewport?.removeEventListener("resize", evaluateFit);
    };
  }, [hasActiveRecord, state.node]);

  if (!node || !document) return <RecordNotFound attemptedId={state.node} commitToken={recordCommitToken(bundle.runtime)} onNavigate={onNavigate} />;
  if (retirement) {
    return (
      <section className="notice" data-record-content={state.node} data-record-commit={recordCommitToken(bundle.runtime)} data-record-retired="true" role="status">
        <p>This page has moved. Opening {retirement.label}…</p>
        <AppLink onNavigate={onNavigate} patch={retirement.patch as Partial<ViewState>} variant="secondary" view={retirement.view as ViewState["view"]}>Open {retirement.label}</AppLink>
      </section>
    );
  }

  const source = recordPublisherSource(node, bundle.runtime.getSource(document.source_id || node.source_id));
  const catalogs = bundle.catalogSummaries?.length ? bundle.catalogSummaries : bundle.runtime.getCatalogs();
  const catalog = catalogs.find((entry: any) => entry.id === document.catalog_id);
  const catalogName = catalogDisplayNameFor(document.catalog_id, catalog?.name || document.catalog_name || "");
  const catalogProfile = catalogProfileFor(document.catalog_id, catalogName);
  const family = document.control_family || node.metadata?.family || "";
  const itemId = node.metadata?.item_id || document.item_id || node.label || "";
  const objectType = document.object_type || node.node_type || "";
  const publisherName = recordPublisherName(document.publisher_name, source?.owner, source?.publisher, catalog?.display_group);
  const sourcePublicationName = sourcePublicationTitle(source, catalogName);
  const sourceFreshness = sourceFreshnessPresentation(source);
  const identityPresentation = recordIdentityPresentationFor({
    publisher: publisherName, catalogId: document.catalog_id, publicationName: catalogName,
    family, itemId, title: node.metadata?.title || document.title || "", objectType, metadata: node.metadata,
  });
  const recordIdentity = identityPresentation.primary;
  const publishedName = identityPresentation.secondary;
  const kind = displayNameFor("object_type", objectType);
  const officialSource = officialSourceFor(source);
  const claimOrigin = node.metadata?.origin || "publisher_normalized";
  const sourceIdentityLabel = claimOrigin === "atlas_editorial" ? "Control Atlas context"
    : "Source";
  const lifecycleStatus = String(node.lifecycle_status || "active");
  const retainedDisaEdition = isRetainedDisaEntry(node);
  const edition = !retainedDisaEdition && (lifecycleStatus === "active" || lifecycleStatus === source?.lifecycle_status)
    ? editionLabel(source) : "";
  const history = retainedDisaEdition ? node.metadata?.disa_history : undefined;
  const fromDraftWorkbooks = fromDraftIotWorkbooks(node.metadata);
  const edges = bundle.runtime.getEdgesForNode(node.id, { publication_status: "published" });
  const isFedrampContextEdge = (edge: any) => {
    const origin = bundle.runtime.getNode(edge.source_node_id);
    const target = bundle.runtime.getNode(edge.target_node_id);
    return edge.relationship_type === CONTROL_CONTEXT_RELATIONSHIP_TYPE
      && origin?.metadata?.catalog_id === "fedramp-2026" && origin.node_type === "control_context"
      && target?.metadata?.catalog_id === "nist-800-53";
  };
  const programLevels = edges.filter((edge: any) => edge.target_node_id === node.id
    && edge.relationship_type === "requires" && edge.relationship_class === "applicability")
    .map((edge: any) => bundle.runtime.getNode(edge.source_node_id))
    .filter((origin: any) => origin?.metadata?.catalog_id === "cmmc-2" && ["program", "program_level"].includes(origin.node_type))
    .sort((left: any, right: any) => left.id.localeCompare(right.id));

  const presentation = recordPresentationContract(document.catalog_id, node.node_type || document.object_type);
  // What a baseline selects or a program level requires is the record's own
  // content, so it gets its own section and is not repeated as a related link.
  // The same is true for FedRAMP control context, in the other direction: it
  // has already been folded onto this page, so it never appears as a plain
  // related link (which would just bounce back here once its own page redirects).
  const selectionTypes = new Set(presentation.selections.map((entry: { relationship_type: string }) => entry.relationship_type));
  const relatedEdges = edges.filter((edge: any) =>
    !(edge.source_node_id === node.id && selectionTypes.has(edge.relationship_type))
    && !isFedrampContextEdge(edge));
  const connectionGroups = buildRecordConnectionGroups(node.id, document.catalog_id, relatedEdges, bundle.runtime.getNode, (catalogId) => {
    const relatedCatalog = catalogs.find((entry: any) => entry.id === catalogId);
    return catalogDisplayNameFor(catalogId, relatedCatalog?.name || "");
  });
  let immediateConnectionsRemaining = 12;
  const immediateConnectionGroups = connectionGroups.flatMap((group) => {
    if (immediateConnectionsRemaining <= 0) return [];
    const items = group.items.slice(0, immediateConnectionsRemaining);
    immediateConnectionsRemaining -= items.length;
    return items.length ? [{ ...group, items }] : [];
  });
  const relatedConnectionGroups = document.catalog_id === "disa-cci" ? immediateConnectionGroups : connectionGroups;
  const displayPath = (node.display_path || []) as Array<{
    id: string; label: string; node_type: string; origin: "authority" | "organizing" | "structural";
  }>;
  const trace = [...displayPath, { id: node.id, label: recordIdentity,
    node_type: node.node_type || document.object_type, origin: "structural" as const }];
  const displayedTrace = extendCuratedAuthorityTrace(authorityTrace, trace as AtlasTraceHop[]);
  const sourceMetadata = { ...node.metadata, description: document.description || node.metadata?.description || "" };
  const missingSourceFields = missingRequiredRecordFields(presentation, sourceMetadata);
  const publishedSections = publishedSectionsWithContent(presentation.sections, sourceMetadata);
  const hasPublishedSectionContent = publishedSections.length > 0;
  const structuralChildren = edges
    .filter((edge: any) => edge.relationship_class === "structural" && edge.source_node_id === node.id)
    .sort((left: any, right: any) => (left.publisher_order ?? Number.MAX_SAFE_INTEGER) - (right.publisher_order ?? Number.MAX_SAFE_INTEGER))
    .map((edge: any) => bundle.runtime.getNode(edge.target_node_id)).filter(Boolean);
  // FedRAMP control context (issue 279) folds into the SP 800-53 control it
  // annotates, rather than existing as its own page. A real published edge
  // (built alongside every other membership relationship) joins the two, so
  // this control's own neighborhood always loads the context record with it -
  // a raw id-based corpus scan would not, since a record page only has its
  // immediate neighborhood loaded, not the full graph.
  const fedrampContextRecords = edges
    .filter((edge: any) => edge.target_node_id === node.id && isFedrampContextEdge(edge))
    .map((edge: any) => bundle.runtime.getNode(edge.source_node_id))
    .filter(Boolean)
    .sort((left: any, right: any) => String(left.metadata?.item_id || "").localeCompare(String(right.metadata?.item_id || ""), undefined, { numeric: true }));
  const rmfParentSteps = document.catalog_id === "nist-800-37" ? edges
    .filter((edge: any) => edge.target_node_id === node.id && edge.relationship_type === "describes")
    .map((edge: any) => bundle.runtime.getNode(edge.source_node_id))
    .filter((origin: any) => origin?.metadata?.catalog_id === "nist-800-37" && origin.node_type === "rmf_step") : [];
  const cmmcLevel = document.catalog_id === "cmmc-2" ? String(node.metadata?.item_id || "") : "";
  const additionalLevelThree = cmmcLevel === "LEVEL-3";
  const selectionSections = presentation.selections.map((entry: { relationship_type: string; heading: string; note: string }) => {
    const seen = new Set<string>();
    const items = edges
      .filter((edge: any) => edge.source_node_id === node.id && edge.relationship_type === entry.relationship_type)
      .map((edge: any) => bundle.runtime.getNode(edge.target_node_id))
      .filter((target: any) => target
        && !(document.catalog_id === "cmmc-2" && structuralChildren.some((child: any) => child.id === target.id))
        && !seen.has(target.id) && seen.add(target.id))
      .sort((left: any, right: any) => String(left.metadata?.item_id || left.id)
        .localeCompare(String(right.metadata?.item_id || right.id), undefined, { numeric: true }));
    return { ...entry, items,
      ...(cmmcLevel && entry.relationship_type === "requires" ? {
        heading: "Level 2 requirements",
        note: additionalLevelThree ? "Level 3 also uses these 110 SP 800-171 Rev. 2 requirements." : "The 110 requirements in SP 800-171 Rev. 2.",
      } : {}),
    };
  }).filter((entry: { items: unknown[] }) => entry.items.length > 0);
  const showChildInventory = recordShowsChildInventory({
    pageRole: presentation.page_role, structuralChildCount: structuralChildren.length,
  });
  const childHeading = additionalLevelThree ? "Additional Level 3 requirements"
    : cmmcLevel === "LEVEL-1" ? "FAR safeguards"
    : "Contents";
  const structuralTrace = displayedTrace.filter((entry) => entry.origin === "structural");
  const governedConnectionGroups = relatedConnectionGroups.map((group) => {
    const counterpart = group.items[0] ? bundle.runtime.getNode(group.items[0].nodeId) : null;
    const counterpartCatalogId = counterpart?.metadata?.catalog_id || group.catalogId;
    return { ...group, treatment: relationshipTreatmentFor({
      recordContract: presentation,
      counterpartContract: recordPresentationContract(counterpartCatalogId, counterpart?.node_type || "catalog"),
      recordCatalogId: document.catalog_id, counterpartCatalogId,
      relationshipType: group.relationshipType, relationshipClass: "correlation",
    }) };
  });
  const visibleConnectionGroups = governedConnectionGroups.filter((group) => group.treatment !== RELATIONSHIP_TREATMENTS.ATLAS_ONLY);
  const visibleConnectionCount = visibleConnectionGroups.reduce((total, group) => total + group.items.length, 0);
  const governedTaxonomyTags = extractGovernedRecordTaxonomy({
    catalogId: document.catalog_id, nodeTaxonomyTags: node.metadata?.taxonomy_tags,
    metadata: node.metadata, family, relatedCategories: node.metadata?.related_categories,
  });
  const exploreRelatedItems = buildExploreRelatedPivots({ tags: governedTaxonomyTags, connectionGroups: visibleConnectionGroups });
  const isTechnicalRule = ["stig_rule", "srg_requirement"].includes(presentation.record_type);
  const isDoDCapability = document.catalog_id === "dod-zt" && presentation.record_type === "zt_capability";
  const stigBenchmarkFamily = document.catalog_id === "disa-stig" && node.node_type === "benchmark" ? family : "";
  // The breadcrumb already identifies the benchmark or full objective.
  // Keep publisher IDs intact without repeating the parent in the heading.
  const isMeasure = document.catalog_id === "nist-critical-software" && node.node_type === "requirement";
  const recordHeading = (isTechnicalRule || isMeasure) && !identityPresentation.stableIdIsGenerated
    ? String(node.metadata?.publisher_item_id || itemId).trim() || recordIdentity
    : isDoDCapability && publishedName ? `${itemId} — ${publishedName}` : recordIdentity;
  // Publication metadata belongs to the rail. Keep the publisher fields intact in the data.
  const overviewFields = presentation.metadata_facts.filter((field: string) => !field.startsWith("benchmark_"));
  const sectionNavItems: Array<{ id: string; label: string }> = [];

  if (source && !missingSourceFields.length) {
    const measureJumps: Record<string, string> = {
      description: "Measure", category: "Objective", publisher_clarifications: "Clarifications",
      informative_references: "Federal references",
    };
    for (const section of publishedSections) {
      const label = isMeasure ? measureJumps[section.field] || section.heading : section.heading;
      sectionNavItems.push({ id: `section-${section.field}`, label });
    }
  }
  if (isTechnicalRule && overviewFields.length) sectionNavItems.push({ id: "section-overview", label: "Overview" });
  if (rmfParentSteps.length) sectionNavItems.push({ id: "section-rmf-step", label: "RMF step" });
  if (programLevels.length) sectionNavItems.push({ id: "section-program-applicability", label: "CMMC levels" });
  if (document.catalog_id === "fips-199") sectionNavItems.push({ id: "section-baseline-guidance", label: "Review baseline choices" });
  for (const contextRecord of fedrampContextRecords) {
    sectionNavItems.push({ id: `section-fedramp-context-${contextRecord.metadata.item_id}`, label: "FedRAMP 2026 parameters and guidance" });
  }
  if (showChildInventory && additionalLevelThree) sectionNavItems.push({ id: "section-children", label: childHeading });
  for (const entry of selectionSections) sectionNavItems.push({ id: `section-selection-${entry.relationship_type}`, label: entry.heading });
  if (showChildInventory && !additionalLevelThree) sectionNavItems.push({ id: "section-children", label: childHeading });
  if (visibleConnectionGroups.length) sectionNavItems.push({ id: "section-related-records", label: "Related records" });

  const benchmarkTitle = String(node.metadata?.benchmark_title || "");
  const deferPublicationFacts = isTechnicalRule && Boolean(benchmarkTitle);
  // Every generic-catalog record carries a `benchmark_status_date` stamped at
  // fetch time, but it is only a genuine publisher status date for the record
  // types whose contract actually declares it (real STIG/SRG benchmarks and
  // findings). Showing it elsewhere presented an ingestion timestamp as a
  // publisher-declared date on records the publisher never dated.
  const showsBenchmarkFacts = presentation.metadata_facts.includes("benchmark_status_date");
  const publicationLabel = String(benchmarkTitle || node.metadata?.benchmark_short_title || sourcePublicationName);
  const benchmarkParent = [...displayPath].reverse().find((entry) => entry.node_type === "benchmark" && bundle.runtime.getNode(entry.id));
  const benchmarkEdition = String(node.metadata?.benchmark_version || "");
  const currentBenchmark = history?.current_family ? {
    catalog: document.catalog_id, family: history.current_family, edition: history.current_version, browseAll: "true",
  } : null;
  const publicationScope = {
    catalog: document.catalog_id,
    ...(benchmarkTitle && family ? { family, edition: benchmarkEdition } : {}),
  };
  const benchmarkRules = stigBenchmarkFamily
    ? { catalog: document.catalog_id, family: stigBenchmarkFamily, edition: benchmarkEdition, browseAll: "true" }
    : null;
  const publicationDestination = benchmarkParent
    ? { view: "library-detail" as const, patch: { node: benchmarkParent.id } }
    : { view: "catalog-detail" as const, patch: publicationScope };
  const actions = recordActionPolicy({
    catalogId: document.catalog_id, pageRole: presentation.page_role, hasItemId: Boolean(itemId),
    comparableEdgeCount: edges.filter((edge: any) => isComparisonCapableEdge(edge, bundle.runtime.getNode(edge.source_node_id), bundle.runtime.getNode(edge.target_node_id))).length,
    structuralChildCount: structuralChildren.length,
    connectionCount: connectionGroups.reduce((total, group) => total + group.items.length, 0)
      + selectionSections.reduce((total: number, entry: { items: unknown[] }) => total + entry.items.length, 0),
  });
  const atlasDestination = { view: "atlas-map" as const, patch: { node: node.id } };
  const canonicalRecordUrl = () => `${window.location.origin}${window.location.pathname}${serializeHashUrl(
    normalizeViewState("library-detail", { view: "library-detail", node: document.id }),
  )}`;
  // Some catalogs (NIST SP 800-171 Rev. 2) publish a requirement with no short
  // title of its own — the "title" field is just the item number repeated. A
  // bare list of "3.1.1, 3.1.2, ..." tells a practitioner nothing, so a
  // selection list adds a snippet of the record's own description when it has
  // no distinct title. This never touches the identity shown on that record's
  // own page — only how it reads as a link in this list.
  const selectionItemLabel = (target: any) => {
    const title = recordDisplayTitle(target);
    const itemId = String(target?.metadata?.item_id || "");
    if (title !== itemId) return itemId && !title.includes(itemId) ? `${itemId}: ${title}` : title;
    const description = String(target?.metadata?.description || "").trim();
    if (!description) return title;
    const snippet = description.length > 100 ? `${description.slice(0, 97).trimEnd()}…` : description;
    return `${title}: ${snippet}`;
  };
  const childInventory = showChildInventory ? <section className="record-child-inventory" data-record-section="child-inventory" id="section-children">
    <div className="section-header"><div><h2>{childHeading}</h2>
      {additionalLevelThree ? <p>Selected from SP 800-172 (February 2021).</p>
        : cmmcLevel === "LEVEL-1" ? <p>The 15 safeguards in FAR 52.204-21(b)(1).</p>
        : null}
    </div><Badge tone="info">{structuralChildren.length}</Badge></div>
    <ul>{structuralChildren.slice(0, 25).map((child: any) => <li key={child.id}>
      <AppLink onNavigate={onNavigate} patch={{ node: child.id }} view="library-detail">{cmmcLevel ? selectionItemLabel(child) : recordDisplayTitle(child)}</AppLink>
    </li>)}</ul>
    {structuralChildren.length > 25 ? <p className="record-connections-overflow">{structuralChildren.length - 25} more in Atlas</p> : null}
  </section> : null;

  return (
    <section
      className="detail-page record-template ca-record-page"
      data-dod-capability={isDoDCapability || undefined}
      data-page-role={presentation.page_role}
      data-record-commit={recordCommitToken(bundle.runtime)}
      data-record-content={state.node}
      data-record-context-ready={bundle.recordContextReady ? "true" : "false"}
      data-template="E"
    >
      <CanonicalBreadcrumb
        bundle={bundle}
        nodeId={node.id}
        onNavigate={onNavigate}
        publication={catalog ? publicationDestination : undefined}
        recordLabel={recordHeading}
        currentLabelHidden
      />
      <div className="record-template-grid ca-record-layout">
        <header className={`record-title-block${identityPresentation.stableIdIsGenerated ? " record-title-block--generated" : ""}`}
          data-route-primary-header="true" data-route-primary-copy="true">
          <div className="ca-record-heading">
            <h1><AcronymText>{recordHeading}</AcronymText></h1>
            {publishedName && !isDoDCapability && document.catalog_id !== "nist-critical-software" ? <p className="record-official-name"><AcronymText>{publishedName}</AcronymText></p> : null}
            {identityPresentation.stableIdIsGenerated ? <p className="record-identity-context"><AcronymText>{identityPresentation.context}</AcronymText></p> : null}
            {retainedDisaEdition ? <p className="record-publication-status" data-retained-edition>
              <Badge tone="warning">Historical{benchmarkEdition ? ` · ${benchmarkEdition}` : ""}</Badge>{" "}
              {history?.kind === "sunset_package" ? "DISA marked this package Sunset."
                : history?.kind === "earlier_rule" ? "The current benchmark omits this ID."
                : history?.kind === "listed_package" ? "DISA lists the package. This copy comes from a previous import."
                : "This benchmark is outside the current DISA library."}{" "}
              {currentBenchmark ? <AppLink onNavigate={onNavigate} patch={currentBenchmark} view="catalog-detail">
                Browse {history.current_version || "the current benchmark"}
              </AppLink> : null}
            </p> : null}
            {fromDraftWorkbooks ? <p className="record-publication-status">
              <Badge tone="warning">Draft NIST workbooks</Badge>
            </p> : null}
            {edition ? <p className="record-publication-status" data-edition-status={source?.lifecycle_status}>
              <Badge tone="warning">{edition}</Badge>
              {lifecycleStatus === "active" && source?.metadata?.transition_note ? ` ${source.metadata.transition_note}` : null}
            </p> : !retainedDisaEdition && lifecycleStatus !== "active" ? <p className="record-publication-status" data-record-lifecycle={lifecycleStatus}>
              <Badge tone="warning">{displayNameFor("lifecycle_status", lifecycleStatus)}</Badge>
            </p> : null}
          </div>

          <RecordTitleActions getUrl={canonicalRecordUrl} key={document.id}
            primary={<>
              {officialSource.url ? <ButtonLink className="normal-case font-medium tracking-normal" href={officialSource.url} rel="noopener noreferrer" target="_blank" variant="primary">
                {claimOrigin === "atlas_editorial" ? "View Atlas source" : officialSourceActionLabel(officialSource)}
              </ButtonLink> : null}
              {benchmarkRules ? <AppLink onNavigate={onNavigate} patch={benchmarkRules} variant="secondary" view="catalog-detail">Search benchmark rules</AppLink> : null}
              {actions.atlas.header && (benchmarkRules || !officialSource.url) ? <AppLink className="normal-case font-medium tracking-normal" onNavigate={onNavigate} variant="secondary" {...atlasDestination}>See connections</AppLink> : null}
            </>}
            secondary={(!benchmarkRules && actions.atlas.header) || actions.compare || actions.templateFramework ? <>
              {!benchmarkRules && officialSource.url && actions.atlas.header ? <AppLink onNavigate={onNavigate} variant="secondary" {...atlasDestination}>See connections</AppLink> : null}
              {actions.compare ? <AppLink onNavigate={onNavigate} patch={{ crosswalk: "relationships", intent: "item-mapping", items: document.item_id, source: document.catalog_id }} variant="secondary" view="matrix">Compare this record</AppLink> : null}
              {actions.templateFramework ? <AppLink onNavigate={onNavigate} patch={{ framework: actions.templateFramework }} variant="secondary" view="templates">Choose a template</AppLink> : null}
            </> : null}
          />
        </header>

        <article className="record-template-main">
          <RecordSectionNavigation items={sectionNavItems} />
          {props.contextUnavailable ? (
            <section className="notice" data-record-context-error role="status">
              <p>Some supporting information did not load. This record is still available.</p>
              <Button onClick={props.onRetryContext} type="button" variant="secondary">Try loading again</Button>
            </section>
          ) : null}
          {document.catalog_id === "disa-cci" ? (
            <section className="record-context-note" aria-labelledby="cci-context-heading">
              <h2 id="cci-context-heading">Start here</h2>
              <p>CCI records deliberately publish a concise requirement, not an implementation procedure. Read the official requirement below, then use its evidence-backed related records to find the applicable STIG, SRG, or control material.</p>
            </section>
          ) : null}

          {source && claimOrigin !== "publisher_normalized" ? <p className="support-meta" data-record-source-identity>{sourceIdentityLabel} · {sourcePublicationName}</p> : null}
          {!source ? <section className="notice" data-record-source-error role="alert">
            <h2>Source identity unavailable</h2><p>Can't confirm which publisher this came from, so it isn't shown as official yet.</p>
          </section> : missingSourceFields.length ? <section className="notice" data-record-source-error role="alert">
            <h2>Unable to load published text</h2><p>The published text for this record did not load.</p>
          </section> : <RecordPublishedText claimOrigin={claimOrigin} metadata={sourceMetadata} onNavigate={onNavigate} sections={presentation.sections} hasRecord={id => Boolean(bundle.runtime.getNode(id))} />}
          {!missingSourceFields.length && !hasPublishedSectionContent ? <section className="record-source-absence" data-record-section="publisher-absence">
            <p>No separate description is available for this {sentenceCaseKind(kind)}.</p>
          </section> : null}
          {rmfParentSteps.length ? <section data-record-section="rmf-step" id="section-rmf-step">
            <h2>RMF step</h2><p>This task belongs to {rmfParentSteps.map((step: any) => <AppLink key={step.id} view="library-detail" patch={{ node: step.id }} onNavigate={onNavigate}>{recordDisplayTitle(step)}</AppLink>)}.</p>
          </section> : null}
          {programLevels.length ? <section data-record-section="program-applicability" id="section-program-applicability">
            <h2>CMMC levels</h2><p>CMMC uses this requirement in these levels.</p>
            <ul>{programLevels.map((level: any) => <li key={level.id}><AppLink view="library-detail" patch={{ node: level.id }} onNavigate={onNavigate}>{recordDisplayTitle(level)}</AppLink></li>)}</ul>
          </section> : null}
          {document.catalog_id === "fips-199" ? <section data-record-section="baseline-guidance" id="section-baseline-guidance">
            <h2>Review baseline choices</h2>
            <AppLink view="catalog-detail" patch={{ catalog: "nist-800-53b" }} onNavigate={onNavigate}>SP 800-53B security and privacy baselines</AppLink>
          </section> : null}
          {fedrampContextRecords.map((contextRecord: any) => (
            <section className="record-fedramp-context" data-record-section="fedramp-context" id={`section-fedramp-context-${contextRecord.metadata.item_id}`} key={contextRecord.id}>
              <h2>FedRAMP 2026 parameters and guidance</h2>
              <p>FedRAMP publishes these class requirements, parameters and guidance for this control.</p>
              <SourceSectionContent kind="control_parameters" presentation={contextRecord.metadata?.source_text_presentation?.description} value={contextRecord.metadata?.description || ""} />
              {contextRecord.metadata?.fedramp_scope ? <SourceSectionContent kind="fedramp_scope" value={contextRecord.metadata.fedramp_scope} repeatedIntroduction={contextRecord.metadata.description || ""} /> : null}
              <p><AppLink view="sources" patch={{ source: contextRecord.publication_source_id || contextRecord.source_id }} onNavigate={onNavigate}>FedRAMP source</AppLink>{` · ${contextRecord.metadata.item_id}`}</p>
            </section>
          ))}
          {presentation.metadata_facts.length && !isTechnicalRule ? <RecordNativeFacts fields={presentation.metadata_facts} metadata={sourceMetadata} title="Published facts" /> : null}
          {structuralTrace.length > 1 ? <section className="record-hierarchy" data-record-section="publisher-hierarchy">
            <h2>Where this fits</h2><ol>{structuralTrace.map((entry) => <li key={entry.id}>{entry.label}</li>)}</ol>
          </section> : null}
          {additionalLevelThree ? childInventory : null}
          {selectionSections.map((entry: { relationship_type: string; heading: string; note: string; items: any[] }) => <section className="record-child-inventory record-selection" data-record-section="selection" data-selection-type={entry.relationship_type} id={`section-selection-${entry.relationship_type}`} key={entry.relationship_type}>
            <div className="section-header"><div><h2>{entry.heading}</h2><p>{entry.note}</p></div>
              <Badge tone="info">{entry.items.length}</Badge>
            </div>
            <ul>{entry.items.map((target: any) => <li key={target.id}>
              <AppLink onNavigate={onNavigate} patch={{ node: target.id }} view="library-detail">{selectionItemLabel(target)}</AppLink>
            </li>)}</ul>
          </section>)}
          {!additionalLevelThree ? childInventory : null}
          {bundle.recordContextReady === false || (bundle.recordContextReady === undefined && bundle.sourcesReady === false) ? (
            <section className="record-connections" data-record-section="related-records" id="section-related-records">
              <h2>Connections</h2>
              <p role="status">{props.contextUnavailable ? "The source information for related records did not load." : "Loading source information for related records."}</p>
            </section>
          ) : visibleConnectionGroups.length > 0 ? (
            <section className="record-connections record-connections--related" data-record-return-id={node.id} data-record-section="related-records" id="section-related-records" key={node.id} ref={restoreRelatedRecord}>
              <div className="section-header"><div><h2>Related records</h2><p>Formal published links to other publications.</p></div><Badge tone="info">{visibleConnectionCount}</Badge></div>
              <div className="record-connection-groups">
                {visibleConnectionGroups.map((group) => {
                  const sampleLimit = group.treatment === RELATIONSHIP_TREATMENTS.SUMMARIZE ? 3 : RECORD_GROUP_SAMPLE;
                  const sample = document.catalog_id !== "disa-cci" ? group.items.slice(0, sampleLimit) : group.items;
                  const overflow = group.items.length - sample.length;
                  const groupTitle = `${group.label} · ${displayNameFor("relationship_type", group.relationshipType)} · ${group.items.length}`;
                  const content = (
                    <section data-relationship-treatment={group.treatment} key={`${group.catalogId}:${group.relationshipType}`}>
                      <h3>{groupTitle}</h3>
                      <ul>{sample.map((item) => {
                        const relatedIdentity = runtimeRecordIdentityFor(bundle, item.nodeId);
                        const sourceEvidence = item.sourceRefs.map((reference) => {
                          const sourceRecord = reference.sourceId ? bundle.runtime.getSource(reference.sourceId) : null;
                          return {
                            evidenceQuality: reference.evidenceQuality ? displayNameFor("evidence_quality", reference.evidenceQuality) : "",
                            locator: humanReadableEvidenceLocator(reference.locator),
                            source: reference.sourceName || sourceRecord?.display_name || sourceRecord?.name || "",
                            version: reference.sourceVersion || sourceRecord?.version || "",
                          };
                        }).filter((reference) => reference.source);
                        const sourceNames = [...new Set(sourceEvidence.map((reference) => reference.source))];
                        return <li data-record-connection-id={item.edgeId} key={item.edgeId}>
                          <AppLink aria-label={relatedIdentity.stableIdIsGenerated ? `Open ${relatedIdentity.accessibleName}` : undefined}
                            onClick={(event) => {
                              if (shouldInterceptAppLink(event)) rememberRelatedRecord(event.currentTarget, item.edgeId);
                            }}
                            onNavigate={onNavigate} patch={{ node: item.nodeId }} view="library-detail">
                            <strong>{relatedIdentity.stableIdIsGenerated ? relatedIdentity.primary : item.itemId}</strong>
                            {relatedIdentity.stableIdIsGenerated && relatedIdentity.context ? ` — ${relatedIdentity.context}`
                              : item.title !== item.itemId ? ` — ${item.title}` : ""}
                          </AppLink>
                          <span className="relationship-meta"><strong>Published connection</strong>{` · ${formatRelationshipLabel({ relationship_type: item.relationshipType })}`}</span>
                          {sourceNames.length ? <span className="relationship-citation"><strong>Source</strong>{` · ${sourceNames.join(" · ")}`}</span> : null}
                          <details className="mapping-row-details relationship-source-evidence">
                            <summary aria-label={`Source evidence for ${relatedIdentity.primary}`}>Source evidence</summary>
                            <dl className="relationship-source-facts">
                              <div><dt>How the connection was established</dt><dd>{displayNameFor("provenance_class", item.provenanceClass)}</dd></div>
                              {sourceEvidence.map((reference, referenceIndex) => <Fragment key={`${item.edgeId}:${reference.source}:${referenceIndex}`}>
                                <div><dt>Source record</dt><dd>{reference.source}</dd></div>
                                {reference.version ? <div><dt>Source version</dt><dd>{reference.version}</dd></div> : null}
                                {reference.locator ? <div><dt>Locator</dt><dd>{reference.locator}</dd></div> : null}
                                {reference.evidenceQuality ? <div><dt>Evidence quality</dt><dd>{reference.evidenceQuality}</dd></div> : null}
                              </Fragment>)}
                            </dl>
                          </details>
                        </li>;
                      })}</ul>
                      {overflow > 0 ? <p className="record-connections-overflow">{overflow} more in Atlas</p> : null}
                    </section>
                  );
                  return group.treatment === RELATIONSHIP_TREATMENTS.COLLAPSE ? <details className="record-relationship-disclosure" data-record-connection-group={`${group.catalogId}:${group.relationshipType}`} key={`${group.catalogId}:${group.relationshipType}`}>
                    <summary>{groupTitle}</summary>{content}
                  </details> : content;
                })}
              </div>
              {governedConnectionGroups.some((group) => group.treatment === RELATIONSHIP_TREATMENTS.ATLAS_ONLY) ? <p className="support-meta">Additional valid connections are available in Atlas.</p> : null}
            </section>
          ) : null}
        </article>

        <aside
          className="record-template-sidebar"
          data-displayed-trace={displayedTrace.map((entry) => entry.id).join(">")}
          ref={sidebarRef}
        >
          {isTechnicalRule && overviewFields.length ? <div id="section-overview"><RecordNativeFacts fields={overviewFields} metadata={sourceMetadata} title="Overview" /></div> : null}
          {/* Explicit tab stops keep links in the disclosure order in WebKit, which can skip ordinary anchors. */}
          <RecordRailSection expandedOnDesktop icon={<IconBook2 size={20} />} id="in-this-publication" key={`${node.id}:publication`} title="In this publication">
            <p className="record-rail-publication-name">{catalog ? publicationLabel : sourcePublicationName}</p>
            <dl className="record-source-detail-facts">
              {showsBenchmarkFacts && node.metadata?.benchmark_version
                ? <div><dt>Version</dt><dd>{node.metadata.benchmark_version}</dd></div>
                : source?.version ? <div><dt>Version</dt><dd>{source.version}</dd></div> : null}
              <div><dt>Status</dt><dd>{retainedDisaEdition ? "Historical" : sourceLifecycleDisplayName(source?.lifecycle_status)}</dd></div>
            </dl>
            {catalog ? (
              <ul className="record-rail-nav-list">
                {benchmarkParent ? <li><AppLink tabIndex={0} onNavigate={onNavigate} {...publicationDestination}>View publication</AppLink></li> : null}
                {benchmarkRules ? null : <li><AppLink tabIndex={0} onNavigate={onNavigate} patch={{ ...publicationScope, browseAll: "true" }} view="catalog-detail">Browse all {catalogProfile.recordLabel || "records"}</AppLink></li>}
              </ul>
            ) : null}
          </RecordRailSection>
          <RecordRailSection icon={<IconInfoCircle size={20} />} id="about-this-record" key={`${node.id}:about`} title="About this record">
            <dl className="record-source-facts">
              <div><dt>Record type</dt><dd>{kind}</dd></div>
              {publisherName ? <div><dt>Publisher</dt><dd>{publisherName}</dd></div> : null}
              {benchmarkRules && node.metadata?.publisher_item_id ? <div><dt>Benchmark ID</dt><dd>{node.metadata.publisher_item_id}</dd></div> : null}
              {showsBenchmarkFacts && !deferPublicationFacts && node.metadata?.benchmark_status_date ? <div><dt>Benchmark date</dt><dd>{formatSourceDate(node.metadata.benchmark_status_date)}</dd></div> : null}
              {!deferPublicationFacts ? <div><dt>Publication</dt><dd>{sourcePublicationName}</dd></div> : null}
              <div><dt>{sourceFreshness.label}</dt><dd>{sourceFreshness.dateTime ? <time dateTime={sourceFreshness.dateTime}>{sourceFreshness.value}</time> : sourceFreshness.value}</dd></div>
              {fromDraftWorkbooks ? <DraftWorkbookSources fragments={node.metadata?.source_fragments ?? []} runtime={bundle.runtime} /> : null}
            </dl>
            {deferPublicationFacts ? (
              <details className="ca-tag-explanations ca-record-source-details" key={`${node.id}:source-details`} data-record-source-details>
                <summary>View source details</summary>
                <dl className="record-source-detail-facts">
                  {node.metadata?.benchmark_status_date ? <div><dt>Benchmark date</dt><dd>{formatSourceDate(node.metadata.benchmark_status_date)}</dd></div> : null}
                  <div><dt>Publication</dt><dd>{sourcePublicationName}</dd></div>
                  {history?.checked_on ? <div><dt>DISA inventory checked</dt><dd>{formatSourceDate(history.checked_on)}</dd></div> : null}
                  {history?.filename ? <div><dt>DISA package</dt><dd>{history.filename} · {history.publisher_id}</dd></div> : null}
                </dl>
                {source?.id ? <AppLink tabIndex={0} className="ca-record-source-details__link" onNavigate={onNavigate} patch={{ source: source.id }} view="sources">Open source record</AppLink> : null}
              </details>
            ) : source?.id ? <AppLink tabIndex={0} onNavigate={onNavigate} patch={{ source: source.id }} view="sources">View source details</AppLink> : null}
          </RecordRailSection>
          {exploreRelatedItems.length || extractOrderedRecordDiscoveryTags(governedTaxonomyTags).length ? (
            <RecordRailSection icon={<IconCompass size={20} />} id="explore-related" key={`${node.id}:explore`} title="Explore related">
              <TaxonomyContext onNavigate={onNavigate} tags={governedTaxonomyTags} />
              {exploreRelatedItems.length ? <ul className="record-rail-nav-list">{exploreRelatedItems.map((item) => <li key={item.key}>
                {item.href ? <RecordJumpButton targetId={item.href.slice(1)}>{item.label}</RecordJumpButton>
                  : <AppLink tabIndex={0} onNavigate={onNavigate} patch={item.patch} view="search">{item.label}</AppLink>}
              </li>)}</ul> : null}
            </RecordRailSection>
          ) : null}
          {actions.atlas.rail ? <AppLink tabIndex={0} className="ca-record-rail-link" onNavigate={onNavigate} {...atlasDestination}>View in Atlas</AppLink> : null}
          <ContextualCommonsModule bundle={bundle} contextId={node.id} contextType={isTechnicalRule ? "stig" : "control"} onNavigate={onNavigate} />
          <a tabIndex={0} className="ca-record-rail-link ca-record-report" href="https://github.com/rambulls/control-atlas/issues/new?template=report-broken-link.yml" rel="noopener noreferrer" target="_blank">
            Report an issue <IconExternalLink aria-hidden="true" size={15} />
          </a>
        </aside>
      </div>
    </section>
  );
}

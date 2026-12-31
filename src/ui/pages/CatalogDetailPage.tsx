import { PulsePointerLink } from "../components/PulsePointerLink";
import { ContextualCommonsModule, contextualCommonsMatches } from "../components/ContextualCommonsModule";
import { IconArrowLeft, IconSearch } from "@tabler/icons-react";
import { useLayoutEffect, useMemo, useState } from "react";
import { editionLabel, isBrowsableRecord, isRetainedDisaEntry, recordStatusSummary } from "../../shared/record-acceptance.mjs";
import "../../../styles/publication-trust.css";

import { Button } from "../components/lsm/Button";
import { AppLink } from "../components/AppLink";
import { displayNameFor } from "../../app/display-names.mjs";
import { practitionerGuides } from "../../app/learn-content.mjs";
import {
  paginateCatalogRecords,
  catalogRecordPreview,
  publicationSourceForCatalog,
} from "../lib/catalogInventory";
import { catalogDisplayNameFor, catalogProfileFor } from "../lib/catalogProfiles";
import { PageHeader, WorkbenchControlSurface } from "../lib/pagePrimitives";
import { recordIdentityPresentationFor, recordLinkLabel } from "../lib/recordTitle";
import { recordSearchPatch } from "../lib/searchDestinations.mjs";
import { taxonomyTagsForRecord } from "../../shared/record-taxonomy.mjs";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import type { ViewState } from "../lib/viewState";
import { datasetCheckedThroughFor, formatPublicationDate, publicationTrustFor } from "../lib/publicationIdentity";
import { publicationIdentityFor } from "../lib/sourceRegister";
import { PublicationOverview } from "../components/PublicationOverview";
import { inlineLabel } from "../lib/publicationActions";
import { journeyById } from "../lib/atlasJourneys";

const PAGE_SIZE = 100;
const RMF_STEP_ORDER = new Map(journeyById.get("rmf")?.steps?.items.map((step, index) => [step.nodeId, index]));

type CatalogState = Extract<ViewState, { view: "catalog-detail" }>;

function stigProductSearchText(value: string) {
  return value
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\brhel\b/g, "red hat enterprise linux")
    .replace(/ (?:stig|security technical implementation guide)$/, "");
}

export function CatalogDetailPage(props: {
  bundle: RuntimeBundle;
  state: CatalogState;
  onNavigate: (view: ViewState["view"], patch?: Partial<ViewState>) => void;
  onOpenNode: (nodeId: string) => void;
}) {
  const { bundle, state, onNavigate, onOpenNode } = props;
  const [queryDraft, setQueryDraft] = useState(state.query);
  const [submittedQuery, setSubmittedQuery] = useState<string | null>(null);
  const [recordsLayoutSettled, setRecordsLayoutSettled] = useState(bundle.catalogRecordsReady !== false);
  useLayoutEffect(() => {
    if (bundle.catalogRecordsReady === false) {
      setRecordsLayoutSettled(false);
      return;
    }
    let settledFrame = 0;
    const frame = requestAnimationFrame(() => {
      settledFrame = requestAnimationFrame(() => setRecordsLayoutSettled(true));
    });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(settledFrame); };
  }, [bundle.catalogRecordsReady]);
  const awaitingQuery = submittedQuery !== null && submittedQuery !== state.query;
  useLayoutEffect(() => {
    setQueryDraft(state.query);
    setSubmittedQuery(null);
  }, [state.query, state.family, state.edition]);
  const catalogs =
    bundle.catalogSummaries?.length
      ? bundle.catalogSummaries
      : bundle.runtime.getCatalogs();
  const catalog = catalogs.find((entry: any) => entry.id === state.catalog);

  if (!state.catalog) {
    return (
      <CatalogInventory
        bundle={bundle}
        catalogs={catalogs}
        onNavigate={onNavigate}
        state={state}
      />
    );
  }

  if (!catalog) {
    return (
      <section className="notice">
        <h1>Publication not found</h1>
        <p>This publication is not available in the current public data set.</p>
        <AppLink onNavigate={onNavigate} variant="primary" view="search">
          Back to Library
        </AppLink>
      </section>
    );
  }

  const profile = catalogProfileFor(catalog.id, catalog.name);
  const source = publicationSourceForCatalog(bundle.runtime, catalog.id)
    || (catalog.source_id ? bundle.runtime.getSource(catalog.source_id) : null);
  const catalogName = catalogDisplayNameFor(catalog.id, catalog.name);
  const identityIndexEntry = publicationIdentityFor(source?.id || catalog.source_id || "");
  const trust = publicationTrustFor({
    source: source || { id: catalog.source_id || catalog.id, name: catalogName },
    catalogId: catalog.id,
    review: catalog.source_review,
    counts: identityIndexEntry?.catalog_counts,
    datasetCheckedThrough: datasetCheckedThroughFor(bundle.runtime.dataset?.sources || []),
  });
  const publicationTitle = catalog.id === "nist-zt" ? "NIST zero trust architecture and implementations" : trust.practitionerName;
  const publisherName = trust.publisher;
  // CMMC is tagged as both a framework and a program, so the hero showed two
  // chips both reading "CMMC". The dimension glyph does not rescue a duplicate
  // label; keep the first of each visible label.
  const catalogAtlasTagIds: string[] = Array.from(
    taxonomyTagsForRecord({ catalog_id: catalog.id })
      .filter((t: { kind?: string }) => ["organization", "framework", "program"].includes(t.kind ?? ""))
      .reduce((byLabel: Map<string, string>, tag: { id: string; label?: string }) => {
        const key = String(tag.label || tag.id).trim().toLowerCase();
        if (!byLabel.has(key)) byLabel.set(key, tag.id);
        return byLabel;
      }, new Map<string, string>())
      .values(),
  );
  const tierLabel = String(catalog.tier_label || "section").trim();
  const tierLabelPlural = String(
    catalog.tier_label_plural || `${tierLabel}s`,
  ).trim();
  const tierLabelHeading = `${tierLabel.charAt(0).toUpperCase()}${tierLabel.slice(1)}`;
  const records = bundle.runtime
    .getNodes({ catalog_id: catalog.id })
    .filter(isBrowsableRecord);
  const publishedGroups = bundle.catalogPublishedGroups || [];
  const isStig = catalog.id === "disa-stig";
  const isBenchmarkCatalog = isStig || catalog.id === "disa-srg";
  const benchmark = isBenchmarkCatalog ? publishedGroups.find((group) => group.name === state.family) : undefined;
  const releases = benchmark?.editions || [];
  const unrecordedCount = benchmark
    ? benchmark.record_count - releases.reduce((total, edition) => total + edition.record_count, 0)
    : 0;
  const release = state.edition
    ? releases.find((edition) => edition.version === state.edition)
    : releases[0];
  const unknownRelease = state.edition === "unrecorded" && unrecordedCount > 0;
  const unavailableRelease = Boolean(benchmark && state.edition && !release && !unknownRelease);
  const includeHistory = isBenchmarkCatalog && state.disaHistory === "true";
  const countForRelease = (item: typeof releases[number]) =>
    item.record_count - (includeHistory ? 0 : item.historical_count || 0);
  const scopeFacts = release
    ? [
        release.version,
        release.date ? formatPublicationDate(release.date) : "",
        `${countForRelease(release).toLocaleString()} ${release.retained ? "retained " : ""}${inlineLabel(profile.recordLabel)}`,
        release.sunset ? "DISA Sunset package" : release.retained ? "Historical edition" : "",
      ].filter(Boolean).join(" · ")
    : unknownRelease
      ? `Release not recorded · ${unrecordedCount.toLocaleString()} ${inlineLabel(profile.recordLabel)}`
      : "";
  const families = [
    ...new Set(
      publishedGroups.length
        ? publishedGroups.map((group) => group.name)
        : records.map((record: any) => record.metadata?.family).filter(Boolean),
    ),
  ].sort() as string[];
  const query = state.query.trim().toLowerCase();
  const inSelectedRelease = (record: any) => {
    if (!benchmark) return true;
    if (unavailableRelease) return false;
    if (!release?.retained && !includeHistory && !unknownRelease && isRetainedDisaEntry(record)) return false;
    const version = String(record.metadata?.benchmark_version || "").trim();
    return unknownRelease ? !version : !release || version === release.version;
  };
  const matchingRecords = records.filter(
    (record: any) =>
      (!state.family || record.metadata?.family === state.family) &&
      inSelectedRelease(record) &&
      (!query ||
        [
          record.metadata?.item_id,
          record.metadata?.rule_id,
          record.metadata?.stig_id,
          record.metadata?.vuln_id,
          record.metadata?.title,
          record.metadata?.family,
          record.description || record.metadata?.description,
          record.metadata?.procedure_text,
          ...(record.metadata?.participation?.participants || []).map((entry: { name: string }) => entry.name),
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(query))),
  );
  if (catalog.id === "nist-800-37") {
    matchingRecords.sort((left: any, right: any) =>
      (RMF_STEP_ORDER.get(left.id) ?? Infinity) - (RMF_STEP_ORDER.get(right.id) ?? Infinity),
    );
  } else if (catalog.id === "nist-800-171-rev2") {
    matchingRecords.sort((left: any, right: any) =>
      String(left.metadata?.item_id || left.id).localeCompare(String(right.metadata?.item_id || right.id), undefined, { numeric: true }),
    );
  }
  const tierGroups = publishedGroups.length
    ? publishedGroups.map((group) => ({
        name: group.name,
        count: group.editions?.[0] ? countForRelease(group.editions[0]) : group.record_count,
        release: group.editions?.[0],
      }))
    : families.map((name) => ({
        name,
        count: records.filter(
          (record: any) => record.metadata?.family === name,
        ).length,
        release: undefined,
      }));
  const tierQuery = isStig ? stigProductSearchText(query) : query;
  const matchedTierGroups = tierQuery && !state.family
    ? tierGroups.filter((group) => {
        const name = isStig ? stigProductSearchText(group.name) : group.name.toLowerCase();
        return name.includes(tierQuery) || group.name.toLowerCase().includes(query);
      })
    : tierGroups;
  const historicalBenchmarks = isBenchmarkCatalog ? matchedTierGroups.filter(group => group.release?.retained).length : 0;
  const filteredTierGroups = isBenchmarkCatalog && !includeHistory
    ? matchedTierGroups.filter(group => !group.release?.retained) : matchedTierGroups;
  const showTierBrowser =
    families.length > 1 &&
    !state.family &&
    (publishedGroups.length > 0 || (state.browseAll !== "true" && !query));
  const stigBenchmarks = isStig && showTierBrowser;
  const historicalCount = showTierBrowser ? historicalBenchmarks : release?.historical_count || 0;
  const listingTitle = isStig
    ? (stigBenchmarks ? "STIG benchmarks" : "STIG rules")
    : profile.recordLabel;
  const requestedPage = Number.parseInt(state.page || "1", 10);
  const page = paginateCatalogRecords(
    matchingRecords,
    requestedPage,
    PAGE_SIZE,
  );
  const pageCount = page.pageCount;
  const pageIsValid = page.valid;
  const pageRecords = page.records;

  const update = (patch: Partial<CatalogState>) =>
    onNavigate("catalog-detail", { ...state, ...patch });

  const originatingGuide = state.fromGuide
    ? practitionerGuides.find((guide) =>
        guide.id === state.fromGuide &&
        guide.nextAction.view === "catalog-detail" &&
        guide.nextAction.patch.catalog === state.catalog,
      )
    : undefined;

  return (
    <section className="catalog-detail-page" data-records-loading={!recordsLayoutSettled ? "true" : undefined} data-visual-identity="publisher-research-library">
      {benchmark ? <AppLink
        className="back-link"
        onNavigate={onNavigate}
        patch={{ catalog: catalog.id, query: state.benchmarkQuery, fromGuide: state.fromGuide, disaHistory: includeHistory || releases[0]?.retained ? "true" : "" } as Partial<ViewState>}
        view="catalog-detail"
      >
        <IconArrowLeft aria-hidden="true" size={17} /> Back to {tierLabelPlural}
      </AppLink> : <AppLink
        className="back-link"
        onNavigate={onNavigate}
        view="search"
      >
        <IconArrowLeft aria-hidden="true" size={17} /> Back to Library
      </AppLink>}
      {originatingGuide ? (
        <AppLink
          className="back-link publication-guide-return"
          onNavigate={onNavigate}
          patch={{ pattern: originatingGuide.id }}
          view="patterns"
        >
          Back to {originatingGuide.title}
        </AppLink>
      ) : null}

      <PublicationOverview
        key={benchmark?.name || catalog.id}
        bundle={bundle}
        catalog={catalog}
        catalogAtlasTagIds={catalogAtlasTagIds}
        onNavigate={onNavigate}
        records={records}
        recordLabel={profile.recordLabel}
        scopeFacts={scopeFacts}
        scopeName={benchmark?.name || (isBenchmarkCatalog && state.family && bundle.catalogRecordsReady === false ? "Loading benchmark…" : undefined)}
        tierCount={families.length}
        tierLabelPlural={tierLabelPlural}
        trust={trust}
      />

      <PulsePointerLink index={bundle.pulsePointers} scope={{ catalog: catalog.id, family: benchmark?.name, edition: release?.version }} label="This posting in Pulse" onNavigate={onNavigate} />
      <div className={contextualCommonsMatches({ bundle, contextType: isStig ? "stig" : "catalog", contextId: catalog.id }).length
        ? "catalog-reading-layout grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(220px,280px)]"
        : "catalog-reading-layout"}>
      <section aria-labelledby="catalog-records-title" className="catalog-records">
        <div className="catalog-records-heading">
          <div>
            <h2 id="catalog-records-title" tabIndex={-1}>
              {listingTitle}
            </h2>
            {bundle.catalogRecordsReady !== false ? <p aria-live="polite">
              {showTierBrowser
                ? `${filteredTierGroups.length.toLocaleString()} ${filteredTierGroups.length === 1 ? tierLabel : tierLabelPlural}`
                : benchmark
                  ? `${matchingRecords.length.toLocaleString()} ${matchingRecords.length === 1 ? "match" : "matches"}`
                  : `${matchingRecords.length.toLocaleString()} matching ${matchingRecords.length === 1 ? "record" : "records"}`}
            </p> : null}
          </div>
          {historicalCount > 0 || (showTierBrowser && includeHistory) ? (
            <label className="catalog-history-choice">
              <input type="checkbox" checked={includeHistory}
                onChange={(event) => update({ disaHistory: event.target.checked ? "true" : "", page: "" })} />
              Include historical {showTierBrowser ? "benchmarks" : inlineLabel(profile.recordLabel)} ({historicalCount.toLocaleString()})
            </label>
          ) : null}
        </div>
        <WorkbenchControlSurface
          className={`catalog-detail-control-surface${stigBenchmarks ? " catalog-benchmark-controls" : ""}`}
          label={stigBenchmarks ? "Filter STIG benchmarks" : `Filter ${publicationTitle} ${profile.recordLabel}`}
          targetId="catalog-record-results"
        >
          <form
            aria-label="Catalog record controls"
            className="catalog-record-toolbar"
            onSubmit={(event) => { event.preventDefault(); const query = queryDraft.trim(); if (query !== state.query) { setSubmittedQuery(query); update({ query, browseAll: showTierBrowser ? "" : "true", page: "" }); } }}
            role="search"
          >
            <div className="catalog-record-filters">
              {benchmark && (releases.length > 1 || (releases.length === 1 && unrecordedCount > 0) || unavailableRelease) ? (
                <label className="catalog-record-filter">
                  <span>Benchmark release</span>
                  <select
                    value={unavailableRelease ? "" : unknownRelease ? "unrecorded" : release?.version || ""}
                    onChange={(event) => update({ edition: event.target.value, query: "", page: "" })}
                  >
                    {unavailableRelease ? <option value="" disabled>Choose a release</option> : null}
                    {releases.map((item) => (
                      <option key={item.version} value={item.version}>
                        {item.version}{item.retained ? ` · ${item.record_count.toLocaleString()} retained ${inlineLabel(profile.recordLabel)}` : ""}
                      </option>
                    ))}
                    {unrecordedCount > 0 ? <option value="unrecorded">Release not recorded</option> : null}
                  </select>
                </label>
              ) : null}
              {!benchmark && families.length > 1 && !showTierBrowser ? (
                <label className="catalog-record-filter">
                  <span>{tierLabelHeading}</span>
                  <select
                    aria-label={`Filter by ${tierLabel}`}
                    onChange={(event) =>
                      update({
                        family: event.target.value,
                        edition: "",
                        browseAll: "true",
                        page: "",
                      })
                    }
                    value={state.family}
                  >
                    <option value="">All {tierLabelPlural}</option>
                    {families.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="catalog-record-filter catalog-record-search-filter">
                <span>{showTierBrowser ? `Search ${tierLabelPlural}` : "Search records"}</span>
                <span className="catalog-search">
                  <IconSearch aria-hidden="true" size={18} />
                  <input
                    aria-label={showTierBrowser ? `Search ${publicationTitle} ${tierLabelPlural}` : `Search ${publicationTitle}`}
                    onChange={(event) => setQueryDraft(event.target.value)}
                    placeholder={showTierBrowser
                      ? `Search ${tierLabelPlural}`
                      : benchmark ? "Rule ID or title" : "ID or title"}
                    type="search"
                    value={queryDraft}
                  />
                </span>
              </label>
            </div>
            <Button type="submit" variant="secondary" aria-label={showTierBrowser ? `Search ${tierLabelPlural}` : "Search records"}>Search</Button>
          </form>
        </WorkbenchControlSurface>

        <div aria-busy={awaitingQuery} inert={awaitingQuery} data-catalog-query={state.query} data-control-results id="catalog-record-results">
          {bundle.catalogRecordsReady === false ? (
            <p className="notice-inline" role="status">
              Loading this publication's records…
            </p>
          ) : showTierBrowser ? (
            <>
              <div className="catalog-index-list">
                {filteredTierGroups.map((group) => (
                  <AppLink
                    className="catalog-index-row"
                    data-published-tier={tierLabel}
                    data-route-return-focus=""
                    id={`catalog-group-${encodeURIComponent(group.name)}`}
                    key={group.name}
                    onNavigate={onNavigate}
                    view="catalog-detail"
                    patch={{
                      ...state,
                      family: group.name,
                      query: isBenchmarkCatalog ? "" : state.query,
                      benchmarkQuery: isBenchmarkCatalog ? state.query : "",
                      edition: "",
                      browseAll: "true",
                      page: "",
                    }}
                  >
                    <span>
                      {stigBenchmarks ? null : <small>{tierLabelHeading}</small>}
                      <strong>{group.name}</strong>
                      {group.release ? (
                        <small className="catalog-benchmark-release">
                          {group.release.version}
                          {group.release.date ? ` · ${formatPublicationDate(group.release.date)}` : ""}
                          {group.release.sunset ? " · DISA Sunset package" : group.release.retained ? " · Historical" : ""}
                        </small>
                      ) : null}
                    </span>
                    <span>
                      {group.count.toLocaleString()} {profile.recordLabel}
                    </span>
                  </AppLink>
                ))}
              </div>
              {publishedGroups.length ? null : (
                <button
                  className="link-button"
                  onClick={() => update({ browseAll: "true", page: "" })}
                  type="button"
                >
                  Browse all {records.length.toLocaleString()} {profile.recordLabel}
                </button>
              )}
              {filteredTierGroups.length === 0 ? (
                <div className="empty-state">
                  <h3>No {historicalBenchmarks ? "current " : ""}{tierLabelPlural} match this search.</h3>
                  <p>{historicalBenchmarks ? "Include historical benchmarks to see earlier editions." : `Try another ${tierLabel} name.`}</p>
                  <Button onClick={() => update({ query: "", page: "" })} type="button" variant="secondary">
                    Clear {tierLabel} search
                  </Button>
                </div>
              ) : null}
            </>
          ) : unavailableRelease ? (
            <div className="empty-state">
              <h3>This benchmark release is unavailable.</h3>
              <p>Choose one of the releases indexed for this benchmark.</p>
            </div>
          ) : !pageIsValid ? (
            <div className="empty-state">
              <h3>That result page is not available.</h3>
              <p>
                This filter has {pageCount} page{pageCount === 1 ? "" : "s"}.
              </p>
              <AppLink onNavigate={onNavigate} patch={{ ...state, page: String(pageCount) }} variant="secondary" view="catalog-detail">
                Open the last available page
              </AppLink>
            </div>
          ) : pageRecords.length ? (
            <>
              {!isBenchmarkCatalog && editionLabel(source) ? (
                <p className="catalog-list-edition"><strong>{editionLabel(source)}</strong></p>
              ) : null}
              <ul className="catalog-record-list">
                {pageRecords.map((record: any) => {
                  const itemId = record.metadata?.item_id || record.id;
                  const publisherSource = record.source_id ? bundle.runtime.getSource(record.source_id) : source;
                  const status = recordStatusSummary(record, publisherSource);
                  const preview = isBenchmarkCatalog ? "" : catalogRecordPreview(record);
                  const showStatus = !isBenchmarkCatalog && status &&
                    (publisherSource?.id !== source?.id ||
                      (record.lifecycle_status !== "active" && record.lifecycle_status !== source?.lifecycle_status));
                  const title = record.metadata?.title || itemId;
                  const identity = recordIdentityPresentationFor({
                    publisher: publisherName,
                    catalogId: catalog.id,
                    publicationName: catalogName,
                    family: record.metadata?.family || "",
                    itemId,
                    title,
                    objectType: record.node_type || "",
                    metadata: record.metadata,
                  });
                  const primaryText = identity.stableIdIsGenerated
                    ? identity.primary
                    : itemId;
                  const supportingText = identity.stableIdIsGenerated
                    ? identity.context
                    : title !== itemId
                      ? title
                      : identity.secondary;
                  return (
                    <li key={record.id}><article className={isBenchmarkCatalog ? "catalog-record-row stig-rule-row" : "catalog-record-row"}>
                      <h3><AppLink
                        aria-label={recordLinkLabel(identity.accessibleName,
                          record.metadata?.publisher_withdrawal?.status === "withdrawn" ? "withdrawn" : record.lifecycle_status,
                          status)}
                        className="catalog-record-title"
                        data-route-return-focus=""
                        id={`catalog-record-${encodeURIComponent(record.id)}`}
                        onNavigate={onNavigate}
                        patch={recordSearchPatch(record, state.query)}
                        view="library-detail"
                      >
                        <strong>{primaryText}</strong>
                        {supportingText ? <span>{supportingText}</span> : null}
                      </AppLink></h3>
                      {showStatus || preview ? <p>{[showStatus ? status : "", preview].filter(Boolean).join(" ")}</p> : null}
                      {!benchmark && record.metadata?.family ? (
                        <small>{record.metadata.family}</small>
                      ) : null}
                      {isBenchmarkCatalog && !release?.retained && isRetainedDisaEntry(record) ? <small>Historical</small> : null}
                      {isBenchmarkCatalog && record.metadata?.severity ? (
                        <small className="severity-mark" data-level={String(record.metadata.severity).toLowerCase()}>{displayNameFor("severity", record.metadata.severity)} severity</small>
                      ) : null}
                    </article></li>
                  );
                })}
              </ul>
              <nav aria-label="Catalog result pages" className="catalog-pagination">
                {requestedPage === 1 ? <span aria-disabled="true" className="catalog-pagination-disabled">Previous</span> : <AppLink onNavigate={onNavigate} patch={{ ...state, page: requestedPage - 1 === 1 ? "" : String(requestedPage - 1) }} variant="secondary" view="catalog-detail">Previous</AppLink>}
                <span>
                  Page {requestedPage} of {pageCount} · showing{" "}
                  {(requestedPage - 1) * PAGE_SIZE + 1}–
                  {(requestedPage - 1) * PAGE_SIZE + pageRecords.length} of{" "}
                  {matchingRecords.length.toLocaleString()}
                </span>
                {requestedPage === pageCount ? <span aria-disabled="true" className="catalog-pagination-disabled">Next</span> : <AppLink onNavigate={onNavigate} patch={{ ...state, page: String(requestedPage + 1) }} variant="secondary" view="catalog-detail">Next</AppLink>}
              </nav>
            </>
          ) : (
            <div className="empty-state">
              <h3>No records match these filters.</h3>
              <p>Try an identifier, official title, {tierLabel}, or broader term.</p>
              <Button
                onClick={() =>
                  update({
                    query: "",
                    family: benchmark ? state.family : "",
                    browseAll: benchmark ? "true" : "",
                    page: "",
                  })
                }
                type="button"
                variant="secondary"
              >
                {benchmark ? "Clear rule search" : "Clear catalog filters"}
              </Button>
            </div>
          )}
        </div>
      </section>
      <ContextualCommonsModule bundle={bundle} contextType={isStig ? "stig" : "catalog"}
        contextId={catalog.id} framework={catalog.name} onNavigate={onNavigate} />
      </div>
    </section>
  );
}

function CatalogInventory(props: {
  bundle: RuntimeBundle;
  catalogs: any[];
  state: CatalogState;
  onNavigate: (view: ViewState["view"], patch?: Partial<ViewState>) => void;
}) {
  const { bundle, catalogs, state, onNavigate } = props;
  const rows = useMemo(
    () =>
      catalogs.map((entry) => {
        const profile = catalogProfileFor(entry.id, entry.name);
        // The bootstrap entry names its source directly; the node-walk only
        // resolves once the full graph is loaded, so on this page it returned
        // null and the row fell back to display_group — which is a grouping
        // bucket, printing "Other" as the publisher of FedRAMP, CMMC, and CUI.
        const source =
          (entry.source_id ? bundle.runtime.getSource(entry.source_id) : null) ||
          publicationSourceForCatalog(bundle.runtime, entry.id);
        const trust = publicationTrustFor({ source: source || { id: entry.source_id || entry.id, name: entry.name }, catalogId: entry.id });
        return {
          entry,
          profile,
          trust,
          publicationTitle: trust.practitionerName,
          // Omit absent metadata instead of turning it into public copy.
          publisher: source?.owner ? trust.publisher : "",
          lifecycle: source?.lifecycle_status || "",
          lifecycleLabel: source?.lifecycle_status ? trust.lifecycle.label : "",
        };
      }),
    [bundle.runtime, catalogs],
  );
  const query = state.query.trim().toLowerCase();
  const eligible = rows.filter(
    (row) =>
      (!query ||
        [row.entry.id, row.entry.name, row.publicationTitle, row.trust.officialTitle, row.publisher, row.profile.recordLabel, row.profile.publicationKind]
          .some((value) => String(value).toLowerCase().includes(query))) &&
      (!state.type || row.profile.recordLabel === state.type) &&
      (!state.area || row.profile.area === state.area) &&
      (!state.publisher || row.publisher === state.publisher) &&
      (!state.lifecycle || row.lifecycle === state.lifecycle),
  );
  // W10: publication kind is the primary grouping — a newcomer can tell
  // FedRAMP (an authorization program) from a STIG (an implementation
  // standard) from this heading alone. Record type moves to its own
  // secondary filter below, not the section headers.
  const grouped = [
    ...new Set(eligible.map((row) => row.profile.publicationKind)),
  ]
    .sort()
    .map((label) => ({
      label,
      rows: eligible.filter((row) => row.profile.publicationKind === label),
    }));
  const update = (patch: Partial<CatalogState>) =>
    onNavigate("catalog-detail", { ...state, ...patch });

  return (
    <section className="panel catalog-index" data-visual-identity="publisher-research-library">
      <PageHeader
        primary
        summary="Browse official publications, then filter the records inside one publication."
        title="Library"
      />
      <h2 className="library-browse-heading">Browse publications</h2>
      <WorkbenchControlSurface
        className="catalog-inventory-control-surface"
        label="Filter publications"
        targetId="catalog-inventory-results"
      >
        <div className="catalog-inventory-controls">
        <label className="catalog-search">
          <IconSearch aria-hidden="true" size={18} />
          <input
            aria-label="Search the catalog inventory"
            onChange={(event) => update({ query: event.target.value })}
            placeholder="Publication, publisher, or record type"
            type="search"
            value={state.query}
          />
        </label>
        <InventorySelect
          label="Area"
          onChange={(area) => update({ area })}
          options={[...new Set(rows.map((row) => row.profile.area))]
            .filter(Boolean)
            .sort()}
          value={state.area}
        />
        <InventorySelect
          label="Publisher"
          onChange={(publisher) => update({ publisher })}
          options={[...new Set(rows.map((row) => row.publisher))]
            .filter(Boolean)
            .sort()}
          value={state.publisher}
        />
        <InventorySelect
          label="Record type (advanced)"
          onChange={(type) => update({ type })}
          options={[...new Set(rows.map((row) => row.profile.recordLabel))].sort()}
          value={state.type}
        />
        </div>
        <p className="catalog-inventory-total" aria-live="polite">
          {eligible.length} of {rows.length} publications
        </p>
      </WorkbenchControlSurface>
      <div data-control-results id="catalog-inventory-results">
        {grouped.map((group) => (
        <section className="catalog-index-group" key={group.label}>
          <h2 className="catalog-index-group-label">{group.label}</h2>
          <ul className="catalog-index-list">
            {group.rows.map(({ entry, profile, publicationTitle, trust, publisher, lifecycleLabel }) => (
              <li key={entry.id}><AppLink
                className="catalog-index-row"
                data-publication-row={entry.id}
                onNavigate={onNavigate}
                patch={{ ...emptyCatalogState(), catalog: entry.id }}
                view="catalog-detail"
              >
                <span>
                  <h3>{publicationTitle}</h3>
                  {trust.showsOfficialTitle ? <small className="catalog-index-row-official">{trust.officialTitle}</small> : null}
                  {profile.synopsis ? <small>{profile.synopsis}</small> : null}
                  {[publisher, profile.area, lifecycleLabel].filter(Boolean).length ? (
                    <small className="catalog-index-row-meta">
                      {[publisher, profile.area, lifecycleLabel].filter(Boolean).join(" · ")}
                    </small>
                  ) : null}
                </span>
                <span>
                  {(entry.leaf_record_count ?? entry.node_count).toLocaleString()}{" "}
                  {profile.recordLabel}
                </span>
              </AppLink></li>
            ))}
          </ul>
        </section>
        ))}
        {eligible.length === 0 ? (
          <div className="empty-state">
            <h2>No publications match these filters.</h2>
            <Button
              onClick={() => onNavigate("catalog-detail", emptyCatalogState())}
              type="button"
              variant="secondary"
            >
              Clear catalog filters
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function InventorySelect(props: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  return (
    <label>
      <span>{props.label}</span>
      <select
        onChange={(event) => props.onChange(event.target.value)}
        value={props.value}
      >
        <option value="">All</option>
        {props.options.map((option) => (
          <option key={option} value={option}>{option}</option>
        ))}
      </select>
    </label>
  );
}

function emptyCatalogState(): Omit<CatalogState, "view"> {
  return {
    catalog: "",
    query: "",
    family: "",
    browseAll: "",
    type: "",
    area: "",
    publisher: "",
    lifecycle: "",
    page: "",
  };
}

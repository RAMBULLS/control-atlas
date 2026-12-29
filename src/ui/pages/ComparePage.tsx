import "../../../styles/compare.css";
import { completeCompareInventory, filterReferencePresence } from "../lib/compareInventory";
import { comparisonPairKey, comparisonScopeAllowed, programComparisonContext } from "../../shared/compare-scope.mjs";
import { ContentComparison } from "./ContentComparison";
import { BaselineComparison } from "./BaselineComparison";
import * as Accordion from "@radix-ui/react-accordion";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";

import { displayNameFor } from "../../app/display-names.mjs";
import { aggregateRelationshipRows } from "../../app/runtime.mjs";
import { SITE_COPY } from "../../shared/site-copy.mjs";
import { Button } from "../components/lsm";
import { AppLink } from "../components/AppLink";
import { CompareModeTabs } from "../components/CompareModeTabs";
import { AtlasTag } from "../components/AtlasTag";
import { RecordLink } from "../components/RecordLink";
import { ListPagination } from "../components/ListPagination";
import { parseCatalogItemIds, SourceRefList, compareItemPresentation } from "../lib/compareHelpers";
import {
  buildCompareExportData,
  COMPARE_EXPORT_MIME_TYPES,
  compareExportToCsv,
  compareExportToXlsx,
  countCompareMappings,
  filterCompareRows,
  missingReferenceLabel,
} from "../lib/compareExport";
import {
  activateCompareMode,
  compareEmptyKind,
  getCompareCurrentStep,
  getCompareSteps,
  resolveMappingSource,
  type CompareModeId,
} from "../lib/compareModeState";
import {
  COMPARE_COMPACT_INLINE_TARGET_LIMIT,
  COMPARE_COMPACT_QUERY,
  COMPARE_INLINE_TARGET_LIMIT,
  paginateCompareRows,
  paginateRows,
} from "../lib/comparePagination";
import { compareTaxonomyTags } from "../lib/compareTaxonomy.mjs";
import {
  Field,
  MissionPage,
  MissionPageHeader,
  SelectField,
  stepEyebrow,
} from "../lib/pagePrimitives";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import type { ViewState } from "../lib/viewState";

type CompareState = Extract<ViewState, { view: "matrix" }>;
type SelectOption = { value: string; label: string };

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function downloadBinaryFile(filename: string, content: Uint8Array, mimeType: string) {
  const bytes = content.buffer.slice(
    content.byteOffset,
    content.byteOffset + content.byteLength,
  ) as ArrayBuffer;
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function SearchablePublicationField(props: {
  label: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder: string;
  value: string;
  /** Overrides the default count line so the page can relate its own totals. */
  hint?: string;
}) {
  const inputId = useId();
  const listId = `${inputId}-options`;
  const selectedLabel =
    props.options.find((option) => option.value === props.value)?.label || "";
  const [query, setQuery] = useState(selectedLabel);

  useEffect(() => {
    setQuery(selectedLabel);
  }, [selectedLabel]);

  const resolveValue = (candidate: string) =>
    props.options.find(
      (option) =>
        option.label.localeCompare(candidate, undefined, {
          sensitivity: "accent",
        }) === 0 || option.value === candidate,
    );

  const commit = (candidate: string) => {
    const match = resolveValue(candidate.trim());
    if (match && match.value !== props.value) props.onChange(match.value);
    return Boolean(match);
  };

  // While a choice is committed the query equals its label, so filtering on it
  // would collapse the list to the one already-chosen row.
  const needle = props.value && query === selectedLabel ? "" : query.trim().toLowerCase();
  const matches = needle
    ? props.options.filter((option) => option.label.toLowerCase().includes(needle))
    : props.options;
  // Every match is listed. The set is every publication with a published
  // crosswalk (22 today), and typing narrows it, so a fixed cap only ever hid
  // real choices behind "N more match your search".
  const visibleOptions = matches;

  return (
    <>
    <Field label={props.label}>
      <input
        aria-autocomplete="list"
        aria-label={props.label}
        aria-describedby={`${inputId}-hint`}
        autoComplete="off"
        id={inputId}
        list={listId}
        onBlur={() => {
          if (!query.trim()) {
            if (props.value) props.onChange("");
            return;
          }
          if (!commit(query)) setQuery(selectedLabel);
        }}
        onChange={(event) => {
          const nextQuery = event.target.value;
          setQuery(nextQuery);
          if (!nextQuery) {
            if (props.value) props.onChange("");
            return;
          }
          commit(nextQuery);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          if (commit(query)) event.preventDefault();
        }}
        placeholder={props.placeholder}
        type="search"
        value={query}
      />
      <datalist id={listId}>
        {props.options.map((option) => (
          <option key={option.value} value={option.label} />
        ))}
      </datalist>
      <p className="field-hint" id={`${inputId}-hint`}>
        {props.hint ||
          `Search ${props.options.length.toLocaleString()} publications with published crosswalks.`}
      </p>
    </Field>
      {/* A native datalist keeps every choice invisible until the user guesses
          a prefix. The first decision in the flow cannot be a guess, so the
          same options are also listed as real, clickable controls.
          These live outside <Field> on purpose: a <label> forwards any click
          inside it to its own control, which swallowed every option click. */}
      <ul className="compare-option-list">
        {visibleOptions.map((option) => (
          <li key={option.value}>
            <button
              aria-pressed={option.value === props.value}
              className="compare-option"
              onClick={() => props.onChange(option.value)}
              type="button"
            >
              {option.label}
            </button>
          </li>
        ))}
      </ul>
      {visibleOptions.length === 0 ? (
        <p className="compare-option-list__note" role="status">
          No publication matches “{query.trim()}”. Clear the box to see all
          {" "}
          {props.options.length.toLocaleString()}.
        </p>
      ) : null}
    </>
  );
}

function catalogName(catalogs: any[], catalogId: string) {
  return catalogs.find((catalog) => catalog.id === catalogId)?.name || catalogId;
}

function CompareScopeRail(props: {
  connectedCount: number;
  mappingCount: number;
  mappingSourceCount: number;
  mode: CompareModeId;
  sourceLabel: string;
  targetLabel: string;
}) {
  if (!props.sourceLabel) return null;

  return (
    <aside aria-label="Current scope" className="compare-flow-support panel surface-blueprint">
      <span className="label">CURRENT SCOPE</span>
      <dl className="compare-scope-list">
        <div>
          <dt>Source</dt>
          <dd>{props.sourceLabel}</dd>
        </div>
        {props.mode === "frameworks" && !props.targetLabel ? (
          <div>
            <dt>Available crosswalks</dt>
            <dd>
              {props.connectedCount.toLocaleString()} connected publication
              {props.connectedCount === 1 ? "" : "s"}
            </dd>
          </div>
        ) : null}
        {props.targetLabel ? (
          <div>
            <dt>Compare with</dt>
            <dd>{props.targetLabel}</dd>
          </div>
        ) : null}
        {props.mappingCount > 0 ? (
          <div>
            <dt>Published mappings</dt>
            <dd>{props.mappingCount.toLocaleString()}</dd>
          </div>
        ) : null}
        {props.mappingSourceCount > 0 ? (
          <div>
            <dt>Crosswalk evidence</dt>
            <dd>
              {props.mappingSourceCount.toLocaleString()} published source
              {props.mappingSourceCount === 1 ? "" : "s"}
            </dd>
          </div>
        ) : null}
      </dl>
    </aside>
  );
}

// Evidence content can be large (many source refs per mapping). Defer mounting
// the inner DOM until the user opens the disclosure so the initial render of
// a full crosswalk stays bounded — the summary label is always present, only
// the body is lazy.
function LazyEvidenceDetails({ targets, recordLabel, resolveSourceName, resolveIdentity }: { targets: any[]; recordLabel: string; resolveSourceName?: (id: string) => string | undefined; resolveIdentity?: (target: any) => { primary: string; secondary: string } }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [targets]);
  const window = paginateRows(targets, String(page), 25);
  return (
    <details
      className="mapping-row-details"
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary>
        Evidence for {targets.length.toLocaleString()} mapping
        {targets.length === 1 ? "" : "s"}
      </summary>
      {open ? (
        <div className="mapping-evidence-list">
          {window.rows.map((target: any) => (
            <section
              aria-label={`Evidence for ${resolveIdentity?.(target).primary || target.to_item_id}`}
              key={`evidence-${target.edge_id || target.to_id}`}
            >
              <strong>{resolveIdentity?.(target).primary || target.to_item_id}</strong>
              {target.publisher_assertions?.length ? (
                <ul>{target.publisher_assertions.map((assertion: any, index: number) => (
                  <li key={`${assertion.locator}-${index}`}>{assertion.relationship}</li>
                ))}</ul>
              ) : target.raw_relationship_type && target.raw_relationship_type !== target.published_relationship_type ? (
                <p>{target.raw_relationship_type}</p>
              ) : null}
              <SourceRefList refs={target.source_refs} resolveSourceName={resolveSourceName} />
            </section>
          ))}
          <ListPagination label={`Evidence pages for ${recordLabel}`} noun="mappings" {...window} total={targets.length} onPageChange={setPage} />
        </div>
      ) : null}
    </details>
  );
}

function TargetItem({
  onOpenNode,
  target,
  resolveIdentity,
  ...listItem
}: {
  onOpenNode: (nodeId: string) => void;
  target: any;
  resolveIdentity?: (target: any) => { primary: string; secondary: string };
} & Omit<ComponentProps<"li">, "className" | "children">) {
  // A title that only repeats the identifier (every CCI) is not shown twice.
  const identity = resolveIdentity?.(target);
  const context = identity ? identity.secondary || target.to_excerpt : target.to_title && target.to_title !== target.to_item_id ? target.to_title : target.to_excerpt;
  return (
    <li className="target-mapping-item" {...listItem}>
      <div>
        <span className="target-mapping-line">
          <RecordLink nodeId={target.to_id} onOpenNode={onOpenNode}>
            <strong>{identity?.primary || target.to_item_id}</strong>
          </RecordLink>
          {target.relationship_type && target.relationship_type !== "maps_to" ? (
            <span className="target-mapping-relationship">
              {displayNameFor("relationship_type", target.relationship_type)}
            </span>
          ) : null}
        </span>
        {context ? <span className="target-item-title">{context}</span> : null}
      </div>
    </li>
  );
}

/**
 * The inline target limit for the current viewport. It follows resizes and
 * rotation through the media query's change event, not just the width at load.
 */
function useInlineTargetLimit() {
  const [compact, setCompact] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(COMPARE_COMPACT_QUERY).matches,
  );
  useEffect(() => {
    const media = window.matchMedia(COMPARE_COMPACT_QUERY);
    setCompact(media.matches);
    const onChange = (event: MediaQueryListEvent) => setCompact(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  return compact ? COMPARE_COMPACT_INLINE_TARGET_LIMIT : COMPARE_INLINE_TARGET_LIMIT;
}

/**
 * Every target of a source record, shown with no reveal click. Up to the
 * inline limit (COMPARE_INLINE_TARGET_LIMIT, or
 * COMPARE_COMPACT_INLINE_TARGET_LIMIT on phones) they render in the row. Past it (one CCI maps to
 * 5,313 STIG rules) they render in a bounded, scrollable window that mounts
 * only the visible entries, states the true total, and exposes each entry's
 * position to assistive technology.
 */
function RowTargets({
  inlineLimit,
  onOpenNode,
  row,
  resolveIdentity,
}: {
  inlineLimit: number;
  onOpenNode: (nodeId: string) => void;
  row: any;
  resolveIdentity?: (target: any) => { primary: string; secondary: string };
}) {
  const targets: any[] = row.targets;
  if (targets.length <= inlineLimit) {
    return (
      <ul className="target-mapping-list">
        {targets.map((target) => (
          <TargetItem
            key={target.edge_id || `${row.from_id}-${target.to_id}`}
            onOpenNode={onOpenNode}
            target={target}
            resolveIdentity={resolveIdentity}
          />
        ))}
      </ul>
    );
  }
  return <TargetWindow onOpenNode={onOpenNode} row={row} resolveIdentity={resolveIdentity} />;
}

function TargetWindow({
  onOpenNode,
  row,
  resolveIdentity,
}: {
  onOpenNode: (nodeId: string) => void;
  row: any;
  resolveIdentity?: (target: any) => { primary: string; secondary: string };
}) {
  const targets: any[] = row.targets;
  const scrollRef = useRef<HTMLDivElement>(null);
  const sizerRef = useRef<HTMLSpanElement>(null);
  const captionId = useId();
  // Every entry has one fixed height, --target-window-row in CSS, which
  // changes with the window's width. The hidden sizer reports it in pixels.
  // A known size keeps the list's total height exact, so End and the
  // scrollbar reach the true last target instead of a moving estimate.
  const [rowPx, setRowPx] = useState(80);
  useLayoutEffect(() => {
    const sizer = sizerRef.current;
    if (!sizer) return undefined;
    const read = () => setRowPx(sizer.getBoundingClientRect().height || 80);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(sizer);
    return () => observer.disconnect();
  }, []);
  const virtualizer = useVirtualizer({
    count: targets.length,
    estimateSize: () => rowPx,
    getItemKey: (index) => targets[index].edge_id || `${row.from_id}-${targets[index].to_id}`,
    getScrollElement: () => scrollRef.current,
    overscan: 6,
  });
  useLayoutEffect(() => {
    virtualizer.measure();
  }, [rowPx, virtualizer]);
  const total = targets.length.toLocaleString();
  return (
    <div className="target-window" data-compact-labels={targets.every(target => !(target.to_title && target.to_title !== target.to_item_id) && !target.to_excerpt && (!target.relationship_type || target.relationship_type === "maps_to")) || undefined}>
      <span aria-hidden="true" className="target-window-sizer" ref={sizerRef} />
      <p className="target-window-caption" id={captionId}>
        All {total} targets. Scroll the list to see each one.
      </p>
      <div
        aria-labelledby={captionId}
        className="target-window-scroll"
        ref={scrollRef}
        role="region"
        tabIndex={0}
      >
        <ul
          aria-label={`${total} targets for ${row.from_item_id}`}
          className="target-mapping-list target-window-list"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map((item) => (
            <TargetItem
              aria-posinset={item.index + 1}
              aria-setsize={targets.length}
              data-index={item.index}
              key={item.key}
              onOpenNode={onOpenNode}
              style={{ transform: `translateY(${item.start}px)` }}
              target={targets[item.index]}
              resolveIdentity={resolveIdentity}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

type ComparePageProps = {
  bundle: RuntimeBundle;
  state: CompareState;
  onNavigate: (view: ViewState["view"], patch?: Partial<ViewState>, reset?: boolean, replace?: boolean) => void;
  onOpenNode: (nodeId: string) => void;
  onRetry?: () => void;
};

export function ComparePage(props: ComparePageProps) {
  if (props.state.intent === "content" && !programComparisonContext(props.state.source, props.state.target)) return <ContentComparison key={`${props.state.source}|${props.state.target}`} {...props} />;
  return props.state.intent === "baselines"
    ? <BaselineComparison key={`${props.state.source}|${props.state.target}`} {...props} />
    : <MappingComparePage {...props} />;
}

function MappingComparePage(props: ComparePageProps) {
  const { bundle, state, onNavigate, onOpenNode, onRetry } = props;
  const resultQuery = state.query || "";
  const inlineTargetLimit = useInlineTargetLimit();
  const catalogs = bundle.runtime.getCatalogs();
  const mode: CompareModeId =
    state.intent === "item-mapping" ? "item-mapping" : state.intent === "implementation" ? "implementation" : "frameworks";

  const programContext = useMemo(() => programComparisonContext(state.source, state.target), [state.source, state.target]);
  const publishedPairEntries = useMemo(
    () =>
      Object.entries(bundle.mappingSources || {}).filter(
        ([key, sources]) => key.includes("|") && sources.length > 0 && !programComparisonContext(key.split("|")[0], key.split("|")[1]) &&
          (!bundle.comparisonPairs || comparisonScopeAllowed(
            bundle.comparisonPairs[comparisonPairKey(...key.split("|"))]?.scope, mode,
          )),
      ),
    [bundle.mappingSources, bundle.comparisonPairs, mode],
  );

  const pairCount = useMemo(
    () =>
      new Set(
        publishedPairEntries.map(([key]) => key.split("|").sort().join("|")),
      ).size,
    [publishedPairEntries],
  );

  const sourceCatalogOptions = useMemo(() => {
    const sourceIds = new Set(
      publishedPairEntries.map(([key]) => key.split("|")[0]).filter(Boolean),
    );
    return catalogs
      .filter((catalog: any) => sourceIds.has(catalog.id))
      .sort((left: any, right: any) => left.name.localeCompare(right.name))
      .map((catalog: any) => ({ value: catalog.id, label: catalog.name }));
  }, [catalogs, publishedPairEntries]);

  const frameworkTargetOptions = useMemo(() => {
    if (!state.source) return [];
    const targetIds = new Set(
      publishedPairEntries
        .filter(([key]) => key.split("|")[0] === state.source)
        .map(([key]) => key.split("|")[1])
        .filter(Boolean),
    );
    return catalogs
      .filter((catalog: any) => targetIds.has(catalog.id))
      .sort((left: any, right: any) => left.name.localeCompare(right.name))
      .map((catalog: any) => ({ value: catalog.id, label: catalog.name }));
  }, [catalogs, publishedPairEntries, state.source]);

  const relationshipNodeIds = useMemo(
    () => parseCatalogItemIds(state.items, state.source),
    [state.items, state.source],
  );

  const specificTargetOptions = useMemo(() => {
    if (!state.source || !state.items.trim()) return [];
    if (bundle.comparisonItemTargets) {
      const targets = new Set(relationshipNodeIds.flatMap((id) => bundle.comparisonItemTargets?.[id] || []));
      return frameworkTargetOptions.filter((option) => targets.has(option.value));
    }
    if (!bundle.graphReady) return [];
    return frameworkTargetOptions.filter((option) =>
      bundle.runtime.buildRelationshipRows({
        include_candidates: false, comparisons_only: true,
        node_ids: relationshipNodeIds, source_catalog: state.source, target_catalog: option.value,
      }).rows.length > 0,
    );
  }, [bundle.runtime, bundle.graphReady, bundle.comparisonItemTargets, frameworkTargetOptions,
    relationshipNodeIds, state.items, state.source]);

  const targetOptions =
    mode === "item-mapping" ? specificTargetOptions : frameworkTargetOptions;

  const pairRelationshipRows = useMemo(() => {
    if (!state.source || !state.target) return null;
    return bundle.runtime.buildRelationshipRows({
      include_candidates: false,
      comparisons_only: true,
      node_ids: mode === "item-mapping" ? relationshipNodeIds : [],
      source_catalog: state.source,
      target_catalog: state.target,
    });
  }, [
    bundle.runtime,
    mode,
    relationshipNodeIds,
    state.source,
    state.target,
  ]);

  const relationshipTypeOptions = useMemo(
    () =>
      [
        ...new Set<string>(
          (pairRelationshipRows?.rows || [])
            .map((row: any) => String(row.relationship_type || ""))
            .filter((value: string) => Boolean(value)),
        ),
      ]
        .sort()
        .map((value) => ({
          value,
          label: displayNameFor("relationship_type", value),
        })),
    [pairRelationshipRows],
  );

  const rawRelationshipRows = useMemo(() => {
    if (!pairRelationshipRows || !state.relationshipType) {
      return pairRelationshipRows;
    }
    return {
      ...pairRelationshipRows,
      rows: pairRelationshipRows.rows.filter(
        (row: any) => row.relationship_type === state.relationshipType,
      ),
    };
  }, [pairRelationshipRows, state.relationshipType]);

  const mappingSourceOptions = useMemo(() => {
    const sources = new Map<string, string>();
    for (const row of pairRelationshipRows?.rows || []) {
      for (const reference of row.source_refs || []) {
        const sourceId = reference.source_id || reference.sourceId;
        if (!sourceId) continue;
        const source = bundle.runtime.getSource(sourceId);
        sources.set(sourceId, source?.display_name || source?.name || sourceId);
      }
    }
    const runtimeOptions = [...sources.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => left.label.localeCompare(right.label));
    if (runtimeOptions.length || !state.source || !state.target) {
      return runtimeOptions;
    }
    return [...(bundle.mappingSources?.[`${state.source}|${state.target}`] || [])]
      .map((option) => ({ value: option.value, label: option.label }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [
    bundle.mappingSources,
    bundle.runtime,
    pairRelationshipRows,
    state.source,
    state.target,
  ]);

  const mappingResolution = resolveMappingSource(
    mappingSourceOptions.map((option) => option.value),
    state.mappingSource,
  );
  const effectiveMappingSource =
    mappingResolution.status === "auto" ||
    mappingResolution.status === "filtered"
      ? mappingResolution.value
      : "";
  const relationshipRows = useMemo(() => {
    if (!rawRelationshipRows || !effectiveMappingSource) return rawRelationshipRows;
    return {
      ...rawRelationshipRows,
      rows: rawRelationshipRows.rows.filter((row: any) =>
        (row.source_refs || []).some(
          (reference: any) =>
            (reference.source_id || reference.sourceId) === effectiveMappingSource,
        ),
      ),
    };
  }, [effectiveMappingSource, rawRelationshipRows]);

  const aggregatedRelationshipRows = useMemo(
    () => aggregateRelationshipRows(relationshipRows?.rows || []),
    [relationshipRows],
  );
  const inventoryRows = useMemo(() => {
    if (programContext || mode !== "frameworks" || bundle.comparisonStatus !== "ready") return aggregatedRelationshipRows;
    // A source or relationship filter can hide every reference for a requirement
    // that does have a documented mapping in the complete pair.
    const referenced = relationshipRows === pairRelationshipRows ? undefined
      : new Set<string>((pairRelationshipRows?.rows || []).map((row: { from_id: string }) => row.from_id));
    return completeCompareInventory(aggregatedRelationshipRows,
      bundle.runtime.getNodes({ catalog_id: state.source }), state.source, referenced);
  }, [programContext, mode, bundle.comparisonStatus, bundle.runtime, aggregatedRelationshipRows,
    state.source, pairRelationshipRows, relationshipRows]);
  const scopedRows = useMemo(() => filterReferencePresence(inventoryRows, state.referencePresence),
    [inventoryRows, state.referencePresence]);
  const visibleAggregatedRows = useMemo(
    () => filterCompareRows(scopedRows, resultQuery),
    [scopedRows, resultQuery],
  );
  const taxonomyComparison = useMemo(
    () => compareTaxonomyTags(aggregatedRelationshipRows),
    [aggregatedRelationshipRows],
  );
  const filteredMappingCount = countCompareMappings(scopedRows);
  const visibleMappingCount = countCompareMappings(visibleAggregatedRows);
  const pageWindow = paginateCompareRows(visibleAggregatedRows, state.page);
  const pageRows = pageWindow.rows.map((row: any) => ({ ...row,
    identity: compareItemPresentation(bundle.runtime.getNode(row.from_id), row.from_item_id, row.from_title, row.from_catalog_id),
  }));
  const resolveTargetIdentity = (target: any) => compareItemPresentation(bundle.runtime.getNode(target.to_id), target.to_item_id, target.to_title, target.to_catalog_id);


  const sourceIsValid = sourceCatalogOptions.some(
    (option) => option.value === state.source,
  );
  const targetIsValid = targetOptions.some(
    (option) => option.value === state.target,
  );
  const itemIsReady = mode !== "item-mapping" || Boolean(state.items.trim());
  const comparisonReady =
    sourceIsValid &&
    targetIsValid &&
    itemIsReady &&
    mappingResolution.status !== "none" &&
    mappingResolution.status !== "invalid";
  // Catalog admission and data readiness are separate. An invalid deep link
  // gets an explanation from the small metadata, not a full-graph timeout.
  const showResults = !programContext && state.compareRun === "true" && comparisonReady &&
    (bundle.comparisonStatus === "ready" || bundle.graphReady);
  const comparisonLoading = !programContext && state.compareRun === "true" && comparisonReady && !bundle.graphReady &&
    !["ready", "error", "unsupported", "scope-mismatch"].includes(bundle.comparisonStatus || "");
  const requestedPair = bundle.comparisonPairs?.[comparisonPairKey(state.source, state.target)];
  const wrongScope = Boolean(requestedPair && !comparisonScopeAllowed(requestedPair.scope, mode));
  const scopeComplete = sourceIsValid && targetIsValid && itemIsReady;
  const currentStep = getCompareCurrentStep(mode, {
    ...state,
    compareRun: showResults ? "true" : "",
    intent: mode,
    source: sourceIsValid ? state.source : "",
    target: targetIsValid ? state.target : "",
  });
  const steps = getCompareSteps(mode);
  const sourceLabel = sourceIsValid
    ? catalogName(catalogs, state.source)
    : "";
  const targetLabel = targetIsValid
    ? catalogName(catalogs, state.target)
    : "";
  const sourceCatalog = catalogs.find((catalog: any) => catalog.id === state.source);
  const targetCatalog = catalogs.find((catalog: any) => catalog.id === state.target);

  const patchCompare = (patch: Partial<CompareState>) =>
    onNavigate("matrix", {
      crosswalk: "relationships",
      intent: mode,
      ...patch,
      page: Object.hasOwn(patch, "page") ? patch.page || "" : "",
    });

  const changeMode = (nextMode: CompareModeId) => {
    if (nextMode === mode && state.intent === nextMode) return;
    onNavigate("matrix", activateCompareMode(nextMode));
  };

  const selectSource = (source: string) => {
    patchCompare({
      compareRun: "",
      items: "",
      mappingSource: "",
      relationshipType: "",
      source,
      target: "",
    });
  };

  const resetToSource = () => {
    patchCompare({
      compareRun: "",
      items: "",
      mappingSource: "",
      relationshipType: "",
      source: "",
      target: "",
    });
  };

  // Clearing the target (not just a run flag) keeps re-choosing the same target possible.
  const changeTarget = () => {
    patchCompare({
      compareRun: "",
      mappingSource: "",
      relationshipType: "",
      target: "",
    });
  };

  const narrowed = Boolean(
    resultQuery.trim() ||
      state.relationshipType ||
      (state.referencePresence && state.referencePresence !== "all") ||
      mappingResolution.status === "filtered",
  );
  const exportScope = `Exports ${visibleAggregatedRows.length.toLocaleString()} source requirement${visibleAggregatedRows.length === 1 ? "" : "s"} and ${visibleMappingCount.toLocaleString()} ${visibleMappingCount === 1 ? "mapping" : "mappings"}${narrowed ? " matching your search and filters" : ""}, not just this page.`;
  const emptyKind = compareEmptyKind({
    pairRows: pairRelationshipRows?.rows.length ?? 0,
    searching: Boolean(resultQuery.trim()),
    visibleRows: visibleAggregatedRows.length,
  });

  const exportRows = async (format: "csv" | "xlsx") => {
    if (!sourceCatalog || !targetCatalog || !visibleAggregatedRows.length) return;
    const exportData = buildCompareExportData({
      buildLabel:
        import.meta.env.VITE_CONTROL_ATLAS_RELEASE_DATE ||
        "local development build",
      generatedAt: new Date().toISOString(),
      resolveSource: (sourceId) => bundle.runtime.getSource(sourceId),
      rows: visibleAggregatedRows,
      sourceCatalog,
      targetCatalog,
    });
    if (format === "csv") {
      downloadTextFile(
        "control-atlas-crosswalk.csv",
        compareExportToCsv(exportData),
        COMPARE_EXPORT_MIME_TYPES.csv,
      );
      return;
    }
    downloadBinaryFile(
      "control-atlas-crosswalk.xlsx",
      await compareExportToXlsx(exportData),
      COMPARE_EXPORT_MIME_TYPES.xlsx,
    );
  };

  const ResultsControls = mode === "frameworks" ? "details" : "div";

  const singleMappingSource = mappingSourceOptions.length === 1
    ? mappingSourceOptions[0]
    : null;

  return (
    <MissionPage
      className="compare-page flow-shell"
      data-visual-identity="staged-crosswalk-flow"
      data-comparison-mode={mode}
      id="compare-workspace"
      maxWidth="workspace"
    >
      <MissionPageHeader
        primary
        summary={SITE_COPY.routes.compare.purpose}
        title={SITE_COPY.routes.compare.title}
      />

      {mode === "frameworks" ? (
        <>
          <div className="compare-pair-selectors">
            <SelectField label="From" emptyLabel="Choose a framework"
              options={sourceCatalogOptions} value={state.source}
              onChange={(source) => {
                const targets = publishedPairEntries.filter(([key]) => key.split("|")[0] === source)
                  .map(([key]) => key.split("|")[1]);
                const target = targets.includes(state.target) ? state.target : "";
                patchCompare({ source, target, compareRun: target ? "true" : "", items: "", query: "", referencePresence: "all",
                  mappingSource: "", relationshipType: "" });
              }} />
            <Button type="button" variant="secondary" disabled={!targetIsValid ||
              !publishedPairEntries.some(([key]) => key === `${state.target}|${state.source}`)}
              aria-label="Swap frameworks"
              onClick={() => patchCompare({ source: state.target, target: state.source,
                compareRun: "true", mappingSource: "", relationshipType: "", referencePresence: "all" })}>Swap</Button>
            <SelectField label="To" emptyLabel="Choose a connected framework"
              options={frameworkTargetOptions} value={state.target}
              onChange={(target) => patchCompare({ target, compareRun: target ? "true" : "",
                mappingSource: "", relationshipType: "", referencePresence: "all" })} />
          </div>
          <details className="compare-other-outcomes">
            <summary>Other comparisons</summary>
            <CompareModeTabs mode={mode} onChange={changeMode} showOutcomes={false} />
          </details>
        </>
      ) : <CompareModeTabs mode={mode} onChange={changeMode} showOutcomes={false} />}

      {mode === "frameworks" && scopeComplete && state.compareRun !== "true" ? (
        <Button type="button" variant="primary" disabled={!comparisonReady}
          onClick={() => patchCompare({ compareRun: "true" })}>Compare frameworks</Button>
      ) : null}

      {programContext ? (
        <section className="notice" role="status">
          <h2>{programContext.title}</h2><p>{programContext.description}</p>
          <div className="card-actions">{programContext.catalogs.map((catalog: string) => <AppLink key={catalog} view="catalog-detail" patch={{ catalog, browseAll: "true" }} onNavigate={onNavigate}>Open {catalogName(catalogs, catalog)}</AppLink>)}
            {programContext.kind === "cmmc" ? <AppLink view="library-detail" patch={{ node: "cmmc-2:LEVEL-2" }} onNavigate={onNavigate}>Read Level 2 and its 110 requirements</AppLink> : null}
            {programContext.kind === "cmmc" ? <AppLink view="library-detail" patch={{ node: "cmmc-2:LEVEL-3" }} onNavigate={onNavigate}>Read Level 3 and its selected requirements</AppLink> : null}
          </div>
        </section>
      ) : wrongScope ? (
        <section className="notice" role="status">
          <h2>{requestedPair?.scope === "implementation"
            ? "These are implementation mappings, not a framework crosswalk."
            : "These are framework mappings, not component mappings."}</h2>
          <p>{requestedPair?.scope === "implementation"
            ? "The published relationships connect reference or product components with controls and outcomes."
            : "The published relationships connect requirements, controls or outcomes."}</p>
          <Button onClick={() => onNavigate("matrix", { ...state, intent: requestedPair?.scope,
            compareRun: "true", relationshipType: "", page: "" })} type="button" variant="primary">
            {requestedPair?.scope === "implementation" ? "View component mappings" : "View framework mappings"}
          </Button>
        </section>
      ) : bundle.comparisonStatus === "unsupported" ? (
        <section className="notice" role="status">
          <h2>No published mapping is available for this pair.</h2>
          <p>Choose another publication. This does not mean the publications are unrelated.</p>
        </section>
      ) : null}
      {mappingResolution.status === "invalid" ? (
        <section className="notice" role="alert">
          <h2>This mapping source is not available for the selected pair.</h2>
          <Button onClick={() => patchCompare({ mappingSource: "" })} type="button" variant="secondary">
            Clear source filter
          </Button>
        </section>
      ) : null}
      {comparisonLoading ? <p role="status">Loading the selected published mappings…</p> : null}
      {bundle.comparisonStatus === "error" ? (
        <section className="notice" role="alert">
          <h2>Unable to load these mappings</h2>
          <p>{bundle.comparisonError}</p>
          <Button onClick={onRetry} type="button" variant="secondary">Try again</Button>
        </section>
      ) : null}

      <section className={sourceLabel ? "compare-flow-grid" : "compare-flow-grid compare-flow-grid--single"}>
        <section
          aria-labelledby="compare-active-step"
          className="compare-flow-task panel"
        >
          {mode !== "frameworks" && !showResults && currentStep === 1 ? (
            <>
              <span className="label">{stepEyebrow(steps, steps[0].id)}</span>
              <h2 id="compare-active-step">
                {mode === "item-mapping"
                  ? "Choose an item"
                  : mode === "implementation" ? "Choose implementation mappings" : "Choose a framework"}
              </h2>
              <div className="compare-step-fields">
                <SearchablePublicationField
                  label="Publication"
                  onChange={selectSource}
                  hint={`${sourceCatalogOptions.length.toLocaleString()} publications are connected by ${pairCount.toLocaleString()} published crosswalks.`}
                  options={sourceCatalogOptions}
                  placeholder={mode === "implementation" ? "Search component mapping publications" : "Search published frameworks"}
                  value={sourceIsValid ? state.source : ""}
                />
                {mode === "item-mapping" ? (
                  <Field label="Control / requirement / rule">
                    <input
                      onChange={(event) =>
                        patchCompare({
                          compareRun: "",
                          items: event.target.value,
                          mappingSource: "",
                          target: "",
                        })
                      }
                      placeholder="For example, AC-2"
                      value={state.items}
                    />
                    <p className="field-hint">
                      Enter the exact publisher identifier.
                    </p>
                  </Field>
                ) : null}
              </div>
            </>
          ) : null}

          {mode !== "frameworks" && !showResults && currentStep === 2 ? (
            <>
              <span className="label">{stepEyebrow(steps, "target")}</span>
              <h2 id="compare-active-step">{mode === "implementation" ? "Choose a connected publication" : "Choose a framework to compare with"}</h2>
              <p className="compare-preserved-context">
                <span>Source</span>
                <strong>{sourceLabel}</strong>
                {mode === "item-mapping" ? <code>{state.items}</code> : null}
              </p>
              {/* Step 1 picks a publication with an open, searchable list of
                  everything connected. Collapsing the same kind of choice into
                  a dropdown one step later made the reader unlearn the control
                  they had just used, and hid the most interesting answer in the
                  flow - which frameworks connect to mine - behind a click. */}
              <SearchablePublicationField
                hint={`${targetOptions.length.toLocaleString()} ${targetOptions.length === 1 ? "publication has" : "publications have"} a published crosswalk with ${sourceLabel}.`}
                label="Compare with"
                onChange={(target) =>
                  patchCompare({
                    compareRun: target ? "true" : "",
                    mappingSource: "",
                    relationshipType: "",
                    target,
                  })
                }
                options={targetOptions}
                placeholder="Search connected publications"
                value={targetIsValid ? state.target : ""}
              />
              {mode === "item-mapping" && !targetOptions.length ? (
                <p className="generation-status tone-warning" role="status">
                  No published item mapping is available for that identifier.
                </p>
              ) : null}
              {scopeComplete && !comparisonReady ? (
                <section className="empty-state compare-results-empty" role="status">
                  <h3>No published mappings were found between these selections.</h3>
                  <p>This reflects the published crosswalks in the current data.</p>
                  <div className="actions">
                    <Button onClick={changeTarget} type="button" variant="secondary">
                      Compare with another
                    </Button>
                    {state.relationshipType || state.mappingSource ? (
                      <Button
                        onClick={() => patchCompare({ mappingSource: "", relationshipType: "", referencePresence: "all" })}
                        type="button"
                        variant="secondary"
                      >
                        Clear filters
                      </Button>
                    ) : null}
                  </div>
                </section>
              ) : null}
              <div className="actions compare-step-actions">
                <Button onClick={resetToSource} type="button" variant="secondary">
                  Change source
                </Button>
                <Button
                  disabled={!comparisonReady}
                  onClick={() => patchCompare({ compareRun: "true" })}
                  type="button"
                  variant="primary"
                >
                  Show published mappings
                </Button>
              </div>
            </>
          ) : null}

          {showResults ? (
            <section
              aria-label={`${sourceLabel} compared with ${targetLabel}`}
              className="compare-results-panel"
              data-control-results
              data-continuous-results
              id="compare-results"
            >
              <header className="compare-results-head">
                <div>
                  <h2 id="compare-active-step">
                    {sourceLabel} <span aria-hidden="true">↔</span>{" "}
                    {targetLabel}
                  </h2>
                </div>
                <Button onClick={changeTarget} type="button" variant="secondary">
                  Compare with another
                </Button>
              </header>

              {requestedPair?.scope === "implementation" ? (
                <p className="notice">Published component-support mappings, not framework equivalence.</p>
              ) : null}
              <ResultsControls className={mode === "frameworks" ? "compare-secondary-controls" : undefined}>
                {mode === "frameworks" ? <summary>Filters and exports</summary> : null}
              <div className="compare-answer">
                <div className="compare-answer-count">
                  <p aria-live="polite" className="compare-mapping-total" role="status">
                    {resultQuery.trim()
                      ? `${visibleAggregatedRows.length.toLocaleString()} source requirement${visibleAggregatedRows.length === 1 ? " matches" : "s match"} · ${visibleMappingCount.toLocaleString()} of ${filteredMappingCount.toLocaleString()} references`
                      : `${visibleMappingCount.toLocaleString()} reference${visibleMappingCount === 1 ? "" : "s"} · ${visibleAggregatedRows.length.toLocaleString()} source requirement${visibleAggregatedRows.length === 1 ? "" : "s"}`}
                  </p>
                  {singleMappingSource ? (
                    <p className="compare-crosswalk-source">
                      <span>Crosswalk source</span>
                      <strong>{singleMappingSource.label}</strong>
                    </p>
                  ) : null}
                </div>
                <div className="compare-export-actions">
                  <span className="field-label">Export crosswalk</span>
                  <div className="actions">
                    <Button
                      disabled={!visibleAggregatedRows.length}
                      onClick={() => exportRows("csv")}
                      type="button"
                      variant="secondary"
                    >
                      CSV
                    </Button>
                    <Button
                      disabled={!visibleAggregatedRows.length}
                      onClick={() => exportRows("xlsx")}
                      type="button"
                      variant="primary"
                    >
                      Excel workbook
                    </Button>
                  </div>
                  <small>{exportScope}</small>
                </div>
              </div>

              <div className="compare-refine-fields compare-results-toolbar">
                <Field label="Search results by ID or title">
                  <input
                    onChange={(event) => {
                      patchCompare({ query: event.target.value, page: "" });
                    }}
                    placeholder="Search source or target IDs and titles"
                    type="search"
                    value={resultQuery}
                  />
                </Field>
                {mode === "frameworks" ? <SelectField label="References" value={state.referencePresence || "all"}
                  options={[{ value: "all", label: "All requirements" }, { value: "mapped", label: "With references" },
                    { value: "withdrawn", label: "Withdrawn requirements" }, { value: "unmapped", label: "Without references" }]}
                  onChange={(referencePresence) => patchCompare({ referencePresence })} /> : null}
                {relationshipTypeOptions.length > 1 ? (
                  <SelectField
                    emptyLabel="All connection types"
                    label="Connection type"
                    onChange={(relationshipType) => patchCompare({ relationshipType })}
                    options={relationshipTypeOptions}
                    value={state.relationshipType}
                  />
                ) : null}
                {!singleMappingSource && mappingSourceOptions.length > 1 ? (
                  <SelectField
                    emptyLabel="All published sources"
                    label="Crosswalk source"
                    onChange={(mappingSource) => patchCompare({ mappingSource })}
                    options={mappingSourceOptions}
                    value={
                      mappingResolution.status === "filtered"
                        ? state.mappingSource
                        : ""
                    }
                  />
                ) : null}
              </div>

              <Accordion.Root className="accordion-root compare-taxonomy-accordion" collapsible type="single">
                <Accordion.Item className="disclosure-item" value="taxonomy">
                  <Accordion.Header className="disclosure-header">
                    <Accordion.Trigger className="disclosure-trigger">
                      <span aria-hidden="true" className="disclosure-chevron">▾</span>
                      <span>Related tags</span>
                      <span className="compare-taxonomy-summary">
                        {taxonomyComparison.shared.length.toLocaleString()} shared · {taxonomyComparison.onlySource.length.toLocaleString()} only in {sourceLabel} · {taxonomyComparison.onlyTarget.length.toLocaleString()} only in {targetLabel}
                      </span>
                    </Accordion.Trigger>
                  </Accordion.Header>
                  <Accordion.Content className="disclosure-content">
                    <div className="compare-taxonomy-context">
                      <div>
                        <p>Tags summarize the mapped records in each publication; they do not add a new relationship.</p>
                      </div>
                      <div className="compare-taxonomy-groups">
                        {[
                          { id: "shared", label: "Shared tags", tags: taxonomyComparison.shared },
                          { id: "source", label: `Only in ${sourceLabel}`, tags: taxonomyComparison.onlySource },
                          { id: "target", label: `Only in ${targetLabel}`, tags: taxonomyComparison.onlyTarget },
                        ].map((group) => (
                          <section aria-labelledby={`compare-taxonomy-${group.id}`} key={group.id}>
                            <h4 id={`compare-taxonomy-${group.id}`}>{group.label}</h4>
                            {group.tags.length ? (
                              <div className="compare-taxonomy-tags">
                                {group.tags.map((tag: any) => (
                                  <AtlasTag key={tag.id} onNavigate={onNavigate} showType size="sm" tagId={tag.id} />
                                ))}
                              </div>
                            ) : <p className="muted">None</p>}
                          </section>
                        ))}
                      </div>
                    </div>
                  </Accordion.Content>
                </Accordion.Item>
              </Accordion.Root>
              </ResultsControls>

              {visibleAggregatedRows.length ? (
                <>
                  <div className="compare-table-scroll" data-continuous-scroll>
                    <table
                      aria-label="Published crosswalk mappings"
                      className="detail-table compare-results-table"
                    >
                      <thead>
                        <tr>
                          <th scope="col">From</th>
                          <th scope="col">{requestedPair?.scope === "implementation" ? "Related component or outcome" : "Referenced requirements"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageRows.map((row: any) => (
                          <tr key={row.from_id || row.from_item_id}>
                            <td data-label="From">
                              <RecordLink nodeId={row.from_id} onOpenNode={onOpenNode}>
                                <strong>{row.identity?.primary || row.from_item_id}</strong>
                              </RecordLink>
                              {row.identity?.secondary ? (
                                <span className="compare-record-title">{row.identity.secondary}</span>
                              ) : null}
                            </td>
                            <td data-label={requestedPair?.scope === "implementation" ? "Related component or outcome" : "Referenced requirements"}>
                              {row.targets?.length ? <RowTargets
                                inlineLimit={inlineTargetLimit}
                                onOpenNode={onOpenNode}
                                row={row}
                                resolveIdentity={resolveTargetIdentity}
                              /> : <p>{row.lifecycle_status === "withdrawn" ? "Withdrawn in this edition. Follow the requirement for its published destinations." : `${missingReferenceLabel(row)}.`}</p>}
                              {row.targets?.length ? <p className="compare-row-source">Source: {[...new Set<string>(
                                row.targets.flatMap((target: any) => (target.source_refs || []).map((reference: any) => {
                                  const source = bundle.runtime.getSource(reference.source_id || reference.sourceId);
                                  const name = reference.source_name || source?.display_name || source?.name || reference.source_id || reference.sourceId;
                                  return name ? [name, reference.source_version, source?.lifecycle_status === "draft" ? "Draft" : null].filter(Boolean).join(" · ") : "";
                                })).filter(Boolean),
                              )].join("; ")}</p> : null}
                              {row.targets?.length ? <LazyEvidenceDetails recordLabel={row.identity?.primary || row.from_item_id} targets={row.targets} resolveIdentity={resolveTargetIdentity} resolveSourceName={(id) => { const source = bundle.runtime.getSource(id); return source?.display_name || source?.name; }} /> : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {/* Page controls only exist when there is a next page. A
                      one-page result showed "Page 1 of 1" and two disabled
                      buttons that asked the reader to wonder about more. */}
                  {pageWindow.pageCount > 1 || !pageWindow.valid ? (
                  <nav aria-label="Mapping result pages" className="compare-pagination">
                    {!pageWindow.valid ? (
                      <p className="compare-page-recovery" role="alert">
                        That result page is not available. Showing page {pageWindow.page.toLocaleString()} of {pageWindow.pageCount.toLocaleString()}.
                      </p>
                    ) : null}
                    {pageWindow.pageCount > 1 ? (
                    <>
                    <p className="compare-pagination-caption">
                      Showing source records {pageWindow.start.toLocaleString()}–{pageWindow.end.toLocaleString()} of {visibleAggregatedRows.length.toLocaleString()}.
                      Page {pageWindow.page.toLocaleString()} of {pageWindow.pageCount.toLocaleString()}.
                    </p>
                    <div className="compare-pagination-actions">
                      <Button
                        disabled={pageWindow.page <= 1}
                        onClick={() => patchCompare({ page: pageWindow.page <= 2 ? "" : String(pageWindow.page - 1) })}
                        type="button"
                        variant="secondary"
                      >
                        Previous page
                      </Button>
                      <Button
                        disabled={pageWindow.page >= pageWindow.pageCount}
                        onClick={() => patchCompare({ page: String(pageWindow.page + 1) })}
                        type="button"
                        variant="secondary"
                      >
                        Next page
                      </Button>
                    </div>
                    <small>
                      Counts and exports cover all {visibleMappingCount.toLocaleString()} published mappings matching the current filters and search.
                    </small>
                    </>
                    ) : null}
                  </nav>
                  ) : null}
                </>
              ) : emptyKind === "none" ? (
                <section className="empty-state compare-results-empty" role="status">
                  <h3>No published mappings were found between these selections.</h3>
                  <p>This reflects the published crosswalks in the current data.</p>
                  <div className="actions">
                    <Button onClick={changeTarget} type="button" variant="secondary">
                      Compare with another
                    </Button>
                    <Button onClick={resetToSource} type="button" variant="secondary">
                      Change source
                    </Button>
                    {state.relationshipType || state.mappingSource ? (
                      <Button
                        onClick={() => patchCompare({ mappingSource: "", relationshipType: "", referencePresence: "all" })}
                        type="button"
                        variant="secondary"
                      >
                        Clear filters
                      </Button>
                    ) : null}
                  </div>
                </section>
              ) : (
                <section className="empty-state compare-results-empty">
                  <h3>
                    {emptyKind === "search"
                      ? "No published mappings match this search."
                      : "No published mappings match these filters."}
                  </h3>
                  <p>
                    {emptyKind === "search"
                      ? "Search another identifier or title to return to the current published crosswalk."
                      : "Clear the filters to return to every published mapping."}
                  </p>
                  <Button
                    onClick={() =>
                      emptyKind === "search"
                        ? patchCompare({ query: "" })
                        : patchCompare({ mappingSource: "", relationshipType: "", referencePresence: "all" })
                    }
                    type="button"
                    variant="secondary"
                  >
                    {emptyKind === "search" ? "Clear search" : "Clear filters"}
                  </Button>
                </section>
              )}

              <p className="compare-decision-boundary" role="note">
                A crosswalk documents references between publications. A missing reference does not establish a gap or mean a requirement is absent from the other publication.
              </p>

            </section>
          ) : null}
        </section>

        {mode !== "frameworks" ? <CompareScopeRail
          connectedCount={targetOptions.length}
          mappingCount={0}
          mappingSourceCount={0}
          mode={mode}
          sourceLabel={sourceLabel}
          targetLabel={targetLabel}
        /> : null}
      </section>
    </MissionPage>
  );
}

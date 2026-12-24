import { useLayoutEffect, useMemo, useState } from "react";
import { Button } from "../components/lsm";
import { ListPagination } from "../components/ListPagination";
import { RecordLink } from "../components/RecordLink";
import { SourceTextBlocks } from "../components/RecordPublishedText";
import { SourceRefList } from "../lib/compareHelpers";
import { activateCompareMode } from "../lib/compareModeState";
import { CompareModeTabs } from "../components/CompareModeTabs";
import { paginateCompareRows } from "../lib/comparePagination";
import { buildBaselineExportData, compareExportToCsv, filterBaselineRows, type BaselineResultRow } from "../lib/compareExport";
import { officialSourceFor } from "../lib/officialSource";
import { Field, MissionPage, PageHeader, SelectField } from "../lib/pagePrimitives";
import type { RuntimeBundle, ComparisonBaseline } from "../lib/runtimeLoader";
import type { ViewState } from "../lib/viewState";

const labelFor = (entry: ComparisonBaseline) =>
  `${entry.publication} — ${entry.name}${entry.version ? ` (${entry.version})` : ""}${entry.lifecycle_status ? ` · ${entry.lifecycle_status.replaceAll("_", " ")}` : ""}`;
const groupLabel = (group: string) => group === "shared" ? "Shared" : group === "only_a" ? "Only in A" : "Only in B";

export function BaselineComparison(props: {
  bundle: RuntimeBundle;
  state: Extract<ViewState, { view: "matrix" }>;
  onNavigate: (view: ViewState["view"], patch?: Partial<ViewState>, reset?: boolean, replace?: boolean) => void;
  onOpenNode: (id: string) => void;
  onRetry?: () => void;
}) {
  const { bundle, state, onNavigate, onOpenNode, onRetry } = props;
  const query = state.query || "";
  const [queryDraft, setQueryDraft] = useState(query);
  useLayoutEffect(() => setQueryDraft(query), [query]);
  const group = state.baselineGroup || "";
  const page = state.page || "1";
  const patchResults = (patch: Partial<Extract<ViewState, { view: "matrix" }>>) =>
    onNavigate("matrix", patch, false, true);
  const options = Object.entries(bundle.comparisonBaselines || {}).map(([value, entry]) => ({ value, label: labelFor(entry) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const labelA = options.find((option) => option.value === state.source)?.label || "";
  const labelB = options.find((option) => option.value === state.target)?.label || "";
  const comparison = useMemo(() => bundle.runtime.buildBaselineComparison({ baseline_a: state.source, baseline_b: state.target }),
    [bundle.runtime, state.source, state.target]);
  const ready = state.compareRun === "true" && bundle.comparisonStatus === "ready" && labelA && labelB && comparison.baseline_a && comparison.baseline_b;
  const rows: BaselineResultRow[] = useMemo(() => ready
    ? (["only_a", "shared", "only_b"] as const).flatMap((key) => comparison[key].map((entry: Omit<BaselineResultRow, "group">) => ({ ...entry, group: key })))
    : [], [comparison, ready]);
  const filtered = useMemo(() => filterBaselineRows(rows, group, query), [rows, group, query]);
  const window = paginateCompareRows(filtered, page);
  const select = (side: "source" | "target", value: string) => {
    const next = { ...state, [side]: value, page: "", query: "", baselineGroup: "", relationshipType: "", mappingSource: "" };
    onNavigate("matrix", { ...next, compareRun: next.source && next.target ? "true" : "" });
  };
  const exportCsv = () => {
    const data = buildBaselineExportData({ rows: filtered, labelA, labelB, resolveSource: (id) => bundle.runtime.getSource(id) });
    const url = URL.createObjectURL(new Blob([compareExportToCsv(data)], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = "control-atlas-baselines.csv";
    document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
  };
  return (
    <MissionPage className="compare-page" id="compare-workspace" maxWidth="workspace">
      <PageHeader primary title="Compare" eyebrow="PUBLISHED BASELINE SELECTIONS"
        summary="Find controls selected by both baselines and those selected by only one." />
      <CompareModeTabs
        mode="baselines"
        onChange={(mode) => mode !== "baselines" && onNavigate("matrix", activateCompareMode(mode))}
        showOutcomes={!labelA && !labelB}
      />
      <section className="panel" aria-label="Choose baselines">
        <div className="compare-step-fields">
          <SelectField label="Baseline A" emptyLabel="Choose a baseline" options={options} value={state.source} onChange={(value) => select("source", value)} />
          <SelectField label="Baseline B" emptyLabel="Choose a baseline" options={options} value={state.target} onChange={(value) => select("target", value)} />
        </div>
        <p>Shared means the same control record is selected by both baselines. Selection does not establish identical parameters or requirements. A control absent from a baseline is not a compliance failure.</p>
        <p>Only baselines with published control selections are listed. Use Content & revisions to compare available publication text. Historical editions without imported source content are unavailable.</p>
        {state.source && state.target && state.compareRun !== "true" ? <Button type="button" onClick={() => onNavigate("matrix", { ...state, compareRun: "true" })}>Compare baselines</Button> : null}
        {!options.length ? <p role="status">No published baseline selections are available.</p> : null}
      </section>
      {state.compareRun === "true" && state.source && state.target && !ready && !["ready", "error", "unsupported"].includes(bundle.comparisonStatus || "") ? <p role="status">Loading complete baseline selections.</p> : null}
      {bundle.comparisonStatus === "unsupported" ? <p role="status">A selected baseline is unavailable. Choose from the published baselines above.</p> : null}
      {bundle.comparisonStatus === "error" ? <section role="alert" className="notice"><p>{bundle.comparisonError}</p><Button type="button" onClick={onRetry}>Try again</Button></section> : null}
      {ready ? <section className="panel" id="compare-results" aria-labelledby="baseline-results-heading">
        <h2 id="baseline-results-heading">Baseline selections</h2>
        <p><strong>A:</strong> {labelA}<br /><strong>B:</strong> {labelB}</p>
        <p>{comparison.only_a.length.toLocaleString()} only in A · {comparison.shared.length.toLocaleString()} shared · {comparison.only_b.length.toLocaleString()} only in B</p>
        <div className="compare-step-fields">
          <SelectField label="Result group" emptyLabel="All groups" value={group}
            options={[{ value: "only_a", label: "Only in A" }, { value: "shared", label: "Shared" }, { value: "only_b", label: "Only in B" }]}
            onChange={(value) => patchResults({ baselineGroup: value, page: "" })} />
          <Field label="Search results by ID or title"><input type="search" value={queryDraft} onChange={(event) => {
            const value = event.target.value;
            setQueryDraft(value);
            patchResults({ query: value, page: "" });
          }} /></Field>
        </div>
        <p role="status">{filtered.length.toLocaleString()} controls match. CSV includes every matching result and its sources.</p>
        <Button type="button" disabled={!filtered.length} onClick={exportCsv}>Download CSV</Button>
        {!filtered.length ? <p>No controls match these filters.</p> : null}
        <ul className="source-ref-list">
          {window.rows.map((row) => <li key={row.control_node.id} className="panel" data-baseline-result={row.group}>
            <span className="label">{groupLabel(row.group)}</span>
            <p><RecordLink nodeId={row.control_node.id} onOpenNode={onOpenNode}><strong>{row.control_node.metadata?.item_id}</strong> — {row.control_node.metadata?.title}</RecordLink></p>
            {row.baseline_tailoring?.map(tailoring => <section key={tailoring.baseline_id} aria-label={`Legacy FedRAMP ${tailoring.baseline} tailoring`}>
              <h3>FedRAMP {tailoring.baseline} · historical</h3>
              {([
                ['Assignments and selections', tailoring.parameters], ['Additional requirements and guidance', tailoring.additional_requirements],
                ['Publisher parameter marker', tailoring.parameter_marker], ['Continuous monitoring periodicity', tailoring.monitoring_periodicity],
                ['Tailoring action', tailoring.action], ['Tailoring comments', tailoring.comments],
              ] as const).filter(([, value]) => value).map(([label, value]) => <div key={label}><h4>{label}</h4><SourceTextBlocks value={value!} /></div>)}
              {tailoring.action_meanings?.filter(entry => tailoring.action?.includes(entry.symbol)).map(entry => <p key={entry.symbol}>{entry.symbol}: {entry.meaning}</p>)}
              <p><a href={tailoring.source_url} target="_blank" rel="noreferrer">Legacy publisher workbook (XLSX)</a> · {tailoring.locator}</p>
            </section>)}
            <details><summary>Selection evidence</summary>
              <SourceRefList refs={row.source_refs as Array<Record<string, string>>} />
              {[...new Set(row.source_refs.map((ref) => ref.source_id || ref.sourceId || ""))].map((id) => {
                const source = bundle.runtime.getSource(id);
                const official = officialSourceFor(source);
                return official.url ? <p key={id}><a href={official.url} target="_blank" rel="noreferrer">{source?.display_name || source?.name}: {official.isArchive ? "archived copy (PDF)" : official.isSupportingReference ? "AI Assurance Toolkit" : "official source"} (opens in a new tab)</a></p> : null;
              })}
            </details>
          </li>)}
        </ul>
        <ListPagination label="Baseline results" noun="controls" {...window} total={filtered.length} onPageChange={(value) => patchResults({ page: String(value) })} />
      </section> : null}
    </MissionPage>
  );
}

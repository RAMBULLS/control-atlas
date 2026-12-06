import type { ReactNode } from "react";
import type { ViewState } from "../lib/viewState";
import { AppLink, shouldInterceptAppLink, type AppNavigate } from "./AppLink";
import { Input } from "./lsm";

export function QuickIntentCard(props: {
  title: string;
  body: string;
  icon: ReactNode;
  meta?: ReactNode;
  details?: ReactNode;
  actionLabel?: string;
  onNavigate: AppNavigate;
  onBeforeNavigate?: () => void;
  patch?: Partial<ViewState>;
  selected?: boolean;
  view: ViewState["view"];
}) {
  return (
    <div
      className={`flex flex-col border rounded-[3px] transition-[border-color,background-color,box-shadow] duration-[120ms] w-full ${props.details ? "self-start" : "h-full"} ${
        props.selected
          ? "border-[var(--ca-secondary)] bg-[color-mix(in_srgb,var(--ca-secondary)_10%,transparent)] shadow-[0_0_0_1px_var(--ca-secondary)]"
          : "border-[var(--ca-border-strong)] bg-[var(--ca-surface)] hover:bg-[var(--ca-surface-raised)]"
      }`}
      data-selected={props.selected ? "true" : undefined}
    >
    <AppLink
      className="flex flex-col flex-1 items-start text-left p-[24px] group w-full cursor-pointer"
      onClick={(event) => {
        if (shouldInterceptAppLink(event)) props.onBeforeNavigate?.();
      }}
      onNavigate={props.onNavigate}
      patch={props.patch}
      view={props.view}
    >
      {props.icon ? (
        <div className="text-[var(--ca-secondary)] mb-[16px] p-[8px] bg-[color-mix(in_srgb,var(--ca-secondary)_10%,transparent)] rounded group-hover:bg-[color-mix(in_srgb,var(--ca-secondary)_20%,transparent)] transition-colors">
          {props.icon}
        </div>
      ) : null}
      <span className="block font-mono uppercase tracking-wider text-[11px] font-bold text-[var(--ca-text)] mb-[8px]">{props.title}</span>
      <span className="block text-[var(--ca-text-muted)] text-[13px] leading-relaxed mb-[16px]">{props.body}</span>
      {props.meta ? (
        <div className="flex flex-wrap gap-[6px] mb-[12px]">{props.meta}</div>
      ) : null}
      {props.actionLabel ? (
        <span className="mt-auto text-[var(--ca-accent-text)] text-[12px] font-medium flex items-center gap-[4px] group-hover:translate-x-1 transition-transform">
          {props.actionLabel}
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14"></path><path d="m12 5 7 7-7 7"></path></svg>
        </span>
      ) : null}
    </AppLink>
    {props.details ? (
      <details className="template-card-disclosure">
        <summary>Setup and use</summary>
        <div className="template-card-details">{props.details}</div>
      </details>
    ) : null}
    </div>
  );
}

export function CatalogFilterBar(props: {
  category: string;
  categoryOptions: string[];
  countLabel: string;
  onCategoryChange: (value: string) => void;
  onQueryChange: (value: string) => void;
  query: string;
  queryPlaceholder: string;
}) {
  return (
    <div className="mb-[var(--ca-space-4)] p-[var(--ca-space-4)] bg-[var(--ca-surface-raised)] border border-[var(--ca-border-strong)] rounded-[3px]">
      <div className="flex flex-col md:flex-row gap-[var(--ca-space-4)] md:items-center justify-between mb-[var(--ca-space-3)]">
        <p className="text-[13px] text-[var(--ca-text)] m-0">{props.countLabel}</p>
        <div className="w-full md:w-[320px]">
          <Input
            aria-label="Search"
            onChange={(event) => props.onQueryChange(event.target.value)}
            placeholder={props.queryPlaceholder}
            type="search"
            value={props.query}
          />
        </div>
      </div>
      <div
        aria-label="Filter by category"
        className="flex gap-[8px] flex-wrap"
        role="group"
      >
        <button
          aria-pressed={props.category === ""}
          type="button"
          className={`inline-flex items-center min-h-[44px] px-[12px] py-[4px] border rounded font-mono text-[10px] uppercase tracking-wider transition-colors cursor-pointer ${
            props.category === ""
              ? "border-[var(--ca-info)] text-[var(--ca-text)] bg-[color-mix(in_srgb,var(--ca-info)_20%,transparent)]"
              : "border-[var(--ca-border-strong)] text-[var(--ca-text)] bg-[var(--ca-surface)] hover:bg-[var(--ca-surface-raised)]"
          }`}
          onClick={() => props.onCategoryChange("")}
        >
          All categories
        </button>
        {props.categoryOptions.map((option) => (
          <button
            key={option}
            aria-pressed={props.category === option}
            type="button"
            className={`inline-flex items-center min-h-[44px] px-[12px] py-[4px] border rounded font-mono text-[10px] uppercase tracking-wider transition-colors cursor-pointer ${
              props.category === option
                ? "border-[var(--ca-info)] text-[var(--ca-text)] bg-[color-mix(in_srgb,var(--ca-info)_20%,transparent)]"
                : "border-[var(--ca-border-strong)] text-[var(--ca-text)] bg-[var(--ca-surface)] hover:bg-[var(--ca-surface-raised)]"
            }`}
            onClick={() => props.onCategoryChange(option)}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}

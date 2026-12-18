import { Fragment } from "react";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import { canonicalBreadcrumbForNode } from "../lib/canonicalBreadcrumb";
import type { ViewState } from "../lib/viewState";
import { AppLink, type AppNavigate } from "./AppLink";

export function CanonicalBreadcrumb(props: {
  bundle: RuntimeBundle;
  nodeId: string;
  onNavigate: AppNavigate;
  publication?: { view: "catalog-detail" | "library-detail"; patch: Partial<ViewState> };
  recordLabel?: string;
  currentLabelHidden?: boolean;
}) {
  const breadcrumb = canonicalBreadcrumbForNode(
    props.bundle,
    props.nodeId,
    props.recordLabel,
  );
  if (!breadcrumb.text) return null;
  return (
    <nav aria-label="Canonical breadcrumb" className="canonical-breadcrumb" data-canonical-breadcrumb={breadcrumb.text}>
      {breadcrumb.items.map((label, index) => (
        <Fragment key={`${index}:${label}`}>
          {index > 0 && !(props.currentLabelHidden && index === breadcrumb.items.length - 1) ? <span aria-hidden="true"> › </span> : null}
          {index === breadcrumb.publicationIndex && props.publication ? (
            <AppLink onNavigate={props.onNavigate} patch={props.publication.patch} view={props.publication.view}>
              {label}
            </AppLink>
          ) : (
            <span className={props.currentLabelHidden && index === breadcrumb.items.length - 1 ? "visually-hidden" : undefined} aria-current={index === breadcrumb.items.length - 1 ? "page" : undefined}>{label}</span>
          )}
        </Fragment>
      ))}
    </nav>
  );
}

import * as Dialog from "@radix-ui/react-dialog";
import { IconExternalLink } from "@tabler/icons-react";

import { displayNameFor } from "../../app/display-names.mjs";
import { publicationNextActions, type PublicationNextAction } from "../lib/publicationActions";
import {
  publicationTrustFor,
  recordedBasisFor,
  recordedBasisNoteFor,
  type PublicationTrust,
} from "../lib/publicationIdentity";
import type { RuntimeBundle } from "../lib/runtimeLoader";
import type { ViewState } from "../lib/viewState";
import { useResearchPane } from "./useResearchPane";
import { AppLink } from "./AppLink";
import { AtlasTag } from "./AtlasTag";
import { ButtonLink } from "./lsm/Button";
import {
  FreshnessValue,
  inlineLabel,
  LifecycleStatus,
  LimitationList,
  publisherLine,
  SourceDates,
  VersionValue,
} from "./PublicationTrust";

type Navigate = (view: ViewState["view"], patch?: Partial<ViewState>) => void;

/** Compare pairs shown inline before pointing at Compare for the rest. */
const COMPARE_LIMIT = 6;
const PRIMARY_LIMITATIONS = new Set([
  "held_for_review", "check_older_than_window", "superseded_upstream",
  "update_pending", "review_incomplete", "records_excluded",
]);

function openInNewTab(name: string) {
  return <span className="visually-hidden"> for {name} (opens in a new tab)</span>;
}

export function PublicationOverview(props: {
  bundle: RuntimeBundle;
  catalog: any;
  trust: PublicationTrust;
  records: any[];
  recordLabel: string;
  tierCount: number;
  tierLabelPlural: string;
  catalogAtlasTagIds: string[];
  scopeName?: string;
  scopeFacts?: string;
  onNavigate: Navigate;
}) {
  const { bundle, catalog, trust, records, recordLabel, onNavigate } = props;
  const pane = useResearchPane();
  const composite = catalog.id === "nist-zt";
  const heading = composite ? "NIST zero trust architecture and implementations" : trust.practitionerName;
  const constituentSources = composite ? [...new Set(records.map(record => record.source_id))]
    .map(id => bundle.runtime.getSource(id)).filter(Boolean) : [];
  const compositeScope = "SP 800-207 architecture, SP 800-207A cloud-native access control, and SP 1800-35 implementation examples.";

  const recordsReady = bundle.catalogRecordsReady !== false;
  const recordCount = Number(catalog.leaf_record_count ?? catalog.node_count ?? 0);
  const actions = publicationNextActions({ trust, recordLabel, recordCount, mappingSources: bundle.mappingSources || {} });
  const official = actions.find((action) => action.kind === "official");
  const compares = actions.filter((action): action is Extract<PublicationNextAction, { kind: "compare" }> => action.kind === "compare");
  const journeys = actions.filter((action): action is Extract<PublicationNextAction, { kind: "journey" }> => action.kind === "journey");
  const templates = actions.filter((action): action is Extract<PublicationNextAction, { kind: "template" }> => action.kind === "template");

  const kinds = new Map<string, number>();
  for (const record of records) kinds.set(record.node_type || "record", (kinds.get(record.node_type || "record") || 0) + 1);
  const kindRows = [...kinds.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const basis = (trust.catalogId ? recordedBasisFor(trust.catalogId) : [])
    .map((sourceId) => bundle.runtime.getSource(sourceId))
    .filter(Boolean)
    .map((source: any) => publicationTrustFor({ source }));
  const basisNote = trust.catalogId ? recordedBasisNoteFor(trust.catalogId) : "";
  const crossConnected = Number(catalog.cross_catalog_connected_count || 0);
  const primaryLimitations = trust.limitations.filter((limitation) => PRIMARY_LIMITATIONS.has(limitation.code));
  const otherLimitations = trust.limitations.filter((limitation) => !PRIMARY_LIMITATIONS.has(limitation.code));
  const publicationFacts = (
    <dl aria-label="Publication status" className="catalog-trust-facts" data-route-primary-support="true">
      {!composite ? <div><dt>Version</dt><dd><VersionValue version={trust.version} /></dd></div> : null}
      <div><dt>Status</dt><dd><LifecycleStatus lifecycle={trust.lifecycle} /></dd></div>
      {!composite ? <div><dt>Source freshness</dt><dd><FreshnessValue freshness={trust.freshness} /></dd></div> : null}
      <div><dt>In Control Atlas</dt><dd>{recordCount.toLocaleString()} {inlineLabel(recordLabel)}</dd></div>
    </dl>
  );

  return (
    <Dialog.Root open={pane.open} onOpenChange={pane.setOpen}>
      <header className="catalog-detail-hero catalog-detail-hero--compact" data-publication-composite={composite || undefined} data-publication-identity={catalog.id} data-route-primary-header="true">
        <h1 data-route-primary-copy="true" title={props.scopeName}>
          {props.scopeName?.replace(/Security Technical Implementation Guide$/i, "STIG") || heading}
        </h1>
        {props.scopeName ? <p className="catalog-benchmark-scope">{trust.practitionerName}{props.scopeFacts ? ` · ${props.scopeFacts}` : ""}</p> : null}
        {!props.scopeName && !composite && trust.showsOfficialTitle ? (
          <p className="catalog-official-title" data-official-title="">
            <span className="catalog-official-title__label">Official title</span>{" "}
            <span>{trust.officialTitle}</span>
          </p>
        ) : null}
        {composite ? <p className="catalog-synopsis">{compositeScope}</p> : null}
        {!props.scopeName ? publicationFacts : null}
        {trust.lifecycle.note ? <p className="publication-fact-detail">{trust.lifecycle.note}</p> : null}
        <LimitationList limitations={primaryLimitations} />
        <div className="catalog-source-actions" data-route-primary-support="true">
          {!composite && official && official.kind === "official" ? (
            <ButtonLink className="catalog-source-link" href={official.url} rel="noreferrer" target="_blank" variant="secondary">
              {official.label}
              {openInNewTab(trust.officialTitle)}
              <IconExternalLink aria-hidden="true" size={16} />
            </ButtonLink>
          ) : null}
          {constituentSources.map((source: any) => <ButtonLink className="catalog-source-link" key={source.id}
            href={source.artifact_url} target="_blank" rel="noopener noreferrer" variant="secondary">
            {source.name}{source.version ? ` (${source.version})` : ""}{openInNewTab(source.name)}
          </ButtonLink>)}
          <AppLink className="catalog-source-details" onNavigate={onNavigate} patch={{ source: trust.sourceId } as Partial<ViewState>} view="sources">
            {composite ? "SP 800-207 source details" : "Source details"}
          </AppLink>
          <Dialog.Trigger className="publication-info" aria-label="Details for this publication">Details</Dialog.Trigger>
        </div>
      </header>

      <Dialog.Portal>
        <Dialog.Overlay className="research-scrim" />
        <Dialog.Content onCloseAutoFocus={pane.onCloseAutoFocus} className="research-pane" aria-describedby={undefined}>
          <Dialog.Close className="close-pane" aria-label="Close publication details">×</Dialog.Close>
          <Dialog.Title>{props.scopeName || heading}</Dialog.Title>
        {trust.publisher ? (
          <p className="catalog-publisher" data-route-primary-copy="true">
            <span className="catalog-publisher__label">Published by</span> {publisherLine(trust)}
          </p>
        ) : null}

      <section aria-labelledby="catalog-about-title" className="catalog-about" data-publication-about={catalog.id}>
        <h2 className="visually-hidden" id="catalog-about-title">About {heading}</h2>

        {props.scopeName && trust.showsOfficialTitle ? <p className="catalog-official-title">{trust.officialTitle}</p> : null}
        {props.scopeName ? publicationFacts : null}
        {trust.summary ? <p className="catalog-synopsis">{composite ? compositeScope : trust.summary}</p> : null}
        {props.catalogAtlasTagIds.length > 0 ? (
          <div className="related-in-atlas__tags related-in-atlas__tags--inline">
            {props.catalogAtlasTagIds.map((tagId) => (
              <AtlasTag key={tagId} onNavigate={onNavigate} showIdentity size="sm" tagId={tagId} />
            ))}
          </div>
        ) : null}
        {trust.catalogId ? (
          <AppLink onNavigate={onNavigate} patch={{ atlasFramework: trust.catalogId } as Partial<ViewState>} view="atlas-map">
            See it on the Atlas
          </AppLink>
        ) : null}

        {compares.length || journeys.length || templates.length ? (
          <section aria-labelledby="catalog-next-title" className="catalog-about__work">
            <h3 id="catalog-next-title">Work with it</h3>
            <div className="catalog-work-groups">
              {compares.length ? (
                <div className="catalog-work-group">
                  <h4>Published crosswalks</h4>
                  <ul className="catalog-next-list">
                    {compares.slice(0, COMPARE_LIMIT).map((action) => (
                      <li key={action.target}>
                        <AppLink onNavigate={onNavigate} patch={{ crosswalk: "relationships", intent: "frameworks", source: trust.catalogId, target: action.target, compareRun: "true" } as Partial<ViewState>} view="matrix">{action.label}</AppLink>
                        <small>Evidence: {action.via}</small>
                      </li>
                    ))}
                  </ul>
                  {compares.length > COMPARE_LIMIT ? <p><AppLink onNavigate={onNavigate} patch={{ crosswalk: "relationships", intent: "frameworks", source: trust.catalogId } as Partial<ViewState>} view="matrix">All {compares.length} crosswalks in Compare</AppLink></p> : null}
                </div>
              ) : null}
              {journeys.length ? (
                <div className="catalog-work-group">
                  <h4>Atlas journeys</h4>
                  <ul className="catalog-next-list">
                    {journeys.map((action) => (
                      <li key={action.journeyId}><AppLink onNavigate={onNavigate} patch={{ atlasJourney: action.journeyId } as Partial<ViewState>} view="atlas-map">{action.label}</AppLink></li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {templates.length ? (
                <div className="catalog-work-group">
                  <h4>Templates that cite it</h4>
                  <ul className="catalog-next-list">
                    {templates.map((action) => (
                      <li key={action.templateName}><AppLink onNavigate={onNavigate} patch={{ buildSection: "documents", templateType: action.templateName } as Partial<ViewState>} view="templates">{action.label}</AppLink></li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        <div className="catalog-about__reference">
          <section aria-labelledby="catalog-indexes-title" className="catalog-about__panel">
            <h3 id="catalog-indexes-title">What Control Atlas indexes</h3>
            {recordsReady && kindRows.length ? (
              <ul className="catalog-kind-list">
                {kindRows.map(([kind, count]) => (
                  <li key={kind}><strong>{count.toLocaleString()}</strong> {pluralKind(kind, count)}</li>
                ))}
              </ul>
            ) : (
              <p><strong>{recordCount.toLocaleString()}</strong> {inlineLabel(recordLabel)}</p>
            )}
            {props.tierCount > 1 ? <p>The publisher groups these records into {props.tierCount.toLocaleString()} {props.tierLabelPlural}.</p> : null}
            {crossConnected > 0 ? (
              <p>{crossConnected.toLocaleString()} {crossConnected === 1 ? "record connects" : "records connect"} to other publications through published relationships.</p>
            ) : (
              <p>No published relationships connect these records to other publications.</p>
            )}
            {trust.coverageNote ? <p className="catalog-coverage-note">{trust.coverageNote}</p> : null}
          </section>

          <section aria-labelledby="catalog-source-title" className="catalog-about__panel">
            <h3 id="catalog-source-title">Edition and freshness</h3>
            {/* A version the publisher does not state is already a known limitation
                below; saying it here as well printed the same sentence twice. */}
            {trust.version.state !== "recorded" && trust.version.state !== "retrieval_dated" && trust.version.state !== "not_stated" && trust.version.detail ? <p className="publication-fact-detail">{trust.version.detail}</p> : null}
            <SourceDates trust={trust} />
            {otherLimitations.length ? (
              <>
                <h4>Known limitations</h4>
                <LimitationList limitations={otherLimitations} />
              </>
            ) : null}
          </section>
        </div>

        {basis.length || basisNote ? (
          <section aria-labelledby="catalog-basis-title" className="catalog-about__basis">
            <h3 id="catalog-basis-title">Recorded policy basis</h3>
            {/* The intro promises a list. With no policy recorded it promised
                one and delivered a note, which read as a missing section. */}
            {basis.length ? (
              <p className="catalog-basis-intro">Policy cited as the basis for this publication. It does not decide whether the publication applies to you.</p>
            ) : null}
            {basis.length ? (
              <ul className="catalog-basis-list">
                {basis.map((policy) => (
                  <li key={policy.sourceId}>
                    <AppLink onNavigate={onNavigate} patch={{ source: policy.sourceId, layer: "policy" } as Partial<ViewState>} view="sources">{policy.practitionerName}</AppLink>
                    {policy.showsOfficialTitle ? <small>{policy.officialTitle}</small> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {basisNote ? <p>{basisNote}</p> : null}
          </section>
        ) : null}
      </section>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function pluralKind(kind: string, count: number): string {
  const label = inlineLabel(displayNameFor("node_type", kind));
  if (count === 1) return label;
  if (/(s|x|ch|sh)$/.test(label)) return `${label}es`;
  if (/[^aeiou]y$/.test(label)) return `${label.slice(0, -1)}ies`;
  return `${label}s`;
}

import { publishedReferenceDestination, submittedReferenceDestination } from "../../shared/published-reference-destinations.mjs";
import { displayNameFor } from "../../app/display-names.mjs";
import React, { createContext, Fragment, useCallback, useContext, useId, useState, type ReactNode } from "react";
import { RECORD_FACT_LABELS } from "../../shared/record-fact-labels.mjs";
import { translateMicrosoftZtCategory } from "../../shared/microsoft-zt-category-labels.mjs";
import { parseControlContext } from "../../shared/record-control-context.mjs";
import { buildSourceTextPresentation, readableSourceParagraphs, isValidSourceTextPresentation, type PublisherClause } from "../../shared/source-text-presentation.mjs";
import { catalogDisplayNameFor } from "../lib/catalogProfiles";
import { formatSourceDate } from "../lib/sourcePresentation";
import { AppLink, type AppNavigate } from "./AppLink";
import { Button } from "./lsm";
import { formatRelationshipLabel, useCopyFeedback } from "../lib/recordPrimitives";

/**
 * Publisher-text rendering, shared by every surface that shows what a record
 * actually says.
 *
 * This used to live inside ObjectDetailPage, which is why the Atlas focused
 * record could only ever show a title and a connection count: the renderer for
 * the published statement was not reachable from there. Both surfaces now read
 * the same presentation contract through the same components, so a record says
 * the same thing wherever you meet it.
 */

export type PublisherCitationEntry = { title: string; url: string };

/**
 * Publisher citations for the record currently being rendered.
 *
 * MITRE writes `(Citation: <key>)` into technique prose, where the key is an
 * internal `source_name`. It used to be printed verbatim - 3,272 times across
 * 789 of 874 ATT&CK records - producing text like "...and remote
 * desktop.Source: volexity_0day_sophos_FW Compromised credentials...": a raw
 * identifier in user-facing copy, no link, and a sentence broken by a missing
 * separator.
 *
 * The ingestion now carries each record's own resolved references, so the
 * marker becomes a numbered link the way ATT&CK's own site presents it. A key
 * MITRE never published a reference for renders as nothing at all rather than
 * as a key no reader can follow.
 */
const PublisherCitationContext = createContext<Record<string, PublisherCitationEntry>>({});
const PublisherControlReferenceContext = createContext<{
  targets: Record<string, string>;
  onNavigate?: AppNavigate;
  hasRecord?: (id: string) => boolean;
}>({ targets: {} });

export function PublisherCitationProvider(props: { citations: Record<string, PublisherCitationEntry>; children: ReactNode }) {

  return <PublisherCitationContext.Provider value={props.citations}>{props.children}</PublisherCitationContext.Provider>;
}

function PublisherCitation(props: { citationKey: string }) {

  const citations = useContext(PublisherCitationContext);
  const resolved = citations[props.citationKey];
  const position = Object.keys(citations).indexOf(props.citationKey) + 1;

  // The publisher cited something here. Until the corpus carries the resolved
  // reference the marker stays, unnumbered and unlinked, rather than vanishing:
  // erasing it would quietly drop a fact the publisher wrote. What never
  // appears either way is the internal source_name key.
  if (!resolved) {
    return (
      <cite className="publisher-citation">
        <span aria-label="Publisher cited a source here">[ref]</span>
      </cite>
    );
  }

  const marker = position > 0 ? `[${position}]` : "[ref]";
  return (
    <cite className="publisher-citation">
      {resolved.url ? (
        <a
          aria-label={`Publisher reference: ${resolved.title}`}
          href={resolved.url}
          rel="noopener noreferrer"
          target="_blank"
          title={resolved.title}
        >
          {marker}
        </a>
      ) : (
        <span title={resolved.title}>{marker}</span>
      )}
    </cite>
  );
}

const ODP_PATTERN = /\[(?:Assignment|Selection)[^\]]*\]/g;

const PUBLISHER_INLINE_PATTERN = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\((?:[^()\n]|\([^()\n]*\))*\)|\(Citation:\s*[^)]+\)|\[(?:Assignment|Selection)[^\]]*\])/g;

function PublisherControlReference({ anchor, label }: { anchor: string; label: string }) {

  const { targets, onNavigate } = useContext(PublisherControlReferenceContext);
  const node = targets[anchor.toLowerCase()];
  if (typeof node !== "string" || !onNavigate) return label;
  return <AppLink onNavigate={onNavigate} patch={{ node }} view="library-detail">{label}</AppLink>;
}

function renderOdpText(text: string): ReactNode {
  if (!text) return text;
  const parts = text.split(ODP_PATTERN);
  const matches = text.match(ODP_PATTERN) || [];
  if (matches.length === 0) return text;
  const nodes: ReactNode[] = [];
  parts.forEach((part, index) => {
    if (part) nodes.push(<Fragment key={`t-${index}`}>{part}</Fragment>);
    if (index < matches.length) {
      nodes.push(
        <span className="odp-param" key={`m-${index}`}>
          {matches[index]}
        </span>,
      );
    }
  });
  return nodes;
}

function renderPublisherInlineText(text: string): ReactNode {
  if (!text) return text;
  const parts = text.replace(/\[\^(\d+)\]/g, '[$1]').split(PUBLISHER_INLINE_PATTERN);
  return parts.map((part, index) => {
    if (!part) return null;
    if (/^\[(?:Assignment|Selection)[^\]]*\]$/.test(part)) {
      return <span className="odp-param" key={`odp-${index}`}>{part}</span>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code className="publisher-inline-code" key={`code-${index}`}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={`strong-${index}`}>{part.slice(2, -2)}</strong>;
    }
    const link = part.match(/^\[([^\]\n]+)\]\(([^\n]*)\)$/);
    if (link) {
      const destination = link[2].trim();
      if (/^https?:\/\/[^\s]+$/.test(destination)) {
        try {
          const url = new URL(destination);
          if (!url.username && !url.password) return <a href={destination} key={`link-${index}`} rel="noopener noreferrer" target="_blank">{link[1]}</a>;
        } catch { /* Keep the citation label if the source link is malformed. */ }
      }
      if (/^#[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(destination) || !destination) {
        return <PublisherControlReference anchor={destination ? destination.slice(1) : link[1]} key={`control-ref-${index}`} label={link[1]} />;
      }
      return <Fragment key={`unavailable-link-${index}`}>{link[1]}</Fragment>;
    }
    const citation = part.match(/^\(Citation:\s*([^)]+)\)$/);
    if (citation) {
      return <PublisherCitation citationKey={citation[1].trim()} key={`citation-${index}`} />;
    }
    return <Fragment key={`text-${index}`}>{part}</Fragment>;
  });
}

function CopyableCodeSnippet(props: { value: string }) {
  const { copy, copied, failed } = useCopyFeedback(props.value);
  return (
    <div className="source-code-snippet" data-source-code-snippet>
      <div className="source-code-snippet__header">
        <span>Command or configuration</span>
        <Button
          onClick={() => void copy(props.value)}
          type="button"
          variant="secondary"
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <div aria-live="polite" className={failed ? "support-meta" : "visually-hidden"}>
        {failed ? "Could not copy. Select the text below to copy it manually." : copied ? "Snippet copied to clipboard" : ""}
      </div>
      <pre><code>{props.value}</code></pre>
    </div>
  );
}

function PublisherClauseList(props: { text: string; clauses: PublisherClause[] }) {

  return (
    <ol className="source-procedure-list source-clause-list" role="list">
      {props.clauses.map((clause) => (
        <li data-source-clause={clause.id} data-source-clause-label={clause.label} key={clause.id}>
          {clause.label ? <strong>{clause.label}{" "}</strong> : null}
          {clause.start !== undefined ? renderPublisherInlineText(props.text.slice(clause.start, clause.end)) : null}
          {clause.children.length ? <PublisherClauseList clauses={clause.children} text={props.text} /> : null}
        </li>
      ))}
    </ol>
  );
}

export function SourceTextBlocks(props: { value: string; presentation?: any }) {

  const text = String(props.value || "");
  const resolvedPresentation = isValidSourceTextPresentation(text, props.presentation)
    ? props.presentation
    : buildSourceTextPresentation(text);
  const blocks = resolvedPresentation.blocks;
  const rendered: ReactNode[] = [];

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (block.kind === "clauses") {
      if (block.roots.length > 1 || block.roots[0].label) {
        rendered.push(<PublisherClauseList clauses={block.roots} key="statement" text={text} />);
      } else {
        const root = block.roots[0];
        if (root.start !== undefined) rendered.push(<p key={root.id}>{renderPublisherInlineText(text.slice(root.start, root.end))}</p>);
        if (root.children.length) rendered.push(<PublisherClauseList clauses={root.children} key="statement" text={text} />);
      }
      continue;
    }
    if (block.kind === "code") {
      rendered.push(
        <CopyableCodeSnippet
          key={`code-${block.start}-${index}`}
          value={text.slice(block.start, block.end)}
        />,
      );
      continue;
    }
    if (block.kind === "list") {
      const List = block.ordered ? "ol" : "ul";
      const followingCode = blocks[index + 1]?.kind === "code"
        ? blocks[index + 1]
        : null;
      rendered.push(
        <List
          className={`source-procedure-list${followingCode ? " source-procedure-list--with-code" : ""}`}
          key={`list-${index}`}
        >
          {block.items.map((item: any, itemIndex: number) => {
            const isCodeStep = Boolean(followingCode) && itemIndex === block.items.length - 1;
            return (
              <li className={isCodeStep ? "source-procedure-list__code-step" : undefined} key={`${item.start}-${itemIndex}`}>
                <span>{renderPublisherInlineText(text.slice(item.start, item.end))}</span>
                {isCodeStep && followingCode ? (
                  <CopyableCodeSnippet value={text.slice(followingCode.start, followingCode.end)} />
                ) : null}
              </li>
            );
          })}
        </List>,
      );
      if (followingCode) index += 1;
      continue;
    }
    rendered.push(
      ...readableSourceParagraphs(text.slice(block.start, block.end)).map((paragraph: string, part: number) =>
        <p key={`paragraph-${block.start}-${index}-${part}`}>{renderPublisherInlineText(paragraph)}</p>),
    );
  }

  return (
    <div className="source-text-blocks">{rendered}</div>
  );
}

type PublisherTableCell = {
  text: string;
  header?: boolean;
  scope?: "row" | "col" | "rowgroup" | "colgroup";
  col_span?: number;
  row_span?: number;
};

type PublisherTableBlock = {
  caption?: string;
  rows: PublisherTableCell[][];
  header_row_count?: number;
};

function PublisherTable({ block, sectionTitle }: { block: PublisherTableBlock; sectionTitle?: string }) {

  const captionId = useId();
  function renderRows(rows: PublisherTableCell[][], header: boolean) {
    return rows.map((row, rowIndex) => (
      <tr key={rowIndex}>
        {row.map((cell, cellIndex) => {
          const Cell = cell.header ? "th" : "td";
          return (
            <Cell
              colSpan={cell.col_span}
              key={cellIndex}
              rowSpan={cell.row_span}
              scope={cell.header ? cell.scope || (header && !cell.col_span ? "col" : undefined) : undefined}
            >
              {renderPublisherInlineText(cell.text)}
            </Cell>
          );
        })}
      </tr>
    ));
  }

  const headerCount = block.header_row_count || 0;
  return (
    <div
      aria-label={block.caption ? undefined : sectionTitle ? `Table in ${sectionTitle}` : "Published table"}
      aria-labelledby={block.caption ? captionId : undefined}
      className="table-scroll publisher-table-scroll"
      role="region"
      tabIndex={0}
    >
      <table className="source-table">
        {block.caption ? <caption id={captionId}>{renderPublisherInlineText(block.caption)}</caption> : null}
        {headerCount > 0 ? <thead>{renderRows(block.rows.slice(0, headerCount), true)}</thead> : null}
        <tbody>{renderRows(block.rows.slice(headerCount), false)}</tbody>
      </table>
    </div>
  );
}

function StructuredPublisherSections(props: { value: any[]; repeatedIntroduction?: string }) {

  const introductionSection = props.repeatedIntroduction
    ? props.value.findIndex((section) => section.structured_content?.some(
        (block: any) => block.type === "paragraph" && block.text === props.repeatedIntroduction,
      ))
    : -1;
  return (
    <div className="publisher-structured-sections">
      {props.value.map((section, sectionIndex) => {
        const blocks = section.structured_content || [];
        const introductionIndex = sectionIndex === introductionSection
          ? blocks.findIndex((block: any) => block.type === "paragraph" && block.text === props.repeatedIntroduction)
          : -1;
        if (introductionIndex === 0 && blocks.length === 1) return null;
        return (
          <section key={section.id || section.locator || sectionIndex}>
            {section.title ? <h3>{section.title}</h3> : null}
            {blocks.map((block: any, blockIndex: number) => {
              if (blockIndex === introductionIndex) return null;
              const key = `${section.id || sectionIndex}-${blockIndex}`;
              if (block.type === "table") {
                return <PublisherTable block={block} key={key} sectionTitle={section.title} />;
              }
              if (block.type === "ordered_list" || block.type === "unordered_list") {
                const List = block.type === "ordered_list" ? "ol" : "ul";
                return (
                  <List className="source-structured-list" key={key}>
                    {(block.items || []).map((item: string, itemIndex: number) => (
                      <li key={`${key}-${itemIndex}`}>{renderPublisherInlineText(item)}</li>
                    ))}
                  </List>
                );
              }
              if (block.type === "code") {
                return <CopyableCodeSnippet key={key} value={String(block.text || "")} />;
              }
              return <p key={key}>{renderPublisherInlineText(String(block.text || ""))}</p>;
            })}
          </section>
        );
      })}
    </div>
  );
}

function ControlContextContent(props: { value: string; presentation?: any }) {

  const entries = parseControlContext(props.value);
  // Text with no parameter notation keeps the publisher's own text blocks.
  if (!entries.some((entry) => entry.kind === "parameter")) return <SourceTextBlocks presentation={props.presentation} value={props.value} />;
  const groups: Array<typeof entries> = [];
  for (const entry of entries) {
    const last = groups[groups.length - 1];
    if (last && last[0].kind === entry.kind && entry.kind === "parameter") last.push(entry);
    else groups.push([entry]);
  }
  return (
    <>
      {groups.map((group, index) => group[0].kind === "parameter" ? (
        <ul className="source-structured-list" key={index}>
          {group.map((entry) => entry.kind === "parameter" ? (
            <li key={entry.id}><strong>{entry.label}</strong> — {entry.value} <code aria-label={`Publisher identifier ${entry.id}`}>{entry.id}</code></li>
          ) : null)}
        </ul>
      ) : group.map((entry, position) => entry.kind === "guidance" ? <p key={`${index}:${position}`}>{entry.text}</p> : null))}
    </>
  );
}

function PublishedReference({ reference }: { reference: any }) {

  const context = useContext(PublisherControlReferenceContext);
  if (!reference || typeof reference !== "object") return <li>Reference text is unavailable.</li>;
  if (reference && ("text" in reference || "links" in reference)) {
    if (typeof reference.text !== "string") return <li>Reference text is unavailable.</li>;
    return <li>
      <p>{renderPublisherInlineText(reference.text)}</p>
      {Array.isArray(reference.links) && reference.links.length ? <ul>{reference.links.map((link: { title?: string; url?: string } | null, index: number) =>
        <li key={index}>{typeof link?.url === "string" && /^https?:\/\//.test(link.url)
          ? <a href={link.url} target="_blank" rel="noopener noreferrer">{link.title || link.url}</a>
          : link?.title || "Reference link is unavailable."}</li>,
      )}</ul> : null}
    </li>;
  }
  const label = [reference.creator, reference.title, reference.version ? `Version ${reference.version}` : "", reference.index].filter(Boolean).join(" · ");
  const destination = publishedReferenceDestination(reference, id => Boolean(context.hasRecord?.(id)) || Object.values(context.targets).includes(id));
  if (!destination) return <li>{reference.location ? <a href={reference.location} rel="noopener noreferrer" target="_blank">{label}</a> : label}</li>;
  return <li data-publisher-location={reference.location}>
    <p>{label}</p><p>{destination.purpose}</p>
    {destination.node && context.onNavigate
      ? <AppLink view="library-detail" patch={{ node: destination.node }} onNavigate={context.onNavigate}>{reference.index}</AppLink>
      : destination.fallback ? <a href={destination.fallback} rel="noopener noreferrer" target="_blank">{destination.label}</a> : null}
    <p>{destination.note}</p>
  </li>;
}

function isExactUrl(value: string, expectedOrigin: string, expectedPath: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.origin === expectedOrigin && parsed.pathname === expectedPath && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

function PublisherWithdrawal({ value }: { value: { status: string; subject?: string; published_notice?: string; published_relationship?: string; publication_url?: string; references: Array<{ relationship: string; href: string; label?: string; locations?: string[]; target_id?: string; target_catalog?: string; clause_id?: string; cited_id?: string; cited_catalog?: string; citation_url?: string }> } }) {

  const context = useContext(PublisherControlReferenceContext);
  return <>
    <p>NIST lists this {value.subject === 'control' ? 'control' : 'requirement'} as withdrawn.</p>
    {value.published_notice && !value.references.length ? <SourceTextBlocks value={value.published_notice} /> : null}
    <ul className="source-structured-list">{value.references.map((reference, index) => {
      const relationship = reference.target_id ? value.published_relationship || reference.relationship : reference.relationship;
      const label = reference.cited_id ? 'Cited SP 800-171 Rev. 3 requirement' : ['incorporated_into', 'incorporated-into'].includes(relationship) ? 'Incorporated into'
        : ['addressed_by', 'addressed-by'].includes(relationship) ? 'Addressed by' : relationship === 'moved-to' ? 'Moved to' : 'External reference';
      const catalog = reference.target_catalog || reference.cited_catalog;
      const item = reference.target_id || reference.cited_id;
      const node = catalog && item ? `${catalog}:${item}` : '';
      const bound = node && context.targets[String(reference.href).toLowerCase()] === node;
      const available = node && (bound || (!reference.clause_id && Boolean(context.hasRecord?.(node))));
      const sourceLabel = reference.label === 'SP_800_171_3_0_0'
        && Array.isArray(reference.locations)
        && reference.locations.some((url) => isExactUrl(url, 'https://csrc.nist.gov', '/pubs/sp/800/171/r3/final'))
        ? 'NIST SP 800-171 Rev. 3' : reference.label;
      const fallback = reference.citation_url || value.publication_url;
      return <li key={`${reference.relationship}:${reference.href}:${index}`}>
        {label}{' '}{available && context.onNavigate
          ? <AppLink view="library-detail" patch={{ node }} onNavigate={context.onNavigate}>{reference.label || reference.href}</AppLink>
          : available ? <a href={`#/record/${encodeURIComponent(catalog!)}/${encodeURIComponent(item!)}`}>{reference.label || reference.href}</a>
            : reference.locations?.length ? reference.locations.filter((url) => /^https?:\/\//.test(url)).map((url) => <a href={url} key={url} target="_blank" rel="noopener noreferrer">{sourceLabel || reference.href}</a>)
              : /^https?:\/\//.test(reference.href) ? <a href={reference.href} target="_blank" rel="noopener noreferrer">{sourceLabel || reference.href}</a>
                : <span>{sourceLabel || reference.href}</span>}
        {node && !available ? <p>This requirement is not available here.{fallback ? <> <a href={fallback} target="_blank" rel="noopener noreferrer">Open the NIST publication</a></> : null}</p> : null}
      </li>;
    })}</ul>
  </>;
}

type CuiRegistryContent = {
  designation?: string; banner_marking?: string | null; banner_marking_context?: string | null;
  category_marking?: string | null; alternative_banner_markings?: Record<string, string>;
  detail_url?: string; authorities?: Array<{
    authority_citation: string; authority_url?: string | null; basic_or_specified?: string;
    banner_marking?: string | null; sanctions?: string | null;
  }>;
};

const FEDRAMP_SCOPE_LABELS: Record<string, string> = {
  statement: "Statement", force: "Force (where applicable)", applicable: "Publisher applicability",
  effective: "Effective", guidance: "Guidance", parameters: "Parameters", note: "Note", notes: "Notes",
  following_information: "Required information", following_information_bullets: "Required information",
  artifacts: "Artifacts", timeframe_num: "Timeframe quantity", timeframe_type: "Timeframe unit",
  pain_timeframes: "Incident reporting timeframes", rev5_controls_list: "SP 800-53 controls", controls: "Control references",
  assess_yearly: "Annual assessment list",
  affects: "Applies to", terms: "Defined terms", related: "Related references", notification: "Notifications",
  danger: "Publisher caution", schema: "Schema", reference: "Reference", reference_url: "Reference link",
  timeframe_num_min: "Minimum timeframe quantity", timeframe_num_max: "Maximum timeframe quantity",
  examples: "Examples", corrective_actions: "Corrective actions",
};

function FedrampScopeValue({ field, value }: { field: string; value: unknown }) {

  if (field === "assess_yearly") return <>{value === true ? "Included" : value === false ? "Not included" : "Not stated"}</>;
  if (field === "reference_url" && typeof value === "string" && /^https?:\/\//.test(value)) return <a href={value} target="_blank" rel="noopener noreferrer">Open the publisher reference</a>;
  if (typeof value === "string") return <SourceTextBlocks value={field === "timeframe_type" && value === "bizdays" ? "business days" : value} />;
  if (typeof value === "number") return <>{value}</>;
  if (typeof value === "boolean") return <>{value ? "Yes" : "No"}</>;
  if (Array.isArray(value)) {
    if (!value.length) return <>None listed</>;
    return <ul className="source-structured-list">{value.map((entry: unknown, index) => {
      if (entry && typeof entry === "object" && "parameterId" in entry && "value" in entry) {
        const parameter = entry as { parameterId: string; value: unknown };
        return <li key={index}><code>{parameter.parameterId}</code><FedrampScopeValue field="parameter" value={parameter.value} /></li>;
      }
      return <li key={index}><FedrampScopeValue field={field} value={entry} /></li>;
    })}</ul>;
  }
  if (value && typeof value === "object") {
    if (!Object.keys(value).length) return <>None listed</>;
    if ("name" in value && "url" in value && typeof value.name === "string" && typeof value.url === "string" && /^https?:\/\//.test(value.url)) {
      return <a href={value.url} target="_blank" rel="noopener noreferrer">{value.name}</a>;
    }
    if (field === "notification" && "party" in value && "target" in value && typeof value.target === "string") {
      const notice = value as { party: string; target: string; name?: string; method?: string };
      return <p>{notice.party}: {/^https?:\/\//.test(notice.target) ? <a href={notice.target} target="_blank" rel="noopener noreferrer">{notice.name || notice.target}</a> : notice.target}{notice.method ? ` (${notice.method})` : ""}</p>;
    }
    const entries = Object.entries(value);
    if (field === "pain_timeframes") return <ul className="source-structured-list">{entries.map(([category, reports]) => <li key={category}>
      <p>Publisher category {category}</p>
      {reports && typeof reports === "object" ? Object.entries(reports).map(([id, report]) => {
        const detail = report as { description?: string; timeframe_num?: number; timeframe_type?: string };
        return <p key={id}>{detail.description || id}: {detail.timeframe_num} {detail.timeframe_type === "bizdays" ? "business days" : detail.timeframe_type}</p>;
      }) : <p>Timeframe details are unavailable.</p>}
    </li>)}</ul>;
    return <dl className="record-source-facts">{entries.map(([key, entry]) => <div key={key}>
      <dt>{key === "all" ? "All" : key}</dt><dd><FedrampScopeValue field={field} value={entry} /></dd>
    </div>)}</dl>;
  }
  return <>Not stated</>;
}

function FedrampScopeDetails({ value, consumed = "" }: { value: { common: Record<string, unknown>; classes: Record<string, Record<string, unknown>> }; consumed?: string }) {

  const common = value.common || {};
  const normalizedConsumed = consumed.replace(/\s+/g, " ");
  const consumedField = (field: string, entry: unknown) => {
    if (!["statement", "guidance", "note", "notes", "following_information", "following_information_bullets", "parameters"].includes(field)) return false;
    const fragments: string[] = [];
    const collect = (part: unknown) => {
      if (typeof part === "string" && part.trim()) fragments.push(part.replace(/\s+/g, " "));
      else if (Array.isArray(part)) part.forEach(collect);
      else if (part && typeof part === "object") Object.values(part).forEach(collect);
    };
    collect(entry);
    return fragments.length > 0 && fragments.every((fragment) => normalizedConsumed.includes(fragment));
  };
  const visibleCommon = Object.fromEntries(Object.entries(common).filter(([field, entry]) => !consumedField(field, entry)));
  const renderFields = (fields: Record<string, unknown>) => <dl className="record-source-facts">{Object.entries(fields)
    .filter(([field, entry]) => entry !== null && entry !== undefined && !consumedField(field, entry))
    .map(([field, entry]) => <div key={field}><dt>{FEDRAMP_SCOPE_LABELS[field] || field}</dt><dd><FedrampScopeValue field={field} value={entry} /></dd></div>)}</dl>;
  return <>
    {Object.keys(visibleCommon).length ? <section><h3>{Object.keys(value.classes || {}).length ? "Across listed classes" : "Scope"}</h3>{renderFields(visibleCommon)}</section> : null}
    {Object.entries(value.classes || {}).map(([id, fields]) => {
      const specific = Object.fromEntries(Object.entries(fields).filter(([key, entry]) =>
        ["force", "applicable", "effective", "assess_yearly"].includes(key) || JSON.stringify(entry) !== JSON.stringify(common[key])));
      return Object.keys(specific).length ? <section key={id}><h3>Class {id.toUpperCase()}</h3>{renderFields(specific)}</section> : null;
    })}
    {Object.values(value.classes || {}).some((fields) => Object.hasOwn(fields, "assess_yearly"))
      ? <p>Annual assessment list membership is separate from the control requirements and force.</p> : null}
  </>;
}

function CuiRegistryDetails({ value }: { value: CuiRegistryContent }) {

  const { onNavigate } = useContext(PublisherControlReferenceContext);
  const designation = value.designation === "MIXED" ? "Basic or Specified, depending on the authority"
    : value.designation === "CUI-BASIC" ? "CUI Basic" : value.designation === "CUI-SPECIFIED" ? "CUI Specified" : "Not established by the retained input";
  return <>
    <dl className="record-source-facts">
      <div><dt>Designation</dt><dd>{designation}</dd></div>
      <div><dt>{value.banner_marking_context ? `Banner marking for ${value.banner_marking_context}` : "Page banner marking"}</dt><dd>{value.banner_marking || "Not stated"}</dd></div>
      <div><dt>Category marking</dt><dd>{value.category_marking || "Not stated"}</dd></div>
      {Object.entries(value.alternative_banner_markings || {}).map(([label, marking]) => <div key={label}><dt>{label}</dt><dd>{marking}</dd></div>)}
    </dl>
    {value.designation === "MIXED" ? <p>Markings depend on the authority below.</p> : null}
    {value.authorities?.length ? <ul className="source-structured-list">{value.authorities.map((authority, index) => {
      const marking = authority.banner_marking;
      const isMarking = marking && /^CUI(?:\/\/[^\s]+)?$/.test(marking);
      return <li key={`${authority.authority_citation}:${index}`}>
        <p>{authority.authority_url && /^https?:\/\//.test(authority.authority_url) ? <a href={authority.authority_url} target="_blank" rel="noopener noreferrer">{authority.authority_citation}</a> : authority.authority_citation}</p>
        {authority.basic_or_specified ? <p>{authority.basic_or_specified}</p> : null}
        {marking ? <p>{isMarking ? "Authority banner marking" : "Publisher table entry"}: {marking}</p> : null}
        {marking?.startsWith("CU//") ? <p>The table entry differs from the page banner. Check the applicable marking with NARA.</p> : null}
        {authority.sanctions ? <p>Sanctions: {authority.sanctions}</p> : null}
      </li>;
    })}</ul> : <p>Authority details are unavailable in the retained input.</p>}
    {value.detail_url ? <p><a href={value.detail_url} target="_blank" rel="noopener noreferrer">Open this NARA category</a></p> : null}
    <p>{onNavigate ? <AppLink view="library-detail" patch={{ node: "cui-policy:CUI-PROGRAM" }} onNavigate={onNavigate}>CUI definitions and handling</AppLink> : <a href="#/record/cui-policy/CUI-PROGRAM">CUI definitions and handling</a>}</p>
    <p>{onNavigate ? <AppLink view="sources" patch={{ source: "isoo-cui-regulation" }} onNavigate={onNavigate}>CUI program rule: 32 CFR Part 2002</AppLink> : <a href="#/sources?source=isoo-cui-regulation">CUI program rule: 32 CFR Part 2002</a>}</p>
  </>;
}

function TechnologyCollaborators({ value }: { value: { context: string; url: string; participants: Array<{ id: string; name: string; builds: Array<{ id: string; title: string }>; workbook_families: string[] }> } }) {
  const { onNavigate } = useContext(PublisherControlReferenceContext);
  return <>
    {value.context ? <SourceTextBlocks value={value.context} /> : null}
    <p>{renderPublisherInlineText(`[NIST project overview](${value.url})`)}</p>
    {value.participants.map(entry => <section data-route-return-focus="" id={`participation-${entry.id}`} key={entry.id} tabIndex={-1}>
      <h3>{entry.name}</h3>
      {!entry.builds.length && !entry.workbook_families.length ? <p>NIST lists {entry.name} as a technology collaborator on SP 1800-35. {renderPublisherInlineText(`[NIST technology collaborators](${value.url})`)}</p> : null}
      {entry.builds.length ? <><p>Named in these architecture summaries:</p><ul>{entry.builds.map(build => <li key={build.id}>{onNavigate
        ? <AppLink id={`participant-${entry.id}-build-${build.id}`} data-route-return-focus onNavigate={onNavigate} view="library-detail" patch={{ node: `nist-zt:${build.id}` }}>{build.title}</AppLink>
        : <a href={`#/record/nist-zt/${build.id}`}>{build.title}</a>}</li>)}</ul></> : null}
      {entry.workbook_families.length ? <><p>Mapping workbook groups:</p><ul>{entry.workbook_families.map(family => <li key={family}>{onNavigate
        ? <AppLink id={`participant-${entry.id}-family-${family}`} data-route-return-focus onNavigate={onNavigate} view="catalog-detail" patch={{ catalog: "nist-zt", family, browseAll: "true" }}>{family}</AppLink>
        : <a href={`#/library/publication/nist-zt?family=${encodeURIComponent(family)}&browseAll=true`}>{family}</a>}</li>)}</ul></> : null}
    </section>)}
  </>;
}

type WorkbookMapping = {
  source_id: string;
  source_locator: string;
  target_catalog: string;
  target_id: string;
  relationship_type: string;
};

export function fromDraftIotWorkbooks(metadata: Record<string, unknown> | undefined) {
  return metadata?.catalog_id === "nist-iot-cybersecurity" && metadata.publisher_status === "draft";
}

export function SourceSectionContent(props: {
  kind: string;
  value: any;
  presentation?: any;
  repeatedIntroduction?: string;
  unresolvedMappings?: WorkbookMapping[];
}) {

  if (props.kind === "participation") return <TechnologyCollaborators value={props.value} />;
  if (props.kind === 'csf_transition') return <>
    <ul>{props.value.rows.map((row: { id?: string; label?: string; comment?: string; locator?: string }, index: number) => <li key={`${row.locator}:${index}`}>
      {row.id ? <PublisherControlReference anchor={row.id} label={row.label || row.id} /> : null}
      {row.comment ? <SourceTextBlocks value={row.comment} /> : null}
      {row.locator ? <p>{row.locator}</p> : null}
    </li>)}</ul>
    <p><a href={props.value.source.url} target="_blank" rel="noopener noreferrer">NIST CSF 1.1 to 2.0 crosswalk (XLSX)</a></p>
  </>;
  if (props.kind === 'olir_references') {
    return props.value.map((group: { source: { id: number; title: string; developer: string; version: string; cited_edition: string; artifact_url: string; sha256?: string; catalog_url: string; retained: boolean }; relationships: Array<{ focal_id: string; reference_id: string; relationship: string; property?: string; direction?: string; strength?: string; explanation?: string; locator: string; negative: boolean }> }) => <section key={group.source.id}>
      <h3>{group.source.title}</h3>
      <p>{group.source.developer} · submitted to NIST OLIR · version {group.source.version}. Cites {group.source.cited_edition}.</p>
      {group.source.retained ? <p>This is the retained submission; its latest retrieval was unavailable.</p> : null}
      <ul className="source-structured-list">{group.relationships.map((row, index) => <li key={`${row.locator}:${index}`}>
        {row.direction === 'reference_to_focal'
          ? <p><code>{row.reference_id}</code> {row.relationship} <code>{row.focal_id}</code>{row.property ? ` (${row.property})` : ''}.</p>
          : <p><code>{row.focal_id}</code> · {row.relationship} · <code>{row.reference_id}</code>{row.property ? ` (${row.property})` : ''}</p>}
        {row.strength ? <p>Publisher strength: {row.strength}</p> : null}
        {row.explanation ? <SourceTextBlocks value={row.explanation} /> : null}
        <p>{row.locator}</p>
      </li>)}</ul>
      <p>{submittedReferenceDestination(group.source) ? <a href={submittedReferenceDestination(group.source)!.url} target="_blank" rel="noopener noreferrer">{submittedReferenceDestination(group.source)!.label}</a> : null}{' '}
        {/^https:\/\//.test(group.source.catalog_url) ? <a href={group.source.catalog_url} target="_blank" rel="noopener noreferrer">NIST informative reference catalog</a> : null}</p>
    </section>);
  }
  if (props.kind === "adversary_effects") {
    return <>
      {props.value.items.map((effect: { id: string; label: string; description: string; impacts: Array<{ id: string; text: string }>; expected_results: Array<{ id: string; text: string }> }) => <section key={effect.id}>
        <h3>{effect.label}</h3><SourceTextBlocks value={effect.description} />
        {effect.impacts.length ? <><h4>Impact</h4>{effect.impacts.map((impact) => <SourceTextBlocks key={impact.id} value={impact.text} />)}</> : null}
        {effect.expected_results.length ? <><h4>Expected result</h4>{effect.expected_results.map((result) => <SourceTextBlocks key={result.id} value={result.text} />)}</> : null}
      </section>)}
      {props.value.references.map((reference: { title: string; url: string }) => <p key={reference.url}><a href={reference.url} target="_blank" rel="noopener noreferrer">{reference.title}</a></p>)}
    </>;
  }
  if (props.kind === "fedramp_scope") return <FedrampScopeDetails value={props.value} consumed={props.repeatedIntroduction} />;
  if (props.kind === "cui_registry") return <CuiRegistryDetails value={props.value} />;
  if (props.kind === "withdrawal") {
    return <PublisherWithdrawal value={props.value} />;
  }
  if (props.kind === "control_parameters") {
    return <ControlContextContent presentation={props.presentation} value={String(props.value || "")} />;
  }
  if (props.kind === "structured") {
    return <StructuredPublisherSections repeatedIntroduction={props.repeatedIntroduction} value={props.value} />;
  }
  if (props.kind === "list") {
    return <ul className="source-structured-list">{props.value.map((item: string) => <li key={item}>{renderPublisherInlineText(item)}</li>)}</ul>;
  }
  if (props.kind === "references") {
    if (!Array.isArray(props.value)) return <p>Reference details are unavailable.</p>;
    return <ul className="source-structured-list">{props.value.map((reference: any, index: number) =>
      <PublishedReference key={index} reference={reference} />)}</ul>;
  }
  if (props.kind === "publisher_mappings") {
    return (
      <ul className="source-structured-list">
        {props.value.map((mapping: WorkbookMapping, index: number) => {
          const unmatched = props.unresolvedMappings?.some(entry =>
            entry.source_id === mapping.source_id && entry.source_locator === mapping.source_locator &&
            entry.target_catalog === mapping.target_catalog && entry.target_id === mapping.target_id &&
            entry.relationship_type === mapping.relationship_type);
          const target = mapping.target_catalog === "nist-800-53" ? "NIST SP 800-53" : catalogDisplayNameFor(mapping.target_catalog);
          return (
            <li key={`${mapping.target_catalog}:${mapping.target_id}:${index}`}>
              {unmatched ? "Unmatched citation · " : mapping.relationship_type ? `${formatRelationshipLabel(mapping)} ` : ""}
              <strong>{target}</strong>{mapping.target_id ? ` · ${mapping.target_id}` : ""}
              {unmatched ? <p>The workbook lists this identifier, but it has no matching entry in the cited publication.</p> : null}
            </li>
          );
        })}
      </ul>
    );
  }
  if (props.kind === "mapping_targets") {
    return (
      <ul className="source-structured-list">
        {props.value.map((mapping: any, index: number) => (
          <li key={`${mapping.kind}:${mapping.target_id}:${index}`}>
            <strong>{displayNameFor("zt_mapping_kind", mapping.kind)}</strong>{mapping.target_id ? ` · ${mapping.target_id}` : ""}
            {mapping.relationship_clauses?.length ? (
              <span>{" · "}{mapping.relationship_clauses.map((clause: any) =>
                `${formatRelationshipLabel({ relationship_type: clause.relationship_type })}${clause.property ? ` (${clause.property})` : ""}`,
              ).join("; ")}</span>
            ) : mapping.relationship_parse_status === "unresolved" ? (
              <span> · Relationship not specified in the source cell.</span>
            ) : null}
          </li>
        ))}
      </ul>
    );
  }
  if (props.kind === "objectives") {
    const objectives = props.value.every((objective: { id?: string }) => objective.id?.startsWith("assessment-objective_DS-"))
      ? [...props.value].sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true }))
      : props.value;
    return (
      <ul className="assessment-objectives">
        {objectives.map((objective: any, index: number) => (
            <li key={`${objective.id || objective.label || 'objective'}:${index}`}>
            {objective.label ? <strong>{objective.label}</strong> : null}{" "}
            {renderOdpText(objective.prose)}
          </li>
        ))}
      </ul>
    );
  }
  if (props.kind === "methods") {
    return (
      <ul className="assessment-methods">
        {props.value.map((method: any, index: number) => (
          <li key={method.id || method.method || index}>
            <strong>{method.method}</strong>
              {method.selection_instruction ? <p>{method.selection_instruction}</p> : null}
            {method.objects?.length ? <ul className="source-structured-list">{method.objects.map((object: string, objectIndex: number) => <li key={objectIndex}>{renderOdpText(object)}</li>)}</ul> : null}
          </li>
        ))}
      </ul>
    );
  }
  if (props.kind === "countermeasures") {
    return (
      <div className="publisher-structured-sections">
        {props.value.map((group: any, index: number) => (
          <section key={`${(group.actors || []).join("-")}-${index}`}>
            <h3>{(group.actors || ["Unspecified"]).join(" · ")}</h3>
            <ul className="source-structured-list">
              {(group.actions || []).map((action: string, actionIndex: number) => (
                <li key={`${index}-${actionIndex}`}>{renderOdpText(action)}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }
  return <SourceTextBlocks value={String(props.value)} presentation={props.presentation} />;
}

/**
 * A published fact is rendered in the reader's language, never as a raw
 * internal value. `String(false)` used to reach the page as the literal text
 * "false" under a heading reading "Published facts", and a list of publisher
 * objects came out as "0: [object Object]".
 */
function formatFactValue(value: unknown): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (entry && typeof entry === "object") {
          const record = entry as Record<string, unknown>;
          return String(record.title || record.label || record.name || record.id || "");
        }
        return String(entry ?? "");
      })
      .filter(Boolean)
      .join(" · ");
  }
  if (value && typeof value === "object") {
    return Object.entries(value).map(([key, count]) => `${key}: ${count}`).join(" · ");
  }
  return String(value);
}

export function RecordNativeFacts(props: { fields: string[]; metadata: Record<string, any>; title: string }) {

  const rows = props.fields.flatMap((field) => {
    const value = props.metadata[field];
    const absenceReason = props.metadata.field_absence_reasons?.[field];
    if ((value == null || value === "" || (Array.isArray(value) && value.length === 0)) && !absenceReason) return [];
    // Microsoft's own workbook writes this tag in French for one pillar and
    // English for another (no header, no formal taxonomy); translate rather
    // than mix languages on an English-labeled page.
    const displayValue = absenceReason
      ? `Not published — ${absenceReason}`
      : field === "category" && props.metadata.catalog_id === "microsoft-zt-maturity"
        ? translateMicrosoftZtCategory(value)
        : field === "benchmark_status_date"
          ? formatSourceDate(value)
          : formatFactValue(value);
    if (!displayValue) return [];
    return [{ field, displayValue }];
  });
  if (!rows.length) return null;
  return (
    <section className="record-native-facts" data-record-section="native-facts">
      <h2>{props.title}</h2>
      <dl className="record-source-facts">
        {rows.map(({ field, displayValue }) => (
          <div key={field}>
            <dt>{RECORD_FACT_LABELS[field] || field}</dt>
            <dd>{displayValue}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type PublishedSection = { field: string; heading: string; kind: string };

function sectionHasContent(value: unknown): boolean {
  return Array.isArray(value) ? value.length > 0 : Boolean(String(value ?? "").trim());
}

/**
 * The published sections that actually carry text for this record, in contract
 * order. Callers use this both to decide whether there is anything to show and
 * to take the first section when space is tight.
 */
export function publishedSectionsWithContent(
  sections: PublishedSection[],
  metadata: Record<string, any>,
): PublishedSection[] {
  const normalize = (value: unknown) => String(value || '').replace(/\s+/g, ' ').trim();
  const objectives = (metadata.assessment_objectives || []).map((entry: any) => entry.prose || entry.description || '').join(' ');
  const withdrawnTitle = metadata.publisher_withdrawal?.status === 'withdrawn' && normalize(metadata.description) === normalize(metadata.title);
  const repeatedProcedure = objectives && normalize(objectives) === normalize(metadata.procedure_text);
  return sections.filter((section) => sectionHasContent(metadata[section.field])
    && !(section.field === 'description' && withdrawnTitle)
    && !(section.field === 'procedure_text' && repeatedProcedure));
}

/**
 * Render a record's published text.
 *
 * `limit` caps how many sections render, for surfaces where the record's text
 * is supporting context rather than the main event. The caller is responsible
 * for telling the reader that more text exists — silently truncating published
 * source text without a route to the rest is how the Atlas ended up looking
 * like it had no text at all.
 */
export function RecordPublishedText(props: {
  sections: PublishedSection[];
  metadata: Record<string, any>;
  claimOrigin?: string;
  headingLevel?: 2 | 3;
  limit?: number;
  onNavigate?: AppNavigate;
  hasRecord?: (id: string) => boolean;
}) {

  const visible = publishedSectionsWithContent(props.sections, props.metadata);
  const shown = typeof props.limit === "number" ? visible.slice(0, props.limit) : visible;
  if (!shown.length) return null;
  const shownIntroduction = shown.some((section) => section.field === "description")
    ? props.metadata.description
    : undefined;
  const Heading = (props.headingLevel === 3 ? "h3" : "h2") as "h2" | "h3";
  return (
    <PublisherCitationContext.Provider value={props.metadata.citations || {}}>
    <PublisherControlReferenceContext.Provider value={{ targets: props.metadata.publisher_control_references || {}, onNavigate: props.onNavigate, hasRecord: props.hasRecord }}>
    <div
      className="record-official-text"
      data-claim-origin={props.claimOrigin}
      data-record-section="official-text"
      data-source-text="published"
    >
      {shown.map((section) => (
        <section data-source-field={section.field} id={`section-${section.field}`} key={section.field}>
          <Heading>{section.heading}</Heading>
          <SourceSectionContent
            kind={section.kind}
            presentation={props.metadata.source_text_presentation?.[section.field]}
            repeatedIntroduction={section.field === "fedramp_scope"
              ? shown.filter((entry) => ["description", "discussion"].includes(entry.field)).map((entry) => props.metadata[entry.field] || "").join("\n\n")
              : section.field === "architecture_sections" ? shownIntroduction : undefined}
            value={props.metadata[section.field]}
            unresolvedMappings={props.metadata.unresolved_mappings}
          />
        </section>
      ))}
    </div>
    </PublisherControlReferenceContext.Provider>
    </PublisherCitationContext.Provider>
  );
}

/**
 * A bounded preview of a record's published text, for surfaces where the text
 * answers "what does this say" but must not take the stage.
 *
 * The Atlas needed this the moment it started showing real text: SP 800-53
 * AC-2's control statement is 1,411 characters, which rendered 568px tall and
 * pushed the connection graph — the reason the Atlas exists — nearly 400px
 * below the fold. The preview clamps to a few lines and then says, in words,
 * exactly what is not being shown, because a fade alone is not a claim a
 * reader can act on.
 */
export function RecordPublishedTextPreview(props: {
  sections: PublishedSection[];
  metadata: Record<string, any>;
  claimOrigin?: string;
  headingLevel?: 2 | 3;
  /** Where the reader gets the rest, named for the note. */
  fullRecordLabel: string;
}) {

  const [clamped, setClamped] = useState(false);
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    setClamped(node.scrollHeight - node.clientHeight > 4);
  }, []);

  const visible = publishedSectionsWithContent(props.sections, props.metadata);
  if (!visible.length) return null;
  const [lead, ...rest] = visible;
  const remaining = rest.map((section) => section.heading);
  const missing = [
    clamped ? `the rest of the ${lead.heading.toLocaleLowerCase()}` : "",
    ...remaining,
  ].filter(Boolean);

  return (
    <>
      <div
        className="record-published-preview"
        data-clamped={clamped ? "true" : undefined}
        ref={measure}
      >
        <RecordPublishedText
          claimOrigin={props.claimOrigin}
          headingLevel={props.headingLevel}
          limit={1}
          metadata={props.metadata}
          sections={props.sections}
        />
      </div>
      {missing.length ? (
        <p className="atlas-focused-more-text">
          On {props.fullRecordLabel}: {missing.join(", ")}.
        </p>
      ) : null}
    </>
  );
}

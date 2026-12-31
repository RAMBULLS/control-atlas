import { Fragment, type ReactNode } from "react";
import { repeatsDisplayedText } from "./officialText";

type SearchDocument = {
  description?: string;
  lifecycle_status?: string;
  lifecycle_summary?: string;
  official_text_preview?: string;
  publisher_name?: string;
  source_name?: string;
};

export function publisherPublicationLabel(document: SearchDocument): string {
  const publisher = document.publisher_name?.trim() || "";
  const publication = document.source_name?.trim() || "";
  if (!publisher) return publication;
  if (!publication) return publisher;
  if (publication.toLocaleLowerCase().startsWith(publisher.toLocaleLowerCase())) {
    return publication;
  }
  return `${publisher} ${publication}`;
}

export function searchPreviewText(document: SearchDocument, ...displayed: string[]): string {
  if (document.lifecycle_status === 'withdrawn') return document.lifecycle_summary?.trim() || 'Withdrawn. Open the record for the cited NIST references.';
  const full = document.description?.trim();
  const text = full || document.official_text_preview?.trim() || "";
  const excerpt = text && !repeatsDisplayedText(text, displayed, !full) ? text : "";
  return [document.lifecycle_summary?.trim(), excerpt].filter(Boolean).join(" ");
}

export function connectionSummary(
  connectionCount: number,
  publicationCount: number,
): string {
  if (connectionCount <= 0) return "";
  const mappings = `${connectionCount.toLocaleString()} published connection${connectionCount === 1 ? "" : "s"}`;
  if (publicationCount <= 1) return mappings;
  return `${mappings} across ${publicationCount.toLocaleString()} publications`;
}

export function crossPublicationCoverageNote(connectionCount: number, lowCatalogConnectivity: boolean): string {
  return connectionCount === 0 && lowCatalogConnectivity ? "Few cross-publication connections" : "";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function MarkedSearchText(props: {
  query: string;
  text: string;
}): ReactNode {
  const terms = [...new Set(
    props.query
      .trim()
      .split(/\s+/)
      .map((term) => term.trim())
      .filter(Boolean),
  )].sort((left, right) => right.length - left.length);
  if (terms.length === 0) return props.text;

  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "giu");
  const normalizedTerms = new Set(terms.map((term) => term.toLocaleLowerCase()));
  return props.text.split(pattern).map((part, index) =>
    normalizedTerms.has(part.toLocaleLowerCase()) ? (
      <mark key={`${part}-${index}`}>{part}</mark>
    ) : (
      <Fragment key={`${part}-${index}`}>{part}</Fragment>
    ),
  );
}

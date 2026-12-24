import { recordDisplayTitle, usesScaffoldStableId } from './recordTitle';
import { ProvenanceTerm } from '../components/ProvenanceTerm';
import { RecordLink } from '../components/RecordLink';

export function parseCatalogItemIds(value: string, catalogId: string): string[] {
  return [
    ...new Set(
      String(value || '')
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((id) => (id.includes(':') ? id : `${catalogId}:${id}`)),
    ),
  ];
}

export function compareItemPresentation(node: any, itemId: string, title: string, catalogId = "") {
  const generated = node && usesScaffoldStableId(node.node_type || "", itemId, node.metadata?.catalog_id || catalogId);
  if (generated) return { primary: recordDisplayTitle(node), secondary: "" };
  // This combined publication's items have publisher titles and Atlas routing keys.
  if (!node && catalogId === "nist-zt" && title) return { primary: title, secondary: "" };
  return { primary: itemId || title, secondary: title && title !== itemId ? title : "" };
}

export function sourceRefPresentation(ref: { source_name?: string; source_version?: string; locator?: string; evidence_quality?: string }) {
  let url: string | null = null;
  let sheet = "", row = "";
  const decode = (value: string) => { try { return decodeURIComponent(value.replace(/\+/g, " ")); } catch { return value; } };
  try {
    const target = new URL(ref.locator || "");
    if (["https:", "http:"].includes(target.protocol)) {
      url = target.href;
      const parameters = new Map(target.hash.slice(1).split("&").map(part => {
        const at = part.indexOf("=");
        return [decode(at < 0 ? part : part.slice(0, at)), decode(at < 0 ? "" : part.slice(at + 1))];
      }));
      sheet = parameters.get("sheet") || "";
      row = parameters.get("row") || "";
    }
  } catch { /* A non-URL locator stays plain text. */ }
  return { url, sheet, row, label: ref.source_name || "Source reference", version: ref.source_version || "",
    quality: ref.evidence_quality ? `${ref.evidence_quality.replaceAll("_", " ")} evidence` : "",
    locator: url ? "" : ref.locator || "" };
}

export function formatSourceRefLabel(ref: { source_name?: string; source_version?: string; locator?: string; evidence_quality?: string }): string {
  const value = sourceRefPresentation(ref);
  return [value.label, value.version ? `Version ${value.version}` : "", value.sheet ? `Sheet ${value.sheet}` : "",
    value.row ? `Row ${value.row}` : "", value.locator, value.quality].filter(Boolean).join(" · ");
}

export function isInferredLink(publicationStatus?: string, provenanceClass?: string): boolean {
  return publicationStatus === 'candidate' || provenanceClass === 'inferred';
}

export function PublicationStatusBadge(props: { publicationStatus?: string; provenanceClass?: string }) {
  const inferred = isInferredLink(props.publicationStatus, props.provenanceClass);
  return (
    <span className={`badge tone-${inferred ? 'warning' : 'success'}`}>
      <ProvenanceTerm
        kind="publication"
        label={inferred ? 'Candidate mapping' : 'Published mapping'}
        value={inferred ? 'candidate' : 'published'}
      />
    </span>
  );
}

export function ProvenanceBadge(props: { provenanceClass?: string; publicationStatus?: string }) {
  const inferred = isInferredLink(props.publicationStatus, props.provenanceClass);
  return (
    <div className="badge-row">
      <span className={`badge tone-${inferred ? 'warning' : 'success'}`}>
        <ProvenanceTerm
          kind="provenance"
          value={props.provenanceClass || ''}
        />
      </span>
      <PublicationStatusBadge
        provenanceClass={props.provenanceClass}
        publicationStatus={props.publicationStatus}
      />
    </div>
  );
}

export function SourceRefList(props: { refs?: Array<Record<string, string>>; resolveSourceName?: (id: string) => string | undefined }) {
  const refs = props.refs || [];
  if (!refs.length) return <span className="muted">No source references recorded.</span>;
  return <ul className="source-ref-list">{refs.map((ref, index) => {
    const value = sourceRefPresentation({ ...ref, source_name: ref.source_name || props.resolveSourceName?.(ref.source_id || ref.sourceId || "") });
    return <li key={`${ref.source_id || ref.source_name || 'ref'}-${index}`}>
      {value.url ? <a href={value.url} target="_blank" rel="noopener noreferrer">{value.label}</a> : value.label}
      {[value.version ? `Version ${value.version}` : "", value.sheet ? `Sheet ${value.sheet}` : "", value.row ? `Row ${value.row}` : "", value.locator, value.quality].filter(Boolean).map((text, part) => <span key={part}> · {text}</span>)}
    </li>;
  })}</ul>;
}

export function ChainRelationshipItem(props: {
  node: { id: string; metadata?: { item_id?: string; title?: string }; label?: string };
  relationshipEdge?: { provenance_class?: string; publication_status?: string };
  sourceRefs?: Array<Record<string, string>>;
  onOpenNode: (nodeId: string) => void;
}) {
  const { node, relationshipEdge, sourceRefs, onOpenNode } = props;
  const itemId = node.metadata?.item_id || node.id;
  const title = node.metadata?.title || node.label || itemId;
  return (
    <li className="chain-link-item">
      <RecordLink className="link-action" nodeId={node.id} onOpenNode={onOpenNode}>
        <strong>{itemId}</strong> — {title}
      </RecordLink>
      {relationshipEdge ? (
        <ProvenanceBadge
          provenanceClass={relationshipEdge.provenance_class}
          publicationStatus={relationshipEdge.publication_status}
        />
      ) : null}
      <SourceRefList refs={sourceRefs} />
    </li>
  );
}

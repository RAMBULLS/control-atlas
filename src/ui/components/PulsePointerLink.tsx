import { pulsePointerFor } from "../../shared/pulse-pointers.mjs";
import { AppLink, type AppNavigate } from "./AppLink";
export function PulsePointerLink({ index, scope, label, onNavigate }: {
  index: unknown;
  scope: { sourceId?: string; fileUrl?: string; catalog?: string; family?: string; edition?: string };
  label: string;
  onNavigate: AppNavigate;
}) {
  const pointer = pulsePointerFor(index, scope);
  const identity = scope.sourceId ? "source-" + scope.sourceId : scope.fileUrl ? "file-" + scope.fileUrl
    : "benchmark-" + JSON.stringify([scope.catalog, scope.family, scope.edition]);
  return pointer ? <AppLink id={"pulse-pointer-" + encodeURIComponent(identity)} data-route-return-focus view="pulse" patch={{ event: pointer.id }} onNavigate={onNavigate}
    title={pointer.title} data-pulse-event={pointer.id}>{label} →</AppLink> : null;
}

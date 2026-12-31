import * as Dialog from "@radix-ui/react-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { useResearchPane } from "./useResearchPane";
import { AppLink, type AppNavigate } from "./AppLink";
import { rememberActivatedNavigationOrigin } from "../lib/homeDisclosure";

type Bookmark = { id: string; name: string; publication: string };
const storageKey = "atlas.bookmarks.v1";

// Only explicitly saved public identifiers and labels belong in this list.
function readBookmarks(): { items: Bookmark[]; error: boolean } {
  try {
    const entries = JSON.parse(localStorage.getItem(storageKey) || "[]");
    if (!Array.isArray(entries)) return { items: [], error: true };
    const items = entries.filter(
      (item) => typeof item?.id === "string" && typeof item.name === "string" && typeof item.publication === "string",
    );
    return { items, error: items.length !== entries.length };
  } catch {
    return { items: [], error: true };
  }
}

function useBookmarks() {
  const [items, setItems] = useState<Bookmark[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loaded, setLoaded] = useState(false);
  function toggle({ id, name, publication }: Bookmark) {
    const current = readBookmarks();
    setLoaded(true);
    if (current.error) {
      // A failed read must never overwrite an unknown existing list.
      setUnavailable(true);
      setError("Your browser could not read saved records.");
      return;
    }
    setUnavailable(false);
    // Keep known stored state visible even if the following write fails.
    setItems(current.items);
    const next = current.items.some((item) => item.id === id)
      ? current.items.filter((item) => item.id !== id)
      : [...current.items, { id, name, publication }];
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setItems(next);
      setError(null);
    } catch {
      setError("Your browser could not save this change.");
    }
  }
  const refresh = useCallback(() => {
    const current = readBookmarks();
    setLoaded(true);
    setUnavailable(current.error);
    setError(current.error ? "Your browser could not read saved records." : null);
    if (!current.error) setItems(current.items);
  }, []);
  return {
    items,
    toggle,
    refresh,
    unavailable,
    loaded,
    notice: error ? <p role="alert">{error}</p> : null,
  };
}

export function SavedRecords({ onNavigate, onClose }: { onNavigate: AppNavigate; onClose: () => void }) {
  const { items, toggle, refresh, notice, unavailable, loaded } = useBookmarks();
  const returnToMenu = useRef(false);
  useEffect(refresh, [refresh]);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) {
          returnToMenu.current = true;
          onClose();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="research-scrim" />
        <Dialog.Content
          className="research-pane"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!returnToMenu.current) return;
            document.querySelector<HTMLButtonElement>(".navigation-menu-toggle")?.focus();
          }}
        >
          <Dialog.Close className="close-pane" aria-label="Close saved records">
            ×
          </Dialog.Close>
          <Dialog.Title>Saved records</Dialog.Title>
          <Dialog.Description>Records you save from Library previews stay in this browser.</Dialog.Description>
          {notice}
          {!loaded && <p role="status">Loading saved records…</p>}
          {loaded && !unavailable && !items.length && <p>No records saved yet.</p>}
          {items.map((item) => (
            <div key={item.id} className="saved-row">
              <Dialog.Close asChild>
                <AppLink onNavigate={onNavigate} patch={{ node: item.id }} view="library-detail">
                  {item.name} · {item.publication}
                </AppLink>
              </Dialog.Close>
              <button type="button" onClick={() => toggle(item)} aria-label={`Remove ${item.name}`}>
                Remove
              </button>
            </div>
          ))}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function RecordPreview(
  props: Bookmark & {
    title: string;
    summary: string;
    connections: string;
    onNavigate: AppNavigate;
    recordSection?: string;
  },
) {
  const { id, name, publication, title, summary, connections, onNavigate } = props;
  const { items, toggle, refresh, notice, unavailable } = useBookmarks();
  const pane = useResearchPane();
  const trigger = useRef<HTMLButtonElement>(null);
  const navigateFromPreview: AppNavigate = (...args) => {
    if (trigger.current) rememberActivatedNavigationOrigin(trigger.current);
    onNavigate(...args);
  };
  const saved = items.some((item) => item.id === id);
  return (
    <Dialog.Root
      open={pane.open}
      onOpenChange={(open) => {
        pane.setOpen(open);
        if (open) refresh();
      }}
    >
      <Dialog.Trigger className="peek" aria-label={`Preview ${name} in ${publication}`}
        data-route-return-focus="" id={`record-preview-${encodeURIComponent(id)}`} ref={trigger}>
        Preview
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="research-scrim" />
        <Dialog.Content onCloseAutoFocus={pane.onCloseAutoFocus} className="research-pane">
          <Dialog.Close className="close-pane" aria-label="Close preview">
            ×
          </Dialog.Close>
          {title || summary ? <small>{publication}</small> : (
            <Dialog.Description asChild><small>{publication}</small></Dialog.Description>
          )}
          <Dialog.Title>
            <AppLink onNavigate={navigateFromPreview} patch={{ node: id, recordSection: props.recordSection }} view="library-detail">
              {name} <span aria-hidden="true">→</span>
            </AppLink>
          </Dialog.Title>
          {(title || summary) && <Dialog.Description>{title || summary}</Dialog.Description>}
          {title && summary && <p>{summary}</p>}
          {connections && <p>{connections}</p>}
          <div className="preview-actions">
            <AppLink onNavigate={navigateFromPreview} patch={{ node: id }} view="atlas-map">
              Find in Atlas
            </AppLink>
            <button className="save-record" type="button" aria-pressed={unavailable ? undefined : saved} onClick={() => unavailable ? refresh() : toggle(props)}>
              {unavailable ? "Try reading saved records" : saved ? "Remove from saved" : "Save record"}
            </button>
          </div>
          {notice}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

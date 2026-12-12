import * as Dialog from "@radix-ui/react-dialog";
import { useCallback, useEffect, useState } from "react";
import { AppLink, type AppNavigate } from "./AppLink";

type Bookmark = { id: string; name: string; publication: string };
const storageKey = "atlas.bookmarks.v1";

// Only explicitly saved public identifiers and labels belong in this list.
function readBookmarks(): Bookmark[] {
  try {
    const entries = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return Array.isArray(entries)
      ? entries.filter(
          (item) =>
            typeof item?.id === "string" && typeof item.name === "string" && typeof item.publication === "string",
        )
      : [];
  } catch {
    return [];
  }
}

function useBookmarks() {
  const [items, setItems] = useState<Bookmark[]>([]);
  const [error, setError] = useState(false);
  function toggle({ id, name, publication }: Bookmark) {
    const current = readBookmarks();
    const next = current.some((item) => item.id === id)
      ? current.filter((item) => item.id !== id)
      : [...current, { id, name, publication }];
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setItems(next);
      setError(false);
    } catch {
      setError(true);
    }
  }
  return {
    items,
    toggle,
    refresh: useCallback(() => setItems(readBookmarks()), []),
    notice: error ? <p role="alert">Your browser could not save this change.</p> : null,
  };
}

export function SavedRecords({ onNavigate }: { onNavigate: AppNavigate }) {
  const { items, toggle, refresh, notice } = useBookmarks();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const root = document.getElementById("root");
    if (root?.hasAttribute("data-show-saved")) {
      root.removeAttribute("data-show-saved");
      setOpen(true);
    }
  }, []);
  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger onClick={(event) => event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover()}>
        Saved records
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="research-scrim" />
        <Dialog.Content
          className="research-pane"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document.querySelector<HTMLButtonElement>(".navigation-menu-toggle")?.focus();
          }}
        >
          <Dialog.Close className="close-pane" aria-label="Close saved records">
            ×
          </Dialog.Close>
          <Dialog.Title>Saved records</Dialog.Title>
          <Dialog.Description>Records you save from Library previews stay in this browser.</Dialog.Description>
          {notice}
          {!items.length && <p>No records saved yet.</p>}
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
  },
) {
  const { id, name, publication, title, summary, connections, onNavigate } = props;
  const { items, toggle, refresh, notice } = useBookmarks();
  const saved = items.some((item) => item.id === id);
  return (
    <Dialog.Root
      onOpenChange={(open) => {
        if (open) refresh();
      }}
    >
      <Dialog.Trigger className="peek" aria-label={`Preview ${name} in ${publication}`}>
        Preview
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="research-scrim" />
        <Dialog.Content className="research-pane">
          <Dialog.Close className="close-pane" aria-label="Close preview">
            ×
          </Dialog.Close>
          <small>{publication}</small>
          <Dialog.Title>{name}</Dialog.Title>
          <Dialog.Description>{title || name}</Dialog.Description>
          {summary && <p>{summary}</p>}
          {connections && <p>{connections}</p>}
          <AppLink onNavigate={onNavigate} patch={{ node: id }} view="library-detail">
            Open full record
          </AppLink>
          <AppLink onNavigate={onNavigate} patch={{ node: id }} view="atlas-map">
            Find in Atlas
          </AppLink>
          <button className="save-record" type="button" aria-pressed={saved} onClick={() => toggle(props)}>
            {saved ? "Remove from saved" : "Save record"}
          </button>
          {notice}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

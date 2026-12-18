import { useEffect, useRef, type ReactNode } from "react";
import { IconLayoutGrid } from "@tabler/icons-react";
import { AppLink, type AppNavigate } from "./AppLink";
import type { ViewState } from "../lib/viewState";
export type CategoryItem = {
  value: string;
  label: string;
  view: ViewState["view"];
  patch?: Partial<ViewState>;
  icon?: ReactNode;
  id?: string;
};
export function CategoryButtons({ label, selected, items, onNavigate }: {
  label: string;
  selected: string;
  items: CategoryItem[];
  onNavigate: AppNavigate;
}) {
  const ref = useRef<HTMLElement>(null);
  const lastSelection = useRef(selected);
  const manuallyScrolled = useRef(false);
  const itemIdentity = items.map(item => item.value).join("\u001f");
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    if (lastSelection.current !== selected) {
      lastSelection.current = selected;
      manuallyScrolled.current = false;
    }
    const reveal = () => {
      if (manuallyScrolled.current) return;
      const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (!active) return;
      const bounds = nav.getBoundingClientRect();
      const target = active.getBoundingClientRect();
      if (target.left < bounds.left) nav.scrollLeft -= bounds.left - target.left + 8;
      else if (target.right > bounds.right) nav.scrollLeft += target.right - bounds.right + 8;
    };
    const manual = () => { manuallyScrolled.current = true; };
    const events = ["wheel", "touchstart", "pointerdown", "keydown"];
    for (const event of events) nav.addEventListener(event, manual, { passive: true });
    const observer = new ResizeObserver(reveal);
    observer.observe(nav);
    reveal();
    return () => {
      observer.disconnect();
      for (const event of events) nav.removeEventListener(event, manual);
    };
  }, [selected, itemIdentity]);
  return <nav ref={ref} className="category-buttons" aria-label={label}>
    {items.map(item => <AppLink
      key={item.value}
      id={item.id}
      data-route-return-focus
      onNavigate={onNavigate}
      view={item.view}
      patch={item.patch}
      aria-current={selected === item.value ? "page" : undefined}>
      {item.icon ?? <IconLayoutGrid aria-hidden="true" size={17} />}{item.label}
    </AppLink>)}
  </nav>;
}

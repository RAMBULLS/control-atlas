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
  useEffect(() => {
    const nav = ref.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (nav && active && nav.scrollWidth > nav.clientWidth)
      nav.scrollLeft = Math.max(0, active.offsetLeft - nav.offsetLeft - 8);
  }, [selected]);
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

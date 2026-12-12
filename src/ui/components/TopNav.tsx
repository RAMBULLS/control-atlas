import { useEffect, useRef, useState } from "react";
import { IconLayoutSidebar, IconSearch } from "@tabler/icons-react";
import { AppLink } from "./AppLink";
import { BrandMark } from "./BrandLockup";
import {
  activeNavForState,
  GUIDES_NAV_ITEM,
  PRIMARY_NAV_ITEMS,
  TOOLKIT_NAV_ITEMS,
  UTILITY_NAV_ITEMS,
  type NavItem,
} from "../lib/navigation";
import { SavedRecords } from "./RecordPreview";
import type { ViewState } from "../lib/viewState";
import { CLOSE_OVERLAYS_EVENT } from "../../shared/navigation-events";

type TopNavProps = {
  viewState: ViewState;
  onNavigate: (view: ViewState["view"], patch?: Partial<ViewState>, reset?: boolean) => void;
  onOpenSearch: () => void;
};

const tools = [...TOOLKIT_NAV_ITEMS, GUIDES_NAV_ITEM];

export function TopNav({ viewState, onNavigate, onOpenSearch }: TopNavProps) {
  const activeView = activeNavForState(viewState);
  const [collapsedView, setCollapsedView] = useState<ViewState["view"] | null>(null);
  const collapsed = collapsedView === viewState.view;
  const headerRef = useRef<HTMLElement>(null);
  const query = viewState.view === "search" ? viewState.query : "";
  const hasSidebar = ["atlas-map", "search", "commons", "matrix", "about"].includes(viewState.view);

  // One persistent header on every route, Home included: global navigation is
  // never hidden.
  useEffect(() => {
    const header = headerRef.current;
    const root = document.documentElement;
    if (!header) return;

    let lastHeight = 0;
    const publishHeaderHeight = () => {
      const height = Math.ceil(header.getBoundingClientRect().height);
      if (height !== lastHeight) {
        lastHeight = height;
        root.style.setProperty("--ca-header-height", `${height}px`);
      }
    };

    publishHeaderHeight();
    const observer = new ResizeObserver(publishHeaderHeight);
    observer.observe(header);
    window.addEventListener("resize", publishHeaderHeight);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", publishHeaderHeight);
    };
  }, []);

  useEffect(() => {
    const closeMenu = () =>
      headerRef.current?.querySelectorAll<HTMLElement>(":popover-open").forEach((panel) => panel.hidePopover());
    window.addEventListener(CLOSE_OVERLAYS_EVENT, closeMenu);
    return () => window.removeEventListener(CLOSE_OVERLAYS_EVENT, closeMenu);
  }, []);

  const destination = (item: NavItem) => (
    <AppLink
      key={item.view}
      onNavigate={onNavigate}
      view={item.view}
      patch={item.patch}
      aria-current={activeView === item.view ? "page" : undefined}
    >
      {item.label}
    </AppLink>
  );
  return (
    <header className="site-header" ref={headerRef} data-collapsed={hasSidebar && collapsed}>
      {hasSidebar ? (
        <button
          className="sidebar-toggle"
          type="button"
          aria-label="Toggle sidebar"
          aria-expanded={!collapsed}
          onClick={() => setCollapsedView(collapsed ? null : viewState.view)}
        >
          <IconLayoutSidebar aria-hidden="true" size={20} />
        </button>
      ) : null}
      <div className="brand">
        <AppLink
          aria-labelledby="brand-home-name brand-home-purpose"
          className="brand-home"
          onNavigate={onNavigate}
          view="home"
        >
          <span className="visually-hidden" id="brand-home-purpose">
            — home
          </span>
        </AppLink>
        <BrandMark />
        <span className="brand-lockup">
          <span className="brand-name" id="brand-home-name">
            Control Atlas
          </span>
        </span>
      </div>
      <nav aria-label="Primary navigation" className="primary-nav">
        {PRIMARY_NAV_ITEMS.map(destination)}
        <button
          type="button"
          popoverTarget="toolkit-menu"
          className={tools.some((item) => item.view === activeView) ? "nav-active" : ""}
        >
          Toolkit <span aria-hidden="true">⌄</span>
        </button>
        <div id="toolkit-menu" className="research-menu toolkit" popover="auto">
          {tools.map(destination)}
        </div>
      </nav>
      <div className="global-search">
        <button
          className="header-search-trigger"
          type="button"
          onClick={onOpenSearch}
          aria-label="Open search"
          title="Open search (Ctrl+K)"
        >
          <IconSearch aria-hidden="true" size={18} />
        </button>
        <form
          className="global-query"
          role="search"
          aria-label="Global"
          onSubmit={(event) => {
            event.preventDefault();
            const value = String(new FormData(event.currentTarget).get("query") || "").trim();
            onNavigate("search", { query: value }, true);
          }}
        >
          <input
            key={query}
            name="query"
            aria-label="Search all records"
            autoComplete="off"
            defaultValue={query}
            placeholder="Search all records"
            type="search"
          />
        </form>
        <div id="library-query" />
      </div>
      <button
        aria-label="Open more pages"
        className="navigation-menu-toggle"
        popoverTarget="more-menu"
        type="button"
      >
        •••
      </button>
      <nav aria-label="More pages" className="research-menu" id="more-menu" popover="auto">
        {UTILITY_NAV_ITEMS.map(destination)}
        <SavedRecords onNavigate={onNavigate} />
      </nav>
    </header>
  );
}

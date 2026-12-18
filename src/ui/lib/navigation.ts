import {
  IconCompass,
  IconFileText,
  IconGitCompare,
  IconInfoCircle,
  IconLibrary,
  IconTopologyStar3,
  IconUsersGroup,
  IconSourceCode,
} from "@tabler/icons-react";

import type { ViewState } from "./viewState";
import { routeIdentityFor } from "./routeIdentity";
export {
  activeNavForState,
  isStaticViewWithoutBundle,
  requiresFullGraph,
} from "./navigationState";

export type NavItem = {
  label: string;
  view: ViewState["view"];
  path: string;
  icon: typeof IconCompass;
  patch?: Record<string, string>;
  section: "discovery" | "toolkit" | "utility";
};

export type NavSection = {
  label: string;
  items: NavItem[];
};

export const PRIMARY_SECTION_LABEL = "Explore";
export const TOOLKIT_SECTION_LABEL = "Toolkit";
export const UTILITY_SECTION_LABEL = "Reference";

export const TEMPLATES_NAV_ITEM: NavItem = {
  label: routeIdentityFor("templates").label,
  view: "templates",
  path: routeIdentityFor("templates").path,
  icon: IconFileText,
  section: "toolkit",
};

export const PRIMARY_NAV_ITEMS: NavItem[] = [
  { label: "Home", view: "home", path: "/", icon: IconCompass, section: "discovery" },
  {
    label: "Atlas",
    view: "atlas-map",
    path: routeIdentityFor("atlas-map").path,
    icon: IconTopologyStar3,
    section: "discovery",
  },
  {
    label: routeIdentityFor("search").label,
    view: "search",
    path: routeIdentityFor("search").path,
    icon: IconLibrary,
    section: "discovery",
  },
  {
    label: routeIdentityFor("matrix").label,
    view: "matrix",
    path: routeIdentityFor("matrix").path,
    icon: IconGitCompare,
    section: "discovery",
  },
  { label: "Resources", view: "commons", path: "/resources", icon: IconUsersGroup, section: "discovery" },
  { label: "Pulse", view: "pulse", path: "/pulse", icon: IconSourceCode, section: "discovery" },
];

export const TOOLKIT_NAV_ITEMS: NavItem[] = [
  {
    label: routeIdentityFor("commons").label,
    view: "commons",
    path: routeIdentityFor("commons").path,
    icon: IconUsersGroup,
    section: "toolkit",
  },
  TEMPLATES_NAV_ITEM,
];

export const GUIDES_NAV_ITEM: NavItem = {
  label: routeIdentityFor("patterns").label,
  view: "patterns",
  path: routeIdentityFor("patterns").path,
  icon: IconCompass,
  section: "toolkit",
};

export const UTILITY_NAV_ITEMS: NavItem[] = [
  {
    label: routeIdentityFor("sources").label,
    view: "sources",
    path: routeIdentityFor("sources").path,
    icon: IconSourceCode,
    section: "utility",
  },
  {
    label: routeIdentityFor("about").label,
    view: "about",
    path: routeIdentityFor("about").path,
    icon: IconInfoCircle,
    section: "utility",
  },
];

export const OVERFLOW_NAV_ITEMS: NavItem[] = [
  ...UTILITY_NAV_ITEMS,
];

export const MOBILE_NAV_SECTIONS: NavSection[] = [
  {
    label: PRIMARY_SECTION_LABEL,
    items: PRIMARY_NAV_ITEMS.filter((item) => item.section === "discovery"),
  },
  { label: TOOLKIT_SECTION_LABEL, items: [...TOOLKIT_NAV_ITEMS, GUIDES_NAV_ITEM] },
  { label: UTILITY_SECTION_LABEL, items: UTILITY_NAV_ITEMS },
];

export const ALL_NAV_ITEMS = [...new Map([
  ...PRIMARY_NAV_ITEMS,
  ...TOOLKIT_NAV_ITEMS,
  GUIDES_NAV_ITEM,
  ...OVERFLOW_NAV_ITEMS,
].map(item => [item.view, item] as const)).values()];

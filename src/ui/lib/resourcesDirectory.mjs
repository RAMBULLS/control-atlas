import { COMMONS_GROUPS } from "./commonsPresentation.mjs";
import { searchResourceDocuments } from "./resourceSearch.mjs";
import { searchDestinationFor } from "./searchDestinations.mjs";

/**
 * The approved browse taxonomy is derived from the existing, complete
 * resourceType mapping. It deliberately does not add unverified editorial
 * claims to individual resources.
 */
export const PRIMARY_BROWSE_CATEGORIES = COMMONS_GROUPS.map(({ id, label, blurb }) => ({
  id,
  label,
  blurb,
}));

const CATEGORY_BY_TYPE = new Map(
  COMMONS_GROUPS.flatMap((category) => category.types.map((type) => [type, category.id])),
);

export function primaryBrowseCategory(resource) {
  return CATEGORY_BY_TYPE.get(resource.resourceType) || "";
}

export function primaryBrowseCategoryCounts(resources) {
  const counts = new Map(PRIMARY_BROWSE_CATEGORIES.map((category) => [category.id, 0]));
  for (const resource of resources) {
    const category = primaryBrowseCategory(resource);
    if (category) counts.set(category, (counts.get(category) || 0) + 1);
  }
  return PRIMARY_BROWSE_CATEGORIES.map((category) => ({ ...category, count: counts.get(category.id) || 0 }));
}

function includesQuery(value, query) {
  return String(value || "").toLowerCase().includes(String(query || "").toLowerCase());
}

export function resourceSearchEvidence(resource, query) {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const fields = [
    ["name", resource.name],
    ["short name", resource.shortName],
    ["resource ID", resource.id],
    ["search alias", ...(resource.searchAliases || [])],
    ["search keyword", ...(resource.searchKeywords || [])],
    ["framework", ...(resource.frameworks || [])],
    ["summary", resource.summary],
    ["why included", resource.whyIncluded],
  ];
  return fields.filter(([, ...values]) => values.some((value) => includesQuery(value, normalized))).map(([field]) => field);
}

export function filterDirectoryResources(resources, filters = {}) {
  return resources.filter((resource) => {
    if (filters.browseCategory && resourceCategoryFor(resource) !== filters.browseCategory) return false;
    if (filters.category && primaryBrowseCategory(resource) !== filters.category) return false;
    if (filters.collection && !(resource.featuredCollections || []).includes(filters.collection)) return false;
    if (filters.lane && filters.lane !== "all" && resource.resourceLane !== filters.lane) return false;
    if (filters.owner && !includesQuery(resource.publisher, filters.owner)) return false;
    if (filters.framework && !resource.frameworks.some((value) => includesQuery(value, filters.framework))) return false;
    if (filters.lifecycle && !resource.lifecycleStages.some((value) => value.toLowerCase() === filters.lifecycle.toLowerCase())) return false;
    if (filters.audience && !resource.audiences.some((value) => includesQuery(value, filters.audience))) return false;
    if (filters.resourceType && resource.resourceType !== filters.resourceType) return false;
    if (filters.accessType && resource.accessType !== filters.accessType) return false;
    if (filters.costType && resource.costType !== filters.costType) return false;
    return true;
  });
}

/** Filter eligibility before applying editorial ordering. */
export function searchDirectoryResources(resources, query) {
  const results = searchResourceDocuments(resources, query).map(({ document }) => document);
  const destination = searchDestinationFor(query, [], results);
  if (!destination || destination.kind !== "resource") return results;
  const selected = results.find((resource) => resource.id === destination.id);
  return selected ? [selected, ...results.filter((resource) => resource.id !== destination.id)] : results;
}

export function sortDirectoryResources(resources, sort = "relevance", query = "") {
  const byName = (left, right) => left.name.localeCompare(right.name, "en", { sensitivity: "base", numeric: true }) || left.id.localeCompare(right.id);
  if (sort === "name" || (sort === "relevance" && !String(query).trim())) return [...resources].sort(byName);
  if (sort === "checked") {
    const checked = resource => {
      const value = typeof resource.lastCheckedAt === "string" ? Date.parse(resource.lastCheckedAt) : NaN;
      return Number.isFinite(value) ? value : -Infinity;
    };
    return [...resources].sort((left, right) => checked(left) === checked(right) ? byName(left, right) : checked(right) - checked(left));
  }
  return resources;
}

/** Reader categories preserve every resource type, including archived references. */
export const RESOURCE_CATEGORIES = [
  { id: 'tool', label: 'Tools' },
  { id: 'community_forum', label: 'Communities' },
  { id: 'portals', label: 'Portals & services' },
  { id: 'training', label: 'Training' },
  { id: 'dataset', label: 'Datasets' },
  { id: 'references', label: 'References & ecosystems' },
];
export function resourceCategoryId(value) {
  return RESOURCE_CATEGORIES.some(category => category.id === value) ? value : '';
}
export function resourceCategoryFor(resource) {
  const type = resource.resourceType || '';
  if (['tool', 'community_forum', 'training', 'dataset'].includes(type)) return type;
  if (/portal|service|directory|marketplace/.test(type)) return 'portals';
  return 'references';
}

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

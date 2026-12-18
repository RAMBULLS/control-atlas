// The capabilities document numbers pillars differently from RA 2.0.
// Keep both publisher identifiers intact and join only by reviewed names.
const pillarName = (name) =>
  name === 'Applications and Workloads' ? 'Applications and Workload' : name;

export function dodCapabilityParents(records) {
  const pillars = new Map();
  for (const record of records) {
    if (record.type !== 'zt_pillar') continue;
    const key = pillarName(record.title);
    if (!key || pillars.has(key)) throw new Error(`Ambiguous DoD Zero Trust pillar: ${key}`);
    pillars.set(key, record.id);
  }
  const parents = new Map();
  for (const record of records) {
    if (record.type !== 'zt_capability') continue;
    const parent = pillars.get(pillarName(record.family));
    if (!parent) throw new Error(`Unknown DoD Zero Trust pillar for ${record.id}: ${record.family}`);
    parents.set(record.id, parent);
  }
  return parents;
}

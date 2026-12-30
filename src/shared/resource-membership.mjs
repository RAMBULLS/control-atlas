/** Normalize only identities supported by the stored URL, without probing a link. */
export function normalizeMembershipUrl(value) {
  if (typeof value !== 'string' || !value.trim())
    return null;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
      return null;
    url.hash = '';
    url.hostname = url.hostname.toLowerCase();
    if (url.hostname === 'github.com')
      url.pathname = url.pathname.toLowerCase().replace(/\.git\/?$/, '');
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString().replace(/\/$/, '');
  }
  catch {
    return null;
  }
}
const list = value => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];
const refs = resource => [
  ['canonical_url', resource.canonicalUrl], ['project_url', resource.projectUrl], ['repository_url', resource.repositoryUrl],
  ...list(resource.alternateUrls).map(url => ['alternate_url', url]),
].flatMap(([kind, url]) => { const normalized = normalizeMembershipUrl(url); return normalized ? [{ kind, url, normalized }] : []; });
const statusLabel = status => status === 'historical_reference' ? 'Historical reference'
  : status === 'access_restricted' ? 'Restricted access' : status ? status.replaceAll('_', ' ') : 'Status not recorded';
function registryFacts(tool, retrievedOn) {
  return {
    toolId: tool.tool_id, registryPath: 'data/compliance-tool-registry.json', retrievedOn,
    status: tool.status || null, statusLabel: statusLabel(tool.status), classification: tool.classification || null,
    versionOrRelease: tool.version_or_release || null, provenanceNote: tool.provenance_note || null,
    supportedInputs: list(tool.supported_inputs), supportedOutputs: list(tool.supported_outputs),
    accessRequirements: list(tool.access_requirements), limitations: list(tool.limitations),
  };
}
/**
 * Display/search projection, NOT a fabricated Commons claim-evidence envelope.
 * Original resources and their claims remain untouched. Consumers render
 * membershipKind=tool_registry_projection using its toolRegistry provenance.
 */
export function mergeResourceMembership(resources, registry) {
  const tools = Array.isArray(registry) ? registry : registry?.tools || [];
  const matchedTools = new Map();
  const additions = [], audit = [], ids = new Set(resources.map(resource => resource.id));
  const originals = resources.map(resource => ({ resource, urls: refs(resource) }));
  const seen = new Map();
  const identities = new Map();
  for (const tool of tools) {
    const variants = identities.get(tool.tool_id) || new Set();
    variants.add(JSON.stringify(tool));
    identities.set(tool.tool_id, variants);
  }
  for (const tool of tools) {
    const retrieval = tool.retrieved_on || (!Array.isArray(registry) ? registry?.retrieved_on : null) || null;
    const base = {
      toolId: tool.tool_id || null, registryPath: 'data/compliance-tool-registry.json',
      retrievedOn: retrieval, linkState: 'unknown', linkStateReason: 'Membership reconciliation does not check link availability.'
    };
    if (!tool.tool_id || !tool.name) {
      audit.push({ ...base, disposition: 'unavailable', reason: 'missing_identity' });
      continue;
    }
    if (identities.get(tool.tool_id)?.size > 1) {
      audit.push({ ...base, disposition: 'conflict', reason: 'conflicting_registry_identity' });
      continue;
    }
    if (seen.has(tool.tool_id)) {
      audit.push({ ...base, disposition: 'duplicate_registry_entry', reason: JSON.stringify(seen.get(tool.tool_id)) === JSON.stringify(tool) ? 'identical_entry' : 'conflicting_entry' });
      continue;
    }
    seen.set(tool.tool_id, tool);
    const toolUrls = [tool.project_url, tool.repository_url].map(normalizeMembershipUrl).filter(Boolean);
    const matches = originals.flatMap(({ resource, urls }) => {
      const matching = urls.filter(ref => toolUrls.includes(ref.normalized));
      if (!matching.length)
        return [];
      return [{ resource, matching, score: matching.some(ref => ref.kind === 'canonical_url') ? 3 : matching.some(ref => ref.kind === 'alternate_url') ? 2 : 1 }];
    }).sort((a, b) => b.score - a.score || a.resource.id.localeCompare(b.resource.id));
    const highest = matches.filter(match => match.score === matches[0]?.score);
    if (highest.length > 1) {
      audit.push({ ...base, disposition: 'conflict', reason: 'ambiguous_exact_urls', resourceIds: highest.map(match => match.resource.id) });
      continue;
    }
    if (highest.length === 1) {
      const { resource, matching } = highest[0];
      // A list of language bindings is not an assertion that other bindings do not exist.
      const conflicts = [];
      matchedTools.set(resource.id, registryFacts(tool, retrieval));
      audit.push({
        ...base, disposition: 'matched', resourceId: resource.id, alias: resource.name !== tool.name,
        names: { commons: resource.name, registry: tool.name }, matchingUrls: matching,
        relatedResourceIds: matches.filter(match => match.resource.id !== resource.id).map(match => match.resource.id), conflicts
      });
      continue;
    }
    const canonicalUrl = [tool.project_url, tool.repository_url].find(url => normalizeMembershipUrl(url));
    const id = 'tool-' + tool.tool_id;
    if (!canonicalUrl || ids.has(id)) {
      audit.push({ ...base, disposition: 'unavailable', reason: !canonicalUrl ? 'no_valid_destination' : 'resource_id_collision', resourceId: id });
      continue;
    }
    const toolRegistry = registryFacts(tool, retrieval);
    const projection = {
      membershipKind: 'tool_registry_projection', id, slug: id, name: tool.name, shortName: tool.name,
      summary: tool.purpose || '', canonicalUrl, publisher: tool.maintainer || '', maintainer: tool.maintainer || '', resourceType: 'tool',
      publisherType: /Defense Information Systems Agency|NUWC Division Newport/.test(tool.maintainer || '') ? 'government_or_organization' : 'open_source_project',
      resourceLane: tool.status === 'historical_reference' ? 'legacy' : tool.classification === 'community_reference' ? 'open_source' : /Defense Information Systems Agency/.test(tool.maintainer || '') ? 'official' : 'practitioner',
      lastCheckedAt: null,
      frameworks: [], programs: [], lifecycleStages: [], audiences: [], artifactTypes: list(tool.artifact_families),
      technologyScopes: [], featuredCollections: [], companionResources: [], searchAliases: [], searchKeywords: [],
      sourceRefs: [tool.project_url, tool.repository_url].filter(url => normalizeMembershipUrl(url)), toolRegistry,
      ...(normalizeMembershipUrl(tool.repository_url) ? { repositoryUrl: tool.repository_url } : {}),
      ...(tool.license && !/not publicly verifiable/i.test(tool.license) ? { license: tool.license } : {}),
      ...(normalizeMembershipUrl(tool.license_url) ? { licenseUrl: tool.license_url } : {}),
    };
    additions.push(projection);
    ids.add(id);
    // Repeated registry references resolve to this projection, not a second entry.
    originals.push({ resource: projection, urls: refs(projection) });
    audit.push({ ...base, disposition: 'added', resourceId: id, status: tool.status || null, destination: canonicalUrl });
  }
  return { resources: [...resources.map(resource => matchedTools.has(resource.id) ? { ...resource, toolRegistry: matchedTools.get(resource.id) } : resource), ...additions], additions, audit };
}

/** A reviewed access observation is not a new source verification or lifecycle verdict. */
export function applyResourceAccessObservations(resources, observations = []) {
  return resources.map(resource => {
    const knownUrls = new Set([resource.canonicalUrl, ...(resource.alternateUrls || [])]);
    const observation = observations.find(entry => entry.resourceId === resource.id &&
      entry.outcome === 'access_denied' && typeof entry.note === 'string' && entry.note.trim() &&
      /^\d{4}-\d{2}-\d{2}$/.test(entry.observedOn || '') &&
      Number.isFinite(Date.parse(entry.observedOn + 'T00:00:00Z')) &&
      new Date(entry.observedOn + 'T00:00:00Z').toISOString().slice(0, 10) === entry.observedOn &&
      Array.isArray(entry.urls) && entry.urls.length > 0 && entry.urls.every(url => knownUrls.has(url)));
    return observation ? { ...resource, warnings: [...new Set([...(resource.warnings || []), observation.note])],
      accessObservation: observation } : resource;
  });
}

/** Restricted access notes are public only when the claim has reviewed evidence. */
export function reviewedAccessNotes(resource) {
  return resource.resourceType === "restricted_service" && resource.claimEvidence?.some(claim =>
    claim.fieldPath === "/publicAccessNotes" && claim.reviewStatus === "reviewed" && claim.evidenceRefs?.length)
    ? resource.publicAccessNotes : undefined;
}

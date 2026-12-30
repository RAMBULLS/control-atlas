// Catalog output ownership is explicit; unknown files cannot acquire a baseline.
export const CATALOG_REFRESH_PROFILES = Object.freeze({
  'cisa-cpg': 'cisa-cpg',
  'cmmc-2': 'cmmc-practices', 'csf-2': 'csf-subcategories', 'cui-policy': 'cui-policy',
  'disa-cci': 'ccis', 'disa-srg': 'srg-requirements', 'disa-stig': 'stig-rules',
  'dod-rai': 'dod-rai', 'dod-zt': 'dod-zt', 'fedramp-rev5': 'fedramp-baselines',
  'fedramp-2026': 'fedramp-2026-catalog', 'fips-199': 'fips-199', 'fips-200': 'fips-200',
  'microsoft-zt-maturity': 'microsoft-zt-maturity', 'mitre-attack': 'attack-techniques-enterprise',
  'mitre-attack-ics': 'attack-techniques-ics', 'mitre-d3fend': 'd3fend-countermeasures',
  'nist-800-171': 'requirements-800-171', 'nist-800-171-rev2': 'requirements-800-171-rev2',
  'nist-800-172': 'requirements-800-172', 'nist-800-37': 'tasks-800-37',
  'nist-800-53': 'controls-800-53', 'nist-800-53b': '800-53b-baselines',
  'nist-ai-rmf': 'ai-rmf', 'nist-iot-cybersecurity': 'nist-iot-cybersecurity',
  'nist-mobile-threats': 'nist-mobile-threats', 'nist-ssdf': 'ssdf', 'nist-zt': 'nist-zt',
});

// The archive contains a DISA cci_list document. Its XML vocabulary
// determines the profile for both the items and the control references.
export const CCI_DOCUMENT = Object.freeze({ format: 'xml', parser: 'cci-xml', parser_version: '1.0.0' });

/** Resolve OSCAL evidence from the native input that actually produced a catalog. */
export function admittedOscalArtifactInputs(registry, readJson) {
  const result = new Map();
  const official = (url) => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' && parsed.hostname === 'raw.githubusercontent.com'
        && !parsed.username && !parsed.password && !parsed.port
        && /^\/usnistgov\/oscal-content\/[^/]+\/nist\.gov\/.+\.json$/.test(parsed.pathname);
    } catch { return false; }
  };
  for (const bundle of registry.catalog_source_bundles || []) {
    const basename = CATALOG_REFRESH_PROFILES[bundle.catalog_id];
    if (!basename) continue;
    const artifacts = (registry.artifacts || []).filter((artifact) => artifact.format === 'oscal_json'
      && ((bundle.primary_artifact_ids || []).includes(artifact.id) || artifact.publication_source_id === bundle.publication_source_id));
    if (!artifacts.length) continue;
    let catalog;
    try { catalog = readJson(`data/${basename}.json`); } catch { continue; }
    let inputs = [catalog.publisher_inventory, ...(catalog.publisher_inventory?.context_artifacts || [])]
      .filter(Boolean).map((input) => ({ url: input.source_url, sha256: input.source_sha256,
        byte_length: input.source_byte_length, publisher_version: input.publisher_version,
        context_only: input !== catalog.publisher_inventory }));
    if (bundle.catalog_id === 'nist-800-53b') {
      try {
        const manifest = readJson('data/nist-800-53b-profile-manifest.json');
        const controls = readJson('data/controls-800-53.json').publisher_inventory;
        if (manifest.catalog.sha256 !== controls.source_sha256 || manifest.catalog.byte_length !== controls.source_byte_length
          || manifest.profiles.some((profile) => profile.import_urls?.length !== 1 || profile.import_urls[0] !== manifest.catalog.url)) {
          throw new Error('Baseline profiles do not bind the admitted control catalog');
        }
        inputs = manifest.profiles.map((profile) => ({ url: profile.url, sha256: profile.sha256, byte_length: profile.byte_length,
          publisher_version: profile.publisher_version, receipt_scope: 'publisher_revision_retrieval' }));
      } catch { inputs = []; }
    }
    for (const artifact of artifacts) {
      const filename = String(artifact.artifact_url || '').split('/').at(-1);
      const matches = inputs.filter((input) => official(input.url)
        && input.url.split('/').at(-1) === filename
        && /^sha256:[a-f0-9]{64}$/.test(input.sha256 || '')
        && Number.isSafeInteger(input.byte_length) && input.byte_length > 0 && input.publisher_version);
      if (matches.length > 1 || result.has(artifact.id)) throw new Error(`Ambiguous admitted OSCAL input: ${artifact.id}`);
      if (matches.length === 1) result.set(artifact.id, { ...matches[0], publication_source_id: artifact.publication_source_id,
        receipt_source_ids: [...new Set([bundle.publication_source_id, artifact.publication_source_id, catalog.source_key])] });
    }
  }
  return result;
}

// Published relationship sets a refresh can rewrite, with the direction they are
// published in (source catalog -> target catalog). Their accepted changes are
// recorded in the change log beside catalog changes.
export const RELATIONSHIP_SET_ENDPOINTS = Object.freeze({
  'maps/800-53-to-csf.json': Object.freeze(['nist-800-53', 'csf-2']),
  'maps/800-53-to-800-171.json': Object.freeze(['nist-800-171', 'nist-800-53']),
  'maps/800-171-to-csf.json': Object.freeze(['nist-800-171', 'csf-2']),
  'maps/cci-to-800-53.json': Object.freeze(['disa-cci', 'nist-800-53']),
  'maps/stig-srg-to-cci.json': Object.freeze(['disa-stig', 'disa-cci']),
  'maps/attack-to-d3fend.json': Object.freeze(['mitre-attack', 'mitre-d3fend']),
  'maps/d3fend-to-800-53.json': Object.freeze(['mitre-d3fend', 'nist-800-53']),
});
export const REFRESHED_RELATIONSHIP_SETS = Object.freeze(Object.keys(RELATIONSHIP_SET_ENDPOINTS));

export const INDEPENDENT_REFRESH_CATALOGS = new Set([
  'cisa-cpg',
  'disa-cci',
  'csf-2', 'fedramp-2026', 'mitre-attack', 'mitre-attack-ics', 'mitre-d3fend',
  'nist-800-171', 'nist-800-171-rev2', 'nist-800-172', 'nist-800-53', 'nist-ai-rmf', 'nist-ssdf',
]);

export const catalogPath = (id) => {
  if (!Object.hasOwn(CATALOG_REFRESH_PROFILES, id)) throw new Error(`Unknown refresh catalog: ${id}`);
  return `data/${CATALOG_REFRESH_PROFILES[id]}.json`;
};

// Publisher-side reconciliation a fetcher must satisfy for a large change to be
// corroborated without a versioned publisher document. Paths are read from a
// manifest the fetch wrote; every `zero` field must be 0 and the parts must
// add up to the publisher's expected total.
const DISA_RECONCILIATION = Object.freeze({
  file: 'data/disa-artifact-manifest.json',
  zero: ['publications.failed_publications', 'publications.missing_publications', 'reconciliation.failed_files'],
  sum: {
    total: 'publications.expected_canonical_publications',
    parts: ['publications.represented_in_compilation', 'publications.standalone_ingested'],
  },
});
export const PUBLISHER_RECONCILIATION = Object.freeze({
  'disa-stig': DISA_RECONCILIATION,
  'disa-srg': DISA_RECONCILIATION,
});

export function publisherReconciled(rule, manifest) {
  if (!rule) return false;
  const field = (path) => path.split('.').reduce((value, key) => value?.[key], manifest);
  if (!rule.zero.every((path) => field(path) === 0)) return false;
  const total = field(rule.sum.total);
  return Number.isSafeInteger(total) && total > 0 &&
    rule.sum.parts.reduce((sum, path) => sum + (Number.isSafeInteger(field(path)) ? field(path) : NaN), 0) === total;
}

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadSourceRegistry, sourceCheckFreshness, validateSourceRegistry } from '../tools/validators/source-registry.mjs';
import { migrateSourceRegistryDocument } from '../scripts/migrate-source-truth-profiles.mjs';
import { assertPublisherVolume } from './helpers/publisher-volume.mjs';

const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
const ontology = JSON.parse(readFileSync('data/d3fend-countermeasures.json', 'utf8'));

test('a changed D3FEND capture updates the version note without changing check dates or the mappings', () => {
  const sourceId = 'mitre-d3fend-ontology';
  const fedramp = JSON.parse(readFileSync('data/fedramp-2026-catalog.json', 'utf8'));
  const original = structuredClone(registry);
  const artifact = (document, id) => document.artifacts.find(row => row.id === 'artifact-' + id);
  const before = structuredClone(artifact(original, 'mitre-d3fend-mappings'));
  const checks = structuredClone(original.freshness);
  for (const version of ['1.6.0', '1.7.0']) {
    const input = { ...ontology, source_version: version };
    const result = migrateSourceRegistryDocument(original, fedramp, new Map([[sourceId, input]]));
    const capture = artifact(result, sourceId);
    assert.equal(capture.version, version);
    assert.equal(capture.metadata.version_binding, 'The committed, checksummed ontology capture identifies publisher version ' + version + '.');
    assert.equal(capture.sha256, input.checksum);
    assert.equal(capture.byte_length, input.source_artifact_byte_length);
    assert.deepEqual(artifact(result, 'mitre-d3fend-mappings'), before);
    assert.deepEqual(result.freshness, checks);
  }
});

test('statutory publication names retain the section sign without an encoding artifact', () => {
  assert.doesNotMatch(JSON.stringify(registry), /\u00c2\u00a7|\u00e2\u20ac/,
    'source names and their public references must not carry corrupted section signs or dashes');
  const statutes = registry.publications.filter((entry) => /^authority-(?:usc-|pl-)/.test(entry.id));
  assert.ok(statutes.length > 0);
  for (const entry of statutes) {
    for (const field of ['name', 'display_name']) {
      assert.ok(entry[field].includes('\u00a7'), `${entry.id} ${field} must identify its section`);
      assert.ok(!entry[field].includes('\u00c2'), `${entry.id} ${field} contains a corrupted section sign`);
    }
  }
});

test('source registry schema 5.0 validates the federal source contract', () => {
  const errors = validateSourceRegistry(registry);
  assert.deepEqual(errors, []);
  assert.equal(registry.schema_version, '5.0');
  assert.ok(Array.isArray(registry.publications));
  assert.ok(Array.isArray(registry.artifacts));
  assert.ok(Array.isArray(registry.catalog_source_bundles));
  assert.ok(registry.publications.every((pub) => pub.authority_class));
  assert.ok(registry.publications.every((pub) => pub.owner));
  assert.ok(registry.publications.every((pub) => pub.lifecycle_status));
  assert.ok(registry.publications.every((pub) => pub.access_status));
  assert.ok(registry.publications.every((pub) => pub.license_or_use));
});

test('DoDI 8510.01 is a canonical official publication rather than a Resource', () => {
  const publication = registry.publications.find(
    (entry) => entry.id === 'authority-dodi-8510-01',
  );
  assert.ok(publication);
  assert.equal(publication.display_name, 'DoDI 8510.01');
  assert.equal(publication.entity_kind, 'publication');
  assert.equal(publication.lifecycle_status, 'active');
  assert.equal(publication.version, 'July 19, 2022');
  assert.equal(
    publication.artifact_url,
    'https://www.esd.whs.mil/Portals/54/Documents/DD/issuances/dodi/851001p.pdf',
  );
  assert.equal(
    publication.catalog_browse_url,
    'https://www.esd.whs.mil/Directives/issuances/dodi/',
  );
});

test('artifact publishers inherit from their declared parent publication', () => {
  const { artifacts, byId } = loadSourceRegistry(registry);
  for (const artifact of artifacts) {
    const loaded = byId.get(artifact.id);
    const parent = byId.get(artifact.publication_source_id);
    assert.ok(parent, `${artifact.id} parent publication is unresolved`);
    assert.equal(loaded.owner, artifact.owner || parent.owner, artifact.id);
    assert.equal(
      loaded.metadata.owner_resolution,
      artifact.owner ? 'artifact' : 'parent_publication',
      artifact.id,
    );
    assert.notEqual(loaded.owner, 'Publisher not recorded', artifact.id);
  }
});

test('loaded sources expose additive freshness fields', () => {
  const { byId } = loadSourceRegistry(registry);
  assert.equal(byId.get('nist-oscal').sync_model, 'auto_synced');
  assert.equal(byId.get('nist-oscal').stale_after_days, 45);
  assert.equal(byId.get('community-cci-research').last_imported, null);
  assert.equal(byId.get('community-cci-research').hash, null);
});

test('missing verification dates stay missing instead of receiving a generated fallback', () => {
  const withoutDate = structuredClone(registry);
  const freshness = withoutDate.freshness.sources[0];
  delete freshness.last_checked;
  const loaded = loadSourceRegistry(withoutDate);
  assert.equal(loaded.byId.get(freshness.source_id).last_checked, null);
});

test('runtime hides the unsupported 53A proxy check before normal reconciliation persists its history', () => {
  const id = 'nist-800-53a-assessment-procedures';
  const input = structuredClone(registry);
  const original = input.freshness.sources.find((entry) => entry.source_id === id);
  original.last_checked = '2026-10-08';
  delete original.check_evidence;
  delete original.unsupported_check_history;
  const before = structuredClone(original);
  const inputBefore = structuredClone(input);
  const loaded = loadSourceRegistry(input).byId.get(id);
  assert.equal(loaded.last_checked, null);
  assert.equal(loaded.retrieved_at, input.publications.find((entry) => entry.id === id).retrieved_at);
  assert.deepEqual(loaded.unsupported_check_history, [{
    last_checked: before.last_checked,
    status: 'unsupported_source_identity',
    reason: 'Legacy check date came from the SP 800-53 Rev. 5 control-catalog refresh, not an SP 800-53A assessment-procedure retrieval.',
    evidence_locator: 'data/controls-800-53.json',
  }]);
  assert.deepEqual(original, before, 'runtime projection does not rewrite the stored audit record');
  assert.deepEqual(input, inputBefore, 'runtime loading does not mutate canonical source or publication objects');
  assert.equal(loadSourceRegistry(input).byId.get('nist-oscal').last_checked,
    input.freshness.sources.find((entry) => entry.source_id === 'nist-oscal').last_checked);
});

test('explicit null ledger checks cannot resurrect a legacy source date', () => {
  const input = structuredClone(registry);
  const id = 'nist-800-53a-assessment-procedures';
  input.publications.find((entry) => entry.id === id).last_checked = '2026-10-08';
  input.sources.find((entry) => entry.id === id).last_checked = '2026-10-08';
  input.freshness.sources.find((entry) => entry.source_id === id).last_checked = null;
  assert.equal(loadSourceRegistry(input).byId.get(id).last_checked, null);
});

test('legacy-only source projection also leaves its canonical input untouched', () => {
  const id = 'nist-800-53a-assessment-procedures';
  const input = { schema_version: '5.0', sources: [{ id, license_or_use: 'Public domain', last_checked: '2026-10-08', retrieved_at: '2026-06-13' }],
    freshness: { sources: [{ source_id: id, last_checked: '2026-10-08' }] } };
  const before = structuredClone(input);
  const source = loadSourceRegistry(input).byId.get(id);
  assert.equal(source.last_checked, null);
  assert.equal(source.unsupported_check_history[0].last_checked, '2026-10-08');
  assert.deepEqual(input, before);
});

test('legacy check correction preserves audit history and genuine future 53A evidence', () => {
  const legacy = { source_id: 'nist-800-53a-assessment-procedures', last_checked: '2026-10-08',
    last_imported: '2026-09-10', hash: `sha256:${'a'.repeat(64)}` };
  const corrected = sourceCheckFreshness(legacy);
  assert.equal(corrected.last_checked, null);
  assert.equal(corrected.last_imported, legacy.last_imported);
  assert.equal(corrected.hash, legacy.hash);
  assert.deepEqual(sourceCheckFreshness(corrected), corrected, 'migration is idempotent');
  const evidence = { scope: 'publisher_artifact_retrieval', checked_at: '2026-10-09T12:00:00Z',
    requests: [{ url: 'https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-53Ar5.pdf',
      checked_at: '2026-10-09T12:00:00Z', http: 200, validation: 'revalidated', sha256: `sha256:${'b'.repeat(64)}`, byte_length: 100 }] };
  // Deliberate future admitted-input fixture, not an addition to the registry.
  const futureArtifact = { id: 'artifact-fixture-nist-800-53a', publication_source_id: legacy.source_id,
    source_role: 'assessment', authority_class: 'publisher', origin: 'publisher_exact', format: 'pdf', artifact_url: evidence.requests[0].url,
    sha256: evidence.requests[0].sha256, byte_length: 100, record_count: 0, relationship_count: 0 };
  const supported = { ...corrected, last_checked: '2026-10-09', check_evidence: evidence };
  assert.equal(sourceCheckFreshness(supported).last_checked, null, 'official URL alone does not admit an artifact');
  assert.deepEqual(sourceCheckFreshness(supported, [futureArtifact]), supported);
  const runtime = (freshness) => loadSourceRegistry({
    schema_version: '5.0',
    sources: [{ id: legacy.source_id, license_or_use: 'Public domain', last_checked: '2026-10-08', retrieved_at: '2026-06-13' }],
    artifacts: [futureArtifact],
    freshness: { sources: [freshness] },
  }).byId.get(legacy.source_id);
  assert.equal(runtime(corrected).last_checked, null);
  assert.deepEqual(runtime(corrected).unsupported_check_history, corrected.unsupported_check_history);
  assert.equal(runtime(supported).last_checked, '2026-10-09');
  assert.deepEqual(runtime(supported).unsupported_check_history, corrected.unsupported_check_history);
  const wrongPublication = { ...supported, check_evidence: { ...evidence, requests: [{ ...evidence.requests[0],
    url: 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/SP800-53/rev5/json/NIST_SP-800-53_rev5_catalog.json' }] } };
  const rejected = sourceCheckFreshness(wrongPublication, [futureArtifact]);
  assert.equal(rejected.last_checked, null);
  assert.equal(rejected.check_evidence, null);
  assert.equal(rejected.unsupported_check_history.length, 2);
  assert.deepEqual(rejected.unsupported_check_history[1].check_evidence, wrongPublication.check_evidence);
  assert.match(rejected.unsupported_check_history[1].reason, /does not match an admitted SP 800-53A publisher procedure artifact/);
  assert.deepEqual(rejected.unsupported_check_history[0], corrected.unsupported_check_history[0]);
  for (const url of [
    'https://example.com/nistpubs/SpecialPublications/NIST.SP.800-53Ar5.pdf',
    'https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-53Ar5-mappings.pdf',
  ]) {
    const request = { ...evidence.requests[0], url };
    const mismatched = { ...supported, check_evidence: { ...evidence, requests: [request] } };
    assert.equal(sourceCheckFreshness(mismatched, [{ ...futureArtifact, artifact_url: url }]).last_checked, null, url);
  }
  for (const changedArtifact of [
    { ...futureArtifact, publication_source_id: 'nist-800-53' },
    { ...futureArtifact, sha256: `sha256:${'c'.repeat(64)}` },
    { ...futureArtifact, byte_length: 101 },
    { ...futureArtifact, origin: 'publisher_normalized' },
  ]) assert.equal(sourceCheckFreshness(supported, [changedArtifact]).last_checked, null);
  const redirected = { ...supported, check_evidence: { ...evidence,
    requests: [{ ...evidence.requests[0], resolved_url: 'https://example.com/NIST.SP.800-53Ar5.pdf' }] } };
  assert.equal(sourceCheckFreshness(redirected, [futureArtifact]).last_checked, null);
});

test('reviewed publication identity stays distinct from parser artifacts', () => {
  const { byId } = loadSourceRegistry(registry);

  const rai = byId.get('dod-rai-toolkit');
  assert.equal(rai.version, null);
  assert.equal(
    rai.catalog_browse_url,
    'https://www.ai.mil/Latest/Blog/Article-Display/Article/3940314/responsible-ai-toolkit/',
  );
  assert.equal(
    rai.artifact_url,
    'https://www.ai.mil/Latest/Blog/Article-Display/Article/3940314/responsible-ai-toolkit/',
  );
  assert.match(rai.metadata.version_unknown_reason, /do not expose a release version/);
  assert.match(rai.metadata.provenance_note, /CDAO Responsible AI Toolkit article is the official source/);

  const derivedCatalog = registry.sources.find((entry) => entry.id === 'dod-rai-toolkit');
  assert.equal(derivedCatalog.provenance_class, 'control_atlas_derived');
  assert.match(derivedCatalog.metadata.provenance_note, /not the publisher's own wording/);

  assert.match(
    byId.get('artifact-ai-mil-responsible-ai').metadata.version_unknown_reason,
    /does not expose a release version/,
  );
  assert.match(
    byId.get('artifact-dod-rai-toolkit').metadata.version_unknown_reason,
    /does not expose a release version/,
  );
  assert.equal(byId.get('artifact-dod-rai-toolkit').source_role, 'reference_only');

  const d3fend = byId.get('mitre-d3fend-ontology');
  assert.equal(d3fend.version, ontology.source_version);
  assert.equal(d3fend.retrieved_at, ontology.snapshot_date);
  assert.match(ontology.source_version, /^\d+\.\d+\.\d+$/);
  assert.equal(d3fend.catalog_browse_url, 'https://d3fend.mitre.org/');
  assert.equal(d3fend.artifact_url, 'https://d3fend.mitre.org/ontologies/d3fend.json');

  const assessment = byId.get('nist-800-53a-assessment-procedures');
  // SP 800-53A is a separate edition from the control catalog supplying the projection.
  const publication = registry.publications.find(entry => entry.id === assessment.id);
  assert.match(publication.version, /^Revision 5, Release \d+\.\d+\.\d+$/);
  assert.equal(assessment.version, publication.version);
  assert.equal(assessment.catalog_browse_url, 'https://csrc.nist.gov/pubs/sp/800/53/a/r5/final');
  assert.match(assessment.artifact_url, /NIST_SP-800-53_rev5_catalog\.json$/);

  const iot = byId.get('nist-iot-device-cybersecurity-requirement-catalogs');
  assert.equal(iot.version, 'Spring 2021');
  assert.equal(iot.lifecycle_status, 'active');
  assert.equal(byId.get('nist-iot-requirements-80053-mapping-draft').lifecycle_status, 'draft');
  assert.equal(byId.get('nist-iot-requirements-csf11-mapping-draft').lifecycle_status, 'draft');

  assert.equal(
    byId.get('nist-800-53b-baselines').artifact_url,
    'https://github.com/usnistgov/oscal-content/tree/main/nist.gov/SP800-53/rev5',
  );
  const baselines = JSON.parse(readFileSync('data/800-53b-baselines.json', 'utf8'));
  const versions = new Set(baselines.records.map(entry => entry.source.version));
  assert.equal(versions.size, 1);
  const [version] = versions;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(byId.get('nist-800-53b-baselines').version, `Revision 5, Release ${version}`);
});

test('SP 800-171 and SP 800-172 publication identities stay distinct from source artifacts', () => {
  const publicationById = new Map(registry.publications.map((entry) => [entry.id, entry]));
  const artifactById = new Map(registry.artifacts.map((entry) => [entry.id, entry]));

  const rev2 = publicationById.get('nist-800-171-rev2');
  assert.equal(rev2.name, 'SP 800-171 Rev. 2');
  assert.equal(rev2.display_name, 'SP 800-171 Rev. 2');
  assert.equal(rev2.metadata.identity_kind, 'publication');
  assert.equal(rev2.profile_id, 'publication.publication');

  const rev3 = publicationById.get('nist-800-172-rev3');
  assert.equal(rev3.name, 'SP 800-172 Rev. 3');
  assert.equal(rev3.display_name, 'SP 800-172 Rev. 3');
  assert.equal(rev3.metadata.identity_kind, 'publication');
  assert.equal(rev3.profile_id, 'publication.publication');

  const mapping = publicationById.get('nist-800-171-oscal-mappings');
  assert.equal(mapping.name, 'NIST SP 800-171 Rev. 3 OSCAL Control References');
  assert.equal(mapping.display_name, 'SP 800-171 Rev. 3 OSCAL Control References');
  assert.equal(mapping.metadata.identity_kind, 'mapping');
  assert.equal(mapping.metadata.canonical_publication_id, 'nist-800-171');
  assert.equal(mapping.profile_id, 'publication.mapping');

  const expectedArtifacts = {
    'artifact-nist-800-171-rev2': {
      name: 'NIST SP 800-171 Rev. 2 Security Requirements CSV Artifact',
      publicationSourceId: 'nist-800-171-rev2',
      sourceRole: 'primary_data',
      format: 'csv',
      artifactUrl: 'https://csrc.nist.gov/files/pubs/sp/800/171/r2/upd1/final/docs/sp800-171r2-security-reqs.csv',
      parser: 'csv',
      catalogId: 'nist-800-171-rev2',
      catalogPath: 'data/requirements-800-171-rev2.json',
    },
    'artifact-nist-800-172-rev3': {
      name: 'NIST SP 800-172 Rev. 3 OSCAL Catalog Artifact',
      publicationSourceId: 'nist-800-172-rev3',
      sourceRole: 'primary_data',
      format: 'oscal_json',
      artifactUrl: 'https://raw.githubusercontent.com/usnistgov/oscal-content/v1.5.0/nist.gov/SP800-172/rev3/json/NIST_SP800-172_rev3_catalog.json',
      parser: 'oscal-json',
      catalogId: 'nist-800-172',
      catalogPath: 'data/requirements-800-172.json',
    },
    'artifact-nist-800-171-oscal-mappings': {
      name: 'NIST SP 800-171 Rev. 3 OSCAL Control References Artifact',
      publicationSourceId: 'nist-800-171-oscal-mappings',
      sourceRole: 'mapping',
      format: 'oscal_json',
      artifactUrl: 'https://raw.githubusercontent.com/usnistgov/oscal-content/v1.5.0/nist.gov/SP800-171/rev3/json/NIST_SP800-171_rev3_catalog.json',
      parser: 'oscal-json',
      catalogId: 'nist-800-171',
      catalogPath: 'data/requirements-800-171.json',
    },
  };

  const hydration = new Map(JSON.parse(readFileSync('data/artifact-hydration-manifest.json', 'utf8')).results.map((entry) => [entry.id, entry]));
  for (const [id, expected] of Object.entries(expectedArtifacts)) {
    const artifact = artifactById.get(id);
    assert.ok(artifact, `${id} must remain registered`);
    assert.equal(artifact.name, expected.name, id);
    assert.equal(artifact.publication_source_id, expected.publicationSourceId, id);
    assert.equal(artifact.source_role, expected.sourceRole, id);
    assert.equal(artifact.format, expected.format, id);
    const actualUrl = new URL(artifact.artifact_url);
    const expectedUrl = new URL(expected.artifactUrl);
    assert.equal(actualUrl.origin, expectedUrl.origin, `${id}: publisher authority`);
    if (expectedUrl.hostname === 'raw.githubusercontent.com') {
      // Publisher release refs can advance; owner, repository and artifact path cannot drift.
      const actualPath = actualUrl.pathname.split('/');
      const expectedPath = expectedUrl.pathname.split('/');
      assert.ok(actualPath[3], `${id}: publisher repository ref is required`);
      actualPath[3] = expectedPath[3];
      assert.deepEqual(actualPath, expectedPath, `${id}: publisher artifact identity`);
    } else {
      assert.equal(actualUrl.href, expectedUrl.href, id);
    }
    assert.equal(artifact.parser, expected.parser, id);
    const observed = assertPublisherVolume(expected.catalogId, expected.catalogPath);
    const evidence = hydration.get(id);
    assert.equal(evidence?.status, 'OK', `${id}: retained hydration evidence is required`);
    assert.match(artifact.sha256, /^sha256:[a-f0-9]{64}$/, id);
    assert.ok(Number.isSafeInteger(artifact.byte_length) && artifact.byte_length > 0, id);
    assert.ok(Number.isSafeInteger(artifact.record_count) && artifact.record_count >= observed.record_count, id);
    if (artifact.format === 'csv') {
      const { publisher_inventory: inventory } = JSON.parse(readFileSync(expected.catalogPath, 'utf8'));
      if (artifact.sha256 === inventory.source_sha256 && artifact.byte_length === inventory.source_byte_length) {
        assert.equal(artifact.record_count, inventory.eligible_count, 'Same CSV file must agree on logical records');
      }
    }
    assert.ok(Number.isSafeInteger(artifact.relationship_count) && artifact.relationship_count > 0, id);
    assert.equal(artifact.sha256, evidence.sha256, `${id}: registry and retrieval evidence agree`);
    assert.equal(artifact.byte_length, evidence.byte_length, id);
    assert.equal(artifact.record_count, evidence.record_count, id);
  }
});

test('source registry rejects invalid or incomplete freshness metadata', () => {
  const invalid = structuredClone(registry);
  invalid.freshness.sources[0].last_checked = '2026-02-30';
  invalid.freshness.sources[1].hash = 'sha256:placeholder';
  const linkOut = invalid.freshness.sources.find((entry) => entry.sync_model === 'link_out');
  linkOut.last_imported = '2026-01-01';
  const malformedIds = new Set([
    invalid.freshness.sources[0].source_id, invalid.freshness.sources[1].source_id, linkOut.source_id,
  ]);
  const missingSource = invalid.sources.find((source) => !malformedIds.has(source.id));
  assert.ok(missingSource, 'fixture includes a distinct required source');
  assert.ok(invalid.freshness.sources.some((entry) => entry.source_id === missingSource.id));
  invalid.freshness.sources = invalid.freshness.sources.filter((entry) => entry.source_id !== missingSource.id);
  const errors = validateSourceRegistry(invalid);
  assert.ok(errors.some((error) => error.includes('last_checked')));
  assert.ok(errors.some((error) => error.includes('sha256 digest')));
  assert.ok(errors.some((error) => error.includes('link-out source')));
  assert.ok(errors.includes(`missing freshness entry for source ${missingSource.id}`));
});

test('manual review records never fabricate content checksums', () => {
  const invalid = structuredClone(registry);
  const manual = invalid.sources.find(
    (source) => source.retrieval_method === 'manual_review',
  );
  manual.checksum = 'sha256:publication_identity_placeholder';
  const errors = validateSourceRegistry(invalid);
  assert.ok(
    errors.some(
      (error) =>
        error.includes(`manual-review source ${manual.id}`) &&
        error.includes('null or a sha256 digest'),
    ),
  );

  for (const source of registry.sources.filter(
    (entry) => entry.retrieval_method === 'manual_review',
  )) {
    assert.ok(
      source.checksum === null || /^sha256:[a-f0-9]{64}$/.test(source.checksum),
      `${source.id} has a fabricated checksum`,
    );
  }
});

test('source provenance and eligibility remain separate', () => {
  const { sources } = loadSourceRegistry(registry);
  assert.ok(sources.length >= 35);
  assert.ok(!sources.some((source) => source.provenance_class === 'inferred'));
  assert.ok(!sources.some((source) => source.provenance_class === 'excluded'));
  assert.ok(sources.some((source) => source.eligibility_status === 'excluded'));
});

test('ingestion sources cannot publish records as publication identities', () => {
  const { byId } = loadSourceRegistry(registry);
  for (const id of ['nist-oscal', 'nist-ssdf-oscal']) {
    assert.equal(byId.get(id).metadata.identity_kind, 'ingestion');
    assert.equal(byId.get(id).graph_eligible, false);
  }
  for (const id of ['nist-800-53', 'nist-800-171', 'nist-csf-2', 'nist-ssdf']) {
    assert.equal(byId.get(id).metadata.identity_kind, 'publication');
    assert.equal(byId.get(id).graph_eligible, true);
  }
});

test('required federal sources are registered', () => {
  const ids = new Set(registry.sources.map((source) => source.id));
  for (const id of [
    'nist-csf-53-supplemental',
    'nist-csf11-csf20-crosswalk',
    'nist-800-171-oscal-mappings',
    'disa-cci-nist-references',
    'nist-800-53b-baselines',
    'nist-fips-199',
    'nist-fips-200',
    'nist-800-37-rev2',
    'nist-800-53a-assessment-procedures',
    'nist-800-171-rev2',
    'nist-800-172-rev3',
    'isoo-cui-regulation',
    'nara-cui-registry',
    'disa-stig-library',
    'disa-srg-library',
    'disa-stig-srg-cci-references',
    'cyber-mil-stig-compilations',
    'cyber-mil-stig-downloads',
    'cyber-mil-stig-gpo',
    'stigviewer-catalog',
    'stigviewer-clkb-api',
    'nuwcdivnpt-github-org',
    'nuwcdivnpt-stig-manager',
    'fedramp-2026-rules',
    'fedramp-rev5',
  ]) {
    assert.ok(ids.has(id), `missing source ${id}`);
  }
});

test('official DISA sources record source-tier precedence metadata', () => {
  const { byId } = loadSourceRegistry(registry);
  for (const id of ['disa-stig-library', 'disa-srg-library', 'disa-stig-srg-cci-references']) {
    const source = byId.get(id);
    assert.equal(source.metadata.source_authority.tier, 'gold');
    assert.equal(source.metadata.source_authority.resolved_from, 'gold');
    assert.ok(Array.isArray(source.metadata.source_authority.fallbacks));
  }
});

test('supplemental STIG acquisition sources record non-gold fallback tiers', () => {
  const { byId } = loadSourceRegistry(registry);
  assert.equal(byId.get('stigviewer-catalog').metadata.source_authority.tier, 'silver');
  assert.equal(byId.get('stigviewer-clkb-api').metadata.source_authority.tier, 'silver');
  assert.equal(byId.get('nuwcdivnpt-stig-manager').metadata.source_authority.tier, 'silver');
});

test('release 2 sources keep revision boundaries and avoid a draft-only bridge source', () => {
  const { sources } = loadSourceRegistry(registry);
  const ids = new Set(sources.map((source) => source.id));
  assert.ok(ids.has('nist-800-171-rev2'));
  assert.ok(ids.has('nist-800-171-oscal-mappings'));
  assert.ok(ids.has('nist-800-172-rev3'));
  assert.ok(!ids.has('nist-800-171-rev2-rev3-bridge'));
});

test('registry rejects inferred or excluded as source provenance classes', () => {
  const invalid = structuredClone(registry);
  invalid.sources[0].provenance_class = 'inferred';
  invalid.sources[1].provenance_class = 'excluded';
  const errors = validateSourceRegistry(invalid);
  assert.ok(errors.some((error) => error.includes('unsupported provenance_class: inferred')));
  assert.ok(errors.some((error) => error.includes('unsupported provenance_class: excluded')));
});

test('excluded sources cannot publish graph records', () => {
  const invalid = structuredClone(registry);
  invalid.sources[0].eligibility_status = 'excluded';
  invalid.sources[0].graph_eligible = true;
  const errors = validateSourceRegistry(invalid);
  assert.ok(errors.some((error) => error.includes('excluded source') && error.includes('graph_eligible')));
});

test('restricted, limited, and excluded sources still require full provenance metadata', () => {
  const invalid = structuredClone(registry);
  invalid.sources[0].eligibility_status = 'limited';
  invalid.sources[0].access_status = 'restricted';
  invalid.sources[0].license_or_use = '';
  invalid.sources[0].lifecycle_status = 'deprecated';
  const errors = validateSourceRegistry(invalid);
  assert.ok(errors.some((error) => error.includes('missing required field: license_or_use')));
});

test('current, historical, mapping, and immutable source roles remain explicit', () => {
  const current = registry.publications.find((entry) => entry.id === 'fedramp-2026-rules');
  const historical = registry.publications.find((entry) => entry.id === 'fedramp-rev5');
  assert.equal(current.lifecycle_status, 'active');
  assert.equal(historical.lifecycle_status, 'historical');
  const iot = registry.catalog_source_bundles.find((entry) => entry.catalog_id === 'nist-iot-cybersecurity');
  assert.deepEqual(iot.primary_artifact_ids, []);
  assert.equal(iot.mapping_source_ids.length, 2);
  assert.equal(iot.expected_inventory.primary_extraction_status, 'not_performed');
  const d3fend = registry.artifacts.find((entry) => entry.id === 'artifact-mitre-d3fend-ontology');
  assert.equal(d3fend.version, ontology.source_version);
  assert.equal(d3fend.retrieved_at, ontology.snapshot_date);
  assert.match(d3fend.sha256, /^sha256:[a-f0-9]{64}$/);
  assert.equal(d3fend.artifact_url, ontology.source_artifact);
  assert.equal(d3fend.sha256, ontology.checksum);
  assert.equal(d3fend.byte_length, ontology.source_artifact_byte_length);
  assert.ok(d3fend.byte_length > 0);
  assert.equal(d3fend.record_count, ontology.records.length);
  assert.equal(d3fend.metadata.version_binding, `The committed, checksummed ontology capture identifies publisher version ${ontology.source_version}.`);
  assert.equal(d3fend.metadata.immutable_capture_path, 'data/d3fend-countermeasures.json');
});

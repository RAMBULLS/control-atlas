import { PULSE_TOPICS, pulseTopicFor, pulseEventTopic, pulseLegacyScopeLabel } from '../src/shared/pulse-topics.mjs';
import { buildPulsePointers, pulsePointerFor } from "../src/shared/pulse-pointers.mjs";
import { pulseBriefing, buildPulseBenchmarkScopes } from "../scripts/lib/pulse.mjs";

test('every admitted DISA package has exact native reading scopes, including bundled XCCDF editions', () => {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const manifest = read('data/disa-artifact-manifest.json');
  const benchmarkInventory = path => ({ records: read(path).records.map(record => ({
    metadata: {
      benchmark_id: record.metadata?.benchmark_id,
      benchmark_title: record.metadata?.benchmark_title,
      current_snapshot_presence: record.metadata?.current_snapshot_presence,
    },
    source: { version: record.source?.version, locator: record.source?.locator },
  })) });
  const documents = { stig: benchmarkInventory('data/stig-rules.json'), srg: benchmarkInventory('data/srg-requirements.json') };
  const scopes = buildPulseBenchmarkScopes(documents, manifest, read('data/curated/disa/stig-srg-to-cci-citations/standalone-packages.json'));
  const feed = pulseBriefing([], manifest, scopes);
  const expected = new Set(Object.entries(documents).flatMap(([kind, doc]) => doc.records
    .filter(record => record.metadata?.benchmark_title && record.metadata.current_snapshot_presence !== false)
    .map(record => JSON.stringify([kind === 'srg' ? 'disa-srg' : 'disa-stig', record.metadata.benchmark_title, record.source.version]))));
  const actual = new Set(feed.flatMap(event => event.benchmark_targets.map(target => JSON.stringify([target.patch.catalog, target.patch.family, target.patch.edition]))));
  assert.deepEqual(actual, expected);
  assert.ok(feed.every(event => event.benchmark_targets.length));
  const vision = feed.find(event => event.download.href.includes('U_Apple_visionOS_27_'));
  assert.equal(vision.benchmark_targets.length, 1);
  assert.equal(vision.destination.patch.family, vision.benchmark_targets[0].patch.family);
  assert.match(vision.destination.patch.edition, /^V\d+R\d+$/);
  assert.notEqual(vision.destination.patch.edition, 'Y26M11');
  assert.ok(vision.title.includes(vision.destination.patch.edition));
  assert.ok(vision.title.includes('Y26M11 package'));
  const citrix = feed.find(event => event.download.href.includes('U_Citrix_NetScaler_'));
  assert.equal(citrix.benchmark_targets.length, 2);
  assert.equal(citrix.destination.view, 'pulse');
  assert.equal(citrix.destination.patch.event, citrix.id);
  assert.ok(citrix.benchmark_targets.some(target => target.patch.family.includes('ALG')));
  assert.ok(citrix.benchmark_targets.some(target => target.patch.family.includes('NDM')));
  const pointers = buildPulsePointers(feed, read('data/source-registry.json'));
  for (const target of citrix.benchmark_targets) assert.equal(pulsePointerFor(pointers, { catalog: target.patch.catalog, family: target.patch.family, edition: target.patch.edition }).id, citrix.id);
});

test('Pulse withholds a posting when no admitted native benchmark destination exists', () => {
  const row = { publisher_id: 'File-fixture', filename: 'U_Missing_V1R1_STIG.zip', literal_url: 'https://dl.dod.cyber.mil/stigs/U_Missing_V1R1_STIG.zip', publisher_upload_date: '2026-11-30', disposition: 'active_manual_candidate', accepted_filename_coverage: 'standalone', family: 'Missing', kind: 'stig', version: 'V1R1' };
  const manifest = { public_inventory: { reconciliation: { dispositions: [row] } } };
  assert.deepEqual(pulseBriefing([], manifest, []), []);
  assert.deepEqual(pulseBriefing([], manifest, [{ kind: 'stig', title: 'Other STIG', version: 'V1R1', package_urls: ['https://dl.dod.cyber.mil/stigs/Other.zip'] }]), []);
});
// Pulse, Phase 1: every shown event is backed by accepted evidence, nothing
// quarantined, rejected, unaccepted or merely re-stamped can surface, and the
// same inputs always give the same artifact with the same event ids.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  ACCEPTED_DECISIONS, PULSE_EVENT_TYPES, PULSE_HOME_LIMIT, PULSE_TYPE_LABELS, buildPulse, pulseHomeSlice, validatePresentation,
} from '../scripts/lib/pulse.mjs';
import { CONTENT_DIFF_BASIS, buildChangeEntry, buildRelationshipChangeEntry, diffCatalogRecords, mergeChangeLog, observeRelationshipSet } from '../scripts/lib/source-change-evidence.mjs';
import { RELATIONSHIP_SET_ENDPOINTS } from '../scripts/lib/catalog-refresh-profiles.mjs';
import { readProductHistory } from '../scripts/lib/product-history.mjs';

const sha = (n) => `sha256:${String(n).padStart(64, '0')}`;
const publications = new Map([
  ['disa-stig', { name: 'DISA STIG', publisher: 'DISA' }],
  ['fedramp-2026', { name: 'FedRAMP Rules', publisher: 'FedRAMP' }],
  ['nist-800-53', { name: 'NIST SP 800-53', publisher: 'NIST' }],
  ['csf-2', { name: 'NIST CSF 2.0', publisher: 'NIST' }],
]);
const dataset = { dataset_id: 'abcdefabcdef', source_data_generated_at: '2026-09-23T00:00:00.000Z' };
const observation = (count, hash, version = null) => ({ record_count: count, normalized_sha256: sha(hash), publisher_version: version });
const baselineFor = (...hashes) => ({
  accepted: { normalized_sha256: sha(hashes.at(-1)) },
  history: hashes.slice(0, -1).map((hash) => ({ normalized_sha256: sha(hash) })),
});
const rec = (id, extra = {}) => ({ id, title: id, source: { key: 'k', snapshot_date: '2026-09-01', version: '1', locator: id }, ...extra });

function entry({ id = 'disa-stig', from = 1, to = 2, fromCount = 100, toCount = 131, diff, decision = 'within_band', at = '2026-09-21T15:16:41.811Z', versions = [null, null] }) {
  return buildChangeEntry({
    catalogId: id, previous: { ...observation(fromCount, from, versions[0]), accepted_at: '2026-09-10T00:00:00Z' },
    candidate: observation(toCount, to, versions[1]), diff, reason: decision, acceptedAt: at,
  });
}
const build = (overrides = {}) => buildPulse({
  changeLog: null, baselines: { catalogs: {} }, presentation: null, history: null, registry: { quarantine: [] }, publications,
  relationshipSets: RELATIONSHIP_SET_ENDPOINTS, servedSets: new Map(), dataset, inputs: {}, ...overrides,
});
// Product helpers: presentation is words only; history stands in for readProductHistory().
const feature = (pr, title) => ({ pull_request: pr, title, summary: 'S', destination: { label: 'Open', view: 'atlas-map' } });

test('legacy CUI counts require a remeasurement of both accepted snapshots and never override a new diff', () => {
  const id = 'cui-policy';
  const evidence = JSON.parse(readFileSync('data/curated/cui-revision-evidence.json'));
  const last = evidence.comparisons.at(-1);
  const check = (measurement, overrides = {}, cuiRevisions = evidence) => {
    const event = { ...entry({ id, fromCount: 129, toCount: 129, diff: diffCatalogRecords([], []) }),
      diff_basis: 'content_excluding_provenance_stamps', changed_count: 126, ...overrides };
    event.previous.normalized_sha256 = measurement.previous_sha256;
    event.current.normalized_sha256 = measurement.accepted_sha256;
    return build({ changeLog: mergeChangeLog(null, [event]), cuiRevisions,
      publications: new Map([[id, { name: 'CUI Program', publisher: 'NARA' }]]),
      baselines: { catalogs: { [id]: { accepted: event.current } } } }).events;
  };
  assert.equal(evidence.comparisons.length, 17);
  for (const measurement of evidence.comparisons.slice(0, -1)) assert.deepEqual(check(measurement), []);
  const [event] = check(last);
  assert.equal(event.counts.revised, 26);
  assert.equal(event.evidence.revisions_basis, CONTENT_DIFF_BASIS);
  assert.match(event.evidence.revisions_pointer, /cui-revision-evidence\.json#comparisons\[16\]/);
  assert.deepEqual(check({ ...last, previous_sha256: sha(1) }), []);
  assert.deepEqual(check({ ...last, accepted_sha256: sha(2) }), []);
  assert.deepEqual(check(last, {}, null), []);
  assert.deepEqual(check(last, { decision: 'quarantined' }), []);
  assert.equal(check(last, { diff_basis: CONTENT_DIFF_BASIS, changed_count: 1 })[0].counts.revised, 1);
});
const merged = (pairs, tags = new Map()) => ({
  available: true, head: 'f'.repeat(40), tags,
  merges: new Map(pairs.map(([pr, at]) => [pr, { sha: String(pr).padStart(40, 'a'), committed_at: new Date(at).toISOString(), subject: `feat: x (#${pr})` }])),
});
const added31 = diffCatalogRecords(Array.from({ length: 100 }, (_, i) => rec(`V-${i}`)), Array.from({ length: 131 }, (_, i) => rec(`V-${i}`)));

test('the governed diff ignores provenance stamps: a re-fetch that only moves dates is not a content change', () => {
  const before = [rec('A'), rec('B')];
  const after = [rec('A', { source: { key: 'k', snapshot_date: '2026-09-23', version: '2', locator: 'A', checksum: 'x' } }), rec('B', { title: 'Revised' })];
  const diff = diffCatalogRecords(before, after);
  assert.deepEqual([diff.changed_count, diff.stamp_only_count, diff.unchanged_count], [1, 1, 0]);
  assert.deepEqual(diff.changed_sample, ['B']);
  const logged = entry({ diff, fromCount: 2, toCount: 2 });
  assert.equal(logged.diff_basis, CONTENT_DIFF_BASIS);
  assert.equal(logged.stamp_only_count, 1);
});

test('accepted source changes become typed, dated, plain-language events with a destination and evidence', () => {
  const changeLog = mergeChangeLog(null, [
    entry({ diff: added31 }),
    entry({ id: 'fedramp-2026', from: 10, to: 11, fromCount: 444, toCount: 449, versions: ['2026.07.14.01', '2026.09.13.02'], diff: diffCatalogRecords([], []) }),
  ]);
  const pulse = build({ changeLog, baselines: { catalogs: { 'disa-stig': baselineFor(1, 2), 'fedramp-2026': baselineFor(10, 11) } } });
  const [stig, fedramp] = [pulse.events.find((e) => e.subject.id === 'disa-stig'), pulse.events.find((e) => e.subject.id === 'fedramp-2026')];
  assert.equal(stig.type, 'records_added');
  assert.equal(stig.title, '31 new DISA STIG records');
  assert.deepEqual(stig.counts, { previous_records: 100, current_records: 131, added: 31, removed: 0, revised: 0 });
  assert.equal(stig.date, '2026-09-21');
  assert.equal(stig.timestamp, '2026-09-21T15:16:41.811Z');
  assert.equal(stig.date_kind, 'accepted');
  assert.deepEqual(stig.destination, { label: 'Open DISA STIG', view: 'catalog-detail', patch: { catalog: 'disa-stig' } });
  assert.equal(stig.evidence.pointer, 'data/source-change-log.json#catalogs.disa-stig[0]');
  assert.equal(stig.evidence.decision, 'within_band');
  assert.equal(stig.identity.accepted_sha256, sha(2));
  assert.equal(fedramp.type, 'publication_updated');
  assert.equal(fedramp.title, 'FedRAMP Rules updated to 2026.09.13.02');
  assert.match(fedramp.summary, /was 2026\.07\.14\.01/);
  for (const event of pulse.events) {
    assert.ok(PULSE_EVENT_TYPES.includes(event.type));
    assert.ok(PULSE_TYPE_LABELS[event.type]);
    for (const field of ['id', 'date', 'title', 'summary']) assert.ok(event[field], `${event.id} ${field}`);
  }
});

test('dated additions name the accepted edition while the link opens the current Atlas reader', () => {
  const source = 'fedramp-2026';
  const addition = (from, to, versions, at) => entry({
    id: source, from, to, versions, at, diff: diffCatalogRecords([], []),
  });
  const changeLog = mergeChangeLog(null, [
    addition(10, 11, ['2026.07.14.01', '2026.09.13.02'], '2026-09-21T15:16:41.811Z'),
    addition(11, 12, ['2026.09.13.02', '2026.10.05.01'], '2026-10-08T15:16:41.811Z'),
    addition(12, 13, ['2026.10.05.01', 'pending'], '2026-10-10T15:16:41.811Z'),
  ]);
  const pulse = build({ changeLog, baselines: { catalogs: { [source]: baselineFor(10, 11, 12) } } });
  assert.deepEqual(pulse.briefing.map(row => [row.date, row.title]), [
    ['2026-10-08', 'Atlas added FedRAMP Rules, version 2026.10.05.01'],
    ['2026-09-21', 'Atlas added FedRAMP Rules, version 2026.09.13.02'],
  ]);
  for (const row of pulse.briefing) {
    assert.equal(row.date_kind, 'accepted');
    assert.equal(row.destination.label, 'Open current Atlas edition');
    assert.equal(row.destination.view, 'catalog-detail');
    assert.equal(row.destination.patch.catalog, source);
    const history = pulse.events.find(event => event.id === row.id);
    assert.equal(history.destination.label, 'Open FedRAMP Rules');
    assert.equal(history.identity.accepted_sha256, row.identity.accepted_sha256);
  }
});

test('a reviewed snapshot adoption says what was verified and admits what was not itemized', () => {
  const changeLog = mergeChangeLog(null, [entry({ decision: 'adopted_committed_state', fromCount: 17021, toCount: 26957 })]);
  const [event] = build({ changeLog, baselines: { catalogs: { 'disa-stig': baselineFor(1, 2) } } }).events;
  assert.equal(event.type, 'snapshot_changed');
  assert.equal(event.title, 'DISA STIG record set grew to 26,957');
  assert.match(event.summary, /not itemized/);
  assert.deepEqual(event.counts, { previous_records: 17021, current_records: 26957 }, 'unmeasured additions are not reported as zero');
});

test('supersessions and removals are reported from lifecycle evidence, not guessed', () => {
  const before = Array.from({ length: 20 }, (_, i) => rec(`R-${i}`, { status: 'active' }));
  const after = before.map((r, i) => (i < 4 ? { ...r, status: 'superseded', superseded_by: `N-${i}` } : r));
  const changeLog = mergeChangeLog(null, [entry({ diff: diffCatalogRecords(before, after), fromCount: 20, toCount: 20 })]);
  const [event] = build({ changeLog, baselines: { catalogs: { 'disa-stig': baselineFor(1, 2) } } }).events;
  assert.equal(event.type, 'records_superseded');
  assert.equal(event.counts.superseded, 4, 'status and superseded_by both moved for the same 4 records: counted once');
});

test('a new package version without a change to the admitted records stays quiet', () => {
  // Enterprise and ICS can both acquire a new edition while the publisher
  // changes other objects outside the technique records Atlas imports.
  const id = 'mitre-attack';
  const before = rec('T1001');
  const stamped = { ...before, source: { ...before.source, version: '2', checksum: 'next' } };
  const report = (after) => {
    const diff = diffCatalogRecords([before], [after]);
    const changeLog = mergeChangeLog(null, [entry({ id, fromCount: 1, toCount: 1, versions: ['1', '2'], diff })]);
    const pulse = build({
      changeLog, baselines: { catalogs: { [id]: baselineFor(1, 2) } },
      publications: new Map([[id, { name: 'ATT&CK Enterprise', publisher: 'MITRE' }]]),
    });
    assert.equal(changeLog.catalogs[id][0].current.publisher_version, '2');
    return pulse;
  };

  for (const unchanged of [before, stamped]) {
    const quiet = report(unchanged);
    assert.deepEqual(quiet.events, []);
    assert.deepEqual(quiet.briefing, []);
    assert.equal(quiet.withheld[0].reason, 'no_verified_content_change');
    assert.equal(quiet.status.quiet, true);
  }

  const revised = report({ ...stamped, title: 'Revised technique' });
  assert.equal(revised.events[0].counts.revised, 1);
  assert.equal(revised.briefing[0].identity.publisher_version, '2');
  const replaced = report(rec('T1002'));
  assert.equal(replaced.events[0].counts.removed, 1);
  assert.equal(replaced.events[0].counts.added, 1);
  assert.equal(replaced.briefing[0].identity.publisher_version, '2');
});

test('editions without a measured revision still need evidence of a record change', () => {
  const id = 'fedramp-2026';
  const run = (change) => build({
    changeLog: mergeChangeLog(null, [change]),
    baselines: { catalogs: { [id]: baselineFor(1, 2) } },
  });
  const inputs = { id, fromCount: 2, toCount: 2, versions: ['1', '2'] };
  const unmeasured = entry({ ...inputs, decision: 'adopted_committed_state' });
  const revised = entry({ ...inputs, diff: diffCatalogRecords([rec('A')], [rec('A', { title: 'Edited' })]) });
  for (const change of [unmeasured, { ...revised, diff_basis: 'unknown' }, { ...revised, changed_count: null }]) {
    const quiet = run(change);
    assert.deepEqual(quiet.events, []);
    assert.deepEqual(quiet.briefing, []);
  }
  // Earlier entries can establish additions and removals independently of
  // how they counted revisions. Preserve those and accepted size changes.
  for (const change of [
    { ...unmeasured, added_count: 1, removed_count: 1 },
    entry({ ...inputs, toCount: 3, decision: 'adopted_committed_state' }),
  ]) {
    assert.equal(run(change).events[0].type, 'publication_updated');
  }
});

test('quarantined, rejected, unaccepted and stamp-only changes never surface', () => {
  const churn = diffCatalogRecords([rec('A')], [rec('A', { source: { key: 'k', snapshot_date: '2026-09-23', version: '1', locator: 'A' } })]);
  const changeLog = mergeChangeLog(null, [
    entry({ id: 'disa-stig', from: 1, to: 2, diff: added31 }), // current hash is NOT in the accepted chain: a forged or unaccepted entry
    entry({ id: 'fedramp-2026', from: 10, to: 11, decision: 'uncorroborated_count_change', diff: added31 }), // a rejected decision
    entry({ id: 'nist-800-53', from: 20, to: 21, fromCount: 1, toCount: 1, diff: churn }), // provenance stamps only
    entry({ id: 'csf-2', from: 30, to: 31, fromCount: 5, toCount: 5, decision: 'adopted_committed_state' }), // unmeasured, no count change
  ]);
  const registry = { quarantine: [{ id: 'artifact-disa-stig-library', refresh_source_id: 'fetch-disa-library', attempted_at: '2026-09-22T00:00:00Z', disposition: 'retained_last_good', reason: 'HTTP 503' }] };
  const pulse = build({
    changeLog, registry,
    baselines: { catalogs: { 'disa-stig': baselineFor(1, 9), 'fedramp-2026': baselineFor(10, 11), 'nist-800-53': baselineFor(20, 21), 'csf-2': baselineFor(30, 31) } },
  });
  assert.deepEqual(pulse.events, []);
  assert.deepEqual(pulse.withheld.map((w) => [w.catalog_id, w.reason]).sort(), [
    ['csf-2', 'unmeasured_without_count_change'],
    ['disa-stig', 'not_in_accepted_baseline_chain'],
    ['fedramp-2026', 'decision_not_accepted'],
    ['nist-800-53', 'no_verified_content_change'],
  ]);
  assert.deepEqual(pulse.quarantine, [{ id: 'artifact-disa-stig-library', refresh_source_id: 'fetch-disa-library', attempted_at: '2026-09-22T00:00:00Z', disposition: 'retained_last_good', shown_as_event: false }]);
  assert.equal(pulse.status.quiet, true);
  assert.deepEqual(pulseHomeSlice(pulse).events, [], 'an empty Pulse renders its empty state, never filler');
  assert.ok(ACCEPTED_DECISIONS.every((decision) => !/quarantin|reject/.test(decision)));
});

test('relationship-set changes keep direction, and only a set matching the served data surfaces', () => {
  const set = (rels, version = '1') => ({ source_key: 'olir', source_version: version, snapshot_date: 'x', relationships: rels });
  const a = { source_id: 'AC-01', target_id: 'GV.OC-03', relationship_type: 'Concept Crosswalk' };
  const b = { source_id: 'AC-02', target_id: 'PR.AA-01', relationship_type: 'Concept Crosswalk' };
  const previousDocument = set([a]);
  const currentDocument = set([a, b]);
  assert.equal(buildRelationshipChangeEntry({ setPath: 'maps/800-53-to-csf.json', previousDocument, currentDocument: { ...previousDocument, snapshot_date: 'y' }, acceptedAt: 't' }), null, 'a re-stamped set is not a change');
  const changed = buildRelationshipChangeEntry({ setPath: 'maps/800-53-to-csf.json', previousDocument, currentDocument, acceptedAt: '2026-09-22T10:00:00Z' });
  assert.deepEqual(changed.added_sample, [{ source_catalog: '', source_id: 'AC-02', relationship_type: 'Concept Crosswalk', target_catalog: '', target_id: 'PR.AA-01' }]);
  const changeLog = mergeChangeLog(null, [changed]);
  const served = new Map([['maps/800-53-to-csf.json', observeRelationshipSet(currentDocument)]]);
  const [event] = build({ changeLog, servedSets: served }).events;
  assert.equal(event.type, 'relationships_changed');
  assert.equal(event.title, 'NIST SP 800-53 to NIST CSF 2.0 connections updated');
  assert.deepEqual(event.subject.direction, { from: 'nist-800-53', to: 'csf-2' });
  assert.equal(event.destination.view, 'matrix');
  assert.deepEqual(event.counts, { previous_connections: 1, current_connections: 2, added: 1, removed: 0 });
  const notServed = build({ changeLog, servedSets: new Map([['maps/800-53-to-csf.json', observeRelationshipSet(previousDocument)]]) });
  assert.deepEqual(notServed.events, []);
  assert.equal(notServed.withheld[0].reason, 'does_not_match_served_set');
});

test('the same inputs give byte-identical output, stable ids, deduplicated events and newest-first order', () => {
  const log = mergeChangeLog(null, [entry({ diff: added31 })]);
  // The same accepted transition logged twice (for example a replayed merge) is one event.
  log.catalogs['disa-stig'].push(structuredClone(log.catalogs['disa-stig'][0]));
  const presentation = { schema_version: '1.0', features: [feature(1, 'Old'), feature(2, 'New')] };
  const history = merged([[1, '2026-09-01T10:00:00Z'], [2, '2026-09-30T10:00:00Z']]);
  const input = { changeLog: log, presentation, history, baselines: { catalogs: { 'disa-stig': baselineFor(1, 2) } } };
  const first = build(input);
  const second = build({ ...structuredClone({ ...input, history: null }), history });
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.deepEqual(first.events.map((e) => e.id), ['feature-pr-2', second.events[1].id, 'feature-pr-1']);
  assert.match(first.events[1].id, /^source-disa-stig-[a-f0-9]{12}$/);
  assert.equal(first.events.filter((e) => e.subject.id === 'disa-stig').length, 1);
  // An unrelated later entry does not move an existing event's id.
  const grown = structuredClone(input);
  grown.changeLog = mergeChangeLog(grown.changeLog, [entry({ from: 2, to: 3, fromCount: 131, toCount: 140, diff: added31 })]);
  grown.baselines.catalogs['disa-stig'] = baselineFor(1, 2, 3);
  assert.ok(build(grown).events.some((e) => e.id === first.events[1].id));
});

test('quiet periods are computed from the evidence dates, not the clock', () => {
  const presentation = { schema_version: '1.0', features: [feature(1, 'A')] };
  const quiet = build({ presentation, history: merged([[1, '2026-08-01T12:00:00Z']]) });
  assert.equal(quiet.status.quiet, true);
  assert.equal(quiet.status.latest_event_date, '2026-08-01');
  const recent = build({ presentation, history: merged([[1, '2026-09-20T12:00:00Z']]) });
  assert.equal(recent.status.quiet, false);
});

test('Home receives only a bounded slice with no evidence payload', () => {
  const presentation = { schema_version: '1.0', features: Array.from({ length: 12 }, (_, i) => feature(i + 1, `T${i}`)) };
  const history = merged(Array.from({ length: 12 }, (_, i) => [i + 1, `2026-09-${String(i + 10).padStart(2, '0')}T12:00:00Z`]));
  const slice = pulseHomeSlice(build({ presentation, history }));
  assert.equal(slice.events.length, PULSE_HOME_LIMIT);
  assert.ok(PULSE_HOME_LIMIT >= 3 && PULSE_HOME_LIMIT <= 5);
  for (const event of slice.events) assert.deepEqual(Object.keys(event).sort(), ['date', 'date_kind', 'destination', 'id', 'subject', 'summary', 'title', 'type']);
});

test('the tracked presentation file holds words only, and every relationship set the gate records has declared endpoints', () => {
  const presentation = validatePresentation(JSON.parse(readFileSync('data/pulse-presentation.json', 'utf8')));
  assert.ok(presentation.features.length && presentation.releases.length);
  assert.doesNotMatch(readFileSync('data/pulse-presentation.json', 'utf8'), /shipped_at|merge_commit|"issue"|"date"/);
  for (const [path, endpoints] of Object.entries(RELATIONSHIP_SET_ENDPOINTS)) {
    const document = JSON.parse(readFileSync(path, 'utf8'));
    assert.ok(Array.isArray(document.relationships) && document.relationships.length, `${path} is a relationship set`);
    assert.equal(endpoints.length, 2);
  }
});

// ---- Product events come from Git, never from authored facts -------------------
// A real repository: main carries GitHub squash merges; a side branch carries an unmerged pull request.
function repository(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pulse-git-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (args, env = {}) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: dir, ...env } }).trim();
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Author']);
  git(['config', 'user.email', 'author@example.com']);
  git(['config', 'commit.gpgsign', 'false']);
  git(['config', 'tag.gpgsign', 'false']);
  let n = 0;
  const commit = (subject, at, committer = ['GitHub', 'noreply@github.com']) => {
    writeFileSync(join(dir, 'file.txt'), `${n += 1}`);
    git(['add', 'file.txt']);
    git(['commit', '-q', '-m', subject], { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at, GIT_COMMITTER_NAME: committer[0], GIT_COMMITTER_EMAIL: committer[1] });
    return git(['rev-parse', 'HEAD']);
  };
  return { dir, git, commit };
}
const releaseEntry = (tag) => ({ tag, title: `Release ${tag}`, summary: 'S', destination: { label: 'About', view: 'about' } });
const productPulse = (repo, presentation, head = 'HEAD') => build({
  presentation, history: readProductHistory(repo.dir, { head, tags: (presentation.releases || []).map((r) => r.tag) }),
});

test('Git: a nonexistent pull request, an unmerged one, and a locally forged merge subject cannot surface', (t) => {
  const repo = repository(t);
  repo.commit('feat: shipped (#10)', '2026-09-24T12:00:00Z');
  repo.commit('feat: typed by hand to look merged (#12)', '2026-09-24T13:00:00Z', ['Someone', 'someone@example.com']);
  repo.git(['checkout', '-q', '-b', 'unmerged']);
  repo.commit('feat: still in review (#11)', '2026-09-24T14:00:00Z');
  repo.git(['checkout', '-q', 'main']);
  const pulse = productPulse(repo, { schema_version: '1.0', features: [feature(10, 'Shipped'), feature(11, 'Unmerged'), feature(12, 'Forged'), feature(999, 'Nonexistent')] });
  assert.deepEqual(pulse.events.map((e) => e.id), ['feature-pr-10']);
  assert.deepEqual(pulse.withheld.map((w) => [w.pull_request, w.reason]), [
    [11, 'pull_request_not_merged_on_build_history'],
    [12, 'pull_request_not_merged_on_build_history'],
    [999, 'pull_request_not_merged_on_build_history'],
  ]);
  // The unmerged pull request surfaces only once main actually carries its merge.
  repo.commit('feat: still in review (#11)', '2026-09-25T09:00:00Z');
  assert.ok(productPulse(repo, { schema_version: '1.0', features: [feature(11, 'Now merged')] }).events.some((e) => e.id === 'feature-pr-11'));
});

test('Git: authored dates and SHAs are rejected; the event carries the derived merge commit and time', (t) => {
  const repo = repository(t);
  const sha = repo.commit('feat: shipped (#10)', '2026-09-24T12:00:00Z');
  for (const forged of [{ shipped_at: '2030-01-01' }, { merge_commit: 'b'.repeat(40) }, { timestamp: '2030-01-01T00:00:00Z' }, { issue: 1 }]) {
    assert.throws(() => productPulse(repo, { schema_version: '1.0', features: [{ ...feature(10, 'Shipped'), ...forged }] }), /shipping facts come from Git/);
  }
  const [event] = productPulse(repo, { schema_version: '1.0', features: [feature(10, 'Shipped')] }).events;
  assert.equal(event.identity.merge_commit, sha);
  assert.equal(event.evidence.commit, sha);
  assert.equal(event.timestamp, '2026-09-24T12:00:00.000Z');
  assert.equal(event.date, '2026-09-24');
  assert.equal(event.evidence.basis, 'merged_pull_request');
  assert.equal(event.evidence.subject, 'feat: shipped (#10)');
});

test('Git: two merges on the same day order by their actual merge time, not by the presentation order', (t) => {
  const repo = repository(t);
  repo.commit('feat: morning (#20)', '2026-09-24T08:15:00-04:00');
  repo.commit('feat: evening (#21)', '2026-09-24T19:40:00-04:00');
  const pulse = productPulse(repo, { schema_version: '1.0', features: [feature(20, 'Morning'), feature(21, 'Evening')] });
  assert.deepEqual(pulse.events.map((e) => [e.id, e.timestamp]), [
    ['feature-pr-21', '2026-09-24T23:40:00.000Z'],
    ['feature-pr-20', '2026-09-24T12:15:00.000Z'],
  ]);
});

test('Git: a real merged feature is the same stable event on every rebuild, including after later merges', (t) => {
  const repo = repository(t);
  repo.commit('feat: shipped (#10)', '2026-09-24T12:00:00Z');
  const presentation = { schema_version: '1.0', features: [feature(10, 'Shipped')] };
  const first = productPulse(repo, presentation).events[0];
  const again = productPulse(repo, presentation).events[0];
  assert.deepEqual({ ...again, evidence: { ...again.evidence } }, first);
  repo.commit('feat: later (#30)', '2026-09-26T12:00:00Z');
  const later = productPulse(repo, presentation).events[0];
  assert.equal(later.id, first.id);
  assert.deepEqual([later.timestamp, later.identity], [first.timestamp, first.identity]);
});

test('Git: a release event needs a real tag whose commit is reachable from the build history', (t) => {
  const repo = repository(t);
  const tagged = repo.commit('chore: release (#40)', '2026-07-28T22:00:00Z');
  repo.git(['tag', '-a', 'v1.0.0', '-m', 'v1.0.0'], { GIT_COMMITTER_DATE: '2026-07-28T22:59:23Z' });
  repo.git(['checkout', '-q', '-b', 'side']);
  repo.commit('feat: side (#41)', '2026-07-29T10:00:00Z');
  repo.git(['tag', '-a', 'v9.9.9', '-m', 'v9.9.9'], { GIT_COMMITTER_DATE: '2026-07-29T11:00:00Z' });
  repo.git(['checkout', '-q', 'main']);
  const pulse = productPulse(repo, { schema_version: '1.0', releases: [releaseEntry('v1.0.0'), releaseEntry('v9.9.9'), releaseEntry('v0.0.1')] });
  assert.deepEqual(pulse.events.map((e) => [e.id, e.type, e.timestamp, e.identity.tag_commit]), [['release-v1.0.0', 'product_release', '2026-07-28T22:59:23.000Z', tagged]]);
  assert.deepEqual(pulse.withheld.map((w) => [w.tag, w.reason]), [['v9.9.9', 'tag_not_reachable_from_build_history'], ['v0.0.1', 'tag_not_found']]);
});

test('Git: without full history nothing is asserted as shipped', (t) => {
  const repo = repository(t);
  repo.commit('feat: shipped (#10)', '2026-09-24T12:00:00Z');
  const shallow = build({ presentation: { schema_version: '1.0', features: [feature(10, 'Shipped')] }, history: { available: false, reason: 'shallow_history' } });
  assert.deepEqual(shallow.events, []);
  assert.deepEqual([shallow.withheld[0].reason, shallow.product_history], ['git_history_unavailable', { available: false, reason: 'shallow_history' }]);
});

test('briefing uses admitted publisher dates and literal ZIP links, not revision counters', () => {
  const row = { publisher_id: 'x', filename: 'U_MySQL.zip', literal_url: 'https://dl.dod.cyber.mil/stigs/U_MySQL.zip', publisher_upload_date: '2026-11-30', disposition: 'active_manual_candidate', accepted_filename_coverage: 'standalone', family: 'MySQL_9.x', kind: 'stig', version: 'V1R1' };
  const manifest = dispositions => ({ public_inventory: { reconciliation: { dispositions } } });
  const scopes = [{ kind: 'stig', title: 'MySQL 9.x STIG', version: 'V1R1', package_urls: [row.literal_url] }];
  const news = pulseBriefing([], manifest([row, row, { ...row, publisher_upload_date: '2026-02-30' }, { ...row, disposition: 'excluded' }]), scopes);
  assert.equal(news.length, 1);
  assert.equal(news[0].date, '2026-11-30');
  assert.equal(news[0].title, 'DISA posted MySQL 9.x STIG V1R1');
  assert.equal(news[0].download.href, row.literal_url);
  assert.equal(news[0].destination.patch.catalog, 'disa-stig');
  assert.deepEqual(pulseBriefing([{ id: 'hash', type: 'records_changed', subject: { id: 'cui', publisher: 'NARA' }, counts: { revised: 126 } }]), []);
});

test('briefing resolves exact benchmark destinations and technology categories', () => {
  const row = { publisher_id: 'File-2045', filename: 'U_Oracle_MySQL_9-x_V1R1_STIG.zip', literal_url: 'https://dl.dod.cyber.mil/stigs/U_Oracle_MySQL_9-x_V1R1_STIG.zip', publisher_upload_date: '2026-11-30', disposition: 'active_manual_candidate', accepted_filename_coverage: 'standalone', family: 'Oracle_MySQL_9-x', kind: 'stig', version: 'V1R1', publisher_download_types: 'Application Security;Database' };
  const benchmarks = [{ kind: 'stig', title: 'Oracle MySQL 9.x Security Technical Implementation Guide', version: 'V1R1', locator: 'U_Oracle_MySQL_9-x_STIG_V1R1_Manual.xml#V-1' }];
  const [event] = pulseBriefing([], { public_inventory: { reconciliation: { dispositions: [row] } } }, benchmarks);
  assert.equal(event.title, 'DISA posted MySQL 9.x STIG V1R1');
  assert.equal(event.category, 'Databases');
  assert.equal(event.topic, 'Databases');
  assert.equal(event.destination.patch.family, benchmarks[0].title);
  assert.equal(event.destination.patch.browseAll, 'true');
});

test('retained briefing dates and omitted updates derive from the admitted history', () => {
  const dispositions = Array.from({ length: 45 }, (_, i) => ({
    publisher_id: String(i), disposition: 'active_manual_candidate', accepted_filename_coverage: true,
    family: 'Technology_' + i, kind: 'stig', publisher_upload_date: '2026-11-30',
    filename: 'guide-' + i + '.zip', literal_url: 'https://dl.dod.cyber.mil/stigs/zip/guide-' + i + '.zip',
  }));
  const result = build({ disaManifest: { public_inventory: { reconciliation: { dispositions } } },
    benchmarks: dispositions.map(row => ({ kind: 'stig', title: row.family, version: 'V1R1', package_urls: [row.literal_url] })) });
  assert.equal(result.briefing.length, 45);
  assert.deepEqual(result.briefing_history, {
    earliest_retained_date: '2026-11-30', latest_retained_date: '2026-11-30',
    omitted_eligible_updates: 0, complete_publisher_history: false,
  });
  assert.equal(pulseBriefing([], null).length, 0);
  assert.equal(build().briefing_history.earliest_retained_date, null);
});

test('reader presentation omissions preserve actual shipped audit events without advertising withdrawn announcements', () => {
  const item = { ...feature(309, 'Historical Home presentation'), reader_visibility: 'omit' };
  const presentation = { schema_version: '1.0', features: [item] };
  const result = build({ presentation, history: merged([[309, '2026-09-25T03:01:00Z']]) });
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].identity.pull_request, 309);
  assert.equal(result.events[0].date, '2026-09-25');
  assert.equal(result.briefing.length, 0);
  assert.equal(result.briefing_history.omitted_eligible_updates, 0);
  assert.equal(build({ presentation, history: merged([]) }).events.length, 0);
  assert.throws(() => validatePresentation({ schema_version: '1.0', features: [{ ...item, reader_visibility: 'shipped' }] }), /may only omit/);
  const current = build({ presentation: { schema_version: '1.0', features: [feature(309, 'Historical Home presentation')] }, history: merged([[309, '2026-09-25T03:01:00Z']]) });
  assert.equal(current.briefing.length, 1);
});


test('Pulse pointers share the exact briefing event and reject unrelated files and editions', () => {
  const row = { publisher_id: 'File-2045', filename: 'U_Oracle_MySQL_9-x_V1R1_STIG.zip', literal_url: 'https://dl.dod.cyber.mil/stigs/U_Oracle_MySQL_9-x_V1R1_STIG.zip', publisher_upload_date: '2026-11-30', disposition: 'active_manual_candidate', accepted_filename_coverage: 'standalone', family: 'Oracle_MySQL_9-x', kind: 'stig', version: 'V1R1', publisher_download_types: 'Application Security;Database' };
  const benchmark = { kind: 'stig', version: 'V1R1', locator: row.filename, title: 'Oracle MySQL 9.x Security Technical Implementation Guide' };
  const briefing = pulseBriefing([], { public_inventory: { reconciliation: { dispositions: [row] } } }, [benchmark]);
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const pointers = buildPulsePointers(briefing, registry);
  const expected = { id: briefing[0].id, date: row.publisher_upload_date, title: briefing[0].title };
  assert.deepEqual(pulsePointerFor(pointers, { sourceId: 'disa-stig-library' }), expected);
  assert.deepEqual(pulsePointerFor(pointers, { fileUrl: row.literal_url }), expected);
  assert.deepEqual(pulsePointerFor(pointers, { catalog: 'disa-stig', family: benchmark.title, edition: 'V1R1' }), expected);
  assert.equal(pulsePointerFor(pointers, { sourceId: 'disa-srg-library' }), null);
  assert.equal(pulsePointerFor(pointers, { sourceId: 'artifact-disa-stig-srg-cci-references' }), null);
  const sibling = buildPulsePointers(briefing, { ...registry, sources: [{ id: 'sibling', metadata: { frameworks: ['disa-stig'] } }] });
  assert.equal(pulsePointerFor(sibling, { sourceId: 'sibling' }), null);
  assert.equal(pulsePointerFor(pointers, { fileUrl: row.literal_url + '?other' }), null);
  assert.equal(pulsePointerFor(pointers, { catalog: 'disa-stig', family: benchmark.title, edition: 'V1R2' }), null);
  assert.equal(pulsePointerFor(pointers, { catalog: 'disa-stig', family: benchmark.title }), null);
  assert.equal(pulsePointerFor(pointers, { sourceId: '__proto__' }), null);
  assert.equal(pulsePointerFor(null, { sourceId: 'disa-stig-library' }), null);
  assert.equal(briefing[0].destination.patch.edition, 'V1R1');
});

test('reader topics consolidate actual publisher tags while retaining exact legacy category scopes', () => {
  for (const [tags, expected] of [
    [['Operating System', 'General Purpose OS'], 'Operating systems'],
    [['Operating Systems', 'Windows'], 'Operating systems'],
    [['Operating Systems', 'Mac OS'], 'Operating systems'],
    [['Operating System', 'Mobility'], 'Mobility'],
    [['Application Security', 'Database'], 'Databases'],
    [['Network Infrastructure', 'Network/Perimeter/Wireless'], 'Networks'],
    [['DoD Cloud Computing Security (DCCS)', 'Cloud Security'], 'Cloud'],
    [['Application Security', 'Container Platform'], 'Applications'],
    [['SCAP 1.3', 'Automation'], 'Tools'],
  ]) assert.equal(pulseTopicFor(tags), expected);
  assert.equal(pulseTopicFor([], { category: 'DoD' }), 'Guidance');
  assert.equal(pulseTopicFor([], { product: true }), 'Control Atlas');
  assert.equal(new Set(PULSE_TOPICS).size, PULSE_TOPICS.length);
  assert.equal(pulseLegacyScopeLabel('Network/Perimeter/Wireless'), 'Perimeter & wireless');
  assert.equal(pulseEventTopic({ category: 'Operating System' }), 'Operating systems');
  assert.equal(pulseEventTopic(undefined), 'Guidance');
  const original = { id: 'fixture-windows', category: 'Windows', topic: 'Operating systems' };
  assert.equal(pulseEventTopic(original), 'Operating systems');
  assert.equal(original.category, 'Windows');
  assert.equal(original.id, 'fixture-windows');
});

test('a retained record absent from the current snapshot is not a publisher withdrawal or removal notice', () => {
  const before = [rec('R-1', { current_snapshot_presence: true })];
  const after = [rec('R-1', { current_snapshot_presence: false })];
  const changeLog = mergeChangeLog(null, [entry({ diff: diffCatalogRecords(before, after), fromCount: 1, toCount: 1 })]);
  const pulse = build({ changeLog, baselines: { catalogs: { 'disa-stig': baselineFor(1, 2) } } });
  assert.equal(pulse.events.length, 1);
  assert.equal(pulse.events[0].type, 'records_changed');
  assert.equal(pulse.events[0].counts.revised, 1);
  assert.equal(pulse.events[0].counts.removed, 0);
  assert.equal(pulse.events[0].counts.superseded, undefined);
  assert.deepEqual(pulseBriefing(pulse.events), [], 'a presence flag alone cannot establish a reader-facing amendment or retirement');
});


test('relationship totals remain in event history and cannot become public briefing claims', () => {
  const events = Array.from({ length: 6 }, (_, index) => ({ id: `relationship-${index}`, type: 'relationships_changed', subject: { kind: 'relationship_set', name: 'Published connections' }, counts: { previous_connections: 1, current_connections: 2 } }));
  const totals = events.filter(event => event.type === 'relationships_changed');
  assert.ok(totals.length > 0);
  const before = JSON.stringify(events);
  const briefing = pulseBriefing(events, null);
  assert.ok(totals.every(event => !briefing.some(item => item.id === event.id)));
  assert.equal(JSON.stringify(events), before);
});

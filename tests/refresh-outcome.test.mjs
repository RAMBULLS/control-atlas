import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { HEARTBEAT_DAYS, classifyRefresh, isMaterialChange, oldestCheckedDay, refreshBuildDecision } from '../tools/classify-refresh-outcome.mjs';
import { refreshSourceRows } from '../scripts/lib/refresh-report.mjs';
import { disaCanonicalHash } from '../scripts/lib/disa-public-inventory.mjs';

const json = (value) => Buffer.from(JSON.stringify(value));
const registry = (lastChecked) => ({ freshness: { sources: [{ source_id: 'a', sync_model: 'auto_synced', last_checked: lastChecked }, { source_id: 'curated', sync_model: 'curated', last_checked: '2020-01-01' }] } });
const now = new Date('2026-09-23T00:00:00Z');

test('refresh reports resolve canonical-only publications and prefer their reviewed identity', () => {
  const previous = { publications: [{ id: 'canonical', version: 'Revision 5, Release 5.1.0' }],
    freshness: { sources: [{ source_id: 'canonical', hash: 'old' }] } };
  const current = { sources: [{ id: 'canonical', version: 'parser-version' }],
    publications: [{ id: 'canonical', version: 'Revision 5, Release 5.2.0' }],
    freshness: { sources: [{ source_id: 'canonical', hash: 'new', last_checked: '2026-10-20' }] } };
  assert.deepEqual(refreshSourceRows(current, previous), [
    '| `canonical` | Revision 5, Release 5.1.0 → Revision 5, Release 5.2.0 | yes | 2026-10-20 |',
  ]);
  delete current.sources;
  assert.equal(refreshSourceRows(current, previous).length, 1);
  assert.deepEqual(refreshSourceRows(current, current), []);
});

test('initializing unknown check metadata is not a verified content change', () => {
  const previous = { publications: [{ id: 'publication', version: null }] };
  const current = { ...previous, freshness: { sources: [{ source_id: 'publication',
    hash: null, last_checked: null, last_imported: null }] } };
  assert.deepEqual(refreshSourceRows(current, previous), []);
  const added = { publications: [{ id: 'new', version: null }],
    freshness: { sources: [{ source_id: 'new', hash: null, last_checked: null }] } };
  assert.deepEqual(refreshSourceRows(added, {}), ['| `new` | — → — | yes | not verified |']);
});

test('refresh reports retain legacy sources and reject unregistered freshness identities', () => {
  const current = { sources: [{ id: 'legacy', version: '1' }],
    freshness: { sources: [{ source_id: 'legacy', last_checked: '2026-10-20' }] } };
  assert.deepEqual(refreshSourceRows(current, {}), ['| `legacy` | — → 1 | yes | 2026-10-20 |']);
  assert.throws(() => refreshSourceRows({ freshness: { sources: [{ source_id: 'missing' }] } }, {}),
    /no registered identity: missing/);
});

test('dates and run timings are bookkeeping, records and versions are not', () => {
  const before = json({ generated_at: '2026-09-16', snapshot_date: '2026-09-16', records: [{ id: 'A', retrieved_at: '2026-09-16', title: 'Same' }] });
  const stamped = json({ generated_at: '2026-09-23', snapshot_date: '2026-09-23', records: [{ id: 'A', retrieved_at: '2026-09-23', title: 'Same' }] });
  assert.equal(isMaterialChange('data/x.json', before, stamped), false);
  assert.equal(isMaterialChange('data/x.json', before, json({ records: [{ id: 'A', title: 'Changed' }] })), true);
  assert.equal(isMaterialChange('data/x.json', before, json({ generated_at: '2026-09-16', snapshot_date: '2026-09-16', records: [{ id: 'A', retrieved_at: '2026-09-16', title: 'Same' }, { id: 'B' }] })), true);
  assert.equal(isMaterialChange('data/ingestion-pipeline-manifest.json', json({ a: 1 }), json({ a: 2 })), false, 'run telemetry is never a source change');
  assert.equal(isMaterialChange('maps/new.json', null, json({})), true, 'a new file is material');
  assert.equal(isMaterialChange('maps/gone.json', json({}), null), true, 'a deleted file is material');
  assert.equal(isMaterialChange('data/notes.md', Buffer.from('a'), Buffer.from('b')), true);
  assert.equal(isMaterialChange('data/x.json', Buffer.from('{not json'), Buffer.from('{other')), true, 'unparseable changes fail toward publishing');
});

test('successful receipt timestamps and cache-validation telemetry do not force a content release', () => {
  const before = { last_checked: '2026-10-01', last_retrieval_checked: '2026-10-01', hash: 'same',
    check_evidence: { checked_at: '2026-10-01T12:00:00Z', requests: [{ validation: 'remote' }] },
    retrieval_evidence: { scope: 'pinned_edition_retrieval', checked_at: '2026-10-01T12:00:00Z' } };
  const after = { ...before, last_checked: '2026-10-08', last_retrieval_checked: '2026-10-08',
    check_evidence: { checked_at: '2026-10-08T12:00:00Z', requests: [{ validation: 'revalidated' }] },
    retrieval_evidence: { scope: 'pinned_edition_retrieval', checked_at: '2026-10-08T12:00:00Z' } };
  assert.equal(isMaterialChange('data/source-registry.json', json(before), json(after)), false);
  assert.equal(isMaterialChange('data/source-registry.json', json(before), json({ ...after, hash: 'changed' })), true);
});

test('fresh DISA verification and directory check times alone do not start another build', () => {
  const before = '2026-12-31T15:30:00.000Z';
  const after = '2026-12-31T17:01:00.000Z';
  const rows = (time, commit) => ({
    'data/disa-artifact-manifest.json': {
      public_inventory: { receipt: { code_commit: commit, sha256: 'catalog' } },
      native_acceptance: { code_commit: commit, verified_at: time, native_checksum: 'proof', archives: [{ verified_at: time, checksum: 'zip' }] },
      reconciliation: { standalone_packages: [{ verified_at: time, checksum: 'standalone' }] },
    },
    'data/artifact-hydration-manifest.json': { results: [{ id: 'compilation', status: 'OK', verified_at: time }] },
    'data/commons-health-report.json': { checkedAt: time, results: [{ status: 'available', checkedAt: time }] },
  });
  const first = rows(before, 'a'.repeat(40));
  const next = rows(after, 'b'.repeat(40));
  const changes = Object.keys(first).map(path => ({ path, head: json(first[path]), working: json(next[path]) }));
  const quiet = classifyRefresh({ changes, headRegistry: registry('2026-12-31'), now: new Date(after) });
  assert.deepEqual(quiet.material_paths, []);
  assert.equal(quiet.publish, false);
  assert.equal(isMaterialChange('data/other.json', changes[0].head, changes[0].working), true);
  const changed = (index, edit) => {
    const { path, head } = changes[index];
    const row = structuredClone(next[path]);
    edit(row);
    assert.equal(isMaterialChange(path, head, json(row)), true);
  };
  changed(0, row => { row.native_acceptance.archives[0].checksum = 'new'; });
  changed(0, row => { row.native_acceptance.native_checksum = 'new'; });
  changed(0, row => { delete row.public_inventory.receipt.code_commit; });
  changed(1, row => { delete row.results[0].verified_at; });
  changed(1, row => { row.results[0].verified_at = 'invalid'; });
  changed(2, row => { row.results[0].status = 'failed'; });
});

test('only a verified change of observation time can account for a different DISA reconciliation checksum', () => {
  const inventory = (observed_at, disposition = 'included') => {
    const reconciliation = { observed_at, inventory_checksum: 'catalog', dispositions: [{ disposition }] };
    const receipt = { checked_at: observed_at, inventory_checksum: 'catalog',
      reconciliation_checksum: disaCanonicalHash(reconciliation) };
    return { receipt, reconciliation };
  };
  const before = inventory('2026-12-30T17:01:23.485Z');
  const next = '2026-12-31T17:01:23.485Z';
  const decide = (after, override = {}) => {
    const source = (entry, patch) => ({ freshness: { sources: [{ source_id: 'disa-stig-library',
      check_evidence: { scope: 'publisher_inventory_and_native_verification', inventory: { ...entry.receipt, ...patch } } }] } });
    return classifyRefresh({ changes: [
      { path: 'data/source-registry.json', head: json(source(before)), working: json(source(after, override)) },
      { path: 'data/disa-artifact-manifest.json', head: json({ public_inventory: before }), working: json({ public_inventory: after }) },
    ], headRegistry: registry('2026-12-29'), now: new Date(next) });
  };
  assert.equal(decide(inventory(next)).publish, false);
  assert.equal(decide(inventory(next, 'excluded')).publish, true);
  assert.equal(decide(inventory(next), { reconciliation_checksum: 'unrelated' }).publish, true);
  const damaged = inventory(next);
  damaged.receipt.reconciliation_checksum = 'unverified';
  assert.equal(decide(damaged).publish, true);
  const unbound = structuredClone(before);
  unbound.reconciliation.observed_at = next;
  assert.equal(decide(unbound).publish, true);
  assert.equal(decide(before, { checked_at: null }).publish, true);
  assert.equal(decide(inventory('2026-12-29T17:01:23.485Z')).publish, true);
});

test('a repeated unavailable OLIR mapping stays quiet without hiding a failure or recovery', () => {
  const row = { id: 203, refresh_status: 'retained_last_good', artifact: { checksum: 'mapping' },
    retention: { cause: 'publisher_unavailable', first_retained_at: '2026-11-25T17:59:45.431Z', consecutive_refreshes: 6 } };
  const changed = (old, patch = {}, retention = {}) => isMaterialChange('data/olir-catalog-manifest.json',
    json({ processed_items: [old] }), json({ processed_items: [{ ...old, ...patch,
      retention: { ...old.retention, consecutive_refreshes: old.retention.consecutive_refreshes + 1, ...retention } }] }));
  assert.equal(changed(row), false);
  assert.equal(changed(row, { artifact: { checksum: 'other' } }), true);
  assert.equal(changed(row, { refresh_status: 'accepted' }), true);
  assert.equal(changed(row, {}, { first_retained_at: '2026-12-01' }), true);
  assert.equal(changed(row, {}, { consecutive_refreshes: 0 }), true);
  assert.equal(changed({ ...row, retention: { ...row.retention, cause: 'transient', consecutive_refreshes: 2 } }), true);
});

test('a change of evidence survives identical dates, source hashes and record counts', () => {
  const request = { url: 'https://example.org/catalog', http: 200, validation: 'remote', byte_length: 100, sha256: 'a'.repeat(64) };
  const receipt = { scope: 'publisher_artifact_retrieval', requests: [request] };
  const before = { hash: 'same', check_evidence: receipt, retrieval_evidence: { ...receipt, scope: 'pinned_edition_retrieval' } };
  const changed = (update) => isMaterialChange('data/source-registry.json', json(before), json({ ...before, ...update }));
  for (const patch of [{ scope: 'publisher_revision_retrieval' }, { requests: [] },
    ...[{ sha256: 'b'.repeat(64) }, { url: 'https://example.org/archive' }, { byte_length: 99 },
      { http: 404 }, { validation: 'cached' }].map((values) => ({ requests: [{ ...request, ...values }] }))]) {
    assert.equal(changed({ check_evidence: { ...receipt, ...patch } }), true, JSON.stringify(patch));
  }
  assert.equal(changed({ retrieval_evidence: null }), true);
  assert.equal(changed({ check_evidence: null }), true);
  assert.equal(changed({ check_evidence: { ...receipt, requests: [{ ...request, validation: 'revalidated' }] } }), false);
});

test('a held date cannot manufacture a heartbeat or hide another source due for one', () => {
  const auto = (source_id, last_checked) => ({ source_id, sync_model: 'auto_synced', last_checked });
  const rows = (...sources) => ({ freshness: { sources } });
  const held = auto('held', '2026-08-01');
  const other = auto('current', '2026-09-02');
  const unknown = auto('unknown', null);
  const headRegistry = rows(held, other, unknown);
  const decide = (workingRegistry, date = now) => classifyRefresh({ changes: [], headRegistry, workingRegistry, now: date });
  assert.equal(decide(headRegistry).publish, false);
  assert.equal(decide(rows({ ...held, last_retrieval_checked: '2026-09-23' }, other, unknown)).publish, false);
  const updated = rows(held, auto('current', '2026-09-23'), unknown);
  assert.equal(decide(updated).reason, 'freshness_heartbeat');
  assert.equal(decide(updated, new Date('2026-09-22T23:59:59Z')).publish, false);
  assert.equal(decide(rows(auto('held', '2026-09-23'), other, unknown)).publish, true);
  assert.equal(decide(rows(held, auto('current', '2026-09-01'), unknown)).heartbeat_due, false);
  assert.equal(decide(rows(held, auto('current', '2026-09-31'), unknown)).heartbeat_due, false);
  const data = { path: 'data/published.json', head: json({ title: 'Old' }), working: json({ title: 'New' }) };
  assert.equal(classifyRefresh({ changes: [data], headRegistry, workingRegistry: headRegistry, now }).reason, 'material_source_change');
});

test('a first check, a lost check and a date correction survive other current sources', () => {
  const withCompanion = (day) => {
    const current = registry(day);
    current.freshness.sources.push({ source_id: 'current', sync_model: 'auto_synced', last_checked: '2026-09-20' });
    return current;
  };
  const path = 'data/source-registry.json';
  const decide = (before, after) => {
    const headRegistry = withCompanion(before);
    const workingRegistry = withCompanion(after);
    const changes = [{ path, head: json(headRegistry), working: json(workingRegistry) }];
    return classifyRefresh({ changes, headRegistry, workingRegistry, now });
  };
  assert.equal(decide(null, '2026-09-23').reason, 'freshness_heartbeat');
  assert.equal(decide(null, '2026-09-24').heartbeat_due, false);
  assert.equal(decide(null, null).publish, false);
  assert.equal(decide('2026-09-16', '2026-09-23').publish, false);
  for (const next of [undefined, null, '2026-09-31', '2026-09-15']) {
    const result = decide('2026-09-16', next);
    assert.equal(result.heartbeat_due, false);
    assert.equal(result.reason, 'material_source_change');
    assert.deepEqual(result.material_paths, [path]);
  }
});

test('nothing material and fresh dates stops the run; material change or a due heartbeat publishes', () => {
  const noise = [{ path: 'data/a.json', head: json({ generated_at: '1' }), working: json({ generated_at: '2' }) }];
  const quiet = classifyRefresh({ changes: noise, headRegistry: registry('2026-09-16'), now });
  assert.deepEqual([quiet.publish, quiet.reason, quiet.material_paths], [false, 'no_material_change', []]);
  assert.deepEqual(quiet.bookkeeping_paths, ['data/a.json']);
  assert.equal(classifyRefresh({ changes: [], headRegistry: registry('2026-09-16'), now }).publish, false);
  const changed = classifyRefresh({ changes: [{ path: 'data/a.json', head: json({ records: [] }), working: json({ records: [{ id: 'A' }] }) }], headRegistry: registry('2026-09-16'), now });
  assert.deepEqual([changed.publish, changed.reason], [true, 'material_source_change']);
  const stale = classifyRefresh({ changes: noise, headRegistry: registry('2026-08-25'), now });
  assert.deepEqual([stale.publish, stale.reason, stale.heartbeat_due], [true, 'freshness_heartbeat', true]);
});

test('the heartbeat comes well before the 45-day staleness window and ignores curated sources', () => {
  assert.ok(HEARTBEAT_DAYS <= 28 && HEARTBEAT_DAYS >= 7);
  assert.equal(oldestCheckedDay(registry('2026-09-16')), Date.parse('2026-09-16T00:00:00Z'));
  assert.equal(oldestCheckedDay({}), null);
  assert.equal(classifyRefresh({ changes: [], headRegistry: {}, now }).publish, true, 'unknown freshness publishes');
});

test('the command restores a bookkeeping-only tree and leaves a material one alone', (t) => {
  mkdirSync('.local', { recursive: true });
  const repo = mkdtempSync(resolve('.local', 'refresh-outcome-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const run = (args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo, stdio: 'pipe' });
  mkdirSync(join(repo, 'data'));
  const today = new Date().toISOString().slice(0, 10);
  writeFileSync(join(repo, 'data/source-registry.json'), JSON.stringify(registry(today)));
  writeFileSync(join(repo, 'data/catalog.json'), JSON.stringify({ generated_at: '1', records: [{ id: 'A' }] }));
  mkdirSync(join(repo, 'tests'));
  const seedCase = 'seed records and synchronized freshness are preserved';
  writeFileSync(join(repo, 'tests/seed.test.mjs'), `import assert from 'node:assert/strict';
import test from 'node:test';
import catalog from '../data/catalog.json' with { type: 'json' };
import registry from '../data/source-registry.json' with { type: 'json' };
test('${seedCase}', () => {
  assert.deepEqual(catalog, { generated_at: '1', records: [{ id: 'A' }] });
  assert.deepEqual(registry.freshness.sources, [
    { source_id: 'a', sync_model: 'auto_synced', last_checked: '${today}' },
    { source_id: 'curated', sync_model: 'curated', last_checked: '2020-01-01' },
  ]);
});
`);
  execFileSync(process.execPath, ['--test', 'tests/seed.test.mjs'], { cwd: repo, stdio: 'pipe' });
  writeFileSync(join(repo, '.engineering-evidence.json'), JSON.stringify({
    version: 1,
    regression: ['data/catalog.json', 'data/source-registry.json'].map((path) => ({
      path,
      content_sha256: createHash('sha256').update(readFileSync(join(repo, path))).digest('hex'),
      cases: [`tests/seed.test.mjs::${seedCase}`],
    })),
  }));
  run(['init', '-q']);
  run(['add', '-A']);
  run(['commit', '-q', '-m', 'seed']);
  const tool = join(dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'classify-refresh-outcome.mjs');
  const classify = () => spawnSync(process.execPath, [tool], { cwd: repo, encoding: 'utf8' });

  writeFileSync(join(repo, 'data/catalog.json'), JSON.stringify({ generated_at: '2', records: [{ id: 'A' }] }));
  assert.equal(refreshBuildDecision(repo).reason, 'no_material_change', 'read the candidate and HEAD in the same repository');
  const quiet = classify();
  assert.equal(quiet.status, 0, quiet.stderr);
  assert.match(quiet.stdout, /no_material_change/);
  assert.equal(JSON.parse(readFileSync(join(repo, 'data/catalog.json'), 'utf8')).generated_at, '1', 'bookkeeping is put back');

  writeFileSync(join(repo, 'data/catalog.json'), JSON.stringify({ generated_at: '2', records: [{ id: 'A' }, { id: 'B' }] }));
  const material = classify();
  assert.match(material.stdout, /material_source_change/);
  assert.equal(JSON.parse(readFileSync(join(repo, 'data/catalog.json'), 'utf8')).records.length, 2, 'a real change is kept');
});

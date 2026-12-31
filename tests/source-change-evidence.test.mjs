import assert from 'node:assert/strict';
import test from 'node:test';
import { CHANGE_LOG_LIMIT, buildChangeEntry, diffCatalogRecords, mergeChangeLog } from '../scripts/lib/source-change-evidence.mjs';

const rec = (id, extra = {}) => ({ id, title: id, ...extra });

test('added, removed, changed and unchanged identities are counted exactly', () => {
  const diff = diffCatalogRecords([rec('A'), rec('B'), rec('C')], [rec('B'), rec('C', { title: 'new' }), rec('D'), rec('E')]);
  assert.deepEqual([diff.added_count, diff.removed_count, diff.changed_count, diff.unchanged_count], [2, 1, 1, 1]);
  assert.equal(diff.removed_pct, 33.33);
  assert.deepEqual(diff.added_sample, ['D', 'E']);
  assert.deepEqual(diff.removed_sample, ['A']);
});

test('a changed publisher page hash is a new receipt, not a category revision', () => {
  const entry = rec('CATEGORY-A', {
    source: { key: 'nara-cui-registry', locator: 'https://example.org/category/a', snapshot_date: '2026-12-01' },
    metadata: {
      detail_url: 'https://example.org/category/a', last_modified: '2026-12-01', sha256: 'a'.repeat(64), byte_length: 7123,
      authorities: [{ citation: 'Rule 1', type: 'Basic' }],
    },
  });
  const stamped = structuredClone(entry);
  stamped.source.snapshot_date = '2026-12-02';
  stamped.metadata.sha256 = 'b'.repeat(64);
  const compare = () => diffCatalogRecords([entry], [stamped]);
  const page = compare();
  assert.deepEqual([page.changed_count, page.stamp_only_count, page.unchanged_count], [0, 1, 0]);
  stamped.metadata.byte_length++;
  stamped.metadata.last_modified = '2026-12-02';
  assert.equal(compare().stamp_only_count, 1);
  stamped.metadata.authorities[0].citation = 'Rule 2';
  assert.deepEqual(compare().changed_sample, [entry.id]);
  assert.equal(stamped.metadata.sha256, 'b'.repeat(64), 'the new receipt is retained');
});

test('evidence fingerprints can change independently of text, locations and cited editions', () => {
  const original = rec('A', {
    metadata: {
      document_sections: [{ source: { artifact_id: 'rule', edition: 'A', sha256: 'a', byte_length: 20 } }],
      publisher_withdrawal: { publication: { document: 'Final', page: 3, sha256: 'a', bytes: 100 } },
      source_fragments: [{ page: 1, text: 'Apply', checksum: 'a' }],
      source_pages: [{ artifact_url: 'https://example.org/a', sha256: 'a', byte_length: 128, sections: [] }],
      unresolved_mappings: [{ source_disposition: { inventory_source: 'Index', inventory_source_sha256: 'a' } }],
      content: { sha256: 'a', bytes: 1 },
    },
  });
  const next = structuredClone(original);
  const received = next.metadata;
  Object.assign(received.document_sections[0].source, { sha256: 'b', byte_length: 21 });
  Object.assign(received.publisher_withdrawal.publication, { sha256: 'b', bytes: 103 });
  received.source_fragments[0].checksum = 'b';
  received.source_pages[0].sha256 = 'b';
  received.unresolved_mappings[0].source_disposition.inventory_source_sha256 = 'b';
  assert.equal(diffCatalogRecords([original], [next]).stamp_only_count, 1);
  for (const change of [
    m => { m.content.sha256 = 'b'; },
    m => { m.publisher_withdrawal.publication.page++; },
    m => { m.source_pages[0].artifact_url += '/new'; },
    m => { m.document_sections[0].source.edition = 'B'; },
    m => { m.source_fragments[0].text = 'Omit'; },
    m => { m.unresolved_mappings[0].source_disposition.inventory_source = 'New'; },
  ]) {
    const updated = structuredClone(next);
    change(updated.metadata);
    assert.deepEqual(diffCatalogRecords([original], [updated]).changed_sample, ['A']);
  }
});

test('key order and nested key order never look like a change', () => {
  const diff = diffCatalogRecords([{ id: 'A', x: { b: 1, a: 2 }, y: [1, 2] }], [{ y: [1, 2], x: { a: 2, b: 1 }, id: 'A' }]);
  assert.equal(diff.changed_count, 0);
});

test('lifecycle transitions are grouped by field and value, largest first', () => {
  const previous = [rec('A', { status: 'active' }), rec('B', { status: 'active' }), rec('C', { status: 'draft' })];
  const next = [rec('A', { status: 'withdrawn' }), rec('B', { status: 'withdrawn' }), rec('C', { status: 'final', superseded_by: 'D' })];
  const { lifecycle_transitions: moves } = diffCatalogRecords(previous, next);
  assert.deepEqual(moves[0], { field: 'status', from: 'active', to: 'withdrawn', count: 2 });
  assert.ok(moves.some((move) => move.field === 'status' && move.from === 'draft' && move.to === 'final'));
  assert.ok(moves.some((move) => move.field === 'superseded_by' && move.from === null && move.to === 'D'));
});

test('samples are bounded so the tracked change log stays small', () => {
  const diff = diffCatalogRecords([], Array.from({ length: 500 }, (_, index) => rec(`N-${index}`)));
  assert.equal(diff.added_count, 500);
  assert.equal(diff.added_sample.length, 25);
});

const observation = (count, over = {}) => ({ record_count: count, normalized_sha256: `sha256:${String(count).padStart(64, '0')}`, publisher_version: null, ...over });

test('an entry states previous and current identity, counts and time, and never invents a version', () => {
  const entry = buildChangeEntry({
    catalogId: 'x', previous: { ...observation(1), accepted_at: '2026-09-01' }, candidate: observation(2), reason: 'within_band',
    acceptedAt: '2026-09-08T00:00:00Z', diff: diffCatalogRecords([rec('A')], [rec('A'), rec('B')]),
  });
  assert.equal(entry.previous.publisher_version, null);
  assert.equal(entry.current.publisher_version, null);
  assert.equal(entry.version_changed, false);
  assert.deepEqual([entry.added_count, entry.removed_count, entry.changed_count], [1, 0, 0]);
  assert.equal(entry.accepted_at, '2026-09-08T00:00:00Z');
  const adopted = buildChangeEntry({ catalogId: 'x', previous: observation(1), candidate: observation(2), reason: 'adopted_committed_state', acceptedAt: 'z' });
  assert.deepEqual([adopted.added_count, adopted.removed_count, adopted.changed_count], [null, null, null], 'unmeasured is null, not zero');
});

test('the log appends per catalog, ignores a repeated state, and keeps only recent history', () => {
  const entry = (count) => buildChangeEntry({ catalogId: 'x', previous: observation(count - 1), candidate: observation(count), reason: 'within_band', acceptedAt: 't' });
  let log = mergeChangeLog(null, [entry(2)]);
  assert.equal(log.catalogs.x.length, 1);
  assert.equal(mergeChangeLog(log, [entry(2)]).catalogs.x.length, 1);
  for (let count = 3; count < 40; count += 1) log = mergeChangeLog(log, [entry(count)]);
  assert.equal(log.catalogs.x.length, CHANGE_LOG_LIMIT);
  assert.equal(log.catalogs.x.at(-1).current.record_count, 39);
});

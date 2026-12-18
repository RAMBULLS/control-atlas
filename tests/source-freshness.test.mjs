import { sourceCheckedAt } from "../src/shared/source-freshness.mjs";
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  sourceCurrentAsOf,
  sourceFreshness,
  sourceFreshnessWarning,
} from '../src/shared/source-freshness.mjs';

const now = new Date('2026-07-16T23:59:59.000Z');

test('source freshness becomes stale only after 45 full UTC calendar days', () => {
  assert.equal(sourceFreshness({ last_checked: '2026-06-02', stale_after_days: 45 }, now).age_days, 44);
  assert.equal(sourceFreshness({ last_checked: '2026-06-01', stale_after_days: 45 }, now).is_stale, false);
  assert.equal(sourceFreshness({ last_checked: '2026-05-31', stale_after_days: 45 }, now).is_stale, true);
});

test('source freshness handles leap boundaries and invalid dates deterministically', () => {
  assert.equal(sourceFreshness({ last_checked: '2024-02-29', stale_after_days: 45 }, new Date('2024-04-14T00:00:00Z')).is_stale, false);
  assert.equal(sourceFreshness({ last_checked: '2026-02-30' }, now).is_stale, true);
  assert.equal(sourceFreshness({}, now).age_days, null);
});

test('newcomer-facing freshness wording names the source check date exactly', () => {
  const fresh = { version: 'Rev. 5', last_checked: '2026-06-09', stale_after_days: 45 };
  const stale = { version: 'Rev. 5', last_checked: '2025-01-23', stale_after_days: 45 };
  assert.equal(sourceCurrentAsOf(fresh, now), 'Version Rev. 5 · Source last checked 2026-06-09');
  assert.equal(
    sourceCurrentAsOf(stale, now),
    'Version Rev. 5 · Source last checked 2025-01-23',
  );
  assert.doesNotMatch(sourceCurrentAsOf(stale, now), /Current as of/);
  assert.equal(
    sourceCurrentAsOf({ version: 'Spring 2021' }, now),
    'Version Spring 2021 · Source check date not recorded',
  );
  assert.equal(
    sourceFreshnessWarning(stale, now),
    'Source last checked on 2025-01-23. The source may have changed since then; open the official source for the latest version.',
  );
  assert.equal(
    sourceFreshnessWarning({}, now),
    'No source check date is recorded. Open the official source for the latest version.',
  );
  assert.equal(sourceFreshnessWarning(fresh, now), null);
});

test('verification dates never fall back to retrieval or edition dates', () => {
  const retrievalOnly = { retrieved_at: '2026-12-09T12:00:00Z', snapshot_date: '2026-12-09', version: '2026-08-01' };
  assert.equal(sourceCheckedAt(retrievalOnly), null);
  assert.equal(sourceCheckedAt({ ...retrievalOnly, last_checked: '2026-02-30' }), null);
  assert.equal(sourceCheckedAt({ ...retrievalOnly, last_checked: '2026-06-13' }), '2026-06-13');
  assert.equal(sourceFreshness(retrievalOnly, now).age_days, null);
});

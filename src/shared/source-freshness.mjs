export const DEFAULT_STALE_AFTER_DAYS = 45;

const DAY_MS = 24 * 60 * 60 * 1000;

function utcDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const timestamp = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const date = new Date(timestamp);
  if (date.toISOString().slice(0, 10) !== value) return null;
  return timestamp;
}

// A download, edition date or accepted snapshot is not a source check.
// Keep the absence explicit in validation envelopes and reader surfaces.
export function sourceCheckedAt(source) {
  return utcDay(source?.last_checked) === null ? null : source.last_checked;
}

export function sourceFreshness(source, now = new Date()) {
  const checkedAt = utcDay(source?.last_checked);
  const nowDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const staleAfterDays = Number.isInteger(source?.stale_after_days)
    ? source.stale_after_days
    : DEFAULT_STALE_AFTER_DAYS;
  if (checkedAt === null || Number.isNaN(nowDay)) {
    return { age_days: null, is_stale: true, stale_after_days: staleAfterDays };
  }
  const ageDays = Math.max(0, Math.floor((nowDay - checkedAt) / DAY_MS));
  return {
    age_days: ageDays,
    is_stale: ageDays > staleAfterDays,
    stale_after_days: staleAfterDays,
  };
}

export function sourceCurrentAsOf(source, now = new Date()) {
  const edition = source?.version && !/^current(?:\s+published\s+data)?$/i.test(source.version) ? `Available edition: ${source.version}` : null;
  const checked = sourceCheckedAt(source);
  const retrieved = String(source?.retrieved_at || '').slice(0, 10);
  const evidence = checked ? `Source last checked ${checked}`
    : utcDay(retrieved) !== null ? `Retrieved ${retrieved}`
      : null;
  return [edition, evidence].filter(Boolean).join(' · ');
}

export function sourceFreshnessWarning(source, now = new Date()) {
  const retained = source?.metadata?.retained_refresh;
  if (retained) {
    const attempted = String(retained.attempted_on || '').slice(0, 10);
    return `Atlas still serves the prior edition. The refresh${utcDay(attempted) !== null ? ` attempted on ${attempted}` : ''} was not accepted.`;
  }
  const freshness = sourceFreshness(source, now);
  if (!freshness.is_stale) return null;
  const checked = sourceCheckedAt(source);
  return checked
    ? "Check the publisher for a newer edition."
    : "No publisher currentness check is recorded.";
}

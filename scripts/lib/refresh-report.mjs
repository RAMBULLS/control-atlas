const identities = (registry) => new Map([
  ...(registry.sources || []), ...(registry.publications || []),
].map((source) => [source.id, source]));

export function refreshSourceRows(current, previous) {
  const sources = identities(current);
  const oldSources = identities(previous);
  const oldFreshness = new Map((previous.freshness?.sources || []).map((entry) => [entry.source_id, entry]));
  return (current.freshness?.sources || []).map((entry) => {
    const source = sources.get(entry.source_id);
    if (!source) throw new Error(`Freshness source has no registered identity: ${entry.source_id}`);
    const oldSource = oldSources.get(entry.source_id) || {};
    const before = oldFreshness.get(entry.source_id) || {};
    const added = !oldSources.has(entry.source_id);
    const contentChanged = added || (before.hash ?? null) !== (entry.hash ?? null)
      || (oldSource.version ?? null) !== (source.version ?? null);
    if (!contentChanged && (before.last_checked ?? null) === (entry.last_checked ?? null)
      && (before.last_imported ?? null) === (entry.last_imported ?? null)) return null;
    return `| \`${entry.source_id}\` | ${oldSource.version || '—'} → ${source.version || '—'} | ${contentChanged ? 'yes' : 'no'} | ${entry.last_checked || 'not verified'} |`;
  }).filter(Boolean);
}

const DAY_MS = 86_400_000;

export function agingHoldWarnings({ registry, olirManifest, now = new Date(), warnAfterDays = 30 } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const staleThreshold = Number(registry?.freshness?.stale_after_days) || 45;
  const warnings = [];
  for (const entry of registry?.freshness?.sources || []) {
    if (entry.sync_model !== 'auto_synced') continue;
    if (!entry.last_checked) {
      warnings.push(`- Auto-synced source \`${entry.source_id}\` has no recorded publisher check date (last imported: ${entry.last_imported || 'unknown'}).`);
      continue;
    }
    const checkedMs = Date.parse(`${entry.last_checked}T00:00:00Z`);
    if (!Number.isFinite(checkedMs)) continue;
    const ageDays = Math.floor((nowMs - checkedMs) / DAY_MS);
    if (ageDays >= warnAfterDays) {
      warnings.push(`- Auto-synced source \`${entry.source_id}\` was last checked ${ageDays} days ago (${entry.last_checked}; stale threshold: ${staleThreshold} days).`);
    }
  }
  for (const item of olirManifest?.processed_items || []) {
    if (item.refresh_status !== 'retained_last_good' || !item.retention?.first_retained_at) continue;
    const sinceMs = Date.parse(item.retention.first_retained_at);
    if (!Number.isFinite(sinceMs)) continue;
    const ageDays = Math.floor((nowMs - sinceMs) / DAY_MS);
    if (ageDays >= warnAfterDays) {
      warnings.push(`- OLIR submission ${item.id} has been retained from last-good snapshot for ${ageDays} days (since ${item.retention.first_retained_at}; cause: ${item.retention.cause}).`);
    }
  }
  return warnings;
}

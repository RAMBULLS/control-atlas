import { compareBenchmarkEditions } from "./benchmark-editions.mjs";
import { disaCanonicalHash } from "./disa-public-inventory.mjs";

// A compilation can contain many products. A manual can also be downloaded
// separately. Use the cited package, never a title match or an inferred URL.
function citedPackage(unit) {
  const url = new URL(unit.source_url);
  const outer = decodeURIComponent(url.pathname.split("/").at(-1));
  if (!/^U_SRG-STIG_Library_.+\.zip$/i.test(outer)) return outer;
  return unit.locator.split("/")[0];
}

const citation = (id, benchmark, version, rule, locator) =>
  JSON.stringify([id, benchmark, version, rule, locator]);

/** The historical classification describes the indexed copy. Only DISA
 * can mark the underlying package Sunset or identify a successor. */
export function disaHistoryForCatalog(records, proof, inventory) {
  const reconciliation = inventory?.reconciliation;
  if (!Array.isArray(reconciliation?.dispositions) ||
      inventory.receipt?.reconciliation_checksum !== disaCanonicalHash(reconciliation)) {
    throw new Error("DISA history needs the accepted public inventory");
  }
  const checked_on = reconciliation.observed_at.slice(0, 10);
  const listings = new Map();
  for (const row of reconciliation.dispositions) {
    // Ambiguous package identities cannot establish a publisher status.
    listings.set(row.filename, listings.has(row.filename) ? null : row);
  }

  const currentIds = new Set(proof.current_snapshot.record_ids);
  const latest = new Map();
  const prior = new Map();
  for (const record of records) {
    const { id, metadata, source } = record;
    const benchmark = metadata.benchmark_id;
    const retained = metadata.current_snapshot_presence === false;
    if (currentIds.has(id) === retained) throw new Error(`DISA snapshot membership disagrees for ${id}`);
    if (retained) {
      prior.set(citation(id, benchmark, source.version, record.rule_id, source.locator), { id, benchmark, files: new Set() });
    } else {
      const edition = { version: source.version, date: source.snapshot_date, retained: false, title: metadata.benchmark_title };
      if (!latest.has(benchmark) || compareBenchmarkEditions(edition, latest.get(benchmark)) < 0) latest.set(benchmark, edition);
    }
  }
  for (const unit of proof.native_units) {
    const row = prior.get(citation(unit.id, unit.benchmark_id, unit.edition, unit.rule_id, unit.locator));
    if (row) row.files.add(citedPackage(unit));
  }
  const results = new Map();
  for (const { id, benchmark, files } of prior.values()) {
    const listing = files.size === 1 && listings.get(files.values().next().value);
    const current = latest.get(benchmark);
    const listed = listing && { filename: listing.filename, publisher_id: listing.publisher_id };
    const sunset = listing && listing.disposition === "excluded" && listing.reason === "publisher_sunset"
      && listing.publisher_download_types.split(";").some(tag => tag.trim() === "Sunset");
    results.set(id, {
      kind: sunset ? "sunset_package" : current ? "earlier_rule" : listed ? "listed_package" : "historical_benchmark",
      checked_on,
      ...(current?.version ? { current_version: current.version } : {}),
      ...(current?.title ? { current_family: current.title } : {}),
      ...(sunset || !current ? listed : {}),
    });
  }
  return results;
}

// A benchmark may contain several manuals. Only carry package-level facts
// on the parent when all retained entries point to the same disposition.
export function commonBenchmarkHistory(previous, next) {
  if (!previous || !next) return undefined;
  if (previous.checked_on !== next.checked_on) throw new Error("Conflicting DISA inventory dates");
  if (previous.kind === next.kind && previous.filename === next.filename &&
      previous.publisher_id === next.publisher_id) return previous;
  return { kind: "historical_benchmark", checked_on: previous.checked_on };
}

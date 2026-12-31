import assert from "node:assert/strict";
import test from "node:test";

import { datasetCheckedThroughFor, publicationKindFor, publicationTrustFor, publicationsCitingPolicy, recordedBasisFor } from "../../src/ui/lib/publicationIdentity";
import { publicationNextActions } from "../../src/ui/lib/publicationActions";
import { loadSourceRegistry } from "../../tools/validators/source-registry.mjs";
import { sourceFreshnessPresentation } from "../../src/ui/lib/sourcePresentation";

const base = {
  id: "fixture-pub",
  name: "Fixture Publication Official Title",
  display_name: "Fixture Pub",
  owner: "NIST",
  lifecycle_status: "active",
  version: "Revision 5",
  retrieved_at: "2026-06-01",
  artifact_url: "https://example.gov/fixture",
  metadata: { identity_kind: "publication" },
};

test("unsupported 53A proxy checks use the existing retrieved-only labels", () => {
  const id = "nist-800-53a-assessment-procedures";
  const input = {
    schema_version: "5.0",
    sources: [{ ...base, id, last_checked: "2026-10-08", license_or_use: "Public domain" }],
    freshness: { sources: [{ source_id: id, last_checked: "2026-10-08" }] },
  };
  const source = loadSourceRegistry(input).byId.get(id);
  const trust = publicationTrustFor({ source });
  assert.equal(trust.dates.checked, "");
  assert.equal(trust.dates.retrieved, base.retrieved_at);
  assert.equal(trust.freshness.state, "retrieved_only");
  assert.equal(trust.freshness.label, "Retrieved (no check recorded)");
  assert.equal(sourceFreshnessPresentation(source).state, "retrieved");
  assert.equal(sourceFreshnessPresentation(source).label, "Source retrieved");
  assert.equal(source.unsupported_check_history[0].last_checked, "2026-10-08");
});

test("the governed Atlas alias leads and the exact official title is kept beside it", () => {
  const trust = publicationTrustFor({ source: { ...base, id: "disa-stig-library", name: "DISA Public STIG Library", owner: "DISA" }, catalogId: "disa-stig" });
  assert.equal(trust.practitionerName, "DISA STIG");
  assert.equal(trust.officialTitle, "DISA Public STIG Library");
  assert.equal(trust.showsOfficialTitle, true);
  assert.equal(trust.publisher, "DISA");
  assert.equal(trust.publisherFullName, "Defense Information Systems Agency");
});

test("without a governed alias the register display name is used, never an invented one", () => {
  const trust = publicationTrustFor({ source: base });
  assert.equal(trust.practitionerName, "Fixture Pub");
  const bare = publicationTrustFor({ source: { ...base, display_name: "" } });
  assert.equal(bare.practitionerName, base.name);
  assert.equal(bare.showsOfficialTitle, false);
});

test("a retrieval date in the version slot is never presented as a publisher version", () => {
  const trust = publicationTrustFor({ source: { ...base, version: "2026-06-01", retrieved_at: "2026-06-01" } });
  assert.equal(trust.version.state, "retrieval_dated");
  assert.equal(trust.version.label, "Not stated by the publisher");
  assert.ok(trust.limitations.some((limitation) => limitation.code === "retrieval_dated_version"));
  // A publisher date that differs from every acquisition date stays a version.
  assert.equal(publicationTrustFor({ source: { ...base, version: "2018-12" } }).version.state, "recorded");
});

test("current-through statements, status words and stated absences are classified", () => {
  assert.equal(publicationTrustFor({ source: { ...base, version: "Current through July 17, 2026" } }).version.state, "current_through");
  assert.equal(publicationTrustFor({ source: { ...base, version: "current" } }).version.state, "unversioned");
  const stated = publicationTrustFor({ source: { ...base, version: null, metadata: { version_unknown_reason: "The publisher PDF does not state a release version." } } });
  assert.equal(stated.version.state, "not_stated");
  assert.equal(stated.version.detail, "The publisher PDF does not state a release version.");
  assert.equal(publicationTrustFor({ source: { ...base, version: "" } }).version.state, "unknown");
});

test("unknown lifecycle stays unknown; it never becomes current", () => {
  const trust = publicationTrustFor({ source: { ...base, lifecycle_status: "" } });
  assert.equal(trust.lifecycle.value, "");
  assert.equal(trust.lifecycle.label, "Not recorded");
  assert.equal(publicationTrustFor({ source: { ...base, lifecycle_status: "historical" } }).lifecycle.label, "Historical");
});

test("checked, retrieved and accepted are separate facts", () => {
  const retrievedOnly = publicationTrustFor({ source: base });
  assert.equal(retrievedOnly.freshness.state, "retrieved_only");
  assert.equal(retrievedOnly.dates.checked, "");
  assert.ok(retrievedOnly.limitations.some((limitation) => limitation.code === "no_check_recorded"));

  const checked = publicationTrustFor({
    source: { ...base, last_checked: "2026-09-20", last_imported: "2026-09-10" },
    datasetCheckedThrough: "2026-09-23",
  });
  assert.deepEqual(checked.dates, { retrieved: "2026-06-01", checked: "2026-09-20", accepted: "2026-09-10" });
  assert.equal(checked.freshness.state, "checked");
  assert.equal(checked.limitations.length, 0);

  const old = publicationTrustFor({ source: { ...base, last_checked: "2026-06-13" }, datasetCheckedThrough: "2026-09-23" });
  assert.ok(old.limitations.some((limitation) => limitation.code === "check_older_than_window"));
});

test("a recorded upstream review is reported, not inferred from a newer edition existing", () => {
  const superseded = publicationTrustFor({ source: base, review: { reviewed_at: "2026-08-13", upstream_currentness_review: "superseded" } });
  assert.ok(superseded.limitations.some((limitation) => limitation.code === "superseded_upstream"));
  assert.equal(superseded.lifecycle.label, "Active", "the register's lifecycle is not rewritten by the review");
  const aligned = publicationTrustFor({
    source: { ...base, lifecycle_status: "superseded", metadata: { transition_note: "An archived edition." } },
    review: { reviewed_at: "2026-08-13", upstream_currentness_review: "superseded" },
  });
  assert.equal(aligned.lifecycle.label, "Superseded");
  assert.equal(aligned.lifecycle.note, "An archived edition.");
  assert.equal(aligned.review?.reviewedAt, "2026-08-13");
  assert.ok(!aligned.limitations.some((row) => row.code === "superseded_upstream"));
  const none = publicationTrustFor({ source: base });
  assert.equal(none.review, null);
  assert.ok(!none.limitations.some((limitation) => limitation.code === "superseded_upstream"));
});

test("a newer file check explains the old publisher date without replacing it", () => {
  const source = {
    ...base, last_checked: "2026-06-13",
    metadata: { regulation_file_check: { edition: "2026-08-01", checked_on: "2026-12-09" } },
  };
  const trust = publicationTrustFor({ source, datasetCheckedThrough: "2026-12-09" });
  assert.equal(trust.freshness.date, "2026-06-13");
  const warning = trust.limitations.find((item) => item.code === "check_older_than_window")?.text || "";
  assert.match(warning, /Aug 1, 2026 regulation file on Dec 9, 2026/);
  assert.match(warning, /publisher check was Jun 13, 2026/);
  const recovered = publicationTrustFor({ source: { ...source, last_checked: "2026-12-09" }, datasetCheckedThrough: "2026-12-09" });
  assert.ok(!recovered.limitations.some((item) => item.code === "check_older_than_window"));
});

test("a retained file discloses the attempted date without changing edition or verification", () => {
  const source = { ...base, last_checked: "2026-12-03", metadata: { retained_refresh: { attempted_on: "2026-12-09" } } };
  const trust = publicationTrustFor({ source });
  assert.equal(trust.dates.checked, "2026-12-03");
  assert.equal(trust.version.value, base.version);
  assert.equal(trust.lifecycle.label, "Active");
  const notice = trust.limitations.find((item) => item.code === "held_for_review")?.text || "";
  assert.match(notice, /Dec 9, 2026/);
  assert.match(notice, /last accepted edition/);
  assert.doesNotMatch(notice, /newer|supersed/i);
  assert.ok(!publicationTrustFor({ source: base }).limitations.some((item) => item.code === "held_for_review"));
});

test("an update held for review never leaks the operational reason", () => {
  const held = publicationTrustFor({ source: base, heldForReview: true });
  const text = held.limitations.map((limitation) => limitation.text).join(" ");
  assert.match(text, /previous|last (?:accepted|added)/i);
  assert.doesNotMatch(text, /quarantin|workflow|validator|branch|job|error/i);
});

test("policy documents are their own kind and carry only recorded basis relationships", () => {
  assert.equal(publicationKindFor({ id: "authority-dodi-8500-01" }), "policy");
  assert.equal(publicationKindFor(base), "publication");
  assert.deepEqual(recordedBasisFor("disa-stig"), ["authority-dodi-8500-01"]);
  assert.deepEqual(publicationsCitingPolicy("authority-dodi-8500-01"), ["disa-cci", "disa-srg", "disa-stig"]);
  assert.deepEqual(recordedBasisFor("mitre-attack"), [], "issued without a federal mandate records no basis");
});

test("the register's newest check date anchors the freshness window", () => {
  assert.equal(datasetCheckedThroughFor([{ last_checked: "2026-06-01" }, { last_checked: "2026-09-23" }, {}]), "2026-09-23");
});

test("Compare is offered only for a pair with a published crosswalk", () => {
  const trust = publicationTrustFor({ source: { ...base, id: "nist-csf-2" }, catalogId: "csf-2" });
  const actions = publicationNextActions({
    trust,
    recordLabel: "Outcomes",
    recordCount: 106,
    mappingSources: { "csf-2|nist-800-53": [{ value: "nist-olir-csf2-to-sp800-53", label: "NIST CSF 2.0" }], "nist-800-53|fips-200": [{ value: "x", label: "x" }] },
  });
  const compare = actions.filter((action) => action.kind === "compare");
  assert.equal(compare.length, 1);
  assert.equal((compare[0] as { target: string }).target, "nist-800-53");
  assert.ok(actions.some((action) => action.kind === "browse"));
  assert.ok(actions.some((action) => action.kind === "sources"));
  assert.equal(
    publicationNextActions({ trust, recordLabel: "Outcomes", recordCount: 0, mappingSources: {} }).some((action) => action.kind === "browse"),
    false,
  );
});

test("DISA libraries have per-benchmark releases, even on older snapshots stamped with the first release", () => {
  for (const id of ["disa-stig-library", "disa-srg-library", "disa-stig-srg-cci-references"]) {
    const trust = publicationTrustFor({ source: { ...base, id, version: "V9R1" } });
    assert.equal(trust.version.label, "By benchmark");
    assert.doesNotMatch(JSON.stringify(trust.version), /V9R1/);
  }
});

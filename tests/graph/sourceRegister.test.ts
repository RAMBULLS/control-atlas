import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadSourceRegistry } from "../../tools/validators/source-registry.mjs";

import { buildPublicationRegister, buildSupportingSourceInventory, buildSourceLayers, publicationReviewsForSource, sourceLayerCompleteness, sourceLayerEntityLabel, sourceLayerOptions } from "../../src/ui/lib/sourceRegister";
import { sourceIdentityPresentationFor } from "../../src/ui/lib/sourceIdentity";
import {
  formatSourceDate,
  sourceFieldAbsenceDisplayName,
  sourceFreshnessPresentation,
  sourceLifecycleDisplayName,
  sourcePublicationTitle,
  sourcePublisherDisplayName,
} from "../../src/ui/lib/sourcePresentation";

const catalogBootstrap = JSON.parse(
  readFileSync("data/generated/catalog-bootstrap.json", "utf8"),
);
const sources = JSON.parse(
  readFileSync("data/generated/sources.json", "utf8"),
);
const publicationIdentityIndex = JSON.parse(
  readFileSync("data/generated/publication-identity-index.json", "utf8"),
);
const catalogs = catalogBootstrap.catalog_bootstrap.catalogs;
const registry = JSON.parse(readFileSync("data/source-registry.json", "utf8"));
const rowIds = (rows: Array<{ id: string }>) => rows.map(row => row.id).sort();
const identities = registry.publications.filter((row: any) => row.metadata?.identity_kind === "publication");
const policies = identities.filter((row: any) => row.metadata?.authority_node_id);

test("source detail identity separates a specific name from shared family context", () => {
  assert.deepEqual(
    sourceIdentityPresentationFor({
      id: "cyber-mil-stig-downloads",
      name: "DISA STIG Downloads Landing Page",
      display_name: "DISA STIG",
    }),
    {
      primaryName: "DISA STIG Downloads Landing Page",
      familyName: "DISA STIG",
      stableId: "cyber-mil-stig-downloads",
    },
  );
  assert.deepEqual(
    sourceIdentityPresentationFor({
      id: "source-without-human-name",
      name: "source-without-human-name",
      display_name: "source-without-human-name",
    }),
    {
      primaryName: "Source detail",
      familyName: "",
      stableId: "source-without-human-name",
    },
  );
});

test("source presentation keeps official identity, freshness claims, and display labels consistent", () => {
  const source = {
    name: "DISA Public STIG Library",
    display_name: "DISA STIG",
    owner: "DoD",
    retrieved_at: "2026-08-13",
    lifecycle_status: "active",
  };
  assert.equal(sourcePublicationTitle(source, "Fallback"), "DISA Public STIG Library");
  assert.equal(sourcePublisherDisplayName(source.owner), "Department of Defense");
  assert.equal(sourceLifecycleDisplayName(source.lifecycle_status), "Active");
  assert.equal(sourceFieldAbsenceDisplayName("missing"), "Not recorded");
  assert.equal(sourceFieldAbsenceDisplayName("not_applicable", "Not versioned"), "Not versioned");
  assert.equal(formatSourceDate(source.retrieved_at), "Aug 13, 2026");
  assert.deepEqual(sourceFreshnessPresentation(source), {
    label: "Source retrieved",
    value: "Aug 13, 2026",
    dateTime: "2026-08-13",
    state: "retrieved",
  });
  assert.deepEqual(sourceFreshnessPresentation({}), {
    label: "Source freshness",
    value: "Not recorded",
    dateTime: "",
    state: "missing",
  });
});

test("source layers preserve truthful nullable fields and exact layer counts", () => {
  const layers = buildSourceLayers(sources.sources, catalogs);
  const admitted = [...registry.publications, ...registry.artifacts];
  const expected = {
    organization: admitted.filter(row => row.provenance_class === "control_atlas_derived" || row.source_role === "editorial"),
    publication: identities,
    connection: admitted.filter(row => row.source_role === "mapping" || row.metadata?.identity_kind === "mapping"),
  };
  const classified = new Set(rowIds(Object.values(expected).flat()));
  for (const name of ["organization", "publication", "connection"] as const) {
    assert.deepEqual(rowIds(layers[name]), rowIds(expected[name]), name);
  }
  assert.deepEqual(rowIds(layers.ingestion), rowIds(admitted.filter(row => !classified.has(row.id))));
  assert.deepEqual(rowIds(Object.values(layers).flat()), rowIds(admitted));

  const sp800171Mappings = layers.connection.find(
    (row) => row.id === "nist-800-171-oscal-mappings",
  );
  assert.ok(sp800171Mappings, "SP 800-171 OSCAL control references must be connection evidence");
  assert.equal(sp800171Mappings.displayTitle, "SP 800-171 Rev. 3 OSCAL Control References");
  assert.ok(
    !layers.ingestion.some((row) => row.id === "nist-800-171-oscal-mappings"),
    "SP 800-171 OSCAL control references must not remain supplemental ingestion material",
  );

  // Phase 2 (T2.1-T2.3): the publication layer must be exactly the set of
  // canonical identities, never an unclassified row that fell through to
  // the classifier's default. Every row in the publication layer must trace
  // back to a source whose registry metadata.identity_kind is literally
  // "publication" (source_role never applies to publications[] rows).
  const sourcesById = new Map<string, { id: string; metadata?: { identity_kind?: string } }>(sources.sources.map((source: any) => [source.id, source]));
  for (const row of layers.publication) {
    const source = sourcesById.get(row.id);
    assert.equal(
      source?.metadata?.identity_kind,
      "publication",
      `${row.id} appears in the publication layer without an explicit identity_kind: "publication"`,
    );
  }

  for (const row of Object.values(layers).flat()) {
    assert.ok(row.displayTitle, row.id);
    assert.notEqual(row.displayTitle, row.id, `${row.id} uses its stable ID as its title`);
    assert.ok(["recorded", "derived", "not_applicable", "missing"].includes(row.publisher.state));
    assert.notEqual(row.publisher.value, "Publisher not recorded");
    for (const field of [
      row.publisher,
      row.coverage,
      row.format,
      row.version,
      row.retrievedAt,
      row.verifiedAt,
      row.lifecycle,
      row.recordCount,
      row.relationshipCount,
    ]) {
      assert.ok(field.reason, `${row.id} field state has no reason`);
      assert.ok(
        !String(field.value || "").includes("Not recorded"),
        `${row.id} stores a presentation sentinel instead of a nullable field`,
      );
    }
  }
});

test("artifact publishers resolve from their parent publications without fabrication", () => {
  const layers = buildSourceLayers(sources.sources, catalogs);
  const derived = [...layers.connection, ...layers.ingestion].filter(
    (row) => row.publicationSourceId,
  );
  const linked = registry.artifacts.filter((row: any) =>
    row.publication_source_id && row.source_role !== "editorial" && row.provenance_class !== "control_atlas_derived");
  assert.deepEqual(derived.map(row => [row.id, row.publicationSourceId]).sort(),
    linked.map((row: any) => [row.id, row.publication_source_id]).sort());
  for (const id of ['artifact-cisa-cpg', 'artifact-nist-800-53a-procedure-pdf']) {
    assert.ok(derived.some(row => row.id === id), `${id} retains its admitted publication parent`);
  }
  assert.ok(derived.every((row) => row.publisher.value), "every parent-linked artifact resolves a publisher");
  assert.ok(derived.some((row) => row.publisher.state === "derived"));

  for (const [id, publicationSourceId] of [
    ["artifact-nist-csf-1.1", "nist-csf-1.1"],
    ["artifact-nist-critical-software", "nist-critical-software"],
    ...["low", "moderate", "high", "privacy"].map((level) => [
      `artifact-nist-800-53b-${level}-profile`, "nist-800-53b-baselines",
    ]),
  ]) {
    const artifact = derived.find((row) => row.id === id);
    assert.equal(artifact?.publicationSourceId, publicationSourceId, id);
    assert.equal(artifact?.publisher.value, "NIST", id);
  }

  const cci = layers.ingestion.find((row) => row.id === "artifact-disa-cci-list");
  assert.equal(cci?.publisher.value, "DISA");
  assert.equal(cci?.publisher.state, "derived");
  assert.equal(
    cci?.publisher.reason,
    "Taken from DISA CCI, the publication this belongs to.",
  );

  const sourcesById = new Map<string, { id: string; name?: string; display_name?: string; metadata?: { identity_kind?: string } }>(sources.sources.map((source) => [source.id, source]));
  for (const row of derived.filter((candidate) => candidate.publisher.state === "derived")) {
    const parent = sourcesById.get(row.publicationSourceId);
    assert.ok(parent, `${row.id} parent publication is unresolved`);
    assert.ok(
      row.publisher.reason.includes(parent.display_name || parent.name),
      `${row.id} does not name its human parent publication`,
    );
    assert.ok(
      !row.publisher.reason.includes(parent.id),
      `${row.id} exposes raw parent ID ${parent.id}`,
    );
  }

  const fallback = buildSourceLayers(
    [
      {
        id: "parent-publication-id",
        name: "parent-publication-id",
        display_name: "parent-publication-id",
        owner: "Example Publisher",
        source_role: "publication",
        lifecycle_status: "active",
      },
      {
        id: "child-artifact-id",
        name: "Example artifact",
        publication_source_id: "parent-publication-id",
        source_role: "primary_data",
        lifecycle_status: "active",
        metadata: { owner_resolution: "parent_publication" },
      },
    ],
    [],
  ).ingestion[0];
  assert.equal(fallback.publisher.value, "Example Publisher");
  assert.equal(fallback.publisher.state, "derived");
  assert.equal(
    fallback.publisher.reason,
    "Taken from the publication this belongs to.",
  );
  assert.ok(!fallback.publisher.reason.includes("parent-publication-id"));
});

test("a source held for review shows a blocked state and never the operational reason", () => {
  const layers = buildSourceLayers(
    [
      {
        id: "quarantined-source-id",
        name: "Quarantined Source",
        display_name: "Quarantined Source",
        owner: "Example Publisher",
        source_role: "primary_data",
        lifecycle_status: "active",
      },
    ],
    [],
    {},
    [{ id: "quarantined-source-id", reason: "Checksum could not be verified against the publisher release." }],
  ).ingestion[0];
  assert.equal(layers.lifecycle.state, "blocked");
  // This used to assert the registry's own reason reached the public field,
  // which is the leak docs/PAGE_CONTRACTS.md forbids: a reader learns nothing
  // useful from a checksum failure and it names our machinery. The public
  // sentence says only that the edition already added is what is shown.
  assert.doesNotMatch(layers.lifecycle.reason, /checksum|publisher release|newer|supersed/i);
  assert.match(layers.lifecycle.reason, /could not verify/i);
  assert.match(layers.lifecycle.reason, /edition Control Atlas last added/i);
  assert.equal(layers.lifecycle.value, null);
});

test("layer-specific fields distinguish missing values from non-applicable concepts", () => {
  const layers = buildSourceLayers(sources.sources, catalogs);
  const reference = layers.ingestion.find(
    (row) => row.id === "artifact-complianceascode-content",
  );
  assert.equal(reference?.format.state, "not_applicable");
  assert.equal(reference?.recordCount.state, "not_applicable");

  const mapping = layers.connection[0];
  assert.equal(mapping.recordCount.state, "recorded");
  assert.equal(mapping.relationshipCount.state, "recorded");
  assert.equal(mapping.coverage.state, "not_applicable");

  const authority = layers.publication.find(
    (row) => row.id === "authority-32-cfr-170",
  );
  assert.equal(authority?.coverage.state, "not_applicable");
});

test("source layer query and facets use resolved presentation values", () => {
  const nist = buildSourceLayers(sources.sources, catalogs, {
    query: "800-53",
    lifecycle: "active",
  }).publication;
  assert.ok(nist.length > 0);
  assert.ok(nist.every((row) => row.lifecycle.value === "active"));
  assert.equal(
    Object.values(buildSourceLayers(sources.sources, catalogs, { query: "not-a-source" })).flat().length,
    0,
  );

  const disaArtifacts = buildSourceLayers(sources.sources, catalogs, {
    publisher: "DISA",
  }).ingestion;
  assert.ok(disaArtifacts.length > 0);
  assert.ok(disaArtifacts.every((row) => row.publisher.value === "DISA"));
});

test("source filter options and entity labels are contextual to a layer", () => {
  const layers = buildSourceLayers(sources.sources, catalogs);
  const publicationOptions = sourceLayerOptions(layers.publication);
  const connectionOptions = sourceLayerOptions(layers.connection);
  assert.notDeepEqual(publicationOptions.publishers, connectionOptions.publishers);
  assert.ok(connectionOptions.publishers.includes("MITRE"));
  assert.equal(sourceLayerEntityLabel("publication", 1), "publication");
  assert.equal(sourceLayerEntityLabel("ingestion", 94), "source materials");
});

test("generated layer completeness accounts for every field state and fails required metadata gaps", () => {
  const layers = buildSourceLayers(sources.sources, catalogs);
  for (const rows of Object.values(layers)) {
    const completeness = sourceLayerCompleteness(rows);
    for (const counts of Object.values(completeness.fields)) {
      assert.equal(
        Object.values(counts).reduce((sum, count) => sum + count, 0),
        completeness.total,
      );
    }
    assert.equal(completeness.fields.publisher.missing, 0);
    assert.equal(completeness.fields.lifecycle.missing, 0);
  }
  assert.equal(
    sourceLayerCompleteness(layers.ingestion).fields.format.missing,
    0,
  );
});

test("all governed publication reviews resolve without replacing source check dates", () => {
  const reviewedCatalogs = catalogs.filter((catalog) => catalog.source_review);
  assert.deepEqual(rowIds(reviewedCatalogs), registry.catalog_source_bundles.map((bundle: any) => bundle.catalog_id).sort());

  for (const catalog of reviewedCatalogs) {
    const reviews = publicationReviewsForSource(
      catalog.source_id,
      sources.sources,
      catalogs,
    );
    const review = reviews.find((entry) => entry.catalogId === catalog.id);
    assert.ok(review, `${catalog.id} review does not resolve from its publication source`);
    assert.equal(review.reviewedAt, catalog.source_review.reviewed_at);
    assert.equal(
      review.upstreamCurrentnessReview,
      catalog.source_review.upstream_currentness_review,
    );
  }

  const iotSource = sources.sources.find(
    (source) =>
      source.id === "nist-iot-device-cybersecurity-requirement-catalogs",
  );
  assert.equal(iotSource?.last_checked ?? null, null);
  assert.deepEqual(
    publicationReviewsForSource(iotSource!.id, sources.sources, catalogs).map(
      (review) => ({
        catalogId: review.catalogId,
        reviewedAt: review.reviewedAt,
        currentness: review.upstreamCurrentnessReview,
      }),
    ),
    [
      {
        catalogId: "nist-iot-cybersecurity",
        reviewedAt: "2026-08-13",
        currentness: "current_as_checked",
      },
    ],
  );

  const checkedSources = structuredClone(sources.sources);
  const checkedSource = checkedSources.find(
    (source) => source.id === "nist-800-53",
  );
  assert.ok(checkedSource);
  const seededCheckDate = "2025-01-02";
  checkedSource.last_checked = seededCheckDate;
  assert.equal(
    publicationReviewsForSource(
      checkedSource.id,
      checkedSources,
      catalogs,
    )[0]?.reviewedAt,
    "2026-08-13",
  );
  assert.equal(checkedSource.last_checked, seededCheckDate);

  const childReviews = publicationReviewsForSource(
    "artifact-nist-iot-requirements-80053-mapping-draft",
    sources.sources,
    catalogs,
  );
  assert.ok(
    childReviews.some(
      (review) => review.catalogId === "nist-iot-cybersecurity",
    ),
  );

  assert.deepEqual(
    publicationReviewsForSource(
      "control-atlas-structure",
      sources.sources,
      catalogs,
    ),
    [],
  );

  assert.deepEqual(
    publicationReviewsForSource(
      "nist-800-53a-assessment-procedures",
      sources.sources,
      catalogs,
    ).map((review) => review.catalogId),
    ["nist-800-53", "nist-800-53a"],
  );
});

function assertRoleGroupedPublicationRows(publications: ReturnType<typeof buildPublicationRegister>) {
  // Every publication row must have non-empty displayTitle, publisher, and valid field states
  for (const pub of publications) {
    assert.ok(pub.displayTitle, `${pub.id} has no displayTitle`);
    assert.ok(pub.publisher.value, `${pub.id} has no publisher`);
    assert.ok(["recorded", "derived"].includes(pub.publisher.state));
    assert.ok(["recorded", "missing", "not_applicable"].includes(pub.version.state));
    assert.ok(["recorded", "derived", "missing"].includes(pub.verifiedAt.state));
    assert.ok(["recorded", "missing", "blocked"].includes(pub.lifecycle.state));
    assert.ok(pub.sourceMaterials, `${pub.id} missing sourceMaterials object`);
    assert.ok(Array.isArray(pub.sourceMaterials.primary));
    assert.ok(Array.isArray(pub.sourceMaterials.enrichment));
    assert.ok(Array.isArray(pub.sourceMaterials.reference));
    assert.ok(Array.isArray(pub.sourceMaterials.supplemental));
    assert.ok(Array.isArray(pub.connectionEvidence));
  }

  // DoD Zero Trust reference architecture has primary and supplemental materials + connection evidence
  const dodZt = publications.find(
    (pub) => pub.id === "dod-zt-reference-architecture-v2",
  );
  assert.ok(dodZt, "dod-zt-reference-architecture-v2 must exist in publication register");
  assert.equal(dodZt.publisher.value, "Department of Defense Chief Information Officer");
  assert.equal(dodZt.version.value, "2.0 (July 2022)");
  assert.ok(dodZt.sourceMaterials.primary.length > 0, "DoD ZT must have primary source materials");
  assert.ok(
    dodZt.sourceMaterials.primary.some(
      (m) => m.id === "artifact-dod-zt-reference-architecture-v2",
    ),
  );
  assert.ok(
    dodZt.sourceMaterials.enrichment.some(
      (m) => m.id === "artifact-dod-zt-strategy-placemats",
    ),
  );
  assert.ok(
    !dodZt.sourceMaterials.supplemental.some(
      (m) => m.id === "dod-zt-strategy-placemats",
    ),
    "a publication alias must not duplicate its canonical artifact",
  );
  assert.ok(
    dodZt.connectionEvidence.some(
      (e) => e.id === "artifact-dod-zt-overlays-2024",
    ),
  );

  // SP 800-53 Rev. 5 has primary catalog material and CSF supplemental crosswalk evidence
  const sp80053 = publications.find((pub) => pub.id === "nist-800-53");
  assert.ok(sp80053, "nist-800-53 must exist in publication register");
  assert.equal(sp80053.publisher.value, "NIST");
  assert.equal(sp80053.officialTitle, "NIST SP 800-53 Rev. 5");
  assert.equal(sp80053.version.value, "Revision 5, Release 5.2.0");
  const acceptedSource = sources.sources.find((source: { id: string }) => source.id === "nist-800-53");
  assert.ok(acceptedSource);
  assert.match(acceptedSource.last_checked, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(sp80053.verifiedAt.value, acceptedSource.last_checked);
  assert.ok(
    sp80053.sourceMaterials.primary.some((m) => m.id === "artifact-nist-800-53"),
  );
  assert.ok(
    sp80053.connectionEvidence.some(
      (e) => e.id === "artifact-nist-csf-53-supplemental" || e.id === "nist-csf-53-supplemental",
    ),
  );

  const cmmc = publications.find((pub) => pub.id === "dod-cmmc-rule");
  assert.equal(cmmc?.publisher.value, "Department of Defense");
}

test("canonical publication register builds exact publication rows with role-grouped source materials", () => {
  const publications = buildPublicationRegister(sources.sources, catalogs);
  assert.deepEqual(rowIds(publications), rowIds(identities));
  assert.ok(publications.some(row => row.id === 'cisa-cpg'), 'The admitted CISA goals have their own publication identity');
  assertRoleGroupedPublicationRows(publications);
});

test("publication register source-file memberships match the canonical identity index", () => {
  const publications = buildPublicationRegister(sources.sources, catalogs);
  const identitiesById = new Map(
    publicationIdentityIndex.identities.map((identity: any) => [identity.id, identity]),
  );

  for (const publication of publications) {
    const identity: any = identitiesById.get(publication.id);
    assert.ok(identity, `${publication.id} is missing from the publication identity index`);
    const canonicalFileIds = [
      ...identity.source_materials.primary,
      ...identity.source_materials.enrichment,
      ...identity.source_materials.other,
    ].sort();
    const inspectorFileItems = [
      ...publication.sourceMaterials.primary,
      ...publication.sourceMaterials.enrichment,
      ...publication.sourceMaterials.supplemental,
    ];
    const inspectorFileIds = inspectorFileItems.map((item) => item.id).sort();

    assert.deepEqual(
      inspectorFileIds,
      canonicalFileIds,
      `${publication.id} register and inspector source-file memberships differ`,
    );
    assert.equal(
      new Set(inspectorFileIds).size,
      inspectorFileIds.length,
      `${publication.id} renders a duplicate source-file identity`,
    );
    for (const item of inspectorFileItems) {
      assert.ok(item.displayTitle.trim(), `${publication.id} renders a source file without a title`);
      assert.ok(
        item.format.trim() || item.url.trim(),
        `${publication.id} renders source file ${item.id} without a format or locator`,
      );
    }
  }
});

test("publication register exposes truthful absence states for version and last checked", () => {
  const fixtureSources = structuredClone(sources.sources);
  const checkedSource = fixtureSources.find((source: { id: string }) => source.id === "nist-800-53");
  assert.ok(checkedSource);
  const seededCheckDate = "2026-09-14";
  checkedSource.last_checked = seededCheckDate;
  const publications = buildPublicationRegister(fixtureSources, catalogs);

  // A publication whose register records that the publisher states no version
  // reports that recorded reason, not a generic "missing" (#284).
  const dodRai = publications.find((pub) => pub.id === "dod-rai-toolkit");
  assert.ok(dodRai);
  assert.equal(dodRai.version.state, "not_applicable");
  assert.equal(dodRai.version.value, null);
  assert.equal(dodRai.version.reason, "The current publisher landing page and operational toolkit do not expose a release version.");
  assert.equal(dodRai.trust.version.state, "not_stated");

  // A publication with no recorded check date reports the retrieval date in the
  // "derived" state. Blank cells hid information the register actually holds,
  // and printing a retrieval date as a check date would overstate the evidence;
  // the distinct state is what lets the surface label which claim it is.
  const iot = publications.find(
    (pub) => pub.id === "nist-iot-device-cybersecurity-requirement-catalogs",
  );
  assert.ok(iot);
  const iotSourceRecord = sources.sources.find(
    (source: { id: string }) =>
      source.id === "nist-iot-device-cybersecurity-requirement-catalogs",
  ) as { last_checked?: string | null; retrieved_at?: string };
  assert.equal(iotSourceRecord.last_checked ?? null, null, "fixture has no check date");
  assert.equal(iot.verifiedAt.state, "derived");
  assert.equal(iot.verifiedAt.value, iotSourceRecord.retrieved_at);
  assert.match(iot.verifiedAt.reason, /No verification check is recorded/);

  // With neither date the register still reports honest absence.
  const withoutDates = buildPublicationRegister(
    sources.sources.map((source: { id: string }) =>
      source.id === "nist-iot-device-cybersecurity-requirement-catalogs"
        ? { ...source, last_checked: undefined, retrieved_at: undefined }
        : source,
    ),
    catalogs,
  );
  const iotBare = withoutDates.find(
    (pub) => pub.id === "nist-iot-device-cybersecurity-requirement-catalogs",
  );
  assert.ok(iotBare);
  assert.equal(iotBare.verifiedAt.state, "missing");
  assert.equal(iotBare.verifiedAt.value, null);
  assert.equal(iotBare.verifiedAt.reason, "Not checked.");

  // Checked publications report recorded state with exact date
  const sp80053 = publications.find((pub) => pub.id === "nist-800-53");
  assert.ok(sp80053);
  assert.equal(sp80053.verifiedAt.state, "recorded");
  assert.equal(sp80053.verifiedAt.value, seededCheckDate);
});

test("publication register search matches attached supplemental materials and mapping evidence", () => {
  // Querying for "placemats" matches DoD ZT because of the supplemental artifact
  const placematsResults = buildPublicationRegister(sources.sources, catalogs, {
    query: "placemats",
  });
  assert.equal(placematsResults.length, 1);
  assert.equal(placematsResults[0].id, "dod-zt-reference-architecture-v2");

  // Querying for "crosswalk" matches publications with crosswalk mapping evidence
  const crosswalkResults = buildPublicationRegister(sources.sources, catalogs, {
    query: "crosswalk",
  });
  assert.ok(crosswalkResults.length >= 2);
  assert.ok(crosswalkResults.some((p) => p.id === "nist-csf-2"));
});


test("canonical and supporting inventories cover every source without promoting aliases or files", () => {
  const canonical = buildPublicationRegister(sources.sources, catalogs);
  const supporting = buildSupportingSourceInventory(sources.sources, catalogs);
  const canonicalIds = new Set(canonical.map((row) => row.id));
  assert.deepEqual(rowIds(canonical), rowIds(publicationIdentityIndex.identities));
  assert.deepEqual(rowIds(canonical), rowIds(identities));
  assert.deepEqual(rowIds(canonical.filter(row => row.kind === "policy")), rowIds(policies));
  assert.ok(supporting.every((row) => !canonicalIds.has(row.id)));
  assert.deepEqual(
    [...new Set([...canonical, ...supporting].map((row) => row.id))].sort(),
    sources.sources.map((source: any) => source.id).sort(),
  );
  const reference = supporting.find((row) => row.id === "cyber-mil-stig-downloads");
  assert.ok(reference);
  assert.ok(buildSupportingSourceInventory(sources.sources, catalogs, { query: reference.id })
    .some((row) => row.id === reference.id));
  const filtered = buildSupportingSourceInventory(sources.sources, catalogs, {
    publisher: reference.publisher.value || undefined,
  });
  assert.ok(filtered.every((row) => row.publisher.value === reference.publisher.value));
});

test("a genuinely absent source never receives an invented active status or check date", () => {
  const identity = publicationIdentityIndex.identities.find((entry: any) => !entry.id.startsWith("authority-"));
  const remaining = sources.sources.filter((source: any) => source.id !== identity.id);
  const absent = buildPublicationRegister(remaining, catalogs).find((row) => row.id === identity.id)!;
  assert.equal(absent.lifecycle.state, "missing");
  assert.equal(absent.lifecycle.value, null);
  assert.equal(absent.trust.lifecycle.label, "Not recorded");
  assert.equal(absent.verifiedAt.state, "missing");
  assert.equal(absent.verifiedAt.value, null);
  assert.equal(absent.trust.freshness.state, "unrecorded");
  const retired = sources.sources.find((source: any) => source.id === "fedramp-rev5"
    && publicationIdentityIndex.identities.some((entry: any) => entry.id === source.id));
  assert.ok(retired, "the fixture includes the historical FedRAMP canonical source");
  assert.equal(buildPublicationRegister(sources.sources, catalogs).find((row) => row.id === retired.id)?.trust.lifecycle.value, "historical");
});

test("supporting files join registry identity and URL without verification or duplicate publication claims",()=>{
 const artifacts=JSON.parse(readFileSync('data/official-artifact-registry.json','utf8')).artifacts;
 const rows=buildSupportingSourceInventory(sources.sources,catalogs,{},artifacts);
 const missingIds=['fedramp-schema-advisor-information-2026-06-24','fedramp-schema-assessor-information-2026-06-24','fedramp-schema-common-definitions-2026-06-24','fedramp-schema-historical-ver-activity-2026-06-24','fedramp-schema-incident-report-2026-06-24','fedramp-schema-significant-change-notification-2026-06-24','fedramp-legacy-assets-2026-transition','fedramp-legacy-cryptographic-modules','dcsa-access-authorization-2020','dcsa-privileged-access-authorization-2020','dcsa-upgrade-downgrade-record-2020','dcsa-mobility-system-plan-2020'];
 for(const id of missingIds){
  const row=rows.find(entry=>entry.registryArtifact?.ids.includes(id));
  const input=artifacts.find((entry:any)=>entry.artifact_id===id);
  assert.ok(row,id); assert.equal(row!.artifactLink,input.download_url);
  assert.equal(row!.publisher.value,input.publisher); assert.equal(row!.verifiedAt.value,null);
  assert.equal(row!.retrievedAt.value,input.retrieved_on); assert.deepEqual(row!.registryArtifact!.limitations,input.limitations);
 }
 assert.ok(!rows.some(row=>row.registryArtifact?.ids.includes('fedramp-2026-consolidated-rules-json')));
 const sample=artifacts.find((entry:any)=>entry.artifact_id==='dcsa-mobility-system-plan-2020');
 const duplicate=buildSupportingSourceInventory([],[],{},[sample,{...sample,artifact_id:'same-file-alias'}]);
 assert.equal(duplicate.length,1); assert.deepEqual(duplicate[0].registryArtifact?.ids,[sample.artifact_id,'same-file-alias']);
 assert.equal(buildSupportingSourceInventory([],[],{query:'not-a-match'},[sample]).length,0);
 assert.equal(buildSupportingSourceInventory([],[],{},[{...sample,download_url:'javascript:alert(1)'}]).length,0);
});

test("deduplicated source files retain searchable alias identities and titles",()=>{
 const artifacts=JSON.parse(readFileSync('data/official-artifact-registry.json','utf8')).artifacts;
 for(const id of ['disa-stig-viewer-csv-contract-v1r7','disa-stig-viewer-cklb-emass-guidance-v1r7']){
  const artifact=artifacts.find((entry:any)=>entry.artifact_id===id); assert.ok(artifact,id);
  for(const query of [id,artifact.title]){
   const rows=buildSupportingSourceInventory([],[],{query},artifacts);
   const match=rows.filter(row=>row.registryArtifact?.ids.includes(id));
   assert.equal(match.length,1,query);
   assert.ok(match[0].registryArtifact!.aliasTitles.includes(artifact.title));
   assert.equal(match[0].officialLink,artifact.download_url || artifact.landing_url);
  }
 }
});


test("reference architecture exposes its own historical overlay archival action with exact provenance", () => {
  const registry = JSON.parse(readFileSync("data/source-registry.json", "utf8"));
  const loaded = loadSourceRegistry(registry);
  const rows = buildPublicationRegister(loaded.sources, catalogs);
  const parent = rows.find(row => row.id === "dod-zt-reference-architecture-v2")!;
  assert.ok(parent);
  const item = [...parent.sourceMaterials.primary, ...parent.sourceMaterials.enrichment,
    ...parent.sourceMaterials.supplemental, ...parent.sourceMaterials.reference, ...parent.connectionEvidence]
    .find(item => item.id === "dod-zt-overlays-2024" || item.id === "artifact-dod-zt-overlays-2024")!;
  assert.ok(item, "the actual parent projection must retain the historical file");
  const artifact = registry.artifacts.find((row: any) => row.id === "artifact-dod-zt-overlays-2024");
  assert.equal(item.url, "");
  assert.equal(item.originalUnavailable, true);
  assert.equal(item.archivalUrl, artifact.metadata.source_recovery.archival_corroboration.url);
  assert.notEqual(item.archivalUrl, parent.officialLink);
  const missing = structuredClone(registry);
  for (const entry of [...missing.publications, ...missing.artifacts, ...missing.sources]) {
    if (entry.id === "dod-zt-overlays-2024" || entry.id === "artifact-dod-zt-overlays-2024") delete entry.metadata?.source_recovery;
  }
  const unavailableParent = buildPublicationRegister(loadSourceRegistry(missing).sources, catalogs)
    .find(row => row.id === parent.id)!;
  const unavailableItem = [...unavailableParent.sourceMaterials.primary, ...unavailableParent.sourceMaterials.enrichment,
    ...unavailableParent.sourceMaterials.supplemental, ...unavailableParent.sourceMaterials.reference, ...unavailableParent.connectionEvidence]
    .find(entry => entry.id === item.id)!;
  assert.equal(unavailableItem.archivalUrl, undefined, "missing provenance cannot invent an archival action");
});


test("DCSA source register distinguishes current access information from retained historical examples", () => {
  const artifacts = JSON.parse(readFileSync("data/official-artifact-registry.json", "utf8")).artifacts;
  const rows = buildSupportingSourceInventory([], [], {}, artifacts);
  const current = rows.find((row) => row.registryArtifact?.ids.includes("dcsa-daag-access"))!;
  assert.ok(current);
  assert.equal(current.officialLink, "https://www.dcsa.mil/Industrial-Security/NISP-Cybersecurity-Office-NCSO/");
  assert.equal(current.artifactLink, "");
  assert.equal(current.verifiedAt.value, null);
  const previous = rows.filter((row) => row.registryArtifact?.ids.some((id) => id.startsWith("dcsa-") && id !== "dcsa-daag-access"));
  assert.equal(previous.length, 8);
  assert.ok(previous.every((row) => row.lifecycle.value === "historical"));
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { reconcilesCandidate } from "../scripts/lib/resource-profiles.mjs";
import { check } from "../scripts/check-commons-health.mjs";

import { searchDirectoryResources } from "../src/ui/lib/resourcesDirectory.mjs";

const dataset = JSON.parse(readFileSync("data/commons-resource-dataset.json", "utf8"));
const manifest = JSON.parse(readFileSync("data/commons-candidate-manifest.json", "utf8"));
const disposition = JSON.parse(readFileSync("data/resource-ecosystem-disposition.json", "utf8"));
const health = JSON.parse(readFileSync("data/commons-health-report.json", "utf8"));
const byId = new Map(dataset.resources.map((resource) => [resource.id, resource]));
const expectedCollections = [
  "dod-cybersecurity-portals",
  "reciprocity-authorization-reuse",
  "implementation-assessment-tools",
  "product-assurance-approved-products",
  "cloud-devsecops-software-factories",
  "cmmc-defense-industrial-base",
  "cyber-workforce-training",
  "practitioner-communities",
  "vulnerability-management-prioritization",
  "detection-soc",
  "threat-intelligence-investigation",
  "dfir-threat-hunting",
  "stig-configuration-automation",
  "network-security-analysis",
  "devsecops-supply-chain",
  "identity-access-security",
  "disa-services-capabilities",
];

test("required collections are populated and mutually resolvable", () => {
  assert.deepEqual(dataset.collections.map((collection) => collection.id), expectedCollections);
  for (const collection of dataset.collections) {
    assert.ok(collection.resourceIds.length >= 4, `${collection.id} has useful coverage`);
    for (const id of collection.resourceIds) {
      assert.ok(byId.has(id), `${collection.id} resolves ${id}`);
      assert.ok(byId.get(id).featuredCollections.includes(collection.id), `${id} links back to ${collection.id}`);
    }
  }
});

test("every card has identity and review metadata while optional editorial claims stay optional", () => {
  const wordCount = (value) => value ? value.trim().split(/\s+/).length : 0;
  for (const resource of dataset.resources) {
    if (resource.cardPurpose) assert.ok(resource.cardPurpose.length >= 20, `${resource.id} card purpose`);
    assert.ok(resource.publisherType, `${resource.id} publisher type`);
    if (resource.officialStatus) assert.equal(typeof resource.officialStatus, "string", `${resource.id} optional official status`);
    assert.ok(resource.brandKey, `${resource.id} brand key`);
    assert.ok(resource.sourceEvidence, `${resource.id} source evidence`);
    assert.ok(resource.verificationMethod, `${resource.id} verification method`);
    assert.match(resource.lastCheckedAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(resource.lastCheckedAt <= dataset.lastUpdated, `${resource.id} review date is not in the future`);
    assert.ok(Array.isArray(resource.technologyScopes));
    assert.ok(Array.isArray(resource.searchAliases));
    assert.ok(Array.isArray(resource.featuredCollections));
    assert.ok(wordCount(resource.summary) <= 25, `${resource.id} summary exceeds 25 words`);
    assert.ok(wordCount(resource.whyIncluded) <= 35, `${resource.id} why listed exceeds 35 words`);
    if (resource.cardPurpose) assert.ok(wordCount(resource.cardPurpose) <= 18, `${resource.id} card purpose exceeds 18 words`);

    const hostname = new URL(resource.canonicalUrl).hostname;
    assert.doesNotMatch(hostname, /(^|\.)(example\.(com|org|net)|invalid|localhost)$/i, `${resource.id} uses a non-canonical test domain`);
  }
});

test("parent and child ecosystem relationships resolve without becoming publication duplicates", () => {
  for (const resource of dataset.resources) {
    if (resource.parentEcosystemId) assert.ok(byId.has(resource.parentEcosystemId), `${resource.id} parent resolves`);
    for (const childId of resource.childResourceIds) assert.ok(byId.has(childId), `${resource.id} child resolves`);
  }
  assert.equal(byId.get("directory-common-criteria-products").parentEcosystemId, "ecosystem-common-criteria");
  assert.equal(byId.get("tool-platform-one-ironbank").parentEcosystemId, "ecosystem-platform-one");
  assert.equal(byId.get("portal-disa-servicenow").parentEcosystemId, "portal-disa-connect");
  assert.equal(byId.get("portal-disa-servicenow").accessType, undefined);
  assert.match(byId.get("portal-disa-servicenow").publicAccessNotes, /NIPRNet or NIPRNet VPN/);
});

test("aliases find current resources and removed publications stay out of Resources", () => {
  assert.equal(searchDirectoryResources(dataset.resources, "Repo One")[0]?.id, "tool-platform-one-ironbank");
  assert.ok(searchDirectoryResources(dataset.resources, "8140").some((resource) => resource.id === "official-dod-8140-matrix"));
  assert.ok(searchDirectoryResources(dataset.resources, "FedVTE").some((resource) => resource.id === "training-cisa-learning"));
  for (const removed of ["official-dodi-8510-01", "official-nist-sp800-171a", "official-cisa-cpgs", "official-eo-14028"]) {
    assert.equal(byId.has(removed), false, `${removed} remains Library-owned`);
  }
});

test("communities carry one exact safety warning and rejected candidates remain auditable", () => {
  const warning = "Do not post CUI, credentials, system details, assessment evidence, or other non-public organizational information.";
  for (const resource of dataset.resources.filter((entry) => entry.resourceType === "community_forum")) {
    assert.equal(resource.warnings.filter((entry) => entry === warning).length, 1, `${resource.id} warning exactly once`);
  }
  assert.equal(manifest.acceptedCount, dataset.resources.length);
  assert.equal(disposition.candidates.length, manifest.totalEvaluated);
  assert.ok(manifest.acceptedCandidates.some((candidate) => /Tenable Audit Files/.test(candidate.candidateName)));
  assert.ok(manifest.acceptedCandidates.some((candidate) => candidate.candidateName === "Tenable Connect"));
  assert.ok(manifest.rejectedCandidates.some((candidate) => candidate.candidateName === "Evaluate-STIG"));
  assert.ok(manifest.acceptedCandidates.some((candidate) => candidate.candidateName === "Microsoft StigRepo" && candidate.lane === "legacy"));
  assert.ok(manifest.rejectedCandidates.some((candidate) => /Platform One Party Bus/.test(candidate.candidateName)));
});

test("protected destinations remain explicit expected-access checks", () => {
  const disaServiceNow = health.results.find((result) => result.id === "portal-disa-servicenow");
  assert.equal(disaServiceNow?.outcome, "manual_expected_access");
  assert.equal(disaServiceNow?.ok, true);
  assert.match(disaServiceNow?.note ?? "", /NIPRNet or NIPRNet VPN/);
});

test("normalized restricted records retain their access boundary without a network request", async () => {
  const resource = byId.get("portal-disa-servicenow");
  assert.equal(resource.accessType, undefined);
  const result = await check(resource, () => { throw new Error("Restricted destination was probed"); });
  assert.equal(result.outcome, "manual_expected_access");
  assert.equal(result.status, null);
  assert.equal(result.note, resource.publicAccessNotes);
});

test("public destinations and unsupported restriction claims still report network failures", async () => {
  for (const overrides of [
    { verificationMethod: "automated" },
    { publicAccessNotes: undefined },
  ]) {
    let calls = 0;
    const result = await check({ ...byId.get("portal-disa-servicenow"), ...overrides }, async () => {
      calls += 1;
      throw new Error("Network unavailable");
    });
    assert.equal(calls, 1);
    assert.equal(result.outcome, "network_error");
    assert.equal(result.ok, false);
  }
});


test('confirmed resource moves and authentication notes survive the authoritative directory', () => {
  const directory = JSON.parse(readFileSync('data/commons-resource-dataset.json', 'utf8'));
  const byId = new Map(directory.resources.map(resource => [resource.id, resource]));
  const expected = {
    'tool-disa-scap-compliance-checker': 'https://www.cyber.mil/stigs/SCAP',
    'official-dod-8140-matrix': 'https://www.cyberworkforce.mil/DoD-8140/Document-Library/',
    'reference-gtfobins': 'https://gtfobins.org/',
    'tool-security-onion': 'https://securityonionsolutions.com/',
    'training-cisa-learning': 'https://niccs.cisa.gov/training/cisa-learning',
    'community-f5-devcentral': 'https://community.f5.com/c/forums/12',
  };
  for (const [id, url] of Object.entries(expected)) assert.equal(byId.get(id).canonicalUrl, url, id);
  assert.match(byId.get('portal-cis-workbench').publicAccessNotes, /CIS account and sign-in/);
  assert.match(byId.get('portal-dod-policy-guidance').publicAccessNotes, /Authorized DoD access and CAC/);
  assert.equal(byId.get('tool-platform-one-ironbank').summary, 'DoD repository of hardened container images and supporting security evidence.');
  assert.doesNotMatch(byId.get('tool-platform-one-ironbank').summary, /accredited|authorized for deployment/);
});


test("reviewed project and template destinations preserve distinct identities and historical scope", () => {
  assert.equal(byId.get("tool-compliance-trestle").canonicalUrl, "https://github.com/oscal-compass/compliance-trestle");
  assert.equal(byId.get("tool-compliance-trestle").publisher, "OSCAL Compass");
  assert.equal(byId.get("ecosystem-attack-workbench").canonicalUrl, "https://github.com/mitre-attack/attack-workbench-frontend");
  assert.equal(byId.get("tool-mitre-caldera").canonicalUrl, "https://incubator.apache.org/projects/caldera");
  assert.equal(byId.get("tool-mitre-caldera").publisher, "Apache Software Foundation");
  for (const [id, url] of [
    ["tool-openscap", "https://github.com/OpenSCAP/openscap"],
    ["tool-openscap-workbench", "https://github.com/OpenSCAP/scap-workbench"],
  ]) {
    const resource = byId.get(id);
    assert.equal(resource.repositoryUrl, url);
    assert.equal(resource.sourceEvidence, url);
    assert.equal(resource.repositoryEvidence.repositoryApiUrl, url.replace("github.com/", "api.github.com/repos/"));
    assert.equal(resource.repositoryEvidence.commitUrl, `${url}/commit/${resource.repositoryEvidence.commitSha}`);
  }
  for (const resource of dataset.resources) {
    const repo = resource.repositoryEvidence;
    if (repo?.repositoryScope !== "repository") continue;
    const archived = repo.facts.archived;
    assert.equal(typeof archived, "boolean", resource.id);
    assert.equal(resource.lifecycle.status === "archived", archived, resource.id);
    assert.equal(resource.maintenanceStatus === "archived", archived, resource.id);
    if (!archived) continue;
    assert.equal(resource.resourceLane, "legacy", resource.id);
    assert.ok(resource.warnings.some(w => /archived/i.test(w)), resource.id);
    const notice = dataset.evidenceCatalog.find(entry => entry.id === resource.lifecycle.evidenceRefs[0]);
    assert.equal(notice.sourceUrl, repo.repositoryApiUrl, resource.id);
    assert.equal(notice.retrievedAt, repo.capturedAt, resource.id);
    assert.equal(notice.locator, "archived", resource.id);
  }
  const masonry = byId.get("legacy-opencontrol-compliance-masonry");
  assert.equal(masonry.resourceLane, "legacy");
  assert.equal(masonry.lifecycle.status, masonry.repositoryEvidence.facts.archived ? "archived" : "historical");
  assert.equal(masonry.lifecycle.replacedBy, undefined);
  assert.match(byId.get("directory-dodin-apl").summary, /ended September 30, 2025/);
  assert.equal(byId.get("legacy-diacap-transition").canonicalUrl, "https://www.cyber.mil/stigs/faqs/");
  assert.match(byId.get("legacy-diacap-transition").summary, /NIPR only/);
  const artifacts = JSON.parse(readFileSync("data/official-artifact-registry.json", "utf8")).artifacts;
  for (const [resourceId, artifactId] of [["template-fedramp-ssp-rev5", "fedramp-legacy-ssp"], ["template-fedramp-poam-rev5", "fedramp-legacy-poam"]]) {
    const resource = byId.get(resourceId);
    const artifact = artifacts.find(item => item.artifact_id === artifactId);
    assert.ok(artifact, artifactId);
    assert.equal(resource.lifecycle.status, "historical", resourceId);
    assert.ok(resource.lifecycle.evidenceRefs.length, resourceId);
    assert.equal(resource.claimEvidence.some(claim => claim.fieldPath === "/officialStatus"), false, resourceId);
    assert.equal(resource.canonicalUrl, artifact.download_url);
    assert.ok(resource.canonicalUrl.includes("/legacy/assets/"));
  }
});

test("directory status comes from the reviewed lifecycle, never a second generic current label", () => {
  for (const resource of dataset.resources) {
    assert.notEqual(resource.officialStatus?.trim().toLowerCase(), "current", resource.id);
  }
});

test("automatic archival needs the same admitted entry and its own dated publisher evidence", () => {
  const evidence = new Map(dataset.evidenceCatalog.map(row => [row.id, row]));
  const candidates = new Map(manifest.acceptedCandidates.map(row => [row.url, row]));
  for (const resource of dataset.resources) {
    assert.ok(reconcilesCandidate(resource, candidates.get(resource.canonicalUrl), evidence), resource.id);
  }
  const repo = "https://github.com/example/tool";
  const sourceUrl = "https://api.github.com/repos/example/tool";
  const candidate = { status: "accepted", candidateName: "Prior name", url: repo, lane: "open_source" };
  const entry = { name: "Current name", searchAliases: [candidate.candidateName], canonicalUrl: repo, repositoryUrl: repo,
    resourceLane: "legacy", maintenanceStatus: "archived",
    lifecycle: { status: "archived", evidenceRefs: ["notice"] },
    repositoryEvidence: { repositoryScope: "repository", repositoryApiUrl: sourceUrl, capturedAt: "2026-11-01", facts: { archived: true } } };
  const observed = new Map([["notice", { sourceUrl, locator: "archived", retrievedAt: "2026-11-01" }]]);
  assert.ok(reconcilesCandidate(entry, candidate, observed));
  for (const patch of [{ searchAliases: [] }, { repositoryUrl: repo + "-other" }, { canonicalUrl: repo + "-other" },
    { resourceLane: "open_source" }, { lifecycle: { status: "archived", evidenceRefs: [] } }]) {
    assert.equal(reconcilesCandidate({ ...entry, ...patch }, candidate, observed), false);
  }
  assert.equal(reconcilesCandidate(entry, candidate, new Map()), false);
  observed.get("notice").retrievedAt = "2026-10-01";
  assert.equal(reconcilesCandidate(entry, candidate, observed), false);
  entry.repositoryEvidence.facts.archived = false;
  assert.equal(reconcilesCandidate(entry, candidate, observed), false);
});

// Archive state belongs to a repository. A commit date, an unarchived flag and
// activity in an organization's profile do not attest current tool support.
export const ARCHIVE_WARNING = "This repository is archived. Do not rely on it for current fixes or compliance updates.";

function repositoryArchived(resource) {
  const repo = resource.repositoryEvidence;
  return repo?.repositoryScope === "repository" && repo.facts?.archived === true;
}

// The admitted URL and either the original name or a retained search alias
// identify the candidate. Only evidence for this exact repository can move
// an entry out of its reviewed lane when the publisher archives the project.
export function reconcilesCandidate(resource, candidate, evidenceById) {
  if (!candidate || candidate.status !== "accepted" || candidate.url !== resource.canonicalUrl) return false;
  if (candidate.candidateName !== resource.name && !resource.searchAliases?.includes(candidate.candidateName)) return false;
  if (!repositoryArchived(resource)) return candidate.lane === resource.resourceLane;
  const repo = resource.repositoryEvidence;
  const path = /^https:\/\/github\.com\/([^/]+\/[^/]+)$/.exec(resource.repositoryUrl)?.[1];
  if (!path || repo.repositoryApiUrl !== `https://api.github.com/repos/${path}` || !repo.capturedAt) return false;
  return resource.resourceLane === "legacy" && resource.lifecycle?.status === "archived"
    && resource.maintenanceStatus === "archived" && resource.lifecycle.evidenceRefs?.some(id => {
      const evidence = evidenceById.get(id);
      return evidence?.locator === "archived" && evidence.sourceUrl === repo.repositoryApiUrl
        && evidence.retrievedAt === repo.capturedAt;
    });
}

export function applyRepositoryActivity(resource) {
  const evidence = resource.repositoryEvidence;
  const facts = evidence?.facts;
  if (!facts) return false;
  const archived = repositoryArchived(resource);
  if (archived) resource.maintenanceStatus = "archived";
  else if (["active", "archived"].includes(resource.maintenanceStatus)) delete resource.maintenanceStatus;
  if (resource.toolProfile) {
    if (archived || facts.lastPushedAt) {
      resource.toolProfile.maintenance = {
        status: archived ? "archived" : "repository_activity",
        text: archived ? "The repository is archived." : `Latest repository push: ${facts.lastPushedAt}.`,
        sourceUrl: evidence.repositoryApiUrl,
      };
    } else delete resource.toolProfile.maintenance;
  }
  return archived;
}

export const genericAbsence = /(?:not documented|not stated|not available|no additional limitations|didn't state)/i;

export function normalized(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

// Store and fingerprint the same optional fields as the published dataset.
// A missing screenshot or undocumented compatibility field must stay absent.
export function normalizeResourceProfile(resource) {
  if (resource.overview && normalized(resource.overview.text) === normalized(resource.summary)) delete resource.overview;
  if (resource.presentationProfile?.whatItDoes
    && normalized(resource.presentationProfile.whatItDoes.text) === normalized(resource.summary)) {
    delete resource.presentationProfile.whatItDoes;
  }
  for (const key of ["whoItIsFor", "limitations"]) {
    if (resource.presentationProfile?.[key]?.status !== "documented"
      || genericAbsence.test(resource.presentationProfile?.[key]?.text || "")) {
      delete resource.presentationProfile?.[key];
    }
  }
  if (resource.toolProfile) {
    for (const key of ["inputs", "outputs", "formats", "integrations", "installation", "usage", "license"]) {
      if (resource.toolProfile[key]?.status !== "documented"
        || genericAbsence.test(resource.toolProfile[key]?.text || "")) {
        delete resource.toolProfile[key];
      }
    }
    if (genericAbsence.test(resource.toolProfile.maintenance?.text || "")) delete resource.toolProfile.maintenance;
  }
  if (resource.compatibility?.status !== "documented") delete resource.compatibility;
  if (resource.media?.status !== "available") delete resource.media;
  if (resource.toolProfile?.release?.status !== "published") delete resource.toolProfile?.release;
}

const TYPE_LABELS = Object.freeze({
  catalog: "Catalog",
  community_forum: "Community or forum",
  dataset: "Dataset",
  documentation: "Documentation",
  historical_reference: "Historical reference",
  instruction: "Guidance",
  marketplace: "Marketplace",
  matrix: "Matrix",
  policy: "Policy",
  portal: "Portal",
  repository: "Source-code repository",
  restricted_service: "Restricted service",
  service: "Service",
  specification: "Specification",
  template: "Template",
  tool: "Tool",
  training: "Training",
});

const ACCESS_LABELS = Object.freeze({
  public: "Public",
  free_account: "Free account required",
  commercial_account: "Commercial account required",
  commercial_account_required: "Commercial account required",
  customer_only: "Commercial account required",
  paid: "Commercial account required",
  cac: "CAC required",
  cac_or_piv: "CAC required",
  cac_required: "CAC required",
  dod_network: "DoD network required",
  dod_network_required: "DoD network required",
  invitation: "Invitation required",
  invitation_required: "Invitation required",
  membership: "Access varies",
  restricted: "Access varies",
  varies: "Access varies",
  unknown: "Access varies",
  access_varies: "Access varies",
});

const FIELD_LABELS = Object.freeze({
  active: "Active",
  archived: "Archived",
  community: "Community",
  commercial: "Commercial",
  general_it: "General IT",
  manual_restricted: "Manual restricted review",
  manual_review: "Manual review",
  no_cost: "No cost",
  official_repository: "Official repository",
  open_source: "Open source",
  public_url: "Public URL",
});

const APPROVED_ACRONYMS = Object.freeze({
  "3pao": "3PAO",
  api: "API",
  ciso: "CISO",
  cmmc: "CMMC",
  cui: "CUI",
  disa: "DISA",
  disn: "DISN",
  devsecops: "DevSecOps",
  dod: "DoD",
  fedramp: "FedRAMP",
  hr: "HR",
  inspec: "InSpec",
  isso: "ISSO",
  issm: "ISSM",
  it: "IT",
  oscal: "OSCAL",
  pmo: "PMO",
  sca: "SCA",
  scap: "SCAP",
  siem: "SIEM",
  soc: "SOC",
  stig: "STIG",
  url: "URL",
});

function normalizedText(value) {
  return String(value || "").trim().toLowerCase();
}

export function resourceTypeLabel(resourceType) {
  const normalized = normalizedText(resourceType);
  if (TYPE_LABELS[normalized]) return TYPE_LABELS[normalized];
  if (!normalized) return "Resource";
  return normalized
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => `${part[0].toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

export function resourceOriginLabel(resourceLane) {
  return {
    official: "Official publisher",
    open_source: "Open-source project",
    practitioner: "Practitioner resource",
    commercial: "Vendor resource",
    legacy: "Historical resource",
  }[resourceLane] || "Resource";
}

export function resourceAccessLabel(resource) {
  const accessType = normalizedText(resource?.accessType);
  if (!accessType) return "";
  if (
    accessType === "public" &&
    (resource?.accountRequired === true || resource?.authenticationRequired === true)
  ) {
    return "Access varies";
  }
  return ACCESS_LABELS[accessType] || "";
}

export function resourceFieldLabel(value) {
  const normalized = normalizedText(value);
  if (!normalized) return "";
  if (FIELD_LABELS[normalized]) return FIELD_LABELS[normalized];
  return normalized
    .split(/([ _-]+)/)
    .filter(Boolean)
    .map((part) => {
      if (/^[ _-]+$/.test(part)) return part.includes("-") ? "-" : " ";
      return APPROVED_ACRONYMS[part] || `${part[0].toUpperCase()}${part.slice(1)}`;
    })
    .join("")
    .replaceAll(/\s+/g, " ");
}

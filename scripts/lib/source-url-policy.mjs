// Audited publisher hosts from ingestion literals and source-registry.json.
// Exact hosts only: a redirect does not grant authority to another destination.
const PUBLISHER_HOSTS = new Set([
  'airc.nist.gov', 'csrc.nist.gov', 'nvlpubs.nist.gov', 'pages.nist.gov', 'www.nist.gov',
  'd3fend.mitre.org', 'dl.dod.cyber.mil', 'public.cyber.mil', 'www.cyber.mil',
  'dodcio.defense.gov', 'download.microsoft.com', 'www.archives.gov', 'www.fedramp.gov',
  'www.ai.mil', 'www.ecfr.gov', 'www.esd.whs.mil', 'www.federalregister.gov',
  'www.govinfo.gov', 'www.acquisition.gov', 'uscode.house.gov',
  'whitehouse.gov', 'www.whitehouse.gov',
]);

// Publisher-maintained repositories identified in committed Commons canonical
// repository URLs and fetcher literals. This static list deliberately does not
// read refreshed data or admit arbitrary repositories under these owners.
const PUBLISHER_REPOSITORIES = new Set([
  'ansible-lockdown/.github', 'oscal-compass/compliance-trestle', 'apache/caldera',
  'anchore/grype', 'anchore/syft', 'aquasecurity/kube-bench', 'aquasecurity/trivy',
  'bridgecrewio/checkov', 'checkmarx/kics', 'cisagov/cset', 'cisagov/decider',
  'cisagov/malcolm', 'cisagov/scubagear', 'cisagov/vulnrichment', 'cisofy/lynis',
  'cloud-custodian/cloud-custodian', 'complianceascode/content', 'cyberark/community',
  'cyclonedx/cyclonedx-cli', 'dependencytrack/dependency-track', 'elastic/detection-rules',
  'falcosecurity/falco', 'gchq/cyberchef', 'gitleaks/gitleaks', 'google/osv-scanner',
  'gsa/oscal-ssp-to-word', 'ibm/compliance-trestle', 'kubescape/kubescape',
  'maester365/maester', 'microsoft/powerstig', 'microsoft/stigrepo',
  'microsoft365dsc/microsoft365dsc', 'misp/misp', 'mitre-attack/attack-navigator',
  'mitre-attack/attack-workbench-frontend', 'mitre/caldera', 'mitre/emass_client', 'mitre/heimdall2', 'mitre/saf', 'mitre/vulcan',
  'nccgroup/scoutsuite', 'nswc-crane/c-pat', 'nuwcdivnpt/stig-manager',
  'open-policy-agent/opa', 'opencontrol/compliance-masonry', 'opencti-platform/opencti',
  'openscap/openscap', 'openscap/scap-workbench', 'oscal-club/awesome-oscal', 'osquery/osquery', 'ossf/scorecard',
  'projectdiscovery/nuclei', 'prowler-cloud/prowler', 'redcanaryco/atomic-red-team',
  'scipag/hardeningkitty', 'semgrep/semgrep', 'sigmahq/sigma', 'sigstore/cosign',
  'specterops/bloodhound', 'tenable/terrascan', 'turbot/steampipe', 'usnistgov/macos_security',
  'velocidex/velociraptor', 'virustotal/yara-x', 'volatilityfoundation/volatility3', 'wazuh/wazuh',
  'fedramp/rules', 'mitre-attack/attack-stix-data', 'usnistgov/oscal-content',
  'usnistgov/zero-trust-architecture',
]);

export function assertOfficialSourceUrl(input) {
  const raw = String(input);
  const reject = () => { const error = new Error('source URL policy rejected unapproved destination'); error.code = 'SOURCE_URL_POLICY_DENIED'; throw error; };
  if ([...raw].some((char) => char === '\\' || char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127) ||
      /%(?:2e|2f|5c|25)/i.test(raw.split(/[?#]/)[0])) reject();
  let url;
  try { url = new URL(raw); } catch { reject(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) reject();
  // DoD's toolkit is linked by official Army guidance (UTP 3-10.4).
  // Admit only its existing public summary, not the hosted assessment app.
  if (url.hostname === 'rai.acqbot.com' && url.pathname === '/executive-summary' && !url.search) return url;
  // The current official CIO library links these public documents after its
  // move from dodcio.defense.gov. Keep admission scoped to the observed library.
  if (url.hostname === 'dowcio.war.gov' && (url.pathname === '/Library/' || url.pathname.startsWith('/Portals/0/Documents/Library/'))) return url;
  // Reject ambiguous encoded path separators, dot segments, and nested encoding.
  if (/%(?:2e|2f|5c|25)/i.test(url.pathname)) reject();
  if (PUBLISHER_HOSTS.has(url.hostname)) return url;
  const parts = url.pathname.split('/').filter(Boolean);
  const api = url.hostname === 'api.github.com';
  if (api && parts.shift() !== 'repos') reject();
  if (!api && !['github.com', 'raw.githubusercontent.com'].includes(url.hostname)) reject();
  if (!PUBLISHER_REPOSITORIES.has(parts.slice(0, 2).join('/').toLowerCase())) reject();
  const rest = parts.slice(2);
  if (api) {
    if (rest.length && !(
      (['commits', 'branches'].includes(rest[0]) && rest.length === 2) ||
      (parts.slice(0, 2).join('/').toLowerCase() === 'usnistgov/oscal-content'
        && rest.join('/') === 'contents/nist.gov/SP800-53/rev5/json'
        && [...url.searchParams.keys()].length === 1 && /^[a-f0-9]{40}$/.test(url.searchParams.get('ref') || '')) ||
      (rest[0] === 'readme' && rest.length === 1) ||
      (rest[0] === 'releases' && rest[1] === 'latest' && rest.length === 2)
    )) reject();
  } else if (url.hostname === 'raw.githubusercontent.com') {
    if (rest.length < 2) reject();
  } else if (rest.length && !(
    (['blob', 'raw', 'tree'].includes(rest[0]) && rest.length >= 3) ||
    (rest[0] === 'releases' && (rest.length === 1 || (rest[1] === 'tag' && rest.length === 3)))
  )) reject();
  return url;
}

// Audited public federal, DoD, and standards-body hosts used strictly for
// read-only link-health checks in scripts/check-commons-health.mjs.
// Kept separate from PUBLISHER_HOSTS so ingestion authority never widens.
const COMMONS_HEALTH_HOSTS = new Set([
  'www.cisa.gov', 'niccs.cisa.gov',
  'ncp.nist.gov', 'nvd.nist.gov',
  'www.nsa.gov', 'www.dhs.gov', 'marketplace.fedramp.gov',
  'dowcio.war.gov',
  'p1.dso.mil', 'www.dcsa.mil', 'software.af.mil', 'www.cloud.mil',
  'connect.disa.mil', 'www.cyberworkforce.mil', 'aplits.disa.mil', 'www.cdse.edu',
  'www.niap-ccevs.org', 'www.commoncriteriaportal.org',
  'www.cisecurity.org', 'www.first.org', 'www.kb.cert.org',
  'www.open-scap.org', 'cyberab.org', 'www.sans.org', 'isc.sans.edu',
  'www.projectspectrum.io',
]);

export function assertCommonsHealthUrl(input) {
  const raw = String(input);
  const reject = () => { const error = new Error('source URL policy rejected unapproved destination'); error.code = 'SOURCE_URL_POLICY_DENIED'; throw error; };
  if ([...raw].some((char) => char === '\\' || char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127) ||
      /%(?:2e|2f|5c|25)/i.test(raw.split(/[?#]/)[0])) reject();
  let url;
  try { url = new URL(raw); } catch { reject(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) reject();
  if (/%(?:2e|2f|5c|25)/i.test(url.pathname)) reject();
  if (COMMONS_HEALTH_HOSTS.has(url.hostname)) return url;
  return assertOfficialSourceUrl(input);
}


/** Reuse only the already-reviewed, byte-identical CIO library relocation. */
export function verifiedDodRelocationUrl(artifact) {
  const recovery = artifact?.metadata?.source_recovery;
  if (recovery?.status !== 'verified_relocation' ||
      !artifact.publication_source_id?.startsWith('dod-zt-') ||
      artifact.id !== `artifact-${artifact.publication_source_id}` ||
      recovery.source_id !== artifact.publication_source_id ||
      recovery.inventory_url !== 'https://dowcio.war.gov/Library/' ||
      !/^sha256:[a-f0-9]{64}$/.test(artifact.sha256 || '') ||
      !Number.isSafeInteger(artifact.byte_length) || artifact.byte_length < 1 ||
      recovery.byte_evidence?.sha256 !== artifact.sha256 ||
      recovery.byte_evidence?.bytes !== artifact.byte_length) return null;
  try {
    const prior = assertOfficialSourceUrl(recovery.prior_url);
    const accepted = assertOfficialSourceUrl(recovery.accepted_url);
    if (prior.hostname !== 'dodcio.defense.gov' ||
        accepted.hostname !== 'dowcio.war.gov' ||
        !prior.pathname.startsWith('/Portals/0/Documents/Library/') ||
        prior.pathname !== accepted.pathname || prior.search || prior.hash ||
        accepted.search || accepted.hash ||
        ![prior.href, accepted.href].includes(artifact.artifact_url)) return null;
    return accepted.href;
  } catch { return null; }
}

import { approvedDisaArchive, parseDisaPublicInventory } from './disa-public-inventory.mjs';
import { disaInventoryReceipt, hasDisaNativeAcceptance, validateDisaAcceptanceEvidence } from './disa-source-acceptance.mjs';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomically } from './write-json-atomically.mjs';

const streamedReceiptObservers = new WeakMap();

export function attestConsumedPublisherStream(response, bytes) {
  streamedReceiptObservers.get(response)?.(bytes);
}

export function sourceCheckReceiptPath(taskId, sourceId) {
  if (![taskId, sourceId].every((id) => /^[a-z0-9-]+$/i.test(id))) throw new Error('Invalid source check receipt identity');
  return `.local/source-check-receipts/${taskId}--${sourceId}.json`;
}

export function resetSourceCheckReceipt(root, unit, inputReuse) {
  writeJsonAtomically(join(root, unit.checkReceiptPath), {
    schema_version: '1.0', task_id: unit.taskId, source_id: unit.sourceId,
    started_at: new Date().toISOString(), requests: [],
    ...(inputReuse ? { input_reuse: inputReuse } : {}),
  });
}

// Opt-in, transaction-local receipts. Never retain headers, bodies or credentials.
// A response is evidence only after its body was consumed successfully; merely
// receiving headers cannot attest a truncated download or a local fallback.
export async function observePublisherResponse(response, { path, url, resolvedUrl = url, method = 'GET', now = () => new Date().toISOString() } = {}) {
  if (!path || method !== 'GET' || !response.ok) return response;
  const parsedUrl = new URL(url);
  const destination = new URL(resolvedUrl);
  if ([parsedUrl, destination].some((value) => value.username || value.password || value.href.length > 8192 ||
      [...value.searchParams.keys()].some((key) => /token|secret|password|signature|api.?key/i.test(key)))) return response;
  const cacheStatus = response.headers?.get?.('x-local-cache-status') || '';
  if (cacheStatus && !['miss', 'updated', 'revalidated', 'skip'].includes(cacheStatus)) return response;
  const append = (fields) => {
    const receipt = JSON.parse(readFileSync(path, 'utf8'));
    if (!Array.isArray(receipt.requests) || receipt.requests.length >= 10000) throw new Error('Invalid or oversized source check receipt');
    receipt.requests.push({ url: parsedUrl.href, resolved_url: destination.href, checked_at: now(), method, http: response.status,
      validation: cacheStatus === 'revalidated' ? 'revalidated' : 'remote', ...fields });
    writeJsonAtomically(path, receipt);
  };
  // Preserve range probes as metadata only. DISA byte/native acceptance below
  // separately requires actual archive hashes and complete source evidence.
  const range = /^bytes 0-0\/(\d+)$/.exec(response.headers?.get?.('content-range') || '');
  if (response.status === 206 && range && Number.isSafeInteger(Number(range[1]))) {
    try {
      const probe = await response.clone().arrayBuffer();
      if (probe.byteLength === 1) append({ scope: 'publisher_range_probe', total_byte_length: Number(range[1]) });
    } catch { /* A failed probe cannot attest the reused local archive. */ }
  }
  if (response.status !== 200) return response;
  streamedReceiptObservers.set(response, bytes => append({ scope: 'publisher_artifact_retrieval',
    sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, byte_length: bytes.byteLength }));
  const read = response.arrayBuffer.bind(response);
  const consume = async (convert) => {
    const bytes = await read();
    const sha256 = `sha256:${createHash('sha256').update(Buffer.from(bytes)).digest('hex')}`;
    const value = convert(bytes);
    append({ scope: 'publisher_artifact_retrieval', sha256, byte_length: bytes.byteLength });
    return value;
  };
  response.arrayBuffer = () => consume((bytes) => bytes);
  response.text = () => consume((bytes) => new TextDecoder().decode(bytes));
  response.json = () => consume((bytes) => JSON.parse(new TextDecoder().decode(bytes)));
  return response;
}

export function retrievalScope(url) {
  const parsed = new URL(url);
  if (/\/api\/versioner\/v1\/full\/\d{4}-\d{2}-\d{2}\//.test(parsed.pathname)) return 'pinned_edition_retrieval';
  if (parsed.hostname === 'raw.githubusercontent.com' && !['main', 'master', 'nist-pages'].includes(parsed.pathname.split('/')[3])) return 'pinned_edition_retrieval';
  return 'publisher_artifact_retrieval';
}

// The versioner endpoint returns the complete history for one title/part.
// It can establish edition discovery, never replacement XML bytes.
export function ecfrPinnedUnits(pinnedXml, part) {
    const xml = Buffer.from(pinnedXml || '').toString('utf8');
    const units = new Set();
    const parts = new Set();
    const titles = new Set();
    const root = xml.trim().replace(/^<\?xml\b[^?]*\?>\s*/i, '').match(/^<DIV5\b([^>]*)>/i);
    let rootedPart = false;
    if (root) {
        const encoded = root[1].match(/\bhierarchy_metadata=["']([^"']+)["']/i)?.[1];
        try {
            const metadata = JSON.parse((encoded || '').replace(/&(?:amp;quot|quot|amp);/g, (entity) => (entity === '&amp;' ? '&' : '"')));
            rootedPart = new RegExp(`^/on/(?:_SUBSTITUTE_DATE_|\\d{4}-\\d{2}-\\d{2})/title-32/part-${part}$`).test(metadata.path) && metadata.citation === `32 CFR Part ${part}` && /<\/DIV5>\s*$/.test(xml);
        }
        catch { /* Missing or malformed scope remains unverified. */ }
    }
    for (const [, attributes] of xml.matchAll(/<DIV\d+\b([^>]*)>/gi)) {
        const type = attributes.match(/\bTYPE=["']([^"']+)["']/i)?.[1];
        const id = attributes.match(/\bN=["']([^"']+)["']/i)?.[1];
        if (type === 'TITLE')
            titles.add(id);
        if (type === 'PART')
            parts.add(id);
        if (type === 'SECTION') {
            if (!id?.startsWith(part + '.'))
                throw new Error('Pinned eCFR XML contains a wrong-part section');
            units.add(id);
        }
        if (type === 'APPENDIX' && id)
            units.add(id.startsWith('Appendix ') ? id : `Appendix ${id} to Part ${part}`);
    }
    if (!['170', '2002'].includes(String(part)) || (titles.size ? titles.size !== 1 || !titles.has('32') : !rootedPart) || parts.size !== 1 || !parts.has(String(part)) || !units.size)
        throw new Error('Pinned eCFR XML does not identify the complete requested part');
    return units;
}

export function ecfrEditionDiscovery(bytes, part, pinnedDate, pinnedXml) {
  const payload = JSON.parse(Buffer.from(bytes).toString('utf8'));
  const rows = payload.content_versions;
  const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  if (!['170', '2002'].includes(String(part)) || !validDate(pinnedDate) || !Array.isArray(rows) || !rows.length ||
      rows.some(row => row.title !== '32' || row.part !== String(part) || !row.identifier || !validDate(row.date) ||
        (row.issue_date != null && !validDate(row.issue_date)) || (row.amendment_date != null && !validDate(row.amendment_date))) ||
      payload.next || payload.next_page) throw new Error('Incomplete or wrong-scope eCFR part version history');
  const units = ecfrPinnedUnits(pinnedXml, part);
  const latest = rows.flatMap(row => [row.date, row.issue_date, row.amendment_date]).filter(Boolean).sort().at(-1);
  const current = new Set(rows.filter(row => row.removed !== true && ['section', 'appendix'].includes(row.type)).map(row => row.identifier));
  if (latest <= pinnedDate && (current.size !== units.size || [...units].some(id => !current.has(id)))) throw new Error('eCFR metadata does not cover the pinned part units');
  return { title: '32', part: String(part), pinned_date: pinnedDate, latest_revision_date: latest, unit_count: units.size, matches_pinned_edition: latest <= pinnedDate };
}

const OSCAL = 'https://raw.githubusercontent.com/usnistgov/oscal-content/main/nist.gov/';
const D3FEND = 'https://d3fend.mitre.org/ontologies/d3fend.json';
const D3FEND_MAP = 'https://d3fend.mitre.org/api/ontology/inference/d3fend-full-mappings.json';
const FRAMEWORK_CHECKS = [
  ['nist-800-53-rev5', ['nist-800-53'], `${OSCAL}SP800-53/rev5/json/NIST_SP-800-53_rev5_catalog.json`],
  ['nist-800-171-rev3', ['nist-800-171'], `${OSCAL}SP800-171/rev3/json/NIST_SP800-171_rev3_catalog.json`],
  ['nist-csf-2', ['nist-csf-2'], `${OSCAL}CSF/v2.0/json/NIST_CSF_v2.0_catalog.json`, 'https://csrc.nist.gov/extensions/nudp/services/json/csf/download?olirids=all'],
  ['nist-ssdf-oscal', ['nist-ssdf', 'nist-ssdf-oscal'], `${OSCAL}SP800-218/ver1/json/NIST_SP800-218_ver1_catalog.json`],
  ['nist-800-172-rev3', ['nist-800-172-rev3'], `${OSCAL}SP800-172/rev3/json/NIST_SP800-172_rev3_catalog.json`],
  ['nist-800-171-rev2', ['nist-800-171-rev2'], 'https://csrc.nist.gov/files/pubs/sp/800/171/r2/upd1/final/docs/sp800-171r2-security-reqs.csv'],
  ['nist-ai-rmf-playbook', ['nist-ai-rmf-playbook'], 'https://airc.nist.gov/docs/playbook.json'],
];

function readOptional(root, path) {
  return existsSync(join(root, path)) ? JSON.parse(readFileSync(join(root, path), 'utf8')) : null;
}

export function collectSourceChecks({ registry, report, activeStartedAt, readReceipt, hydration = null, baselines = null, nistZeroTrust = null, disa = null, cci = null, validateDisaEvidence = () => false, observations = [] }) {
  const checks = new Map();
  const start = Date.parse(report?.started_at);
  // Only the currently executing refresh may mint dates. Committed pipeline
  // summaries and old receipts are not substitutes for a current transaction.
  if (report?.status !== 'running' || activeStartedAt !== report.started_at || !Number.isFinite(start)) return checks;
  const sources = new Set([...(registry.publications || []), ...(registry.sources || [])].map((entry) => entry.id));
  const units = new Map();
  const receipts = new Map();
  for (const unit of report.results || []) {
    if (unit.status !== 'accepted' || ![unit.taskId, unit.sourceId].every((id) => typeof id === 'string' && /^[a-z0-9-]+$/i.test(id)) ||
        unit.checkReceiptPath !== sourceCheckReceiptPath(unit.taskId, unit.sourceId)) continue;
    const receipt = readReceipt(unit.checkReceiptPath);
    const completed = Date.parse(unit.completed_at);
    const attemptStart = Date.parse(receipt?.started_at);
    if (receipt?.task_id !== unit.taskId || receipt?.source_id !== unit.sourceId || !Number.isFinite(completed) || !Number.isFinite(attemptStart) || attemptStart < start || completed < attemptStart) continue;
    const requests = (receipt.requests || []).filter((request) => {
      const time = Date.parse(request.checked_at);
      return time >= attemptStart && time <= completed && request.method === 'GET' && request.http >= 200 && request.http < 300 &&
        ['remote', 'revalidated'].includes(request.validation) &&
        ((request.scope === 'publisher_range_probe' && request.http === 206) || (request.scope === 'publisher_artifact_retrieval' && request.http === 200 && /^sha256:[a-f0-9]{64}$/.test(request.sha256 || '') && request.byte_length > 0));
    });
    units.set(`${unit.taskId}:${unit.sourceId}`, requests);
    receipts.set(`${unit.taskId}:${unit.sourceId}`, { receipt, completedAt: unit.completed_at });
  }
  const requestsFor = (task, source = task) => units.get(`${task}:${source}`) || [];
  const match = (requests, url, checksum = null) => requests.find((entry) => entry.url === url && entry.scope === 'publisher_artifact_retrieval' && (!checksum || entry.sha256 === checksum));
  const add = (sourceId, requests, scope = 'publisher_artifact_retrieval') => {
    if (!sources.has(sourceId) || !requests.length || requests.some((entry) => !entry)) return;
    const evidence = { scope, checked_at: requests.map((entry) => entry.checked_at).sort()[0],
      requests: requests.map(({ url, resolved_url, checked_at, http, validation, sha256, byte_length, scope: requestScope, total_byte_length }) => ({
        url, ...(resolved_url ? { resolved_url } : {}), checked_at, http, validation, ...(sha256 ? { sha256, byte_length } : {}),
        ...(requestScope === 'publisher_range_probe' ? { scope: requestScope, total_byte_length } : {}),
      })) };
    const previous = checks.get(sourceId);
    if (!previous || (previous.scope === 'pinned_edition_retrieval' && scope !== previous.scope) ||
        (previous.scope === scope && evidence.checked_at > previous.checked_at)) checks.set(sourceId, evidence);
  };
  const requireUrls = (ids, task, source, urls, scope) => {
    const requests = requestsFor(task, source);
    const required = urls.map((url) => match(requests, url));
    for (const id of ids) add(id, required, scope);
  };

  // Canonical aliases are deliberately explicit. A mapping to a publication or
  // a shared catalog bundle is not proof that its own publisher was checked.
  for (const [unit, ids, ...urls] of FRAMEWORK_CHECKS) requireUrls(ids, 'fetch-framework-catalogs', unit, urls);
  if (['nist-800-53', 'nist-800-171', 'nist-csf-2'].every((id) => checks.has(id))) {
    const evidence = ['nist-800-53', 'nist-800-171', 'nist-csf-2'].flatMap((id) => checks.get(id).requests);
    add('nist-oscal', evidence);
  }
  const cciRequests = requestsFor('fetch-ccis');
  if (cciRequests.length && cci) {
    const catalog = cci();
    const evidence = catalog?.publisher_inventory;
    if (catalog?.source_key === 'disa-cci-list' && evidence?.source_sha256 && evidence.source_sha256 === catalog.checksum) {
      const archive = match(cciRequests, approvedDisaArchive(catalog.source_artifact), catalog.checksum);
      if (archive && archive.byte_length === evidence.source_byte_length) {
        for (const id of ['disa-cci-list', 'disa-cci-nist-references']) add(id, [archive]);
      }
    }
  }
  requireUrls(['nist-800-171-oscal-mappings'], 'fetch-olir-mappings', 'fetch-olir-mappings', [`${OSCAL}SP800-171/rev3/json/NIST_SP800-171_rev3_catalog.json`]);
  requireUrls(['nist-olir-csf2-to-sp800-53'], 'fetch-olir-mappings', 'fetch-olir-mappings', ['https://csrc.nist.gov/csrc/media/projects/olir/documents/submissions/Cybersecurity_Framework_v2-0_Concept_Crosswalk_800-53_5_2_0_draft.xlsx']);
  requireUrls(['fedramp-2026-rules'], 'fetch-fedramp-rules', 'fetch-fedramp-rules', [
    'https://raw.githubusercontent.com/FedRAMP/rules/main/fedramp-consolidated-rules.json',
    'https://raw.githubusercontent.com/FedRAMP/rules/main/schemas/fedramp-consolidated-rules.schema.json',
    'https://www.fedramp.gov/legacy/',
  ]);

  // Four profiles, the exact discovered publisher commit, and its live
  // revision lookup are all required. A normalized baseline is not a check.
  if (baselines?.profiles?.length === 4 && baselines.discovery?.profiles?.length === 4) {
    requireUrls(['nist-800-53b-baselines'], 'fetch-framework-catalogs', 'nist-800-53-rev5', [
      baselines.discovery.revision_discovery?.url, baselines.discovery.url, ...baselines.profiles.map((entry) => entry.url),
    ], 'publisher_revision_retrieval');
  }

  const hydrationById = new Map((hydration?.results || []).map((entry) => [entry.id, entry]));
  const byPublication = new Map();
  const currentBuildPages = nistZeroTrust?.sources?.filter(row => row.artifact_url) || [];
  for (const artifact of registry.artifacts || []) {
    // A retained historical page is never checked by the new edition. A
    // marker cannot exclude a page present in the actual admitted manifest.
    if (artifact.publication_source_id === 'nist-sp-1800-35' && artifact.metadata?.retained_prior_build &&
        currentBuildPages.length && !currentBuildPages.some(page => page.artifact_url === artifact.artifact_url)) continue;
    const group = byPublication.get(artifact.publication_source_id) || [];
    group.push(artifact);
    byPublication.set(artifact.publication_source_id, group);
  }
  const hydrationCheck = (artifact) => {
    const receipt = hydrationById.get(artifact.id);
    if (receipt?.status !== 'OK' || receipt.carried_forward_from || receipt.carried_forward_reason ||
        receipt.sha256 !== artifact.sha256 || receipt.url !== artifact.artifact_url || receipt.http !== 200) return null;
    return match(requestsFor('hydrate-artifacts', artifact.id), receipt.url, receipt.sha256);
  };
  for (const [sourceId, artifacts] of byPublication) {
    // Whole-publication checks need every owned artifact, not one lucky page.
    const requests = artifacts.map(hydrationCheck);
    if (requests.every(Boolean)) {
      const scope = requests.some((entry) => retrievalScope(entry.url) === 'pinned_edition_retrieval') ? 'pinned_edition_retrieval' : 'publisher_artifact_retrieval';
      // A re-download of an old URL cannot replace current list discovery.
      // FedRAMP also requires the complete three-file contract above.
      if (['disa-cci-list', 'disa-cci-nist-references', 'fedramp-2026-rules'].includes(sourceId)) continue;
      if (sourceId === 'nist-800-53a-assessment-procedures') {
        const procedure = hydrationById.get('artifact-nist-800-53a-procedure-pdf');
        const identity = procedure?.publisher_identity;
        if (identity?.report !== 'NIST SP 800-53A Rev. 5' || identity.url !== 'https://csrc.nist.gov/pubs/sp/800/53/a/r5/final') continue;
        const page = match(requestsFor('hydrate-artifacts', procedure.id), identity.url, identity.sha256);
        requests.push(page?.byte_length === identity.byte_length ? page : null);
      }
      add(sourceId, requests, scope);
    }
  }

  for (const [sourceId, artifactId, part] of [
    ['isoo-cui-regulation', 'artifact-isoo-cui-regulation', '2002'],
    ['dod-cmmc-rule', 'artifact-dod-cmmc-rule', '170'],
  ]) {
    const artifact = (registry.artifacts || []).find(row => row.id === artifactId);
    const receipt = hydrationById.get(artifactId);
    const discovery = receipt?.edition_discovery;
    const pinned = artifact?.artifact_url?.match(/\/full\/(\d{4}-\d{2}-\d{2})\/title-32\.xml\?part=(170|2002)$/);
    const url = `https://www.ecfr.gov/api/versioner/v1/versions/title-32.json?part=${part}`;
    if (pinned?.[2] !== part || discovery?.title !== '32' || discovery?.part !== part || discovery.pinned_date !== pinned[1] ||
        discovery.matches_pinned_edition !== true || !/^\d{4}-\d{2}-\d{2}$/.test(discovery.latest_revision_date || '') || discovery.latest_revision_date > pinned[1] || discovery.url !== url ||
        !Number.isSafeInteger(discovery.byte_length) || discovery.byte_length <= 0 || !Number.isSafeInteger(discovery.unit_count) || discovery.unit_count < 1) continue;
    const metadata = match(requestsFor('hydrate-artifacts', artifactId), url, discovery.sha256);
    add(sourceId, [hydrationCheck(artifact), metadata?.byte_length === discovery.byte_length ? metadata : null], 'publisher_revision_retrieval');
  }

  const nistZeroTrustRequests = requestsFor('fetch-nist-zero-trust');
  const buildArtifacts = byPublication.get('nist-sp-1800-35') || [];
  const completeBuild = !nistZeroTrust || (currentBuildPages.length === buildArtifacts.length &&
    currentBuildPages.every(page => buildArtifacts.some(artifact => artifact.artifact_url === page.artifact_url &&
      artifact.sha256 === page.sha256 && artifact.byte_length === page.byte_length)));
  if (completeBuild && buildArtifacts.length) add('nist-sp-1800-35', [
    match(nistZeroTrustRequests, 'https://api.github.com/repos/usnistgov/zero-trust-architecture/branches/nist-pages'),
    ...buildArtifacts.map((artifact) => match(nistZeroTrustRequests, artifact.artifact_url, artifact.sha256)),
  ], 'publisher_revision_retrieval');

  const mitreRequests = requestsFor('fetch-mitre');
  for (const sourceId of ['mitre-attack-enterprise', 'mitre-attack-ics', 'mitre-d3fend-ontology']) {
    const artifact = hydrationById.get(`artifact-${sourceId}`);
    const request = artifact && match(mitreRequests, artifact.url, artifact.sha256);
    const discovery = sourceId.startsWith('mitre-attack-')
      ? match(mitreRequests, 'https://api.github.com/repos/mitre-attack/attack-stix-data/releases/latest')
      : match(mitreRequests, 'https://d3fend.mitre.org/api/version.json');
    add(sourceId, [request, discovery], 'publisher_revision_retrieval');
  }
  const mappings = hydrationById.get('artifact-mitre-d3fend-mappings');
  const ontology = hydrationById.get('artifact-mitre-d3fend-ontology');
  add('mitre-d3fend-mappings', [match(mitreRequests, /^https:\/\/d3fend\.mitre\.org\/ontologies\/d3fend\/\d+\.\d+\.\d+\/d3fend-full-mappings\.json$/.test(mappings?.url || '') ? mappings.url : D3FEND_MAP, mappings?.sha256 || 'missing'), match(mitreRequests, D3FEND, ontology?.sha256 || 'missing')]);

  const disaTransaction = receipts.get('fetch-disa-library:fetch-disa-library');
  if (disaTransaction && hasDisaNativeAcceptance(disa, disaTransaction.receipt,
    { startedAt: report.started_at, completedAt: disaTransaction.completedAt }) &&
      validateDisaEvidence(disa, disaTransaction.receipt, { startedAt: report.started_at, completedAt: disaTransaction.completedAt })) {
    // Inventory POST proves metadata only. Advance aliases only alongside the
    // independently hash-verified archive/native/output transaction evidence.
    const evidence = { scope: 'publisher_inventory_and_native_verification',
      checked_at: disa.public_inventory.receipt.checked_at,
      inventory: disa.public_inventory.receipt, native_acceptance: disa.native_acceptance,
      publisher_bytes_retrieved: disa.native_acceptance.archives.every((entry) => entry.acquisition === 'downloaded_publisher_bytes'),
    };
    for (const id of ['disa-stig-library', 'disa-srg-library', 'disa-stig-srg-cci-references']) if (sources.has(id)) checks.set(id, evidence);
  }
  for (const observation of observations) {
    if (observation.available !== true || !(Date.parse(observation.observed_at) >= start)) continue;
    add(observation.source_id, [match(requestsFor('observe-disa-sources'), observation.url)], 'publisher_page_observation');
  }
  return checks;
}

export function loadSourceChecks(root, registry) {
  if (!process.env.CONTROL_ATLAS_REFRESH_STARTED_AT) return new Map();
  return collectSourceChecks({ registry, activeStartedAt: process.env.CONTROL_ATLAS_REFRESH_STARTED_AT,
    report: readOptional(root, '.local/source-refresh-results.json'),
    readReceipt: (path) => readOptional(root, path),
    hydration: readOptional(root, 'data/artifact-hydration-manifest.json'),
    baselines: readOptional(root, 'data/nist-800-53b-profile-manifest.json'),
    nistZeroTrust: readOptional(root, 'data/curated/nist-zt/nist-source-manifest.json'),
    disa: readOptional(root, 'data/disa-artifact-manifest.json'),
    cci: () => readOptional(root, 'data/ccis.json'),
    validateDisaEvidence: (manifest, receipt, times) => {
      try { return validateDisaAcceptanceEvidence(root, manifest, receipt, times); } catch { return false; }
    },
    observations: readOptional(root, 'data/stig-source-observations.json')?.observations || [],
  });
}

/** Dedicated DISA metadata receipt. Reparse consumed raw bytes against the accepted
 * count band; an arbitrary POST response never enters the generic receipt path. */
export function recordDisaInventoryReceipt(path, { raw, baselineCount, observedAt, resolvedUrl, requestFingerprint, reconciliation, rawPath }) {
  const snapshot = parseDisaPublicInventory(raw, { baselineCount, observedAt, resolvedUrl, requestFingerprint });
  const request = disaInventoryReceipt(snapshot, reconciliation, rawPath, process.env.GITHUB_SHA);
  if (!path) throw new Error('DISA source transaction receipt is required');
  const receipt = JSON.parse(readFileSync(path, 'utf8'));
  if (receipt.task_id !== 'fetch-disa-library' || receipt.source_id !== 'fetch-disa-library' ||
      !Number.isFinite(Date.parse(receipt.started_at)) || Date.parse(request.checked_at) < Date.parse(receipt.started_at) || !Array.isArray(receipt.requests) || receipt.requests.length > 10000) {
    throw new Error('Invalid DISA source transaction receipt');
  }
  receipt.requests.push(request); writeJsonAtomically(path, receipt); return request;
}

export function recordDisaNativeAcceptance(path, manifest) {
  const receipt = JSON.parse(readFileSync(path, 'utf8'));
  receipt.disa_native_acceptance = manifest.native_acceptance;
  if (!hasDisaNativeAcceptance(manifest, receipt, { startedAt: receipt.started_at, completedAt: new Date().toISOString() })) {
    throw new Error('DISA native acceptance does not match current transaction');
  }
  writeJsonAtomically(path, receipt);
}

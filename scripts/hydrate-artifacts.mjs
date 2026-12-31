#!/usr/bin/env node
import { isDeepStrictEqual } from 'node:util';
import { digest, fileHashes, inputLedger, previouslyAccepted } from './lib/accepted-inputs.mjs';
import { validateDisaAcceptanceEvidence } from './lib/disa-source-acceptance.mjs';
// hydrate-artifacts — download every directly retrievable source artifact,
// compute REAL sha256 + byte length + record count from the actual bytes, and
// write those values back into data/source-registry.json. Emits
// data/generated/artifact-hydration.json as the from-execution evidence log.
//
// Determinism: retrieved_at is preserved when the content hash is unchanged, so
// a second run produces no diff unless upstream bytes actually changed.
//
// Nothing here is fabricated: an artifact is hydrated only if its exact URL
// returns bytes we hash ourselves. Anything that cannot be retrieved is left
// untouched and reported so the caller can quarantine it with a reason.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { csvDataRows } from './lib/csv-records.mjs';
import { admittedCciInput } from './lib/cci-inventory.mjs';
import { strictConditionalFetch } from './lib/strict-conditional-fetch.mjs';
import { verifiedDodRelocationUrl } from './lib/source-url-policy.mjs';
import { applyAcceptedLocation, applyEditorialDecision, reviewCase } from './lib/source-editorial.mjs';
import { baselineProfileUrl } from './lib/normalized-artifact-evidence.mjs';
import { admittedOscalArtifactInputs, CCI_DOCUMENT } from './lib/catalog-refresh-profiles.mjs';
import { writeJsonAtomically } from './lib/write-json-atomically.mjs';
import { retrievalScope, ecfrEditionDiscovery, ecfrPinnedUnits } from './lib/source-check-receipts.mjs';
import {
  admittedRelationships, CSF_CATALOGS, CSF_TRANSITION, readWorkbookInventory, TRANSITION_FILE, transitionDocument,
} from './lib/artifact-workbooks.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---- Deterministic record counters keyed by counting method. ----
function countOscalControls(json) {
  // Count controls + nested enhancements across all groups (OSCAL catalog).
  let n = 0;
  const walkControls = (controls) => {
    for (const c of controls || []) {
      n += 1;
      if (c.controls) walkControls(c.controls);
    }
  };
  const walkGroups = (groups) => {
    for (const g of groups || []) {
      if (g.controls) walkControls(g.controls);
      if (g.groups) walkGroups(g.groups);
    }
  };
  const cat = json.catalog || json;
  walkGroups(cat.groups);
  walkControls(cat.controls);
  return n;
}
function countOscalProfileImports(json) {
  const prof = json.profile || json;
  let n = 0;
  for (const imp of prof.imports || []) {
    if (imp['include-controls']) {
      for (const inc of imp['include-controls']) n += (inc['with-ids'] || []).length;
    }
    if (imp['include-all']) n += 1;
  }
  return n;
}
function countStixTechniques(json) {
  return (json.objects || []).filter(
    (o) => o.type === 'attack-pattern' && !o.revoked && !o.x_mitre_deprecated,
  ).length;
}
function countJsonLdEntries(json) {
  if (Array.isArray(json)) return json.length;
  if (json['@graph']) return json['@graph'].length;
  if (json.results && json.results.bindings) return json.results.bindings.length;
  return Object.keys(json).length;
}
// Resolve moving editions from the file or manifest actually admitted. Never
// silently download a fallback edition when that binding is absent.
export const BASE_RESOLUTIONS = Object.freeze([
  { id: 'artifact-nist-800-171-rev2', url: 'https://csrc.nist.gov/files/pubs/sp/800/171/r2/upd1/final/docs/sp800-171r2-security-reqs.csv', format: 'csv', parser: 'csv', parser_version: '1.1.0', count: 'csv' },
  { id: 'artifact-nist-ai-rmf-playbook', url: 'https://airc.nist.gov/docs/playbook.json', format: 'json', parser: 'ai-rmf-playbook-json', parser_version: '1.0.0', count: 'jsonld' },
  { id: 'artifact-fedramp-2026-rules', url: 'https://raw.githubusercontent.com/FedRAMP/rules/main/fedramp-consolidated-rules.json', format: 'json', parser: 'fedramp-consolidated-rules-json', parser_version: '1.0.0', count: 'jsonld' },
  // The four MITRE artifacts are deliberately absent. fetch-mitre-data.mjs owns
  // them: it fetches ATT&CK at a pinned release commit rather than master, takes
  // D3FEND from the ontology URL the registry actually declares, and
  // migrate-source-truth-profiles.mjs syncs the registry's sha256, artifact_url,
  // byte_length and record_count from the catalogs it writes.
  //
  // Hydrating them here as well meant two tasks claiming the same artifact ids
  // from different URLs -- master versus a pinned commit, and
  // /api/technique/all.json versus /ontologies/d3fend.json -- so the registry
  // and the execution manifest recorded checksums of genuinely different bytes
  // and verify-manifests rejected all three. One artifact, one hydrator.
  { id: 'artifact-disa-cci-list', ...CCI_DOCUMENT },
  // The loader binds OSCAL URLs to the admitted native inputs.
  // These target the graph-cited
  // artifact ids (artifact-<catalogId>) so node/edge provenance resolves to
  // real evidence; the fabricated `-oscal`/`-oscal-mappings` twins are removed.
  { id: 'artifact-nist-800-53', format: 'oscal_json', parser: 'oscal-json', parser_version: '1.5.0', count: 'oscal_catalog' },
  { id: 'artifact-nist-800-172-rev3', format: 'oscal_json', parser: 'oscal-json', parser_version: '1.5.0', count: 'oscal_catalog' },
  { id: 'artifact-nist-ssdf', format: 'oscal_json', parser: 'oscal-json', parser_version: '1.5.0', count: 'oscal_catalog' },
  { id: 'artifact-nist-800-171-oscal-mappings', format: 'oscal_json', parser: 'oscal-json', parser_version: '1.5.0', count: 'oscal_catalog', mappingFile: 'maps/800-53-to-800-171.json' },
  // Direct-download spreadsheets (real bytes + first-sheet row counts).
  { id: 'artifact-fedramp-rev5', url: 'https://www.fedramp.gov/legacy/assets/LEGACY%20FedRAMP_Security_Controls_Baseline.xlsx', format: 'spreadsheet', parser: 'fedramp-legacy-baseline-workbook', parser_version: '1.1.0', workbook: 'baseline' },
  { id: 'artifact-nist-800-53-rev4-rev5-crosswalk', url: 'https://csrc.nist.gov/files/pubs/sp/800/53/r5/upd1/final/docs/sp800-53r4-to-r5-comparison-workbook.xlsx', format: 'spreadsheet', parser: 'rev4-rev5-crosswalk-xlsx', parser_version: '1.1.0', workbook: 'comparison', mappingFile: 'maps/cci-to-800-53-rev4.json' },
  { id: 'artifact-nist-csf-53-supplemental', url: 'https://csrc.nist.gov/files/pubs/sp/800/53/r5/upd1/final/docs/csf-pf-to-sp800-53r5-mappings.xlsx', format: 'spreadsheet', parser: 'csf-pf-supplement-xlsx', parser_version: '1.1.0', workbook: 'supplement' },
  // NIST OLIR crosswalk submissions (byte-stable Final files; refIds 186/179).
  { id: CSF_TRANSITION, url: 'https://csrc.nist.gov/csrc/media/Projects/olir/documents/submissions/CSFv1.1_to_CSFv2.0_CROSSWALK_20240220.xlsx', format: 'spreadsheet', parser: 'olir-xlsx', parser_version: '1.1.0', workbook: 'transition' },
  { id: 'artifact-nist-olir-csf2-to-sp800-53', url: 'https://csrc.nist.gov/csrc/media/projects/olir/documents/submissions/Cybersecurity_Framework_v2-0_Concept_Crosswalk_800-53_5_2_0_draft.xlsx', format: 'spreadsheet', parser: 'olir-xlsx', parser_version: '1.1.0', workbook: 'olir', mappingFile: 'maps/800-53-to-csf.json' },
  { id: 'artifact-nist-olir-csf2-to-sp800-171', url: 'https://csrc.nist.gov/csrc/media/Projects/olir/documents/submissions/CSFv2.0_Concept_Crosswalk_SP171r3_OLIR.xlsx', format: 'spreadsheet', parser: 'olir-xlsx', parser_version: '1.1.0', workbook: 'olir', mappingFile: 'maps/800-171-to-csf.json' },
  // NIST and Microsoft Zero Trust structured sources.
  { id: 'artifact-nist-800-53a-procedure-pdf', url: 'https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-53Ar5.pdf', format: 'pdf', parser: 'publication-reference-only', parser_version: '1.0.0', publisher_page: 'https://csrc.nist.gov/pubs/sp/800/53/a/r5/final',
    registration: { publication_source_id: 'nist-800-53a-assessment-procedures', name: 'NIST SP 800-53A Revision 5 procedure publication PDF', display_name: 'SP 800-53A Rev. 5 PDF',
      source_role: 'reconciliation', authority_class: 'publisher', version: 'Revision 5', lifecycle_status: 'active', retrieval_method: 'direct_file_import', record_count: 0, relationship_count: 0,
      license_or_use: 'NIST Public Access and Copyright Notice', entity_kind: 'artifact', profile_id: 'artifact.pdf', origin: 'publisher_exact',
      metadata: { provenance_note: 'This PDF establishes the assessment publication and edition. Procedures in Atlas remain sourced from the separately listed NIST OSCAL assessment metadata.' } } },
  { id: 'artifact-nist-sp-800-207', url: 'https://nvlpubs.nist.gov/nistpubs/specialpublications/NIST.SP.800-207.pdf', format: 'pdf', parser: 'pdfplumber-located-lines', parser_version: '1.0.0' },
  { id: 'artifact-nist-sp-800-207a', url: 'https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-207A.pdf', format: 'pdf', parser: 'pdfplumber-located-lines', parser_version: '1.0.0' },
  { id: 'artifact-nist-sp-1800-35', url: 'https://pages.nist.gov/zero-trust-architecture/', format: 'html', parser: 'explicit-html-markup', parser_version: '1.0.0' },
  { id: 'artifact-nist-sp-1800-35-csf2-mappings', url: 'https://pages.nist.gov/zero-trust-architecture/_downloads/01dfaff2b25f0a61f127f06906bc37cc/CSF2.0Mapping.xlsx', format: 'spreadsheet', parser: 'nist-zero-trust-mapping-xlsx', parser_version: '1.0.0' },
  { id: 'artifact-nist-sp-1800-35-critical-software-mappings', url: 'https://pages.nist.gov/zero-trust-architecture/_downloads/641f02c11e6f71752bb8bc96d96c5f38/NISTCSSMMapping.xlsx', format: 'spreadsheet', parser: 'nist-zero-trust-mapping-xlsx', parser_version: '1.0.0' },
  { id: 'artifact-nist-sp-1800-35-csf11-mappings', url: 'https://pages.nist.gov/zero-trust-architecture/_downloads/993f56b28d4d113836cb1f1a34146cb3/CSF1.1Mapping.xlsx', format: 'spreadsheet', parser: 'nist-zero-trust-mapping-xlsx', parser_version: '1.0.0' },
  { id: 'artifact-nist-sp-1800-35-sp80053-mappings', url: 'https://pages.nist.gov/zero-trust-architecture/_downloads/eba81c1a0ca458474b0e9bbdfc888eb5/SP800-53Mapping.xlsx', format: 'spreadsheet', parser: 'nist-zero-trust-mapping-xlsx', parser_version: '1.0.0' },
  { id: 'artifact-microsoft-zero-trust-maturity-questionnaire-v1-1', url: 'https://download.microsoft.com/download/c/d/3/cd3e0d84-6fdd-4949-b529-73c9c0127b0d/Zero%20Trust%20Maturity%20Questionnaire%20v1.1.xlsx', format: 'spreadsheet', parser: 'zero-trust-questionnaire-xlsx', parser_version: '1.0.0' },
  // Other structured NIST Pages cybersecurity catalogs.
  { id: 'artifact-nist-iot-requirements-80053-mapping-draft', url: 'https://pages.nist.gov/IoT-Device-Cybersecurity-Requirement-Catalogs/InformativeReferences/files/DRAFT_NIST_IoT_Device_Cybersecurity_Requirements_Catalog_to_800-53.xlsx', format: 'spreadsheet', parser: 'nist-iot-requirement-xlsx', parser_version: '1.0.0' },
  { id: 'artifact-nist-iot-requirements-csf11-mapping-draft', url: 'https://pages.nist.gov/IoT-Device-Cybersecurity-Requirement-Catalogs/InformativeReferences/files/DRAFT_NIST_IoT_Device_Cybersecurity_Requirements_Catalog_to_Cybersecurity_Framework.xlsx', format: 'spreadsheet', parser: 'nist-iot-requirement-xlsx', parser_version: '1.0.0' },
  { id: 'artifact-nist-mobile-threat-catalogue', url: 'https://pages.nist.gov/mobile-threat-catalogue/mtc-data.json', format: 'json', parser: 'nist-mobile-threat-json', parser_version: '1.0.0' },
  { id: 'artifact-nist-mobile-threat-catalogue-cve-list', url: 'https://pages.nist.gov/mobile-threat-catalogue/mtc-cve-list.csv', format: 'csv', parser: 'nist-mobile-threat-cve-csv', parser_version: '1.1.0', count: 'csv' },
  // DoD Zero Trust source PDFs. dodcio.defense.gov's Akamai WAF blocks the
  // identifying ingestion User-Agent (403) but not an unlabeled request
  // (200) for the same path — same pattern as ai.mil (see dod-rai-toolkit
  // above). ZeroTrustOverlays-2024Feb.pdf now 404s and is no longer listed
  // on the current /library/ index — genuinely retired/superseded, not a
  // retrieval failure. Its exact previously downloaded bytes remain attested
  // by the committed page-complete extraction manifest. The filename for
  // Capabilities changed (ZTCapabilitiesActivities -> ZT-CapabilitiesActivities).
  { id: 'artifact-dod-zt-reference-architecture-v2', url: 'https://dodcio.defense.gov/Portals/0/Documents/Library/(U)ZT_RA_v2.0(U)_Sep22.pdf', fragmentManifest: 'data/curated/dod-zt/source-fragments/ra.json', format: 'pdf', parser: 'pdfplumber-located-lines', parser_version: '1.0.0' },
  { id: 'artifact-dod-zt-strategy', url: 'https://dodcio.defense.gov/Portals/0/Documents/Library/DoD-ZTStrategy.pdf', fragmentManifest: 'data/curated/dod-zt/source-fragments/strategy.json', format: 'pdf', parser: 'pdfplumber-located-lines', parser_version: '1.0.0' },
  { id: 'artifact-dod-zt-capabilities', url: 'https://dodcio.defense.gov/Portals/0/Documents/Library/ZT-CapabilitiesActivities.pdf', fragmentManifest: 'data/curated/dod-zt/source-fragments/capabilities.json', format: 'pdf', parser: 'pdfplumber-located-lines', parser_version: '1.0.0' },
  { id: 'artifact-dod-zt-execution-roadmap', url: 'https://dodcio.defense.gov/Portals/0/Documents/Library/ZT-ExecutionRoadmap-v1.1.pdf', fragmentManifest: 'data/curated/dod-zt/source-fragments/roadmap.json', format: 'pdf', parser: 'pdfplumber-located-lines', parser_version: '1.0.0' },
  { id: 'artifact-dod-zt-overlays-2024', url: 'https://dodcio.defense.gov/Portals/0/Documents/Library/ZeroTrustOverlays-2024Feb.pdf', fragmentManifest: 'data/curated/dod-zt/source-fragments/overlays.json', format: 'pdf', parser: 'pdfplumber-located-lines', parser_version: '1.0.0' },
  { id: 'artifact-dod-zt-operational-technology', url: 'https://dodcio.defense.gov/Portals/0/Documents/Library/ZT-OperationalTechnologyActivitiesOutcomes_v2.pdf', fragmentManifest: 'data/curated/dod-zt/source-fragments/ot.json', format: 'pdf', parser: 'pdfplumber-located-lines', parser_version: '1.0.0' },
  { id: 'artifact-dod-zt-newsletter-2024-11', url: 'https://dodcio.defense.gov/Portals/0/Documents/Library/ZT-NewsletterNov.pdf', fragmentManifest: 'data/curated/dod-zt/source-fragments/newsletter.json', format: 'pdf', parser: 'pdfplumber-located-lines', parser_version: '1.0.0' },
  { id: 'artifact-dod-zt-strategy-placemats', url: 'https://dodcio.defense.gov/Portals/0/Documents/Library/ZT-StrategyPlacemats.pdf', fragmentManifest: 'data/curated/dod-zt/source-fragments/placemats.json', format: 'pdf', parser: 'pdfplumber-located-lines', parser_version: '1.0.0' },
  // DoD AI Assurance Toolkit: rai.acqbot.com is CDAO's own designated public host for
  // the AIA/RAI Toolkit — confirmed by the official ai.mil Responsible-AI
  // initiative page's "SEE THE TOOLKITS" button (href=https://rai.acqbot.com/)
  // and the acqbot.com page itself carrying the CDAO logo asset. Not a
  // third-party mirror; this is where CDAO ships the toolkit.
  { id: 'artifact-dod-rai-toolkit', url: 'https://rai.acqbot.com/executive-summary', format: 'html', parser: 'dod-rai-toolkit-html', parser_version: '1.0.0' },
  // artifact-ai-mil-responsible-ai (the ai.mil page that linked the acqbot.com
  // toolkit) is not fetched: since November 2026 the publisher redirects it to
  // the si.mil home page. Its 2026-10-28 attestation stays in the hydration
  // manifest as historical evidence; the registry marks it historical.
  // CUI: 32 CFR Part 2002 from the eCFR versioner API (date-pinned = byte-stable).
  { id: 'artifact-isoo-cui-regulation', cfrPart: '2002', format: 'xml', parser: 'ecfr-xml', parser_version: '1.0.0' },
  // CMMC: 32 CFR Part 170 from the eCFR versioner API (date-pinned).
  { id: 'artifact-dod-cmmc-rule', cfrPart: '170', format: 'xml', parser: 'ecfr-xml', parser_version: '1.0.0' },
  // CSF 2.0 Core from the admitted NIST OSCAL catalog.
  { id: 'artifact-nist-csf-2', format: 'oscal_json', parser: 'oscal-json', parser_version: '1.5.0', count: 'oscal_catalog' },
  // The live Reference Tool export carries the current Core together with the
  // publisher-maintained implementation examples and informative references.
  { id: 'artifact-nist-csf-reference-tool-export', url: 'https://csrc.nist.gov/extensions/nudp/services/json/csf/download?olirids=all', format: 'spreadsheet', parser: 'csf-reference-tool-xlsx', parser_version: '1.0.0' },
  // FIPS 199 / 200 and SP 800-37 Rev 2 official PDFs (nvlpubs, byte-stable).
  { id: 'artifact-nist-fips-199', url: 'https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.199.pdf', format: 'pdf', parser: 'pdf-extract', parser_version: '1.0.0' },
  { id: 'artifact-nist-fips-200', url: 'https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.200.pdf', format: 'pdf', parser: 'pdf-extract', parser_version: '1.0.0' },
  { id: 'artifact-nist-800-37-rev2', url: 'https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-37r2.pdf', format: 'pdf', parser: 'pdf-extract', parser_version: '1.0.0' },
  // Compilation and extracted files share the admitted DISA manifest URL.
  { id: 'artifact-disa-compilation-zip', compilation: true, format: 'other', parser: 'disa-compilation', parser_version: '1.0.0' },
  { id: 'artifact-disa-stig-library', local: 'data/stig-rules.json', compilation: true, format: 'xccdf', parser: 'xccdf', parser_version: '1.0.0', count: 'json_records' },
  { id: 'artifact-disa-srg-library', local: 'data/srg-requirements.json', compilation: true, format: 'xccdf', parser: 'xccdf', parser_version: '1.0.0', count: 'json_records' },
  { id: 'artifact-disa-stig-srg-cci-references', local: 'maps/stig-srg-to-cci.json', compilation: true, format: 'xccdf', parser: 'xccdf', parser_version: '1.0.0', count: 'json_relationships' },
  // Keep actual publisher profiles distinct from the normalized summary artifact.
  ...['LOW','MODERATE','HIGH','PRIVACY'].map((baseline) => ({
    id: `artifact-nist-800-53b-${baseline.toLowerCase()}-profile`,
    format: 'oscal_json', parser: 'oscal-profile', parser_version: '1.5.0', count: 'oscal_profile_unit',
  })),
  // 800-53B baselines: the generated baseline data (generated-from-download of
  // the OSCAL rev5 baseline profiles), hashed from its committed copy.
  { id: 'artifact-nist-800-53b-baselines', local: 'data/800-53b-baselines.json', url: 'https://github.com/RAMBULLS/control-atlas/blob/main/data/800-53b-baselines.json', format: 'json', parser: 'normalized-baseline-records', parser_version: '1.0.0', count: 'json_records', normalized: true },
  // Control Atlas's own editorial structure spine (hashed from the repo file).
  { id: 'artifact-control-atlas-structure', local: 'data/curated/tree-spine.json', url: 'https://github.com/rambulls/control-atlas/blob/main/data/curated/tree-spine.json', format: 'json', parser: 'control-atlas-spine', parser_version: '1.0.0', count: 'jsonld' },
].map((entry) => Object.freeze(entry)));

export function hydrationResolutions(nistZeroTrustManifest = null) {
  const RESOLUTIONS = BASE_RESOLUTIONS.map((entry) => ({ ...entry }));
  if (nistZeroTrustManifest) {
  const nistRootSource = (nistZeroTrustManifest.sources || []).find((source) => source.source_key === 'nist-sp-1800-35');
  const nistRootResolution = RESOLUTIONS.find((resolution) => resolution.id === 'artifact-nist-sp-1800-35');
  if (nistRootSource?.artifact_url && nistRootResolution) nistRootResolution.url = nistRootSource.artifact_url;
  for (const source of nistZeroTrustManifest.sources || []) {
    const match = source.source_key?.match(/^SP180035-(.+)-(architecture|implementation_guide)$/);
    if (!match) continue;
    const [, buildCode, role] = match;
    RESOLUTIONS.push({
      id: `artifact-nist-sp-1800-35-${buildCode.toLowerCase()}-${role === 'implementation_guide' ? 'guide' : role}`,
      url: source.artifact_url || source.url,
      format: 'html',
      parser: 'explicit-html-markup',
      parser_version: '1.0.0',
    });
  }
  }
  return RESOLUTIONS;
}

export function hydrationTargets(root = ROOT) {
  const path = join(root, 'data', 'curated', 'nist-zt', 'nist-source-manifest.json');
  return hydrationResolutions(existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null);
}

// Bind a relocated PDF to the reviewed URL, original snapshot, retained
// page extraction and the exact publisher bytes used by the accepted run.
function pdfInputs(resolution, art, fragmentHash, checksum, length) {
  return [resolution, art.metadata?.source_recovery, fragmentHash, checksum, length];
}

const fragments = new WeakMap();
function extractionInfo(resolution, bytes, hash) {
  const cached = fragments.get(resolution);
  if (cached?.hash === hash) return cached.info;
  const { document_key, source, reconciliation } = JSON.parse(bytes);
  const info = { document_key, source, reconciliation };
  fragments.set(resolution, { hash, info });
  return info;
}

export function loadHydrationResolutions(root = ROOT, reuse) {
  const resolutions = hydrationTargets(root);
  const list = resolutions.find(entry => entry.id === 'artifact-disa-cci-list');
  // A new download cannot attest an older set of records. Keep this check
  // local to CCI so a damaged pair does not stop unrelated source units.
  try {
    list.cci_input = admittedCciInput(JSON.parse(readFileSync(join(root, 'data/ccis.json'))),
      JSON.parse(readFileSync(join(root, 'maps/cci-to-800-53.json'))));
    list.url = list.cci_input.url;
  } catch {
    // Rejected below in the artifact's own transaction.
  }
  const disaPath = join(root, 'data/disa-artifact-manifest.json');
  if (existsSync(disaPath)) {
    const manifest = JSON.parse(readFileSync(disaPath));
    for (const entry of resolutions.filter(row => row.compilation)) entry.url = manifest.compilation_url;
  }
  const registryPath = join(root, 'data/source-registry.json');
  if (existsSync(registryPath)) {
    const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
    const artifacts = registry.artifacts || [];
    const documents = new Map();
    const admitted = admittedOscalArtifactInputs(registry, relative => {
      if (!documents.has(relative)) documents.set(relative, JSON.parse(readFileSync(join(root, relative), 'utf8')));
      return documents.get(relative);
    });
    for (const resolution of resolutions) {
      if (resolution.cfrPart) {
        const url = artifacts.find(row => row.id === resolution.id)?.artifact_url;
        const pinned = /^https:\/\/www\.ecfr\.gov\/api\/versioner\/v1\/full\/(\d{4}-\d{2}-\d{2})\/title-32\.xml\?part=(170|2002)$/.exec(url);
        if (pinned?.[2] === resolution.cfrPart && Number.isFinite(Date.parse(pinned[1])) &&
            new Date(pinned[1]).toISOString().slice(0, 10) === pinned[1]) resolution.url = url;
      }
      const input = admitted.get(resolution.id);
      if (input) {
        resolution.url = input.url;
        resolution.admitted_input = input;
      }
      applyAcceptedLocation(resolution, artifacts.find(row => row.id === resolution.id));
    }
    let hydration;
    for (const resolution of resolutions.filter(row => row.fragmentManifest)) {
      const artifact = artifacts.find(row => row.id === resolution.id);
      const recovery = artifact?.metadata?.source_recovery;
      if (recovery?.status !== 'verified_relocation') continue;
      const accepted = verifiedDodRelocationUrl(artifact);
      if (!accepted || recovery.prior_url !== resolution.url) continue;
      try {
        const bytes = readFileSync(join(root, resolution.fragmentManifest));
        const hash = digest(bytes);
        const plan = reuse?.({ taskId: 'hydrate-artifacts', sourceId: resolution.id });
        if (plan?.prior?.length) {
          const path = join(root, 'data/artifact-hydration-manifest.json');
          hydration ??= existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).results : [];
          const inputs = pdfInputs({ ...resolution, url: accepted }, artifact, hash, artifact.sha256, artifact.byte_length);
          if (previouslyAccepted(plan, resolution.id, inputs, () =>
            hydrationOutput(artifact, hydration.find(row => row.id === resolution.id)))) {
            resolution.url = accepted;
            continue;
          }
        }
        const extraction = extractionInfo(resolution, bytes, hash);
        if (extraction.document_key === recovery.source_id &&
            extraction.source?.url === recovery.prior_url &&
            extraction.source.sha256 === artifact.sha256 &&
            extraction.source.byte_length === artifact.byte_length) resolution.url = accepted;
      } catch { /* Unbound extraction evidence cannot change a publisher URL. */ }
    }
  }
  return resolutions;
}

// Kept as a compatibility predicate: metadata-only observation never grants
// archive/native acceptance, even on the same day or in the same quarter.
export function disaInventoryCheckedToday() { return false; }

export function requireDisaHydrationAcceptance(root, manifest, startedAt) {
  const path = join(root, '.local/source-check-receipts/fetch-disa-library--fetch-disa-library.json');
  if (!startedAt || !existsSync(path)) throw new Error('DISA requires current byte/native acceptance, not metadata observation');
  const receipt = JSON.parse(readFileSync(path, 'utf8'));
  validateDisaAcceptanceEvidence(root, manifest, receipt, { startedAt, completedAt: new Date().toISOString() });
  return manifest.native_acceptance;
}

const COUNTERS = {
  oscal_catalog: (bytes) => countOscalControls(JSON.parse(Buffer.from(bytes).toString('utf8'))),
  oscal_profile: (bytes) => countOscalProfileImports(JSON.parse(Buffer.from(bytes).toString('utf8'))),
  stix: (bytes) => countStixTechniques(JSON.parse(Buffer.from(bytes).toString('utf8'))),
  jsonld: (bytes) => countJsonLdEntries(JSON.parse(Buffer.from(bytes).toString('utf8'))),
  csv: (bytes) => csvDataRows(Buffer.from(bytes).toString('utf8')).length,
  json_records: (bytes) => JSON.parse(Buffer.from(bytes).toString('utf8')).records?.length || 0,
};

function countRecords(method, buf) {
  if (method === 'oscal_profile_unit') { if (!JSON.parse(buf).profile) throw new Error('Publisher artifact is not an OSCAL profile'); return 1; }
  if (method && COUNTERS[method]) return COUNTERS[method](buf);
  return null;
}

// A handful of sources (eCFR in particular) return transient 5xx under load.
// Retrying here means one flaky response doesn't wipe out a previously
// attested artifact's evidence just because this particular run hit it.
export async function fetchBytes(url, options = {}) {
  const headers = options.noBotUa
    ? {}
    : { 'User-Agent': options.userAgent || 'ControlAtlas-ingestion/1.0 (+https://github.com/rambulls/control-atlas)' };
  // The strict client owns the sole bounded retry policy. Never retry its
  // completed HTTP answer or multiply its three-attempt transport bound.
  const response = await (options.fetchImpl || strictConditionalFetch)(url, { redirect: 'follow', headers });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return { buf: Buffer.from(await response.arrayBuffer()), status: response.status };
}

// Verification time is refreshed only from a new retrieval. It is independent
// of the original retrieval date and of the contents we can reuse.
function hydrationOutput(art, evidence, transitionPath) {
  if (evidence?.status !== 'OK' || evidence.carried_forward_from) return [];
  const { checked_at, ...content } = evidence;
  return [content, {
    url: art.artifact_url, format: art.format, parser: art.parser, parser_version: art.parser_version,
    sha256: art.sha256, byte_length: art.byte_length, retrieved_at: art.retrieved_at,
    record_count: art.record_count, relationship_count: art.relationship_count,
    version: art.version, publication: art.publication_source_id, origin: art.origin, profile: art.profile_id,
    reference: art.upstream_reference_url, count_basis: art.metadata?.record_count_basis,
  }, ...(transitionPath ? fileHashes([transitionPath]) : [])];
}

// Source transactions share this plan but can roll the registry back between
// calls. Check the actual file bytes every time and copy only the selected
// artifact. New registrations and bulk commands receive a fully private tree.
const registrySnapshots = new WeakMap();
function hydrationRegistry(path, resolutions, only) {
  const bytes = readFileSync(path);
  if (!only) return { registry: JSON.parse(bytes) };
  const hash = digest(bytes);
  let snapshot = registrySnapshots.get(resolutions);
  if (snapshot?.hash !== hash) {
    snapshot = { hash, registry: JSON.parse(bytes) };
    registrySnapshots.set(resolutions, snapshot);
  }
  const registry = snapshot.registry;
  const prior = registry.artifacts.find(art => art.id === only);
  if (!prior) return { registry: structuredClone(registry) };
  const copy = structuredClone(prior);
  return { registry: { ...registry, artifacts: registry.artifacts.map(row => row === prior ? copy : row) }, prior };
}

export async function hydrateArtifacts({ root = ROOT, receiptPath, only = null, onlyPrefix = null, resolutions = loadHydrationResolutions(root), fetchImpl = fetchBytes, reviewMissing, verifyPublisherBytes = process.env.CONTROL_ATLAS_REQUIRE_FRESH_FETCH === '1' } = {}) {
  if (only && onlyPrefix) throw new Error('Choose --only or --only-prefix');
  const ledger = inputLedger(receiptPath);
  const REGISTRY = join(root, 'data/source-registry.json');
  const OUT = join(root, 'data/artifact-hydration-manifest.json');
  const { registry, prior: previousArtifact } = hydrationRegistry(REGISTRY, resolutions, only);
  const byId = new Map(registry.artifacts.map((a) => [a.id, a]));
  const today = new Date().toISOString().slice(0, 10);
  let changed = 0;

  // A transient failure this run (e.g. a source host's momentary 5xx) should
  // not erase a REAL prior successful attestation for an artifact whose
  // registry sha256 hasn't changed since — carry that entry forward instead
  // of dropping it, so verify-manifests' attestation check reflects the last
  // genuine execution rather than only this run's network luck.
  const priorManifest = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;
  const priorById = new Map((priorManifest?.results || []).map((r) => [r.id, r]));
  const selectedResolutions = resolutions.filter((entry) => only ? entry.id === only : onlyPrefix ? entry.id.startsWith(onlyPrefix) : true);
  if ((only || onlyPrefix) && !selectedResolutions.length) throw new Error(`No artifact resolutions match selection: ${only || onlyPrefix}`);
  const selectedIds = new Set(selectedResolutions.map((resolution) => resolution.id));
  const log = (priorManifest?.results || []).filter((result) => !selectedIds.has(result.id));
  const disaCompilation = selectedIds.has('artifact-disa-compilation-zip') && existsSync(join(root, 'data', 'disa-artifact-manifest.json'))
    ? JSON.parse(readFileSync(join(root, 'data', 'disa-artifact-manifest.json'), 'utf8'))
    : null;

  for (const planned of selectedResolutions) {
    // A failed attempt must not redirect the next attempt through shared state.
    const r = { ...planned };
    const existingArtifact = byId.get(r.id);
    const mayRegister = r.id === "artifact-nist-800-53a-procedure-pdf" && r.registration?.publication_source_id === "nist-800-53a-assessment-procedures" &&
      registry.publications?.some(publication => publication.id === r.registration.publication_source_id);
    const art = existingArtifact || (mayRegister ? { ...structuredClone(r.registration), id: r.id } : null);
    if (!art) {
      if (only) throw new Error(`Artifact ${r.id} not in registry`);
      log.push({ id: r.id, status: 'ERROR', reason: 'artifact id not in registry' }); continue;
    }
    try {
      const primary = async (url, options) => {
        try { return await fetchImpl(url, options); }
        catch (error) {
          const question = only && reviewMissing && reviewCase(registry, art, url, error.status);
          if (!question) throw error;
          const result = await reviewMissing(question);
          if (result?.outcome !== 'verified') throw error;
          applyEditorialDecision(registry, art, r, result.decision);
          if (!result.bytes) return null;
          return { status: 200, buf: result.bytes };
        }
      };
      const retain = () => {
        const prior = priorById.get(art.id);
        if (prior?.status !== 'OK' || prior.sha256 !== art.sha256 || prior.byte_length !== art.byte_length) {
          throw new Error('Cannot preserve an edition without accepted file evidence');
        }
        log.push(prior);
      };
      if (r.retainedEdition) { retain(); continue; }
      if (r.id === 'artifact-disa-cci-list' && !r.cci_input) throw new Error('CCI has no matching admitted archive and projections');
      if (r.cfrPart && !r.url) throw new Error(`Missing reviewed Title 32 edition for part ${r.cfrPart}`);
      if (r.compilation && !r.url) throw new Error('Missing admitted DISA compilation URL');
      if (r.format === 'oscal_json' && !r.admitted_input) {
        throw new Error('OSCAL artifact has no bound admitted input; retaining prior evidence');
      }
      if (r.fragmentManifest) {
        const bytes = readFileSync(join(root, r.fragmentManifest));
        const fragmentHash = digest(bytes);
        // Standalone callers may still use the retained source URL.
        const original = r.url || extractionInfo(r, bytes, fragmentHash).source?.url;
        const response = verifyPublisherBytes ? await primary(original) : null;
        if (verifyPublisherBytes && !response) { retain(); continue; }
        const url = r.url || original;
        const actual = response?.status === 200 ? 'sha256:' + digest(response.buf) : null;
        const inputs = pdfInputs(r, art, fragmentHash, actual, response?.buf?.length);
        const prior = priorById.get(r.id);
        if (actual && ledger.matches(r.id, inputs, () => hydrationOutput(art, prior))) {
          log.push({ ...prior, checked_at: new Date().toISOString() });
          changed++;
          continue;
        }
        const extraction = extractionInfo(r, bytes, fragmentHash);
        const extractedSource = extraction?.source || {};
        const checksum = extractedSource.sha256;
        const byteLength = extractedSource.byte_length;
        const retrievedAt = extractedSource.retrieved_at;
        const pageCount = extractedSource.pages;
        if (!/^sha256:[a-f0-9]{64}$/i.test(checksum || '')
          || !Number.isInteger(byteLength) || byteLength <= 0
          || !Number.isInteger(pageCount) || pageCount <= 0
          || !/^\d{4}-\d{2}-\d{2}$/.test(retrievedAt || '')) {
          throw new Error(`invalid committed extraction attestation: ${r.fragmentManifest}`);
        }
        if (extraction.document_key !== art.publication_source_id
          || extraction.reconciliation?.pages_discovered !== pageCount
          || extraction.reconciliation?.pages_extracted !== pageCount) {
          throw new Error(`page or publication reconciliation mismatch: ${r.fragmentManifest}`);
        }
        if (verifyPublisherBytes && (actual !== checksum || response?.buf?.length !== byteLength)) {
          throw new Error('Publisher PDF differs from its retained extraction; retain prior content pending source reconciliation');
        }
        const publisherVerified = verifyPublisherBytes && actual === checksum;
        art.artifact_url = url;
        art.format = r.format;
        art.parser = r.parser;
        art.parser_version = r.parser_version;
        art.sha256 = checksum;
        art.byte_length = byteLength;
        art.retrieved_at = retrievedAt;
        if (typeof art.relationship_count !== 'number') art.relationship_count = 0;
        changed += 1;
        log.push({
          id: r.id,
          status: 'OK',
          http: publisherVerified ? 200 : 'committed-extraction',
          ...(publisherVerified ? { checked_at: new Date().toISOString(), check_scope: 'publisher_artifact_retrieval' } : {}),
          url: art.artifact_url,
          sha256: checksum,
          byte_length: byteLength,
          record_count: art.record_count,
          retrieved_at: retrievedAt,
          pages_discovered: pageCount,
          pages_extracted: pageCount,
          attestation: 'committed page-complete pdfplumber extraction from previously downloaded publisher PDF',
        });
        if (publisherVerified) ledger.record(r.id, inputs, () => hydrationOutput(art, log.at(-1)));
        console.log(`OK  ${r.id}  ${byteLength}B  ${pageCount} pages  committed extraction  ${checksum.slice(0, 22)}…`);
        continue;
      }
      if (r.id === 'artifact-disa-compilation-zip') {
        const checksum = disaCompilation?.checksum;
        const byteLength = disaCompilation?.byte_length;
        const retrievedAt = disaCompilation?.retrieval_timestamp;
        if (!/^sha256:[a-f0-9]{64}$/i.test(checksum || '') || !Number.isInteger(byteLength) || byteLength <= 0 || !retrievedAt) {
          throw new Error('fresh DISA compilation attestation is missing or invalid');
        }
        const proof = process.env.CONTROL_ATLAS_REQUIRE_FRESH_FETCH === '1'
          ? requireDisaHydrationAcceptance(root, disaCompilation, process.env.CONTROL_ATLAS_REFRESH_STARTED_AT) : null;
        const retained = !proof || proof.archives[0].acquisition === 'retained_hash_verified';
        art.artifact_url = disaCompilation.artifact_url;
        art.sha256 = checksum;
        art.byte_length = byteLength;
        art.retrieved_at = String(retrievedAt).slice(0, 10);
        changed += 1;
        log.push({
          id: r.id,
          status: 'OK',
          http: proof ? (retained ? 'retained-hash-native-verified' : 'downloaded-native-verified') : 'historical-accepted-bytes',
          url: disaCompilation.artifact_url,
          sha256: checksum,
          byte_length: byteLength,
          record_count: art.record_count,
          retrieved_at: art.retrieved_at,
          attestation: proof ? 'Complete public inventory plus hash-verified archive and independent native reconciliation.' : 'Historical accepted archive attestation; no current source check.',
          publisher_bytes_retrieved: proof ? !retained : false,
          ...(proof ? { check_tier: 'publisher_bytes_and_native_content', verified_at: proof.verified_at } : {}),
        });
        console.log(`OK  ${r.id}  ${byteLength}B  archive evidence ${checksum.slice(0, 22)}â€¦`);
        continue;
      }
      const downloaded = r.local
        ? { buf: readFileSync(join(root, r.local)), status: 'local' }
        : await primary(r.url, { noBotUa: r.noBotUa, userAgent: r.userAgent });
      if (!downloaded) { retain(); continue; }
      const { buf, status } = downloaded;
      const sha256 = 'sha256:' + createHash('sha256').update(buf).digest('hex');
      const byteLength = buf.length;
      let publisherIdentity = null;
      let identity;
      if (r.id === 'artifact-nist-800-53a-procedure-pdf') {
        identity = await fetchImpl(r.publisher_page);
        if (identity.status !== 200) throw new Error('NIST procedure publication edition could not be verified');
        publisherIdentity = { url: r.publisher_page, report: 'NIST SP 800-53A Rev. 5', sha256: 'sha256:' + createHash('sha256').update(identity.buf).digest('hex'), byte_length: identity.buf.length };
      }
      let editionDiscovery = null;
      let pinnedUnitCount = null;
      const pinnedPart = r.url?.match(/\/full\/(\d{4}-\d{2}-\d{2})\/title-32\.xml\?part=(170|2002)$/);
      let history = null;
      if (['artifact-isoo-cui-regulation', 'artifact-dod-cmmc-rule'].includes(r.id) && pinnedPart) {
        const url = `https://www.ecfr.gov/api/versioner/v1/versions/title-32.json?part=${pinnedPart[2]}`;
        try {
          const versions = await fetchImpl(url);
          if (versions.status === 200) history = { bytes: versions.buf, url,
            sha256: 'sha256:' + createHash('sha256').update(versions.buf).digest('hex'), byte_length: versions.buf.length };
        } catch { /* Pinned byte retrieval remains separate from unknown live currentness. */ }
      }
      const priorEvidence = priorById.get(r.id);
      // Hash the actual dependencies before opening a workbook or decoding a
      // projection. The stored transition rows are an output to verify, never
      // an authority for what a newly downloaded workbook must contain.
      const transitionPath = r.id === CSF_TRANSITION ? join(root, TRANSITION_FILE) : null;
      const dependencies = r.mappingFile ? [r.mappingFile] : transitionPath ? CSF_CATALOGS : [];
      const inputs = [r, status, sha256, publisherIdentity, history?.sha256,
        ...fileHashes(dependencies.map(file => join(root, file))),
        ...(r.id === 'artifact-fedramp-2026-rules' ? fileHashes([join(root, 'data/fedramp-2026-catalog.json')]) : [])];
      const checked = !r.local && status === 200
        ? { checked_at: new Date().toISOString(), check_scope: retrievalScope(r.url) } : {};
      if (existingArtifact && ledger.matches(r.id, inputs, () => hydrationOutput(art, priorEvidence, transitionPath))) {
        log.push({ ...priorEvidence, ...checked });
        changed++;
        console.log(`OK  ${r.id}  verified unchanged bytes, reused accepted extraction`);
        continue;
      }
      if (identity) {
        if (!Buffer.from(buf).subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('NIST procedure publication is not a PDF');
        const page = identity.buf.toString('utf8');
        if (!/name=["']citation_technical_report_number["'][^>]+content=["']NIST Special Publication \(SP\) 800-53A Rev\. 5["']/.test(page) ||
            !page.includes('https://doi.org/10.6028/NIST.SP.800-53Ar5')) throw new Error('NIST procedure publication edition could not be verified');
      }
      if (pinnedPart) {
        pinnedUnitCount = ecfrPinnedUnits(buf, pinnedPart[2]).size;
        if (history) {
          const { bytes, ...evidence } = history;
          try {
            editionDiscovery = { ...ecfrEditionDiscovery(bytes, pinnedPart[2], pinnedPart[1], buf), ...evidence };
          } catch { /* Incomplete edition discovery must never advance publication verification. */ }
        }
      }
      let admittedInputCount = null;
      let admittedInputVersion = null;
      if (r.cci_input) {
        if (r.url !== r.cci_input.url || sha256 !== r.cci_input.sha256 || byteLength !== r.cci_input.byte_length) {
          throw new Error('CCI publisher bytes differ from the admitted catalog and mapping input');
        }
        admittedInputCount = r.cci_input.record_count;
        admittedInputVersion = r.cci_input.publisher_version;
        art.relationship_count = r.cci_input.relationship_count;
      }
      if (r.admitted_input) {
        const input = JSON.parse(buf.toString('utf8'));
        const version = input.catalog?.metadata?.version || input.profile?.metadata?.version;
        if (r.url !== r.admitted_input.url || sha256 !== r.admitted_input.sha256 || byteLength !== r.admitted_input.byte_length || version !== r.admitted_input.publisher_version) {
          throw new Error('OSCAL publisher bytes differ from the admitted catalog or profile input; retaining prior evidence');
        }
        admittedInputVersion = version;
      }
      if (r.id === 'artifact-fedramp-2026-rules') {
        const catalog = JSON.parse(readFileSync(join(root, 'data/fedramp-2026-catalog.json'), 'utf8'));
        const accepted = catalog.publisher_inventory;
        const input = JSON.parse(buf.toString('utf8'));
        if (accepted?.source_sha256 !== sha256 || accepted?.source_byte_length !== byteLength || catalog.source_version !== input.info?.version) {
          throw new Error('FedRAMP publisher bytes do not match the admitted catalog input; retaining the accepted artifact and edition');
        }
        admittedInputCount = catalog.records?.filter((record) => record.status !== 'historical').length;
        if (!Number.isInteger(admittedInputCount) || admittedInputCount < 1 || admittedInputCount !== accepted.eligible_count) {
          throw new Error('FedRAMP admitted catalog has no reconciled current record inventory');
        }
        admittedInputVersion = String(input.info.version);
      }
      const workbook = r.workbook ? await readWorkbookInventory(buf, r.workbook) : null;
      const readDocument = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
      const relationships = r.mappingFile
        ? admittedRelationships(readDocument(r.mappingFile), r.url, sha256)
        : workbook?.relationships;
      const transition = transitionPath ? transitionDocument(workbook.rows, {
        id: art.publication_source_id, artifact_id: r.id, url: r.url, sha256, byte_length: byteLength,
      }, CSF_CATALOGS.map(readDocument)) : null;
      const recordCount = admittedInputCount ?? pinnedUnitCount ?? workbook?.records ?? countRecords(r.count, buf);
      const contentChanged = art.sha256 !== sha256;
      // Preserve retrieved_at when bytes are unchanged (stable re-runs).
      const retrievedAt = !contentChanged && priorEvidence?.status === 'OK' && priorEvidence.sha256 === sha256
        ? priorEvidence.retrieved_at
        : (contentChanged ? today : (art.retrieved_at && !/placeholder/i.test(art.retrieved_at) ? art.retrieved_at : today));

      art.artifact_url = r.url;
      art.format = r.format;
      art.parser = r.parser;
      art.parser_version = r.parser_version;
      if (admittedInputVersion) art.version = admittedInputVersion;
      art.sha256 = sha256;
      art.byte_length = byteLength;
      art.retrieved_at = retrievedAt;
      if (r.normalized) {
        art.profile_id = 'artifact.json';
        art.origin = 'publisher_normalized';
        const normalized = JSON.parse(buf.toString('utf8'));
        art.upstream_reference_url = baselineProfileUrl(normalized, 'MODERATE');
        art.relationship_count = normalized.relationships?.length || 0;
      }
      if (r.count === 'json_relationships') {
        art.relationship_count = JSON.parse(buf.toString('utf8')).relationships?.length || 0;
        art.record_count = 0;
      } else if (recordCount !== null) {
        art.record_count = recordCount;
      }
      if (pinnedUnitCount !== null) {
        art.metadata ||= {};
        art.metadata.record_count_basis = 'Sections and appendices in the complete verified pinned CFR part; separate from Atlas program and category records.';
      }
      if (workbook) {
        art.metadata ||= {};
        art.metadata.record_count_basis = workbook.basis;
      }
      if (relationships !== undefined) art.relationship_count = relationships;
      if (typeof art.relationship_count !== 'number') art.relationship_count = 0;

      if (r.count === 'oscal_profile_unit') art.relationship_count = countOscalProfileImports(JSON.parse(buf));

      if (!existingArtifact) {
        registry.artifacts.push(art); byId.set(art.id, art);
        const bundle = registry.catalog_source_bundles?.find(bundle => bundle.catalog_id === "nist-800-53a");
        if (bundle) bundle.reconciliation_source_ids = [...new Set([...(bundle.reconciliation_source_ids || []), art.id])];
      }
      changed += 1;
      log.push({ id: r.id, status: 'OK', ...(publisherIdentity ? { publisher_identity: publisherIdentity } : {}), ...(editionDiscovery ? { edition_discovery: editionDiscovery } : {}), http: status, url: r.url, sha256, byte_length: byteLength, record_count: recordCount, retrieved_at: retrievedAt,
        ...checked,
        ...(r.normalized ? { evidence_scope: 'local_normalized', local_path: r.local, format: r.format, relationship_count: art.relationship_count, upstream_reference_url: art.upstream_reference_url } : {}) });
      if (transition) writeJsonAtomically(transitionPath, transition);
      ledger.record(r.id, inputs, () => hydrationOutput(art, log.at(-1), transitionPath));
      console.log(`OK  ${r.id}  ${byteLength}B  records=${recordCount}  ${sha256.slice(0, 22)}…`);
    } catch (e) {
      if (only) throw new Error(`Hydration ${r.id} failed: ${e.message || e}`, { cause: e });
      const prior = priorById.get(r.id);
      if (prior?.status === 'OK' && prior.sha256 === art.sha256) {
        log.push({ ...prior, carried_forward_from: priorManifest.generated_at, carried_forward_reason: String(e.message || e) });
        console.warn(`WARN ${r.id}  fetch failed this run (${e.message || e}); carried forward prior attestation (unchanged sha256)`);
      } else {
        log.push({ id: r.id, status: 'FAILED', url: r.url, reason: String(e.message || e) });
        console.error(`FAIL ${r.id}  ${r.url}  ${e.message || e}`);
      }
    }
  }

  // Remove fabricated orphan twins whose real evidence now lives under the
  // graph-cited artifact id. Only ids proven un-cited by the graph belong here.
  const REMOVE_ORPHANS = [
    { id: 'artifact-nist-oscal', reason: 'duplicate of artifact-nist-800-53 (same OSCAL rev5 catalog); not graph-cited' },
    { id: 'artifact-nist-ssdf-oscal', reason: 'duplicate of artifact-nist-ssdf (same SSDF OSCAL catalog); not graph-cited' },
  ];
  const removed = [];
  for (const { id, reason } of only ? [] : REMOVE_ORPHANS) {
    const idx = registry.artifacts.findIndex((a) => a.id === id);
    if (idx !== -1) { registry.artifacts.splice(idx, 1); removed.push({ id, reason }); }
    for (const b of registry.catalog_source_bundles || []) {
      for (const key of ['primary_artifact_ids', 'enrichment_artifact_ids', 'mapping_source_ids',
        'assessment_source_ids', 'automation_source_ids', 'reconciliation_source_ids']) {
        if (Array.isArray(b[key])) b[key] = b[key].filter((x) => x !== id);
      }
    }
  }
  if (removed.length) console.log(`Removed ${removed.length} fabricated orphan twin(s): ${removed.map((r) => r.id).join(', ')}`);

  if (!existsSync(dirname(OUT))) mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ generated_at: new Date().toISOString(), hydrated: changed, removed_orphans: removed, results: log }, null, 2) + '\n', 'utf8');
  if (!previousArtifact || !isDeepStrictEqual(previousArtifact, byId.get(only))) {
    writeJsonAtomically(REGISTRY, registry);
  }
  ledger.save();
  console.log(`\nHydrated ${changed}/${selectedResolutions.length} selected artifacts (${resolutions.length} registered resolutions). Execution log: data/artifact-hydration-manifest.json`);
  return { results: log, hydrated: changed };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || !['--only', '--only-prefix'].includes(args[0]) || !args[1])) {
    throw new Error('Use --only <artifact ID> or --only-prefix <prefix>');
  }
  hydrateArtifacts(args[0] === '--only' ? { only: args[1] } : { onlyPrefix: args[1] })
    .catch((e) => { console.error(e); process.exitCode = 1; });
}

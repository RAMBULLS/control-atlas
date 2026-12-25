import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { relationDetails } from './zero-trust-workbook-adapter.mjs';
import { mobileBibliographicReferences, mobilePublishedExample } from './nist-structured-catalog-adapter.mjs';

const AI_RMF_SOURCE = 'nist-ai-rmf-playbook';
const SSDF_SOURCE = 'nist-ssdf-oscal';
const FEDRAMP_SOURCE = 'fedramp-rev5';
const FIPS_199_SOURCE = 'nist-fips-199';
const FIPS_200_SOURCE = 'nist-fips-200';
const NIST_800_37_SOURCE = 'nist-800-37-rev2';
const NIST_800_53B_SOURCE = 'nist-800-53b-baselines';
const CMMC_SOURCE = 'dod-cmmc-rule';
const DOD_RAI_SOURCE = 'dod-rai-toolkit';
const DOD_ZT_RA_SOURCE = 'dod-zt-reference-architecture-v2';
const DOD_ZT_CAPABILITIES_SOURCE = 'dod-zt-capabilities';
const DOD_ZT_OVERLAYS_SOURCE = 'dod-zt-overlays-2024';
const NIST_ZT_SOURCE = 'nist-sp-800-207';
const NIST_ZT_IMPLEMENTATION_SOURCE = 'nist-sp-1800-35';
const MICROSOFT_ZT_SOURCE = 'microsoft-zero-trust-maturity-questionnaire-v1-1';
const NIST_IOT_SOURCE = 'nist-iot-device-cybersecurity-requirement-catalogs';
const NIST_MOBILE_THREAT_SOURCE = 'nist-mobile-threat-catalogue';
const ISOO_CUI_SOURCE = 'isoo-cui-regulation';
const NARA_CUI_SOURCE = 'nara-cui-registry';

function source(key, snapshotDate, locator) {
  return { key, snapshot_date: snapshotDate, locator };
}

function cleanText(value) {
  if (Array.isArray(value)) return value.map(cleanText).filter(Boolean).join(' ');
  return String(value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function stableId(prefix, value) {
  const label = cleanText(value).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 54);
  const digest = createHash('sha256').update(String(value)).digest('hex').slice(0, 10).toUpperCase();
  return `${prefix}-${label}-${digest}`;
}
export { stableId as referenceUnitId };

export function parseAiRmfPlaybook(playbook, snapshotDate) {
  const nativeIds = new Set((playbook || []).map((entry) => cleanText(entry.title)));
  const records = (playbook || [])
    .filter((entry) => entry.title && entry.description)
    .map((entry) => ({
      id: cleanText(entry.title),
      type: 'ai-rmf-outcome',
      framework: 'ai-rmf',
      title: cleanText(entry.description),
      family: cleanText(entry.category || entry.type || 'AI RMF'),
      description: cleanText(entry.description),
      metadata: {
        background: String(entry.section_about || '').trim(),
        suggested_actions: String(entry.section_actions || '').trim(),
        documentation_prompts: String(entry.section_doc || '').replace(/^#{1,6}\s+/gm, '').trim(),
        published_references: String(entry.section_ref || '').replace(/^#{1,6}\s+/gm, '').trim(),
        ai_actors: entry['AI Actors'] || [],
        topics: entry.Topic || [],
      },
      source: source(AI_RMF_SOURCE, snapshotDate, `playbook.json#${cleanText(entry.title)}`),
    }));
  for (const record of records) {
    const references = {};
    for (const value of Object.values(record.metadata).filter((entry) => typeof entry === 'string')) {
      for (const [, label] of value.matchAll(/\[([^\]]+)\]\(\s*\)/g)) {
        if (nativeIds.has(label)) references[label.toLowerCase()] = `nist-ai-rmf:${label}`;
        if (record.id === 'GOVERN 2.2' && label === '3.5' && value.includes('[MAP 3.4]()') && nativeIds.has('MAP 3.5')) {
          references['3.5'] = 'nist-ai-rmf:MAP 3.5';
        }
      }
    }
    if (Object.keys(references).length) record.metadata.publisher_control_references = references;
  }
  return { schema_version: '1.0', source_key: AI_RMF_SOURCE, records };
}

function collectProse(parts = []) {
  return parts.flatMap((part) => [
    cleanText(part.prose),
    ...collectProse(part.parts || []),
  ]).filter(Boolean);
}

function ssdfReference(resource, link) {
  const original = resource.rlinks?.[0]?.href || null;
  const reviewed = {
    'http://www.safecode.org/publication/SAFECode_Agile_Dev_Security0712.pdf': 'https://safecode.org/publication/SAFECode_Agile_Dev_Security0712.pdf',
    'http://www.safecode.org/publication/SAFECode_Software_Integrity_Controls0610.pdf': 'https://safecode.org/publication/SAFECode_Software_Integrity_Controls0610.pdf',
    'https://www.owasp.org/index.php/OWASP_SAMM_Project': 'https://owaspsamm.org/v1-5/',
    'https://github.com/cncf/tag-security/tree/main/supply-chain-security/supply-chain-security-paper': 'https://raw.githubusercontent.com/cncf/tag-security/main/community/working-groups/supply-chain-security/supply-chain-security-paper/CNCF_SSCP_v1.pdf',
  };
  const unavailable = original === 'https://www.bsimm.com/content/dam/bsimm/reports/bsimm12-foundations.pdf';
  const url = unavailable ? null : reviewed[original] || original;
  return {
    text: `${resource.citation?.text || resource.title} Cited locations: ${link.text || resource.title}.${unavailable ? ' Access to this cited edition is unconfirmed.' : ''}`,
    links: /^https?:\/\//.test(url || '') ? [{ title: resource.title, url }] : [],
    resource_id: resource.uuid, publisher_url: original, cited_elements: link.text || null,
    citation: resource.citation?.text || resource.title,
  };
}

function walkSsdf(nodes, family, snapshotDate, records, resources, practice = null) {
  for (const node of nodes || []) {
    const nextFamily = node.controls?.length && !family ? cleanText(node.title) : family;
    if (node.controls?.length) {
      walkSsdf(node.controls, nextFamily, snapshotDate, records, resources, node.class === 'practice' ? node : practice);
      continue;
    }
    if (!node.id) continue;
    const id = String(node.id).toUpperCase().replace(/-/g, '.');
    records.push({
      id,
      type: 'ssdf-task',
      framework: 'ssdf',
      title: cleanText(node.title) || id,
      family: nextFamily || 'SSDF',
      description: cleanText(collectProse((node.parts || []).filter((part) => part.name === 'statement'))) || cleanText(node.title),
      metadata: {
        implementation_examples: (node.parts || []).filter((part) => part.name === 'example').map((part) => [part.title, part.prose].filter(Boolean).join(' ')),
        informative_references: (node.links || []).filter((link) => link.rel === 'external_reference').map((link) => {
          const resource = resources.get(link.href.replace(/^#/, ''));
          if (!resource) throw new Error(`Unresolved SSDF citation: ${node.id}`);
          return ssdfReference(resource, link);
        }),
        ...(practice ? { document_sections: [{ id: practice.id, title: 'Practice context', structured_content: [
          { type: 'paragraph', text: `${practice.id}: ${practice.title}` },
          ...collectProse((practice.parts || []).filter((part) => part.name === 'statement')).map((text) => ({ type: 'paragraph', text })),
        ] }] } : {}),
      },
      source: source(SSDF_SOURCE, snapshotDate, `NIST_SP800-218_ver1_catalog.json#${node.id}`),
    });
  }
}

export function parseSsdfCatalog(catalogJson, snapshotDate) {
  const records = [];
  const resources = new Map((catalogJson.catalog?.['back-matter']?.resources || []).map((resource) => [resource.uuid, resource]));
  walkSsdf(catalogJson.catalog?.groups, null, snapshotDate, records, resources);
  return { schema_version: '1.0', source_key: SSDF_SOURCE, records };
}

function publicCatalog(sourceKey, snapshotDate, definitions) {
  return {
    schema_version: '1.0',
    source_key: sourceKey,
    records: definitions.map((record) => ({
      ...record,
      source: source(sourceKey, snapshotDate, record.locator),
      locator: undefined,
    })),
  };
}

export function buildCisaCpgCatalog() {
  const reviewed = JSON.parse(readFileSync(new URL('../../data/curated/cisa-cpg-goals.json', import.meta.url), 'utf8'));
  if (!reviewed.goals.length || new Set(reviewed.goals.map((goal) => goal.id)).size !== reviewed.goals.length) throw new Error('Invalid CISA goal identities');
  const catalog = publicCatalog('cisa-cpg', reviewed.source.retrieved_at, reviewed.goals.map((goal) => {
    if (goal.sections.length !== 7 || goal.sections.some((section) => !section.heading || !section.items.length)) throw new Error(`Incomplete CISA goal: ${goal.id}`);
    return {
      id: goal.id, type: 'requirement', framework: 'cisa-cpg', title: goal.title, family: goal.family,
      description: goal.sections[0].items.join('\n\n'), locator: `${reviewed.source.url}#${goal.anchor}`,
      metadata: { publisher_context: 'CISA’s CPGs are voluntary and not comprehensive.', document_sections: [
        ...goal.sections.slice(1).map((section, index) => ({ id: `field-${index + 1}`, title: section.heading,
          structured_content: [{ type: 'unordered_list', items: section.items }] })),
        { id: 'cpg-scope', title: 'About these goals', structured_content: [
          ...reviewed.scope.map((text) => ({ type: 'paragraph', text })),
          { type: 'paragraph', text: `[CISA goal ${goal.id}](${reviewed.source.url}#${goal.anchor})` },
        ] },
      ] },
    };
  }));
  catalog.publisher_inventory = { source_url: reviewed.source.url, source_sha256: reviewed.source.sha256,
    source_byte_length: reviewed.source.byte_length, publisher_version: reviewed.source.version,
    raw_count: reviewed.goals.length, eligible_count: reviewed.goals.length, imported_count: catalog.records.length,
    raw_identity_sha256: `sha256:${createHash('sha256').update(JSON.stringify(reviewed.goals.map((goal) => goal.id).sort())).digest('hex')}`,
    imported_identity_sha256: `sha256:${createHash('sha256').update(JSON.stringify(catalog.records.map((goal) => goal.id).sort())).digest('hex')}`,
    excluded: [], evidence_scope: 'reviewed_official_html_goals' };
  return catalog;
}

export function buildFedrampPublicCatalog(snapshotDate, baselineMembership = null) {
  const reviewed = JSON.parse(readFileSync(new URL('../../data/curated/fedramp-legacy-tailoring.json', import.meta.url), 'utf8'));
  const details = baselineMembership?.details || reviewed.details;
  const membership = baselineMembership?.membership || baselineMembership || Object.fromEntries(['LOW', 'MODERATE', 'HIGH', 'LI-SAAS'].map((id) => [id, details[id].map((row) => row.control_id)]));
  const catalog = publicCatalog(FEDRAMP_SOURCE, snapshotDate, [
    { id: 'LI-SAAS', type: 'fedramp-baseline', framework: 'fedramp', title: 'LI-SaaS Baseline', family: 'Rev. 5 Baselines', description: 'FedRAMP Tailored baseline for low-impact software-as-a-service offerings.', status: 'historical', locator: 'rev5/documents-templates/#LI-SaaS', metadata: { controls: baselineMembership?.['LI-SAAS'] || [] } },
    { id: 'LOW', type: 'fedramp-baseline', framework: 'fedramp', title: 'Low Baseline', family: 'Rev. 5 Baselines', description: 'FedRAMP Rev. 5 Low security control baseline.', status: 'historical', locator: 'rev5/documents-templates/#Low', metadata: { controls: baselineMembership?.['LOW'] || [] } },
    { id: 'MODERATE', type: 'fedramp-baseline', framework: 'fedramp', title: 'Moderate Baseline', family: 'Rev. 5 Baselines', description: 'FedRAMP Rev. 5 Moderate security control baseline.', status: 'historical', locator: 'rev5/documents-templates/#Moderate', metadata: { controls: baselineMembership?.['MODERATE'] || [] } },
    { id: 'HIGH', type: 'fedramp-baseline', framework: 'fedramp', title: 'High Baseline', family: 'Rev. 5 Baselines', description: 'FedRAMP Rev. 5 High security control baseline.', status: 'historical', locator: 'rev5/documents-templates/#High', metadata: { controls: baselineMembership?.['HIGH'] || [] } },
  ]);
  for (const record of catalog.records) {
    record.metadata.controls = membership[record.id] || [];
    const selected = new Set(record.metadata.controls);
    const rows = details[record.id].filter((row) => selected.has(row.control_id));
    const sections = [];
    if (record.id === 'LI-SAAS') {
      sections.push({ id: 'tailoring-key', title: 'Publisher tailoring key', structured_content: [{ type: 'unordered_list', items: details.key.map((row) => `${row.symbol}: ${row.meaning}`) }] });
      sections.push({ id: 'tailoring-actions', title: 'LI-SaaS tailoring actions', structured_content: [{ type: 'unordered_list', items: rows.map((row) => `${row.control_id}: ${row.action}${row.comments ? `\n${row.comments}` : ''}`) }] });
    } else for (const [field, title] of [['parameters', 'FedRAMP-defined assignments and selections'], ['additional_requirements', 'Additional requirements and guidance'], ['parameter_marker', 'Publisher parameter markers'], ['monitoring_periodicity', 'Continuous monitoring periodicity']]) {
      sections.push({ id: field, title, structured_content: [{ type: 'unordered_list', items: rows.filter((row) => row[field]).map((row) => `${row.control_id}: ${row[field]}`) }] });
    }
    record.metadata.document_sections = [
      { id: 'legacy-notice', title: 'Legacy workbook', structured_content: [{ type: 'paragraph', text: reviewed.legacy_notice }] },
      ...sections,
      { id: 'workbook', title: 'Publisher workbook', structured_content: [{ type: 'paragraph', text: `[Open the legacy FedRAMP workbook (XLSX)](${reviewed.source.url})` }] },
    ];
  }
  catalog.publisher_evidence = reviewed.source;
  return catalog;
}

export function buildFips199Catalog(snapshotDate) {
  const catalog = publicCatalog(FIPS_199_SOURCE, snapshotDate, [
    {
      id: 'FIPS-199-LOW',
      type: 'fips-199-impact-category',
      framework: 'fips-199',
      title: 'Low Impact',
      family: 'Security Categorization',
      description: 'Potential impact is low when a loss of confidentiality, integrity, or availability could be expected to have a limited adverse effect on organizational operations, organizational assets, or individuals.',
      locator: 'fips-199#low-impact',
      metadata: {
        relationships: [
          { target_catalog: 'nist-800-53b', target_id: 'LOW', relationship_type: 'selects' },
        ],
      },
    },
    {
      id: 'FIPS-199-MODERATE',
      type: 'fips-199-impact-category',
      framework: 'fips-199',
      title: 'Moderate Impact',
      family: 'Security Categorization',
      description: 'Potential impact is moderate when a loss of confidentiality, integrity, or availability could be expected to have a serious adverse effect on organizational operations, organizational assets, or individuals.',
      locator: 'fips-199#moderate-impact',
      metadata: {
        relationships: [
          { target_catalog: 'nist-800-53b', target_id: 'MODERATE', relationship_type: 'selects' },
        ],
      },
    },
    {
      id: 'FIPS-199-HIGH',
      type: 'fips-199-impact-category',
      framework: 'fips-199',
      title: 'High Impact',
      family: 'Security Categorization',
      description: 'Potential impact is high when a loss of confidentiality, integrity, or availability could be expected to have a severe or catastrophic adverse effect on organizational operations, organizational assets, or individuals.',
      locator: 'fips-199#high-impact',
      metadata: {
        relationships: [
          { target_catalog: 'nist-800-53b', target_id: 'HIGH', relationship_type: 'selects' },
        ],
      },
    },
  ]);
  const reviewed = JSON.parse(readFileSync(new URL('../../data/curated/fips-199-impact.json', import.meta.url), 'utf8'));
  for (const record of catalog.records) {
    const level = record.id.replace('FIPS-199-', '');
    const paragraph = (text) => ({ type: 'paragraph', text });
    record.metadata.document_sections = [
      ...Object.entries(reviewed.cells).map(([objective, cell]) => ({ id: objective.toLowerCase(), title: objective,
        structured_content: [paragraph(cell.definition), paragraph(cell[level])] })),
      { id: 'information-type', title: 'Information type categorization', structured_content: [paragraph(reviewed.information_type.format), paragraph(reviewed.information_type.footnote_4)] },
      { id: 'system', title: 'System categorization', structured_content: [reviewed.system.aggregation, reviewed.system.format, reviewed.system.minimum, reviewed.system.footnote_5].map(paragraph) },
      { id: 'example-4', title: 'NIST example 4', structured_content: [paragraph(reviewed.system.example_4)] },
      { id: 'example-5', title: 'NIST example 5: management adjustment', structured_content: [paragraph(reviewed.system.example_5)] },
      { id: 'source', title: 'Publication', structured_content: [paragraph(`[FIPS 199, Table 1, printed page ${reviewed.table_1_printed_page}](${reviewed.publication_url}#page=${reviewed.table_1_pdf_page})`)] },
    ];
    record.metadata.relationships = record.metadata.relationships.map((relationship) => ({ ...relationship,
      publication_status: 'editorial', provenance_class: 'control_atlas_derived', confidence: 'derived',
      rationale: 'Control Atlas navigation to the baseline for review and tailoring; no baseline is selected automatically.',
    }));
  }
  catalog.publisher_evidence = { url: reviewed.publication_url, sha256: `sha256:${reviewed.sha256}`, byte_length: reviewed.bytes };
  return catalog;
}

export function buildFips200Catalog(snapshotDate) {
  const selected = JSON.parse(readFileSync(new URL('../../data/curated/fips-200-requirements.json', import.meta.url), 'utf8'));
  if (selected.requirements.length !== 17 || new Set(selected.requirements.map((row) => row.id)).size !== 17) {
    throw new Error('FIPS 200 must retain all 17 minimum security requirement areas');
  }
  return publicCatalog(FIPS_200_SOURCE, snapshotDate, selected.requirements.map((row) => ({
    id: row.id, type: 'fips-200-requirement', framework: 'fips-200',
    title: row.heading.replace(/ \([A-Z]{2}\)$/, ''), family: 'Minimum Security Requirements',
    description: row.requirement, locator: `FIPS 200, section 3, ${row.heading}, PDF page ${row.pdf_page}`,
    metadata: { source_pages: [row.pdf_page], relationships: [{
      target_catalog: 'nist-800-53', target_id: `FAMILY-${row.id}`, relationship_type: 'references',
      publication_status: 'editorial', provenance_class: 'control_atlas_derived', confidence: 'derived',
      rationale: 'Control Atlas navigation to the similarly named SP 800-53 family. This is not a publisher crosswalk or a requirement-to-control equivalence.',
    }] },
  })));
}

export function buildNist80053BBaselineCatalog(snapshotDate, profiles) {
  const catalog = publicCatalog(NIST_800_53B_SOURCE, snapshotDate, [
    { id: 'LOW', type: 'nist-800-53b-baseline', framework: 'nist-800-53b', title: 'Low Impact Baseline', family: 'NIST SP 800-53B Baselines', description: 'NIST SP 800-53B low impact baseline for federal information systems.', locator: 'sp800-53b#low' },
    { id: 'MODERATE', type: 'nist-800-53b-baseline', framework: 'nist-800-53b', title: 'Moderate Impact Baseline', family: 'NIST SP 800-53B Baselines', description: 'NIST SP 800-53B moderate impact baseline for federal information systems.', locator: 'sp800-53b#moderate' },
    { id: 'HIGH', type: 'nist-800-53b-baseline', framework: 'nist-800-53b', title: 'High Impact Baseline', family: 'NIST SP 800-53B Baselines', description: 'NIST SP 800-53B high impact baseline for federal information systems.', locator: 'sp800-53b#high' },
    { id: 'PRIVACY', type: 'nist-800-53b-baseline', framework: 'nist-800-53b', title: 'Privacy Baseline', family: 'NIST SP 800-53B Baselines', description: 'NIST SP 800-53B privacy baseline for federal information systems.', locator: 'sp800-53b#privacy' },
  ]);
  if (!Array.isArray(profiles) || profiles.length !== catalog.records.length) throw new Error('All four admitted NIST baseline profiles are required');
  for (const record of catalog.records) {
    const matches = profiles.filter((profile) => profile.url?.endsWith(`/NIST_SP-800-53_rev5_${record.id}-baseline_profile.json`));
    if (matches.length !== 1) throw new Error(`Missing or duplicate NIST baseline profile: ${record.id}`);
    const profile = matches[0];
    record.source.locator = profile.url;
    record.source.version = profile.publisher_version;
    record.metadata = {
      primary_artifact_id: `artifact-nist-800-53b-${record.id.toLowerCase()}-profile`,
      publisher_baseline_title: profile.label,
    };
    const titleVersion = profile.label?.match(/Revision\s*([\d.]+)/i)?.[1];
    if (titleVersion && titleVersion !== profile.publisher_version) record.metadata.source_warnings = [
      `Publisher profile title declares Revision ${titleVersion} while metadata.version declares ${profile.publisher_version}. Both publisher values are preserved.`,
    ];
  }
  return catalog;
}

export function buildRmfCatalog(snapshotDate) {
  const reviewed = JSON.parse(readFileSync(new URL('../../data/curated/rmf-tasks.json', import.meta.url), 'utf8'));
  const catalog = publicCatalog(NIST_800_37_SOURCE, snapshotDate, [
    {
      id: 'RMF-PREPARE',
      type: '800-37-step',
      framework: '800-37',
      title: 'Prepare',
      family: 'Risk Management Framework',
      description: 'Carry out essential activities to prepare the organization and system for managing security and privacy risk using the RMF.',
      locator: 'sp800-37#prepare',
      metadata: {
        relationships: [
          { target_catalog: 'fips-200', target_id: 'AC', relationship_type: 'references' },
        ],
      },
    },
    {
      id: 'RMF-CATEGORIZE',
      type: '800-37-step',
      framework: '800-37',
      title: 'Categorize',
      family: 'Risk Management Framework',
      description: 'Categorize the system and the information processed, stored, and transmitted by the system based on impact analysis.',
      locator: 'sp800-37#categorize',
      metadata: {
        relationships: [
          { target_catalog: 'fips-199', target_id: 'FIPS-199-LOW', relationship_type: 'uses' },
          { target_catalog: 'fips-199', target_id: 'FIPS-199-MODERATE', relationship_type: 'uses' },
          { target_catalog: 'fips-199', target_id: 'FIPS-199-HIGH', relationship_type: 'uses' },
        ],
      },
    },
    {
      id: 'RMF-SELECT',
      type: '800-37-step',
      framework: '800-37',
      title: 'Select',
      family: 'Risk Management Framework',
      description: 'Select an initial set of security and privacy controls for the system and tailor them as needed.',
      locator: 'sp800-37#select',
      metadata: {
        relationships: [
          { target_catalog: 'nist-800-53b', target_id: 'LOW', relationship_type: 'selects' },
          { target_catalog: 'nist-800-53b', target_id: 'MODERATE', relationship_type: 'selects' },
          { target_catalog: 'nist-800-53b', target_id: 'HIGH', relationship_type: 'selects' },
          { target_catalog: 'nist-800-53b', target_id: 'PRIVACY', relationship_type: 'selects' },
        ],
      },
    },
    {
      id: 'RMF-IMPLEMENT',
      type: '800-37-step',
      framework: '800-37',
      title: 'Implement',
      family: 'Risk Management Framework',
      description: 'Implement the selected controls within the system and organization and document how they are deployed.',
      locator: 'sp800-37#implement',
      metadata: {
        relationships: [
          { target_catalog: 'nist-800-53', target_id: 'FAMILY-AC', relationship_type: 'uses' },
        ],
      },
    },
    {
      id: 'RMF-ASSESS',
      type: '800-37-step',
      framework: '800-37',
      title: 'Assess',
      family: 'Risk Management Framework',
      description: 'Assess the implemented controls to determine if they are effective and producing the intended outcomes.',
      locator: 'sp800-37#assess',
      metadata: {
        relationships: [
          { target_catalog: 'nist-800-53', target_id: 'FAMILY-AC', relationship_type: 'uses' },
        ],
      },
    },
    {
      id: 'RMF-AUTHORIZE',
      type: '800-37-step',
      framework: '800-37',
      title: 'Authorize',
      family: 'Risk Management Framework',
      description: 'Determine if the remaining risk is acceptable and authorize the system or common controls for operation.',
      locator: 'sp800-37#authorize',
      metadata: {
        relationships: [
          { target_catalog: 'nist-800-53b', target_id: 'LOW', relationship_type: 'applies_to' },
          { target_catalog: 'nist-800-53b', target_id: 'MODERATE', relationship_type: 'applies_to' },
          { target_catalog: 'nist-800-53b', target_id: 'HIGH', relationship_type: 'applies_to' },
        ],
      },
    },
    {
      id: 'RMF-MONITOR',
      type: '800-37-step',
      framework: '800-37',
      title: 'Monitor',
      family: 'Risk Management Framework',
      description: 'Continuously monitor controls and system changes to maintain ongoing awareness of risk and security posture.',
      locator: 'sp800-37#monitor',
      metadata: {
        relationships: [
          { target_catalog: 'nist-800-53', target_id: 'FAMILY-AC', relationship_type: 'uses' },
        ],
      },
    },
  ]);
  const stepIds = { P: 'PREPARE', C: 'CATEGORIZE', S: 'SELECT', I: 'IMPLEMENT', A: 'ASSESS', R: 'AUTHORIZE', M: 'MONITOR' };
  for (const step of catalog.records) {
    step.metadata.relationships = step.metadata.relationships.map((relationship) => ({ ...relationship,
      publication_status: 'editorial', provenance_class: 'control_atlas_derived', confidence: 'derived',
      rationale: 'Control Atlas navigation to related guidance.',
    }));
  }
  if (reviewed.tasks.length !== 47 || new Set(reviewed.tasks.map((task) => task.id)).size !== 47) {
    throw new Error('SP 800-37 Rev. 2 must retain all 47 chapter 3 tasks');
  }
  for (const task of reviewed.tasks) {
    const parent = catalog.records.find((record) => record.id === `RMF-${stepIds[task.id[0]]}`);
    if (!parent || !task.task || !task.inputs || !task.outputs || !task.primary || !task.outcomes.length) {
      throw new Error(`Incomplete SP 800-37 task: ${task.id}`);
    }
    const taskLocator = `${reviewed.publication.url}#page=${task.page}`;
    const sections = [
      ...(task.optional ? [{ id: 'optional', title: 'Optional task', structured_content: [{ type: 'paragraph', text: 'NIST identifies this task as optional.' }] }] : []),
      { id: 'outcomes', title: 'Outcomes', structured_content: [{ type: 'unordered_list', items: task.outcomes }] },
      ...[['inputs', 'Expected inputs'], ['outputs', 'Expected outputs'], ['primary', 'Primary responsibility']]
        .map(([field, title]) => ({ id: field, title, structured_content: [{ type: 'paragraph', text: task[field] }] })),
      { id: 'source', title: 'Publication', structured_content: [{ type: 'paragraph', text: `[SP 800-37 Rev. 2, printed page ${task.printed_page}](${taskLocator})` }] },
    ];
    catalog.records.push({
      id: task.id, type: 'rmf_task', framework: '800-37', title: task.heading,
      family: parent.title, description: task.task,
      metadata: { rmf_step_id: parent.id, document_sections: sections, source_pages: [task.page, task.end] },
      source: source(NIST_800_37_SOURCE, snapshotDate, taskLocator),
    });
    parent.metadata.document_sections ||= [{ id: 'tasks', title: 'Tasks', structured_content: [{ type: 'ordered_list', items: [] }] }];
    parent.metadata.document_sections[0].structured_content[0].items.push(`[${task.id}: ${task.heading}](#${task.id})`);
    parent.metadata.relationships.push({ target_catalog: 'nist-800-37', target_id: task.id,
      relationship_type: 'describes', source_locator: taskLocator,
      rationale: `SP 800-37 Rev. 2 places task ${task.id} in the ${parent.title} step.` });
  }
  catalog.publisher_evidence = reviewed.publication;
  // The single publication owns every task. Keep dates and page locators on
  // each record and inherit its identity from the catalog's canonical owner.
  for (const record of catalog.records) {
    if (record.source.key !== catalog.source_key) throw new Error('Conflicting RMF publication identity');
    const recordSource = { ...record.source };
    delete recordSource.key;
    record.source = recordSource;
  }
  return catalog;
}

export function buildCmmcPublicCatalog(snapshotDate) {
  const selected = JSON.parse(readFileSync(new URL('../../data/curated/cmmc-selected-requirements.json', import.meta.url), 'utf8'));
  if (selected.level_3.requirements.length !== 24 || selected.level_1.requirements.length !== 15) {
    throw new Error('CMMC selection must retain 24 Level 3 requirements and 15 FAR clauses');
  }
  const practices = [1, 3].flatMap((level) => selected[`level_${level}`].requirements.map((requirement) => ({
    id: requirement.id, type: 'requirement', framework: 'cmmc', title: requirement.id,
    family: `CMMC Level ${level}`, description: requirement.description, locator: requirement.locator,
    metadata: {
      program_level: `LEVEL-${level}`,
      publisher_context: level === 3
        ? '32 CFR 170.14(c)(4), Table 1: selected NIST SP 800-172, February 2021, with DoD-assigned parameters. These are additional to Level 2.'
        : 'FAR 52.204-21(b)(1).',
      ...(level === 3 ? { selected_requirement: requirement.selected_requirement, dod_parameters: requirement.dod_parameters } : {}),
    },
  })));
  return publicCatalog(CMMC_SOURCE, snapshotDate, [
    { id: 'LEVEL-1', type: 'cmmc-level', framework: 'cmmc', title: 'CMMC Level 1', family: 'CMMC 2.0 Levels', description: 'Safeguarding Federal Contract Information using the 15 requirements in FAR 52.204-21.', locator: '32-CFR-170.14(c)(2)', metadata: { dependencies: ['FAR 52.204-21'] } },
    { id: 'LEVEL-2', type: 'cmmc-level', framework: 'cmmc', title: 'CMMC Level 2', family: 'CMMC 2.0 Levels', description: 'Protecting Controlled Unclassified Information using the 110 requirements in NIST SP 800-171 Revision 2.', locator: '32-CFR-170.14(c)(3)', metadata: { dependencies: ['NIST SP 800-171 Rev. 2'], requires_800_171_rev: 'rev2' } },
    { id: 'LEVEL-3', type: 'cmmc-level', framework: 'cmmc', title: 'CMMC Level 3', family: 'CMMC 2.0 Levels', description: 'Level 3 adds the 24 requirements selected in 32 CFR 170.14(c)(4), Table 1, from NIST SP 800-172, February 2021, with DoD-assigned parameters. The 110 Level 2 requirements still apply. This selection does not refer to SP 800-172 Revision 3.', locator: '32-CFR-170.14(c)(4)', metadata: { dependencies: ['NIST SP 800-171 Rev. 2', 'NIST SP 800-172, February 2021, Table 1 selections only'], requires_800_171_rev: 'rev2' } },
    ...practices,
  ]);
}

function cuiCategoryId(slug) {
  return `CATEGORY-${String(slug).toUpperCase().replace(/[^A-Z0-9]+/g, '-')}`;
}

// spec §7 — real NARA CUI Registry categories, subcategories, markings,
// authorities, Basic/Specified status, and sanctions, read from the manifest
// scripts/fetch-nara-cui-registry.mjs produces (real HTML-table extraction
// from archives.gov/cui/registry, not hand-authored). Falls back to an empty
// list (anchors only) if the manifest hasn't been fetched yet in this
// environment, so the catalog build never throws on a missing file.
function loadNaraCuiCategories(registryManifestPath) {
  if (!registryManifestPath) return [];
  try {
    const manifest = JSON.parse(readFileSync(registryManifestPath, 'utf8'));
    return (manifest.results || []).filter((entry) => entry.status === 'OK');
  } catch {
    return [];
  }
}

export function buildCuiPolicyCatalog(snapshotDate, registryManifestPath) {
  const anchors = [
    {
      id: 'CUI-PROGRAM',
      type: 'cui-policy',
      framework: 'cui-policy',
      title: 'CUI Program',
      family: 'Controlled Unclassified Information',
      description: 'The CUI Program is the executive branch-wide program to standardize CUI handling across federal agencies.',
      source: source(ISOO_CUI_SOURCE, snapshotDate, '32-cfr-part-2002#cui-program'),
    },
    {
      id: 'CUI-BASIC',
      type: 'cui-policy',
      framework: 'cui-policy',
      title: 'CUI Basic',
      family: 'Controlled Unclassified Information',
      description: 'CUI Basic covers information for which the underlying authority does not specify handling controls beyond the uniform CUI controls.',
      source: source(NARA_CUI_SOURCE, snapshotDate, 'registry/category-list#cui-basic'),
    },
    {
      id: 'CUI-SPECIFIED',
      type: 'cui-policy',
      framework: 'cui-policy',
      title: 'CUI Specified',
      family: 'Controlled Unclassified Information',
      description: 'CUI Specified covers information whose underlying authority provides specific handling or dissemination controls.',
      source: source(NARA_CUI_SOURCE, snapshotDate, 'registry/category-list#cui-specified'),
    },
  ];

  const rule = JSON.parse(readFileSync(new URL('../../data/curated/cui-regulation-context.json', import.meta.url), 'utf8'));
  for (const record of anchors) {
    const definitions = rule.sections[0].paragraphs.filter(paragraph => record.id === 'CUI-PROGRAM'
      || paragraph.label === (record.id === 'CUI-BASIC' ? '(j)' : '(r)'));
    record.metadata = { document_sections: rule.sections.map(section => ({
      id: `part-${section.id}`, title: `32 CFR ${section.id}: ${section.title}`,
      structured_content: [
        ...(section.id === '2002.4' ? definitions : section.paragraphs).map(paragraph => ({ type: 'paragraph', text: paragraph.text })),
        { type: 'paragraph', text: `Retained edition ${rule.source.edition}. [Open ${section.title.toLowerCase()} in the rule](${section.url})` },
      ], source: rule.source,
    })) };
  }

  const categories = loadNaraCuiCategories(registryManifestPath).map((entry) => {
    // MIXED categories have at least one Basic-tier authority alongside
    // Specified ones; UNKNOWN means the detail page had no safeguarding-
    // authority table to classify from (real gap on NARA's page, not ours).
    const parentDesignation =
      entry.designation === 'CUI-SPECIFIED' ? 'CUI-SPECIFIED'
      : entry.designation === 'CUI-BASIC' ? 'CUI-BASIC'
      : 'CUI-PROGRAM';
    return {
      id: cuiCategoryId(entry.slug),
      type: 'cui-category',
      framework: 'cui-policy',
      title: entry.title,
      family: entry.grouping,
      description: entry.description || entry.title,
      source: source(NARA_CUI_SOURCE, entry.retrieved_at || snapshotDate, entry.detail_url),
      metadata: {
        parent_designation: parentDesignation,
        designation: entry.designation,
        banner_marking: entry.banner_marking,
        ...(entry.banner_marking_context ? { banner_marking_context: entry.banner_marking_context } : {}),
        category_marking: entry.category_marking,
        alternative_banner_markings: entry.alternative_banner_markings,
        authorities: entry.authorities.map((authority) => {
          const raw = authority.authority_url;
          if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return authority;
          const base = new URL(entry.detail_url);
          if (base.protocol !== 'https:' || base.hostname !== 'www.archives.gov') return authority;
          return { ...authority, authority_url: new URL(raw, base).href, publisher_authority_url: raw };
        }),
        detail_url: entry.detail_url,
        last_modified: entry.last_modified,
        sha256: entry.sha256,
        byte_length: entry.byte_length,
        ...(entry.detail_status === 'UNKNOWN' ? { source_warnings: [entry.detail_unavailable_reason, entry.identity_evidence] } : {}),
      },
    };
  });

  return {
    schema_version: '1.0',
    source_key: ISOO_CUI_SOURCE,
    records: [...anchors, ...categories],
  };
}

export function buildDodRaiPublicCatalog(snapshotDate) {
  const reviewed = JSON.parse(readFileSync(new URL('../../data/curated/dod-rai-guidance.json', import.meta.url), 'utf8'));
  const citation = { id: 'source', title: 'Toolkit', structured_content: [{ type: 'paragraph', text: `[Open AI Assurance Toolkit](${reviewed.source.url})` }] };
  const sequence = { id: 'shield', title: 'SHIELD sequence', structured_content: [{ type: 'ordered_list', items: reviewed.shield.map((step) => `[${step.title}](#${step.id})`) }] };
  const references = Object.fromEntries(reviewed.shield.map((step) => [step.id.toLowerCase(), `dod-rai:${step.id}`]));
  const catalog = publicCatalog(DOD_RAI_SOURCE, snapshotDate, [
    ...reviewed.principles.map((principle) => ({
      id: principle.id, type: 'rai-toolkit-principle', framework: 'dod-rai', title: principle.title,
      family: 'Toolkit Focus Principles', description: principle.description,
      locator: `executive-summary:principle:${principle.title}`,
      metadata: { document_sections: [
        ...(principle.id === 'PRINCIPLE-TOOLS' ? [{ id: 'activity-examples', title: 'Examples from public AIA activities', structured_content: [
          { type: 'unordered_list', items: reviewed.activity_examples.map((entry) => `${entry.activity}: ${entry.tool}`) },
          { type: 'paragraph', text: `[Browse the public activities and tools list](${reviewed.activity_evidence.url})` },
        ] }] : []), citation,
      ] },
    })),
    ...reviewed.shield.map((step) => ({
      id: step.id, type: 'rai-shield-activity', framework: 'dod-rai', title: step.title,
      family: 'SHIELD Activities', description: reviewed.concern_context,
      locator: `executive-summary:SHIELD:${step.title}`,
      metadata: { publisher_control_references: references, document_sections: [
        { id: 'atlas-example', title: 'Control Atlas example', structured_content: [
          { type: 'paragraph', text: step.atlas_example.text },
        ] }, sequence,
        { id: 'tools', title: 'Activities and tools', structured_content: [{ type: 'paragraph', text: `[Browse the public activities and tools list](${reviewed.activity_evidence.url})` }] }, citation,
      ] },
    })),
  ]);
  for (const record of catalog.records) record.source.artifact_id = reviewed.source.artifact_id;
  catalog.publisher_evidence = { ...reviewed.source, activity_examples: reviewed.activity_evidence };
  return catalog;
}

function capabilityRecordId(rawId) {
  return `CAP-${String(rawId).replace('.', '-')}`;
}

function activityRecordId(rawId) {
  return `ACT-${String(rawId).replace(/\./g, '-')}`;
}

export function buildDodZeroTrustCatalog(snapshotDate, curatedRoot) {
  const readJson = (filename) => JSON.parse(readFileSync(join(curatedRoot, filename), 'utf8'));
  const taxonomy = readJson('taxonomy.json');
  const capabilitiesDoc = readJson('capabilities.json');
  const activitiesDoc = readJson('activities.json');
  const records = [];

  for (const tenet of taxonomy.tenets) {
    records.push({
      id: tenet.id,
      type: 'zt_tenet',
      framework: 'dod-zt',
      title: tenet.title,
      family: 'Zero Trust Tenets',
      description: tenet.description,
      locator: tenet.locator,
      source: source(tenet.source_key || DOD_ZT_RA_SOURCE, snapshotDate, tenet.locator),
      metadata: { source_fragments: tenet.source_fragments || [] },
    });
  }

  for (const pillar of taxonomy.pillars) {
    records.push({
      id: pillar.id,
      type: 'zt_pillar',
      framework: 'dod-zt',
      title: pillar.title,
      family: pillar.family || 'Zero Trust Pillars',
      description: pillar.description,
      locator: pillar.locator,
      source: source(pillar.source_key || DOD_ZT_RA_SOURCE, snapshotDate, pillar.locator),
      metadata: {
        pillar_number: pillar.number || null,
        source_fragments: pillar.source_fragments || [],
      },
    });
  }

  for (const doc of taxonomy.documents.filter((entry) => entry.atlas_role === 'primary_publication')) {
    records.push({
      id: doc.id,
      type: 'zt_document',
      framework: 'dod-zt',
      title: doc.title,
      family: 'Zero Trust Documents',
      description: doc.description,
      locator: doc.locator,
      source: source(doc.source_key, snapshotDate, doc.locator),
      metadata: {
        atlas_role: doc.atlas_role,
        document_sections: doc.document_sections || [],
        source_fragments: doc.description_source_fragments || [],
        disambiguation: doc.disambiguation || null,
        relationships: (doc.relationships || []).map((relationship) => ({
          ...relationship,
          rationale: `${doc.title} references ${relationship.target_id}.`,
        })),
        page_count: doc.page_count,
        checksum: doc.checksum,
        source_url: doc.source_url,
      },
    });
  }

  for (const capability of capabilitiesDoc.records) {
    const id = capabilityRecordId(capability.id);
    records.push({
      id,
      type: 'zt_capability',
      framework: 'dod-zt',
      title: `${capability.id} ${capability.title}`,
      family: capability.pillar_name || capability.pillar_id,
      description: [capability.description, capability.outcome, capability.impact].filter(Boolean).join(' '),
      locator: capability.locator,
      source: source(capability.source_key || DOD_ZT_CAPABILITIES_SOURCE, snapshotDate, capability.locator),
      metadata: {
        capability_id: capability.id,
        pillar_id: capability.pillar_id,
        level: capability.level,
        outcome: capability.outcome,
        impact: capability.impact,
        associated_activities: capability.associated_activities || [],
        source_fragments: capability.source_fragments || [],
      },
    });
  }

  for (const activity of activitiesDoc.records) {
    const capabilityId = capabilityRecordId(activity.capability_id);
    records.push({
      id: activityRecordId(activity.id),
      type: 'zt_activity',
      framework: 'dod-zt',
      title: `${activity.id} ${activity.title}`,
      family: 'Zero Trust Activities',
      description: [activity.description, activity.outcomes, activity.end_state].filter(Boolean).join('\n\n'),
      locator: activity.locator,
      source: source(activity.source_key || DOD_ZT_CAPABILITIES_SOURCE, snapshotDate, activity.locator),
      metadata: {
        activity_id: activity.id,
        capability_id: capabilityId,
        level: activity.level,
        pillar: activity.pillar,
        responsibility: activity.responsibility || null,
        activity_type: activity.activity_type,
        duration: activity.duration || null,
        outcomes: activity.outcomes || null,
        end_state: activity.end_state || null,
        predecessors: activity.predecessors || [],
        successors: activity.successors || [],
        operational_technology: activity.operational_technology === true,
        source_fragments: activity.source_fragments || [],
      },
    });
  }

  return { schema_version: '1.0', source_key: DOD_ZT_RA_SOURCE, record_count: records.length, records };
}

function normalizedNistTarget(mapping) {
  if (mapping.mapping_kind === 'csf_1_1') {
    return { target_catalog: 'nist-csf-1.1', target_id: mapping.target_id };
  }
  if (mapping.mapping_kind === 'critical_software') {
    return { target_catalog: 'nist-critical-software', target_id: mapping.target_id };
  }
  if (mapping.mapping_kind === 'csf_2') {
    return {
      target_catalog: 'csf-2',
      target_id: /-\d+$/.test(mapping.target_id) ? mapping.target_id : `CATEGORY-${mapping.target_id}`,
    };
  }
  if (mapping.mapping_kind === 'sp_800_53') {
    const match = mapping.target_id.match(/^([A-Z]{2,3})-0*(\d+)(?:\(0*(\d+)\))?$/);
    if (!match) return null;
    return { target_catalog: 'nist-800-53', target_id: `${match[1]}-${match[2]}${match[3] ? `.${match[3]}` : ''}` };
  }
  throw new Error(`Unsupported NIST mapping kind ${mapping.mapping_kind}: ${mapping.id}`);
}

function artifactIdsFromFragments(fragments = []) {
  return [...new Set(
    fragments
      .map((fragment) => fragment?.source_key)
      .filter(Boolean)
      .map((sourceKey) => `artifact-${sourceKey}`),
  )];
}

function nistBuildArtifactIds(build) {
  const prefix = `artifact-nist-sp-1800-35-${build.code.toLowerCase()}`;
  return [`${prefix}-architecture`, `${prefix}-guide`];
}

export function buildNistZeroTrustCatalog(snapshotDate, curatedRoot) {
  const readJson = (filename) => JSON.parse(readFileSync(join(curatedRoot, filename), 'utf8'));
  const core = readJson('sp800-207-core.json');
  const cloudNative = readJson('sp800-207a-core.json');
  const overview = readJson('sp1800-35-overview.json');
  const builds = readJson('sp1800-35-builds.json').records;
  const mappings = readJson('mappings.json').records;
  const workbookManifest = readJson('structured-source-manifest.json');
  const records = [
    {
      id: 'SP800-207',
      type: 'zt_publication',
      framework: 'nist-zt',
      title: core.overview.title,
      family: 'NIST Zero Trust Publications',
      description: core.overview.description,
      locator: core.overview.locator,
      source: source(NIST_ZT_SOURCE, snapshotDate, core.overview.locator),
      metadata: { parent_id: 'CATALOG', source_fragments: core.overview.source_fragments },
    },
  ];
  records.push({
    id: 'SP800-207A',
    type: 'zt_publication',
    framework: 'nist-zt',
    title: cloudNative.overview.title,
    family: 'NIST Zero Trust Publications',
    description: cloudNative.overview.description,
    locator: cloudNative.overview.locator,
    source: source('nist-sp-800-207a', snapshotDate, cloudNative.overview.locator),
    metadata: {
      parent_id: 'CATALOG',
      source_fragments: cloudNative.overview.source_fragments,
      primary_artifact_id: 'artifact-nist-sp-800-207a',
      relationships: [{
        target_catalog: 'nist-zt',
        target_id: 'SP800-207',
        relationship_type: 'extends',
        source_id: 'nist-sp-800-207a',
        source_locator: cloudNative.overview.locator,
        rationale: 'NIST SP 800-207A applies the SP 800-207 zero trust model to cloud-native applications in multi-location environments.',
      }],
    },
  });
  const abstractBlocks = overview.sections.flatMap((section) => section.structured_content)
    .filter((block) => block.type === 'paragraph' && /zero trust architecture/i.test(block.text || ''));
  records.push({
    id: 'SP1800-35',
    type: 'zt_publication',
    framework: 'nist-zt',
    title: 'NIST SP 1800-35 Implementing a Zero Trust Architecture',
    family: 'NIST Zero Trust Publications',
    description: abstractBlocks.slice(0, 2).map((block) => block.text).join(' '),
    locator: 'https://pages.nist.gov/zero-trust-architecture/',
    source: source(NIST_ZT_IMPLEMENTATION_SOURCE, snapshotDate, 'https://pages.nist.gov/zero-trust-architecture/'),
    metadata: {
      structured_content: abstractBlocks.slice(0, 2),
      parent_id: 'CATALOG',
      source_fragments: overview.sections.flatMap((section) => section.source_fragments)
        .filter((fragment) => abstractBlocks.some((block) => block.text === fragment.text)),
    },
  });

  for (const tenet of core.tenets) {
    records.push({
      id: tenet.id,
      type: 'zt_tenet',
      framework: 'nist-zt',
      title: tenet.title,
      family: 'SP 800-207 Tenets',
      description: tenet.description,
      locator: tenet.locator,
      source: source(NIST_ZT_SOURCE, snapshotDate, tenet.locator),
      metadata: { parent_id: 'SP800-207', tenet_number: tenet.number, source_fragments: tenet.source_fragments },
    });
  }
  for (const component of core.components) {
    records.push({
      id: component.id,
      type: 'zt_logical_component',
      framework: 'nist-zt',
      title: component.title,
      family: component.component_class === 'core' ? 'Core Logical Components' : 'Supporting Logical Components',
      description: component.description,
      locator: component.locator,
      source: source(NIST_ZT_SOURCE, snapshotDate, component.locator),
      metadata: { parent_id: 'SP800-207', component_class: component.component_class, source_fragments: component.source_fragments },
    });
  }
  for (const requirement of cloudNative.requirements) {
    records.push({
      id: `SP800207A-${requirement.id}`,
      type: 'zt_cloud_native_requirement',
      framework: 'nist-zt',
      title: `${requirement.id} ${requirement.title}`,
      family: requirement.id.startsWith('ID-SEG')
        ? 'Identity-Based Segmentation Policies'
        : requirement.id.startsWith('MON-CNA')
          ? 'Cloud-Native Monitoring Requirements'
          : 'Monitoring Data Uses',
      description: requirement.description,
      locator: requirement.locator,
      source: source('nist-sp-800-207a', snapshotDate, requirement.locator),
      metadata: {
        parent_id: 'SP800-207A',
        publisher_identifier: requirement.id,
        source_fragments: requirement.source_fragments,
        primary_artifact_id: 'artifact-nist-sp-800-207a',
      },
    });
  }
  for (const build of builds) {
    const summary = build.architecture_sections.flatMap((section) => section.structured_content)
      .find((block) => block.type === 'paragraph' && !/^Note$/.test(block.text || '') && !/supplementary material/.test(block.text || ''));
    records.push({
      id: build.id,
      type: 'zt_build',
      framework: 'nist-zt',
      title: build.title,
      family: 'SP 1800-35 Example Implementations',
      description: summary?.text || build.title,
      locator: build.architecture_url,
      source: source(NIST_ZT_IMPLEMENTATION_SOURCE, snapshotDate, build.architecture_url),
      metadata: {
        parent_id: 'SP1800-35',
        build_code: build.code,
        architecture_sections: build.architecture_sections,
        implementation_sections: build.implementation_sections,
        media: build.media,
        related_build_codes: build.related_build_codes,
        implementation_guide_url: build.implementation_guide_url,
        source_pages: build.source_pages,
        contributing_artifact_ids: nistBuildArtifactIds(build),
      },
    });
  }

  const collaboratorContext = overview.sections
    .flatMap((section) => section.source_fragments)
    .find((fragment) => /Technology Collaborators who participated in this project/.test(fragment.text || ''));
  if (!collaboratorContext) throw new Error('NIST SP 1800-35 technology collaborator context is missing');
  const collaboratorRoster = overview.sections.flatMap((section) => section.source_fragments)
    .filter((fragment) => {
      const match = /:block-(\d+)$/.exec(fragment.locator || '');
      return fragment.source_key === NIST_ZT_IMPLEMENTATION_SOURCE
        && match
        && Number(match[1]) >= 189
        && Number(match[1]) <= 212;
    });
  if (collaboratorRoster.length !== 24) {
    throw new Error(`Expected 24 NIST SP 1800-35 technology collaborators, found ${collaboratorRoster.length}`);
  }
  for (const collaborator of collaboratorRoster) {
    records.push({
      id: stableId('COLLABORATOR', collaborator.text),
      type: 'zt_collaborator',
      framework: 'nist-zt',
      title: collaborator.text,
      family: 'SP 1800-35 Technology Collaborators',
      description: collaboratorContext.text,
      locator: collaborator.locator,
      source: source(NIST_ZT_IMPLEMENTATION_SOURCE, snapshotDate, collaborator.locator),
      metadata: {
        parent_id: 'SP1800-35',
        publisher_context: collaboratorContext.text,
        source_fragments: [collaborator],
        contributing_artifact_ids: artifactIdsFromFragments([collaborator]),
      },
    });
  }

  const aggregate = new Map();
  for (const mapping of mappings) {
    const collaborator = mapping.collaborator;
    const key = collaborator
      ? `product\0${collaborator}\0${mapping.product}\0${mapping.architecture_component}\0${mapping.component_function}`
      : `reference\0${mapping.architecture_component}\0${mapping.component_function}`;
    if (!aggregate.has(key)) {
      aggregate.set(key, {
        collaborator,
        product: mapping.product,
        architecture_component: mapping.architecture_component,
        component_function: mapping.component_function,
        mappings: [],
        source_fragments: [],
      });
    }
    const entry = aggregate.get(key);
    entry.mappings.push(mapping);
    entry.source_fragments.push(...mapping.source_fragments);
  }
  const mappingContributors = new Map();
  for (const entry of aggregate.values()) {
    if (!entry.collaborator) continue;
    const id = stableId('MAPPING-CONTRIBUTOR', entry.collaborator);
    if (!mappingContributors.has(id)) mappingContributors.set(id, { id, name: entry.collaborator, fragment: entry.source_fragments[0] });
  }
  for (const contributor of mappingContributors.values()) {
    records.push({
      id: contributor.id,
      type: 'zt_mapping_contributor',
      framework: 'nist-zt',
      title: contributor.name,
      family: 'SP 1800-35 Mapping Workbook Contributors',
      description: contributor.fragment.text,
      locator: contributor.fragment.locator || 'https://pages.nist.gov/zero-trust-architecture/VolumeE/Mappings.html',
      source: source(NIST_ZT_IMPLEMENTATION_SOURCE, snapshotDate, 'https://pages.nist.gov/zero-trust-architecture/VolumeE/Mappings.html'),
      metadata: {
        parent_id: 'SP1800-35',
        publisher_field: 'Collaborator',
        source_fragments: [contributor.fragment],
        contributing_artifact_ids: artifactIdsFromFragments([contributor.fragment]),
      },
    });
  }
  for (const entry of aggregate.values()) {
    const valueKey = `${entry.collaborator || 'reference'}\0${entry.product || ''}\0${entry.architecture_component}\0${entry.component_function}`;
    const id = stableId(entry.collaborator ? 'PRODUCT-COMPONENT' : 'REFERENCE-COMPONENT', valueKey);
    const parentId = entry.collaborator ? stableId('MAPPING-CONTRIBUTOR', entry.collaborator) : 'SP1800-35';
    const relationshipByKey = new Map();
    const unresolvedMappings = [];
    for (const mapping of entry.mappings) {
      // Re-evaluate the retained publisher text as well as future workbook
      // fetches. This repairs historical parsed directions without altering
      // any original cell text, ID, locator, or content checksum.
      const parsed = relationDetails(mapping.relationship);
      if (parsed.relationship_parse_status === 'unresolved') {
        unresolvedMappings.push({ id: mapping.id, target_id: mapping.target_id,
          mapping_kind: mapping.mapping_kind, locator: mapping.locator,
          relationship: mapping.relationship, reason: 'No explicit relationship type in the publisher cell.',
          ...(mapping.source_disposition ? { source_disposition: mapping.source_disposition } : {}) });
        continue;
      }
      const target = normalizedNistTarget(mapping);
      if (!target) continue;
      for (const clause of parsed.relationship_clauses) {
        const relationshipType = clause.relationship_type;
        const key = `${target.target_catalog}\0${target.target_id}\0${relationshipType}`;
        const sourceId = mapping.source_fragments.find((fragment) => fragment.field === 'relationship')?.source_key || mapping.source_fragments[0]?.source_key;
        const assertion = { mapping_id: mapping.id, locator: mapping.locator,
          relationship: parsed.raw_relationship_type, property: clause.property };
        const existing = relationshipByKey.get(key);
        if (existing) {
          if (!existing.source_locators.includes(mapping.locator)) existing.source_locators.push(mapping.locator);
          existing.publisher_assertions.push(assertion);
          if (mapping.relationship_explanation && !existing.rationales.includes(mapping.relationship_explanation)) {
            existing.rationales.push(mapping.relationship_explanation);
            existing.rationale = existing.rationales.join('\n\n');
          }
          continue;
        }
        relationshipByKey.set(key, {
          ...target,
          relationship_type: relationshipType,
          rationale: mapping.relationship_explanation,
          rationales: mapping.relationship_explanation ? [mapping.relationship_explanation] : [],
          source_id: sourceId,
          source_locator: mapping.locator,
          source_locators: [mapping.locator],
          raw_relationship_type: parsed.raw_relationship_type,
          publisher_assertions: [assertion],
        });
      }
    }
    const relationships = [...relationshipByKey.values()];
    records.push({
      id,
      type: entry.collaborator ? 'zt_product_component' : 'zt_reference_component',
      framework: 'nist-zt',
      title: entry.product ? `${entry.product} — ${entry.architecture_component}` : entry.architecture_component,
      family: entry.collaborator || 'SP 1800-35 Reference Architecture',
      description: entry.component_function,
      locator: entry.mappings[0].locator,
      source: source(NIST_ZT_IMPLEMENTATION_SOURCE, snapshotDate, entry.mappings[0].locator),
      metadata: {
        parent_id: parentId,
        collaborator: entry.collaborator,
        product: entry.product,
        architecture_component: entry.architecture_component,
        mapping_count: entry.mappings.length,
        mapping_targets: entry.mappings.map((mapping) => {
          const parsed = relationDetails(mapping.relationship);
          return { kind: mapping.mapping_kind, target_id: mapping.target_id,
            relationship_clauses: parsed.relationship_clauses,
            relationship_parse_status: parsed.relationship_parse_status };
        }),
        relationships,
        ...(unresolvedMappings.length ? { unresolved_mappings: unresolvedMappings } : {}),
        source_fragments: entry.source_fragments,
        contributing_artifact_ids: artifactIdsFromFragments(entry.source_fragments),
      },
    });
  }
  for (const workbook of workbookManifest.sources.filter((entry) => entry.mapping_kind)) {
    records.push({
      id: stableId('MAPPING-DOCUMENT', workbook.source_key),
      type: 'zt_mapping_document',
      framework: 'nist-zt',
      title: workbook.url.split('/').at(-1).replace(/\.xlsx$/i, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2'),
      family: 'SP 1800-35 Mapping Workbooks',
      description: `${workbook.parsed_records} published mapping rows across ${workbook.worksheets.length} worksheets.`,
      locator: workbook.url,
      source: source(workbook.source_key, snapshotDate, workbook.url),
      metadata: { parent_id: 'SP1800-35', checksum: workbook.sha256, byte_length: workbook.byte_length, worksheets: workbook.worksheets },
    });
  }
  return { schema_version: '1.0', source_key: NIST_ZT_SOURCE, records };
}

export function buildMicrosoftZeroTrustQuestionnaireCatalog(snapshotDate, curatedRoot) {
  const document = JSON.parse(readFileSync(join(curatedRoot, 'microsoft-questionnaire.json'), 'utf8'));
  const records = document.records.map((question) => ({
    id: question.id,
    type: 'zt_assessment_question',
    framework: 'microsoft-zt-maturity',
    title: question.question,
    family: question.pillar,
    description: question.more_information,
    locator: question.locator,
    source: source(MICROSOFT_ZT_SOURCE, snapshotDate, question.locator),
    metadata: {
      pillar: question.pillar,
      question_number: question.number,
      category: question.category,
      answer_options: question.answer_options,
      link_label: question.link_label,
      publisher_default_answer: question.publisher_default_answer,
      source_fragments: question.source_fragments,
    },
  }));
  return { schema_version: '1.0', source_key: MICROSOFT_ZT_SOURCE, records };
}

export function buildNistIoTRequirementCatalog(snapshotDate, curatedRoot) {
  const document = JSON.parse(readFileSync(join(curatedRoot, 'iot-requirements.json'), 'utf8'));
  const records = document.records.map((entry) => {
    const firstFragment = entry.source_fragments?.[0];
    const locator = firstFragment?.cell
      ? `https://pages.nist.gov/IoT-Device-Cybersecurity-Requirement-Catalogs/#sheet=${encodeURIComponent(firstFragment.sheet)}&cell=${firstFragment.cell}`
      : 'https://pages.nist.gov/IoT-Device-Cybersecurity-Requirement-Catalogs/';
    return {
      id: entry.id,
      type: entry.type,
      framework: 'nist-iot-cybersecurity',
      title: entry.title,
      family: entry.type === 'iot_capability_domain' ? entry.title : 'IoT Device Cybersecurity Capabilities',
      description: entry.description,
      locator,
      source: source(NIST_IOT_SOURCE, snapshotDate, locator),
      metadata: {
        parent_id: entry.parent_id,
        publisher_status: 'draft',
        publisher_mappings: entry.publisher_mappings,
        ...(entry.unresolved_mappings ? { unresolved_mappings: entry.unresolved_mappings } : {}),
        relationships: entry.relationships,
        source_fragments: entry.source_fragments,
        contributing_artifact_ids: artifactIdsFromFragments(entry.source_fragments),
      },
    };
  });
  return { schema_version: '1.0', source_key: NIST_IOT_SOURCE, records };
}

export function buildNistMobileThreatCatalog(snapshotDate, curatedRoot) {
  const document = JSON.parse(readFileSync(join(curatedRoot, 'mobile-threats.json'), 'utf8'));
  const records = document.records.map((entry) => ({
    id: entry.id,
    type: entry.type,
    framework: 'nist-mobile-threats',
    title: entry.title,
    family: entry.category || 'NIST Mobile Threat Catalogue',
    // Mobile threat titles and their structured publisher fields are the
    // official record content. Older snapshots included an adapter-generated
    // description for entries without ThreatOrigin; suppress it at the
    // presentation boundary so it cannot be mistaken for a publisher excerpt.
    description: entry.type === 'mobile_threat' ? '' : entry.description,
    source: source(NIST_MOBILE_THREAT_SOURCE, snapshotDate, entry.locator || 'https://pages.nist.gov/mobile-threat-catalogue/'),
    metadata: {
      parent_id: entry.parent_id,
      threat_origin: entry.threat_origin || null,
      exploit_examples: entry.exploit_examples || [],
      cve_examples: entry.cve_examples || [],
      countermeasures: entry.countermeasures || [],
      source_fragments: entry.source_fragments || [],
    },
  }));
  return { schema_version: '1.0', source_key: NIST_MOBILE_THREAT_SOURCE, records };
}

let reviewedNist53Withdrawals;

/** Project retained native evidence without rewriting the captured catalog. */
export function projectNativeCatalogRecord(record, catalogId, document = {}) {
  if (catalogId === 'nist-800-53' && record.status === 'withdrawn' && !record.metadata?.publisher_withdrawal) {
    const reviewed = reviewedNist53Withdrawals ||= JSON.parse(readFileSync(new URL('../../data/curated/nist-800-53-withdrawals.json', import.meta.url), 'utf8'));
    const inventory = document.publisher_inventory;
    if (!inventory) return record;
    if (inventory?.source_sha256 !== `sha256:${reviewed.source.sha256}` || inventory.source_byte_length !== reviewed.source.bytes) {
      throw new Error(`Unreviewed NIST withdrawal input: ${record.id}`);
    }
    const relationships = reviewed.withdrawals[record.id];
    if (!relationships) throw new Error(`Missing NIST withdrawal evidence: ${record.id}`);
    const references = relationships.map(reference => {
      const raw = reference.source_href.replace(/^#/, '');
      const clause = /^([a-z]+-\d+)_smt\.([a-z])$/i.exec(raw);
      return { ...reference, href: raw.toUpperCase(), target_catalog: 'nist-800-53',
        target_id: raw === 'sr' ? 'FAMILY-SR' : clause ? clause[1].toUpperCase() : raw.toUpperCase(),
        ...(clause ? { clause_id: raw, label: `${clause[1].toUpperCase()}, clause ${clause[2]}` } : {}),
      };
    });
    return { ...record, metadata: { ...record.metadata, publisher_withdrawal: {
      status: 'withdrawn', subject: 'control', publication_url: 'https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final', references,
    } } };
  }
  if (catalogId === 'nist-zt' && record.id === 'SP1800-35' && record.type === 'zt_publication') {
    const rows = document.records || [];
    const roster = rows.filter(entry => entry.type === 'zt_collaborator');
    const families = [...new Set(rows.filter(entry => entry.type === 'zt_product_component').map(entry => entry.family).filter(Boolean))];
    const builds = rows.filter(entry => entry.type === 'zt_build' && entry.metadata?.parent_id === 'SP1800-35');
    const normalized = value => String(value || '').replace(/\s+/g, ' ').toLowerCase();
    const participants = roster.map(entry => {
      const name = normalized(entry.title);
      const names = name === 'aws' ? [name, 'amazon web services'] : [name];
      return {
        id: entry.id, name: entry.title,
        builds: builds.filter(build => {
          const summary = normalized(build.description);
          return names.some(label => new RegExp(`(^|[^a-z0-9])${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(summary));
        }).map(build => ({ id: build.id, title: build.title })),
        workbook_families: families.filter(family => {
          const label = normalized(family);
          return label === name || label.startsWith(`${name} (`) || label.endsWith(`& ${name}`);
        }),
      };
    });
    return { ...record, metadata: { ...record.metadata, participation: {
      context: roster[0]?.metadata?.publisher_context || '',
      url: String(record.source?.locator || '').split('#')[0], participants,
    } } };
  }
  if (catalogId === 'dod-zt' && record.type === 'zt_activity') {
    const suffix = [record.metadata?.outcomes, record.metadata?.end_state].filter(Boolean).join('\n\n');
    const description = suffix && record.description?.endsWith(`\n\n${suffix}`)
      ? record.description.slice(0, -(suffix.length + 2)) : record.description;
    return { ...record, description };
  }
  if (catalogId === 'nist-mobile-threats') {
    const metadata = { ...record.metadata };
    const fragment = metadata.source_fragments?.find(entry => entry.field === 'ExploitExample');
    if (fragment) {
      if (fragment.checksum !== `sha256:${createHash('sha256').update(fragment.text).digest('hex')}`) throw new Error(`Invalid Mobile source fragment: ${record.id}`);
      const raw = JSON.parse(fragment.text);
      metadata.exploit_examples = (Array.isArray(raw) ? raw : [raw]).map(mobilePublishedExample).filter(Boolean);
    }
    metadata.bibliography = mobileBibliographicReferences(metadata);
    return { ...record, metadata };
  }
  return record;
}

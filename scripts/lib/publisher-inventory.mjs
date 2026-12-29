import cuiRuleContext from '../../data/curated/cui-regulation-context.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assertReviewedNistDescription } from '../../tools/normalizers/nist-publication-reconciliation.mjs';

export function assertCuratedCatalogSemantics(id, records, evidence) {
  const byId = new Map(records.map((record) => [record.id, record]));
  if (byId.size !== records.length) throw new Error(`Duplicate source identities: ${id}`);
  if (id === 'fedramp-rev5') {
    if (records.length !== 4) throw new Error('Incomplete legacy FedRAMP baselines');
    for (const record of records) {
      const rows = evidence.details[record.id];
      if (!rows || record.status !== 'historical' || !isDeepStrictEqual([...record.metadata.controls].sort(), [...new Set(rows.map((row) => row.control_id))].sort())) throw new Error(`Changed legacy FedRAMP membership: ${record.id}`);
      const sections = new Map((record.metadata.document_sections || []).map((section) => [section.id, section.structured_content]));
      if (sections.get('legacy-notice')?.[0]?.text !== evidence.legacy_notice) throw new Error('Lost legacy FedRAMP notice');
      if (record.id === 'LI-SAAS') {
        if (!isDeepStrictEqual(sections.get('tailoring-key')?.[0]?.items, evidence.details.key.map((row) => `${row.symbol}: ${row.meaning}`))
          || !isDeepStrictEqual(sections.get('tailoring-actions')?.[0]?.items, rows.map((row) => `${row.control_id}: ${row.action}${row.comments ? `\n${row.comments}` : ''}`))) throw new Error('Lost legacy LI-SaaS tailoring');
      } else for (const field of ['parameters', 'additional_requirements', 'parameter_marker', 'monitoring_periodicity']) {
        if (!isDeepStrictEqual(sections.get(field)?.[0]?.items, rows.filter((row) => row[field]).map((row) => `${row.control_id}: ${row[field]}`))) throw new Error(`Lost legacy FedRAMP ${field}: ${record.id}`);
      }
    }
  } else if (id === 'fips-199') {
    if (records.length !== 3) throw new Error('Incomplete FIPS 199 impact levels');
    for (const level of ['LOW', 'MODERATE', 'HIGH']) {
      const record = byId.get(`FIPS-199-${level}`);
      const sections = new Map((record?.metadata?.document_sections || []).map((section) => [section.id, section.structured_content]));
      for (const [objective, cell] of Object.entries(evidence.cells)) {
        if (!isDeepStrictEqual(sections.get(objective.toLowerCase())?.map((block) => block.text), [cell.definition, cell[level]])) throw new Error(`Lost FIPS 199 ${objective}: ${level}`);
      }
      const expected = {
        'information-type': [evidence.information_type.format, evidence.information_type.footnote_4],
        system: [evidence.system.aggregation, evidence.system.format, evidence.system.minimum, evidence.system.footnote_5],
        'example-4': [evidence.system.example_4], 'example-5': [evidence.system.example_5],
        source: [`[FIPS 199, Table 1, printed page ${evidence.table_1_printed_page}](${evidence.publication_url}#page=${evidence.table_1_pdf_page})`],
      };
      for (const [field, values] of Object.entries(expected)) {
        if (!isDeepStrictEqual(sections.get(field)?.map((block) => block.text), values)) throw new Error(`Lost FIPS 199 ${field}: ${level}`);
      }
    }
  } else if (id === 'dod-rai') {
    if (records.length !== evidence.principles.length + evidence.shield.length) throw new Error('Incomplete DoD AI context');
    for (const entry of [...evidence.principles, ...evidence.shield]) {
      const record = byId.get(entry.id);
      if (!record || record.title !== entry.title || record.description !== (entry.description || evidence.concern_context)
        || record.source?.artifact_id !== evidence.source.artifact_id) throw new Error(`Lost DoD AI guidance: ${entry.id}`);
      const sections = new Map((record.metadata?.document_sections || []).map((section) => [section.id, section.structured_content]));
      if (sections.get('source')?.[0]?.text !== `[Open AI Assurance Toolkit](${evidence.source.url})`) throw new Error(`Lost DoD AI citation: ${entry.id}`);
      if (evidence.shield.some((step) => step.id === entry.id) && !isDeepStrictEqual(sections.get('shield')?.[0]?.items, evidence.shield.map((step) => `[${step.title}](#${step.id})`))) throw new Error(`Lost SHIELD sequence: ${entry.id}`);
      if (entry.atlas_example && (!isDeepStrictEqual(sections.get('atlas-example')?.map((block) => block.text), [entry.atlas_example.text])
        || record.metadata.document_sections.find((section) => section.id === 'atlas-example')?.title !== 'Control Atlas example')) throw new Error(`Lost SHIELD practical context: ${entry.id}`);
      if (entry.id === 'PRINCIPLE-TOOLS' && !isDeepStrictEqual(sections.get('activity-examples')?.[0]?.items, evidence.activity_examples.map((example) => `${example.activity}: ${example.tool}`))) throw new Error('Lost illustrative AIA activities');
    }
  } else if (id === 'fips-200') {
    if (records.length !== evidence.requirements.length) throw new Error('Incomplete FIPS 200 requirements');
    for (const expected of evidence.requirements) {
      const record = byId.get(expected.id);
      if (!record || record.description !== expected.requirement || record.title !== expected.heading.replace(/\s+\([A-Z]+\)$/, '')) throw new Error(`Lost FIPS 200 clause: ${expected.id}`);
    }
    } else if (id === 'cisa-cpg') {
      if (records.length !== evidence.goals.length) throw new Error('Incomplete CISA goals');
      for (const goal of evidence.goals) {
        const record = byId.get(goal.id);
        if (!record || record.title !== goal.title || record.family !== goal.family || record.description !== goal.sections[0].items.join('\n\n')) throw new Error(`Lost CISA outcome: ${goal.id}`);
        if (record.source?.locator !== `${evidence.source.url}#${goal.anchor}` || record.source?.snapshot_date !== evidence.source.retrieved_at
          || record.metadata?.publisher_context !== 'CISA’s CPGs are voluntary and not comprehensive.') throw new Error(`Changed CISA source or voluntary scope: ${goal.id}`);
        const sections = record.metadata?.document_sections || [];
        for (const [index, expected] of goal.sections.slice(1).entries()) {
          const section = sections[index];
          if (section?.title !== expected.heading || !isDeepStrictEqual(section.structured_content?.[0]?.items, expected.items)) throw new Error(`Lost CISA ${expected.heading}: ${goal.id}`);
        }
        const scope = sections.find((section) => section.id === 'cpg-scope')?.structured_content?.slice(0, evidence.scope.length).map((block) => block.text);
        if (!isDeepStrictEqual(scope, evidence.scope)) throw new Error(`Lost CISA voluntary scope: ${goal.id}`);
      }
    } else if (id === 'dod-zt') {
      for (const activity of evidence.records) {
        const record = byId.get(`ACT-${activity.id.replace(/\./g, '-')}`);
        const retainedText = [activity.description, activity.outcomes, activity.end_state].filter(Boolean).join('\n\n');
        if (!record || ![activity.description, retainedText].includes(record.description)) throw new Error(`Lost Zero Trust activity: ${activity.id}`);
        for (const field of ['outcomes', 'end_state', 'responsibility', 'predecessors', 'successors']) {
          if (!isDeepStrictEqual(record.metadata?.[field] || null, activity[field] || null)) throw new Error(`Lost Zero Trust ${field}: ${activity.id}`);
        }
      }
    } else if (id === 'nist-800-37') {
      if (records.length !== evidence.tasks.length + 7) throw new Error('Incomplete RMF steps and tasks');
      const stepIds = { P: 'PREPARE', C: 'CATEGORIZE', S: 'SELECT', I: 'IMPLEMENT', A: 'ASSESS', R: 'AUTHORIZE', M: 'MONITOR' };
      for (const task of evidence.tasks) {
        const record = byId.get(task.id);
        if (record?.metadata?.rmf_step_id !== `RMF-${stepIds[task.id[0]]}`) throw new Error(`Incorrect RMF task parent: ${task.id}`);
        const sections = new Map((record?.metadata?.document_sections || []).map((entry) => [entry.id, entry.structured_content]));
        if (!record || record.type !== 'rmf_task' || record.title !== task.heading || record.description !== task.task
          || !isDeepStrictEqual(sections.get('outcomes')?.[0]?.items, task.outcomes)
          || sections.has('optional') !== task.optional) throw new Error(`Lost RMF task meaning: ${task.id}`);
        for (const field of ['inputs', 'outputs', 'primary']) {
          if (sections.get(field)?.[0]?.text !== task[field]) throw new Error(`Lost RMF ${field}: ${task.id}`);
        }
      }
  } else if (id === 'cmmc-2') {
    const expected = [...evidence.level_1.requirements.map(record => ({ ...record, expectedLevel: 'LEVEL-1' })),
      ...evidence.level_3.requirements.map(record => ({ ...record, expectedLevel: 'LEVEL-3' }))];
    if (records.length !== expected.length + 3) throw new Error('Incomplete CMMC public requirements');
    for (const requirement of expected) {
      const record = byId.get(requirement.id);
      if (!record || record.description !== requirement.description) throw new Error(`Lost CMMC selected requirement: ${requirement.id}`);
      if (record.metadata?.program_level !== requirement.expectedLevel) throw new Error(`Incorrect CMMC requirement level: ${requirement.id}`);
      // These two fields also supply the graph's direct citation and rationale.
      if (record.type !== 'requirement' || record.source?.locator !== requirement.locator) {
        throw new Error(`Incorrect CMMC citation: ${requirement.id}`);
      }
      const context = record.metadata.publisher_context;
      const citation = requirement.expectedLevel === 'LEVEL-3' ? evidence.level_3.edition : 'FAR 52.204-21(b)(1)';
      if (!citation || typeof context !== 'string' || !context.includes(citation)) {
        throw new Error(`Incorrect CMMC publisher context: ${requirement.id}`);
      }
      if (requirement.selected_requirement && (record.metadata?.selected_requirement !== requirement.selected_requirement
        || !isDeepStrictEqual(record.metadata?.dod_parameters, requirement.dod_parameters))) throw new Error(`Changed CMMC assigned parameters: ${requirement.id}`);
    }
    const rev2 = 'NIST SP 800-171 Rev. 2';
    for (const [levelId, dependencies] of [
      ['LEVEL-1', ['FAR 52.204-21']],
      ['LEVEL-2', [rev2]],
      ['LEVEL-3', [rev2, 'NIST SP 800-172, February 2021, Table 1 selections only']],
    ]) {
      const level = byId.get(levelId);
      const revision = levelId === 'LEVEL-1' ? undefined : 'rev2';
      if (level?.type !== 'cmmc-level' || level.metadata?.requires_800_171_rev !== revision
        || level.metadata?.requires_800_172 || !isDeepStrictEqual(level.metadata?.dependencies, dependencies)) {
        throw new Error(`Incorrect CMMC ${levelId} dependency`);
      }
    }
  } else if (id === 'cui-policy') {
    for (const id of ['CUI-PROGRAM', 'CUI-BASIC', 'CUI-SPECIFIED']) {
      const record = byId.get(id);
      const sections = record?.metadata?.document_sections;
      if (sections?.length !== cuiRuleContext.sections.length) throw new Error(`Lost retained CUI rule context: ${id}`);
      for (const source of cuiRuleContext.sections) {
        const actual = sections.find(section => section.id === `part-${source.id}`);
        const paragraphs = source.paragraphs.filter(paragraph => source.id !== '2002.4' || id === 'CUI-PROGRAM'
          || paragraph.label === (id === 'CUI-BASIC' ? '(j)' : '(r)'));
        if (!isDeepStrictEqual(actual?.source, cuiRuleContext.source)
          || !isDeepStrictEqual(actual.structured_content.slice(0, paragraphs.length).map(block => block.text), paragraphs.map(paragraph => paragraph.text))
          || actual.structured_content.at(-1)?.text !== `Retained edition ${cuiRuleContext.source.edition}. [Open ${source.title.toLowerCase()} in the rule](${source.url})`) throw new Error(`Changed retained CUI rule passage: ${id}.${source.id}`);
      }
    }
    const categories = records.filter((record) => record.type === 'cui-category');
    if (categories.length !== evidence.results.length) throw new Error('Incomplete NARA categories');
    for (const entry of evidence.results) {
      const record = byId.get(`CATEGORY-${entry.slug.toUpperCase().replace(/[^A-Z0-9]+/g, '-')}`);
      if (!record || record.title !== entry.title || record.description !== (entry.description || entry.title)) throw new Error(`Lost NARA category meaning: ${entry.slug}`);
      if (record.source?.locator !== entry.detail_url) throw new Error(`Incorrect NARA citation: ${entry.slug}`);
      if (entry.detail_status === 'UNKNOWN') {
        const reasons = [entry.detail_unavailable_reason, entry.identity_evidence];
        if (reasons.some(reason => typeof reason !== 'string' || !reason.trim())
          || !isDeepStrictEqual(record.metadata?.source_warnings, reasons)) {
          throw new Error(`Lost NARA source warnings: ${entry.slug}`);
        }
      }
      for (const field of ['designation', 'banner_marking', 'banner_marking_context', 'category_marking', 'alternative_banner_markings', 'detail_url', 'last_modified', 'sha256', 'byte_length']) {
        if (!isDeepStrictEqual(record.metadata?.[field] ?? null, entry[field] ?? null)) throw new Error(`Lost NARA ${field}: ${entry.slug}`);
      }
      const authorities = entry.authorities.map((authority) => {
        const raw = authority.authority_url;
        return raw?.startsWith('/') && !raw.startsWith('//')
          ? { ...authority, authority_url: new URL(raw, entry.detail_url).href, publisher_authority_url: raw }
          : authority;
      });
      if (!isDeepStrictEqual(record.metadata?.authorities, authorities)) throw new Error(`Lost NARA authority: ${entry.slug}`);
      const parent = entry.designation === 'CUI-BASIC' || entry.designation === 'CUI-SPECIFIED' ? entry.designation : 'CUI-PROGRAM';
      if (record.metadata.parent_designation !== parent) throw new Error(`Incorrect NARA handling scope: ${entry.slug}`);
    }
  }
}

function object(value, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid publisher object: ${path}`);
  return value;
}
function array(value, path) {
  if (!Array.isArray(value)) throw new Error(`Invalid publisher array: ${path}`);
  return value;
}
function identity(value, path) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Missing publisher identity: ${path}`);
  return value;
}
function digest(ids) {
  return `sha256:${createHash('sha256').update(JSON.stringify([...ids].sort())).digest('hex')}`;
}
export function semanticContentSha(records) {
  const canonical = (value) => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)])) : value;
  return `sha256:${createHash('sha256').update(JSON.stringify(canonical([...records].sort((a, b) => a.id.localeCompare(b.id))))).digest('hex')}`;
}
const clean = (value) => Array.isArray(value)
  ? value.map(clean).filter(Boolean).join(' ')
  : String(value || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

export function csvRows(payload) {
  if (typeof payload !== 'string') throw new Error('Invalid publisher CSV text');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;
  for (let index = 0; index < payload.length; index += 1) {
    const char = payload[index];
    if (quoted) {
      if (char === '"' && payload[index + 1] === '"') { field += '"'; index += 1; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (char === ',' || char === '\n' || char === '\r') {
      row.push(field); field = ''; closed = false;
      if (char !== ',') {
        rows.push(row); row = [];
        if (char === '\r' && payload[index + 1] === '\n') index += 1;
      }
    } else if (char === '"') {
      if (field || closed) throw new Error('Invalid publisher CSV quote');
      quoted = true;
    } else {
      if (closed) throw new Error('Invalid publisher CSV trailing text');
      field += char;
    }
  }
  if (quoted) throw new Error('Invalid publisher CSV unterminated quote');
  if (field || row.length || closed) { row.push(field); rows.push(row); }
  return rows;
}

/** Reconcile a separate traversal of publisher units against projected record IDs. */
export function assertPublisherInventory(format, payload, records, options = {}) {
  const raw = new Set();
  const eligible = new Set();
  const excluded = [];
  const semanticUnits = new Map();
  const semanticTypes = new Map();
  const semanticDefaults = new Map();
  const add = (rawId, projectedId, reason) => {
    identity(rawId, format);
    if (raw.has(rawId)) throw new Error(`Duplicate publisher identity: ${rawId}`);
    raw.add(rawId);
    if (reason) { excluded.push({ id: rawId, reason }); return; }
    identity(projectedId, rawId);
    if (eligible.has(projectedId)) throw new Error(`Duplicate eligible identity: ${projectedId}`);
    eligible.add(projectedId);
  };

  const classes = { 'oscal-800-53': ['SP800-53', 'SP800-53-enhancement'], 'oscal-800-171': ['requirement'], 'oscal-800-172': ['security_requirement'] };
  if (classes[format] || format === 'oscal-ssdf') {
    const catalog = object(object(payload, 'payload').catalog, 'catalog');
    const walk = (nodes, path, structural = false) => {
      array(nodes, path).forEach((node, index) => {
        const loc = `${path}[${index}]`;
        object(node, loc);
        if (node.controls !== undefined) array(node.controls, `${loc}.controls`);
        if (node.groups !== undefined) array(node.groups, `${loc}.groups`);
        const leaf = !node.controls?.length && !node.groups?.length;
        const selected = format === 'oscal-ssdf' ? !structural && leaf : classes[format].includes(node.class);
        const id = identity(node.id, loc);
        let projected = id;
        if (format === 'oscal-800-53') projected = id.toUpperCase();
        if (format === 'oscal-ssdf') projected = id.toUpperCase().replace(/-/g, '.');
        if (format === 'oscal-800-171' || format === 'oscal-800-172') {
          const match = id.match(format === 'oscal-800-171' ? /(\d{2})\.(\d{2})\.(\d{2})/ : /(\d{2})\.(\d{2})\.(\d{2})([A-Z]?)/i);
          if (match) projected = `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}${match[4]?.toUpperCase() || ''}`;
        }
        // These catalogs retain withdrawn/deprecated controls; only structural units are excluded.
        add(id, projected, selected ? null : 'structural or non-target OSCAL unit');
        if (selected && format === 'oscal-800-53') {
          semanticUnits.set(projected, node);
          semanticTypes.set(projected, '800-53-control');
        }
        if (selected && ['oscal-800-171', 'oscal-800-172'].includes(format)) {
          semanticUnits.set(projected, node);
          semanticTypes.set(projected, format === 'oscal-800-171' ? '800-171-requirement' : '800-172-requirement');
        }
        if (selected && format === 'oscal-ssdf') {
          semanticUnits.set(projected, node);
          semanticTypes.set(projected, 'ssdf-task');
        }
        if (node.controls) walk(node.controls, `${loc}.controls`);
        if (node.groups) walk(node.groups, `${loc}.groups`, true);
      });
    };
    if (catalog.groups) walk(catalog.groups, 'catalog.groups', true);
    if (catalog.controls) walk(catalog.controls, 'catalog.controls');
  } else if (format === 'csv-800-171-rev2') {
    const [header, ...rows] = csvRows(payload);
    if (!header) throw new Error('Missing publisher CSV header');
    const columns = header.map((value) => value.trim().toLowerCase());
    const identifierColumn = columns.indexOf('identifier');
    for (const name of ['identifier', 'security requirement', 'family', 'discussion']) {
      if (columns.filter((value) => value === name).length !== 1) throw new Error(`Missing or duplicate publisher CSV column: ${name}`);
    }
    add('csv:header', null, 'publisher column header');
    rows.forEach((row, index) => {
      if (row.every((value) => !value.trim())) { add(`csv:row:${index + 2}`, null, 'blank publisher row'); return; }
      if (row.length !== header.length) throw new Error(`Invalid publisher CSV row width: ${index + 2}`);
      const id = identity(row[identifierColumn], `csv:row:${index + 2}`);
      const match = id.match(/(\d{2})\.(\d{2})\.(\d{2})/);
      add(id, match ? `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}` : id);
    });
  } else if (format === 'd3fend') {
    const graph = array(object(payload, 'ontology')['@graph'], 'ontology.@graph');
    const byId = new Map();
    const techniqueIds = new Set();
    for (const entry of graph) {
      object(entry, 'ontology entry');
      const id = identity(entry['@id'], 'ontology entry.@id');
      if (byId.has(id)) throw new Error(`Duplicate publisher graph identity: ${id}`);
      byId.set(id, entry);
    }
    const tactics = new Set(['Model', 'Harden', 'Detect', 'Isolate', 'Deceive', 'Evict', 'Restore'].map((id) => `d3f:${id}`));
    const reachesTactic = (start) => {
      const pending = [start];
      const visited = new Set();
      while (pending.length) {
        const current = pending.pop();
        if (visited.has(current)) continue;
        visited.add(current);
        if (tactics.has(current)) return true;
        const node = byId.get(current);
        if (!node) continue;
        for (const field of ['d3f:enables', 'rdfs:subClassOf']) {
          if (node[field] === undefined) continue;
          const links = Array.isArray(node[field]) ? node[field] : [node[field]];
          for (const link of links) {
            object(link, `${current}.${field}`);
            // Anonymous OWL restrictions are not tactic identities.
            if (link['@id'] === undefined) continue;
            const target = identity(link['@id'], `${current}.${field}.@id`);
            if (!target.startsWith('_:')) pending.push(target);
          }
        }
      }
      return false;
    };
    for (const [id, entry] of byId) {
      const technique = entry['d3f:d3fend-id'];
      if (technique === undefined || !String(technique).startsWith('D3-')) { add(id, null, 'non-technique ontology unit'); continue; }
      identity(technique, `${id}.d3fend-id`);
      if (techniqueIds.has(technique)) throw new Error(`Duplicate publisher technique identity: ${technique}`);
      techniqueIds.add(technique);
      add(id, technique, reachesTactic(id) ? null : 'no reachable publisher defensive tactic');
    }
  } else if (format === 'ai-rmf') {
    array(payload, 'playbook').forEach((entry, index) => {
      object(entry, `playbook[${index}]`);
      if (!entry.title || !entry.description) {
        add(`playbook[${index}]`, null, 'missing publisher title or description');
      } else {
        const id = identity(clean(entry.title), `playbook[${index}].title`);
        if (!clean(entry.description)) throw new Error(`Empty publisher description: ${id}`);
        add(id, id);
        semanticUnits.set(id, entry);
        semanticTypes.set(id, 'ai-rmf-outcome');
      }
    });
  } else if (format === 'attack-enterprise' || format === 'attack-ics') {
    array(object(payload, 'bundle').objects, 'bundle.objects').forEach((entry, index) => {
      object(entry, `objects[${index}]`);
      const id = identity(entry.id, `objects[${index}].id`);
      if (entry.type !== 'attack-pattern') { add(id, null, 'non-technique STIX object'); return; }
      const refs = array(entry.external_references, `${id}.external_references`);
      // Publisher ICS bundles use both namespaces, including the older
      // mitre-ics-attack identity on T0850 in the official v19.2 bundle.
      const namespaces = format === 'attack-ics' ? ['mitre-attack', 'mitre-ics-attack'] : ['mitre-attack'];
      const ids = new Set(refs.filter((item) => namespaces.includes(object(item, `${id}.reference`).source_name))
        .map((item) => identity(item.external_id, `${id}.${item.source_name} external_id`)));
      if (ids.size > 1) throw new Error(`Ambiguous publisher ATT&CK identity: ${id}`);
      add(id, identity([...ids][0], `${id}.MITRE external_id`));
    });
  } else if (format === 'fedramp-2026') {
    object(payload, 'rules');
    const entries = (value, path) => Object.entries(object(value, path));
    const text = (value, path) => {
      if (value === undefined || value === null) return false;
      if (Array.isArray(value)) return value.map((item) => text(item, path)).some(Boolean);
      if (typeof value !== 'string') throw new Error(`Invalid publisher text: ${path}`);
      return Boolean(value.trim());
    };
    const statements = (unit, path) => {
      const direct = text(unit.statement, `${path}.statement`);
      const variants = unit.varies_by_class === undefined ? [] : entries(unit.varies_by_class, `${path}.varies_by_class`);
      const varied = variants.map(([key, variant]) => text(object(variant, `${path}.${key}`).statement, `${path}.${key}.statement`)).some(Boolean);
      return direct || varied;
    };
    for (const [family, controls] of entries(payload.CTL, 'CTL')) for (const [id, unit] of entries(controls, `CTL.${family}`)) {
      const path = `CTL.${family}.${id}`;
      object(unit, path);
      const guidance = text(unit.guidance, `${path}.guidance`);
      const parameters = unit.parameters === undefined ? [] : array(unit.parameters, `${path}.parameters`);
      for (const parameter of parameters) {
        object(parameter, `${path}.parameter`);
        identity(parameter.parameterId, `${path}.parameterId`);
        if (parameter.value === undefined || parameter.value === null) throw new Error(`Missing publisher parameter value: ${path}`);
      }
      const variants = unit.varies_by_class === undefined ? [] : entries(unit.varies_by_class, `${path}.varies_by_class`);
      for (const [classId, variant] of variants) object(variant, `${path}.varies_by_class.${classId}`);
      const classContent = variants.some(([, variant]) => text(variant.guidance, `${path}.class.guidance`)
        || text(variant.force, `${path}.class.force`) || (Array.isArray(variant.parameters) && variant.parameters.length));
      if (unit.assess_yearly_by_class !== undefined) {
        for (const [classId, value] of entries(unit.assess_yearly_by_class, `${path}.assess_yearly_by_class`)) {
          if (typeof value !== 'boolean') throw new Error(`Invalid annual-assessment flag: ${path}.${classId}`);
        }
      }
      add(path, `CTL-${id}`, guidance || parameters.length || classContent ? null : 'no publisher control context');
      if (guidance || parameters.length || classContent) {
        semanticUnits.set(`CTL-${id}`, unit);
        semanticTypes.set(`CTL-${id}`, 'control_context');
      }
    }
    for (const [id, unit] of entries(object(payload.FRD, 'FRD').data?.all, 'FRD.data.all')) {
      object(unit, `FRD.${id}`);
      if (!text(unit.definition, `FRD.${id}.definition`)) throw new Error(`Missing publisher definition: ${id}`);
      add(`FRD.data.all.${id}`, id);
      semanticUnits.set(id, unit);
      semanticTypes.set(id, 'definition');
    }
    for (const [processId, process] of entries(payload.FRR, 'FRR')) for (const [applicability, subsets] of entries(object(process, processId).data, `FRR.${processId}.data`)) for (const [subsetId, rules] of entries(subsets, applicability)) for (const [id, unit] of entries(rules, subsetId)) {
      const path = `FRR.${processId}.data.${applicability}.${subsetId}.${id}`;
      add(path, id, statements(object(unit, path), path) ? null : 'no publisher statement');
      if (statements(unit, path)) {
        semanticUnits.set(id, unit); semanticTypes.set(id, 'rule');
        semanticDefaults.set(id, { applicable: unit.applicable ?? applicability, effective: unit.effective ?? process.info?.effective });
      }
    }
    for (const [groupId, group] of entries(payload.KSI, 'KSI')) for (const [id, unit] of entries(object(group, groupId).indicators, `KSI.${groupId}.indicators`)) {
      const path = `KSI.${groupId}.indicators.${id}`;
      add(path, id, statements(object(unit, path), path) ? null : 'no publisher statement');
      if (statements(unit, path)) { semanticUnits.set(id, unit); semanticTypes.set(id, 'key_security_indicator'); }
    }
  } else {
    throw new Error(`Unsupported publisher inventory format: ${format}`);
  }
  if (!eligible.size) throw new Error(`Empty eligible publisher inventory: ${format}`);
  const imported = new Set();
  for (const record of array(records, 'records')) {
    const id = identity(object(record, 'record').id, 'record.id');
    if (imported.has(id)) throw new Error(`Duplicate imported identity: ${id}`);
    imported.add(id);
  }
  const missing = [...eligible].filter((id) => !imported.has(id));
  const unexpected = [...imported].filter((id) => !eligible.has(id));
  if (missing.length || unexpected.length) throw new Error(`Publisher inventory mismatch (${format}): missing ${JSON.stringify(missing.slice(0, 10))}; unexpected ${JSON.stringify(unexpected.slice(0, 10))}`);
  for (const record of records) {
    const unit = semanticUnits.get(record.id);
    if (!unit) continue;
    if (record.type !== semanticTypes.get(record.id)) throw new Error(`Incorrect publisher record type: ${record.id}`);
    if (format === 'oscal-800-53') {
      const withdrawn = Boolean(unit.props?.some((prop) => prop.name === 'status' && prop.value === 'withdrawn'));
      if (withdrawn !== (record.status === 'withdrawn')) throw new Error(`Changed NIST control lifecycle: ${record.id}`);
      if (withdrawn) {
        const expected = (unit.links || []).filter(link => ['incorporated-into', 'moved-to'].includes(link.rel));
        const actual = record.metadata?.publisher_withdrawal?.references || [];
        if (actual.length !== expected.length || expected.some((link, index) => actual[index].relationship !== link.rel || actual[index].source_href !== link.href)) {
          throw new Error(`Lost NIST withdrawal relationship: ${record.id}`);
        }
        continue;
      }
      const contains = (actual, raw, field) => {
        let offset = 0;
        for (const fragment of clean(raw).split(/\{\{\s*insert:\s*param,\s*[\w.-]+\s*\}\}/g).map(clean).filter(Boolean)) {
          const at = clean(actual).indexOf(fragment, offset);
          if (at < 0) throw new Error(`Lost NIST ${field}: ${record.id}`);
          offset = at + fragment.length;
        }
      };
      const objectives = [];
      const methods = [];
      const walk = (parts, statement = false) => {
        for (const part of parts || []) {
          const normative = statement || part.name === 'statement';
          if (normative && part.prose) contains(record.description, part.prose, 'control statement');
          if (part.name === 'assessment-objective' && part.prose) objectives.push(part);
          if (part.name === 'assessment-method') methods.push(part);
          walk(part.parts, normative);
        }
      };
      walk(unit.parts);
      const assessment = record.metadata?.assessment;
      if ((assessment?.objectives.length || 0) !== objectives.length || (assessment?.methods.length || 0) !== methods.length) throw new Error(`Lost NIST assessment units: ${record.id}`);
      for (const objective of objectives) {
        const actual = assessment.objectives.find((entry) => entry.id === objective.id);
        if (!actual) throw new Error(`Lost NIST objective identity: ${record.id}`);
        contains(actual.prose, objective.prose, 'assessment objective');
        if (!isDeepStrictEqual(actual.statement_refs, (objective.links || []).filter((link) => link.rel === 'assessment-for').map((link) => link.href.replace(/^#/, '')))) throw new Error(`Changed NIST objective target: ${record.id}`);
      }
      for (const method of methods) {
        const actual = assessment.methods.find((entry) => entry.id === method.id);
        if (!actual || actual.method !== (method.props || []).find((prop) => prop.name === 'method')?.value) throw new Error(`Lost NIST assessment method: ${record.id}`);
        for (const object of (method.parts || []).filter((part) => part.name === 'assessment-objects')) contains(actual.objects.join(' '), object.prose, 'assessment objects');
      }
    } else if (format === 'ai-rmf') {
      if (record.description !== clean(unit.description)) throw new Error(`Lost AI RMF outcome: ${record.id}`);
      for (const [sourceField, field] of [['section_about', 'background'], ['section_actions', 'suggested_actions'], ['section_doc', 'documentation_prompts'], ['section_ref', 'published_references']]) {
        if (!unit[sourceField]) continue;
        const expected = String(unit[sourceField]).replace(/^#{1,6}\s+/gm, '').trim();
        if (record.metadata?.[field] !== expected) throw new Error(`Lost AI RMF ${field}: ${record.id}`);
      }
      for (const [sourceField, field] of [['AI Actors', 'ai_actors'], ['Topic', 'topics']]) {
        if (unit[sourceField] && !isDeepStrictEqual(record.metadata?.[field], unit[sourceField])) throw new Error(`Lost AI RMF ${field}: ${record.id}`);
      }
    } else if (format === 'oscal-ssdf') {
      const statements = (unit.parts || []).filter((part) => part.name === 'statement').map((part) => part.prose).join(' ');
      if (record.description !== clean(statements)) throw new Error(`Lost SSDF task: ${record.id}`);
      const examples = (unit.parts || []).filter((part) => part.name === 'example').map((part) => [part.title, part.prose].filter(Boolean).join(' '));
      if (!isDeepStrictEqual(record.metadata?.implementation_examples, examples)) throw new Error(`Lost SSDF example: ${record.id}`);
      const citations = (unit.links || []).filter((link) => link.rel === 'external_reference');
      const references = record.metadata?.informative_references || [];
      if (references.length !== citations.length) throw new Error(`Lost SSDF citation: ${record.id}`);
      for (const [index, link] of citations.entries()) {
        const resource = payload.catalog['back-matter'].resources.find((entry) => `#${entry.uuid}` === link.href);
        const reference = references[index];
        if (!resource || reference.resource_id !== resource.uuid || reference.cited_elements !== (link.text || null)
          || reference.publisher_url !== (resource.rlinks?.[0]?.href || null)
          || reference.citation !== (resource.citation?.text || resource.title)) throw new Error(`Changed SSDF citation scope: ${record.id}`);
      }
    } else if (format === 'fedramp-2026') {
      if (record.type === 'definition') {
        if (record.description !== unit.definition || record.title !== (unit.term || record.id)) throw new Error(`Lost publisher definition: ${record.id}`);
        continue;
      }
      // A class-specific statement must never be promoted into the common reader text.
      // Compare the primary payload, independent of the digest made from the projection.
      const commonText = record.type === 'control_context'
        ? [unit.guidance, ...(unit.parameters || []).map(p => `${p.parameterId}: ${p.value}`)]
        : [unit.statement];
      const published = commonText.flat(Infinity).filter(s => typeof s === 'string' && s.trim()).join('\n\n');
      if (record.description !== published) throw new Error(`Changed FedRAMP publisher text: ${record.id}`);
      const scope = record.metadata?.fedramp_scope;
      if (!scope) throw new Error(`Missing publisher meaning: ${record.id}.fedramp_scope`);
      const ignored = new Set(['name', 'updated', 'varies_by_class', 'assess_yearly_by_class']);
      const defaults = semanticDefaults.get(record.id) || {};
      for (const [field, value] of Object.entries(scope.common || {})) {
        if (!Object.hasOwn(unit, field) && (!Object.hasOwn(defaults, field) || !isDeepStrictEqual(defaults[field], value))) {
          throw new Error(`Unproven publisher scope field: ${record.id}.${field}`);
        }
      }
      if (!isDeepStrictEqual(Object.keys(scope.classes || {}).sort(), Object.keys(unit.varies_by_class || {}).sort())) {
        throw new Error(`Incorrect publisher classes: ${record.id}`);
      }
      for (const [field, value] of Object.entries(unit)) {
        if (ignored.has(field)) continue;
        if (!isDeepStrictEqual(scope.common[field], value)) throw new Error(`Lost publisher field: ${record.id}.${field}`);
      }
      for (const [classId, variant] of Object.entries(unit.varies_by_class || {})) {
        for (const [field, value] of Object.entries(variant)) {
          if (!isDeepStrictEqual(scope.classes?.[classId]?.[field], value)) throw new Error(`Lost publisher class field: ${record.id}.${classId}.${field}`);
        }
        for (const [field, value] of Object.entries(scope.common)) {
          if (!Object.hasOwn(variant, field) && !isDeepStrictEqual(scope.classes?.[classId]?.[field], value)) {
            throw new Error(`Lost inherited publisher class field: ${record.id}.${classId}.${field}`);
          }
        }
      }
      for (const [classId, value] of Object.entries(unit.assess_yearly_by_class || {})) {
        if (scope.classes?.[classId]?.assess_yearly !== value) throw new Error(`Lost publisher annual-list field: ${record.id}.${classId}`);
      }
    } else {
      const withdrawn = Boolean(unit.props?.some((prop) => prop.name === 'status' && prop.value === 'withdrawn'));
      if (withdrawn) {
        assertReviewedNistDescription(payload.catalog, record, format === 'oscal-800-171' ? '171' : '172');
        const references = record.metadata?.publisher_withdrawal?.references;
        if (record.status !== 'withdrawn' || !Array.isArray(references)
          || !isDeepStrictEqual(references.map((ref) => ({ href: ref.href, rel: ref.relationship })), (unit.links || []).map((link) => ({ href: link.href, rel: link.rel })))) {
          throw new Error(`Lost publisher withdrawal or destinations: ${record.id}`);
        }
        for (const reference of references) {
          const local = ['incorporated_into', 'incorporated-into', 'addressed_by', 'addressed-by'].includes(reference.relationship)
            && reference.href.match(/^#?(?:SP_800_17[12]_)?(\d{1,2})\.(\d{1,2})\.(\d{1,2})(E?)$/i);
          if (local) {
            const expectedId = `${Number(local[1])}.${Number(local[2])}.${Number(local[3])}${local[4].toUpperCase()}`;
            const expectedCatalog = format === 'oscal-800-171' ? 'nist-800-171' : 'nist-800-172';
            if (reference.target_id !== expectedId || reference.target_catalog !== expectedCatalog) throw new Error(`Incorrect withdrawal destination: ${record.id}`);
          } else if (reference.target_id) throw new Error(`Unproven withdrawal destination: ${record.id}`);
        }
      } else {
        if (record.status === 'withdrawn') throw new Error(`Incorrect publisher withdrawal: ${record.id}`);
        const fragments = [];
        const prose = (parts, insideStatement = false) => {
          for (const part of parts || []) {
            if (part.class === 'adversary_effect') continue;
            const statement = insideStatement || part.name === 'statement';
            if (statement && part.prose) fragments.push(...clean(part.prose).split(/\{\{\s*insert:\s*param,\s*[\w.-]+\s*\}\}/g).map(clean).filter(Boolean));
            prose(part.parts, statement);
          }
        };
        prose(unit.parts);
        let offset = 0;
        const description = clean(record.description);
        let electronicOffset = 0;
        const electronicMatches = fragments.every((fragment) => {
          const at = description.indexOf(fragment, electronicOffset);
          if (at < 0) return false;
          electronicOffset = at + fragment.length;
          return true;
        });
        const reviewed = assertReviewedNistDescription(payload.catalog, record, format === 'oscal-800-171' ? '171' : '172', electronicMatches);
        for (const fragment of reviewed ? [] : fragments) {
          const at = description.indexOf(fragment, offset);
          if (at < 0) throw new Error(`Lost publisher statement clause: ${record.id}`);
          offset = at + fragment.length;
        }
        if (!description) throw new Error(`Missing publisher statement: ${record.id}`);
        const containsProse = (value, raw, field) => {
          let position = 0;
          for (const fragment of clean(raw).split(/\{\{\s*insert:\s*param,\s*[\w.-]+\s*\}\}/g).map(clean).filter(Boolean)) {
            const at = clean(value).indexOf(fragment, position);
            if (at < 0) throw new Error(`Lost publisher ${field}: ${record.id}`);
            position = at + fragment.length;
          }
        };
        const assessment = (parts) => {
          for (const part of parts || []) {
            if (part.name === 'assessment-objective' && part.prose) {
              const objective = record.metadata?.assessment_objectives?.find((entry) => entry.id === part.id);
              if (!objective) throw new Error(`Lost publisher assessment objective: ${record.id}.${part.id}`);
              containsProse(objective.prose, part.prose, 'assessment objective');
            }
            if (part.name === 'assessment-method') {
              const method = record.metadata?.assessment_method_details?.find((entry) => entry.id === part.id);
              if (!method) throw new Error(`Lost publisher assessment method: ${record.id}.${part.id}`);
              const expectedMethod = part.props?.find((entry) => entry.name === 'method')?.value;
              if (method.method !== expectedMethod) throw new Error(`Changed publisher assessment method: ${record.id}.${part.id}`);
              const rawObjects = (part.parts || []).filter((entry) => entry.name === 'assessment-objects').map((entry) => entry.prose).join(' ');
              containsProse((method.electronic_objects || method.objects).join(' '), rawObjects, 'assessment objects');
            }
            assessment(part.parts);
          }
        };
        assessment(unit.parts);
        const effectGroups = (unit.parts || []).filter((part) => part.class === 'adversary_effect');
        const effects = effectGroups.flatMap((group) => group.parts || []);
        if (effects.length !== (record.metadata?.adversary_effects?.items?.length || 0)) throw new Error(`Lost publisher adversary effects: ${record.id}`);
        for (const effect of effects) {
          const projected = record.metadata.adversary_effects.items.find((entry) => entry.id === effect.id);
          if (!projected) throw new Error(`Lost publisher adversary effect: ${record.id}.${effect.id}`);
          containsProse(projected.description, effect.prose, 'adversary effect');
          const children = [...projected.impacts, ...projected.expected_results];
          if (children.length !== (effect.parts || []).length) throw new Error(`Lost publisher adversary effect context: ${record.id}`);
          for (const child of effect.parts || []) {
            const item = children.find((entry) => entry.id === child.id);
            if (!item) throw new Error(`Lost publisher adversary effect context: ${record.id}.${child.id}`);
            containsProse(item.text, child.prose, 'adversary effect context');
          }
        }
      }
    }
  }
  void options;
  return { raw_count: raw.size, eligible_count: eligible.size, imported_count: imported.size, excluded, raw_identity_sha256: digest(raw), imported_identity_sha256: digest(imported), semantic_content_sha256: semanticContentSha(records) };
}

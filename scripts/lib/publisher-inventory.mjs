import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assertReviewedNistDescription } from '../../tools/normalizers/nist-publication-reconciliation.mjs';

export function assertCuratedCatalogSemantics(id, records, evidence) {
  const byId = new Map(records.map((record) => [record.id, record]));
  if (byId.size !== records.length) throw new Error(`Duplicate source identities: ${id}`);
  if (id === 'fips-200') {
    if (records.length !== evidence.requirements.length) throw new Error('Incomplete FIPS 200 requirements');
    for (const expected of evidence.requirements) {
      const record = byId.get(expected.id);
      if (!record || record.description !== expected.requirement || record.title !== expected.heading.replace(/\s+\([A-Z]+\)$/, '')) throw new Error(`Lost FIPS 200 clause: ${expected.id}`);
    }
  } else if (id === 'cmmc-2') {
    const expected = [...evidence.level_1.requirements, ...evidence.level_3.requirements];
    if (records.length !== expected.length + 3) throw new Error('Incomplete CMMC public requirements');
    for (const requirement of expected) {
      const record = byId.get(requirement.id);
      if (!record || record.description !== requirement.description) throw new Error(`Lost CMMC selected requirement: ${requirement.id}`);
      if (requirement.selected_requirement && (record.metadata?.selected_requirement !== requirement.selected_requirement
        || !isDeepStrictEqual(record.metadata?.dod_parameters, requirement.dod_parameters))) throw new Error(`Changed CMMC assigned parameters: ${requirement.id}`);
    }
    const level3 = byId.get('LEVEL-3');
    if (level3?.metadata?.requires_800_171_rev !== 'rev2' || level3.metadata.requires_800_172) throw new Error('Incorrect CMMC Level 3 dependency');
  } else if (id === 'cui-policy') {
    const categories = records.filter((record) => record.type === 'cui-category');
    if (categories.length !== evidence.results.length) throw new Error('Incomplete NARA categories');
    for (const entry of evidence.results) {
      const record = byId.get(`CATEGORY-${entry.slug.toUpperCase().replace(/[^A-Z0-9]+/g, '-')}`);
      if (!record || record.title !== entry.title || record.description !== (entry.description || entry.title)) throw new Error(`Lost NARA category meaning: ${entry.slug}`);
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
        if (selected && ['oscal-800-171', 'oscal-800-172'].includes(format)) {
          semanticUnits.set(projected, node);
          semanticTypes.set(projected, format === 'oscal-800-171' ? '800-171-requirement' : '800-172-requirement');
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
    if (format === 'fedramp-2026') {
      if (record.type === 'definition') {
        if (record.description !== unit.definition || record.title !== (unit.term || record.id)) throw new Error(`Lost publisher definition: ${record.id}`);
        continue;
      }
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
      const withdrawn = unit.props?.some((prop) => prop.name === 'status' && prop.value === 'withdrawn');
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

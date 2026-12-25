import reviewed53Withdrawals from '../data/curated/nist-800-53-withdrawals.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assertPublisherInventory } from '../scripts/lib/publisher-inventory.mjs';
import { buildPublisherClausePresentation } from '../src/shared/source-text-presentation.mjs';
import { reviewedNistPublication } from '../tools/normalizers/nist-publication-reconciliation.mjs';

import { classifyOscalDocument, parse800171Catalog, parse800171CsvCatalog, parse800172Catalog, parse80053Catalog, parseCsfCatalog, validateOscalDocumentBoundary } from '../tools/normalizers/oscal-normalize.mjs';

const sample80053Assessment = JSON.parse(readFileSync('tests/fixtures/oscal/sample-800-53-assessment.json', 'utf8'));

test('all 200 final NIST requirements reconcile reviewed electronic differences without losing provenance', () => {
  const evidence = JSON.parse(readFileSync('data/curated/nist-final-publications.json', 'utf8'));
  for (const [family, parse] of [['171', parse800171Catalog], ['172', parse800172Catalog]]) {
    const publication = evidence.publications[family];
    const controls = Object.entries(publication.active).map(([id, row]) => ({
      id, class: family === '171' ? 'requirement' : 'security_requirement', title: row.title,
      parts: [{ name: 'statement', prose: row.reviewed_oscal_description || row.description }],
    }));
    for (const control of controls) {
      const assessment = publication.assessment?.rows[control.id];
      if (assessment?.method) control.parts.push({
        id: `${control.id}-method`, name: 'assessment-method', props: [{ name: 'method', value: assessment.method }],
        parts: [{ name: 'assessment-objects', prose: assessment.reviewed_objects.join('\n\n') }],
      });
      for (const objective of assessment?.reviewed_objectives || []) control.parts.push({
        id: objective.id, name: 'assessment-objective', prose: objective.prose,
        props: [{ name: 'label', value: objective.label }], links: objective.statement_refs.map((href) => ({ href })),
      });
    }
    const input = validOscalCatalog({ catalog: { groups: [{ id: 'requirements', class: 'family', controls }] } });
    input.catalog.uuid = publication.oscal_uuid;
    input.catalog.metadata.version = publication.oscal_version;
    assert.equal(reviewedNistPublication(input.catalog, family).sha256, publication.sha256);
    const records = parse(input, `nist-800-${family}`).records;
    assert.equal(records.length, family === '171' ? 97 : 103);
    for (const record of records) {
      const row = publication.active[record.id];
      assert.equal(record.description, row.description);
      if (row.reviewed_oscal_description) {
        assert.equal(record.metadata.publisher_reconciliation.electronic_description, row.reviewed_oscal_description);
        assert.equal(record.metadata.publisher_reconciliation.sha256, publication.sha256);
        assert.ok(buildPublisherClausePresentation(record.description, record.metadata.control_statement_parts));
      }
    }
    assertPublisherInventory(`oscal-800-${family}`, input, records);
    const nativeCorrected = structuredClone(input);
    nativeCorrected.catalog.uuid = '589968ad-4ec2-4b62-9ddc-78dd2ab91289';
    nativeCorrected.catalog.metadata.version = 'next-reviewed-input';
    nativeCorrected.catalog.metadata.title = family === '171'
      ? 'Protecting Controlled Unclassified Information in Nonfederal Systems and Organizations'
      : 'Enhanced Security Requirements for Protecting Controlled Unclassified Information';
    for (const control of nativeCorrected.catalog.groups[0].controls) control.parts[0].prose = publication.active[control.id].description;
    const correctedRecords = parse(nativeCorrected, `nist-800-${family}`).records;
    assertPublisherInventory(`oscal-800-${family}`, nativeCorrected, correctedRecords);
    assert.ok(correctedRecords.every((record) => !record.metadata?.publisher_reconciliation));
    const conflictingRevision = structuredClone(nativeCorrected);
    const knownDifference = controls.findIndex((control) => publication.active[control.id].reviewed_oscal_description);
    conflictingRevision.catalog.groups[0].controls[knownDifference].parts[0].prose = controls[knownDifference].parts[0].prose;
    assert.throws(() => parse(conflictingRevision, `nist-800-${family}`), /Unreviewed NIST electronic\/final publication difference/);
    const damaged = structuredClone(records);
    damaged[0].description = damaged[0].description.slice(0, -25);
    assert.throws(() => assertPublisherInventory(`oscal-800-${family}`, input, damaged), /Lost final NIST publication clause/);
    const changed = structuredClone(input);
    const reviewed = controls.findIndex((control) => publication.active[control.id].reviewed_oscal_description);
    changed.catalog.groups[0].controls[reviewed].parts[0].prose += ' Unreviewed change.';
    assert.throws(() => parse(changed, `nist-800-${family}`), /Unreviewed NIST electronic\/final publication difference/);
  }
});

function validOscalCatalog(document) {
  return {
    ...document,
    catalog: {
      uuid: '3d77bcf2-7a51-4a2f-90df-d8968f470e2f',
      metadata: {
        title: 'Normalizer test catalog',
        'last-modified': '2026-08-12T00:00:00Z',
        version: '1.0.0',
        'oscal-version': '1.1.2',
      },
      ...document.catalog,
    },
  };
}

test('OSCAL seam classifies supported Release 1 document models', () => {
  assert.equal(classifyOscalDocument(sample80053Assessment), 'catalog');
  assert.equal(classifyOscalDocument({ profile: { uuid: '1' } }), 'profile');
  assert.equal(classifyOscalDocument({ 'component-definition': { uuid: '1' } }), 'component-definition');
  assert.equal(classifyOscalDocument({ 'assessment-plan': { uuid: '1' } }), 'assessment-plan');
});

test('OSCAL seam rejects unsupported document models', () => {
  assert.throws(() => classifyOscalDocument({ 'system-security-plan': { uuid: '1' } }), /Unsupported OSCAL document model/);
});

test('OSCAL application boundary rejects malformed supported models before normalization', () => {
  assert.equal(validateOscalDocumentBoundary(sample80053Assessment), 'catalog');
  const missingMetadata = structuredClone(sample80053Assessment);
  delete missingMetadata.catalog.metadata;
  assert.throws(
    () => validateOscalDocumentBoundary(missingMetadata, 'catalog'),
    /Invalid OSCAL catalog at application boundary/,
  );
  assert.throws(
    () => validateOscalDocumentBoundary({ profile: { uuid: '3d77bcf2-7a51-4a2f-90df-d8968f470e2f' } }, 'profile'),
    /Invalid OSCAL profile at application boundary/,
  );
});

test('800-53 catalog normalization captures issue 11 assessment context', () => {
  const result = parse80053Catalog(sample80053Assessment, 'nist-oscal');
  const record = result.records.find((item) => item.id === 'AC-2');

  assert.equal(record.source.key, 'nist-oscal');
  assert.ok(record.metadata.assessment);
  assert.equal(record.metadata.assessment.source_key, 'nist-800-53a-assessment-procedures');
  assert.deepEqual(record.metadata.assessment.methods.map((entry) => entry.method), ['EXAMINE', 'INTERVIEW']);
  assert.deepEqual(record.metadata.assessment.objects[0], ['Access control policy', 'system security plan']);
  assert.ok(record.metadata.assessment.objectives.some((entry) => entry.label === 'AC-02a.[01]'));
  assert.match(record.metadata.assessment.procedure_text, /account managers are assigned/i);
});

test('800-171 Rev. 2 CSV normalization preserves requirement identifiers and discussions', () => {
  const csv = [
    'Family,Basic/Derived Security Requirement,Identifier,Sort-As, Security Requirement,Discussion',
    'Access Control,Basic,3.1.1,03.01.01,"Limit system access to authorized users.","Access control discussion."',
  ].join('\n');
  const result = parse800171CsvCatalog(csv, 'nist-800-171-rev2');
  assert.equal(result.source_key, 'nist-800-171-rev2');
  assert.deepEqual(result.records[0], {
    id: '3.1.1',
    type: '800-171-requirement',
    framework: '800-171',
    title: '3.1.1',
    family: 'Access Control',
    description: 'Limit system access to authorized users.',
    metadata: { discussion: 'Access control discussion.' },
  });
});

test('800-53 catalog normalization substitutes assignment and selection ODP moustaches', () => {
  const catalog = {
    catalog: {
      groups: [{
        id: 'ac',
        class: 'family',
        title: 'Access Control',
        controls: [{
          id: 'ac-2',
          class: 'SP800-53',
          title: 'Account Management',
          params: [
            { id: 'ac-02_odp.03', label: 'personnel or roles' },
            {
              id: 'ac-02_odp.10',
              select: { 'how-many': 'one-or-more', choice: ['monthly', 'quarterly', 'annually'] },
            },
          ],
          parts: [{
            id: 'ac-2_smt',
            name: 'statement',
            parts: [
              { id: 'ac-2_smt.e', name: 'item', props: [{ name: 'label', value: 'e.' }], prose: 'Require approvals by {{ insert: param, ac-02_odp.03 }} for requests to create accounts;' },
              {
                id: 'ac-2_smt.j', name: 'item', props: [{ name: 'label', value: 'j.' }], prose: 'Review accounts {{ insert: param, ac-02_odp.10 }}:',
                parts: [{ id: 'ac-2_smt.j.1', name: 'item', props: [{ name: 'label', value: '1.' }], prose: 'Record the result.' }],
              },
            ],
          }],
        }],
      }],
    },
  };
  const result = parse80053Catalog(validOscalCatalog(catalog), 'nist-oscal');
  const record = result.records.find((item) => item.id === 'AC-2');
  assert.match(record.description, /\[Assignment: personnel or roles\]/);
  assert.match(record.description, /\[Selection \(one or more\): monthly; quarterly; annually\]/);
  assert.doesNotMatch(record.description, / by for /);
  const [statement] = record.metadata.control_statement_parts;
  const [approval, review] = statement.children;
  const [resultClause] = review.children;
  assert.deepEqual([statement.id, approval.label, review.label, resultClause.label], ['ac-2_smt', 'e.', 'j.', '1.']);
  assert.equal(resultClause.id, 'ac-2_smt.j.1');
  assert.deepEqual([approval, review, resultClause].map(({ start, end }) => record.description.slice(start, end)), [
    'Require approvals by [Assignment: personnel or roles] for requests to create accounts;',
    'Review accounts [Selection (one or more): monthly; quarterly; annually]:',
    'Record the result.',
  ]);
});

test('800-53 catalog normalization resolves nested selection choices and falls back for unresolved refs', () => {
  const catalog = {
    catalog: {
      groups: [{
        id: 'sc',
        class: 'family',
        title: 'System and Communications Protection',
        controls: [{
          id: 'sc-30',
          class: 'SP800-53',
          title: 'Concealment and Misdirection',
          controls: [{
            id: 'sc-30.3',
            class: 'SP800-53-enhancement',
            title: 'Change Processing and Storage Locations',
            params: [
              { id: 'sc-30.03_odp.01', label: 'processing and/or storage' },
              {
                id: 'sc-30.03_odp.02',
                select: { choice: ['{{ insert: param, sc-30.03_odp.03 }}', 'random time intervals'] },
              },
              { id: 'sc-30.03_odp.03', label: 'time frequency' },
            ],
            parts: [{
              id: 'sc-30.3_smt',
              name: 'statement',
              prose: 'Change the location of {{ insert: param, sc-30.03_odp.01 }} {{ insert: param, sc-30.03_odp.02 }}.',
            }],
          }],
        }],
      }],
    },
  };
  const result = parse80053Catalog(validOscalCatalog(catalog), 'nist-oscal');
  const record = result.records.find((item) => item.id === 'SC-30.3');
  assert.match(record.description, /\[Selection: \[Assignment: time frequency\]; random time intervals\]/);

  const missingParamCatalog = {
    catalog: {
      groups: [{
        id: 'xx',
        class: 'family',
        title: 'Test Family',
        controls: [{
          id: 'xx-1',
          class: 'SP800-53',
          title: 'Test Control',
          params: [],
          parts: [{ id: 'xx-1_smt', name: 'statement', prose: 'Do the thing within {{ insert: param, xx-01_odp.missing }}.' }],
        }],
      }],
    },
  };
  const missingResult = parse80053Catalog(validOscalCatalog(missingParamCatalog), 'nist-oscal');
  const missingRecord = missingResult.records.find((item) => item.id === 'XX-1');
  assert.match(missingRecord.description, /\[Assignment: organization-defined value\]/);
});

test('800-53 catalog normalization excludes assessment-objective and assessment-method prose from description', () => {
  const result = parse80053Catalog(sample80053Assessment, 'nist-oscal');
  const record = result.records.find((item) => item.id === 'AC-2');
  assert.match(record.description, /Define account types allowed for the system/);
  assert.doesNotMatch(record.description, /account types allowed for use within the system are defined and documented/);
  assert.doesNotMatch(record.description, /account managers are assigned/);
  assert.doesNotMatch(record.description, /Access control policy/);
  assert.doesNotMatch(record.description, /System owners/);
});

test('800-53 catalog normalization marks withdrawn controls and captures superseded_by', () => {
  const catalog = {
    catalog: {
      groups: [{
        id: 'ac',
        class: 'family',
        title: 'Access Control',
        controls: [{
          id: 'ac-13',
          class: 'SP800-53',
          title: 'Supervision and Review — Access Control',
          props: [{ name: 'status', value: 'withdrawn' }],
          links: [
            { href: '#ac-2', rel: 'incorporated-into' },
            { href: '#au-6', rel: 'incorporated-into' },
          ],
        }],
      }],
    },
  };
  const result = parse80053Catalog(validOscalCatalog(catalog), 'nist-oscal');
  const record = result.records.find((item) => item.id === 'AC-13');
  assert.equal(record.status, 'withdrawn');
  assert.deepEqual(record.metadata.superseded_by, ['AC-2', 'AU-6']);
});

test('800-172 catalog normalization preserves enhanced requirement identifiers', () => {
  const catalog = {
    catalog: {
      groups: [{
        id: 'SP_800_172_3_0_0_3.1',
        class: 'family',
        title: 'Access Control',
        controls: [{
          id: 'SP_800_172_3_0_0_03.01.01E',
          class: 'security_requirement',
          title: 'Dual Authorization',
          parts: [{ name: 'statement', prose: 'Protect critical CUI functions.' }],
        }],
      }],
    },
  };
  const result = parse800172Catalog(validOscalCatalog(catalog), 'nist-800-172-rev3');
  assert.equal(result.source_key, 'nist-800-172-rev3');
  assert.deepEqual(result.records[0], {
    id: '3.1.1E',
    type: '800-172-requirement',
    framework: '800-172',
    title: 'Dual Authorization',
    family: 'Access Control',
    description: 'Protect critical CUI functions.',
    // No 'guidance'/'related' parts in this fixture, so metadata stays
    // undefined rather than an empty object — same convention as 800-53.
    metadata: undefined,
  });
});

test('800-53 catalog normalization separates Discussion from the control statement and never truncates either', () => {
  const longSentence = 'This is a very long discussion sentence about account management practices. '.repeat(30);
  const catalog = {
    catalog: {
      groups: [{
        id: 'ac',
        class: 'family',
        title: 'Access Control',
        controls: [{
          id: 'ac-2',
          class: 'SP800-53',
          title: 'Account Management',
          links: [
            { href: '#ac-3', rel: 'related' },
            { href: '#ac-6', rel: 'related' },
            { href: '#2956e175', rel: 'reference' },
          ],
          parts: [
            { id: 'ac-2_smt', name: 'statement', prose: longSentence },
            { id: 'ac-2_gdn', name: 'guidance', prose: longSentence },
          ],
        }],
      }],
    },
  };
  const result = parse80053Catalog(validOscalCatalog(catalog), 'nist-oscal');
  const record = result.records.find((item) => item.id === 'AC-2');
  assert.ok(record.description.length > 1200, 'statement text must not be capped');
  assert.ok(!record.description.endsWith('...'), 'statement must not be artificially truncated');
  assert.ok(record.metadata.discussion.length > 1200, 'discussion text must not be capped');
  assert.ok(!record.metadata.discussion.endsWith('...'));
  assert.deepEqual(record.metadata.related_controls, ['AC-3', 'AC-6']);
});

test('CSF 2.0 catalog normalization threads Function and Category grouping onto each subcategory', () => {
  const catalog = {
    catalog: {
      groups: [{
        id: 'GV',
        class: 'function',
        title: 'GOVERN',
        groups: [{
          id: 'GV.OC',
          class: 'category',
          title: 'Organizational Context',
          controls: [{
            id: 'GV.OC-01',
            class: 'subcategory',
            title: 'GV.OC-01',
            parts: [{ prose: 'The organizational mission is understood.' }],
          }],
        }],
      }],
    },
  };
  const result = parseCsfCatalog(validOscalCatalog(catalog), 'nist-oscal');
  assert.equal(result.source_key, 'nist-oscal');
  assert.deepEqual(result.records[0], {
    id: 'GV.OC-01',
    type: 'csf-subcategory',
    framework: 'csf',
    title: 'GV.OC-01',
    description: 'The organizational mission is understood.',
    function_id: 'GV',
    function: 'GOVERN',
    category_id: 'GV.OC',
    category: 'Organizational Context',
  });
});

test('OSCAL normalization never promotes a title or identifier into missing publisher prose', () => {
  const catalog171 = validOscalCatalog({
    catalog: {
      groups: [{
        id: 'ac',
        class: 'family',
        title: 'Access Control',
        controls: [{ id: '3.1.1', class: 'requirement', title: '3.1.1' }],
      }],
    },
  });
  assert.throws(() => parse800171Catalog(catalog171, 'nist-oscal'), /Active 800-171 requirement 3.1.1 is missing publisher prose/);

  const catalog172 = validOscalCatalog({
    catalog: {
      groups: [{
        id: 'ac',
        class: 'family',
        title: 'Access Control',
        controls: [{ id: '3.1.1e', class: 'security_requirement', title: '3.1.1e' }],
      }],
    },
  });
  assert.throws(() => parse800172Catalog(catalog172, 'nist-oscal'), /Active 800-172 requirement 3.1.1E is missing publisher prose/);
});


test('all 45 published Rev. 3 withdrawals retain status, typed destinations and external references', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/oscal/nist-rev3-withdrawals.json', 'utf8'));
  for (const [edition, parse, expected] of [['171', parse800171Catalog, 33], ['172', parse800172Catalog, 12]]) {
    const input = fixture[edition];
    const records = parse({ catalog: input.catalog }, `nist-800-${edition}`).records;
    assert.equal(records.length, expected);
    for (const [index, record] of records.entries()) {
      const original = input.catalog.groups[0].controls[index];
      assert.equal(record.status, 'withdrawn');
      assert.equal(record.metadata.publisher_withdrawal.status, 'withdrawn');
      assert.deepEqual(record.metadata.publisher_withdrawal.references.map(({ relationship, href }) => ({ rel: relationship, href })), original.links || []);
      for (const reference of record.metadata.publisher_withdrawal.references) {
        if (reference.target_id) {
          assert.ok(input.all_ids.some((id) => id.endsWith(reference.href.replace(/^#/, ''))), `${edition}: ${reference.href} must resolve in the same edition`);
        } else assert.equal(reference.relationship, 'external_reference');
      }
    }
  }
  const r171 = parse800171Catalog({ catalog: fixture['171'].catalog }, 'nist-800-171').records;
  assert.deepEqual(r171.find((r) => r.id === '3.1.13').metadata.publisher_withdrawal.references,
    [{ relationship: 'addressed_by', href: '03.13.08', target_id: '3.13.8', target_catalog: 'nist-800-171' }]);
  const r172 = parse800172Catalog({ catalog: fixture['172'].catalog }, 'nist-800-172').records;
  assert.deepEqual(r172.find((r) => r.id === '3.1.3E').metadata.publisher_withdrawal.references.filter((r) => r.target_id).map((r) => r.target_id), ['3.1.9E', '3.1.10E']);
  const damaged = structuredClone(r172);
  const citation = damaged.find((record) => record.id === '3.1.3E').metadata.publisher_withdrawal.references.find((reference) => reference.cited_id);
  assert.equal(citation.cited_id, '3.1.3');
  citation.cited_catalog = 'nist-800-172';
  assert.throws(() => assertPublisherInventory('oscal-800-172', { catalog: fixture['172'].catalog }, damaged), /Unreviewed NIST withdrawal destinations/);
  const wrongWording = structuredClone(r172);
  wrongWording[0].metadata.publisher_withdrawal.published_relationship = 'incorporated_into';
  assert.throws(() => assertPublisherInventory('oscal-800-172', { catalog: fixture['172'].catalog }, wrongWording), /Lost final NIST withdrawal wording/);
});


test('all 182 SP 800-53 withdrawals retain both publisher relationships and reject same-count destination loss', () => {
  const reviewed = reviewed53Withdrawals;
  const controls = Object.entries(reviewed.withdrawals).map(([id, references]) => ({
    id: id.toLowerCase(), class: id.includes('.') ? 'SP800-53-enhancement' : 'SP800-53', title: id,
    props: [{ name: 'status', value: 'withdrawn' }],
    links: references.map(reference => ({ rel: reference.relationship, href: reference.source_href })),
  }));
  const input = validOscalCatalog({ catalog: { groups: [{ id: 'withdrawals', class: 'family', controls }] } });
  const records = parse80053Catalog(input, 'nist-oscal').records;
  assert.equal(records.length, 182);
  assert.equal(records.flatMap(record => record.metadata.publisher_withdrawal.references).length, 200);
  assert.equal(records.flatMap(record => record.metadata.publisher_withdrawal.references).filter(reference => reference.relationship === 'moved-to').length, 34);
  assertPublisherInventory('oscal-800-53', input, records);
  const mutated = structuredClone(records);
  mutated.find(record => record.id === 'AT-3.4').metadata.publisher_withdrawal.references[0].source_href = '#ac-1';
  assert.throws(() => assertPublisherInventory('oscal-800-53', input, mutated), /Lost NIST withdrawal relationship/);
  const clause = records.find(record => record.id === 'AC-2.10').metadata.publisher_withdrawal.references[0];
  assert.equal(clause.target_id, 'AC-2');
  assert.equal(clause.clause_id, 'ac-2_smt.k');
  assert.equal(records.find(record => record.id === 'SA-12').metadata.publisher_withdrawal.references.some(reference => reference.target_id === 'FAMILY-SR'), true);
});

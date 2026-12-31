import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createFederalGraphRuntime } from "../src/app/runtime.mjs";
import { buildLibrarySearch } from "../scripts/build-framework-data.mjs";
import { matchingLibraryReferenceDestinations, publicationSearchDestination, recordSearchPatch, searchPublicationDestinations } from "../src/ui/lib/searchDestinations.mjs";

test("every admitted directory name and official title lead to their publication without substring guesses", () => {
  const registry = JSON.parse(readFileSync("data/source-registry.json", "utf8"));
  const { presentation } = JSON.parse(readFileSync("data/curated/atlas-territory-geography.json", "utf8"));
  const catalogs = registry.catalog_source_bundles.map(({ catalog_id: id, publication_source_id: source_id }) => ({
    id, source_id, name: presentation[id].alias, leaf_record_count: 1,
    officialTitle: registry.publications.find((item) => item.id === source_id).name,
  }));
  for (const catalog of catalogs) {
    for (const phrase of [catalog.name, catalog.officialTitle]) {
      const hits = searchPublicationDestinations(phrase.toUpperCase(), catalogs);
      assert.equal(hits.filter((row) => row.id === catalog.id).length, 1, phrase);
      assert.deepEqual(searchPublicationDestinations(phrase + " implementation note", catalogs), []);
    }
  }
  const cpg = catalogs.find(({ id }) => id === "cisa-cpg");
  assert.deepEqual(searchPublicationDestinations(cpg.officialTitle, [{ ...cpg, leaf_record_count: 0 }]), []);
  assert.deepEqual(searchPublicationDestinations("", catalogs), []);
});

function indexedRuntime() {
  const search = JSON.parse(readFileSync("data/generated/library-search.json", "utf8")).library_search;
  const indexArtifact = JSON.parse(readFileSync("data/generated/library-search-index.json", "utf8"));
  const index = indexArtifact.library_search_index;
  const columns = index.fields.map(() => []);
  for (const shard of indexArtifact.sharded_collection.shards) {
    const chunk = JSON.parse(readFileSync(`data/generated/${shard.path}`, "utf8")).library_search_index;
    chunk.columns.forEach((column, fieldIndex) => columns[fieldIndex].push(...column));
  }
  return createFederalGraphRuntime({
    sources: [],
    nodes: [],
    edges: [],
    evidence: [],
    findings: [],
    librarySearch: {
      ...search,
      documents: [],
      indexed_transport: { ...index, columns },
    },
  });
}

test("columnar Library index preserves benchmark search answers without eager record expansion", () => {
  const runtime = indexedRuntime();
  assert.equal(runtime.searchLibrary("AC-2")[0].id, "nist-800-53:AC-2");
  assert.equal(runtime.searchLibrary("AC-02")[0].id, "nist-800-53:AC-2");
  assert.equal(runtime.searchLibrary("ac02")[0].id, "nist-800-53:AC-2");
  assert.equal(runtime.searchLibrary("AC 02")[0].id, "nist-800-53:AC-2");
  assert.equal(runtime.searchLibrary("AC-02(01)")[0].id, "nist-800-53:AC-2.1");
  assert.equal(runtime.searchLibrary("CCI-225")[0].id, "disa-cci:CCI-000225");
  assert.equal(runtime.searchLibrary("NIST AC-02")[0].id, "nist-800-53:AC-2");
  assert.equal(runtime.searchLibrary("account management")[0].id, "nist-800-53:AC-2");
  assert.equal(runtime.searchLibrary("V-205646")[0].id, "disa-stig:V-205646");
  assert.equal(runtime.searchLibrary("205646")[0].id, "disa-stig:V-205646");
  assert.equal(runtime.searchLibrary("V205646")[0].id, "disa-stig:V-205646");
  assert.equal(runtime.searchLibrary("v 205646")[0].id, "disa-stig:V-205646");
  assert.equal(runtime.searchLibrary("SV-205646")[0].id, "disa-stig:V-205646");
  assert.equal(runtime.searchLibrary("WN19-DC-000290")[0].id, "disa-stig:V-205646");
  assert.equal(runtime.searchLibrary("WN19 DC 000290")[0].id, "disa-stig:V-205646");
  assert.ok(runtime.searchLibrary("2019").length > 0);
  assert.ok(
    runtime.searchLibrary("zero trust").some((record) => record.catalog_id === "nist-zt"),
  );
});

test("columnar Library index retains governed tags for the tag filter contract", () => {
  const runtime = indexedRuntime();
  const tagged = runtime.searchLibrary("", { catalog_id: "disa-stig" });
  assert.ok(tagged.some((record) => Array.isArray(record.taxonomy_tags)));
});

test("columnar Library index applies multi-publication area constraints before its result cap", () => {
  const runtime = indexedRuntime();
  const implementationCatalogs = ["disa-stig", "disa-srg"];
  const results = runtime.searchLibrary("", { catalog_ids: implementationCatalogs });

  assert.ok(results.length > 0);
  assert.ok(results.every((record) => implementationCatalogs.includes(record.catalog_id)));
});


test("columnar MFA discovery retains the complete reviewed top-five expected set", () => {
  const runtime = indexedRuntime();
  const required = ["nist-800-53:IA-2.1", "nist-800-53:IA-2.2", "nist-800-53:IA-5"];
  const actual = runtime.searchLibrary("MFA").slice(0, 5).map(record => record.id);
  for (const id of required) assert.ok(actual.includes(id), id);
  assert.equal(new Set(actual).size, actual.length);
});

test("MFA discovery preserves qualifiers, publication filters and exact IDs in both transports", () => {
  // Synthetic transport fixture; the canonical relevance set is independently
  // reviewed and separately checked against the actual generated corpus above.
  const records = [
    ["nist-800-53:IA-2.1", "Multi-factor Authentication to Privileged Accounts", "control"],
    ["nist-800-53:IA-2.2", "Multi-factor Authentication to Non-Privileged Accounts", "control"],
    ["nist-800-53:IA-5", "Authenticator Management", "control"],
    ["nist-800-53:IA-2.10", "Single Sign-On", "control"],
    ["nist-800-53a:IA-2.1", "Multifactor Authentication Assessment", "assessment_procedure"],
    ["fixture-external:one", "Multifactor Authentication External Users", "control"],
    ["mitre-d3fend:D3-MFA", "Multi-factor Authentication", "countermeasure"],
  ].map(([id, title, object_type]) => ({
    id, item_id: id.split(":")[1], title, object_type, catalog_id: id.split(":")[0],
    source_name: "Synthetic transport fixture", official_text_preview: title, taxonomy_tags: [],
  }));
  for (const columnar of [false, true]) {
    const make = documents => {
      const fields = Object.keys(documents[0]);
      const librarySearch = columnar
        ? { documents: [], indexed_transport: { format: "columns-v1", fields, columns: fields.map(field => documents.map(record => record[field])) } }
        : { documents };
      return createFederalGraphRuntime({ sources: [], nodes: [], edges: [], evidence: [], findings: [], librarySearch });
    };
    const runtime = make(records);
    for (const query of ["MFA", "2FA", "multi-factor authentication", "multifactor authentication", "two factor authentication"]) {
      const actual = runtime.searchLibrary(query).map(record => record.id);
      assert.deepEqual(actual.slice(0, 3), ["nist-800-53:IA-2.1", "nist-800-53:IA-2.2", "nist-800-53:IA-5"]);
      assert.equal(new Set(actual).size, actual.length);
      assert.equal(runtime.getLibraryTagContext(query).result_count, actual.length);
    }
    // Identifiers that contain the term stay exact lookups.
    for (const query of ["D3-MFA", "mitre-d3fend:D3-MFA"]) {
      assert.equal(runtime.searchLibrary(query)[0]?.id, "mitre-d3fend:D3-MFA", query);
    }
    assert.deepEqual(runtime.searchLibrary("MFA external users").map(record => record.id), ["fixture-external:one"]);
    assert.deepEqual(runtime.searchLibrary("MFA", { catalog_id: "fixture-external" }).map(record => record.id), ["fixture-external:one"]);
    assert.deepEqual(runtime.searchLibrary("MFA", { catalog_ids: ["nist-800-53a"] }).map(record => record.id), ["nist-800-53a:IA-2.1"]);
    const exact = runtime.searchLibrary("IA-2.1").map(record => record.id);
    assert.ok(exact.includes("nist-800-53:IA-2.1"));
    assert.ok(!exact.includes("nist-800-53:IA-2.10"));
    // A preview hit in the first spelling must not discard a stronger title
    // hit from the second spelling before the two expansions are combined.
    const preview = "multifactor authentication contractor";
    const ranked = make([
      { ...records[5], id: "fixture-external:a-preview", item_id: "a-preview", title: "Other", official_text_preview: preview },
      { ...records[5], id: "fixture-external:z-title", item_id: "z-title", title: "Multi-factor authentication contractor", official_text_preview: preview },
    ]);
    assert.equal(ranked.searchLibrary("MFA contractor")[0].id, "fixture-external:z-title");
  }
});

test("approved Library defaults keep ambiguous identifiers, exact records and publication counts in both transports", () => {
  const records = [
    ["nist-800-53a", "AC-2", "Account Management Assessment"],
    ["nist-800-53", "AC-2", "Account Management"],
    ["nist-800-53a", "AC-2.1", "Account Management Enhancement Assessment"],
    ["nist-800-53", "AC-2.1", "Account Management Enhancement"],
    ["nist-800-171-rev2", "3.1.1", "Account Management"],
    ["nist-800-171", "3.1.1", "Account Management"],
    ["mitre-attack", "T1001", "Data Obfuscation"],
    ["disa-cci", "CCI-000366", "Account Management"],
    ["disa-stig", "V-253254", "Windows Account Management"],
    ...Array.from({ length: 105 }, (_, index) => ["fixture", `X-${index}`, "Account Management"]),
  ].map(([catalog_id, item_id, title]) => ({
    catalog_id, item_id, title, id: `${catalog_id}:${item_id}`, official_text_preview: title,
  }));
  const fields = Object.keys(records[0]);
  for (const librarySearch of [
    { documents: records },
    { documents: [], indexed_transport: { format: "columns-v1", fields, columns: fields.map((field) => records.map((record) => record[field])) } },
  ]) {
    const runtime = createFederalGraphRuntime({ sources: [], nodes: [], edges: [], evidence: [], findings: [], librarySearch });
    for (const identifier of ["T1001", "CCI-000366", "V-253254"]) {
      assert.equal(runtime.findUniqueLibraryIdentifier(identifier)?.item_id, identifier);
    }
    for (const identifier of ["AC-2", "AC-2(1)"]) {
      const results = runtime.searchLibrary(identifier);
      assert.deepEqual(results.map((item) => item.catalog_id), ["nist-800-53", "nist-800-53a"]);
      assert.equal(runtime.findUniqueLibraryIdentifier(identifier), null);
    }
    assert.equal(runtime.findUniqueLibraryIdentifier("T100"), null);
    assert.equal(runtime.findUniqueLibraryIdentifier("Data Obfuscation"), null);
    assert.deepEqual(runtime.searchLibrary("3.1.1 Rev. 2").map((item) => item.catalog_id), ["nist-800-171-rev2"]);
    assert.deepEqual(runtime.searchLibrary("3.1.1 Rev. 3").map((item) => item.catalog_id), ["nist-800-171"]);
    assert.equal(runtime.searchLibrary("3.1.1 Rev. 2", { catalog_id: "nist-800-171" }).length, 0);
    assert.equal(runtime.searchLibrary("account management").length, 100);
    const groups = runtime.getLibraryPublicationContext("account management");
    assert.equal(groups.find(({ id }) => id === "fixture")?.count, 105);
    assert.equal(groups.find(({ id }) => id === "nist-800-53")?.count, 2);
  }
});

test("named Library destinations link only to verified records and publication scopes", () => {
  const catalogs = [{ id: "fedramp-rev5", name: "FedRAMP Rev. 5" }, { id: "disa-stig", name: "DISA STIG" }];
  const moderateId = "fedramp-rev5:MODERATE";
  const [moderate] = searchPublicationDestinations("FedRAMP Moderate", catalogs, (id) =>
    id === moderateId ? { id, title: "Moderate Impact Baseline" } : null);
  assert.equal(moderate.name, "Moderate Impact Baseline");
  assert.deepEqual(publicationSearchDestination(moderate), { view: "library-detail", patch: { node: moderateId } });

  const [fallback] = searchPublicationDestinations("FedRAMP Moderate", catalogs, () => null);
  assert.deepEqual(publicationSearchDestination(fallback), {
    view: "catalog-detail", patch: { catalog: "fedramp-rev5", family: "", query: "MODERATE", browseAll: "true" },
  });
  const [benchmarkScope] = searchPublicationDestinations("Windows Server 2022 STIG", catalogs);
  assert.deepEqual(publicationSearchDestination(benchmarkScope), {
    view: "catalog-detail", patch: { catalog: "disa-stig", family: "", query: "Windows Server 2022", browseAll: "" },
  });
  assert.deepEqual(searchPublicationDestinations("Windows Server 2022", catalogs), []);
  assert.deepEqual(searchPublicationDestinations("CMMC Level 2", catalogs), []);
});

test("CPG and FISMA searches expose supported references without admitting the two unverified stubs", () => {
  const catalogues = [{ id: 'fips-199', name: 'FIPS 199' }, { id: 'nist-800-53b', name: 'SP 800-53B' }, { id: 'fisma-reference', name: 'Unverified interpretation' }];
  const fisma = searchPublicationDestinations('FISMA', catalogues);
  assert.deepEqual(fisma.map(row => row.id), ['fips-199', 'nist-800-53b']);
  assert.ok(fisma.every(row => !row.recordId && !row.family && !row.query));
  const cisa = { name: 'CISA Cross-Sector Cybersecurity Performance Goals (CPGs)', href: 'https://www.cisa.gov/cross-sector-cybersecurity-performance-goals' };
  assert.deepEqual(matchingLibraryReferenceDestinations('CISA CPG', [cisa]), [cisa]);
  assert.deepEqual(matchingLibraryReferenceDestinations('CPGs', [cisa]), [cisa]);
  assert.deepEqual(matchingLibraryReferenceDestinations('unrelated', [cisa]), []);
  assert.deepEqual(searchPublicationDestinations('CISA CPG', [{ id: 'cisa-cpg', name: 'Unverified summary' }]), []);
  assert.deepEqual(searchPublicationDestinations('CISA CPG', [{ id: 'cisa-cpg', name: 'CISA CPG 2.0', source_id: 'cisa-cpg', record_count: 34 }]).map(row => row.id), ['cisa-cpg']);
  const nativeCisa = JSON.parse(readFileSync('data/generated/catalog-bootstrap.json', 'utf8')).catalog_bootstrap.catalogs.find(catalog => catalog.id === 'cisa-cpg');
  assert.ok(nativeCisa.leaf_record_count > 0);
  assert.deepEqual(searchPublicationDestinations('CISA CPG', [nativeCisa]).map(row => row.id), ['cisa-cpg']);
  assert.deepEqual(searchPublicationDestinations('CISA CPG', [{ ...nativeCisa, leaf_record_count: 0 }]), []);
});

test('exact admitted collaborator names keep their named guide destinations in the columnar index', () => {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const artifact = read('data/generated/library-search.json');
  const index = read('data/generated/library-search-index.json').library_search_index;
  const roster = read('data/nist-zt.json').records.filter(row => row.type === 'zt_collaborator');
  const guideId = 'nist-zt:SP1800-35';
  assert.deepEqual(Object.keys(artifact.library_search.record_sections), [guideId]);
  assert.equal(index.fields.includes('record_sections'), false, 'No empty per-record column is added for unrelated publications.');
  let total = 0, scoped = 0;
  for (const shard of artifact.sharded_collection.shards) {
    const rows = read(`data/generated/${shard.path}`).library_search.documents;
    for (const row of rows) {
      total += 1;
      if (Object.hasOwn(row, 'record_sections')) {
        scoped += 1;
        assert.equal(row.id, guideId);
        assert.deepEqual(row.record_sections, roster.map(({ id, title }) => ({ id, name: title })));
      }
    }
  }
  assert.equal(total, artifact.library_search.document_count);
  assert.equal(scoped, 1);
  const runtime = indexedRuntime();
  for (const participant of roster) {
    const guide = runtime.searchLibrary(participant.title).find(row => row.id === guideId);
    assert.ok(guide, participant.title);
    assert.deepEqual(recordSearchPatch(guide, participant.title), { node: guideId, recordSection: participant.id });
    assert.deepEqual(recordSearchPatch(guide, ''), { node: guideId });
  }
  const products = read('data/nist-zt.json').records.filter(row => row.type === 'zt_product_component' && row.title.includes('Appgate'));
  for (const filters of [{}, { catalog_id: 'nist-zt' }]) {
    const results = runtime.searchLibrary('Appgate', filters);
    assert.equal(results[0].id, guideId);
    for (const product of products) assert.ok(results.some(row => row.id === `nist-zt:${product.id}`), product.id);
  }
});

test('keyword aliases retain product and topical matches while source identifiers remain exact in both transports', () => {
  const guideId = 'nist-zt:SP1800-35';
  const names = ['Appgate', 'F5', 'Microsoft'];
  const sections = names.map((name, index) => ({ name, id: `COLLABORATOR-${index}` }));
  const words = ['CUI', 'CCI', 'ID', 'CTI', 'APP', 'OPSEC', 'WATER', 'CONTRACT'];
  const document = (id, title, extra = {}) => ({
    id, item_id: id.split(':')[1], title, catalog_id: id.split(':')[0],
    object_type: 'requirement', source_name: 'Reviewed source', official_text_preview: title,
    search_aliases: [], ...extra,
  });
  const documents = [
    document(guideId, 'Implementing a Zero Trust Architecture', { search_aliases: names, record_sections: sections }),
    ...names.map((name, index) => document(`nist-zt:PRODUCT-${index}`, `${name} product`)),
    document('cui-policy:TOPIC', 'Category', { search_aliases: [...words, 'CUI//SP-CTI'], identifier_aliases: ['CUI//SP-CTI'] }),
    ...words.map((word, index) => document(`other:TOPIC-${index}`, `${word} context`)),
    document('nist-critical-software:SM-1-1', 'Security objective', { search_aliases: ['SM-1.1'], identifier_aliases: ['SM-1.1'] }),
  ];
  const identifiers = Object.fromEntries(documents.filter(row => row.identifier_aliases).map(row => [row.id, row.identifier_aliases]));
  for (const columnar of [false, true]) {
    const fields = [...new Set(documents.flatMap(row => Object.keys(row)))].filter(field => !['record_sections', 'identifier_aliases'].includes(field));
    const runtime = createFederalGraphRuntime({
      sources: [], nodes: [], edges: [], evidence: [], findings: [],
      librarySearch: {
        documents: columnar ? [] : documents,
        record_sections: { [guideId]: sections }, identifier_aliases: identifiers,
        ...(columnar ? { indexed_transport: { format: 'columns-v1', fields, columns: fields.map(field => documents.map(row => row[field])) } } : {}),
      },
    });
    for (const [index, name] of names.entries()) {
      const results = runtime.searchLibrary(name);
      assert.equal(results[0].id, guideId);
      assert.ok(results.some(row => row.id === `nist-zt:PRODUCT-${index}`));
    }
    for (const [index, word] of words.entries()) {
      const ids = runtime.searchLibrary(word).map(row => row.id);
      assert.ok(ids.includes('cui-policy:TOPIC'), word);
      assert.ok(ids.includes(`other:TOPIC-${index}`), word);
    }
    assert.deepEqual(runtime.searchLibrary('CUI//SP-CTI').map(row => row.id), ['cui-policy:TOPIC']);
    assert.deepEqual(runtime.searchLibrary('SM-1.1').map(row => row.id), ['nist-critical-software:SM-1-1']);
  }
});

test('source-owned alias kinds separate participant and category words from publisher IDs and full markings', () => {
  const node = (id, metadata) => ({ id, node_type: 'requirement', source_id: 'fixture', label: id, metadata });
  const result = buildLibrarySearch({
    sources: [{ id: 'fixture', display_name: 'Reviewed source' }], edges: [],
    nodes: [
      node('nist-zt:SP1800-35', { catalog_id: 'nist-zt', item_id: 'SP1800-35', participation: { participants: [{ id: 'COLLABORATOR-F5', name: 'F5' }] } }),
      node('cui-policy:CATEGORY', { catalog_id: 'cui-policy', item_id: 'CATEGORY', cui_registry: { category_marking: 'CTI', banner_marking: 'CUI//SP-CTI', alternative_banner_markings: { alternate: 'CUI//CTI' } } }),
      node('cui-policy:QUALIFIED', { catalog_id: 'cui-policy', item_id: 'QUALIFIED', cui_registry: { category_marking: 'ADPO', banner_marking: 'Banner Marking for Specified Authorities: CUI//SP-ADPO', alternative_banner_markings: { alternate: 'CUI//ADPO' } } }),
      node('nist-critical-software:SM-1-1', { catalog_id: 'nist-critical-software', item_id: 'SM-1-1', publisher_item_id: 'SM-1.1' }),
    ],
  });
  assert.deepEqual(result.identifier_aliases, {
    'cui-policy:CATEGORY': ['CUI//SP-CTI', 'CUI//CTI'],
    'cui-policy:QUALIFIED': ['CUI//SP-ADPO', 'CUI//ADPO'],
    'nist-critical-software:SM-1-1': ['SM-1.1'],
  });
  assert.ok(result.documents.find(row => row.id === 'nist-zt:SP1800-35').search_aliases.includes('F5'));
  assert.ok(result.documents.find(row => row.id === 'cui-policy:CATEGORY').search_aliases.includes('CTI'));
  assert.ok(result.documents.find(row => row.id === 'cui-policy:QUALIFIED').search_aliases.includes('Banner Marking for Specified Authorities: CUI//SP-ADPO'));
  assert.equal(Object.hasOwn(result.documents[0], 'identifier_aliases'), false);
});

test("DISA historical search scope keeps identifier lookups, facets and all other publishers intact", () => {
  const documents = [
    ["disa-stig", "V-111", "historical"], ["disa-srg", "V-112", "historical"],
    ["disa-stig", "V-113", "active"], ["nist-800-171", "3.1.13", "withdrawn"],
  ].map(([catalog_id, item_id, lifecycle_status]) => ({
    id: `${catalog_id}:${item_id}`, catalog_id, item_id, lifecycle_status, title: "Directory identity",
    identity_category: item_id === "V-111" ? "Directory Server" : "Other",
    control_family: item_id === "V-113" ? "Server Tools" : "Other",
    object_type: "control", taxonomy_tags: ["example"],
  }));
  const runtime = createFederalGraphRuntime({ sources: [], nodes: [], edges: [], evidence: [], findings: [], librarySearch: { documents } });
  const regular = { disa_scope: "current" };
  const history = { disa_scope: "history" };
  const ids = (query, scope) => runtime.searchLibrary(query, scope).map(doc => doc.item_id).sort();
  assert.deepEqual(ids("", regular), ["3.1.13", "V-113"]);
  assert.deepEqual(ids("", history), ["V-111", "V-112"]);
  assert.deepEqual(ids("V-111", regular), ["V-111"]);
  assert.equal(runtime.getLibraryTagContext("", regular).tags.example, 2);
  assert.equal(runtime.getLibraryTagContext("", { ...regular, catalog_id: "disa-stig" }).historical_disa_count, 1);
  assert.equal(runtime.getLibraryKindContext("", history).result_count, 2);
  const onlyPrior = { disa_scope: "search", catalog_id: "disa-srg" };
  assert.equal(runtime.getLibraryTagContext("directory", onlyPrior).historical_disa_only, true);
  assert.equal(runtime.getLibraryTagContext("", onlyPrior).result_count, 0);
  assert.equal(runtime.getLibraryTagContext("directory", { disa_scope: "search" }).historical_disa_only, false);
  const contextual = { disa_scope: "current", catalog_id: "disa-stig" };
  assert.equal(runtime.getLibraryTagContext("directory", contextual).historical_disa_family, "Directory Server");
  assert.equal(runtime.getLibraryTagContext("identity", contextual).historical_disa_family, "");
  assert.equal(runtime.getLibraryTagContext("directory", regular).historical_disa_family, "Directory Server");
  assert.equal(runtime.getLibraryTagContext("server", regular).historical_disa_family, "");
});

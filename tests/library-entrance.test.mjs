import assert from "node:assert/strict";
import test from "node:test";
import { buildLibraryEntrance, selectEntranceTerms, libraryEntranceDocuments, entranceCapacity } from "../src/shared/library-entrance.mjs";

const catalogs = [{ id: "a", name: "Framework A" }, { id: "b", name: "Assessment procedures" }];
const record = (id, catalog = "a") => ({ id: catalog + ":" + id, item_id: id, catalog_id: catalog,
  control_family: "Access", taxonomy_tags: [{ id: "topic:identity", label: "Identity" }] });
test("entrance uses distinct admitted records and preserves namesake identities", () => {
  const projection = buildLibraryEntrance([record("AC-2"), record("AC-2"), record("AC-2", "b")], catalogs);
  assert.equal(projection.terms.find((t) => t.identity === "publication:a").count, 1);
  assert.equal(projection.terms.find((t) => t.identity === "topic:topic:identity").count, 2);
  assert.equal(projection.terms.filter((t) => t.category === "item").length, 2);
  assert.ok(projection.terms.every((t) => t.weight >= .85 && t.weight <= 1.35));
});
test("selection balances actual categories and rotation keeps small terms available", () => {
  const projection = buildLibraryEntrance(Array.from({ length: 30 }, (_, i) => record("ID-" + i)), catalogs);
  const first = selectEntranceTerms(projection.terms);
  assert.equal(new Set(first.map((t) => t.identity)).size, first.length);
  for (const category of ["publication", "topic", "family", "item"]) assert.ok(first.some((t) => t.category === category));
  assert.notDeepEqual(selectEntranceTerms(projection.terms, 3), first);
  assert.deepEqual(selectEntranceTerms([]), []);
});
test("unknown collections and unlabeled taxonomy values do not create invented links", () => {
  assert.deepEqual(buildLibraryEntrance([record("X", "unknown")], catalogs).terms, []);
  const terms = buildLibraryEntrance([{ ...record("X"), taxonomy_tags: [{ id: "missing-label" }] }], catalogs).terms;
  assert.ok(!terms.some((t) => t.identity === "topic:missing-label"));
});

test('full transport and eligible pool retain every qualified ID beyond the former cap', () => {
  const records = Array.from({ length: 400 }, (_, i) => record('ID-' + i));
  const fields = ['id','item_id','catalog_id','control_family','taxonomy_tags'];
  const documents = libraryEntranceDocuments({ indexed_transport: { format:'columns-v1', fields,
    columns: fields.map(field => records.map(entry => entry[field])) } });
  const pool = buildLibraryEntrance(documents, catalogs);
  assert.equal(pool.terms.filter(term => term.category === 'item').length, records.length);
  const last = pool.terms.filter(term => term.category === 'item').at(-1);
  assert.ok(selectEntranceTerms(pool.terms, 399, 6).some(term => term.identity === last.identity));
  assert.equal(last.view, 'library-detail');
  assert.equal(last.label, 'ID-399');
  assert.equal(last.patch.node, 'a:ID-399');
  assert.ok(entranceCapacity(1100,310).limit > entranceCapacity(320,310).limit);
});
test('governed technology labels join the complete Library index', () => {
  const d = {...record('TECH'),taxonomy_tags:[{id:'technology:mysql'}]};
  const pool = buildLibraryEntrance([d],catalogs,new Map([['technology:mysql',{label:'MySQL',dimension:'technology'}]]));
  const term = pool.terms.find(t => t.category === 'technology');
  assert.equal(term.label,'MySQL');
  assert.deepEqual(term.patch.tags,['technology:mysql']);
});

test('measured orbital packing keeps each real term inside the field without overlapping targets', async () => {
 const {packEntranceTerms}=await import('../src/shared/library-entrance.mjs');
 const terms=buildLibraryEntrance(Array.from({length:100},(_,i)=>record('AC-'+i)),catalogs).terms;
 for(const width of [288,358,700,1100]){
  const boxes=packEntranceTerms(terms,3,width,350);
  assert.ok(boxes.length>0);
  for(const a of boxes){assert.ok(a.x>=0&&a.y>=0&&a.x+a.w<=width&&a.y+a.h<=302);assert.ok(a.h>=44);
   for(const b of boxes)if(a!==b)assert.ok(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y);
  }
 }
});

test('the initial full-width constellation gives real publications hierarchy without duplicate labels or V-ID dominance', async () => {
  const { packEntranceTerms } = await import('../src/shared/library-entrance.mjs');
  const ids = ['nist-800-53','disa-stig','fedramp-2026','nist-zt','cmmc-2','mitre-attack','nist-800-37','cui-policy'];
  const publications = ids.map(id => ({ id, name: id }));
  const documents = publications.map((catalog, i) => ({ ...record(i === 0 ? 'AC-2' : 'V-' + i, catalog.id), taxonomy_tags: [{ id:'program:cmmc', label:'CMMC' }] }));
  const projection = buildLibraryEntrance(documents, publications);
  const placed = packEntranceTerms(projection.terms, 0, 1200, 350);
  const hero = placed.find(term => term.identity === 'publication:nist-800-53');
  assert.ok(hero);
  assert.equal(hero.label, 'NIST 800-53');
  assert.equal(hero.fontSize, 60);
  assert.ok(placed.filter(term => term.category === 'publication').length >= 4);
  assert.ok(placed.filter(term => term.category === 'item').length <= 1);
  const labels = placed.map(term => term.label.toLowerCase().replace(/[^a-z0-9]/g,''));
  assert.equal(new Set(labels).size, labels.length);
  assert.equal(projection.terms.filter(term => term.category === 'item').length, ids.length);
});

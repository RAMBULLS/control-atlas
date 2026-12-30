import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { LIBRARY_COLLECTIONS as reviewedCollections } from "../src/shared/library-collections.mjs";
import { LIBRARY_COLLECTIONS } from "../src/shared/library-entrance.mjs";
import { buildLibraryEntrance, libraryEntranceDestination, selectEntranceTerms, libraryEntranceDocuments, entranceCapacity } from "../src/shared/library-entrance.mjs";

const catalogs = [{ id: "a", name: "Framework A" }, { id: "b", name: "Assessment procedures" }];
const record = (id, catalog = "a") => ({ id: catalog + ":" + id, item_id: id, catalog_id: catalog,
  control_family: "Access", taxonomy_tags: [{ id: "topic:identity", label: "Identity" }] });

test("Library collection extraction preserves the public entrance inventory", () => {
  assert.equal(LIBRARY_COLLECTIONS, reviewedCollections);
  assert.ok(LIBRARY_COLLECTIONS.every(group => group.id && group.name && group.ids.length));
});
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
  assert.ok(Array.from({length: records.length * 4}, (_, turn) => selectEntranceTerms(pool.terms, turn, 1)).flat().some(term => term.identity === last.identity));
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
  assert.ok(placed.length > 0);
  assert.ok(placed.every(term => term.fontSize >= 16 && term.fontSize <= 42));
  assert.ok(placed.some(term => term.category === 'publication'));
  assert.ok(placed.some(term => term.category !== 'publication'));
  assert.ok(placed.filter(term => term.category === 'item').length <= Math.ceil(placed.length / 2));
  const labels = placed.map(term => term.label.toLowerCase().replace(/[^a-z0-9]/g,''));
  assert.equal(new Set(labels).size, labels.length);
  assert.equal(projection.terms.filter(term => term.category === 'item').length, ids.length);
});

test('destination IDs cannot change measured hierarchy or packing geometry', async () => {
  const {packEntranceTerms}=await import('../src/shared/library-entrance.mjs');
  const source=buildLibraryEntrance(Array.from({length:60},(_,i)=>record('ITEM-'+i)),catalogs).terms;
  const renamed=source.map((term,i)=>({...term,identity:'renamed:'+i,patch:{node:'renamed:'+i}}));
  const geometry=terms=>packEntranceTerms(terms,17,1500,600).map(({x,y,w,h,fontSize,label})=>({x,y,w,h,fontSize,label}));
  assert.deepEqual(geometry(source),geometry(renamed));
  assert.ok(geometry(source).length>0);
});
test('a publication grows with distinct content and duplicates do not increase its font size', async () => {
  const {packEntranceTerms}=await import('../src/shared/library-entrance.mjs');
  const project=documents=>buildLibraryEntrance(documents,catalogs).terms.filter(term=>term.category==='publication');
  const small=project([record('A')]);
  const repeated=project(Array.from({length:200},()=>record('A')));
  const large=project(Array.from({length:200},(_,i)=>record('A-'+i)));
  const size=terms=>packEntranceTerms(terms,5,1500,600)[0].fontSize;
  assert.equal(size(repeated),size(small));
  assert.ok(size(large)>size(small));
  assert.ok(large[0].weight>small[0].weight);
});
test('roomy fields place more than twelve eligible terms and keep a small category represented', async () => {
  const {packEntranceTerms}=await import('../src/shared/library-entrance.mjs');
  const publications=Array.from({length:40},(_,i)=>({id:'p'+i,name:'Collection '+i}));
  const terms=buildLibraryEntrance(publications.map((catalog,i)=>({...record('ID-'+i,catalog.id),taxonomy_tags:i===0?[{id:'technology:rare',label:'Rare technology',dimension:'technology'}]:[]})),publications).terms;
  assert.ok(entranceCapacity(2400,1000).limit>12);
  const selected=selectEntranceTerms(terms,0,30);
  assert.ok(selected.some(term=>term.category==='technology'));
  const placed=packEntranceTerms(terms,0,2400,1000);
  assert.ok(placed.length>12);
  assert.ok(placed.some(term=>term.category==='technology'));
  assert.ok(placed.filter(term=>term.category==='item').length<=Math.ceil(placed.length/2));
});
test('every qualified ID can appear across explicit seeded turns with stable replay', async () => {
  const {packEntranceTerms}=await import('../src/shared/library-entrance.mjs');
  const pool=buildLibraryEntrance(Array.from({length:40},(_,i)=>record('ID-'+i)),catalogs).terms;
  const seen=new Set();
  for(let turn=0;turn<pool.length*5;turn++)for(const term of selectEntranceTerms(pool,turn,1))seen.add(term.identity);
  assert.deepEqual([...seen].sort(),pool.map(term=>term.identity).sort());
  assert.deepEqual(packEntranceTerms(pool,12431,1100,350),packEntranceTerms(pool,12431,1100,350));
  assert.notDeepEqual(selectEntranceTerms(pool,12431,6),selectEntranceTerms(pool,12517,6));
});


test('identifier type is restrained and measured with its actual category while every term remains eligible', async () => {
  const {packEntranceTerms}=await import('../src/shared/library-entrance.mjs');
  const projection=buildLibraryEntrance(Array.from({length:500},(_,i)=>record('ID-'+i)),catalogs);
  const calls=[];
  const placed=packEntranceTerms(projection.terms,2,1440,350,(label,size,category)=>{calls.push(category);return label.length*size*(category==='item'?.62:.55);});
  assert.ok(calls.includes('publication')&&calls.includes('item'));
  assert.ok(placed.find(term=>term.category==='publication').fontSize>placed.find(term=>term.category==='item').fontSize);
  assert.ok(placed.filter(term=>term.category==='item').every(term=>term.fontSize<22));
  assert.equal(projection.terms.filter(term=>term.category==='item').length,500);
});


test('short mono IDs retain a full single line even when the initial font measurement is too narrow', async () => {
  const {packEntranceTerms}=await import('../src/shared/library-entrance.mjs');
  for(const label of ['V-205646','AC-2.1','GV.OC-02','3.1.2'])for(const width of [358,1440]){
    const term={identity:'item:'+label,label,category:'item',weight:.9,patch:{node:label}};
    const [placed]=packEntranceTerms([term],0,width,350,()=>20);
    assert.equal(placed.singleLine,true,label);
    assert.ok(placed.w-24>=label.length*placed.fontSize*.63,label);
    assert.ok(placed.h>=44);
  }
});


test('wrapping titles reserve natural word-fit lines and the full vertical orbit clearance', async () => {
  const {packEntranceTerms}=await import('../src/shared/library-entrance.mjs');
  const cases=[
    {label:'Microsoft Word 2010 STIG',width:320,weight:1.1625,expectedLines:3},
    {label:'NIST SP 800-53 Rev. 5',width:768,weight:1.2,expectedLines:2},
    {label:'FedRAMP Consolidated Rules for 2026',width:1058,weight:1.15,expectedLines:1},
  ];
  for(const {label,width,weight,expectedLines}of cases){
    const measure=(text,size)=>text.length*size*.55;
    const [term]=packEntranceTerms([{identity:'publication:'+label,label,category:'publication',weight}],0,width,350,measure);
    assert.ok(term,label);
    assert.equal(term.singleLine,expectedLines===1,label);
    assert.ok(term.h>=expectedLines*term.fontSize*1.12+14,label);
    assert.ok(term.x>=0&&term.x+term.w<=width);
    assert.ok(term.y>=0&&term.y+term.h<=302);
  }
});


test('real Apple 27 family terms use exact publication scope despite version digits in older IDs', () => {
  const family='Apple iOS/iPadOS 27 Security Technical Implementation Guide';
  const records=JSON.parse(readFileSync('data/stig-rules.json','utf8')).records;
  const rows=records.filter(r=>r.metadata?.benchmark_title===family||['V-250927','V-250969'].includes(r.id));
  const documents=rows.map(r=>({id:'disa-stig:'+r.id,item_id:r.id,catalog_id:'disa-stig',title:r.title,control_family:r.metadata.benchmark_title,official_text_preview:r.stig_id+' - '+r.description}));
  const known=[{id:'disa-stig',name:'DISA STIG'}];
  const term=buildLibraryEntrance(documents,known).terms.find(t=>t.identity==='family:disa-stig:'+family);
  assert.equal(term.count,records.filter(r=>r.metadata?.benchmark_title===family).length);
  assert.deepEqual({view:term.view,patch:term.patch},{view:'catalog-detail',patch:{catalog:'disa-stig',family,browseAll:'true'}});
  // These real older records contain the version digits in different identifiers.
  assert.ok(documents.find(row=>row.id==='disa-stig:V-250927').item_id.includes('27'));
  assert.ok(documents.find(row=>row.id==='disa-stig:V-250969').official_text_preview.startsWith('AIOS-15-012700 -'));
  const exact=documents.filter(row=>row.catalog_id===term.patch.catalog&&row.control_family===term.patch.family);
  assert.equal(exact.length,term.count);
  assert.ok(exact.some(row=>row.id==='disa-stig:V-288302'));
  assert.ok(exact.every(row=>!['disa-stig:V-250927','disa-stig:V-250969'].includes(row.id)));
  const legacy={...term,view:'search',patch:{query:family,filter:'disa-stig'}};
  assert.deepEqual(libraryEntranceDestination(legacy,known),{view:term.view,patch:term.patch});
});

test('cached family destinations keep catalog namesakes exact and leave unrelated or unavailable scopes alone', () => {
  const known=[{id:'nist-800-53'},{id:'nist-800-53a'},{id:'disa-srg'}];
  for(const catalog of known){
    const family=catalog.id==='disa-srg'?'General Application (GAPP) Security Requirements Guide':'Access Control';
    const legacy={identity:'family:'+catalog.id+':'+family,category:'family',view:'search',patch:{query:family,filter:catalog.id}};
    assert.deepEqual(libraryEntranceDestination(legacy,known),{view:'catalog-detail',patch:{catalog:catalog.id,family,browseAll:'true'}});
  }
  for(const term of [
    {identity:'family:unavailable:Access',category:'family',view:'search',patch:{filter:'unavailable',query:'Access'}},
    {identity:'family:broken',category:'family',view:'search',patch:{query:'Keep this'}},
    {identity:'item:nist-800-53:AC-2',category:'item',view:'library-detail',patch:{node:'nist-800-53:AC-2'}},
    {identity:'topic:technology:mysql',category:'technology',view:'search',patch:{tags:['technology:mysql']}},
  ]) assert.deepEqual(libraryEntranceDestination(term,known),{view:term.view,patch:term.patch});
});


test('progressive turnover changes one discovery while every surviving target and anchor keeps its rectangle',async()=>{
 const {evolveEntranceLayout}=await import('../src/shared/library-entrance.mjs');
 const pool=buildLibraryEntrance(Array.from({length:180},(_,i)=>record('AC-'+i)),catalogs).terms;
 let layout=evolveEntranceLayout(pool,[],4,1280,350);
 const seen=new Set(layout.map(t=>t.identity));
 for(let turn=5;turn<65;turn++){
  const next=evolveEntranceLayout(pool,layout,turn,1280,350);
  const prior=new Map(layout.map(t=>[t.identity,t]));
  assert.equal(next.filter(t=>!prior.has(t.identity)).length,1,'every idle turn must introduce exactly one discovery');
  for(const t of next){if(prior.has(t.identity))assert.deepEqual(t,prior.get(t.identity));seen.add(t.identity);}
  for(const t of layout.filter(t=>t.emphasis))assert.ok(next.some(n=>n.identity===t.identity));
  layout=next;
 }
 assert.ok(seen.size>30,'discoveries must genuinely progress rather than reshuffle');
});

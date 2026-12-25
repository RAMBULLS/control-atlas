import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CATALOGS, buildNodes, validateRecordPresentation } from '../scripts/build-framework-data.mjs';
import { loadSourceRegistry } from '../tools/validators/source-registry.mjs';
import { buildOlirNativeContext, resolveOlirFocal } from '../tools/relationship-builders/olir-native-context.mjs';

const manifest = JSON.parse(readFileSync('data/olir-catalog-manifest.json', 'utf8'));

test('every retained OLIR row resolves at its cited edition and keeps negative claims outside graph edges', () => {
  const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
  const catalogs = new Set(manifest.processed_items.filter((item) => item.ingested).map((item) => item.resolved_catalog_id));
  catalogs.add('nist-800-171-rev2');
  const registry = loadSourceRegistry(read('data/source-registry.json'));
  const native = buildNodes(registry, { catalogs: CATALOGS.filter(([, id]) => catalogs.has(id)), readCatalog: read });
  assert.deepEqual(native.findings, []);
  const context = buildOlirNativeContext(native.nodes, manifest, read);
  assert.deepEqual(context.unresolved, []);
  const sourceRows = manifest.processed_items.filter((item) => item.ingested).flatMap((item) => read(item.map_file).relationships);
  assert.equal(context.rows, sourceRows.length);
  const negatives = sourceRows.filter((row) => /not[ _-]*related|^n\/?a$/i.test(row.raw_relationship_type || row.relationship_type || '') || /^n\/?a$/i.test(row.reference_id));
  assert.equal(context.negativeRows, negatives.length);
  assert.equal([...context.byNode.values()].flatMap((groups) => groups.flatMap((group) => group.relationships)).length, sourceRows.length);
  for (const node of native.nodes) if (context.byNode.has(node.id)) node.metadata.olir_references = context.byNode.get(node.id);
  assert.doesNotThrow(() => validateRecordPresentation(native.nodes));
  const ids = new Set(native.nodes.map((node) => node.id));
  const rev2 = manifest.processed_items.find((item) => item.id === 145);
  assert.equal(resolveOlirFocal(rev2, '3.1.13', ids), 'nist-800-171-rev2:3.1.13');
  assert.equal(resolveOlirFocal({ ...rev2, reference_document_version: 'SP 800-171 Rev 3' }, '3.1.13', ids), null);
  assert.equal(resolveOlirFocal(manifest.processed_items.find((item) => item.id === 152), 'SR-03.01.01.a', ids), 'nist-800-171:3.1.1');
  assert.equal(resolveOlirFocal(manifest.processed_items.find((item) => item.id === 176), 'GV.RR.01', ids), 'csf-2:GV.RR-01');
  assert.equal(resolveOlirFocal(manifest.processed_items.find((item) => item.id === 220), 'GOVERN-1.1', ids), 'nist-ai-rmf:GOVERN 1.1');
  const broken = structuredClone(manifest);
  const item = broken.processed_items.find((entry) => entry.ingested);
  const result = buildOlirNativeContext(native.nodes, broken, (path) => {
    const map = read(path);
    if (path === item.map_file) map.relationships[0].focal_id = 'ABSENT-LOCATION';
    return map;
  });
  assert.equal(result.rows, sourceRows.length);
  assert.equal(result.unresolved.length, 1);
});

test('every applicable Final OLIR entry retains the NIST catalog-detail retrieval evidence', () => {
  const applicableFinal = manifest.processed_items.filter((item) =>
    item.status === 'Final' && item.resolved_catalog_id,
  );
  assert.equal(applicableFinal.length, manifest.applicable_final_count);
  for (const item of applicableFinal) {
    const detail = item.retrieval_attempts?.find((attempt) =>
      attempt.kind === 'NIST catalog detail endpoint',
    );
    assert.equal(detail?.status, 200, `OLIR ${item.id} is missing the live NIST detail response`);
    assert.match(detail.url, /\/extensions\/nudp\/services\/json\/olir\/informative-reference-catalog\/details\//);
    if (!item.ingested) {
      assert.ok(item.quarantine_reason?.trim(), `OLIR ${item.id} must state why it remains unavailable`);
    }
  }
});

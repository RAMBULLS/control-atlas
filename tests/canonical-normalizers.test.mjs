import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { verifyCanonicalNormalizers } from '../tools/run-local-validation.mjs';

const catalogPath = 'data/fedramp-2026-catalog.json';
const resourcePath = 'data/commons-resource-dataset.json';

test('the two exact canonical producers are repeat-stable without changing the checkout', () => {
  const before = [catalogPath, resourcePath].map(path => readFileSync(path));
  const proof = verifyCanonicalNormalizers();
  assert.equal(proof.producers, 2);
  assert.equal(proof.repeatStable, true);
  assert.ok(proof.copiedBytes < 32 * 1024 * 1024);
  for (const [index, path] of [catalogPath, resourcePath].entries()) assert.deepEqual(readFileSync(path), before[index]);
});

test('stale class projection and Resource evidence fail before corpus generation and never write the checkout', () => {
  const before = [catalogPath, resourcePath].map(path => readFileSync(path));
  assert.throws(() => verifyCanonicalNormalizers(process.cwd(), { beforeRun: sandbox => {
    const catalog = JSON.parse(readFileSync(join(sandbox, catalogPath), 'utf8'));
    const record = catalog.records.find(item => item.metadata?.fedramp_scope?.classes);
    assert.ok(record, 'the real retained edition has class-specific content');
    delete record.metadata.fedramp_scope;
    writeFileSync(join(sandbox, catalogPath), JSON.stringify(catalog));
    const resources = JSON.parse(readFileSync(join(sandbox, resourcePath), 'utf8'));
    delete resources.resources.find(item => item.id === 'portal-cis-workbench').publicAccessNotes;
    writeFileSync(join(sandbox, resourcePath), JSON.stringify(resources));
  } }), error => {
    assert.deepEqual(error.changed, [catalogPath, resourcePath]);
    assert.deepEqual(error.unstable, []);
    return /changed committed projections/.test(error.message);
  });
  for (const [index, path] of [catalogPath, resourcePath].entries()) assert.deepEqual(readFileSync(path), before[index]);
});


test('new access-boundary evidence uses the actual review date rather than the older whole-profile date', () => {
  const dataset = JSON.parse(readFileSync(resourcePath, 'utf8'));
  for (const id of ['portal-cis-workbench', 'portal-dod-policy-guidance']) {
    const row = dataset.evidenceCatalog.find(item => item.id === `resource:${id}:access-boundary`);
    assert.ok(row);
    assert.equal(row.retrievedAt, '2026-12-19');
    assert.equal(row.locatorType, 'publisher_access_boundary');
  }
});

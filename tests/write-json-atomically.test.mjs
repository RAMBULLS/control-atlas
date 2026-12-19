import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { writeJsonAtomically } from '../scripts/lib/write-json-atomically.mjs';

test('atomic JSON writes preserve unchanged files and their mtimes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'control-atlas-json-write-'));
  const destination = join(directory, 'generated.json');
  try {
    assert.equal(writeJsonAtomically(destination, { value: 1 }), true);
    const firstMtime = statSync(destination).mtimeMs;
    assert.equal(writeJsonAtomically(destination, { value: 1 }), false);
    assert.equal(statSync(destination).mtimeMs, firstMtime);
    assert.equal(writeJsonAtomically(destination, { value: 2 }), true);
    assert.equal(JSON.parse(readFileSync(destination, 'utf8')).value, 2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('atomic JSON writes support compact serialization without changing content', () => {
  const directory = mkdtempSync(join(tmpdir(), 'control-atlas-json-compact-'));
  const destination = join(directory, 'generated.json');
  try {
    assert.equal(writeJsonAtomically(destination, { value: 1, records: [{ id: 'A' }] }, { space: 0 }), true);
    assert.equal(readFileSync(destination, 'utf8'), '{"value":1,"records":[{"id":"A"}]}\n');
    assert.deepEqual(JSON.parse(readFileSync(destination, 'utf8')), { value: 1, records: [{ id: 'A' }] });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('generated Resources serialize one record per line with identical parsed values and unchanged metadata', () => {
  const directory = mkdtempSync(join(tmpdir(), 'control-atlas-resource-lines-'));
  const destination = join(directory, 'resources.json');
  const dataset = JSON.parse(readFileSync('data/commons-resource-dataset.json', 'utf8'));
  try {
    const options = { recordArrays: ['collections', 'resources', 'evidenceCatalog'] };
    assert.equal(writeJsonAtomically(destination, dataset, options), true);
    const serialized = readFileSync(destination, 'utf8');
    assert.deepEqual(JSON.parse(serialized), dataset);
    assert.ok(Buffer.byteLength(serialized) < 1_000_000, 'bounded generated artifact inspection');
    assert.match(serialized, /\n {2}"schemaVersion":/);
    assert.equal(serialized.split('\n').filter(line => line.startsWith('    {')).length,
      dataset.collections.length + dataset.resources.length + dataset.evidenceCatalog.length);
    const firstMtime = statSync(destination).mtimeMs;
    assert.equal(writeJsonAtomically(destination, dataset, options), false);
    assert.equal(statSync(destination).mtimeMs, firstMtime);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

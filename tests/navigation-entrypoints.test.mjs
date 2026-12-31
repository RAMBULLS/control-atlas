import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('run the same isolated Python entrypoint contracts as the hosted data job', () => {
  const args = ['-I', '-B', '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_sprint_entrypoints.py'];
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(scripts['test:data'].includes(args.join(' ')), 'The local and hosted suites must agree');
  const result = spawnSync(process.platform === 'win32' ? 'python' : 'python3', args, {
    cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 8000, shell: false,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Ran [1-9]\d* tests?\b/, 'Discovery must execute the suite');
});

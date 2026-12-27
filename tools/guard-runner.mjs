#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scripts = new Map([['lint', 'lint'], ['type', 'typecheck'], ['test', 'test']]);
const script = scripts.get(process.argv[2]);
if (!script) throw new Error('Expected lint, type or test.');
const result = spawnSync('npm', ['run', script], {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

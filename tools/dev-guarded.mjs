#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { createConnection } from 'node:net';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = realpathSync(path.resolve(__dirname, '..'));
const PORT = Number(process.env.HTTP_PORT || '3000');
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('Expected a valid HTTP port.');

function checkPort(port, host) {
  return new Promise(resolve => {
    const socket = createConnection({ port, host });
    socket.once('connect', () => {
      socket.end();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

const isPortBusy = await checkPort(PORT, '::1') || await checkPort(PORT, '127.0.0.1');
if (isPortBusy) {
  console.error(`Port ${PORT} is in use. Confirm ownership before reusing it.`);
  process.exit(1);
}

// A relative command line cannot establish checkout identity on Windows.
const child = spawn(process.execPath, [path.join(repoRoot, 'tools', 'serve-static-site.mjs')], {
  cwd: repoRoot,
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'inherit',
});
child.on('exit', (code, signal) => {
  process.exitCode = signal === 'SIGTERM' ? 0 : code ?? 1;
});

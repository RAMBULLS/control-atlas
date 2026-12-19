import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

function sleep(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

export function writeJsonAtomically(destination, document, { attempts = 5, space = 2, recordArrays = [] } = {}) {
  mkdirSync(dirname(destination), { recursive: true });
  const serialized = recordArrays.length
    ? `{\n${Object.entries(document).map(([key, value]) => {
      const content = recordArrays.includes(key) && Array.isArray(value)
        ? `[\n${value.map(record => `    ${JSON.stringify(record)}`).join(',\n')}\n  ]`
        : JSON.stringify(value, null, space).replace(/\n/g, '\n  ');
      return `  ${JSON.stringify(key)}: ${content}`;
    }).join(',\n')}\n}\n`
    : `${JSON.stringify(document, null, space)}\n`;
  if (existsSync(destination) && readFileSync(destination, 'utf8') === serialized) return false;
  const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporary, serialized, 'utf8');

  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      renameSync(temporary, destination);
      return true;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) sleep(attempt * 1_000);
    }
  }

  if (existsSync(temporary)) unlinkSync(temporary);
  throw lastError;
}

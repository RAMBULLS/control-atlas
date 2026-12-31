import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

function sleep(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

export function serializeJson(document, { space = 2, recordArrays = [] } = {}) {
  return recordArrays.length
    ? `{\n${Object.entries(document).map(([key, value]) => {
      const content = recordArrays.includes(key) && Array.isArray(value)
        ? `[\n${value.map(record => `    ${JSON.stringify(record)}`).join(',\n')}\n  ]`
        : JSON.stringify(value, null, space).replace(/\n/g, '\n  ');
      return `  ${JSON.stringify(key)}: ${content}`;
    }).join(',\n')}\n}\n`
    : `${JSON.stringify(document, null, space)}\n`;
}

export function writeJsonAtomically(destination, document, options = {}) {
  return writeTextAtomically(destination, serializeJson(document, options), options);
}

export function writeTextAtomically(destination, serialized, { attempts = 5 } = {}) {
  mkdirSync(dirname(destination), { recursive: true });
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

// Older local feature drafts can still be opened without creating or rotating plans.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const currentPath = fileURLToPath(new URL('../../.notes/features/current.json', import.meta.url));

export function loadCurrentFeature() {
  if (!existsSync(currentPath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(currentPath, 'utf8'));
  } catch {
    return null;
  }
}

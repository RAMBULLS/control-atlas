#!/usr/bin/env node

/**
 * Syncs GitHub labels with docs/github/labels.json.
 * Requires a personal access token with repo scope.
 *
 * Usage:
 *   GITHUB_TOKEN=... node tools/github-labels.mjs
 * Optional: set GITHUB_REPO="owner/name"
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { issueTarget } from './lib/issue-target.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const labelsPath = path.join(repoRoot, 'docs', 'github', 'labels.json');

function readLabels() {
  return JSON.parse(readFileSync(labelsPath, 'utf8'));
}

function getToken() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) {
    throw new Error('Set GITHUB_TOKEN (or GH_TOKEN) with repo scope before running this script.');
  }
  return token;
}

async function fetchAllLabels(baseUrl, token) {
  const all = [];
  let page = 1;
  while (true) {
    const response = await fetch(`${baseUrl}?per_page=100&page=${page}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'control-atlas',
      },
    });
    if (!response.ok) {
      throw new Error(`GitHub API error (${response.status}): ${await response.text()}`);
    }
    const data = await response.json();
    if (!Array.isArray(data) || data.length === 0) {
      break;
    }
    all.push(...data);
    if (data.length < 100) {
      break;
    }
    page += 1;
  }
  return all;
}

async function main() {
  const target = issueTarget(process.argv.slice(2));
  const repo = target.resolve();
  if (target.show) {
    console.log(repo);
    return;
  }
  if (target.args.length) throw new Error('Use --show-target or --repo OWNER/REPOSITORY.');
  const token = getToken();
  const [owner, name] = repo.split('/');
  if (!owner || !name) {
    throw new Error(`Invalid GITHUB_REPO value: ${repo}`);
  }

  const desiredLabels = readLabels();
  const apiBase = process.env.GITHUB_API_URL || 'https://api.github.com';
  const labelsEndpoint = `${apiBase}/repos/${owner}/${name}/labels`;

  const existing = await fetchAllLabels(labelsEndpoint, token);
  const existingMap = new Map(existing.map(label => [label.name.toLowerCase(), label]));

  for (const label of desiredLabels) {
    const payload = {
      name: label.name,
      color: label.color.replace(/^#/, ''),
      description: label.description ?? '',
    };
    const key = label.name.toLowerCase();
    const url = `${labelsEndpoint}/${encodeURIComponent(label.name)}`;

    if (existingMap.has(key)) {
      const response = await fetch(url, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'control-atlas',
        },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(`Failed to update label "${label.name}": ${response.status} ${await response.text()}`);
      }
      console.log(`Updated label ${label.name}`);
    } else {
      const response = await fetch(labelsEndpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'control-atlas',
        },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(`Failed to create label "${label.name}": ${response.status} ${await response.text()}`);
      }
      console.log(`Created label ${label.name}`);
    }
  }

  console.log('Label sync complete.');
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});

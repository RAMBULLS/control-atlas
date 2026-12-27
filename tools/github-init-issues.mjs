#!/usr/bin/env node
// Seed one owning issue. Preview with --show-target and use --repo for a deliberate override.
import { issueTarget } from './lib/issue-target.mjs';
function getToken() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) {
    throw new Error('Set GITHUB_TOKEN or GH_TOKEN with repo scope before running this script.');
  }
  return token;
}

async function fetchJson(url, { token, method = 'GET', body } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'cursor-template-init',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`GitHub API error (${response.status}): ${text}`);
  }
  return response.json();
}

async function listExistingIssueTitles({ repo, token }) {
  const apiBase = process.env.GITHUB_API_URL || 'https://api.github.com';
  const endpoint = `${apiBase}/repos/${repo}/issues?state=open&per_page=100`;
  const data = await fetchJson(endpoint, { token });
  return new Set(data.map(issue => issue.title));
}

async function createIssue({ repo, token, title, body, labels }) {
  const apiBase = process.env.GITHUB_API_URL || 'https://api.github.com';
  const endpoint = `${apiBase}/repos/${repo}/issues`;
  return fetchJson(endpoint, {
    token,
    method: 'POST',
    body: { title, body, labels },
  });
}

const DEFAULT_ISSUES = [{
  title: '[Change] Define the first verified user outcome',
  labels: [],
  body: `## User outcome

Describe one decision, the source behind it and the result someone should see.

## Delivery

Keep the plan, owner, affected checks, evidence and rollback here. Link the pull request and record open risks.`,
}];

async function main() {
  const target = issueTarget(process.argv.slice(2));
  if (target.show) {
    console.log(target.resolve());
    return;
  }
  const { args } = target;
  const force = args.includes('--force');
  const token = getToken();
  const repo = target.resolve();

  console.log(`Seeding starter issues for ${repo}...`);

  const existingTitles = force ? new Set() : await listExistingIssueTitles({ repo, token });

  const created = [];
  for (const issue of DEFAULT_ISSUES) {
    if (!force && existingTitles.has(issue.title)) {
      console.log(`- Skipping (already exists): ${issue.title}`);
      continue;
    }
    const response = await createIssue({ repo, token, ...issue });
    created.push(response.html_url);
    console.log(`- Created: ${response.html_url}`);
  }

  if (created.length === 0) {
    console.log('No new issues created. Use --force to recreate.');
    return;
  }

  console.log('\nStarter issues ready.');
  console.log('Use the new issue to track the outcome, evidence and pull request.');
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

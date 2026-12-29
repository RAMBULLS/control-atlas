#!/usr/bin/env node
// node tools/verify-github-issue.mjs [number] [--repo OWNER/REPOSITORY] [--show-target]
import { issueTarget } from './lib/issue-target.mjs';
function requireToken() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) {
    throw new Error('Set GITHUB_TOKEN (or GH_TOKEN) with repo scope before running this script.');
  }
  return token;
}

async function fetchJson(url, token) {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub API error ${response.status}: ${await response.text()}`);
  }
  return response.json();
}

async function getHighestIssueNumber(repo, token) {
  const apiBase = process.env.GITHUB_API_URL || 'https://api.github.com';
  const endpoint = `${apiBase}/repos/${repo}/issues?state=all&per_page=1&sort=number&direction=desc`;
  const data = await fetchJson(endpoint, token);
  return data.length === 0 ? 0 : data[0].number;
}

async function checkIssueExists(repo, token, issueNumber) {
  const apiBase = process.env.GITHUB_API_URL || 'https://api.github.com';
  const endpoint = `${apiBase}/repos/${repo}/issues/${issueNumber}`;
  try {
    await fetchJson(endpoint, token);
    return true;
  } catch (error) {
    if (error.message.includes('404')) return false;
    throw error;
  }
}

async function main() {
  const target = issueTarget(process.argv.slice(2));
  if (target.show) {
    console.log(target.resolve());
    return;
  }
  const { args } = target;
  const requestedNumber = args.length ? Number(args[0]) : null;

  if (args.length && (args.length !== 1 || !/^[1-9]\d*$/.test(args[0]) || !Number.isSafeInteger(requestedNumber))) {
    console.error('If you pass a number, it must be an integer (e.g., node tools/verify-github-issue.mjs 42).');
    process.exit(1);
  }

  const token = requireToken();
  const repo = target.resolve();
  const highest = await getHighestIssueNumber(repo, token);
  const nextAvailable = highest + 1;

  if (requestedNumber) {
    const exists = await checkIssueExists(repo, token, requestedNumber);
    if (exists) {
      console.error(`Issue #${requestedNumber} already exists on GitHub.`);
      process.exit(1);
    }
    if (requestedNumber < nextAvailable) {
      console.warn(
        `Warning: Issue #${requestedNumber} < current highest issue (#${highest}). Ensure this is intentional.`,
      );
    }
    console.log(`Issue #${requestedNumber} is available.`);
    console.log(`Next automatic issue number would be #${nextAvailable}.`);
  } else {
    console.log(`Highest issue: #${highest}`);
    console.log(`Next available issue number: #${nextAvailable}`);
  }
}

main().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});

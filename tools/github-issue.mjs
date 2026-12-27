#!/usr/bin/env node
// node tools/github-issue.mjs bug "Short issue title" [--repo OWNER/REPOSITORY]
// Use --show-target to inspect the destination without creating an issue.
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { issueTarget } from './lib/issue-target.mjs';
import { loadCurrentFeature } from './lib/workflow-utils.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const issueTemplateDir = path.join(repoRoot, '.github', 'ISSUE_TEMPLATE');

const templateMap = {
  kickoff: {
    file: '0-spec.md',
  },
  spec: {
    file: '0-spec.md',
  },
  '0-spec': {
    file: '0-spec.md',
  },
  research: {
    file: 'research.md',
  },
  security: {
    file: 'sentinel.md',
  },
  sentinel: {
    file: 'sentinel.md',
  },
  bug: {
    file: 'bug_report.md',
  },
  maintenance: {
    file: 'maintenance.md',
  },
};

function getToken() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) {
    throw new Error('Set GITHUB_TOKEN (or GH_TOKEN) with repo scope before running this script.');
  }
  return token;
}

function loadTemplateBody(templateFile) {
  const filePath = path.join(issueTemplateDir, templateFile);
  const raw = readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);
  if (lines[0] !== '---') {
    return raw.trim();
  }
  const endIndex = lines.indexOf('---', 1);
  if (endIndex === -1) {
    return raw.trim();
  }
  return lines.slice(endIndex + 1).join('\n').trim();
}

async function createIssue({ repo, token, title, body, labels }) {
  const apiBase = process.env.GITHUB_API_URL || 'https://api.github.com';
  const endpoint = `${apiBase}/repos/${repo}/issues`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'control-atlas',
    },
    body: JSON.stringify({
      title,
      body,
      labels,
    }),
  });

  if (!response.ok) {
    throw new Error(`GitHub API error (${response.status}): ${await response.text()}`);
  }

  return response.json();
}

function deriveLabelsFromBody(body) {
  const output = new Set();
  const labelRegex = /^\s*-\s+\[(?: |x)\]\s+([^\n]+)/gm;
  const matches = body.matchAll(labelRegex);
  for (const match of matches) {
    const text = match[1];
    const agentMatch = text.match(/@([A-Za-z]+)/);
    if (agentMatch) {
      output.add(`agent:${agentMatch[1].toLowerCase()}`);
    }
  }
  return Array.from(output);
}

function loadSpecFromCurrentFeature() {
  const current = loadCurrentFeature();
  if (!current) {
    throw new Error('No current draft. Choose the spec template and provide a title.');
  }

  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(current.slug || '')) throw new Error('Invalid local feature name.');
  const specPath = path.join(repoRoot, '.notes', 'features', current.slug, 'spec.md');
  if (!existsSync(specPath)) {
    throw new Error(`Spec file not found: ${specPath}`);
  }

  const specContent = readFileSync(specPath, 'utf8');

  // Extract title from spec (first line after #)
  const titleMatch = specContent.match(/^# Feature Spec: (.+)$/m);
  const title = titleMatch ? titleMatch[1] : current.featureName;

  // Convert spec to GitHub issue format
  const lines = specContent.split(/\r?\n/);
  const body = lines
    .filter(line => !line.startsWith('# Feature Spec:'))
    .filter(line => !line.match(/^- Slug:|^- Created:|^- Owner:/))
    .join('\n')
    .trim();

  return { title, body };
}

async function main() {
  const target = issueTarget(process.argv.slice(2));
  if (target.show) {
    console.log(target.resolve());
    return;
  }
  const { args } = target;
  if (args.length < 1 || args.includes('--help') || args.includes('-h')) {
    console.log('Usage: node tools/github-issue.mjs <template> "<title>"');
    console.log('   or: node tools/github-issue.mjs from-spec    # Auto-create from current feature');
    console.log('Templates:', Object.keys(templateMap).join(', '));
    process.exit(0);
  }

  const templateKey = args[0].toLowerCase();
  let title, body;

  // Special handling for from-spec
  if (templateKey === 'from-spec') {
    const specData = loadSpecFromCurrentFeature();
    title = `[SPEC] ${specData.title}`;
    body = specData.body;
  } else {
    title = args.slice(1).join(' ').trim();
    const template = templateMap[templateKey];
    if (!template) {
      throw new Error(`Unknown template "${templateKey}". Valid options: ${Object.keys(templateMap).join(', ')}`);
    }
    if (!title) {
      throw new Error('Provide an issue title in quotes after the template name.');
    }
    body = loadTemplateBody(template.file);
  }

  const token = getToken();
  const repo = target.resolve();

  const templateLabels = [];
  if (templateKey !== 'from-spec') {
    const frontMatterPath = path.join(issueTemplateDir, templateMap[templateKey].file);
    if (existsSync(frontMatterPath)) {
      const raw = readFileSync(frontMatterPath, 'utf8');
      const labelMatch = raw.match(/labels:\s*\[(.*?)\]/);
      if (labelMatch) {
        const labels = labelMatch[1]
          .split(',')
          .map(label => label.replace(/["'[\]]/g, '').trim())
          .filter(Boolean);
        templateLabels.push(...labels);
      }
    }
  }

  const inferred = deriveLabelsFromBody(body);
  const labels = Array.from(new Set([...templateLabels, ...inferred]));

  const result = await createIssue({ repo, token, title, body, labels });
  console.log(`Created issue #${result.number}: ${result.html_url}`);

}

main().catch(error => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});

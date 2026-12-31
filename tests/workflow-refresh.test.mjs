import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { assertRefreshPaths } from '../tools/automerge-source-refresh.mjs';
import test from 'node:test';
import { parse } from 'yaml';

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
const refreshScript = readFileSync('scripts/refresh-data.mjs', 'utf8');
const ingestionPipeline = readFileSync('scripts/lib/ingestion-pipeline.mjs', 'utf8');
const lighthouseAb = readFileSync('tools/run-lighthouse-ab.mjs', 'utf8');
const trackedWorkflows = readdirSync('.github/workflows')
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => `.github/workflows/${name}`);

test('the current refresh passes fixed failure stages to its existing incident', () => {
  const { jobs } = parse(workflow);
  const refresh = jobs.refresh;
  const alert = jobs['sweep-alert'].steps.find((step) => step.run === 'node tools/report-sweep-alert.mjs');
  assert.equal(refresh.steps.find((step) => step.id === 'refresh_data').name, 'Refresh validated build-time data');
  assert.equal(refresh.steps.find((step) => step.id === 'verify_repository').name, 'Verify refreshed repository');
  assert.match(refresh.outputs.failure_stage, /steps\.refresh_data\.outcome == 'failure' && 'data'/);
  assert.match(refresh.outputs.failure_stage, /steps\.verify_repository\.outcome == 'failure' && 'verification'/);
  assert.equal(alert.env.REFRESH_FAILURE, '${{ needs.refresh.outputs.failure_stage }}');
  assert.equal(alert.env.RESULT_REFRESH, '${{ needs.refresh.result }}');
});

test('refresh reports only the failing script and repository source locations', () => {
  const job = parse(workflow).jobs.refresh;
  const step = job.steps.find((item) => item.id === 'verify_repository');
  assert.equal(job['runs-on'], 'ubuntu-latest');
  assert.equal(step.env.npm_config_script_shell, '${{ github.workspace }}/.github/refresh-check-shell.sh');
  assert.deepEqual(job.steps.filter(item => item.env?.npm_config_script_shell), [step]);
  const script = '.github/refresh-check-shell.sh';
  assert.ok(existsSync(script));
  if (process.platform === 'linux') {
    const run = event => spawnSync('./' + script, ['-c', 'exit 17'], {
      encoding: 'utf8',
      env: { GITHUB_WORKSPACE: '/repo', npm_package_json: '/repo/package.json', npm_lifecycle_event: event },
    });
    const failed = run('test:graph');
    assert.equal(failed.status, 17);
    assert.equal(failed.stdout.trim(), '::error file=package.json,title=Refresh check::npm run test:graph failed (exit 17)');
    assert.equal(run('invalid\n::notice').stdout, '');
  }
  const matcher = JSON.parse(readFileSync('.github/refresh-location.json', 'utf8')).problemMatcher[0];
  assert.ok(step.run.includes('::add-matcher::.github/refresh-location.json'));
  assert.ok(step.run.includes(`::remove-matcher owner=${matcher.owner}::`));
  assert.deepEqual(step.run.match(/^npm run .*$/gm), ['npm run precommit:incremental']);
  const [pattern] = matcher.pattern;
  const re = new RegExp(pattern.regexp);
  for (const [line, path] of [
    ['test at tests/sample.test.mjs:17:3', 'tests/sample.test.mjs'],
    ["  location: '/workspace/control-atlas/control-atlas/tests/graph/page.test.ts:17:1'", 'tests/graph/page.test.ts'],
    ['  1) [chromium] › tests/e2e/check.spec.ts:17:3 › private assertion', 'tests/e2e/check.spec.ts'],
    ['file:///workspace/control-atlas/control-atlas/scripts/verify.mjs:17', 'scripts/verify.mjs'],
  ]) {
    const match = re.exec(line);
    assert.ok(match);
    assert.equal(match[pattern.file], path);
    assert.equal(match[pattern.line], '17');
    assert.equal(match[pattern.message], `${path}:17`);
  }
  for (const line of ['test at tests/../outside.mjs:17:1', 'test at /tmp/x.mjs:17:1',
    'test at data/private.json:17:1', '✔ tests/example.test.mjs:17:1', 'test at tests/test.mjs:17extra']) {
    assert.equal(re.test(line), false);
  }
});

test('FedRAMP diagnostic preserves only the fixed catalog without relaxing generated-data failures', () => {
  const steps = parse(workflow).jobs.generated.steps;
  const reproduce = steps.findIndex((step) => step.id === 'reproduce-data');
  const generate = steps.findIndex((step) => step.id === 'generate-data');
  const capture = steps.findIndex((step) => step.id === 'fedramp-diagnostic');
  const upload = steps.findIndex((step) => step.name === 'Upload FedRAMP catalog diagnostic');
  const guard = steps.findIndex((step) => step.name === 'Reject generator writes outside derived output');
  const clean = steps.findIndex((step) => step.name === 'Verify clean canonical FedRAMP input');
  assert.ok(clean >= 0 && clean < reproduce && clean < generate);
  assert.equal(steps[clean].run, 'git diff --exit-code HEAD -- data/fedramp-2026-catalog.json');
  assert.ok(reproduce < capture && generate < capture && capture < upload && upload < guard);
  assert.equal(steps[reproduce].run, 'npm run verify:generated-reproducibility');
  assert.equal(steps[generate].run, 'npm run generate:data');
  for (const index of [reproduce, generate, capture, upload, guard]) {
    assert.notEqual(steps[index]['continue-on-error'], true);
    assert.doesNotMatch(steps[index].run || '', /\|\| true|set \+e|git (?:restore|checkout|reset)/);
  }
  assert.match(steps[capture].if, /!cancelled\(\)/);
  for (const id of ['reproduce-data', 'generate-data']) {
    assert.ok(steps[capture].if.includes(`steps.${id}.outcome == 'failure'`));
    assert.ok(steps[capture].if.includes(`steps.${id}.outcome == 'success'`));
  }
  assert.match(steps[capture].run, /catalog=data\/fedramp-2026-catalog\.json/);
  assert.match(steps[capture].run, /output="\$RUNNER_TEMP\/fedramp-catalog-diagnostic"/);
  assert.match(steps[capture].run, /git diff --no-ext-diff --no-textconv --binary HEAD -- "\$catalog"/);
  for (const field of ['head_sha', 'checkout_sha', 'run_id', 'run_attempt', 'old_sha256', 'new_sha256', 'patch_sha256', 'raw_sha256', 'generator_sha256']) {
    assert.ok(steps[capture].run.includes(`--arg ${field} `), field);
  }
  assert.deepEqual(steps[upload].with.path.trim().split('\n'), [
    '${{ runner.temp }}/fedramp-catalog-diagnostic/fedramp-2026-catalog.json',
    '${{ runner.temp }}/fedramp-catalog-diagnostic/catalog.patch',
    '${{ runner.temp }}/fedramp-catalog-diagnostic/receipt.json',
  ]);
  assert.equal(steps[upload].with['if-no-files-found'], 'error');
  assert.equal(steps[upload].with['retention-days'], 2);
  assert.match(steps[upload].if, /!cancelled\(\).*steps\.fedramp-diagnostic\.outputs\.changed == 'true'/);
  assert.equal(steps[guard].if, undefined);
  assert.ok(steps[guard].run.includes("git status --short --untracked-files=all -- . ':(exclude)data/generated/**'"));
  assert.match(steps[guard].run, /exit 1/);
  const accepted = steps.find((step) => step.with?.name === 'generated-data');
  assert.equal(accepted.if, undefined);
  assert.equal(accepted.with.path, 'data/generated');
});

test('source refresh runs weekly and remains manually dispatchable', () => {
  assert.match(workflow, /cron: '17 7 \* \* 3'/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /github\.event\.schedule \|\| inputs\.task \|\| github\.ref/);
});

test('nightly browser shards retain coverage, one retry and a bounded report-producing deadline', () => {
  assert.match(workflow, /PLAYWRIGHT_FULLY_PARALLEL: '1'/);
  assert.match(workflow, /PLAYWRIGHT_WORKERS: '2'/);
  assert.match(
    workflow,
    /npm run test:e2e:run -- "\$\{focused\[@\]\}" --shard=\$\{\{ matrix\.shard \}\}\/2 --retries=1 --global-timeout=1500000 --reporter=blob,github,line/,
  );
  const job = parse(workflow).jobs['nightly-browser'];
  const suite = job.steps.find((step) => step.name === 'Run complete browser suite');
  assert.equal(job['timeout-minutes'], 35);
  assert.notEqual(suite['continue-on-error'], true);
  assert.doesNotMatch(suite.run, /--max-failures|--pass-with-no-tests|\|\| true/);
});

test('source refresh opens one App PR after the full gate and requires independent admission', () => {
  assert.match(workflow, /permission-contents: write/);
  assert.match(workflow, /permission-pull-requests: write/);
  assert.match(workflow, /npm run refresh:data/);
  assert.match(workflow, /name: Restore strict conditional source cache/);
  assert.match(workflow, /path: \.local\/http-cache-v1/);
  assert.match(workflow, /key: source-http-v1-\$\{\{ runner\.os \}\}-\$\{\{ github\.run_id \}\}/);
  assert.match(workflow, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(workflow, /npm run resources:health/);
  assert.doesNotMatch(workflow, /npm run audit:deps/);
  assert.match(workflow, /npx playwright install --with-deps chromium/);
  assert.match(workflow, /for attempt in 1 2 3; do\s+npx playwright install --with-deps chromium && exit 0/);
  assert.match(workflow, /npm run precommit:incremental/);
  assert.match(workflow, /npm run sbom:generate/);
  assert.match(workflow, /name: Restore tracked SBOM before source admission\s+run: git restore --worktree -- artifacts\/sbom\.cdx\.json/);
  assert.match(workflow, /peter-evans\/create-pull-request@[0-9a-f]{40}/);
  assert.match(workflow, /branch: automation\/source-refresh/);
  assert.match(workflow, /draft: false/);
  assert.match(workflow, /token: \$\{\{ steps.refresh-app.outputs.token \}\}/);
  assert.match(workflow, /node tools\/verify-refresh-admission.mjs/);
  assert.match(workflow, /node tools\/report-refresh-alerts.mjs/);
  assert.ok(workflow.indexOf('name: Create repository-scoped publisher token') > workflow.indexOf('name: Verify refreshed repository'));
  assert.ok(workflow.indexOf('Restore tracked SBOM before source admission') > workflow.indexOf('name: source-refresh-sbom-cdx-json'));
  assert.ok(workflow.indexOf('node scripts/report-refresh-diff.mjs') > workflow.indexOf('Restore tracked SBOM before source admission'));
  assert.match(workflow, /data\/\*\*/);
  assert.match(workflow, /maps\/\*\*/);
  assert.doesNotMatch(workflow, /git push|\[skip ci\]|auto-merge/i);
});

test('refresh report and admission see additions and removals without staging the publication', (t) => {
  const steps = parse(workflow).jobs.refresh.steps;
  const report = steps.find(step => step.run?.includes('node scripts/report-refresh-diff.mjs'));
  assert.equal(report.env?.GIT_INDEX_FILE, '${{ runner.temp }}/refresh-report.index');
  assert.equal(steps.filter(step => step.env?.GIT_INDEX_FILE).length, 1);
  const command = ['add', '--intent-to-add', '--ignore-removal', '--', 'data', 'maps'];
  assert.deepEqual(report.run.trim().split('\n'), [
    'git read-tree HEAD', 'git ' + command.join(' '), 'node scripts/report-refresh-diff.mjs refresh-pr-body.md',
  ]);

  mkdirSync('.local', { recursive: true });
  const cwd = mkdtempSync(resolve('.local', 'refresh-paths-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const local = { ...process.env, GIT_DIR: join(cwd, '.git'), GIT_WORK_TREE: cwd, GIT_INDEX_FILE: join(cwd, '.git/index') };
  const git = (args, env = local) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim();
  const put = (name, value) => writeFileSync(join(cwd, name), value);
  git(['init', '-q']);
  mkdirSync(join(cwd, 'data'));
  mkdirSync(join(cwd, 'maps'));
  put('.gitignore', 'data/ignored.json\n');
  put('data/changed.json', '[]');
  put('maps/removed.json', '[]');
  git(['add', '--', '.']);
  const original = git(['write-tree']);
  put('data/changed.json', '[1]');
  put('data/new.json', '[2]');
  put('data/ignored.json', '[]');
  put('maps/new.json', '[]');
  put('unrelated.json', '[]');
  rmSync(join(cwd, 'maps/removed.json'));

  // An initial tree exercises the same comparison without a fixture commit.
  const env = { ...local, GIT_INDEX_FILE: join(cwd, 'report.index') };
  git(['read-tree', original], env);
  git(command, env);
  // Identical bytes at a new path can be reported as a rename. The old
  // path must still reach admission, and Git may abbreviate it in the stat.
  const admission = readFileSync('tools/verify-refresh-admission.mjs', 'utf8');
  assert.match(admission, /'diff', '--no-renames', '--name-only', '-z'/);
  const files = () => git(['diff', '--no-renames', '--name-only', '-z', original, '--', '.'], env).split('\0').filter(Boolean);
  assert.deepEqual(files(), ['data/changed.json', 'data/new.json', 'maps/new.json', 'maps/removed.json']);
  assertRefreshPaths(files());
  const stats = git(['diff', '--stat', '--', 'data', 'maps'], env);
  for (const name of files()) assert.ok(stats.includes(name.split('/').at(-1)), name);
  mkdirSync(join(cwd, 'data/schemas'));
  put('data/schemas/protected.json', '{}');
  git(command, env);
  assert.throws(() => assertRefreshPaths(files()), /protected path/);
  assert.equal(git(['write-tree']), original);
});

test('refresh stops before the expensive steps when nothing changed materially', () => {
  const steps = parse(workflow).jobs.refresh.steps;
  const text = (step) => JSON.stringify(step);
  const decide = steps.findIndex((step) => step.id === 'outcome');
  assert.ok(decide > steps.findIndex((step) => /Refresh validated build-time data/.test(step.name || '')));
  assert.equal(steps[decide].run, 'node tools/classify-refresh-outcome.mjs');
  for (const marker of ['playwright install', 'precommit:incremental', 'sbom:generate', 'create-pull-request', 'report-refresh-diff', 'create-github-app-token']) {
    const index = steps.findIndex((step) => text(step).includes(marker));
    assert.ok(index > decide, `${marker} runs after the decision`);
    assert.equal(steps[index].if, "${{ steps.outcome.outputs.publish == 'true' }}", marker);
  }
  // The refresh itself and its alerting must never be skipped by the shortcut.
  for (const marker of ['npm run refresh:data', 'report-refresh-alerts']) {
    const step = steps.find((entry) => text(entry).includes(marker));
    assert.ok(!String(step.if || '').includes('outcome'), marker);
  }
});

test('scheduled sweep alerts come from one tested tool, not inline shell', () => {
  const job = parse(workflow).jobs['sweep-alert'];
  assert.ok(job.steps.some((step) => step.run === 'node tools/report-sweep-alert.mjs'));
  assert.ok(!job.steps.some((step) => /gh issue (create|close)/.test(step.run || '')));
  const env = job.steps.find((step) => step.run === 'node tools/report-sweep-alert.mjs').env;
  assert.match(env.SWEEP_KIND, /inputs\.task == 'refresh'.*'refresh' \|\| 'nightly'/);
  for (const key of ['RESULT_BUILD', 'RESULT_BROWSER', 'RESULT_ACCESSIBILITY', 'RESULT_REFRESH', 'RESULT_REPORT']) assert.ok(env[key], key);
  assert.ok(job.needs.includes('nightly-report'));
  assert.equal(env.RESULT_REPORT, '${{ needs.nightly-report.result }}');
  assert.equal(env.BROWSER_FAILURES, '${{ needs.nightly-report.outputs.failures }}');
  const reporting = parse(workflow).jobs['nightly-report'];
  assert.equal(reporting.outputs.failures, '${{ steps.merge.outputs.failures }}');
  const merge = reporting.steps.find(step => step.id === 'merge');
  assert.equal(merge.run, 'npx playwright merge-reports --reporter=html,./tools/report-sweep-alert.mjs all-blob-reports');
  assert.notEqual(merge['continue-on-error'], true);
});

test('obsolete Tenable refresh cannot run outside the current registry pipeline', () => {
  assert.equal(existsSync('.github/workflows/weekly-tenable.yml'), false);
});

test('source refresh ingests the current structured FedRAMP rules before rebuilding', () => {
  assert.match(ingestionPipeline, /fetch-fedramp-2026-rules\.mjs/);
  assert.match(ingestionPipeline, /reconcile-artifact-counts\.mjs/);
  assert.match(ingestionPipeline, /verify-discovery\.mjs/);
  assert.match(ingestionPipeline, /verify-manifests\.mjs/);
  assert.match(ingestionPipeline, /presentation/);
  assert.match(refreshScript, /INGESTION_TASKS/);
});

test('Lighthouse A/B gates a candidate against a baseline on the same mobile runner', () => {
  assert.match(workflow, /default: v1\.0\.0/);
  assert.match(workflow, /AFTER_REF: \$\{\{ inputs\.after_ref \|\| github\.sha \}\}/);
  assert.match(workflow, /MAX_MEDIAN_DROP: '3'/);
  assert.match(workflow, /ROUTE: '\/#\/explore\?node=/);
  assert.match(lighthouseAb, /fetchRef\(beforeRef\)/);
  assert.match(lighthouseAb, /fetchRef\(afterRef\)/);
  assert.match(lighthouseAb, /--only-categories=performance/);
  assert.match(lighthouseAb, /--max-wait-for-load=90000/);
  assert.match(lighthouseAb, /--disable-dev-shm-usage/);
  assert.match(lighthouseAb, /function median/);
  assert.match(lighthouseAb, /afterMedian < allowedMinimum/);
  assert.match(workflow, /name: lighthouse-ab/);
  assert.doesNotMatch(lighthouseAb, /npm install/);
});

test('workflow artifacts use the Node-20-deprecation-safe upload action', () => {
  for (const filename of trackedWorkflows) {
    const content = readFileSync(filename, 'utf8');
    assert.doesNotMatch(content, /actions\/upload-artifact@v\d+\b/, filename);
  }
});

test('workflow JavaScript actions no longer use the Node 20 checkout or setup runtimes', () => {
  for (const filename of trackedWorkflows) {
    const content = readFileSync(filename, 'utf8');
    assert.doesNotMatch(content, /actions\/checkout@v\d+\b/, filename);
    assert.doesNotMatch(content, /actions\/setup-node@v\d+\b/, filename);
  }
});

test('OSCAL-invoking CI jobs cache nist-oscal-cli after npm ci using an immutable version and SHA-1 key', async () => {
  const { OSCAL_CLI_SHA1, OSCAL_CLI_VERSION } = await import('../tools/run-oscal-cli.mjs');
  const jobs = parse(workflow).jobs;
  const expectedKey = `nist-oscal-cli-${OSCAL_CLI_VERSION}-${OSCAL_CLI_SHA1}-\${{ runner.os }}`;
  for (const jobName of ['unit', 'contracts', 'nightly-build', 'refresh', 'oscal']) {
    const steps = jobs[jobName].steps;
    const installIndex = steps.findIndex((step) => step.run === 'npm ci');
    const cacheIndex = steps.findIndex((step) => step.name === 'Restore NIST OSCAL CLI cache');
    assert.ok(installIndex >= 0 && cacheIndex > installIndex, `${jobName} caches OSCAL CLI after npm ci`);
    assert.match(steps[cacheIndex].uses, /^actions\/cache@[0-9a-f]{40}$/, jobName);
    assert.equal(steps[cacheIndex].with.path, 'node_modules/.cache/nist-oscal-cli', jobName);
    assert.equal(steps[cacheIndex].with.key, expectedKey, jobName);
  }
});

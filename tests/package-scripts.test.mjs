import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { parse } from 'yaml';

import { isAllowedLicenseExpression } from '../tools/check-licenses.mjs';
import { pushWithRetry } from '../tools/git-push-with-retry.mjs';
import { retiredSetup } from '../tools/classify-change-scope.mjs';
import { currentRepository, issueTarget } from '../tools/lib/issue-target.mjs';
import { parseGitHubRemote } from '../tools/detection.mjs';

import packageJson from '../package.json' with { type: 'json' };
const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
const security = readFileSync('.github/workflows/security.yml', 'utf8');
const deploy = readFileSync('.github/workflows/deploy.yml', 'utf8');
const refreshMerge = readFileSync('.github/workflows/automerge-refresh.yml', 'utf8');
const workflows = { ci, security, deploy, refreshMerge };

test('hosted checks include publication trust and journey handoffs', () => {
  const browser = packageJson.scripts['test:e2e:smoke'].split(' ');
  for (const suite of [
    'comparison-handoffs.spec.ts', 'commons-filter-history.spec.mjs', 'atlas-journeys.spec.mjs',
    'compare-pagination.spec.mjs', 'epic12-phase4-plain-language.spec.mjs',
    'context-aware-experience.spec.mjs', 'source-trust-surfaces.spec.mjs',
  ]) {
    assert.ok(browser.includes('tests/e2e/' + suite), suite);
  }
  const graph = packageJson.scripts['test:graph'].split(' ');
  for (const suite of ['atlasTerritoryResearch', 'publicationIdentity', 'pulseDestinations']) {
    assert.ok(graph.includes('./tests/graph/' + suite + '.test.ts'), suite);
  }
});

test('both browser shards exercise the cross-browser contracts against the built site', () => {
  const { strategy, steps } = parse(ci).jobs.browser;
  const engines = strategy.matrix.include.map(({ shard, engine }) => [shard, engine]);
  assert.deepEqual(engines, [[1, 'firefox'], [2, 'webkit']]);
  // A hand-picked file list let failures through until the next weekly run.
  // Both shards must discover the functional suite without a path or title filter.
  const chromium = steps.find(({ env, run }) => env?.PLAYWRIGHT_BROWSER === 'chromium' && run?.includes('--shard'));
  assert.match(chromium.run, /npm run test:e2e:run\b/);
  assert.match(chromium.run, /--shard[= ]\$\{\{\s*matrix\.shard\s*\}\}\/2\b/);
  assert.equal(chromium['continue-on-error'], undefined);
  const functional = packageJson.scripts['test:e2e:run'];
  assert.match(functional, /--config[= ]playwright\.e2e\.config\.mjs/);
  assert.doesNotMatch(functional + ' ' + chromium.run, /--grep|--test-list|\.spec\.|\|\|/);
  const step = steps.find(({ run }) => run?.includes('@cross-browser'));
  assert.equal(step.env.PLAYWRIGHT_BROWSER, '${{ matrix.engine }}');
  assert.match(step.run, /test:e2e:run -- --grep @cross-browser/);
  assert.equal(step['continue-on-error'], undefined);
});

test('the automation surface contains the four admitted workflows', () => {
  assert.deepEqual(
    readdirSync('.github/workflows').filter((name) => /\.ya?ml$/.test(name)).sort(),
    ['automerge-refresh.yml', 'ci.yml', 'deploy.yml', 'security.yml'],
  );
  assert.match(ci, /name: Control Atlas CI/);
  assert.match(security, /name: Control Atlas Security/);
  assert.match(deploy, /name: Control Atlas Deploy/);
  assert.match(refreshMerge, /name: Merge validated source refresh/);
  assert.match(refreshMerge, /ref: main/);
  assert.doesNotMatch(refreshMerge, /pull_request_target:/);
});

test('no workflow uses the privileged pull_request_target trigger', () => {
  for (const [name, contents] of Object.entries(workflows)) {
    assert.doesNotMatch(contents, /pull_request_target:/, `${name} must not use pull_request_target`);
  }
});

test('PR CI creates one change map from a shallow checkout and targeted base fetch', () => {
  assert.match(ci, /name: Change map/);
  assert.match(ci, /fetch-depth: 1/);
  assert.match(ci, /git fetch --no-tags --depth=1 origin "\$base"/);
  assert.match(ci, /tools\/classify-change-scope\.mjs/);
  assert.match(ci, /name: ci-change-map/);
  assert.match(ci, /automation_changed: \$\{\{ steps\.scope\.outputs\.automation_changed \}\}/);
  assert.match(ci, /name: Automation contracts[\s\S]*?if: \$\{\{ needs\.changes\.outputs\.automation_changed == 'true' \}\}/);
  assert.doesNotMatch(ci, /fetch-depth: 0/);
});

test('the site build reads Pulse shipping facts from full commit history, not an authored file', () => {
  const build = ci.slice(ci.indexOf('name: Build immutable site artifact'), ci.indexOf('name: Build once'));
  assert.match(build, /git fetch --no-recurse-submodules --filter=tree:0 --unshallow --tags origin "\$GITHUB_SHA"/);
  assert.ok(!existsSync('data/product-release-log.json'), 'no hand-authored release feed');
});

test('PR CI is an independent gate DAG around one immutable artifact', () => {
  for (const job of [
    'Automation contracts',
    'Documentation contracts',
    'Lint, types, and contracts',
    'Prepare reproducible generated data',
    'Unit and component tests',
    'Build immutable site artifact',
    'Static, data, and Guardian contracts',
    'Accessibility',
    'Deliberate visual regression',
    'Lighthouse budgets',
    'Required CI',
  ]) assert.match(ci, new RegExp(`name: ${job}`));

  assert.equal((ci.match(/name: site-build/g) ?? []).length >= 4, true);
  assert.equal((ci.match(/npm run build:site:incremental/g) ?? []).length, 2);
  assert.match(ci, /npm run verify:generated-reproducibility/);
  assert.match(ci, /name: Documentation contracts[\s\S]*?if: \$\{\{ needs\.changes\.outputs\.content_changed == 'true' \}\}[\s\S]*?npm run test:documentation-contracts/);
  assert.match(ci, /name: generated-data/);
  assert.match(
    ci,
    /needs\.changes\.outputs\.build_required == 'true' \|\|\s+needs\.changes\.outputs\.unit_required == 'true'/,
  );
  assert.match(ci, /if: \$\{\{ needs\.generated\.result == 'success' \}\}/);
  assert.match(ci, /shard: \[1, 2\]/);
  assert.match(ci, /--shard=\$\{\{ matrix\.shard \}\}\/2/);
  assert.match(ci, /npm run test:a11y:smoke/);
  assert.match(ci, /npm run test:performance:ci/);
  const compatibility = parse(ci).jobs.checks;
  assert.equal(compatibility.needs, 'required');
  for (const event of ['push', 'pull_request']) {
    assert.equal(runInNewContext(compatibility.if.slice(3, -2).trim(), {
      always: () => true, github: { event_name: event }, inputs: {}, needs: { required: { result: 'skipped' } },
    }), true, `${event} must publish failure when Required CI is skipped`);
  }
  assert.equal(compatibility.steps[0].env.REQUIRED_RESULT, '${{ needs.required.result }}');
  assert.equal(compatibility.steps[0].run, 'test "$REQUIRED_RESULT" = success');
  assert.doesNotMatch(ci, /npm run audit:deps/);
});

test('nightly validation retains full cross-browser and data automation', () => {
  const workflow = parse(ci);
  const matrix = workflow.jobs['nightly-browser'].strategy.matrix.browser;
  const evaluate = (expression, mode, focus) => runInNewContext(expression.slice(3, -2).trim(), {
    inputs: { sweep_mode: mode, reliability_focus: focus }, fromJSON: JSON.parse,
  });
  assert.equal(workflow.on.workflow_dispatch.inputs.sweep_mode.default, 'full');
  assert.equal(workflow.on.workflow_dispatch.inputs.reliability_focus.default, 'compare');
  for (const mode of [undefined, '', 'full']) {
    assert.deepEqual(Array.from(evaluate(matrix, mode)), ['chromium', 'firefox', 'webkit'],
      'scheduled and default manual acceptance must retain all three engines');
    assert.equal(evaluate(workflow.jobs['nightly-build'].name, mode), 'Nightly build and contracts');
    assert.deepEqual(Array.from(evaluate(matrix, mode, 'atlas')), ['chromium', 'firefox', 'webkit']);
  }
  assert.deepEqual(Array.from(evaluate(matrix, 'reliability')), ['webkit']);
  assert.deepEqual(Array.from(evaluate(matrix, 'reliability', 'compare')), ['webkit']);
  assert.deepEqual(Array.from(evaluate(matrix, 'reliability', 'atlas')), ['firefox']);
  assert.deepEqual(Array.from(evaluate(matrix, 'reliability', 'acceptance')), ['chromium', 'firefox', 'webkit']);
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.reliability_focus.options, ['compare', 'atlas', 'acceptance']);
  assert.notEqual(evaluate(workflow.jobs['nightly-build'].name, 'reliability'), 'Nightly build and contracts',
    'focused diagnostics cannot qualify the scheduled full-sweep coverage check');
  assert.match(workflow.jobs['sweep-alert'].if, /inputs\.sweep_mode != 'reliability'/);
  assert.match(ci, /npm run test:e2e:run/);
  assert.match(ci, /npm run test:a11y:run/);
  assert.match(ci, /PLAYWRIGHT_BLOB_OUTPUT_NAME: report-\$\{\{ matrix\.browser \}\}-\$\{\{ matrix\.shard \}\}\.zip/);
  assert.match(ci, /PLAYWRIGHT_BLOB_OUTPUT_NAME: report-accessibility\.zip/);
  assert.equal((ci.match(/--reporter=blob,github/g) ?? []).length, 4);
  const suite = workflow.jobs['nightly-browser'].steps.find((step) => step.name === 'Run complete browser suite');
  assert.match(suite.run, /SWEEP_MODE.*reliability.*RELIABILITY_FOCUS.*atlas/);
  assert.match(suite.run, /record pins share ground\|context.*selected publication/);
  assert.match(suite.run, /--repeat-each=5 --trace=retain-on-failure/);
  assert.match(suite.run, /RELIABILITY_FOCUS.*acceptance/);
  assert.match(suite.run, /--repeat-each=3 --trace=retain-on-failure/);
  assert.match(suite.run, /--retries=0 --global-timeout=600000/);
  // Alert lifecycle now lives in tools/report-sweep-alert.mjs and is covered by tests/sweep-alert.test.mjs.
  assert.match(ci, /run: node tools\/report-sweep-alert\.mjs/);
  assert.match(ci, /SWEEP_KIND: .*inputs\.task == 'refresh'.*'refresh' \|\| 'nightly'/);
  assert.doesNotMatch(ci, /gh issue (create|close)/);
  assert.match(ci, /npm run resources:health/);
  assert.match(ci, /peter-evans\/create-pull-request@[0-9a-f]{40}/);
  assert.match(ci, /npm run test:oscal:independent/);
  assert.match(ci, /npm run check:normalized/);
  assert.match(ci, /npm run check:oscal/);
  assert.match(ci, /artifacts\/oscal-cli\/upstream-check\.json/);
  assert.match(ci, /node tools\/run-lighthouse-ab\.mjs/);
});

test('security uses native GitHub controls without rebuilding the site', () => {
  assert.match(security, /actions\/dependency-review-action@[0-9a-f]{40}/);
  assert.match(security, /github\/codeql-action\/init@[0-9a-f]{40}/);
  assert.match(security, /build-mode: none/);
  assert.match(security, /Install checksum-verified Gitleaks 8\.24\.3/);
  assert.match(security, /npm run test:publisher-secret-gate/);
  assert.match(security, /python3 tools\/publisher-secret-gate\.py snapshot results\.sarif/);
  assert.match(security, /python3 tools\/publisher-secret-gate\.py history history-results\.sarif/);
  assert.match(security, /github\/codeql-action\/upload-sarif@[0-9a-f]{40}/);
  for (const report of ['results.sarif', 'history-results.sarif']) {
    const upload = security.split('      - uses: ').find(step =>
      step.startsWith('github/codeql-action/upload-sarif@') && step.includes(`sarif_file: ${report}\n`));
    assert.ok(upload, `Missing upload for ${report}`);
    assert.ok(upload.includes('always()') && upload.includes(`hashFiles('${report}') != ''`),
      `Upload ${report} must retain completed findings after failure and skip absent reports`);
  }
  assert.equal((security.match(/fetch-depth: 0/g) ?? []).length, 1);
  assert.doesNotMatch(security, /npm ci|npm run build:site|npm run audit:deps/);
  assert.ok(existsSync('.gitleaks.toml'));
  assert.ok(existsSync('.github/dependabot.yml'));
});

test('secret report labeling preserves the complete original after write failures', () => {
  for (const kind of ['snapshot', 'historical']) {
    const step = security.split('      - name: ').find(value => value.startsWith(`Label ${kind} secret-scan results`));
    const script = step?.match(/node <<'NODE'\n([\s\S]*?)\n\s+NODE/)?.[1];
    assert.ok(script, `Missing ${kind} report labeling`);
    const path = kind === 'snapshot' ? 'results.sarif' : 'history-results.sarif';
    const original = JSON.stringify({ runs: [{ results: [{ ruleId: 'held-finding' }] }] });
    for (const failure of [null, 'write', 'rename']) {
      const files = new Map([[path, original]]);
      const fs = {
        existsSync: name => files.has(name),
        readFileSync: name => files.get(name),
        writeFileSync: (name, value) => {
          if (failure === 'write') {
            files.set(name, '{');
            throw new Error('Simulated write failure');
          }
          files.set(name, value);
        },
        renameSync: (from, to) => {
          if (failure === 'rename') throw new Error('Simulated rename failure');
          files.set(to, files.get(from));
          files.delete(from);
        },
      };
      const label = () => runInNewContext(script, { require: name => {
        assert.equal(name, 'node:fs');
        return fs;
      } });
      if (failure) {
        assert.throws(label, /Simulated/);
        assert.equal(files.get(path), original);
      } else {
        label();
        const report = JSON.parse(files.get(path));
        assert.deepEqual(report.runs[0].results, [{ ruleId: 'held-finding' }]);
        assert.ok(report.runs[0].automationDetails.id.endsWith(`secrets-${kind === 'historical' ? 'history' : kind}`));
        assert.equal(files.has(`${path}.tmp`), false);
      }
    }
  }
});

test('portable export reuses the qualified graph and retains only the validated delivery package', () => {
  const contracts = ci.slice(ci.indexOf('  contracts:'), ci.indexOf('  browser:'));
  assert.match(contracts, /name: generated-data[\s\S]*?run: npm run verify:contracts/);
  assert.match(contracts, /if: \$\{\{ needs\.changes\.outputs\.data_required == 'true' \}\}\n\s+run: npm run export:reference:compact && npm run verify:reference-export:compact/);
  assert.match(contracts, /name: reference-export/);
  assert.match(contracts, /ControlAtlas_DoD_Reference\.zip/);
  assert.match(contracts, /compact-validation\.json/);
  assert.match(contracts, /if-no-files-found: error\n\s+retention-days: 2/);
  assert.doesNotMatch(contracts, /npm run (?:build:data|generate:data|build:site)/);
});

test('deployment consumes the successful main CI artifact and never rebuilds it', () => {
  assert.match(deploy, /workflows: \[Control Atlas CI\]/);
  assert.match(deploy, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(deploy, /name: site-build/);
  assert.match(deploy, /actual_sha=.*release\.json/);
  assert.match(deploy, /actions\/deploy-pages@[0-9a-f]{40}/);
  assert.match(deploy, /name: Production smoke/);
  assert.match(deploy, /name: Production Lighthouse/);
  assert.match(deploy, /edge-ready:\n\s+name: Wait for exact published SHA\n\s+needs: deploy/);
  assert.match(deploy, /deadline=\$\(\(SECONDS \+ 600\)\)/);
  assert.match(deploy, /if \[\[ "\$actual_sha" == "\$EXPECTED_SHA" \]\]/);
  assert.match(deploy, /live-smoke:\n\s+name: Production smoke\n\s+needs: \[deploy, edge-ready\]/);
  assert.match(deploy, /lighthouse:\n\s+name: Production Lighthouse\n\s+needs: \[deploy, edge-ready\]/);
  assert.match(deploy, /cancel-in-progress: false/);
  assert.doesNotMatch(deploy, /npm run build:site/);
});

test('a failed Pages deploy can retry without reuploading its verified artifact', () => {
  const jobs = parse(deploy).jobs;
  const upload = jobs.prepare.steps.find(step => step.uses?.startsWith('actions/upload-pages-artifact@'));
  const publish = jobs.deploy.steps.find(step => step.uses?.startsWith('actions/deploy-pages@'));
  assert.deepEqual(jobs.deploy.needs, ['release', 'prepare']);
  assert.match(jobs.prepare.steps.find(step => step.id === 'artifact-name').run, /GITHUB_RUN_ATTEMPT/);
  assert.equal(upload.with.name, jobs.prepare.outputs.artifact_name);
  assert.equal(publish.with.artifact_name, '${{ needs.prepare.outputs.artifact_name }}');
  assert.ok(!jobs.deploy.steps.some(step => step.uses?.startsWith('actions/upload-pages-artifact@')));
});

test('every external Action reference is an immutable full SHA', () => {
  for (const [name, workflow] of Object.entries(workflows)) {
    for (const match of workflow.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)) {
      const reference = match[1];
      if (reference.startsWith('./') || reference.startsWith('docker://')) continue;
      assert.match(reference, /@[0-9a-f]{40}$/i, `${name}: ${reference}`);
    }
  }
  assert.ok(existsSync('tools/check-action-pins.mjs'));
});

test('package scripts expose deterministic split gates and full local verification', () => {
  for (const script of [
    'build:site',
    'build:site:incremental',
    'generate:data',
    'materialize:generated',
    'verify:generated-reproducibility',
    'lint:ci',
    'lint:automation',
    'typecheck',
    'test',
    'test:ci-contracts',
    'test:source-refresh',
    'test:documentation-contracts',
    'verify:affected',
    'verify:lockfile',
    'test:e2e:smoke',
    'test:visual',
    'test:a11y:smoke',
    'test:performance:ci',
    'review:experience:contracts',
    'review:experience:family',
    'review:experience:full',
    'verify:contracts',
    'verify:quality',
  ]) assert.equal(typeof packageJson.scripts[script], 'string', script);

  // The documented publication acceptance command. A merge dropped it once.
  assert.equal(
    packageJson.scripts['audit:publication-matrix'],
    'node --import tsx ./tools/publication-acceptance-matrix.mjs',
  );

  assert.match(packageJson.scripts['test:data'], /--test-concurrency=1/);
  assert.match(
    packageJson.scripts['test:graph'],
    /tests\/graph\/atlasExplorerReconciliation\.test\.ts/,
  );
  assert.match(packageJson.scripts['verify:quality'], /verify:contracts/);
  assert.match(packageJson.scripts['verify:quality'], /lint:ci/);
  assert.match(packageJson.scripts['verify:quality'], /npm test/);
  assert.match(packageJson.scripts.test, /test:source-refresh/);
  assert.match(packageJson.scripts['lint:ci'], /lint:source-refresh/);
  assert.match(packageJson.scripts['review:experience:family'], /playwright\.guardian\.config\.mjs/);
  assert.match(packageJson.scripts['review:experience:full'], /playwright\.guardian\.config\.mjs/);
  assert.match(packageJson.scripts['review:experience:family'], /tests\/guardian\/experience-guardian\.spec\.mjs/);
  assert.match(packageJson.scripts['review:experience:full'], /tests\/guardian\/experience-guardian\.spec\.mjs/);
  assert.match(packageJson.scripts['verify:lockfile'], /tools\/verify-lockfile\.mjs/);
  assert.equal(isAllowedLicenseExpression('EPL-2.0 OR GPL-3.0-or-later'), true);
  assert.equal(isAllowedLicenseExpression('(MIT AND Zlib)'), true);
  assert.equal(isAllowedLicenseExpression('MIT AND GPL-3.0-or-later'), false);
  assert.equal(isAllowedLicenseExpression('LicenseRef-Unknown'), false);
  assert.deepEqual(parseGitHubRemote('https://github.com/RAMBULLS/control-atlas.git'), {
    owner: 'RAMBULLS', repo: 'control-atlas',
  });
  assert.deepEqual(parseGitHubRemote('git@github.com:RAMBULLS/control-atlas.git'), {
    owner: 'RAMBULLS', repo: 'control-atlas',
  });
  assert.equal(parseGitHubRemote('https://github.com.evil.example/RAMBULLS/control-atlas'), null);
  assert.equal(parseGitHubRemote('https://evil.example/?next=github.com/RAMBULLS/control-atlas'), null);
  assert.ok(existsSync('.lighthouserc.ci.json'));
});

test('browser projects are selected explicitly while accessibility remains separate', () => {
  const base = readFileSync('playwright.config.mjs', 'utf8');
  const e2e = readFileSync('playwright.e2e.config.mjs', 'utf8');
  const a11y = readFileSync('playwright.a11y.config.mjs', 'utf8');
  const visual = readFileSync('playwright.visual.config.mjs', 'utf8');
  assert.match(base, /PLAYWRIGHT_BROWSER/);
  assert.match(base, /projects:/);
  assert.match(e2e, /accessibility\.spec\.mjs/);
  assert.match(a11y, /testMatch: '\*\*\/accessibility\.spec\.mjs'/);
  assert.match(visual, /testMatch: '\*\*\/visual-regression\.spec\.mjs'/);
  assert.ok(existsSync('tests/e2e/visual-regression.spec.mjs'));
  assert.ok(packageJson.devDependencies['@axe-core/playwright']);
});

/** @param {Array<object>} replies @param {string | (() => string | undefined)} [branch] */
function pushFixture(replies, branch = 'review/example') {
  const calls = [];
  const delays = [];
  const logs = [];
  const git = args => {
    calls.push(args);
    if (args[0] === 'symbolic-ref') {
      const name = typeof branch === 'function' ? branch() : branch;
      return name ? { status: 0, stdout: 'refs/heads/' + name + '\n' } : { status: 1, stdout: '' };
    }
    assert.equal(args[0], 'push');
    assert.ok(replies.length, 'unexpected extra push');
    return replies.shift();
  };
  const options = { git, sleep: async ms => { delays.push(ms); }, log: line => logs.push(line) };
  return { options, calls, delays, logs };
}

test('push uses the configured origin and the literal checked-out branch on every attempt', async () => {
  const name = 'review/price$5&tax';
  const ref = 'refs/heads/' + name;
  const fixture = pushFixture([
    { status: 128, stderr: 'fatal: Could not resolve host: private.example' },
    { status: 128, stderr: 'ssh: connect to host private.example port 22: Connection timed out' },
    { status: 0 },
  ], name);
  await pushWithRetry(name, fixture.options);
  const identify = ['symbolic-ref', '--quiet', 'HEAD'];
  const push = ['push', '-u', '--', 'origin', ref + ':' + ref];
  assert.deepEqual(fixture.calls, [identify, push, identify, push, identify, push]);
  assert.deepEqual(fixture.delays, [2000, 5000]);
  assert.doesNotMatch(fixture.logs.join(' '), /private\.example/);
});

test('push stops on rejection, denied access, a hook failure or a terminated git process', async () => {
  for (const { failure, message } of [
    { failure: { status: 1, stderr: 'connection reset\n! [remote rejected] branch -> branch (hook declined)' }, message: /rejected/ },
    { failure: { status: 128, stderr: 'fatal: Authentication failed for private.example' }, message: /access/ },
    { failure: { status: 128, stderr: 'Permission denied (publickey).' }, message: /access/ },
    { failure: { status: 1, stderr: 'local validation failed' }, message: /Push failed/ },
    { failure: { status: null, signal: 'SIGINT', stderr: 'connection reset' }, message: /could not complete/ },
  ]) {
    const fixture = pushFixture([failure]);
    await assert.rejects(pushWithRetry(undefined, fixture.options), error => {
      assert.ok(error instanceof Error);
      assert.match(error.message, message);
      assert.doesNotMatch(error.message, /private\.example/);
      return true;
    });
    assert.equal(fixture.calls.length, 2);
    assert.deepEqual(fixture.delays, []);
  }
});

test('push bounds transport retries and never follows a switched checkout', async () => {
  for (const stderr of ['Recv failure: Connection was reset', 'fatal: the remote end hung up unexpectedly',
    'ssh: connect to host example port 22: Network is unreachable', 'fatal: unable to access origin: Failed to connect to host']) {
    const recovered = pushFixture([{ status: 128, stderr }, { status: 0 }]);
    await pushWithRetry(undefined, recovered.options);
    assert.deepEqual(recovered.delays, [2000]);
  }
  const failure = { status: 128, stderr: 'getaddrinfo() thread failed to start' };
  const exhausted = pushFixture([failure, failure, failure]);
  await assert.rejects(pushWithRetry(undefined, exhausted.options), /all three attempts/);
  assert.deepEqual(exhausted.delays, [2000, 5000]);
  const names = ['review/first', 'review/second'];
  const switched = pushFixture([failure], () => names.shift());
  await assert.rejects(pushWithRetry('review/first', switched.options), /checkout changed/);
  assert.equal(switched.calls.filter(args => args[0] === 'push').length, 1);
  for (const branch of ['main', '', 'review/other']) {
    const fixture = pushFixture([], branch);
    await assert.rejects(pushWithRetry(branch === 'main' ? undefined : 'review/first', fixture.options),
      /main|checked.out/);
    assert.equal(fixture.calls.length, 1);
  }
});

test('shipping helpers preserve local source hygiene and exact required hosted verification', () => {
  for (const script of ['git:push', 'checks:wait', 'ship:main', 'prepush:audit']) {
    assert.equal(typeof packageJson.scripts[script], 'string', script);
  }
  for (const file of [
    'tools/git-push-with-retry.mjs',
    'tools/wait-for-checks.mjs',
    'tools/ship-to-main.mjs',
  ]) assert.ok(existsSync(file), file);
  const ship = readFileSync('tools/ship-to-main.mjs', 'utf8');
  assert.match(ship, /run\('npm', \['run', 'verify:local'\]\)/);
  assert.doesNotMatch(ship, /run\('npm', \['run', 'precommit'\]\)/);
  assert.match(ship, /--match-head-commit/);
  assert.equal(packageJson.scripts['pregit:push'], 'npm run verify:local');
  assert.equal(packageJson.scripts['preprepush:audit'], 'node ./tools/validation-location.mjs');
  assert.match(ci, /prepush:\n\s+name: Fresh checkout and push audit/);
  const jobs = parse(ci).jobs;
  assert.equal(jobs.prepush.needs, 'changes');
  assert.ok(jobs.prepush.steps.every(step => step.with?.name !== 'generated-data'));
  assert.match(jobs.generated.if, /build_required.*unit_required.*data_required/s);
  assert.equal(jobs.generated.steps.filter(step => step.run === 'npm run test:brand-data').length, 1);
  assert.match(jobs.generated.steps.find(step => step.run === 'npm run test:brand-data').if, /data_required == 'true'/);
  assert.doesNotMatch(packageJson.scripts['test:graph'], /brandRotation/);
  assert.doesNotMatch(packageJson.scripts['prepush:audit'], /brandRotation/);
  assert.match(packageJson.scripts['test:brand-data'], /brandRotation\.test\.ts/);
  assert.match(ci, /needs: \[changes, prepush, evidence/);
  assert.match(ci, /run: npm run validate:checkout/);
  assert.match(ci, /run: npm run prepush:audit/);
  assert.match(ship, /Direct ship must start from a verified task branch, not main/);
});

test('CI contracts run once for automation and for runtime, with separate lint checks', () => {
  const { automation, fast } = parse(ci).jobs;
  assert.equal((ci.match(/run: npm run test:ci-contracts\b/g) || []).length, 1);
  assert.equal(automation.steps.filter(s => s.run === 'npm run test:ci-contracts' && !s.if).length, 1);
  assert.ok(fast.steps.some(s => s.run === 'npm run lint:ci'));
  assert.ok(fast.steps.some(s => s.run === 'npm run typecheck'));
  const evaluate = (condition, outputs) => runInNewContext(condition.slice(3, -2).trim(), { needs: { changes: { outputs } } });
  for (const automation_changed of ['true', 'false']) for (const build_required of ['true', 'false']) {
    for (const unit_required of ['true', 'false']) {
      const outputs = { automation_changed, build_required, unit_required };
      assert.equal(evaluate(automation.if, outputs), Object.values(outputs).includes('true'));
      const lint = automation.steps.find(s => s.run === 'npm run lint:automation');
      assert.equal(evaluate(lint.if, outputs), automation_changed === 'true');
    }
  }
});

test('mapped, inexpensive checks are usable locally while release and network work retain admission', () => {
  for (const task of ['test:copy-contract', 'test:documentation-contracts', 'test:style', 'test:tokens', 'test:browser',
    'lint:incremental-data', 'test:incremental-data', 'verify:affected', 'serve:static']) {
    assert.ok(packageJson.scripts[task], task);
    assert.equal(packageJson.scripts[`pre${task}`], undefined, task);
  }
  for (const task of ['resources:health', 'audit:deps', 'test:e2e:live', 'test:brand-data', 'fetch:frameworks',
    'test:atlas', 'test:operator-ecosystem', 'test:process-launch']) {
    assert.equal(packageJson.scripts[`pre${task}`], 'node ./tools/validation-location.mjs', task);
  }
});

test('heavy npm entrypoints fail before workload launch without admitted execution context', () => {
  for (const task of ['build:data', 'build:site', 'build:site:incremental', 'generate:data',
    'materialize:generated', 'verify:generated-reproducibility', 'test', 'test:ci-contracts',
    'precommit', 'precommit:incremental', 'test:e2e:smoke', 'test:e2e:run',
    'test:a11y:smoke', 'test:a11y:run', 'test:visual', 'test:performance:ci',
    'lighthouse:production', 'refresh:data', 'verify:quality']) {
    assert.equal(packageJson.scripts[`pre${task}`], 'node ./tools/validation-location.mjs', task);
  }
  for (const task of ['review:experience:contracts', 'review:experience:family', 'review:experience:full']) {
    assert.equal(packageJson.scripts[`pre${task}`], 'node ./tools/validation-location.mjs', task);
  }
});

test('Dependabot maintains npm packages and pinned GitHub Actions', () => {
  const dependabot = readFileSync('.github/dependabot.yml', 'utf8');
  assert.match(dependabot, /package-ecosystem:\s*"npm"/);
  assert.match(dependabot, /package-ecosystem:\s*"github-actions"/);
});


test('the existing safety command executes exact-byte FedRAMP history regressions on PR and refresh validation', () => {
  assert.equal(packageJson.scripts['test:refresh-safety'].split(' ').filter(value=>value==='tests/fedramp-history.test.mjs').length,1);
  assert.ok(packageJson.scripts.test.includes('npm run test:refresh-safety'));
});


test('reviewed Actions update keeps immutable node, PR and CodeQL pins consistent across existing jobs', () => {
  const counts = { node: 0, pullRequest: 0, codeql: 0 };
  for (const text of Object.values(workflows)) {
    const workflow = parse(text);
    for (const job of Object.values(workflow.jobs)) for (const step of job.steps || []) {
      if (step.uses?.startsWith('actions/setup-node@')) {
        assert.equal(step.uses, 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce'); counts.node += 1;
      }
      if (step.uses?.startsWith('peter-evans/create-pull-request@')) {
        assert.equal(step.uses, 'peter-evans/create-pull-request@197560e40247a4a511e4a792e6dbcfbcabd37b03'); counts.pullRequest += 1;
      }
      if (step.uses?.startsWith('github/codeql-action/')) {
        assert.match(step.uses, /^github\/codeql-action\/(?:init|analyze|upload-sarif)@536ab0cf61cdc964bbc218ac93b5274e7c297b2c$/); counts.codeql += 1;
      }
    }
  }
  assert.deepEqual(counts, { node: 34, pullRequest: 1, codeql: 4 });
  const config = parse(readFileSync('.github/dependabot.yml', 'utf8'));
  const actions = config.updates.find(row => row['package-ecosystem'] === 'github-actions');
  assert.equal(actions.schedule.interval, 'weekly');
  assert.deepEqual(actions.groups['github-actions'].patterns, ['*']);
  assert.equal(actions.groups['codeql-security']['applies-to'], 'security-updates');
  assert.deepEqual(actions.groups['codeql-security'].patterns, ['github/codeql-action/*']);
});

test('Python source extraction stays pinned and includes the repaired pypdf release', () => {
  const requirements = readFileSync('requirements-data.txt', 'utf8').trim().split(/\r?\n/);
  assert.ok(requirements.every(line => /^[a-zA-Z0-9._-]+==[0-9][a-zA-Z0-9.]*$/.test(line)));
  const version = requirements.find(line => line.startsWith('pypdf==')).slice(7).split('.').map(Number);
  assert.ok(version[0] > 7 || version[0] === 7 && version[1] >= 2);
  assert.match(readFileSync('scripts/setup-data-python.mjs', 'utf8'), /requirements-data\.txt/);
  const extractor = readFileSync('scripts/extract-pdf-fragments.py', 'utf8');
  assert.match(extractor, /pdfplumber\.open/);
  assert.ok(requirements.some(line => /^pillow==/i.test(line)));
  // Extraction uses text, coordinates and tables. Keep Pillow expression evaluation
  // out of the production path while GHSA-rr9w-vmjp-9cg9 lacks a fixed release.
  assert.doesNotMatch(extractor, /\bImageMath\b|\b(?:from|import)\s+PIL\b/);
});


test('reviewed CSF transition regression runs once in the existing data gate', () => {
  const script = packageJson.scripts['test:data'];
  assert.equal(script.split(/\s+/).filter(value => value.replace(/^\.\//, '') === 'tests/csf-transition.test.mjs').length, 1);
});

test('checkout inference refuses a different default, multiple remotes and unavailable settings', () => {
  const execute = (remotes, preference) => (command, args, options) => {
    if (command === 'git' && args[0] === 'remote') return remotes;
    if (command === 'gh' && args[1] === 'set-default') {
      assert.deepEqual(args, ['repo', 'set-default', '--view']);
      if (preference === null) throw new Error('unavailable');
      return preference;
    }
    assert.equal(command, 'gh');
    assert.equal(options.env.GH_REPO, undefined);
    assert.equal(options.env.GH_PROMPT_DISABLED, '1');
    return 'Current/Atlas';
  };
  assert.equal(currentRepository(execute('origin', '')), 'Current/Atlas');
  for (const args of [['origin\nupstream', ''], ['', ''], ['origin', 'Different/Parent'], ['origin', null]]) {
    assert.throws(() => currentRepository(execute(...args)), /unique GitHub checkout/);
  }
});

test('issue helpers target this checkout, honor an explicit override and reject ambiguous input', () => {
  const lookup = () => 'Current/Atlas';
  assert.equal(issueTarget([], { env: { GH_REPO: 'Unrelated/Default' }, lookup }).resolve(), 'Current/Atlas');
  assert.equal(issueTarget([], { env: { GITHUB_REPO: '' }, lookup }).resolve(), 'Current/Atlas');
  assert.equal(issueTarget([], { env: { GITHUB_REPO: 'Explicit/Target' }, lookup }).resolve(), 'Explicit/Target');
  const requested = issueTarget(['bug', '--repo', 'Other/Repo', 'Keep public links', '--show-target'], {
    env: { GITHUB_REPO: 'Old/Checkout' }, lookup,
  });
  assert.equal(requested.resolve(), 'Other/Repo');
  assert.equal(requested.show, true);
  assert.deepEqual(requested.args, ['bug', 'Keep public links']);
  for (const args of [['--repo'], ['--repo='], ['--repo', 'a/..'], ['--repo', 'https://github.com/a/b'],
    ['--repo', 'a/b/c'], ['--repo', 'a/b', '--repo', 'c/d']]) {
    assert.throws(() => issueTarget(args, { lookup, env: {} }).resolve());
  }
  assert.throws(() => issueTarget([], { lookup: () => '', env: {} }).resolve());
  for (const file of ['github-issue', 'github-init-issues', 'verify-github-issue']) {
    const source = readFileSync(`tools/${file}.mjs`, 'utf8');
    assert.match(source, /if \(target\.show\)/);
    assert.match(source, /const repo = target\.resolve\(\)/);
    assert.doesNotMatch(source, /loadEnvFile|GovFrame|remote\.origin\.url/);
  }
});

test('one owning issue and real commands replace obsolete setup instructions', () => {
  const directory = '.github/ISSUE_TEMPLATE/';
  for (const file of ['0-spec.md', 'bug_report.md', 'maintenance.md', 'research.md', 'sentinel.md',
    'config.yml', '../pull_request_template.md']) {
    const text = readFileSync(directory + file, 'utf8');
    assert.doesNotMatch(text, /docs\/Plan\.md|\/REPO\/discussions|npm run (?:preflight|feature:new|verify\b(?!:))/);
    for (const [, script] of text.matchAll(/npm run ([\w:-]+)/g)) assert.ok(packageJson.scripts[script], file + ' ' + script);
  }
  assert.equal(parse(readFileSync(directory + 'config.yml', 'utf8')).blank_issues_enabled, false);
  for (const kind of ['claim-ownership', 'correct-metadata', 'report-broken-link', 'report-outdated-resource', 'request-removal', 'submit-resource']) {
    assert.ok(parse(readFileSync(directory + kind + '.yml', 'utf8')).body.length);
  }
  assert.match(readFileSync('.github/pull_request_template.md', 'utf8'), /User-facing changes only/);
});

test('duplicate evidence, configuration and retired project generators stay out of active use', () => {
  for (const path of retiredSetup) {
    assert.equal(existsSync(path), false, path);
    assert.ok(!Object.values(packageJson.scripts).some(script => script.includes(path)), path);
  }
});

test('the entry stylesheet budget runs against the restored site, with no missing-output skip', () => {
  const workflow = parse(readFileSync('.github/workflows/ci.yml', 'utf8'));
  const steps = workflow.jobs.contracts.steps;
  const download = steps.findIndex(step => step.with?.name === 'site-build');
  assert.ok(download >= 0 && steps.findIndex(step => step.run === 'npm run verify:contracts') > download);
  assert.match(packageJson.scripts['verify:contracts'], /node --test tests\/route-style-build\.test\.mjs/);
  const check = readFileSync('tests/route-style-build.test.mjs', 'utf8');
  assert.match(check, /ENTRY_CSS_BUDGET_BYTES = 410_000/);
  assert.doesNotMatch(check, /skip:/);
});

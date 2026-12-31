import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, statfsSync, existsSync, realpathSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveCommitSha } from './wait-for-checks.mjs';
import { requireValidationLocation, isHostedRunner, isHostedRunnerContainer, LOCAL_LIMITS } from './validation-location.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function measureOutput(path, limit = 10_000, { temporaryChildren = false, readDirectory = readdirSync } = {}) {
  let bytes = 0;
  let entries = 0;
  const visit = (current) => {
    let stat;
    try { stat = lstatSync(current); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    if (++entries > limit || stat.isSymbolicLink()) throw new Error('Output inventory limit or link encountered.');
    if (stat.isDirectory()) {
      let names;
      try { names = readDirectory(current); }
      catch (error) {
        const child = relative(path, current);
        if (!temporaryChildren || !child || child.startsWith('..') || isAbsolute(child) || error.code !== 'ENOENT') throw error;
        // Browser teardown can remove a child between lstat and readdir.
        // Confirm that exact child vanished while the declared root remains.
        try { lstatSync(current); }
        catch (missing) {
          const parent = lstatSync(path);
          if (missing.code === 'ENOENT' && parent.isDirectory() && !parent.isSymbolicLink()) return;
        }
        throw error;
      }
      for (const name of names) visit(join(current, name));
    } else bytes += stat.size;
  };
  visit(path);
  return bytes;
}

/** The incremental producer writes only these existing output owners. */
export function incrementalOutputPaths(checkout, temporary) {
  const scope = relative(checkout, temporary);
  if (!scope || scope.startsWith('..') || isAbsolute(scope)) throw new Error('Temporary output must stay inside checkout.');
  const paths = [join(checkout, 'dist'), join(checkout, 'data/generated'), temporary];
  for (const output of paths) {
    for (let parent = output; parent; parent = dirname(parent)) {
      try { if (lstatSync(parent).isSymbolicLink()) throw new Error('Output path contains a link.'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (parent === dirname(parent)) break;
    }
  }
  return paths;
}

/** Existing generate:data canonical owners; source inputs remain immutable. */
export const GENERATION_CANONICAL_OUTPUTS = [
  'data/fedramp-2026-catalog.json', 'data/commons-resource-dataset.json',
  'data/source-registry.json', 'data/artifact-hydration-manifest.json',
  'data/nist-iot-cybersecurity.json', 'data/requirements-800-171.json',
  'data/requirements-800-172.json', 'data/organizations.json',
  'data/profiles/profile-registry.json', 'data/profiles/source-adapter-registry.json',
  'data/profiles/source-truth-migration-manifest.json', 'data/source-coverage-manifest.json',
];

export function generationOutputPaths(checkout, temporary) {
  return [...incrementalOutputPaths(checkout, temporary).filter(path => path !== join(checkout, 'dist')),
    ...GENERATION_CANONICAL_OUTPUTS.map(path => join(checkout, path))];
}

export function sourceInputIdentity(checkout, outputs) {
  const files = execFileSync('git', ['-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: checkout, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).split('\0').filter(Boolean);
  const hash = createHash('sha256');
  for (const name of [...new Set(files)].sort()) {
    const full = resolve(checkout, name);
    if (outputs.some(output => full === output || (!relative(output, full).startsWith('..') && !isAbsolute(relative(output, full))))) continue;
    const stat = existsSync(full) ? lstatSync(full) : null;
    if (stat?.isSymbolicLink()) throw new Error('Source input contains an unapproved link.');
    hash.update(name).update('\0').update(stat ? readFileSync(full) : 'missing').update('\0');
  }
  return hash.digest('hex');
}

export function preparedSiteProof(checkout) {
  const site = join(checkout, 'dist/site'), entry = join(site, 'index.html');
  const release = JSON.parse(readFileSync(join(site, 'release.json'), 'utf8'));
  const head = resolveCommitSha('HEAD');
  if (release.commit_sha !== head) throw new Error('Prepared site does not match the current checkout head.');
  const paths = [];
  const visit = path => {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error('Prepared-site input contains a link.');
    if (stat.isDirectory()) for (const name of readdirSync(path)) visit(join(path, name));
    else paths.push(path);
  };
  for (const path of ['src', 'styles', 'public', 'vite.config.ts', 'package.json', 'package-lock.json', 'data/commons-resource-dataset.json']) if (existsSync(join(checkout, path))) visit(join(checkout, path));
  const hash = createHash('sha256'), builtAt = lstatSync(entry).mtimeMs;
  for (const full of paths.sort()) {
    const stat = lstatSync(full);
    if (stat.mtimeMs > builtAt) throw new Error('Prepared site is stale for '+relative(checkout,full)+'; use the monitored incremental build.');
    hash.update(relative(checkout,full)).update('\0').update(readFileSync(full));
  }
  return { head, sourceSha256: hash.digest('hex'), entrySha256: createHash('sha256').update(readFileSync(entry)).digest('hex') };
}

export function assertLocalExpansion(task, args = []) {
  if (task === 'test:e2e:run') {
    const hasGrep = args.at(-2) === '--grep';
    const files = hasGrep ? args.slice(0, -2) : args;
    const validGrep = !hasGrep || (typeof args.at(-1) === 'string' && args.at(-1).length > 0);
    if (files.length && validGrep && files.every(path =>
      /^tests\/e2e\/[\w-]+\.spec\.(?:mjs|ts)$/.test(path) &&
      existsSync(join(root, path)) && lstatSync(join(root, path)).isFile())) return;
  }
  if (!['build:data', 'build:site', 'build:site:incremental', 'generate:data'].includes(task)) {
    throw new Error('Local exception does not support this task expansion. Use GitHub-hosted validation.');
  }
}

export function assertRenderedCaseCount(actual, declared) {
  if (!Number.isSafeInteger(actual) || actual < 1 || !Number.isSafeInteger(declared) || actual > declared) {
    throw new Error('Rendered local proof must select real cases within its declared count.');
  }
}

export function assertCapacity(decision, free) {
  assertResourceMeasurements(decision, free);
  if (!Number.isSafeInteger(free) || free - decision.ExpectedOutputBytes < decision.ReserveBytes) {
    throw new Error('Actual pre-launch capacity violates the declared reserve.');
  }
}

function assertResourceMeasurements(decision, ...measurements) {
  if (!decision || [decision.ExpectedOutputBytes, decision.ExpectedTemporaryBytes, decision.ReserveBytes, ...measurements]
      .some(value => !Number.isSafeInteger(value) || value < 0)) throw new Error('Invalid measured resource capacity or growth.');
}

export function assertGrowth(decision, growth, initialFree, free) {
  assertResourceMeasurements(decision, growth, initialFree, free);
  if (growth > decision.ExpectedOutputBytes || free < decision.ReserveBytes ||
      initialFree - free > decision.ExpectedOutputBytes + decision.ExpectedTemporaryBytes) {
    throw new Error('Declared output, temporary demand or capacity limit exceeded.');
  }
}

export async function runLocalValidation(task, receiptPath, ...selectedArgs) {
const args = selectedArgs[0] === "--" ? selectedArgs.slice(1) : selectedArgs;
if (!task || !receiptPath || !process.env.npm_execpath) throw new Error('Use npm run local:heavy -- <task> <resource plan>.');
assertLocalExpansion(task, args);
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
const temporary = resolve(receipt.temporaryPath ?? '');
const temporaryScope = relative(root, temporary);
if (!temporaryScope || temporaryScope.startsWith('..') || isAbsolute(temporaryScope)) throw new Error('Temporary output must stay inside the monitored checkout.');
const env = { ...process.env, ATLAS_LOCAL_PREFLIGHT: resolve(receiptPath),
  ATLAS_LOCAL_MONITOR_PID: String(process.pid), npm_lifecycle_event: task,
  TEMP: temporary, TMP: temporary, TMPDIR: temporary, npm_config_cache: temporary };
requireValidationLocation({ env });
const output = resolve(receipt.outputPath);
// Refuse links in every ancestor, including a junction above the output.
for (const path of [output, temporary]) {
  for (let ancestor = path; ancestor; ancestor = dirname(ancestor)) {
    if (lstatSync(ancestor).isSymbolicLink()) throw new Error('Output path contains a link.');
    if (ancestor === dirname(ancestor)) break;
  }
}
const scope = relative(root, output);
if (scope !== '') throw new Error('Local exception must monitor the complete checkout.');
const incremental = task === 'build:site:incremental';
const generation = task === 'generate:data';
const scoped = incremental || generation;
const dependenciesUsed = ['vite', 'typescript', 'tsx', 'react', 'react-dom', ...(generation ? ['node-html-parser', 'ajv', 'ajv-formats'] : [])];
const browser = task === 'test:e2e:run';
const browserProof = browser ? preparedSiteProof(root) : null;
if (browser) {
  localDependencyVersions(root, ['@playwright/test']);
  env.PLAYWRIGHT_WORKERS = '1';
  const listing = execFileSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--config', 'playwright.e2e.config.mjs', ...args, '--list', '--reporter=line'], { cwd: root, env, encoding: 'utf8', timeout: 30000 });
  const count = /Total: (\d+) tests?/.exec(listing);
  assertRenderedCaseCount(count ? Number(count[1]) : NaN, receipt.checkCount);
  console.log(JSON.stringify({ preparedSite: browserProof, cases: Number(count[1]) }));
}
const monitored = generation ? generationOutputPaths(root, temporary) : incremental ? incrementalOutputPaths(root, temporary) : browser ? [join(root, 'test-results'), join(root, 'playwright-report'), temporary] : [output];
if (scoped) {
  // Reuse the real installed dependency tree; never traverse or write its junction.
  const dependencies = realpathSync(join(root, 'node_modules'));
  if (!lstatSync(dependencies).isDirectory()) throw new Error('Missing dependency installation.');
  localDependencyVersions(root, dependenciesUsed);
}
const measure = () => monitored.reduce((bytes, path) => bytes + (existsSync(path) ? measureOutput(path, scoped ? 32_768 : 10_000,
  { temporaryChildren: browser && path === temporary }) : 0), 0);
for (const path of monitored) {
  for (let parent = path; parent; parent = dirname(parent)) {
    try { if (lstatSync(parent).isSymbolicLink()) throw new Error('Output path contains a link.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (parent === dirname(parent)) break;
  }
}
const baseline = measure();
const inputsBefore = generation ? sourceInputIdentity(root, monitored) : null;
const dependencyBefore = scoped ? realpathSync(join(root, 'node_modules')) : null;
const decision = receipt.decision;
const initialVolume = statfsSync(output);
const initialFree = initialVolume.bavail * initialVolume.bsize;
assertCapacity(decision, initialFree);
const child = spawn(process.execPath, [process.env.npm_execpath, 'run', task, ...(browser ? ['--', ...args, '--workers=1'] : [])], {
  cwd: root, env, detached: process.platform !== 'win32', stdio: 'inherit',
});
let failure;
function stop(reason) {
  if (failure) return;
  failure = reason;
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10_000 });
  else process.kill(-child.pid, 'SIGKILL');
}
function inspect() {
  try {
    const growth = Math.max(0, measure() - baseline);
    const volume = statfsSync(output);
    const free = volume.bavail * volume.bsize;
    assertGrowth(decision, growth, initialFree, free);
  } catch (error) { stop(error.message); }
}
const interval = setInterval(inspect, 1000);
const timeout = setTimeout(() => stop('Declared runtime exceeded.'), receipt.expectedSeconds * 1000);
const cancel = () => stop('Validation cancelled.');
process.once('SIGINT', cancel);
process.once('SIGTERM', cancel);
try {
  const status = await new Promise((resolveExit, rejectExit) => {
    child.once('error', rejectExit);
    child.once('exit', resolveExit);
  });
  inspect();
  if (generation && sourceInputIdentity(root, monitored) !== inputsBefore) throw new Error('Generation changed an input outside its canonical output owners.');
  if (scoped && realpathSync(join(root, 'node_modules')) !== dependencyBefore) throw new Error('Dependency installation changed during validation.');
  if (scoped) localDependencyVersions(root, dependenciesUsed);
  if (browser && JSON.stringify(preparedSiteProof(root)) !== JSON.stringify(browserProof)) throw new Error('Prepared browser inputs changed during proof.');
  if (failure) throw new Error(failure);
  process.exitCode = status ?? 1;
} finally {
  clearInterval(interval); clearTimeout(timeout);
  process.removeListener('SIGINT', cancel); process.removeListener('SIGTERM', cancel);
}
}


/** Projected from verify-affected, never an authorization flag for another npm task. */
export function boundedLocalCommands(plan, scripts, {
  readSuite = file => existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : null,
} = {}) {
  if (plan.blocked) throw new Error('Unmapped affected plan; no local work started.');
  const commands=[], pending=[];
  const add=(id,args,budget=30)=>commands.push({id,args,budgetSeconds:Math.max(1,budget),workers:1});
  const batchFile = (id, base, file, budget, limit = Infinity) => {
    const text = readSuite(file);
    const ts = createRequire(join(root, 'package.json'))('typescript');
    const names = [];
    let calls = 0;
    const visit = node => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'test') {
        calls += 1;
        if (ts.isStringLiteralLike(node.arguments[0])) names.push(node.arguments[0].text);
      }
      ts.forEachChild(node, visit);
    };
    if (text !== null) visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false));
    if (calls <= limit) {
      add(id + ':' + file, [...base, file], budget);
      return;
    }
    if (names.length !== calls || new Set(names).size !== calls) {
      pending.push({ id: id + ':' + file, command: ['node', ...base, file], reason: 'cannot split dynamic test names' });
      return;
    }
    const escape = name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (let offset = 0; offset < names.length; offset += limit) {
      const group = names.slice(offset, offset + limit).map(escape);
      const pattern = group.length === 1 ? '^' + group[0] + '$' : '^(?:' + group.join('|') + ')$';
      add(id + ':' + file + ':' + offset, [...base, '--test-name-pattern', pattern, file], budget);
    }
  };
  const nodeTests=(id,args,budget)=>{
    if (args.some(arg => arg.startsWith('--') && !/^--test-concurrency=\d+$/.test(arg))) {
      pending.push({ id, command: ['node', '--test', ...args] });
      return;
    }
    const files=args.filter(arg=>!arg.startsWith('--')).map(file=>file.replace(/^\.\//,''));
    if(files.some(file=>!/^tests\/[\w./-]+\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)||file.includes('..')))throw new Error('Unscoped local test path.');
    for (const file of files) {
      if (['tests/route-style-build.test.mjs', 'tests/framework-data.test.mjs', 'tests/atlas-neighborhood.test.mjs', 'tests/commons-operator-ecosystem.test.mjs'].includes(file)) {
        // These require the built site, full corpus or a generator. Keep them pending for hosted proof.
        pending.push({ id: id + ':' + file, command: ['node', '--test', file] });
      } else {
        // These two expensive suites still need one named case at a time.
        const isolated = ['tests/federal-graph-contract.test.mjs', 'tests/pulse.test.mjs'].includes(file);
        batchFile(id, ['--test', '--test-concurrency=1'], file, budget, isolated ? 1 : Infinity);
      }
    }
  };
  const expand=(id,script,budget)=>{
    for(const clause of String(script||'').split(/\s*&&\s*/)){
      const parts=clause.trim().split(/\s+/);
      if(parts[0]==='node'&&parts[1]==='--test')nodeTests(id,parts.slice(2),budget);
      else if (parts[0] === 'tsx' && parts[1] === '--tsconfig' && parts[2] === 'tsconfig.app.json' && parts[3] === '--test'
        && parts.slice(4).length > 0
        && parts.slice(4).every(file => /^(?:\.\/)?tests\/graph\/[\w-]+\.test\.ts$/.test(file))) {
        for (const path of parts.slice(4)) {
          const file = path.replace(/^\.\//, '');
          batchFile(id, ['node_modules/tsx/dist/cli.mjs', '--tsconfig', 'tsconfig.app.json', '--import', './tests/helpers/register-ssr-css.mjs', '--test', '--test-concurrency=1'], file, budget);
        }
      }
      else if (clause.trim() === 'npm run test:style' && scripts['test:style'] === 'node ./tools/test-vale-style.mjs') {
        add('style-fixtures', ['tools/test-vale-style.mjs'], 30);
      }
      else if(parts.length===2&&parts[0]==='node'&&['tools/check-action-pins.mjs','tools/experience-guardian.mjs'].includes(parts[1]))add(id+':'+parts[1],[parts[1]],budget);
      else pending.push({id: id+':'+clause.trim(), command: parts});
    }
  };
  // Both inexpensive #568 misses are part of the normal local path, not a special remembered exception.
  expand('ci-contracts',scripts['test:ci-contracts'],30);
  add('repository-hygiene', ['tools/hygiene-check.mjs'], 10);
  if (plan.paths.some(path => ['scripts/build-framework-data.mjs', 'scripts/verify-source-truth.mjs', 'src/shared/record-presentation.mjs'].includes(path))) {
    add('generated-source-truth', ['scripts/verify-source-truth.mjs'], 30);
  }
  if(plan.changeMap.stylesChanged||plan.changeMap.codeChanged)add('orbital-style-contract',['node_modules/tsx/dist/cli.mjs','--tsconfig','tsconfig.app.json','--test','--test-concurrency=1','tests/graph/areaVisualLanguage.test.ts']);
  // Keep deleted inputs fingerprinted. Only existing source is linted and parsed.
  const files = plan.paths.filter(file => /\.[cm]?[jt]sx?$/.test(file) &&
    !file.endsWith('.d.ts') && existsSync(join(root, file)));
  if(files.length){
    add('affected-eslint',['node_modules/eslint/bin/eslint.js',...files]);
    add('affected-types',['tools/run-local-validation.mjs','--semantic',...files],LOCAL_LIMITS.seconds);
  }
  for(const step of plan.steps){
    if (!Number.isSafeInteger(step.budgetSeconds) || step.budgetSeconds < 1 ||
        !Number.isSafeInteger(step.expectedTests) || step.expectedTests < 0) throw new Error('Invalid iteration estimate.');
    const [command,...args]=step.command;
    if(command==='node'&&args.join(' ')==='tools/run-local-validation.mjs --canonical-normalizers')commands.unshift({id:step.id,args,budgetSeconds:60,workers:1});
    else if(command==='node'&&args[0]==='--test')nodeTests(step.id,args.slice(1),step.budgetSeconds);
    else if(command==='npm'&&args[0]==='run'&&args[1]==='test:affected:graph'&&args[2]==='--'&&args.length>3){
      const tests=args.slice(3);
      for(const file of tests){
        if(!/^tests\/[\w./-]+\.test\.[cm]?[jt]sx?$/.test(file)||file.includes('..'))throw new Error('Unscoped component test.');
        const base = ['node_modules/tsx/dist/cli.mjs','--tsconfig','tsconfig.app.json','--import','./tests/helpers/register-ssr-css.mjs','--test','--test-concurrency=1'];
        batchFile(step.id, base, file, step.budgetSeconds);
      }
    }else if(command==='npm'&&args[0]==='run'&&args.length!==2)pending.push(step);
    else if(command==='npm'&&args[0]==='run'&&args[1]==='test:ci-contracts'){/* Already split above. */}
    else if(command==='npm'&&args[0]==='run'&&args[1].startsWith('lint:')){/* Replaced by exact changed-file lint above. */}
    else if(command==='npm'&&args[0]==='run'&&/^test:/.test(args[1])&&!args[1].startsWith('test:e2e'))expand(step.id,scripts[args[1]],step.budgetSeconds);
    else pending.push(step);
  }
  const byCommand = new Map();
  for (const step of commands) {
    const key = JSON.stringify(step.args);
    const prior = byCommand.get(key);
    byCommand.set(key, prior ? { ...prior, budgetSeconds: Math.max(prior.budgetSeconds, step.budgetSeconds) } : step);
  }
  const unique = [...byCommand.values()];
  return {commands:unique,pending};
}

export function localDependencyVersions(checkout, names) {
  const lock=JSON.parse(readFileSync(join(checkout,'package-lock.json'),'utf8'));
  const require=createRequire(join(checkout,'package.json'));
  return [...new Set(names)].map(name=>{
    let path;
    try{path=resolve(checkout) === root ? fileURLToPath(import.meta.resolve(name+'/package.json')) : require.resolve(name+'/package.json');}catch{path=require.resolve(name);while(dirname(path)!==path){path=dirname(path);if(existsSync(join(path,'package.json')))break;}path=join(path,'package.json');}
    const actual=JSON.parse(readFileSync(path,'utf8'));
    const expected=lock.packages['node_modules/'+name]?.version;
    if(actual.name!==name||!expected||actual.version!==expected)throw new Error(`Installed ${name} is ${actual.version}; lock requires ${expected||'an admitted dependency'}. Reuse exact dependencies; no installation was attempted.`);
    return {name,version:actual.version};
  });
}

// Exact cheap canonical owners, not the graph/corpus generation pipeline.
export const CANONICAL_NORMALIZER_INPUTS = [
  'tools/normalizers/nist-publication-reconciliation.mjs', 'data/curated/nist-final-publications.json',
  'scripts/lib/catalog-refresh-profiles.mjs', 'data/controls-800-53.json', 'data/ssdf.json', 'data/csf-subcategories.json', 'data/nist-800-53b-profile-manifest.json', 'data/800-53b-baselines.json',
  'scripts/build-fedramp-2026-catalog.mjs', 'scripts/migrate-source-truth-profiles.mjs',
  'scripts/lib/resource-profiles.mjs', 'data/commons-candidate-manifest.json',
  'scripts/lib/write-json-atomically.mjs', 'scripts/lib/publisher-inventory.mjs', 'scripts/lib/source-url-policy.mjs', 'src/shared/entity-profiles.mjs',
  'data/fedramp-2026-rules.json', 'data/fedramp-2026-catalog.json', 'data/curated/fedramp-transition-mappings.json', 'data/commons-resource-dataset.json',
  'data/source-review-manifest.json',
  'data/source-registry.json', 'data/artifact-hydration-manifest.json', 'data/profiles/profile-registry.json', 'data/profiles/source-adapter-registry.json',
  'data/organizations.json', 'data/attack-techniques-enterprise.json', 'data/attack-techniques-ics.json',
  'data/d3fend-countermeasures.json', 'maps/attack-to-d3fend.json', 'data/nist-iot-cybersecurity.json',
  'data/requirements-800-171.json', 'data/requirements-800-172.json',
  'data/curated/reference-catalogs/csf-transition.json', 'data/curated/cui-regulation-context.json', 'data/curated/nist-800-53-withdrawals.json',
];

export function verifyCanonicalNormalizers(checkout = root, { sandboxParent = tmpdir(), keepSandbox = false, beforeRun, readStaged = false } = {}) {
  const sandbox = mkdtempSync(join(sandboxParent, 'atlas-canonical-'));
  const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
  try {
    let copiedBytes = 0;
    for (const path of CANONICAL_NORMALIZER_INPUTS) {
      const source = join(checkout, path), stat = lstatSync(source);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 32 * 1024 * 1024) throw new Error('Canonical normalizer input scope or 32 MiB bound exceeded.');
      const bytes = readStaged ? execFileSync('git', ['show', ':'+path], { cwd: checkout, maxBuffer: 32 * 1024 * 1024 }) : readFileSync(source);
      if (!stat.isFile() || stat.isSymbolicLink() || (copiedBytes += bytes.length) > 32 * 1024 * 1024)
        throw new Error('Canonical normalizer input scope or 32 MiB bound exceeded.');
      mkdirSync(dirname(join(sandbox, path)), { recursive: true });
      writeFileSync(join(sandbox, path), bytes);
    }
    beforeRun?.(sandbox);
    const inputs = CANONICAL_NORMALIZER_INPUTS.filter(path => path.endsWith('.json'));
    const snapshot = () => Object.fromEntries(inputs.map(path => [path, hash(join(sandbox, path))]));
    const before = snapshot();
    const run = () => {
      for (const script of ['scripts/build-fedramp-2026-catalog.mjs', 'scripts/migrate-source-truth-profiles.mjs']) {
        const result = spawnSync(process.execPath, [join(sandbox, script)], { cwd: sandbox, encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024 });
        if (result.error || result.status !== 0) throw new Error(`Canonical producer ${script} failed: ${result.error?.message || result.stderr}`);
      }
    };
    run();
    const first = snapshot();
    run();
    const second = snapshot();
    const unstable = inputs.filter(path => first[path] !== second[path]);
    const changed = inputs.filter(path => before[path] !== first[path]);
    if (unstable.length || changed.length) {
      const error = new Error(`Canonical normalizers ${unstable.length ? 'are not idempotent: '+unstable.join(', ') : 'changed committed projections: '+changed.join(', ')}`);
      error.changed = changed; error.unstable = unstable; error.sandbox = sandbox;
      throw error;
    }
    return { producers: 2, repeatStable: true, copiedBytes, outputs: second };
  } finally {
    const scope = relative(resolve(sandboxParent), sandbox);
    if (!keepSandbox && scope && !scope.startsWith('..') && !isAbsolute(scope)) rmSync(sandbox, { recursive: true, force: true });
  }
}

export function fingerprintProofInputs(checkout, paths) {
  return Object.fromEntries(paths.map(path => {
    const full = resolve(checkout, path), scope = relative(checkout, full);
    if (scope.startsWith('..') || isAbsolute(scope)) throw new Error('Proof input is outside checkout.');
    if (!existsSync(full)) return [path, { disposition: 'missing', sha256: createHash('sha256').update('missing\0'+path).digest('hex') }];
    if (lstatSync(full).isSymbolicLink() || !lstatSync(full).isFile()) throw new Error('Proof inputs must be regular checkout files.');
    return [path, { disposition: 'present', sha256: createHash('sha256').update(readFileSync(full)).digest('hex') }];
  }));
}

/** Forward only explicit file imports already loaded by the local parent. */
export function boundedDependencyImports(nodeOptions = '', hosted = false) {
  if (hosted) return [];
  const args = [], bindings = [];
  const remainder = nodeOptions.replace(/(?:^|\s)--import(?:=|\s+)(file:\/\/\/[^\s]+)/g, (_, url) => {
    const path = fileURLToPath(url);
    if (lstatSync(path).isSymbolicLink()) throw new Error('Dependency import contains an unapproved link.');
    args.push('--import', url);
    bindings.push({ url, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') });
    return ' ';
  }).replace(/(?:^|\s)--max-old-space-size=\d+/g, ' ').trim();
  if (remainder) throw new Error('Unsupported inherited Node option for bounded local proof.');
  return { args, bindings };
}

export async function runBoundedLocalProof(plan, options={}) {
  const checkout=options.root||root;
  const scripts=JSON.parse(readFileSync(join(checkout,'package.json'),'utf8')).scripts;
  const projection=boundedLocalCommands(plan,scripts);
  const paths=[...new Set([...plan.paths,'package.json','package-lock.json','tsconfig.json','tsconfig.app.json',...projection.commands.flatMap(step=>step.args.filter(arg=>arg.startsWith('tests/')))])];
  const hashInputs=()=>fingerprintProofInputs(checkout, paths);
  const inputs=hashInputs();
  const imports = boundedDependencyImports(process.env.NODE_OPTIONS || '', isHostedRunner() || isHostedRunnerContainer());
  const dependencyNames=['eslint','typescript','tsx'];
  const require = createRequire(join(checkout, 'package.json'));
  const ts = require('typescript');
  const testDependencies = files => {
    const names = [];
    for (const path of files) {
      const source = ts.createSourceFile(path, readFileSync(join(checkout, path), 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = node => {
        const specifier = (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) ? node.moduleSpecifier : null;
        if (specifier && ts.isStringLiteral(specifier)) {
          const name = specifier.text;
          if (!name.startsWith('.') && !name.startsWith('node:')) names.push(name.startsWith('@') ? name.split('/').slice(0,2).join('/') : name.split('/')[0]);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    return localDependencyVersions(checkout, names);
  };
  const dependencies=localDependencyVersions(checkout,dependencyNames);
  const results=[];
  for(const step of projection.commands){
    const tests = step.args.includes('--test') ? step.args.filter(path => /^tests\/.*\.(?:test|spec)\./.test(path)) : [];
    try { dependencies.push(...testDependencies(tests)); }
    catch (error) { results.push({ id: step.id, status: 'environment-mismatch', reason: error.message }); console.error(error.message); continue; }
    console.log('[local] '+step.id);
    const result=(options.execute||spawnSync)(process.execPath,[...(imports.args || []), ...step.args],{cwd:checkout,stdio:'inherit',shell:false,timeout:step.budgetSeconds*1000,env:{...process.env,NODE_OPTIONS:'--max-old-space-size=512'}});
    if(result.error||result.status!==0)throw new Error(`${step.id} failed${result.error?': '+result.error.message:' with exit '+result.status}`);
    results.push({id:step.id,status:'passed'});
  }
  if (JSON.stringify(boundedDependencyImports(process.env.NODE_OPTIONS || '', isHostedRunner() || isHostedRunnerContainer())) !== JSON.stringify(imports)) throw new Error('Verified dependency import changed during proof.');
  if(JSON.stringify(hashInputs())!==JSON.stringify(inputs))throw new Error('Proof inputs changed during execution; rerun the affected checks.');
  const proof={head:execFileSync('git',['rev-parse','HEAD'],{cwd:checkout,encoding:'utf8'}).trim(),inputs,dependencies,dependencyImports: imports.bindings || [],results,pendingHosted:projection.pending.map(step=>step.id)};
  console.log(JSON.stringify(proof,null,2));
  if (results.some(result => result.status !== 'passed')) process.exitCode = 2;
  console.log('Local proof does not replace required CI, security, fresh checkout, visual acceptance or release review.');
  return proof;
}

export function semanticInputBatches(files, size = 12) {
  if (!Number.isInteger(size) || size < 1 || size > 12) throw new Error('Invalid semantic batch size.');
  return Array.from({ length: Math.ceil(files.length / size) }, (_, index) => files.slice(index * size, (index + 1) * size));
}

export async function runLocalSemantic(files, { batchSize = 12 } = {}) {
  const require = createRequire(join(root, 'package.json'));
  const ts = require('typescript');
  const parseConfig = name => {
    const config = ts.readConfigFile(join(root, name), ts.sys.readFile);
    if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
    return ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  };
  const appConfig = parseConfig('tsconfig.app.json');
  const jsConfig = parseConfig('tsconfig.json');
  const pathKey = path => ts.sys.useCaseSensitiveFileNames ? resolve(path) : resolve(path).toLowerCase();
  const checkedJs = new Set(jsConfig.fileNames.map(pathKey));
  const paths = files.map(file => resolve(root, file));
  if (paths.some(path => {
    const child = relative(root, path);
    return isAbsolute(child) || /^\.\.(?:[\\/]|$)/.test(child);
  })) throw new Error('Unscoped semantic input.');
  const hasGlobalAugmentation = node => ts.isModuleDeclaration(node) && (node.flags & ts.NodeFlags.GlobalAugmentation)
    || Boolean(ts.forEachChild(node, hasGlobalAugmentation));
  const ambient = paths.filter(path => {
    const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, false);
    return !/\.[cm]js$/.test(path) && !ts.isExternalModule(source) || hasGlobalAugmentation(source);
  });
  const checkProject = (inputs, config) => {
    const app = config === appConfig;
    const globals = ambient.filter(path => inputs.includes(path));
    if (app) globals.push(join(root, 'src/vite-env.d.ts'));
    const failures = new Set();
    const format = { getCurrentDirectory: () => root, getCanonicalFileName: pathKey, getNewLine: () => '\n' };
    for (const batch of semanticInputBatches(inputs, batchSize)) {
      const program = ts.createProgram([...new Set([...globals, ...batch])], config.options);
      const sources = batch.map(path => {
        const source = program.getSourceFile(path);
        if (!source) throw new Error('Missing source ' + path);
        return source;
      });
      // A new import can bring a previously unchecked module under checkJs.
      // The full app imports generated publication data built in hosted CI.
      const diagnostics = app
        ? sources.flatMap(source => [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)])
        : [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
      for (const diagnostic of diagnostics) {
        failures.add(ts.formatDiagnosticsWithColorAndContext([diagnostic], format));
      }
    }
    return [...failures];
  };
  // Each compiler owns a bounded root set; imports and ambient declarations still resolve together.
  const jsPaths = paths.filter(path => checkedJs.has(pathKey(path)));
  const appPaths = paths.filter(path => !checkedJs.has(pathKey(path)));
  const failures = [
    ...checkProject(jsPaths, jsConfig),
    ...checkProject(appPaths, appConfig),
  ];
  if (failures.length) throw new Error(failures.join('\n'));
  console.log(`Semantic inputs checked: ${paths.length} in bounded programs (${jsPaths.length} with configured JavaScript checks).`);
  console.log('Affected semantic diagnostics: 0');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const work=process.argv[2]==='--canonical-normalizers'?Promise.resolve().then(()=>console.log(JSON.stringify(verifyCanonicalNormalizers(root,{readStaged:process.argv.includes('--staged')}),null,2))):process.argv[2]==='--semantic'?runLocalSemantic(process.argv.slice(3)):runLocalValidation(...process.argv.slice(2));
  work.catch(error => {
    console.error(error.message);
    process.exitCode = 2;
  });
}

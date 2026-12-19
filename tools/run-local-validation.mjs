import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, statfsSync, existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveCommitSha } from './wait-for-checks.mjs';
import { requireValidationLocation } from './validation-location.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function measureOutput(path, limit = 10_000) {
  let bytes = 0;
  let entries = 0;
  const visit = (current) => {
    let stat;
    try { stat = lstatSync(current); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    if (++entries > limit || stat.isSymbolicLink()) throw new Error('Output inventory limit or link encountered.');
    if (stat.isDirectory()) for (const name of readdirSync(current)) visit(join(current, name));
    else bytes += stat.size;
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
  if (task === 'test:e2e:run' && args.length >= 3 && args.length <= 4 &&
      args.at(-2) === '--grep' && args.at(-1).length > 0 && args.at(-1).length <= 512 &&
      args.slice(0, -2).every(path => /^tests\/e2e\/[\w-]+\.spec\.mjs$/.test(path))) return;
  if (!['build:data', 'build:site', 'build:site:incremental', 'generate:data'].includes(task)) {
    throw new Error('Local exception does not support this task expansion. Use GitHub-hosted validation.');
  }
}

export function assertCapacity(decision, free) {
  if (!Number.isSafeInteger(free) || free - decision.ExpectedOutputBytes < decision.ReserveBytes) {
    throw new Error('Actual pre-launch capacity violates the declared reserve.');
  }
}

export function assertGrowth(decision, growth, initialFree, free) {
  if (growth > decision.ExpectedOutputBytes || free < decision.ReserveBytes ||
      initialFree - free > decision.ExpectedOutputBytes + decision.ExpectedTemporaryBytes) {
    throw new Error('Declared output, temporary demand or capacity limit exceeded.');
  }
}

export async function runLocalValidation(task, receiptPath, ...selectedArgs) {
const args = selectedArgs[0] === "--" ? selectedArgs.slice(1) : selectedArgs;
if (!task || !receiptPath || !process.env.npm_execpath) throw new Error('Use npm run local:heavy -- <task> <approved receipt>.');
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
const browser = task === 'test:e2e:run';
const browserProof = browser ? preparedSiteProof(root) : null;
if (browser) {
  localDependencyVersions(root, ['@playwright/test']);
  env.PLAYWRIGHT_WORKERS = '1';
  const listing = execFileSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--config', 'playwright.e2e.config.mjs', ...args, '--list', '--reporter=line'], { cwd: root, env, encoding: 'utf8', timeout: 30000 });
  const count = /Total: (\d+) tests?/.exec(listing);
  if (!count || Number(count[1]) < 1 || Number(count[1]) > 10 || receipt.checkCount < Number(count[1])) throw new Error('Rendered local proof must select 1–10 real cases within its declared count.');
  console.log(JSON.stringify({ preparedSite: browserProof, cases: Number(count[1]) }));
}
const monitored = incremental ? incrementalOutputPaths(root, temporary) : browser ? [join(root, 'test-results'), join(root, 'playwright-report'), temporary] : [output];
if (incremental) {
  // Reuse the real installed dependency tree; never traverse or write its junction.
  const dependencies = realpathSync(join(root, 'node_modules'));
  if (!lstatSync(dependencies).isDirectory()) throw new Error('Missing dependency installation.');
  localDependencyVersions(root, ['vite', 'typescript', 'tsx', 'react', 'react-dom']);
}
const measure = () => monitored.reduce((bytes, path) => bytes + (existsSync(path) ? measureOutput(path, incremental ? 32_768 : 10_000) : 0), 0);
for (const path of monitored) {
  for (let parent = path; parent; parent = dirname(parent)) {
    try { if (lstatSync(parent).isSymbolicLink()) throw new Error('Output path contains a link.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (parent === dirname(parent)) break;
  }
}
const baseline = measure();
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
  if (browser && JSON.stringify(preparedSiteProof(root)) !== JSON.stringify(browserProof)) throw new Error('Prepared browser inputs changed during proof.');
  if (failure) throw new Error(failure);
  process.exitCode = status ?? 1;
} finally {
  clearInterval(interval); clearTimeout(timeout);
  process.removeListener('SIGINT', cancel); process.removeListener('SIGTERM', cancel);
}
}


/** Projected from verify-affected, never an authorization flag for another npm task. */
export function boundedLocalCommands(plan, scripts) {
  if (plan.blocked) throw new Error('Unmapped affected plan; no local work started.');
  const commands=[], pending=[];
  const add=(id,args,budget=30)=>commands.push({id,args,budgetSeconds:Math.min(120,Math.max(1,budget)),workers:1});
  const nodeTests=(id,args,budget)=>{
    const files=args.filter(arg=>!arg.startsWith('--')).map(file=>file.replace(/^\.\//,''));
    if(files.some(file=>!/^tests\/[\w./-]+\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)||file.includes('..')))throw new Error('Unscoped local test path.');
    for(const file of files)add(id+':'+file,['--test','--test-concurrency=1',file],budget);
  };
  const expand=(id,script,budget)=>{
    for(const clause of String(script||'').split(/\s*&&\s*/)){
      const parts=clause.trim().split(/\s+/);
      if(parts[0]==='node'&&parts[1]==='--test')nodeTests(id,parts.slice(2),budget);
      else if(parts.length===2&&parts[0]==='node'&&['tools/check-action-pins.mjs','tools/experience-guardian.mjs'].includes(parts[1]))add(id+':'+parts[1],[parts[1]],budget);
      else pending.push({id: id+':'+clause.trim(), command: parts});
    }
  };
  // Both inexpensive #568 misses are part of the normal local path, not a special remembered exception.
  expand('ci-contracts',scripts['test:ci-contracts'],30);
  if(plan.changeMap.stylesChanged||plan.changeMap.codeChanged)add('orbital-style-contract',['node_modules/tsx/dist/cli.mjs','--tsconfig','tsconfig.app.json','--test','--test-concurrency=1','tests/graph/areaVisualLanguage.test.ts']);
  const files=plan.paths.filter(file=>/\.[cm]?[jt]sx?$/.test(file)&&!file.endsWith('.d.ts'));
  if(files.length){
    add('affected-eslint',['node_modules/eslint/bin/eslint.js',...files]);
    add('affected-types',['tools/run-local-validation.mjs','--semantic',...files],120);
  }
  for(const step of plan.steps){
    if(step.budgetSeconds>120||step.expectedTests>50)throw new Error('Affected step exceeds existing iteration limits.');
    const [command,...args]=step.command;
    if(command==='node'&&args[0]==='--test')nodeTests(step.id,args.slice(1),step.budgetSeconds);
    else if(command==='npm'&&args[0]==='run'&&args[1]==='test:affected:graph'){
      const tests=args.slice(3);
      for(const file of tests){
        if(!/^tests\/[\w./-]+\.test\.[cm]?[jt]sx?$/.test(file)||file.includes('..'))throw new Error('Unscoped component test.');
        add(step.id+':'+file,['node_modules/tsx/dist/cli.mjs','--tsconfig','tsconfig.app.json','--import','./tests/helpers/register-ssr-css.mjs','--test','--test-concurrency=1',file],step.budgetSeconds);
      }
    }else if(command==='npm'&&args[0]==='run'&&args[1]==='test:ci-contracts'){/* Already split above. */}
    else if(command==='npm'&&args[0]==='run'&&args[1].startsWith('lint:')){/* Replaced by exact changed-file lint above. */}
    else if(command==='npm'&&args[0]==='run'&&/^test:/.test(args[1])&&!args[1].startsWith('test:e2e'))expand(step.id,scripts[args[1]],step.budgetSeconds);
    else pending.push(step);
  }
  const unique=[...new Map(commands.map(step=>[JSON.stringify(step.args),step])).values()];
  return {commands:unique,pending};
}

export function localDependencyVersions(checkout, names) {
  const lock=JSON.parse(readFileSync(join(checkout,'package-lock.json'),'utf8'));
  const require=createRequire(join(checkout,'package.json'));
  return [...new Set(names)].map(name=>{
    let path;
    try{path=require.resolve(name+'/package.json');}catch{path=require.resolve(name);while(dirname(path)!==path){path=dirname(path);if(existsSync(join(path,'package.json')))break;}path=join(path,'package.json');}
    const actual=JSON.parse(readFileSync(path,'utf8'));
    const expected=lock.packages['node_modules/'+name]?.version;
    if(actual.name!==name||!expected||actual.version!==expected)throw new Error(`Installed ${name} is ${actual.version}; lock requires ${expected||'an admitted dependency'}. Reuse exact dependencies; no installation was attempted.`);
    return {name,version:actual.version};
  });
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

export async function runBoundedLocalProof(plan, options={}) {
  const checkout=options.root||root;
  const scripts=JSON.parse(readFileSync(join(checkout,'package.json'),'utf8')).scripts;
  const projection=boundedLocalCommands(plan,scripts);
  const paths=[...new Set([...plan.paths,'package.json','package-lock.json','tsconfig.json','tsconfig.app.json',...projection.commands.flatMap(step=>step.args.filter(arg=>arg.startsWith('tests/')))])];
  const hashInputs=()=>fingerprintProofInputs(checkout, paths);
  const inputs=hashInputs();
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
    const result=(options.execute||spawnSync)(process.execPath,step.args,{cwd:checkout,stdio:'inherit',shell:false,timeout:step.budgetSeconds*1000,env:{...process.env,NODE_OPTIONS:'--max-old-space-size=512'}});
    if(result.error||result.status!==0)throw new Error(`${step.id} failed${result.error?': '+result.error.message:' with exit '+result.status}`);
    results.push({id:step.id,status:'passed'});
  }
  if(JSON.stringify(hashInputs())!==JSON.stringify(inputs))throw new Error('Proof inputs changed during execution; rerun the affected checks.');
  const proof={head:execFileSync('git',['rev-parse','HEAD'],{cwd:checkout,encoding:'utf8'}).trim(),inputs,dependencies,results,pendingHosted:projection.pending.map(step=>step.id)};
  console.log(JSON.stringify(proof,null,2));
  if (results.some(result => result.status !== 'passed')) process.exitCode = 2;
  console.log('Local proof does not replace required CI, security, fresh checkout, visual acceptance or release review.');
  return proof;
}

export async function runLocalSemantic(files) {
  const require=createRequire(join(root,'package.json')),ts=require('typescript');
  const config=ts.readConfigFile(join(root,'tsconfig.app.json'),ts.sys.readFile);
  const parsed=ts.parseJsonConfigFileContent(config.config,ts.sys,root);
  const paths=files.map(file=>resolve(root,file));
  if(paths.some(path=>relative(root,path).startsWith('..')))throw new Error('Unscoped semantic input.');
  const program=ts.createProgram([...paths,join(root,'src/vite-env.d.ts')],parsed.options);
  const diagnostics=paths.flatMap(path=>{const source=program.getSourceFile(path);return source?[...program.getSyntacticDiagnostics(source),...program.getSemanticDiagnostics(source)]:[{category:1,code:0,messageText:'Missing source '+path}];});
  if(diagnostics.length)throw new Error(ts.formatDiagnosticsWithColorAndContext(diagnostics,{getCurrentDirectory:()=>root,getCanonicalFileName:path=>path,getNewLine:()=> '\n'}));
  console.log('Affected semantic diagnostics: 0');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const work=process.argv[2]==='--semantic'?runLocalSemantic(process.argv.slice(3)):runLocalValidation(...process.argv.slice(2));
  work.catch(error => {
    console.error(error.message);
    process.exitCode = 2;
  });
}

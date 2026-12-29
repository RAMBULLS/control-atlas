import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import ts from 'typescript';
import { assertRefreshPaths } from './automerge-source-refresh.mjs';
import { classifyNameStatus } from './classify-change-scope.mjs';

const gates = {
  automationChanged: 'automation', contentChanged: 'content', unitRequired: 'unit',
  buildRequired: 'build', browserRequired: 'browser', accessibilityRequired: 'accessibility',
  lighthouseRequired: 'lighthouse', dataRequired: 'generated', workflowLintRequired: 'workflow-lint',
};
export function verifyGateEvidence(map, results, candidate) {
  if (!candidate || map.candidateSha !== candidate) throw new Error('Stale or missing candidate evidence');
  const required = new Set(['changes', 'prepush']);
  if (map.buildRequired || map.unitRequired || map.dataRequired) required.add('generated');
  if (map.buildRequired || map.unitRequired) required.add('automation');
  for (const [flag, job] of Object.entries(gates)) {
    if (typeof map[flag] !== 'boolean') throw new Error(`Missing change-map field ${flag}`);
    if (map[flag]) required.add(job);
  }
  if (map.evidenceOnly) required.add('evidence');
  if ((map.buildRequired || map.unitRequired) && !map.evidenceOnly && !map.automationOnly) required.add('fast');
  if (map.buildRequired) { required.add('contracts'); required.add('windows-process'); }
  if (map.browserRequired) required.add('visual');
  if (map.buildRequired) {
    const review = results.changes?.outputs?.ui_review_required;
    if (!['true', 'false'].includes(review)) throw new Error('Missing ui-review selection');
    if (review === 'true') required.add('ui-review');
  }
  if (map.buildRequired && process.env.GITHUB_EVENT_NAME === 'pull_request' && process.env.GITHUB_HEAD_REF === 'chore/rb-domain-t16-analytics') required.add('analytics-candidate');
  for (const job of required) {
    if (results[job]?.result !== 'success') throw new Error(`Missing successful evidence for selected gate ${job}`);
  }
  for (const [job, value] of Object.entries(results)) {
    if (['failure', 'cancelled'].includes(value.result)) throw new Error(`Contradictory failed evidence for ${job}`);
  }
  return [...required];
}

export function verifyCandidateMap(map, base, head, { root = process.cwd() } = {}) {
  if (!base || map.comparisonBase !== base || map.candidateSha !== head) throw new Error('Missing or stale change-map provenance');
  const diff = execFileSync('git', ['diff', '--name-status', '-z', `${base}..${head}`], { cwd: root, encoding: 'utf8' });
  const expected = classifyNameStatus(diff);
  for (const key of Object.keys(expected)) {
    if (JSON.stringify(map[key]) !== JSON.stringify(expected[key])) throw new Error(`Contradictory change map: ${key}`);
  }
}

// Use the parser pinned by the comparison base. No candidate module runs here.
const externalModule = /(?:sdk|client|analytics|posthog|sentry|firebase|supabase|axios|octokit|undici|node-fetch|make-fetch-happen|(?:^|:)(?:got|https?|http2|net|tls)$)/i;
const sourceKey = /^(?:endpoint|baseUrl|apiUrl|sourceUrl|sourceUri|sourcePath|origin|url|uri|host|headers|method|transport|provider|redirect|credentials|apiVersion)$/i;
const network = /^(?:fetch|strictConditionalFetch|createStrictConditionalFetch|request|WebSocket|XMLHttpRequest|EventSource|sendBeacon|got|axios|posthog|sentry|firebase|supabase|skyscanner|Image|URL|readFile|readFileSync|createReadStream|readJson|readCsv|openSync|importScripts)$/i;
const shellSource = /\b(?:curl|wget|Invoke-(?:WebRequest|RestMethod)|gh\s+api)\b|https?:\/\//i;

// Resolve lexical bindings in this blob only. Never load the candidate's
// imports, libraries or configuration, and never execute its modules.
function bindingKey(tree) {
  const options = { target: ts.ScriptTarget.Latest, allowJs: true, noResolve: true, noLib: true, types: [], noEmit: true };
  const host = {
    getSourceFile: name => name === tree.fileName ? tree : undefined,
    getDefaultLibFileName: () => '', getCurrentDirectory: () => '',
    getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n', fileExists: name => name === tree.fileName,
    readFile: () => undefined, writeFile: () => { throw new Error('Unexpected compiler output'); },
  };
  const checker = ts.createProgram([tree.fileName], options, host).getTypeChecker();
  return identifier => {
    if (ts.isShorthandPropertyAssignment(identifier.parent)) {
      return checker.getShorthandAssignmentValueSymbol(identifier.parent) ?? identifier.text;
    }
    return checker.getSymbolAtLocation(identifier) ?? identifier.text;
  };
}

function codeInputs(path, source) {
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  if (tree.parseDiagnostics.length) return [source];
  const keyOf = bindingKey(tree);
  const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
  const inputs = new Set(), bindings = new Map(), clients = new Set(), calls = new Map();
  const fetchFactories = new Set(), selectors = new Map();
  const print = node => printer.printNode(ts.EmitHint.Unspecified, node, tree);
  const receiver = expression => {
    let root = expression;
    while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)
      || ts.isParenthesizedExpression(root) || ts.isNonNullExpression(root)
      || ts.isAsExpression(root) || ts.isTypeAssertionExpression(root)) root = root.expression;
    return ts.isIdentifier(root) ? root : undefined;
  };
  const walk = (node, fn) => {
    fn(node);
    ts.forEachChild(node, child => { walk(child, fn); });
  };
  const bind = (identifier, node) => {
    const name = keyOf(identifier);
    if (!bindings.has(name)) bindings.set(name, []);
    bindings.get(name).push(node);
  };
  const bindPattern = (name, node) => {
    if (ts.isIdentifier(name)) bind(name, node);
    else if (ts.isBindingPattern(name)) {
      for (const item of name.elements) if (ts.isBindingElement(item)) bindPattern(item.name, item);
    }
  };
  walk(tree, node => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee)) {
        const key = keyOf(callee);
        if (!calls.has(key)) calls.set(key, []);
        calls.get(key).push(node);
      } else if (ts.isPropertyAccessExpression(callee) && /^(?:set|append|delete|add)$/.test(callee.name.text)) {
        const target = receiver(callee.expression);
        if (target) bind(target, node);
      }
    }
    if (ts.isImportDeclaration(node) && node.importClause) {
      const register = (name, original = name.text) => {
        bind(name, node);
        const key = keyOf(name);
        if (network.test(original) || network.test(name.text) || externalModule.test(node.moduleSpecifier.text)) clients.add(key);
        if (original === 'createStrictConditionalFetch') fetchFactories.add(key);
      };
      if (node.importClause.name) register(node.importClause.name);
      const imported = node.importClause.namedBindings;
      if (imported && ts.isNamespaceImport(imported)) register(imported.name);
      if (imported && ts.isNamedImports(imported)) {
        for (const item of imported.elements) register(item.name, (item.propertyName ?? item.name).text);
      }
    }
    if (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isParameter(node)) {
      if (node.name) bindPattern(node.name, node);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const target = receiver(node.left);
      if (target) bind(target, node);
    }
  });
  // The shared factory returns a fetch function. Its callers can use any
  // local name, including when the factory itself was imported with an alias.
  for (const [name, definitions] of bindings) {
    for (const declaration of definitions) {
      if (!ts.isVariableDeclaration(declaration) || !declaration.initializer || !ts.isCallExpression(declaration.initializer)) continue;
      const callee = declaration.initializer.expression;
      const factory = ts.isPropertyAccessExpression(callee) ? callee.name : callee;
      if (ts.isIdentifier(factory) && (factory.text === 'createStrictConditionalFetch' || fetchFactories.has(keyOf(factory)))) clients.add(name);
    }
  }
  walk(tree, node => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const call = node.expression.getText(tree);
      const parts = call.split(/[.[]/);
      const target = receiver(node.expression);
      if (parts.some(name => network.test(name)) || (target && clients.has(keyOf(target))) ||
          /^(?:https?|http2|client|sdk|api|page|browser|octokit)\b/i.test(call) ||
          (['import', 'require'].includes(call) && externalModule.test(node.arguments?.[0]?.text || ''))) inputs.add(node);
    }
    if (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) {
      if (node.name && /^(?:endpoint|baseUrl|apiUrl|sourceUrl|sourceUri|sourcePath)$/i.test(node.name.text || '')) {
        inputs.add(node.initializer || node);
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        /(?:^|\.)(?:src|href|endpoint|baseUrl|apiUrl|url|method|headers)$/.test(node.left.getText(tree))) inputs.add(node);
    if (ts.isImportDeclaration(node) && externalModule.test(node.moduleSpecifier.text)) inputs.add(node);
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        /^(script|iframe)$/i.test(node.tagName.getText(tree))) inputs.add(node);
  });
  // Follow referenced declarations transitively, including split URL construction,
  // SDK options and later assignments. The Set bounds recursion on cyclic bindings.
  for (const input of inputs) {
    walk(input, item => {
      if (!ts.isIdentifier(item) || (ts.isPropertyAccessExpression(item.parent) && item.parent.name === item)) return;
      if (ts.isPropertyAssignment(item.parent) && item.parent.name === item) return;
      for (let definition of bindings.get(keyOf(item)) || []) {
        // A destructuring binding can change the destination while the object
        // itself stays identical. Follow only this branch and its defaults.
        while (ts.isBindingElement(definition)) {
          const pattern = definition.parent;
          const property = definition.propertyName ?? definition.name;
          if (ts.isArrayBindingPattern(pattern)) {
            selectors.set(definition, [definition.dotDotDotToken ? 'slice' : 'index', pattern.elements.indexOf(definition)]);
          } else if (definition.dotDotDotToken) {
            const excluded = pattern.elements.filter(part => part !== definition).map(part => part.propertyName ?? part.name);
            selectors.set(definition, ['rest', ...excluded.map(print)]);
            for (const key of excluded) if (ts.isComputedPropertyName(key)) inputs.add(key.expression);
          } else {
            selectors.set(definition, ['property', print(property)]);
            if (ts.isComputedPropertyName(property)) inputs.add(property.expression);
          }
          if (definition.initializer) inputs.add(definition.initializer);
          definition = pattern.parent;
        }
        if (ts.isParameter(definition)) {
          // Follow only arguments actually used at the boundary, including in arrow helpers.
          const fn = definition.parent;
          const name = fn.name ?? (ts.isVariableDeclaration(fn.parent) ? fn.parent.name : undefined);
          const index = fn.parameters.indexOf(definition);
          for (const call of (name && ts.isIdentifier(name) && calls.get(keyOf(name))) || []) {
            const argument = call.arguments[index];
            if (argument) inputs.add(argument);
          }
          if (definition.initializer) inputs.add(definition.initializer);
        } else if (ts.isVariableDeclaration(definition) && ts.isVariableDeclarationList(definition.parent)
            && (ts.isForOfStatement(definition.parent.parent) || ts.isForInStatement(definition.parent.parent))) {
          inputs.add(definition.parent.parent.expression);
        } else if (ts.isVariableDeclaration(definition) && definition.initializer) {
          inputs.add(definition.initializer);
        } else inputs.add(definition);
      }
    });
  }
  return [...[...inputs].map(print), ...selectors.values()];
}

function boundaryInputs(path, source) {
  if (!source.trim()) return [];
  // Issue forms collect answers. They cannot execute a retrieval method, and
  // a broken old form must remain repairable. Parse every current form in CI.
  if (path.startsWith('.github/ISSUE_TEMPLATE/')) return [];
  if (/\.[cm]?[jt]sx?$/i.test(path)) return codeInputs(path, source);
  if (path === 'package.json') {
    const { dependencies, devDependencies, optionalDependencies, overrides, scripts } = JSON.parse(source);
    const dependenciesUsed = Object.entries({ ...devDependencies, ...dependencies, ...optionalDependencies, ...overrides })
      .filter(([name, spec]) => externalModule.test(name) || shellSource.test(String(spec)));
    const commands = Object.entries(scripts || {}).filter(([, command]) => shellSource.test(command));
    return [...dependenciesUsed, ...commands].sort(([a], [b]) => a.localeCompare(b));
  }
  if (/\.(?:json|ya?ml)$/i.test(path)) {
    const inputs = [];
    const collect = (value, prefix) => {
      if (value && typeof value === 'object') {
        for (const [key, item] of Object.entries(value)) {
          const name = prefix + '/' + key;
          const isTransport = /^(?:timeout|timeoutMs|retry|retries|body|cache|mode|params|query)$/i.test(key) &&
            Object.keys(value).some(field => sourceKey.test(field));
          if (sourceKey.test(key) || isTransport) inputs.push([name, item]);
          else collect(item, name);
        }
      } else if (typeof value === 'string' && shellSource.test(value)) inputs.push([prefix, value]);
    };
    collect(path.endsWith('.json') ? JSON.parse(source) : parse(source, { maxAliasCount: 0 }), '');
    return inputs.sort(([left], [right]) => left.localeCompare(right));
  }
  if (/\.(?:html?|css|vue)$/i.test(path)) {
    return source.match(/<(?:script|iframe)\b[^>]*\bsrc\s*=[^>]*>|@import\s+[^;]+|url\s*\(\s*['"]?https?[^)]+\)/gi) || [];
  }
  return source.split(/\r?\n/).filter(line => !/^\s*#/.test(line) &&
    (shellSource.test(line) || /\b(?:endpoint|apiUrl|baseUrl|requests\.|httpx\.|urlopen|fetch)\b/i.test(line)));
}

export function methodChanged(path, before, after) {
  return JSON.stringify(boundaryInputs(path, before)) !== JSON.stringify(boundaryInputs(path, after));
}

export function externalPaths(paths, sources = {}, ownedPaths = []) {
  const known = /^(?:scripts\/(?:fetch-|discover-|refresh-data|lib\/(?:ingestion|source-url|retry))|tools\/(?:importers|relationship-builders)\/)/;
  const executable = /^(?:(?:src|scripts|tools|config|public|\.github)\/.*\.(?:[cm]?[jt]sx?|json|ya?ml|toml|html?|vue|css)|(?:index\.html|package\.json))$/;
  const integration = /\b(?:fetch|WebSocket|XMLHttpRequest|EventSource|sendBeacon|got)\s*\(|\bhttps?\.(?:request|get)\s*\(|\bnew\s+Image\s*\(|\b(?:axios|posthog|sentry|firebase|supabase|skyscanner)\s*(?:\.|\()|(?:from\s*|import\s*\(|require\s*\()\s*['"][^'"]*(?:sdk|client|analytics|posthog|sentry|firebase|supabase)|\b(?:endpoint|baseUrl|apiUrl)\s*[:=]|<(?:script|iframe)\b[^>]*\bsrc\s*=|@import\s+(?:url\s*\(|['"]https?:)/i;
  return paths.filter(path => known.test(path) || ownedPaths.includes(path) ||
    (executable.test(path) && (integration.test(sources[path] || '') ||
      (/^(?:config\/|\.github\/)|config\.[^/]+$/.test(path) && /https?:\/\//.test(sources[path] || '')) || (path === 'package.json' && Boolean(sources[path])))));
}

export function verifyMethodComparison(paths, changes, record, sources = {}, ownedPaths = [], readEvidence) {
  const affected = externalPaths(paths, sources, ownedPaths);
  if (!affected.length) return;
  if (!record || record.version !== 1 || !Array.isArray(record.integrations)) throw new Error('Missing external method comparison');
  if (Object.keys(record).some(key => !['version', 'integrations'].includes(key)) || new Set(record.integrations.map(entry => entry.path)).size !== record.integrations.length) throw new Error('Unknown method fields or duplicate integration paths');
  for (const path of affected) {
    const entry = record.integrations.find(item => item.path === path);
    if (!entry || entry.diffSha256 !== changes[path]) throw new Error(`Missing or stale method comparison for ${path}`);
    if (!['HORN', 'Rivet', 'Bastion', 'Spark', 'Tally'].includes(entry.owner)) throw new Error(`Missing accountable integration owner for ${path}`);
    if (Object.keys(entry).some(key => !['path', 'owner', 'diffSha256', 'directRead', 'directCall', 'scriptedUi'].includes(key))) throw new Error('A method comparison cannot assert acceptance or add unknown fields');
    for (const method of ['directRead', 'directCall', 'scriptedUi']) {
      const option = entry[method];
      if (!option || !['selected', 'rejected', 'unavailable'].includes(option.result) ||
          !Array.isArray(option.evidence) || !option.evidence.length || Object.keys(option).some(key => !['result', 'evidence'].includes(key))) {
        throw new Error(`Missing method result and evidence for ${path}: ${method}`);
      }
      for (const proof of option.evidence) {
        if (!proof || !/^tests\/(?:fixtures\/|.*\.(?:test|spec)\.)/.test(proof.path || '') || proof.path.includes('..') || proof.path.includes('\\') ||
            Object.keys(proof).some(key => !['path', 'sha256'].includes(key)) || !/^[a-f0-9]{64}$/.test(proof.sha256 || '') || !readEvidence) throw new Error(`Missing fixture or test evidence for ${path}: ${method}`);
        const bytes = readEvidence(proof.path);
        if (!bytes.length || createHash('sha256').update(bytes).digest('hex') !== proof.sha256) throw new Error(`Stale method fixture evidence for ${path}: ${method}`);
      }
    }
    const selected = ['directRead', 'directCall', 'scriptedUi'].filter(method => entry[method].result === 'selected');
    if (selected.length !== 1) throw new Error(`Contradictory method selection for ${path}`);
  }
}

export function verifyNoSuppression(diff) {
  const additions = diff.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++'));
  const dangerous = /^\+\s*(?:(?:await\s+)?(?:test|it|describe)(?:\.describe)?\.(?:skip|only|fixme|todo)\s*\(|(?:xit|xdescribe)\s*\(|(?:skip|only)\s*:\s*true|continue-on-error\s*:\s*(?:true|['"]true['"]|\$\{\{\s*true\s*\}\})|if:\s*(?:false|\$\{\{\s*false\s*\}\}))/;
  if (additions.some(line => dangerous.test(line) || /^\+[^'"\n]*(?:\|\|\s*true|--test-(?:skip|only)|--grep-invert)/.test(line) || /^\+\s*(?:test|it)\([^\n]*\{\s*skip:\s*true/.test(line))) {
    throw new Error('New skipped tests or ignored workflow failures weaken verification');
  }
  for (const pattern of [/^[+-]\s*(?:test|it|describe)\s*\(/, /^[+-]\s*(?:assert\.|expect\()/]) {
    const count = sign => diff.split('\n').filter(line => line.startsWith(sign) && pattern.test(line)).length;
    if (count('-') > count('+')) throw new Error('Removed test or assertion coverage requires a replacement');
  }
}

export const STANDARD_CONDITION = "${{ github.event_name == 'push' || github.event_name == 'pull_request' || (github.event_name == 'workflow_dispatch' && inputs.task == 'standard') }}";
export const BASE_STEP = `base="$EVENT_BASE_SHA"
if [[ "$GITHUB_EVENT_NAME" == "workflow_dispatch" && -z "$base" ]]; then
  git fetch --no-tags --depth=1 origin main
  base="$(git rev-parse FETCH_HEAD)"
fi
if [[ -z "$base" || "$base" =~ ^0+$ ]]; then
  echo 'A comparison base is required.' >&2
  exit 1
fi
git fetch --no-tags --depth=1 origin "$base"
git diff --check "$base..$GITHUB_SHA"
echo "base=$base" >> "$GITHUB_OUTPUT"
`;
export const TRUSTED_STEP = `source="$BASE_SHA"
if ! git cat-file -e "$source:tools/verify-change-evidence.mjs" 2>/dev/null; then
  if [[ "$source" != "ae08cda802c6b55c8a7584d403a891bf170c142f" ]]; then
    echo 'Missing reviewed evidence tools in comparison base.' >&2
    exit 1
  fi
  source="$GITHUB_SHA"
  echo '::warning::Issue 531 bootstrap uses the independently reviewed candidate tools.'
  echo 'Issue 531 bootstrap: candidate evidence tools need independent review.' >> "$GITHUB_STEP_SUMMARY"
fi
mkdir -p .ci/trusted/tools
for tool in verify-change-evidence.mjs classify-change-scope.mjs automerge-source-refresh.mjs; do
  git show "$source:tools/$tool" > ".ci/trusted/tools/$tool"
done
git show "$BASE_SHA:package.json" > .ci/trusted/package.json
git show "$BASE_SHA:package-lock.json" > .ci/trusted/package-lock.json
`;
const normalize = value => String(value).replace(/\s+/g, ' ').trim();
export function verifyEnforcementWorkflow(workflow) {
  const document = parse(workflow, { maxAliasCount: 0 });
  const jobs = document.jobs;
  const fail = () => { throw new Error('Removed, skipped or overridden evidence enforcement'); };
  if (document.defaults || Object.keys(document.env || {}).some(key => !['NODE_VERSION', 'ATLAS_RUNNER_TOKEN', 'ATLAS_RUNNER_HEAD_SHA'].includes(key))) fail();
  for (const name of ['changes', 'required', 'checks']) {
    if (!jobs?.[name] || normalize(jobs[name].if) !== normalize(name === 'changes' ? STANDARD_CONDITION : '${{ always() && (' + STANDARD_CONDITION.slice(3, -2).trim() + ') }}')) fail();
    if (jobs[name]['continue-on-error'] !== undefined || jobs[name].env !== undefined || jobs[name].defaults !== undefined) fail();
  }
  if (jobs.changes.steps.length !== 9 || jobs.required.steps.length !== 8 || jobs.checks.steps.length !== 1) fail();
  const exact = (job, name, run, env) => {
    const steps = jobs[job].steps.filter(step => step.name === name);
    if (steps.length !== 1) fail();
    const step = steps[0];
    if (step.run !== run || step.if !== undefined || step['continue-on-error'] !== undefined ||
        JSON.stringify(step.env || {}) !== JSON.stringify(env) || step.uses !== undefined || step['working-directory'] !== undefined || (step.shell !== undefined && step.shell !== 'bash')) fail();
  };
  exact('changes', 'Validate changed integration evidence and verification integrity',
    'node .ci/trusted/tools/verify-change-evidence.mjs --base "$BASE_SHA" --head "$GITHUB_SHA"', { BASE_SHA: '${{ steps.base.outputs.base }}' });
  exact('required', 'Require actual evidence for every selected gate',
    'node .ci/trusted/tools/verify-change-evidence.mjs --results --map .ci/ci-change-map.json', { GATE_RESULTS: '${{ toJSON(needs) }}', BASE_SHA: '${{ steps.base.outputs.base }}' });
  exact('checks', 'Publish branch-protection compatibility status', 'test "$REQUIRED_RESULT" = success', { REQUIRED_RESULT: '${{ needs.required.result }}' });
  if (jobs.changes.outputs?.comparison_base !== '${{ steps.base.outputs.base }}' ||
      jobs.changes.outputs?.ui_review_required !== '${{ steps.review.outputs.ui_review_required }}' ||
      jobs.checks.needs !== 'required' || !Array.isArray(jobs.required.needs)) fail();
  for (const job of ['changes', 'prepush', 'evidence', 'contracts', 'windows-process', 'fast', 'visual',
    'analytics-candidate', 'ui-review', ...Object.values(gates)]) {
    if (!jobs[job] || !jobs.required.needs.includes(job)) fail();
  }
  for (const job of ['changes', 'required']) {
    exact(job, 'Fetch only the comparison base', BASE_STEP, { EVENT_BASE_SHA: job === 'changes' ? '${{ github.event.pull_request.base.sha || github.event.before }}' : '${{ needs.changes.outputs.comparison_base }}' });
    exact(job, 'Load reviewed evidence tools', TRUSTED_STEP, { BASE_SHA: '${{ steps.base.outputs.base }}' });
    const installs = jobs[job].steps.filter(step => step.run?.startsWith('npm ci'));
    if (installs.length !== 1 || installs[0].run !== 'npm ci --prefix .ci/trusted --ignore-scripts --omit=dev' || installs[0].if !== undefined || installs[0].env !== undefined) fail();
  }
  exact('changes', 'Classify changed scope once', 'node .ci/trusted/tools/classify-change-scope.mjs --base "$BASE_SHA" --head "$GITHUB_SHA" --json ci-change-map.json >> "$GITHUB_OUTPUT"\ncat ci-change-map.json\n', { BASE_SHA: '${{ steps.base.outputs.base }}' });
}

function argument(name) { return process.argv[process.argv.indexOf(name) + 1]; }

export function verifyChangedMethods(base, head, { root = process.cwd(), integrations = [] } = {}) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  verifyEnforcementWorkflow(git('show', `${head}:.github/workflows/ci.yml`));
  if (!base) {
    throw new Error('Missing comparison base for change evidence');
  }
  // Both sides of a rename are checked, including removal of an old integration boundary.
  const paths = git('diff', '--no-renames', '--name-only', '-z', `${base}..${head}`).split('\0').filter(Boolean);
  // Existing source-refresh admission owns data-only changes and their publisher proof.
  try { assertRefreshPaths(paths); return 'Source-data admission owns this change.'; } catch { /* Other changes use this gate. */ }
  const verification = paths.filter(path => path.startsWith('tests/') || path.startsWith('.github/workflows/') || /^(?:package\.json|playwright.*|eslint.*|.*\.config\.[cm]?[jt]s)$/.test(path));
  if (verification.length) verifyNoSuppression(git('diff', '--no-ext-diff', '--unified=0', `${base}..${head}`, '--', ...verification));
  const entries = git('diff', '--name-status', '--no-renames', '-z', `${base}..${head}`).split('\0');
  entries.pop();
  const affected = [];
  for (let i = 0; i < entries.length; i += 2) {
    const status = entries[i], path = entries[i + 1];
    if (!/^(?:[AMDT])$/.test(status) || !path) throw new Error('Unrecognised comparison entry');
    if (path === '.github/external-methods.json' || !/^(?:(?:src|tools|scripts|config|public|styles|ops|\.github)\/.*\.(?:[cm]?[jt]sx?|json|ya?ml|toml|html?|css|vue|py|sh|ps1)|package\.json|index\.html|requirements-data\.txt)$/.test(path)) continue;
    const blob = rev => {
      if (!/^100(?:644|755) blob /.test(git('ls-tree', rev, '--', ':(literal)' + path))) {
        throw new Error(`Expected a regular tracked source: ${path}`);
      }
      return git('show', `${rev}:${path}`);
    };
    // Only a real addition or deletion has an absent side. Other Git errors are fatal.
    if (methodChanged(path, status === 'A' ? '' : blob(base), status === 'D' ? '' : blob(head))) affected.push(path);
  }
  const changes = Object.fromEntries(affected.map(path => [path,
    createHash('sha256').update(git('diff', '--no-ext-diff', '--raw', '--no-abbrev', '--no-renames', '-z', `${base}..${head}`, '--', ':(literal)' + path)).digest('hex')]));
  let record;
  if (affected.length) {
    if (!/^100644 blob /.test(git('ls-tree', head, '--', '.github/external-methods.json'))) throw new Error('Missing .github/external-methods.json');
    record = JSON.parse(git('show', `${head}:.github/external-methods.json`));
  }
  verifyMethodComparison(affected, changes, record, {}, affected, path => {
    if (!/^100(?:644|755) blob /.test(git('ls-tree', head, '--', ':(literal)' + path))) throw new Error('Method evidence must be a regular tracked file');
    return execFileSync('git', ['show', `${head}:${path}`], { cwd: root, maxBuffer: 32 * 1024 * 1024 });
  });
  for (const path of affected) {
    const decision = record.integrations.find(entry => entry.path === path);
    const selected = ['directRead', 'directCall', 'scriptedUi'].find(key => decision[key].result === 'selected');
    integrations.push({ path, diffSha256: changes[path], owner: decision.owner, selected });
  }
  return `Method evidence checked for ${affected.length} changed integrations.`;
}

export function integrationReceipt(map, results, candidate, integrations) {
  const required = verifyGateEvidence(map, results, candidate);
  return {
    version: 2,
    comparisonBase: map.comparisonBase,
    candidateSha: candidate,
    run: process.env.GITHUB_RUN_ID,
    attempt: process.env.GITHUB_RUN_ATTEMPT,
    required,
    gates: Object.fromEntries(Object.entries(results).map(([job, value]) => [job, value.result])),
    integrations,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--results')) {
    const map = JSON.parse(readFileSync(argument('--map'), 'utf8'));
    const results = JSON.parse(process.env.GATE_RESULTS || '{}');
    verifyCandidateMap(map, process.env.BASE_SHA, process.env.GITHUB_SHA);
    const integrations = [];
    verifyChangedMethods(process.env.BASE_SHA, process.env.GITHUB_SHA, { integrations });
    const receipt = integrationReceipt(map, results, process.env.GITHUB_SHA, integrations);
    console.log('Hosted integration evidence: ' + JSON.stringify(receipt));
  } else console.log(verifyChangedMethods(argument('--base'), argument('--head')));
}

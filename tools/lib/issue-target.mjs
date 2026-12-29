import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const checkout = fileURLToPath(new URL('../../', import.meta.url));

export function currentRepository(execute = execFileSync) {
  // Resolve through the signed-in CLI, without displaying or copying remote URLs.
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, GH_PROMPT_DISABLED: '1' };
  delete env.GH_REPO;
  delete env.GH_HOST;
  const run = (file, args) => execute(file, args, {
    cwd: checkout, env, encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  try {
    // Never silently select a parent project in a fork with more than one remote.
    const remotes = run('git', ['remote']).split(/\r?\n/).filter(Boolean);
    if (remotes.length === 1) {
      // gh can keep a separate default for forks, even with a single remote.
      // This view is read-only. Never infer a target from a saved preference.
      if (run('gh', ['repo', 'set-default', '--view'])) throw new Error('Explicit destination required.');

      return run('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']);
    }
  } catch {
    // Never include transport diagnostics in a public issue.
  }
  throw new Error('Cannot confirm a unique GitHub checkout. Specify --repo OWNER/REPOSITORY.');
}

export function issueTarget(argv, { env = process.env, lookup = currentRepository } = {}) {
  const args = [];
  let override, show = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--show-target') show = true;
    else if (argv[i] === '--repo' || argv[i].startsWith('--repo=')) {
      if (override !== undefined) throw new Error('Specify --repo only once.');
      const value = argv[i] === '--repo' ? argv[++i] : argv[i].slice(7);
      if (!value || value.startsWith('-')) throw new Error('Missing --repo OWNER/REPOSITORY.');
      override = value;
    } else args.push(argv[i]);
  }
  // Empty example assignments carry no destination. Never load a local environment file.
  const target = override ?? env.GITHUB_REPO;
  function resolve() {
    const name = target || lookup();
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9_.-]{1,100}$/.test(name) ||
        /\/\.{1,2}$|\.git$/i.test(name)) throw new Error('Expected a GitHub OWNER/REPOSITORY.');
    return name;
  }
  return { args, show, resolve };
}

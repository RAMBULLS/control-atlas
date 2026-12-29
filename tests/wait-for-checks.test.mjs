import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyNameStatus } from '../tools/classify-change-scope.mjs';
import { CHECK_WORKFLOW_FILE, CHECK_WORKFLOW_NAME, waitForChecks, verifyPrGateReuse, verifyReviewedMap } from '../tools/wait-for-checks.mjs';

const commitSha = '89fc3d55c3a850e89fe184d026fd542b1854b017';
const run = (databaseId, status = 'completed', conclusion = 'success') => ({
  databaseId, headSha: commitSha, name: CHECK_WORKFLOW_NAME, status, conclusion, url: `https://github.example/runs/${databaseId}`,
});
const job = (name, conclusion = 'success', status = 'completed') => ({ name, conclusion, status });
const details = (value, jobs = [job('Required CI'), job('checks'), job('Fresh checkout and push audit')]) => ({ ...value, jobs });

function harness(runs, inventories) {
  let clock = 0; const calls = [];
  return { calls, options: {
    log: () => {}, now: () => clock, pollMs: 5, timeoutMs: 10,
    sleep: async milliseconds => { clock += milliseconds; },
    runGh(args) {
      calls.push(args);
      if (args[1] === 'list') return JSON.stringify(typeof runs === 'function' ? runs(clock) : runs);
      assert.equal(args[1], 'view');
      const value = typeof inventories === 'function' ? inventories(Number(args[2]), clock) : inventories[args[2]];
      return JSON.stringify(value);
    },
  } };
}

test('checks waiter uses canonical workflow and verifies both actual exact-head acceptance jobs', async () => {
  const expected = run(1); const fixture = harness([expected], { 1: details(expected) });
  assert.deepEqual(await waitForChecks(commitSha, fixture.options), expected);
  assert.deepEqual(fixture.calls[0].slice(0, 6), ['run', 'list', '--workflow', CHECK_WORKFLOW_FILE, '--commit', commitSha]);
  assert.deepEqual(fixture.calls[1], ['run', 'view', '1', '--json', 'headSha,status,conclusion,jobs']);
  assert.equal(CHECK_WORKFLOW_FILE, 'ci.yml'); assert.equal(CHECK_WORKFLOW_NAME, 'Control Atlas CI');
});

test('newer successful diagnostic cannot conceal an older failed standard run or accept an older green run', async () => {
  const diagnostic = run(3); const failed = run(2, 'completed', 'failure'); const older = run(1);
  const fixture = harness([diagnostic, failed, older], {
    3: details(diagnostic, [job('Required CI', 'skipped'), job('checks', 'skipped')]),
    2: details(failed, [job('Required CI', 'failure'), job('checks', 'failure')]), 1: details(older),
  });
  await assert.rejects(waitForChecks(commitSha, fixture.options), /Required CI: failure/);
  assert.deepEqual(fixture.calls.filter(args => args[1] === 'view').map(args => args[2]), ['3', '2']);
});

test('diagnostic-only skipped acceptance cannot return success', async () => {
  const diagnostic = run(1); const fixture = harness([diagnostic], { 1: details(diagnostic, [job('Required CI', 'skipped'), job('checks', 'skipped')]) });
  await assert.rejects(waitForChecks(commitSha, fixture.options), /Timed out/);
});

for (const jobs of [[], [job('Required CI')], [job('Required CI'), job('checks'), job('checks')]]) {
  test(`missing or ambiguous acceptance inventory (${jobs.length} jobs) cannot fall back to older green`, async () => {
    const latest = run(2); const older = run(1);
    const fixture = harness([latest, older], { 2: details(latest, jobs), 1: details(older) });
    await assert.rejects(waitForChecks(commitSha, fixture.options), /Timed out/);
    assert.ok(!fixture.calls.some(args => args[1] === 'view' && args[2] === '1'));
  });
}

test('pending standard acceptance blocks older green and is polled until both gates pass', async () => {
  const latest = run(2); const older = run(1);
  const fixture = harness([latest, older], (id, clock) => id === 1 ? details(older) : clock === 0
    ? details(run(2, 'in_progress', ''), [job('Required CI', '', 'in_progress'), job('checks', '', 'queued')]) : details(latest));
  assert.deepEqual(await waitForChecks(commitSha, fixture.options), latest);
  assert.equal(fixture.calls.filter(args => args[1] === 'list').length, 2);
  assert.ok(!fixture.calls.some(args => args[1] === 'view' && args[2] === '1'));
});

test('partially reported diagnostic skip stays unresolved until both skip conclusions are available', async () => {
  const diagnostic = run(2); const standard = run(1);
  const fixture = harness([diagnostic, standard], (id, clock) => id === 1 ? details(standard)
    : details(clock === 0 ? run(2, 'in_progress', '') : diagnostic,
      [job('Required CI', 'skipped'), job('checks', clock === 0 ? '' : 'skipped', clock === 0 ? 'queued' : 'completed')]));
  assert.deepEqual(await waitForChecks(commitSha, fixture.options), standard);
  assert.equal(fixture.calls.filter(args => args[1] === 'list').length, 2);
});

for (const gates of [[job('Required CI', 'failure'), job('checks')], [job('Required CI'), job('checks', 'failure')],
  [job('Required CI', 'cancelled'), job('checks')], [job('Required CI', 'skipped'), job('checks')]]) {
  test(`overall workflow success cannot override ${gates.find(value => value.conclusion !== 'success').name} ${gates.find(value => value.conclusion !== 'success').conclusion}`, async () => {
    const value = run(1); const fixture = harness([value], { 1: details(value, gates) });
    await assert.rejects(waitForChecks(commitSha, fixture.options), /Control Atlas CI failed/);
  });
}

test('failed overall workflow still fails closed even if aggregates appear successful', async () => {
  const value = run(1, 'completed', 'failure'); const fixture = harness([value], { 1: details(value) });
  await assert.rejects(waitForChecks(commitSha, fixture.options), /Control Atlas CI failed \(failure\)/);
});

test('a newer diagnostic is excluded before accepting successful standard acceptance', async () => {
  const diagnostic = run(2); const standard = run(1); const fixture = harness([diagnostic, standard], {
    2: details(diagnostic, [job('Required CI', 'skipped'), job('checks', 'skipped')]), 1: details(standard),
  });
  assert.deepEqual(await waitForChecks(commitSha, fixture.options), standard);
});

for (const mismatched of ['list', 'view']) test(`wrong-head ${mismatched} evidence fails closed`, async () => {
  const value = run(1); const other = 'a'.repeat(40);
  const fixture = harness([{ ...value, ...(mismatched === 'list' ? { headSha: other } : {}) }],
    { 1: { ...details(value), ...(mismatched === 'view' ? { headSha: other } : {}) } });
  await assert.rejects(waitForChecks(commitSha, fixture.options), /run identity/);
});

test('waiter times out without any canonical run and rejects abbreviated commit identities', async () => {
  const fixture = harness([], {});
  await assert.rejects(waitForChecks(commitSha, fixture.options), /Timed out/);
  await assert.rejects(waitForChecks('89fc3d5', fixture.options), /full commit SHA/);
});


test('PR reuse requires exact current base, tested merge and identical branch tree', () => {
  const candidate = 'ce6141f2f8be0e5168c2feda3cd1f3b7b037a4c6';
  const base = 'c'.repeat(40), merge = '3c9dcbfe2ebebbd9b9176b7cb90a51d87fffd792';
  const tree = '4f87dba4b89e7f5c6ea5b2da117ca03bf334b7e7';
  const proof = { candidate, main: base, map: { candidateSha: merge, comparisonBase: base },
    pr: { state: 'open', head: { sha: candidate }, base: { ref: 'main', sha: base, repo: { full_name: 'RAMBULLS/control-atlas' } }, merge_commit_sha: merge },
    headCommit: { sha: candidate, tree: { sha: tree } }, mergeCommit: { sha: merge, tree: { sha: tree }, parents: [{ sha: base }, { sha: candidate }] } };
  assert.equal(verifyPrGateReuse(proof).tree, tree);
  for (const modify of [
    p => { p.main = 'd'.repeat(40); },
    p => { p.map.candidateSha = candidate; },
    p => { p.pr.head.sha = 'e'.repeat(40); },
    p => { p.mergeCommit.tree.sha = 'f'.repeat(40); },
    p => { p.mergeCommit.parents.reverse(); },
    p => { p.pr.base.repo.full_name = 'other/project'; },
  ]) { const invalid = structuredClone(proof); modify(invalid); assert.throws(() => verifyPrGateReuse(invalid), /not equivalent/); }
});

test('a classifier change uses the reviewed Git object for every field of the hosted change map', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-map-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  mkdirSync(join(root, 'tools'));
  const path = 'tools/classify-change-scope.mjs';
  writeFileSync(join(root, path), readFileSync(path));
  git('add', path);
  const base = git('write-tree');
  writeFileSync(join(root, path), 'throw new Error("Do not run the candidate classifier");\n');
  git('add', path);
  const candidate = git('write-tree');
  const map = { ...classifyNameStatus(`M\0${path}\0`), comparisonBase: base, candidateSha: candidate };
  verifyReviewedMap(map, base, candidate, root);
  for (const key of ['reason', 'codeChanged', 'dataRequired', 'changedPaths']) {
    assert.throws(() => verifyReviewedMap({ ...map, [key]: null }, base, candidate, root), /Contradictory/);
  }
  assert.throws(() => verifyReviewedMap(map, candidate, base, root), /provenance/);
});

test('successful aggregates without the exact fresh checkout audit cannot be reused', async () => {
  const value = run(1), fixture = harness([value], { 1: details(value, [job('Required CI'), job('checks')]) });
  await assert.rejects(waitForChecks(commitSha, fixture.options), /fresh-checkout audit/);
});


test('recorded successful PR and standard runs selected identical gates and tested the same tree', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/ci-pr-standard-equivalence.json', 'utf8'));
  const { candidateSha: merge, ...prMap } = fixture.pr_map;
  const { candidateSha: candidate, ...standardMap } = fixture.standard_map;
  assert.deepEqual(prMap, standardMap);
  const base = prMap.comparisonBase, tree = fixture.tree_sha;
  assert.notEqual(merge, candidate, 'workflow head identity alone would not prove the tested checkout');
  const proof = verifyPrGateReuse({ candidate, main: base, map: fixture.pr_map,
    pr: { state: 'open', head: { sha: candidate }, base: { ref: 'main', sha: base, repo: { full_name: 'RAMBULLS/control-atlas' } }, merge_commit_sha: merge },
    headCommit: { sha: candidate, tree: { sha: tree } }, mergeCommit: { sha: merge, tree: { sha: tree }, parents: [{ sha: base }, { sha: candidate }] } });
  assert.equal(proof.tree, tree);
  assert.equal(proof.candidate, candidate);
});

const minute = 60_000;

test('push checks can outlast twenty minutes while jobs finish before the acceptance jobs appear', async () => {
  const current = { ...run(2), event: 'pull_request' };
  const prior = run(1);
  const fixture = harness([current, prior], (id, clock) => {
    if (id === 1) return details(prior);
    if (clock >= 30 * minute) return details(current);
    const jobs = [job('Build'), job('Browser', '', 'in_progress')];
    if (clock >= 15 * minute) jobs.push(job('Accessibility'));
    return details(run(2, 'in_progress', ''), jobs);
  });
  let verified = 0;
  const result = await waitForChecks(commitSha, { ...fixture.options, timeoutMs: undefined, pollMs: 5 * minute,
    verifyPrReuse() { verified += 1; return { tree: 'same' }; } });
  assert.equal(result.databaseId, 2);
  assert.equal(verified, 1);
  assert.ok(!fixture.calls.some(args => args[1] === 'view' && args[2] === '1'));
});

test('waiting for a push keeps explicit deadlines and times out on a stalled inventory', async () => {
  const pending = { ...run(2, 'in_progress', ''), event: 'push' };
  for (const explicit of [true, false]) {
    const fixture = harness([pending], (id, clock) => {
      const jobs = [job('Build'), job('Required CI', '', 'queued'), job('checks', '', 'queued')];
      if (clock >= 10 * minute && clock !== 15 * minute) jobs.push(job('Unit'));
      if (clock >= 20 * minute) jobs.push(job('Unit'), job('Release', 'skipped'));
      return details(pending, clock % (10 * minute) ? jobs : jobs.reverse());
    });
    const options = { ...fixture.options, timeoutMs: explicit ? 20 * minute : undefined, pollMs: 5 * minute };
    await assert.rejects(waitForChecks(commitSha, options), /Timed out/);
    assert.equal(fixture.calls.filter(args => args[1] === 'list').length, explicit ? 4 : 6);
  }
});

test('a different run or scheduled diagnostic cannot renew the time available for push checks', async () => {
  for (const event of ['pull_request', 'schedule']) {
    const pending = clock => ({ ...run(event === 'schedule' || clock < 10 * minute ? 2 : 3, 'in_progress', ''), event });
    const fixture = harness(clock => [pending(clock)], (id, clock) =>
      details(pending(clock), clock >= 10 * minute ? [job('Build'), job('Unit')] : [job('Build')]));
    await assert.rejects(waitForChecks(commitSha, { ...fixture.options, timeoutMs: undefined, pollMs: 5 * minute }), /Timed out/);
    assert.equal(fixture.calls.filter(args => args[1] === 'list').length, 4);
  }
});

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { assertCommonsHealthUrl, assertOfficialSourceUrl, verifiedDodRelocationUrl } from '../scripts/lib/source-url-policy.mjs';
import { repositoryIdentity } from '../scripts/enrich-commons-resources.mjs';
import { fetchRangeWithCurl } from '../scripts/fetch-disa-stigs.mjs';
import { check, summarizeHealth } from '../scripts/check-commons-health.mjs';

test('baseline inventory admits only the documented NIST directory at an immutable revision', () => {
  const directory = 'https://api.github.com/repos/usnistgov/oscal-content/contents/nist.gov/SP800-53/rev5/json';
  const revision = 'a'.repeat(40); // Synthetic URL-policy fixture, not publisher evidence.
  assert.equal(assertOfficialSourceUrl(`${directory}?ref=${revision}`).href, `${directory}?ref=${revision}`);
  for (const url of [`${directory}?ref=main`, `${directory}?ref=${revision}&extra=1`, `${directory}/other?ref=${revision}`, directory.replace('usnistgov', 'evil') + `?ref=${revision}`]) {
    assert.throws(() => assertOfficialSourceUrl(url), /source URL policy/);
  }
});

// Preserve the historical case ID. Denial now means availability unknown, never proven unreachable.
test('Commons health reports denied destinations as unreachable without opening a connection', async () => {
  const result = await check({ id: 'unapproved', canonicalUrl: 'https://www.stigviewer.com/stigs' });
  assert.equal(result.ok, false);
  assert.equal(result.outcome, 'policy_blocked_unknown');
  assert.match(result.note, /source URL policy/);
});

test('DISA curl denies unapproved URLs before spawning and enforces HTTPS with no redirects', async () => {
  let calls = 0;
  await assert.rejects(fetchRangeWithCurl('https://attacker.test/file.zip', 0, 2, 'unused', {
    execFileImpl: async () => { calls += 1; },
  }), /source URL policy/);
  assert.equal(calls, 0);
  const directory = mkdtempSync(join(process.cwd(), '.egress-test-'));
  const url = 'https://dl.dod.cyber.mil/wp-content/uploads/stigs/zip/test.zip';
  try {
    const bytes = await fetchRangeWithCurl(url, 0, 2, join(directory, 'fixture'), {
      execFileImpl: async (command, args) => {
        assert.equal(command, 'curl.exe');
        assert.equal(args[0], '--disable');
        assert.equal(args.includes('--location'), false);
        assert.equal(args[args.indexOf('--proto') + 1], '=https');
        assert.equal(args[args.indexOf('--max-redirs') + 1], '0');
        writeFileSync(args[args.indexOf('--output') + 1], 'zip');
        return { stdout: `206\n${url}` };
      },
    });
    assert.equal(bytes.toString(), 'zip');
    for (const stdout of [`302\n${url}`, '206\nhttps://attacker.test/file.zip']) {
      await assert.rejects(fetchRangeWithCurl(url, 0, 2, join(directory, 'fixture'), {
        execFileImpl: async () => ({ stdout }),
      }), /DISA curl rejected/);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('source policy permits inventoried publishers and precise upstream repository endpoints', () => {
  assert.throws(() => assertOfficialSourceUrl('https://api.github.com/repos/OpenSCAP/scap-workbench-fork'));
  assert.throws(() => assertOfficialSourceUrl('https://api.github.com/repos/OpenSCAP/scap-workbench/issues'));
  for (const url of [
    'https://csrc.nist.gov/files/catalog.xlsx',
    'https://rai.acqbot.com/executive-summary',
    'https://api.github.com/repos/ansible-lockdown/.github/readme',
    'https://api.github.com/repos/oscal-compass/compliance-trestle',
    'https://api.github.com/repos/apache/caldera',
    'https://api.github.com/repos/OpenSCAP/scap-workbench/commits/main',
    'https://download.microsoft.com/download/Zero%20Trust.xlsx',
    'https://api.github.com/repos/NUWCDIVNPT/stig-manager',
    'https://api.github.com/repos/mitre/saf/commits/main',
    'https://api.github.com/repos/usnistgov/zero-trust-architecture/branches/main',
    'https://api.github.com/repos/cisagov/cset/readme?ref=123',
    'https://api.github.com/repos/cisagov/cset/releases/latest',
    'https://raw.githubusercontent.com/FedRAMP/rules/main/schemas/example.json',
    'https://github.com/usnistgov/oscal-content/blob/main/nist.gov/catalog.json',
  ]) assert.equal(assertOfficialSourceUrl(url).href, url);
});

test('source policy rejects non-publishers, unsafe transport and ambiguous paths', () => {
  for (const url of [
    'http://csrc.nist.gov/files/catalog.xlsx',
    'https://csrc.nist.gov:8443/files/catalog.xlsx',
    'https://user:password@csrc.nist.gov/',
    'https://csrc.nist.gov.attacker.test/',
    'https://csrc.nist.gov./',
    'https://attacker.test/?url=https://csrc.nist.gov',
    'https://www.stigviewer.com/stigs',
    'https://github.com/',
    'https://github.com/NUWCDIVNPT',
    'https://github.com/evil/oscal-content',
    'https://github.com/usnistgov/unapproved',
    'https://api.github.com/repos/usnistgov/oscal-content/issues',
    'https://api.github.com/repos/usnistgov/oscal-content/hooks',
    'https://github.com/usnistgov/oscal-content/settings',
    'https://github.com/usnistgov/oscal-content%2fattacker',
    'https://github.com/usnistgov/oscal-content/%2e%2e/unapproved',
    'https://github.com/usnistgov/oscal-content/%252e%252e/unapproved',
    'https://github.com/usnistgov%5coscal-content/',
    'https://github.com/usnistgov\\oscal-content/',
    'https://api.github.com/repositories/12345',
    'https://rai.acqbot.com/assessment/standard/intake',
    'https://api.github.com/repos/apache/unapproved',
    'https://raw.githubusercontent.com/usnistgov/unapproved/main/data.json',
  ]) assert.throws(() => assertOfficialSourceUrl(url), /source URL policy/, url);
});


test('policy-denied unknown availability remains non-success and is separate from transport and HTTP failures', () => {
  const summary = summarizeHealth([
    { outcome: 'policy_blocked_unknown', ok: false }, { outcome: 'network_error', ok: false },
    { outcome: 'http_error', ok: false }, { outcome: 'reachable', ok: true },
  ], '2026-12-19T00:00:00Z');
  assert.equal(summary.failedCount, 3);
  assert.equal(summary.passedCount, 1);
  assert.equal(summary.policyBlockedUnknownCount, 1);
  assert.equal(summary.httpFailureCount, 1);
  assert.equal(summary.transportFailureCount, 1);
});

test('commons health allowlist permits audited public federal/standards hosts without widening ingestion policy', () => {
  for (const url of [
    'https://www.cisa.gov/known-exploited-vulnerabilities-catalog',
    'https://nvd.nist.gov/developers/vulnerabilities',
    'https://p1.dso.mil/iron-bank',
    'https://dowcio.war.gov/CMMC/',
    'https://www.cisecurity.org/',
  ]) {
    assert.equal(assertCommonsHealthUrl(url).href, url);
    assert.throws(() => assertOfficialSourceUrl(url), /source URL policy/, url);
  }
  for (const url of [
    'http://www.cisa.gov/',
    'https://www.cisa.gov:8443/',
    'https://user:pass@www.cisa.gov/',
    'https://www.cisa.gov/%2e%2e/secret',
    'https://www.stigviewer.com/stigs',
    'https://attacker.test/',
  ]) {
    assert.throws(() => assertCommonsHealthUrl(url), /source URL policy/, url);
  }
});

test('Commons health retries HEAD 404/501 with GET before reporting an HTTP failure', async () => {
  const methods = [];
  const recovered = await check(
    { id: 'directory-nist-cavp', canonicalUrl: 'https://csrc.nist.gov/projects/cryptographic-algorithm-validation-program/validation-search' },
    async (url, method) => {
      methods.push(method);
      return method === 'HEAD' ? new Response('', { status: 404 }) : new Response('ok', { status: 200 });
    },
  );
  assert.deepEqual(methods, ['HEAD', 'GET']);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.outcome, 'reachable');

  const stillMissing = await check(
    { id: 'missing-resource', canonicalUrl: 'https://csrc.nist.gov/missing' },
    async (_url, method) => new Response('', { status: method === 'HEAD' ? 501 : 404 }),
  );
  assert.equal(stillMissing.ok, false);
  assert.equal(stillMissing.outcome, 'http_error');
  assert.equal(stillMissing.status, 404);
});


test('reviewed DoD relocation requires exact source identity, accepted bytes and original official path', () => {
  const registry = JSON.parse(readFileSync('data/source-registry.json', 'utf8'));
  const artifacts = registry.artifacts.filter(row => row.metadata?.source_recovery?.status === 'verified_relocation');
  assert.equal(artifacts.length, 7);
  for (const artifact of artifacts) assert.equal(verifiedDodRelocationUrl(artifact), artifact.metadata.source_recovery.accepted_url);
  const artifact = artifacts[0];
  for (const mutate of [
    row => { row.id = 'artifact-unrelated'; },
    row => { row.publication_source_id = 'unrelated'; },
    row => { row.metadata.source_recovery.source_id = 'another-source'; },
    row => { row.metadata.source_recovery.accepted_url = 'https://foreign.example/file.pdf'; },
    row => { row.metadata.source_recovery.accepted_url += '?not-reviewed=1'; },
    row => { row.metadata.source_recovery.byte_evidence.bytes += 1; },
    row => { row.metadata.source_recovery.byte_evidence.sha256 = 'sha256:' + '0'.repeat(64); },
    row => { delete row.metadata.source_recovery; },
  ]) {
    const invalid = structuredClone(artifact); mutate(invalid);
    assert.equal(verifiedDodRelocationUrl(invalid), null);
  }
});

test('every reviewed resource can reach its own repository without granting access to sibling projects', () => {
  const data = JSON.parse(readFileSync(new URL('../data/commons-resource-dataset.json', import.meta.url)));
  for (const resource of data.resources) {
    const target = repositoryIdentity(resource);
    if (!target) continue;
    const repository = `https://api.github.com/repos/${target.owner}/${target.repo}`;
    for (const path of ['', '/commits/main', '/readme?ref=' + 'a'.repeat(40), '/releases/latest']) {
      assert.equal(assertOfficialSourceUrl(repository + path).href, repository + path, resource.id);
    }
    assert.throws(() => assertOfficialSourceUrl(`${repository}-unapproved`), /source URL policy/);
  }
});

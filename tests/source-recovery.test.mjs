import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloudReview, reviewAllowance, reviewMeter, workbookExample } from '../scripts/lib/editorial-providers.mjs';
import { applyAcceptedLocation, applyEditorialDecision, investigateSource, keepReviewedEdition, publisherAccess, reviewCase } from '../scripts/lib/source-editorial.mjs';
import { hydrateArtifacts } from '../scripts/hydrate-artifacts.mjs';
import { archiveComparisonSummary, classifyAcquiredSource, discoverOfficialRelocations, evaluateSourceRecovery, rediscoverSourceLocation } from '../scripts/lib/source-recovery.mjs';
import { assertOfficialSourceUrl } from '../scripts/lib/source-url-policy.mjs';
import { recordPresentationContract, undeclaredCapturedRecordFields } from '../src/shared/record-presentation.mjs';

const prior = { id: 'source:stable', url: 'https://dodcio.defense.gov/Portals/0/Documents/Library/record.pdf', sha256: `sha256:${'a'.repeat(64)}`, bytes: 100, lifecycle: 'active' };
const inventory = 'https://dowcio.war.gov/Library/';
const target = 'https://dowcio.war.gov/Portals/0/Documents/Library/record.pdf';
const plan = () => discoverOfficialRelocations(`<a href="${target}">Official document</a>`, inventory, [prior])[0];

test('official discovery captures literal URLs, not a substituted hostname or inferred new format', () => {
  assert.equal(plan().candidates[0].url, target); assert.equal(plan().status, 'candidate_locator');
  const absent = discoverOfficialRelocations('<a href="/Portals/0/Documents/Library/replaced.json">New format</a>', inventory, [prior])[0];
  assert.equal(absent.status, 'not_listed'); assert.deepEqual(absent.candidates, []);
  assert.equal(discoverOfficialRelocations(`<a href="${target}">A</a><a href="${target}?edition=2">B</a>`, inventory, [prior])[0].status, 'ambiguous_locator');
  assert.throws(() => discoverOfficialRelocations('<a href="https://unregistered.example/record.pdf">Same filename</a>', inventory, [prior]), /unapproved/);
});

test('moved byte-identical official source preserves identity, editions, records and assertions', () => {
  const result = evaluateSourceRecovery(prior, { url: target, sha256: prior.sha256, bytes: prior.bytes, discovery: plan() });
  assert.equal(result.status, 'verified_relocation'); assert.equal(result.source_id, prior.id); assert.equal(result.accepted_url, target);
  assert.equal(result.mutate_items, false); assert.equal(result.mutate_connections, false); assert.equal(result.lifecycle, 'active');
});

test('changed publisher bytes are candidates; they cannot overwrite the accepted catalog or mappings', () => {
  const result = evaluateSourceRecovery(prior, { url: target, sha256: `sha256:${'b'.repeat(64)}`, bytes: 101, discovery: plan() });
  assert.equal(result.status, 'changed_candidate'); assert.equal(result.accepted_url, undefined); assert.equal(result.retain_last_good, true); assert.match(result.next_action, /reconcile_edition_identity_and_assertions/);
});

test('403, 404 and 410 remain access/removal observations and never infer retirement', () => {
  for (const status of [403, 404, 410]) {
    const result = evaluateSourceRecovery(prior, { http_status: status }); assert.equal(result.lifecycle, 'active'); assert.equal(result.lifecycle_currentness, 'UNKNOWN'); assert.equal(result.retain_last_good, true);
    assert.equal(result.status, status === 403 ? 'access_blocked' : 'removed_unconfirmed');
  }
});

test('a public mirror is not promoted to a new official source merely because a filename or checksum matches', () => {
  const result = evaluateSourceRecovery(prior, { url: 'https://mirror.example/record.pdf', sha256: prior.sha256, bytes: prior.bytes });
  assert.equal(result.status, 'unverified_locator'); assert.equal(result.accepted_url, undefined);
});

test('relocation proof must belong to the same source and resolve one literal candidate', () => {
  for (const discovery of [{ ...plan(), source_id: 'source:other' }, { ...plan(), candidates: [...plan().candidates, { url: `${target}?other` }] }]) {
    assert.equal(evaluateSourceRecovery(prior, { url: target, sha256: prior.sha256, bytes: prior.bytes, discovery }).status, 'unverified_locator');
  }
});

test('first retrieval and retry after failure cannot silently accept changed registered bytes', () => {
  const source = { registered_sha256: prior.sha256, registered_bytes: prior.bytes };
  const changed = { sha256: `sha256:${'b'.repeat(64)}`, bytes: 101 };
  assert.equal(classifyAcquiredSource(source, undefined, changed).status, 'CANDIDATE_CHANGED_BYTES');
  const accepted = { status: 'ACQUIRED', path: 'last-good.bin', sha256: prior.sha256, bytes: prior.bytes };
  const candidate = classifyAcquiredSource(source, accepted, changed);
  assert.equal(candidate.status, 'CANDIDATE_CHANGED_BYTES'); assert.equal(candidate.last_good.path, 'last-good.bin');
  assert.equal(classifyAcquiredSource(source, { status: 'UNKNOWN', last_good: candidate.last_good }, changed).status, 'CANDIDATE_CHANGED_BYTES');
  assert.equal(classifyAcquiredSource(source, accepted, prior).status, 'ACQUIRED');
  assert.throws(() => classifyAcquiredSource(source, accepted, { sha256: 'unknown', bytes: 1 }), /actual byte evidence/);
});

test('a prior retrieval receipt cannot override canonical accepted byte evidence', () => {
  const source = { registered_sha256: prior.sha256, registered_bytes: prior.bytes };
  const changed = { sha256: `sha256:${'b'.repeat(64)}`, bytes: 101 };
  assert.equal(classifyAcquiredSource(source, { status: 'ACQUIRED', ...changed }, changed).status, 'CANDIDATE_CHANGED_BYTES');
  assert.equal(classifyAcquiredSource(source, { status: 'ACQUIRED', ...changed }, prior).status, 'ACQUIRED');
});

test('explicit refresh rediscovers a literal official move and verifies actual bytes without changing records', async () => {
  const bytes = Buffer.from('verified publisher content');
  const previous = { ...prior, sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, bytes: bytes.length };
  const requests = [];
  const result = await rediscoverSourceLocation(previous, inventory, async (url, bound) => {
    requests.push([url, bound]); return url === inventory ? Buffer.from(`<a href="${target}">Moved</a>`) : bytes;
  });
  assert.equal(result.recovery.status, 'verified_relocation'); assert.equal(result.recovery.accepted_url, target);
  assert.equal(result.recovery.mutate_connections, false); assert.equal(result.recovery.source_id, previous.id);
  assert.equal(result.recovery.inventory_evidence.bytes, result.inventoryBytes.length);
  assert.deepEqual(requests, [[inventory, 512 * 1024], [target, 32 * 1024 * 1024]]);
});

test('rediscovery cannot accept a changed file even when its publisher name is unchanged', async () => {
  const result = await rediscoverSourceLocation(prior, inventory, async (url) => url === inventory ? Buffer.from(`<a href="${target}">Moved</a>`) : Buffer.from('new format or edition'));
  assert.equal(result.recovery.status, 'changed_candidate'); assert.equal(result.recovery.accepted_url, undefined);
  assert.equal(result.recovery.retain_last_good, true); assert.equal(result.recovery.mutate_items, false);
});

test('absent, ambiguous or unchanged failed locators do not trigger guessed downloads or repeat the failed URL', async () => {
  for (const html of ['', `<a href="${target}">A</a><a href="${target}?edition=2">B</a>`, `<a href="${prior.url}">Unchanged</a>`]) {
    let requests = 0;
    const result = await rediscoverSourceLocation(prior, inventory, async () => { requests += 1; return Buffer.from(html || '<p>No document listed</p>'); });
    assert.equal(requests, 1); assert.equal(result.bytes, undefined); assert.equal(result.recovery.retain_last_good, true);
    assert.equal(result.recovery.lifecycle_currentness, 'UNKNOWN');
  }
});

test('failed, empty and oversized discovery snapshots stop recovery visibly', async () => {
  await assert.rejects(rediscoverSourceLocation(prior, inventory, async () => { throw new Error('HTTP 403'); }), /HTTP 403/);
  for (const bytes of [Buffer.alloc(0), Buffer.alloc(512 * 1024 + 1)]) {
    await assert.rejects(rediscoverSourceLocation(prior, inventory, async () => bytes), /byte bound or is empty/);
  }
});

test('deprecation and replacement require explicit publisher evidence and registered replacement identity', () => {
  const event = { status: 'superseded', replacement_source_id: 'source:new', source_url: inventory, locator: 'publisher release notice#replacement', publisher_text: 'Edition B replaces edition A.', evidence_sha256: `sha256:${'c'.repeat(64)}` };
  assert.throws(() => evaluateSourceRecovery(prior, { publisher_lifecycle: event }), /registered source/);
  assert.throws(() => evaluateSourceRecovery(prior, { publisher_lifecycle: { ...event, publisher_text: '' }, known_source_ids: ['source:new'] }), /explicit evidence/);
  const result = evaluateSourceRecovery(prior, { publisher_lifecycle: event, known_source_ids: ['source:new'] });
  assert.equal(result.lifecycle, 'superseded'); assert.equal(result.retain_last_good, true); assert.equal(result.mutate_connections, false);
});

test('CIO relocation admits only the actual new public library scope', () => {
  assert.equal(assertOfficialSourceUrl(target).href, target); assert.equal(assertOfficialSourceUrl(inventory).href, inventory);
  assert.throws(() => assertOfficialSourceUrl('https://dowcio.war.gov/administration/'), /unapproved/);
  assert.throws(() => assertOfficialSourceUrl('https://dowcio.war.gov.unregistered.example/Library/'), /unapproved/);
});

test('DISA snapshot presence and full prior editions have explicit source-metadata presentation contracts', () => {
  for (const [catalog, type] of [['disa-stig', 'stig_rule'], ['disa-srg', 'srg_requirement']]) {
    const profile = recordPresentationContract(catalog, type);
    assert.equal(profile.field_dispositions.current_snapshot_presence.disposition, 'source_metadata');
    assert.equal(profile.field_dispositions.previous_editions.disposition, 'source_metadata');
    assert.deepEqual(undeclaredCapturedRecordFields(profile, { current_snapshot_presence: false, previous_editions: [{ source: { version: 'V1R1' } }] }), []);
  }
});

test('archive comparison uses the retained publication length and never asserts an endpoint check', () => {
  const archive = { pages: 2, exact_page_text_matches: 2, different_pages: [], source: { byte_length: 140 } };
  const source = { pages: [{ page: 1 }, { page: 2 }], source: { byte_length: 130 } };
  const summary = archiveComparisonSummary(archive, source, 130);
  assert.match(summary, /All 2 page texts.*140 bytes.*130 bytes.*unknown/);
  assert.doesNotMatch(summary, /404|relocation/);
  assert.throws(() => archiveComparisonSummary(archive, source, 140), /retained/);
  archive.pages = 1;
  archive.exact_page_text_matches = 1;
  assert.throws(() => archiveComparisonSummary(archive, source, 130), /retained/);
});

const run = { id: 11, run_number: 8, run_attempt: 1, created_at: '2026-12-30T07:17:00Z', head_sha: 'a'.repeat(40) };
const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'RAMBULLS/control-atlas', GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'schedule', GITHUB_RUN_ID: '11', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: run.head_sha,
  ATLAS_EDITOR_TIER: 'unbilled', ATLAS_REVIEW_COVERED_THROUGH: '2026-12-31', ATLAS_REVIEW_ALLOWANCE_MICROS: '1000000' };
const now = () => new Date(run.created_at);
const runs = async () => Response.json({ total_count: 1, workflow_runs: [run] });

// The January 1 OLIR receipt records 534,943 decoded bytes. The three cards
// share a button label. Only one describes the registered CSF workbook.
function compliancePage(file, size = 534943) {
  const html = '<main><div>Other resource <a href="/other">Learn more</a></div>' +
    '<div>Datasheet NIST CSF 2.0 Mapping to NIST SP 800-81r3 ' +
    'This document maps NIST CSF 2.0 to SP 800-81r3 Secure DNS guidance ' +
    '<a href="' + file.download + '">Learn more</a></div>' +
    '<div>Another resource <a href="/another">Learn more</a></div></main>';
  return new Response(html.padEnd(size), { headers: { 'content-length': '113548' } });
}

test('the cloud clients recover the submitted 205 workbook with offline responses and no proposed destination in the question', async () => {
  const bytes = readFileSync('tests/fixtures/olir/infoblox-csf-2026.xlsx');
  const { INFOBLOX_CSF: file } = await import('../tools/relationship-builders/olir-html.mjs');
  const label = 'NIST CSF 2.0 mapping to SP 800-81r3';
  const calls = [];
  const editorial = await cloudReview({ env, now, fetchImpl: runs, connect: () => ({
    async sendResearch(payload) {
      const { source, inventory } = JSON.parse(payload.input);
      calls.push(payload.model);
      assert.equal(payload.store, false);
      assert.equal(payload.tools, undefined);
      assert.ok(!JSON.stringify(source).includes(file.download) && !payload.input.includes(file.workbook));
      const link = inventory.links.find(row => row.title === label);
      const answer = { source_id: source.id, edition: source.edition, action: 'moved', quote: link.title,
        target_url: link.url, notice_url: inventory.url, date: '', replacement_id: '' };
      return { status: 'completed', usage: { input_tokens: 86, output_tokens: 47, total_tokens: 133 },
        output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }] };
    },
    async sendEdit(payload) {
      calls.push(payload.model);
      assert.equal(payload.tools, undefined);
      const { proposal } = JSON.parse(payload.input);
      assert.equal(proposal.artifact.byte_length, bytes.length);
      const { action, edition, source_id } = proposal;
      return { status: 'completed', usage: { total_input_tokens: 99, total_output_tokens: 54, total_tokens: 179 },
        steps: [{ type: 'model_output', content: [{ type: 'text',
          text: JSON.stringify({ source_id, edition, action, quote: proposal.notice.passage, verdict: 'confirm' }) }] }] };
    },
  }) });
  const verified = await workbookExample(editorial.review, { fetchImpl: async url => {
    if (url === file.page) return new Response('<a href="/unrelated">Other</a><a href="' + file.download + '">' + label + '</a>');
    if (url === file.download) return new Response(null, { status: 301, headers: { location: file.workbook } });
    assert.equal(url, file.workbook);
    return Object.defineProperty(new Response(bytes), 'url', { value: url });
  } });
  assert.deepEqual(calls, ['gpt-6.1-terra', 'gemini-4-hydrogen']);
  assert.equal(verified, true);
  assert.match(editorial.summary(), /1 verified.*2 API calls.*185 input and 127 output/);
  assert.match(editorial.summary(), /0\.001129 USD/);
});

const manual = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', ATLAS_REVIEW_EXAMPLE: 'olir-205',
  ATLAS_REVIEW_COVERED_THROUGH: '2027-01-02' };
const firstDay = { ...run, id: 10, run_number: 7, created_at: '2027-01-01T21:15:27Z' };
const secondDay = { ...run, created_at: '2027-01-02T00:15:00Z' };
const proofTime = () => new Date(secondDay.created_at);
const proofHistory = async url => {
  assert.equal(new URL(url).searchParams.get('created'), '2027-01-01..2027-01-02');
  return Response.json({ total_count: 2, workflow_runs: [secondDay, firstDay] });
};

test('manual review reaches both clients on the decoded January 1 page and verifies the redirect and digest', async () => {
  const { INFOBLOX_CSF: file } = await import('../tools/relationship-builders/olir-html.mjs');
  const bytes = readFileSync('tests/fixtures/olir/infoblox-csf-2026.xlsx');
  const calls = [];
  const editorial = await cloudReview({ env: manual, now: proofTime, fetchImpl: proofHistory, connect: () => ({
    async sendResearch(payload) {
      calls.push(payload.model);
      const { source, inventory } = JSON.parse(payload.input);
      assert.ok(!JSON.stringify(source).includes(file.download) && !payload.input.includes(file.workbook));
      assert.equal(inventory.links.filter(row => row.title === 'Learn more').length, 3);
      const link = inventory.links.find(row => row.context?.includes('NIST SP 800-81r3'));
      assert.equal(link.url, file.download);
      assert.ok(inventory.text.includes(link.context));
      const answer = { source_id: source.id, edition: source.edition, action: 'moved', quote: link.context,
        target_url: link.url, notice_url: inventory.url, date: '', replacement_id: '' };
      return { status: 'completed', usage: { input_tokens: 3500, output_tokens: 150, total_tokens: 3650 },
        output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }] };
    },
    async sendEdit(payload) {
      calls.push(payload.model);
      const { proposal } = JSON.parse(payload.input);
      const { source_id, edition, action, notice, artifact } = proposal;
      assert.equal(notice.byte_length, 534943);
      assert.equal(artifact.url, file.workbook);
      assert.equal(artifact.byte_length, 28892);
      assert.equal(artifact.sha256, 'sha256:' + createHash('sha256').update(bytes).digest('hex'));
      return { status: 'completed', usage: { total_input_tokens: 4000, total_output_tokens: 200, total_tokens: 4200 },
        steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({
          source_id, edition, action, quote: notice.passage, verdict: 'confirm' }) }] }] };
    },
  }) });
  const fetchImpl = async url => {
    if (url === file.page) return compliancePage(file);
    if (url === file.download) return new Response(null, { status: 301, headers: { location: file.workbook } });
    assert.equal(url, file.workbook);
    return Object.defineProperty(new Response(bytes), 'url', { value: url });
  };
  await editorial.exampleIfRequested(fetchImpl);
  assert.deepEqual(calls, ['gpt-6.1-terra', 'gemini-4-hydrogen']);
  assert.match(editorial.summary(), /1 verified.*2 API calls.*0 calls with unconfirmed usage/);
  assert.match(editorial.summary(), /Workbook example verified with both roles and the accepted file digest\./);
});

test('only the registered example may exceed 512 KiB and still has a decoded byte ceiling', async () => {
  const { INFOBLOX_CSF: file } = await import('../tools/relationship-builders/olir-html.mjs');
  let calls = 0;
  const request = () => { calls++; throw new Error('Unexpected request'); };
  const source = { url: prior.url, inventory };
  const access = publisherAccess(source, { fetchImpl: async () => compliancePage(file) });
  await assert.rejects(investigateSource({ source, access, providers: { research: request } }),
    { code: 'ERR_PUBLISHER_SIZE' });
  const review = await cloudReview({ env: manual, now: proofTime, fetchImpl: proofHistory,
    connect: () => ({ sendResearch: request, sendEdit: request }) });
  await review.exampleIfRequested(async () => compliancePage(file, 1024 * 1024 + 1));
  assert.equal(calls, 0);
  assert.match(review.summary(), /0 API calls.*Workbook example deferred\. Publisher response exceeded the byte limit\./);
});

test('pre-request failures expose only fixed diagnostics and never call a client', async () => {
  const { INFOBLOX_CSF: file } = await import('../tools/relationship-builders/olir-html.mjs');
  let calls = 0;
  const request = () => { calls++; };
  for (const [allowance, fetchImpl, reason] of [
    ['1000000', () => { throw new Error('do not echo upstream text'); }, 'Run history unavailable.'],
    ['1000000', async () => Response.json({ total_count: 2, workflow_runs: [secondDay] }), 'No eligible allowance.'],
    ['10', async () => Response.json({ total_count: 1, workflow_runs: [secondDay] }), 'Request exceeds available allowance.'],
  ]) {
    const review = await cloudReview({ env: { ...manual, ATLAS_REVIEW_ALLOWANCE_MICROS: allowance },
      now: proofTime, fetchImpl, connect: () => ({ sendResearch: request, sendEdit: request }) });
    await review.exampleIfRequested(async () => compliancePage(file));
    assert.ok(review.summary().endsWith(reason), review.summary());
    assert.doesNotMatch(review.summary(), /do not echo/);
  }
  assert.equal(calls, 0);
});

test('manual shares stay within the same monthly pool across 31 days, cancellations and duplicate dispatches', async () => {
  const history = [];
  const list = async () => Response.json({ total_count: history.length, workflow_runs: [...history].reverse() });
  let allocated = 0;
  for (let day = 1; day <= 31; day++) {
    const date = new Date(Date.UTC(2027, 0, day));
    const id = day * 2;
    history.push({ ...run, id, run_number: id, created_at: date.toISOString(), conclusion: 'cancelled' });
    const current = { ...manual, GITHUB_RUN_ID: String(id) };
    const share = await reviewAllowance(current, date, list);
    assert.equal(share, day <= 2 ? 150000 : 0);
    allocated += share;
    history.push({ ...history.at(-1), id: id + 1, run_number: id + 1 });
    assert.equal(await reviewAllowance({ ...current, GITHUB_RUN_ID: String(id + 1) }, date, list), 0);
    assert.equal(await reviewAllowance({ ...current, GITHUB_RUN_ATTEMPT: '2' }, date, list), 0);
  }
  assert.ok(5 * await reviewAllowance(env, now(), runs) + allocated <= Number(manual.ATLAS_REVIEW_ALLOWANCE_MICROS));
  assert.equal(await reviewAllowance({ ...manual, GITHUB_SHA: 'b'.repeat(40) }, proofTime(), proofHistory), 0);
});

test('missing edition keeps the last verification, requires an unambiguous notice, and reuses unchanged disputed evidence', async t => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-editorial-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'data'));
  const publication = { id: 'test', display_name: 'Example report', version: '2024', owner: 'NIST', authority_class: 'publisher',
    lifecycle_status: 'active', access_status: 'public', catalog_browse_url: 'https://csrc.nist.gov/publications/' };
  const artifact = { id: 'artifact-test', publication_source_id: 'test', version: '2024', lifecycle_status: 'active',
    source_role: 'primary_data', artifact_url: 'https://csrc.nist.gov/former.xlsx', sha256: prior.sha256, byte_length: 100 };
  const registry = join(root, 'data/source-registry.json');
  const manifest = join(root, 'data/artifact-hydration-manifest.json');
  writeFileSync(registry, JSON.stringify({ publications: [publication], sources: [publication], artifacts: [artifact] }));
  const saved = { id: artifact.id, status: 'OK', url: artifact.artifact_url, sha256: prior.sha256, byte_length: 100,
    retrieved_at: '2024-01-01', checked_at: '2025-01-02T00:00:00Z' };
  writeFileSync(manifest, JSON.stringify({ results: [saved] }));
  const resolution = { id: artifact.id, url: artifact.artifact_url };
  let sentence = 'Example report 2024 was not rescinded.';
  let verdict = 'confirm';
  let calls = 0;
  const review = async (question, previous) => investigateSource({ ...question, previous, providers: {
    async research({ source }) {
      calls++;
      return { source_id: source.id, edition: source.edition, notice_url: source.inventory,
        quote: sentence, action: 'rescinded', replacement_id: '', date: '', target_url: '' };
    },
    async edit({ proposal }) { return { ...proposal, quote: proposal.notice.passage, verdict }; },
  }, access: publisherAccess(question.source, { fetchImpl: async () => new Response('<p>' + sentence + '</p>') }) });
  let question;
  const hydrate = () => hydrateArtifacts({ root, only: artifact.id, resolutions: [resolution],
    fetchImpl: async () => { throw Object.assign(new Error('HTTP 410'), { status: 410 }); },
    reviewMissing: input => { question = input; return review(input); } });
  await assert.rejects(hydrate(), /HTTP 410/);
  sentence = 'Example report 2024 was rescinded.';
  verdict = 'uncertain';
  const disputed = await review(question);
  assert.equal(disputed.outcome, 'disputed');
  assert.equal((await review(question, disputed.memo)).outcome, 'reused');
  assert.equal(calls, 2);
  assert.deepEqual(JSON.parse(readFileSync(registry)).artifacts[0], artifact);
  sentence = 'Example report 2024 was rescinded on 2026-01-01.';
  verdict = 'confirm';
  await hydrate();
  const accepted = JSON.parse(readFileSync(registry));
  assert.equal(accepted.publications[0].lifecycle_status, 'historical');
  assert.equal(accepted.sources[0].metadata.transition_note, sentence);
  assert.equal(accepted.artifacts[0].metadata.editorial_history[0].action, 'rescinded');
  assert.deepEqual(JSON.parse(readFileSync(manifest)).results, [saved]);
  applyAcceptedLocation(resolution, accepted.artifacts[0]);
  assert.equal(resolution.retainedEdition, true);
  await hydrate();
  assert.equal(calls, 3);
  const restored = keepReviewedEdition(accepted.artifacts[0], { ...accepted.artifacts[0], ...artifact });
  assert.equal(restored.lifecycle_status, 'historical');
  assert.equal(keepReviewedEdition(accepted.artifacts[0], { ...artifact, version: '2025' }).lifecycle_status, 'active');

  // A confirmed move updates the exact file and its citations, including after
  // regeneration from the original inventory. No model call on the next use.
  const bytes = Buffer.from('accepted file');
  const file = { ...artifact, sha256: 'sha256:' + createHash('sha256').update(bytes).digest('hex'), byte_length: bytes.length };
  const next = { ...publication, id: 'new', version: '2025' };
  const publications = [{ ...publication, artifact_url: file.artifact_url }, next];
  const records = { publications, sources: structuredClone(publications), artifacts: [file] };
  const targetUrl = 'https://csrc.nist.gov/catalog/reissued.xlsx';
  const input = reviewCase(records, file, file.artifact_url, 404);
  assert.equal(reviewCase(records, file, file.artifact_url, 503), undefined);
  const original = { id: file.id, url: file.artifact_url };
  const check = async (action, quote, replacement_id = '') => investigateSource({
    ...input, providers: {
      research: async ({ source }) => ({ source_id: source.id, edition: source.edition,
        notice_url: source.inventory, action, quote, replacement_id, target_url: action === 'moved' ? targetUrl : '', date: '' }),
      edit: async ({ proposal }) => ({ ...proposal, quote: proposal.notice.passage, verdict: 'confirm' }),
    },
    access: publisherAccess(input.source, { fetchImpl: async url => url === targetUrl ? new Response(bytes) :
      new Response('<a href="' + targetUrl + '">' + quote + '</a>') }),
  });
  const notice = 'Example report 2024 was superseded by Example report 2025.';
  assert.equal((await check('superseded', notice, 'unknown')).outcome, 'unsupported');
  assert.equal((await check('superseded', notice, 'new')).decision.replacement_source_id, 'new');
  assert.equal((await check('withdrawn', 'A correction to Example report 2024 was withdrawn.')).outcome, 'unsupported');
  const move = await check('moved', 'Download Example report 2024');
  assert.equal(move.outcome, 'verified');
  assert.equal(move.memo.link_sha256, file.sha256);
  applyEditorialDecision(records, file, { ...original }, move.decision);
  assert.equal(records.sources[0].artifact_url, targetUrl);
  assert.equal(records.publications[1], next);
  const reloaded = keepReviewedEdition(file, { ...file, artifact_url: original.url });
  const rerun = { ...original };
  applyAcceptedLocation(rerun, reloaded);
  assert.equal(rerun.url, targetUrl);
  const stale = { ...original };
  applyAcceptedLocation(stale, { ...reloaded, version: '2025' });
  assert.deepEqual(stale, original);
});

test('only eligible cloud runs get one allowance and a timeout retains its full reservation', async () => {
  const limit = await reviewAllowance(env, now(), runs);
  assert.equal(limit, 140000);
  assert.equal(await reviewAllowance({ ...env, GITHUB_RUN_ATTEMPT: '2' }, now(), runs), 0);
  assert.equal(await reviewAllowance({ ...env, GITHUB_RUN_ID: '12' }, now(), runs), 0);
  const full = { ...env, ATLAS_REVIEW_ALLOWANCE_MICROS: '21000000' };
  const daily = await reviewAllowance({ ...full, GITHUB_EVENT_NAME: 'workflow_dispatch' }, now(), runs);
  assert.equal(daily, 203225);
  assert.ok(5 * await reviewAllowance(full, now(), runs) + 31 * daily <= Number(full.ATLAS_REVIEW_ALLOWANCE_MICROS));
  let requests = 0;
  const send = async () => { requests++; throw new Error('Timeout'); };
  const meter = reviewMeter(26000);
  await assert.rejects(meter.call('research', {}, send), /Timeout/);
  await assert.rejects(meter.call('edit', {}, send), /unavailable/);
  await assert.rejects(meter.call('search', {}, send), /unavailable/);
  const disabled = await cloudReview({ env: { ...env, ATLAS_EDITOR_TIER: '' }, now, connect: send, fetchImpl: send });
  assert.equal((await disabled.review({})).outcome, 'deferred');
  assert.equal(requests, 1);
});

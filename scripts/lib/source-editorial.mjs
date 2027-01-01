import { createHash } from 'node:crypto';
import { parse } from 'node-html-parser';
import { createStrictConditionalFetch } from './strict-conditional-fetch.mjs';
import { assertOfficialSourceUrl } from './source-url-policy.mjs';
import { evaluateSourceRecovery } from './source-recovery.mjs';
import { attestConsumedPublisherStream } from './source-check-receipts.mjs';

const hash = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const normalize = text => String(text || '').replace(/\s+/g, ' ').trim();
const words = text => ' ' + normalize(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
const mentions = (text, term) => Boolean(term && words(term).trim() && words(text).includes(words(term)));
const unavailable = () => { throw new Error('Insufficient official evidence'); };

// Constrain every hop to this publisher. A shared code host is only usable
// for a registered repository and is never a search domain.
export function publisherAccess(source, options = {}) {
  const scope = url => /(^|\.)(github\.com|githubusercontent\.com)$/.test(url.hostname)
    ? url.hostname + '/' + url.pathname.replace(/^\/(repos\/)?/, '').split('/').slice(0, 2).join('/')
    : url.hostname;
  const allowed = new Set([source.url, source.inventory].map(input => scope(assertOfficialSourceUrl(input))));
  const domains = [...allowed].filter(domain => !domain.includes('/'));
  function check(input) {
    const url = assertOfficialSourceUrl(input);
    if (!allowed.has(scope(url)) || url.hash || url.search) unavailable();
    return url;
  }
  check(source.url);
  check(source.inventory);
  const read = createStrictConditionalFetch({ ...options, githubToken: '', urlPolicy: check });
  return { domains, check, read };
}

async function download(access, url, limit) {
  access.check(url);
  const response = await access.read(url, { signal: AbortSignal.timeout(25000), size: limit });
  if ([404, 410].includes(response.status)) throw Object.assign(new Error('Missing publisher resource'), { status: response.status });
  if (response.status !== 200 || !response.body) unavailable();
  const enforceLimit = size => {
    if (size > limit) throw Object.assign(new Error('Insufficient official evidence'), { code: 'ERR_PUBLISHER_SIZE' });
  };
  enforceLimit(Number(response.headers.get('content-length')));
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    enforceLimit(length);
    chunks.push(chunk);
  }
  if (!length) unavailable();
  const bytes = Buffer.concat(chunks);
  const location = response.url || url;
  access.check(location);
  attestConsumedPublisherStream(response, bytes);
  return { bytes, evidence: { url: location, sha256: hash(bytes), byte_length: length } };
}

async function pageAt(access, url) {
  // Only the isolated OLIR example registers a workbook page. Its January 1
  // response was 534,943 bytes after decompression, before stripping scripts.
  const workbook = url === access.workbookPage;
  const { bytes, evidence } = await download(access, url, workbook ? 1024 * 1024 : 512 * 1024);
  const page = parse(bytes.toString('utf8'));
  for (const item of page.querySelectorAll('script, style, template, noscript, [hidden]')) item.remove();
  const body = page.querySelector('main') || page;
  const text = normalize(body.structuredText);
  const links = [];
  for (const node of body.querySelectorAll('a[href]')) {
    try {
      const href = new URL(node.getAttribute('href'), evidence.url).href;
      access.check(href);
      const link = { url: href, title: normalize(node.text).slice(0, 240) };
      // Several cards use the same "Learn more" label. Bind a short verbatim
      // description to its own link, without identifying the expected answer.
      if (workbook && node.parentNode.querySelectorAll('a[href]').length === 1) {
        const context = normalize(node.parentNode.structuredText);
        if (context.length <= 240 && context !== link.title && text.includes(context)) link.context = context;
      }
      links.push(link);
    } catch { /* Unapproved destinations never enter the request. */ }
  }
  if (!text) unavailable();
  return { evidence, text, links };
}

const limitedPage = page => ({ url: page.evidence.url, text: page.text.slice(0, 9000), links: page.links.slice(0, 60) });
const statusWords = { superseded: /\bsuperseded by\b/i, withdrawn: /\bwithdrawn\b/i, rescinded: /\brescinded\b/i, updated: /\b(updated|revised)\b/i };
const ambiguous = /\b(no|not|never|formerly|unless|draft|proposes?|will|would|may|could|planned|pending|intends?|scheduled|partially|except|reinstated|if|or|proposed|only|other)\b/i;

function verifyStatement(source, proposal, page, replacements, inventory) {
  const { action, quote, date, replacement_id } = proposal;
  const passage = normalize(quote);
  if (!passage || passage.length > 600 || !page.text.includes(passage) || proposal.edition !== source.edition ||
      proposal.source_id !== source.id || proposal.notice_url !== page.evidence.url) unavailable();
  if (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
      date > new Date().toISOString().slice(0, 10) || !passage.includes(date))) unavailable();
  const cited = { action, source_id: source.id, edition: source.edition, prior_url: source.url,
    notice: { ...page.evidence, passage }, ...(date ? { effective_date: date } : {}) };
  if (action === 'moved') {
    if (date || replacement_id) unavailable();
    return cited;
  }
  // Require the complete statement. A fragment such as "superseded by"
  // inside "not superseded by" can never establish lifecycle.
  const sentences = [...new Set([page, inventory].filter(Boolean).flatMap(item => item.text.split(/(?<=[.!?])\s+(?=[A-Z0-9])/)))];
  const aboutEdition = text => mentions(text, source.title) && mentions(text, source.edition);
  const claims = sentences.filter(line => aboutEdition(line) && (Object.values(statusWords).some(re => re.test(line)) ||
    /\b(active|in force|current|reinstated|remains|valid)\b/i.test(line)));
  if (claims.length !== 1 || claims[0] !== passage || ambiguous.test(passage) ||
      !Object.hasOwn(statusWords, action) || !statusWords[action].test(passage) ||
      Object.entries(statusWords).some(([key, re]) => key !== action && re.test(passage))) unavailable();
  const subject = passage.slice(0, passage.search(statusWords[action]));
  const edition = words(source.title + (mentions(source.title, source.edition) ? '' : ' ' + source.edition));
  if (!aboutEdition(subject) || !/\b(?:was|is|has been)\s+$/i.test(subject) ||
      words(subject.replace(/\b(?:was|is|has been)\s+$/i, '').replace(/^The\s+/i, '')) !== edition ||
      (passage.match(/\b\d{4}-\d\d-\d\d\b/g) || []).some(day =>
        day !== source.edition && day > new Date().toISOString().slice(0, 10))) unavailable();
  if (action === 'superseded') {
    const [before, after] = passage.split(statusWords.superseded);
    const next = replacements.find(row => row.id === replacement_id);
    if (!aboutEdition(before) || !next || !mentions(after, next.title) || !mentions(after, next.edition)) unavailable();
    cited.replacement_source_id = next.id;
  } else if (replacement_id) unavailable();
  return cited;
}

// A reviewer can select evidence, never provide HTML, bytes, executable
// instructions, a free-form record edit or a new authority.
export async function investigateSource({ source, replacements = [], previous, providers, access = publisherAccess(source) }) {
  let inventory;
  if (source.inventory !== source.url) {
    try { inventory = await pageAt(access, source.inventory); }
    catch (error) { if (![404, 410].includes(error.status)) throw error; }
  }
  const input = { source, replacements, ...(inventory ? { inventory: limitedPage(inventory) } : {}) };
  const fingerprint = hash(JSON.stringify([1, source, replacements, inventory?.text, inventory?.links]));
  let page = inventory;
  if (previous?.fingerprint === fingerprint) {
    if (previous.extra_url) page = await pageAt(access, previous.extra_url);
    if (!previous.extra_url || page.evidence.sha256 === previous.extra_sha256) {
      if (!previous.link || (await download(access, previous.link, 32 * 1024 * 1024)).evidence.sha256 === previous.link_sha256) {
        return { outcome: 'reused', memo: previous };
      }
    }
    page = inventory;
  }
  let proposal = inventory ? await providers.research(input) : { action: 'unknown' };
  const memo = { fingerprint };
  if (proposal.action === 'unknown' && access.domains.length) {
    const suggestion = await providers.search({ source, domains: access.domains });
    if (suggestion.notice_url && suggestion.notice_url !== page?.evidence.url && suggestion.notice_url !== source.url) {
      page = await pageAt(access, suggestion.notice_url);
      memo.extra_url = suggestion.notice_url;
      memo.extra_sha256 = page.evidence.sha256;
      proposal = await providers.research({ ...input, notice: limitedPage(page) });
    }
  }
  if (proposal.action === 'unknown') return { outcome: 'unknown', memo };
  let decision;
  let artifact;
  try {
    decision = verifyStatement(source, proposal, page, replacements, inventory);
    if (['moved', 'updated'].includes(decision.action)) {
      const link = page.links.find(row => row.url === proposal.target_url);
      if (!link || link.url === source.url || !link.title || !decision.notice.passage.includes(link.title)) unavailable();
      artifact = await download(access, link.url, 32 * 1024 * 1024);
      memo.link = link.url;
      memo.link_sha256 = artifact.evidence.sha256;
      const same = source.sha256 === artifact.evidence.sha256 && source.bytes === artifact.evidence.byte_length;
      if (same !== (decision.action === 'moved')) unavailable();
      decision.link = link;
      decision.artifact = artifact.evidence;
    } else {
      if (proposal.target_url) unavailable();
      const event = { status: decision.action === 'superseded' ? 'superseded' : 'retired',
        source_url: decision.notice.url, locator: decision.edition, publisher_text: decision.notice.passage,
        evidence_sha256: decision.notice.sha256, replacement_source_id: decision.replacement_source_id };
      evaluateSourceRecovery(source, { publisher_lifecycle: event, known_source_ids: replacements.map(row => row.id) });
    }
  } catch (error) {
    if (error.message !== 'Insufficient official evidence') throw error;
    return { outcome: 'unsupported', memo };
  }
  const review = await providers.edit({ ...input, ...(page !== inventory ? { notice: limitedPage(page) } : {}), proposal: decision });
  if (review.verdict !== 'confirm' || review.source_id !== source.id || review.edition !== source.edition ||
      review.action !== decision.action || normalize(review.quote) !== decision.notice.passage) {
    return { outcome: 'disputed', memo };
  }
  return { outcome: 'verified', decision: { ...decision, fingerprint }, bytes: artifact?.bytes, memo };
}

export function reviewCase(registry, artifact, url, status) {
  const pub = registry.publications?.find(row => row.id === artifact?.publication_source_id);
  if (![404, 410].includes(status) || !pub || pub.id.startsWith('dod-zt-') || pub.access_status !== 'public' ||
      !['publisher', 'publisher_supplement', 'government_mapping'].includes(pub.authority_class) || !pub.catalog_browse_url || !pub.version || !pub.owner ||
      !/^(active|draft)$/.test(pub.lifecycle_status) || artifact.lifecycle_status !== pub.lifecycle_status ||
      !artifact.version || artifact.artifact_url !== url || !/^sha256:[a-f0-9]{64}$/.test(artifact.sha256) ||
      !Number.isSafeInteger(artifact.byte_length) || artifact.byte_length < 1) return;
  const identity = row => ({ id: row.id, title: row.display_name || row.name, edition: row.version });
  const source = { ...identity(pub), edition: artifact.version, artifact_id: artifact.id, file: artifact.name, publisher: pub.owner,
    parser: artifact.parser, parser_version: artifact.parser_version,
    url, inventory: pub.catalog_browse_url, status, sha256: artifact.sha256, bytes: artifact.byte_length };
  const replacements = registry.publications.filter(row => row.id !== pub.id && row.owner === pub.owner &&
    row.authority_class === 'publisher' && row.lifecycle_status === 'active' && row.version && row.access_status === 'public')
    .map(identity).sort((a, b) => a.id.localeCompare(b.id));
  return { source, replacements, previous: registry.quarantine?.find(row => row.id === artifact.id)?.editorial };
}

// Called inside the source's rollback boundary. A review can only change the
// linked edition. History remains available even after a second move.
export function applyEditorialDecision(registry, art, resolution, decision) {
  const pub = registry.publications.find(row => row.id === art.publication_source_id);
  if (!pub || pub.id !== decision.source_id || art.version !== decision.edition ||
      art.artifact_url !== decision.prior_url || resolution.url !== decision.prior_url) unavailable();
  const file = decision.artifact;
  if (file) {
    if (decision.action === 'updated' && !resolution.workbook) unavailable();
    if (decision.action === 'moved' && (file.sha256 !== art.sha256 || file.byte_length !== art.byte_length)) unavailable();
    resolution.url = file.url;
  } else {
    const primary = registry.artifacts.filter(row => row.publication_source_id === pub.id && row.source_role === 'primary_data');
    if (primary.length !== 1 || primary[0].id !== art.id || pub.version !== art.version) unavailable();
  }
  const lifecycle = decision.action === 'superseded' ? 'superseded' : 'historical';
  const evidence = { ...decision, artifact_id: art.id, prior_sha256: art.sha256, prior_bytes: art.byte_length };
  function revise(row) {
    if (row !== art && (row.id !== pub.id || row.version !== pub.version ||
        row.version !== art.version || (file && row.artifact_url !== decision.prior_url && row.catalog_browse_url !== decision.prior_url))) return row;
    const metadata = { ...row.metadata, editorial_history: [...(row.metadata?.editorial_history || []), evidence] };
    if (file) return { ...row, metadata,
      ...(row.artifact_url === decision.prior_url ? { artifact_url: file.url } : {}),
      ...(row.catalog_browse_url === decision.prior_url ? { catalog_browse_url: file.url } : {}) };
    metadata.transition_note = decision.notice.passage;
    return { ...row, lifecycle_status: lifecycle, metadata,
      ...(!row.catalog_browse_url || row.catalog_browse_url === decision.prior_url ? { catalog_browse_url: decision.notice.url } : {}),
      ...(row.eligibility_status === 'eligible' ? { eligibility_status: 'limited' } : {}) };
  }
  // The hydration snapshot shares unselected rows. Replace those arrays
  // instead of mutating their members, including on failed transactions.
  registry.publications = registry.publications.map(revise);
  if (registry.sources) registry.sources = registry.sources.map(revise);
  Object.assign(art, revise(art));
}

export function applyAcceptedLocation(resolution, art) {
  const history = art?.metadata?.editorial_history;
  const latest = history?.at(-1);
  if (!latest || latest.source_id !== art.publication_source_id || latest.artifact_id !== art.id ||
      !history.some(row => row.prior_url === resolution.url && row.edition === art.version) || latest.edition !== art.version) return;
  if (!latest.artifact) {
    if ((art.lifecycle_status === 'historical' && ['withdrawn', 'rescinded'].includes(latest.action) ||
        art.lifecycle_status === 'superseded' && latest.action === 'superseded') &&
        art.artifact_url === latest.prior_url &&
        latest.prior_sha256 === art.sha256 && latest.prior_bytes === art.byte_length) resolution.retainedEdition = true;
    return;
  }
  if (art.artifact_url === latest.artifact.url && ['updated', 'moved'].includes(latest.action) &&
      (latest.action !== 'moved' || (latest.prior_sha256 === latest.artifact.sha256 && latest.prior_bytes === latest.artifact.byte_length))) {
    publisherAccess({ url: latest.prior_url, inventory: latest.notice.url }).check(art.artifact_url);
    resolution.url = art.artifact_url;
  }
}

// Rebuilding the register from the retained inventory must not put the
// broken link or the old lifecycle back on the next run.
export function keepReviewedEdition(existing, next) {
  const history = existing.metadata?.editorial_history;
  const latest = history?.at(-1);
  if (!latest || existing.id !== next.id || existing.version !== next.version || latest.edition !== next.version ||
      ![latest.source_id, latest.artifact_id].includes(next.id) ||
      (next.sha256 && next.sha256 !== existing.sha256) ||
      (next.artifact_url !== existing.artifact_url && !history.some(row => row.prior_url === next.artifact_url))) return next;
  for (const field of ['artifact_url', 'catalog_browse_url', 'lifecycle_status', 'eligibility_status']) {
    if (Object.hasOwn(existing, field)) next[field] = existing[field];
  }
  return next;
}

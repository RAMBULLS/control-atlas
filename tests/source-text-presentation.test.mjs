import { publishedReferenceDestination, submittedReferenceDestination, PSSCRM_WORKBOOK } from "../src/shared/published-reference-destinations.mjs";
import { readableSourceParagraphs } from "../src/shared/source-text-presentation.mjs";
import assert from "node:assert/strict";
import test from "node:test";

import {
  buildExactSourceListPresentation,
  buildSourceTextPresentation,
  isValidSourceTextPresentation,
} from "../src/shared/source-text-presentation.mjs";

test("verified publisher parts retain assignments and punctuation at their original offsets", () => {
  const parts = ["[Assignment: reviewer] checks the account;", "The result is recorded."];
  const text = parts.join(" ");
  const result = buildExactSourceListPresentation(text, parts);
  assert.equal(isValidSourceTextPresentation(text, result), true);
  assert.deepEqual(result.blocks[0].items.map(({ start, end }) => text.slice(start, end)), parts);
  assert.equal(buildExactSourceListPresentation(text, parts.toReversed()), null);
});

test("source text presentation preserves explicit procedures and shell snippets", () => {
  const text = [
    "1. Open the configuration file.",
    "2. Set the required value.",
    "# systemctl restart rsyslog",
  ].join("\n");
  const presentation = buildSourceTextPresentation(text);

  assert.deepEqual(presentation, {
    version: 1,
    blocks: [
      { kind: "list", ordered: true, items: [{ start: 3, end: 31 }, { start: 35, end: 58 }] },
      { kind: "code", start: 59, end: 86, language: "shell" },
    ],
  });
  assert.equal(isValidSourceTextPresentation(text, presentation), true);
});

test("source text presentation extracts an inline command without rewriting surrounding text", () => {
  const text = "At the command prompt, run the following command: # rpm -V package | grep bad If the command returns output, this is a finding.";
  const presentation = buildSourceTextPresentation(text);
  const code = presentation.blocks.find((block) => block.kind === "code");

  assert.equal(text.slice(code.start, code.end), "# rpm -V package | grep bad");
  assert.equal(isValidSourceTextPresentation(text, presentation), true);
});

test("source text presentation extracts clear inline file procedures and configuration", () => {
  const text = "Navigate to and open: /etc/example.conf Create the file if it does not exist. Set the contents of the file as follows: # example configuration input(type=\"imfile\")";
  const presentation = buildSourceTextPresentation(text);
  const list = presentation.blocks.find((block) => block.kind === "list");
  const code = presentation.blocks.find((block) => block.kind === "code");

  assert.equal(list.ordered, false);
  assert.equal(list.items.length, 3);
  assert.equal(text.slice(code.start, code.end), "# example configuration input(type=\"imfile\")");
  assert.equal(isValidSourceTextPresentation(text, presentation), true);
});

test("source text presentation leaves ambiguous prose as a paragraph", () => {
  const text = "Configure the service according to local policy and verify the result.";
  assert.deepEqual(buildSourceTextPresentation(text), {
    version: 1,
    blocks: [{ kind: "paragraph", start: 0, end: text.length }],
  });
});

test('long prose gains reading breaks while preserving every source character', async () => {
  const source = 'Define the types of accounts allowed and prohibited within the system. Create accounts according to approved procedures and document the assigned users and their responsibilities. Specify authorized users, membership, privileges, and access authorization for each account. Authorize access based on a valid need and the system security plan. Monitor the use of accounts and report unexpected activity to the designated owner. Disable accounts that are expired, inactive, or no longer associated with an authorized user.';
  const paragraphs = readableSourceParagraphs(source);
  assert.ok(paragraphs.length >= 5);
  assert.equal(paragraphs.join(' '), source);
  const code = '# command --a 1\n# command --b 2';
  assert.deepEqual(readableSourceParagraphs(code), [code]);
});


test('CCI citations resolve only retained control editions and never substitute current assessment procedures', () => {
  const control = { title: 'NIST SP 800-53 Revision 5', version: '5', index: 'IA-5 (2) (b) (1)', location: 'http://csrc.nist.gov/publications/PubsSPs.html' };
  const present = publishedReferenceDestination(control, id => id === 'nist-800-53:IA-5.2');
  assert.equal(present.node, 'nist-800-53:IA-5.2');
  assert.equal(present.purpose, 'Control requirement');
  const missing = publishedReferenceDestination(control, () => false);
  assert.equal(missing.node, '');
  assert.equal(missing.fallback, 'https://csrc.nist.gov/pubs/sp/800/53/r5/upd1/final');
  for (const reference of [{ ...control, version: '3' }, { ...control, version: '4' }, { ...control, title: 'NIST SP 800-53A', version: '1' }]) {
    const result = publishedReferenceDestination(reference, () => { throw new Error('Older editions cannot consult current targets'); });
    assert.equal(result.node, '');
    assert.match(result.note, /edition is not retained/);
    assert.equal(result.purpose, reference.title.endsWith('53A') ? 'Assessment procedure' : 'Control requirement');
    assert.ok(result.label.includes(reference.title));
    assert.ok(!result.fallback.includes('PubsSPs'));
  }
  assert.equal(publishedReferenceDestination({ title: 'Unknown publication' }), null);
});


test('submitted workbook access binds the exact retained publisher file without changing its citation', () => {
  const source = { id: 194, artifact_url: PSSCRM_WORKBOOK.original, sha256: PSSCRM_WORKBOOK.sha256 };
  for (const artifact_url of [PSSCRM_WORKBOOK.original, PSSCRM_WORKBOOK.url]) {
    const citation = { ...source, artifact_url };
    const before = structuredClone(citation);
    assert.equal(submittedReferenceDestination(citation).url, PSSCRM_WORKBOOK.url);
    assert.match(submittedReferenceDestination(citation).label, /publisher repository/);
    assert.deepEqual(citation, before);
    assert.equal(submittedReferenceDestination({ ...citation, sha256: 'sha256:' + '0'.repeat(64) }), null);
  }
  const next = 'https://example.org/next-edition.xlsx';
  assert.equal(submittedReferenceDestination({ ...source, artifact_url: next }).url, next);
  assert.equal(submittedReferenceDestination({ ...source, id: 195 }).url, source.artifact_url);
  assert.equal(submittedReferenceDestination({ id: 194, artifact_url: 'javascript:invalid' }), null);
});

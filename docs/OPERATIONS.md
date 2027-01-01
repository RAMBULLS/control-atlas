# Control Atlas Operations, Verification, and Release

- **Owner:** Engineering and Reliability
- **Status:** Canonical
- **Last reviewed:** 2026-12-27
- **Supersession:** Update this contract and the corresponding package scripts or workflows in the same approved change.

## Unattended weekly source refresh

The Wednesday refresh runs at 07:17 UTC, or through the `refresh` dispatch on
`main`. It fetches only admitted publisher destinations. Exact host and GitHub
repository rules apply before requests and redirects; refreshed datasets cannot
expand that authority. Source discovery and version changes must retain publisher
evidence and pass independent inventory reconciliation and baseline checks.

### Missing publisher files

When an eligible registered public file returns 404 or 410 during hydration,
check its publisher inventory. The researcher uses OpenAI Responses with
GPT-6.1 Terra and can consult one publisher-scoped search if the inventory is
inconclusive. Atlas retrieves the notice and the linked file under the existing
source policy. Gemini 4 Hydrogen reviews the proposal independently.
Neither role can change a source, write to GitHub or run a command.

A move requires matching accepted bytes and digest. A changed workbook needs
an explicit update and the native workbook checks. Supersession requires a
registered replacement from that publisher. A withdrawal or rescission keeps
the prior edition, its citations and dates. A failed check leaves the original
incident in place. The next refresh compares the evidence before repeating a
disputed review. Other source adapters keep their existing admission rules.

The cloud route stays inactive until both dedicated clients are available in
the refresh step, approved prepaid coverage is verified through the UTC date
in `ATLAS_REVIEW_COVERED_THROUGH`, `ATLAS_EDITOR_TIER` is `unbilled` and
`ATLAS_REVIEW_ALLOWANCE_MICROS` records the approved monthly list-value
allowance in millionths of a dollar. Use only dedicated, restricted project
identities with no paid fallback. No developer credentials belong in this job.
The SDKs use the runner's project bindings. The repository ships without them.

The first scheduled run on each Wednesday draws from 70% of the monthly
allowance. Manual dispatches share the other 30% across 31 UTC days.
If that daily share cannot cover even the researcher's minimum reservation,
Atlas divides the same pool among the first dispatch dates of the month,
allowing one full editor reservation per share where possible. For example,
1,000,000 microdollars gives the first two dispatch dates 150,000 each.
Only the first dispatch of this workflow on each eligible date can use a
share. Cancelled runs still count and reruns cannot spend another share.
Every request reserves capacity first. Incomplete
usage records keep the reservation. The summary shows usage and the conservative
list value including reservations. Missing access, incomplete run history or
insufficient capacity defer the question and leave ordinary refreshes running.

For launch only, set `ATLAS_REVIEW_EXAMPLE` to `olir-205` for one manual
refresh. If there is no live case, the same roles can identify the registered
workbook from its submitter page. Only this registered page allows up to
1 MiB of decoded HTML. Other review pages retain the 512 KiB limit. Short
single-link descriptions distinguish repeated button labels. The example
checks the workbook's final URL and accepted digest and never writes a
publication. Read the source review and processing summaries in the refresh
job. A configured route with zero calls is not proof. Check the reported
failure category before retrying on an eligible date. Clear the example
setting after the check.

### Source admission and publication

The SP 800-53 refresh resolves NIST's publisher commit and discovers the Low,
Moderate, High, and Privacy profiles through its official repository API.
`data/nist-800-53b-profile-manifest.json` records their exact bytes, import
locators, and discovered-versus-ingested control selections alongside the
catalog edition. Unknown profiles or selectors, duplicate selections, mismatched
editions, and incomplete membership stop that source transaction. The catalog
and profile manifest roll back together. `verify:discovery` checks reconciliation,
`verify:manifests` checks evidence binding, and `check:oscal` downloads and validates
the recorded immutable profiles and their imported catalog with the NIST CLI.
Internal normalized baseline records continue to use the separate AJV gate.

The refresh first compares the retrieved data and publisher evidence with the
reviewed commit. A revalidated copy of the same bytes and a new receipt time
alone can stay quiet. A change to the evidence scope, source URL, bytes or
validation result requires a build. The 21-day publication interval applies
to each automatically checked source whose published check date can advance.
The first check is eligible immediately. Losing a date or moving it backwards
requires validation. A held date alone cannot trigger a release. A pinned
download date remains separate from a publication check.

Before skipping the generated site, the refresh also checks for pending
catalog baseline changes, adoption of reviewed data and confirmed historical
retirements. These can change the final record even on a quiet fetch. The
normal build and reconciliation checks run before final acceptance in each
case. A failure to select the build records the failed task in the run report.

Catalog bundle synchronization runs before generated records exist on a
clean checkout. Use the registered OSCAL aliases and the artifacts admitted
in this refresh. Keep the reviewed publication and inventory when updating
references. The 53A PDF is a reconciliation source only.

Each source owns a bounded set of outputs. A failed candidate restores that
source's previously accepted files and records quarantine; unrelated sources
continue. Final validation checks the combined candidate before publication.
The run report at `.local/source-refresh-results.json` records accepted and
quarantined sources. `tools/report-refresh-alerts.mjs` creates, updates or reopens
one generated GitHub issue per quarantined source. The eight known DoD CIO
Zero Trust access-denial/unavailable cases share one publisher follow-up, reusing
the oldest affected incident; every file keeps its own result, dates and quarantine.
Other failures keep their own alerts. When the combined report completes,
an explicitly accepted file can close its own prior alert. The shared publisher
alert stays open until all eight files have explicit acceptance in the same
completed report. Missing or untouched results never imply recovery.
Alert delivery errors fail the job.
Nightly sweeps and weekly refreshes have separate incident labels, so an
unrelated successful schedule cannot close a failed refresh's alert. Disabling
repository Issues fails the alert job instead of silently degrading to a warning.

Refresh health measures faithful handling of publisher material, not perfection
of the publisher's metadata. Unchanged official content is healthy; the shared
HTTP cache revalidates responses instead of treating publication age as failure.
NIST discovery retains assets from unavailable pages with an explicit retention
reason. NARA keeps previously disclosed missing detail pages visible, while loss
of any previously accepted detail blocks the candidate. OLIR submissions without
importable mappings remain individually recorded and quarantined; they do not
block unrelated mappings. Previously imported mappings remain protected.
If an existing OLIR submission cannot be fetched, its exact accepted mapping
bytes and original provenance are retained. Separate `refresh_status`,
`refresh_error` and `latest_retrieval_attempts` fields disclose the failed check;
`retained_count` reports these submissions. Successful retrieval replaces the
retained version and clears those fields automatically. Retention does not admit
the submitter's external host into the official-source fetch allowlist.
How retained submissions affect the source issue is described under Refresh
decisions and health below.

NIST OLIR registers developer-hosted mappings; an official catalog entry does
not make its assertions NIST-authored or NIST-endorsed. The
[catalog](https://csrc.nist.gov/projects/olir/informative-reference-catalog) validates
submission requirements, and the [FAQ](https://csrc.nist.gov/projects/olir/faqs)
explicitly describes developer hosting. Registered artifact paths for submissions
are granted per submission from the current NIST detail response, within audited
public hosting services. GitHub discovery stays within the registered directory
and branch; other directories remain outside the grant. SCF content-host redirects
preserve the registered path, and Google export redirects preserve the registered
document ID. New filenames within a registered GitHub directory need no code edit.
Zenodo DOI redirects preserve the registered record ID. Discovery starts only
from the NIST detail's submission or JSON artifact URL; reference publication
pages cannot supply substitute mappings or unrelated workbooks.
For the registered Infoblox CSF 2.0 submission, follow the named download
only when the registered page links it. Its redirect may lead to the reviewed
workbook. Other files on that page are unrelated. Keep source rows with no
counterpart in `unpaired_focal_rows`, outside the relationship list. The
P-SSCRM 2.0 crosswalk has a reviewed copy in its publisher's repository.
A missing original or a refused redirect can use that exact copy only when
the path, byte length and SHA-256 match. The redirect stays blocked. Both
the original citation and the recovered location use the same digest check
in the reader.

Hydration counts the native units defined by each workbook. Verify the
submitted bytes and any derived map before reporting a relationship count.
A changed CSF transition workbook replaces the stored rows in the same
transaction as its source receipt. Both CSF editions must resolve, including
function and category scopes. An unpaired outcome needs its publisher note
and creates no edge. A changed catalog, damaged output or changed workbook
forces extraction. A fresh retrieval of identical bytes can reuse verified
rows. An import date can advance independently of the publisher file date.

Workbook ingestion reads every sheet with relationship headers, preserves sheet
and row locators, and stores strength and explanation separately from relationship
type. Spreadsheet presentation objects are excluded from cell-data parsing.
Registered public landing pages may expose structured downloads or explicit
relationship tables. Discovery grants only linked artifact locations on audited
hosts; it does not grant arbitrary redirects or sibling paths. CSV parsing
preserves quoted commas and multiline cells. HTML extraction preserves the
published framework identifiers and row or paragraph locators. Its
`extraction_scope: published_html_relationships` means only the relationships
actually printed on that page, which may be a publisher-selected subset. It is
not a claim that the complete registered crosswalk is available.

Each manifest entry records `availability`: structured artifact, published HTML
relationships, access restricted, download replaced by HTML, no public mapping
discovered, retrieval failure, parse failure, or outside the active catalog/Final
scope. These are observations, not guesses about unpublished material. The
weekly run retries applicable entries, including previously unavailable ones.
Within a run, each artifact gets at most one delayed retry for rate limiting,
server/network failures, or HTML returned at a workbook URL. Both attempts remain
in its retrieval evidence and count toward the existing request ceiling.
Persistent failures retain accepted data; authentication failures and retired
downloads do not trigger retries. `unexpected_html_response` distinguishes a
bad workbook response from a redirect to a generic download page.
It never fills out publisher forms, bypasses authentication, or substitutes a
current workbook for an older registered download that redirects to a generic
page. A previously accepted mapping remains protected by retention and admission
checks regardless of its current availability.

Recurring identical source alerts retain their original issue and occurrence
link; changed diagnostics, new failures and recovery update the issue. Each
subprocess has a 15-minute deadline and preserves failure diagnostics.

Audited repository transfers resolve IBM/compliance-trestle to
oscal-compass/compliance-trestle and mitre/caldera to apache/caldera. GitHub's
repository API supplies that transfer evidence; arbitrary redirects do not expand
the allowlist. The existing public DoD RAI Toolkit summary is admitted at
`https://rai.acqbot.com/executive-summary`; official Army UTP 3-10.4 identifies
that toolkit in its AI guidance. Assessment application routes remain outside
the fetch boundary.

After repository verification and SBOM generation, a repository-scoped GitHub
App creates a ready PR on `automation/source-refresh`. Independent PR CI and
security runs must pass for its current commit. The merge workflow verifies the
App author, branch, allowed JSON paths and clean merge state, then requests a
squash merge of that exact SHA. Routine validated refreshes need no human review;
failed checks, blocked branch protection and quarantined sources remain visible
for intervention. Production deployment follows the normal validated `main`
artifact path. Success of the refresh job records completion of source
processing. Confirm the App PR merged and the deployed `release.json`
carries the resulting commit and source timestamp before reporting
publication. A rejected data PR leaves the last live edition in place.

Configure `REFRESH_APP_CLIENT_ID` and `REFRESH_APP_PRIVATE_KEY` for the
`control-atlas-source-refresh` App, installed only on this repository with contents
and pull-request write permissions. The refresh job uses its separate Actions
token for source requests and issue alerts; it obtains the App token only after
validation. Required branch protections remain binding.

### Following a change through the refresh

The first run without an accepted proof collects the inputs and processes them.
Later runs start from the completed ingestion manifest on the reviewed commit.
`scripts/lib/accepted-inputs.mjs` binds an individual result to the processor,
its inputs and its outputs. `input_proofs` stores digests only. The refresh log
reports reuse, and `reused_inputs` identifies the source or local projection
that skipped work. These are units of processing. A single publication can
supply several. A quiet run can discard its telemetry. Until a normal data
publication carries a new proof, a miss safely repeats the affected work.

For a publisher response, first enforce the existing destination and retrieval
rules, then fingerprint the bytes. Reuse an accepted projection only on a full
match. A publisher check still needs its own successful receipt. Independent
discovery, archive completeness guards, expiry and recovery run on their own
evidence. A failed attempt loses its provisional results. The next refresh
tries the source again while the site retains the last accepted version.

OLIR uses the response digest to reuse linked-file discovery and repository
listings. The next request still checks each selected child. FedRAMP uses one
catalog writer for refresh and standalone generation. The fetch test runs both
production normalizers on isolated files and checks the resulting bytes twice.

The resource directory checks the approved repository name, default branch
and archive flag before requesting a release or README. The project portal
and its code repository can have different URLs. Treat each tool separately.
The normalizer used for publication also prepares the profile before hashing
it. An unchanged profile can therefore survive the final cleanup, including
the omission of undocumented fields. A damaged summary invalidates that
profile without discarding a sound copy of the README.

An archived repository moves to the historical lane with a warning. If it
reopens, use the reviewed lane from the candidate manifest. Keep a historical
entry historical. Report the date of the last push separately from the
directory review and any older compatibility notes. A push cannot establish
that a tool is maintained.

For a change to a refresh adapter, exercise the following cases offline using
the same entry point as the scheduled run.

- Revalidate identical bytes. Verify the decoder stays idle and the prior
  import date stays put. A changed child must still be picked up.
- Correct a value without changing the number of records. Verify the changed
  input updates the affected projection.
- Add and remove publisher identities. Compare actual sets, including changes
  that leave the total unchanged. Exercise the source's retention policy.
- Break a response, keep the accepted data and check date, and then recover
  from a valid response without editing a baseline.
- Change a processor dependency or damage an output. Verify the old proof
  cannot skip the required work.

SP 1800-35 can add build pages within its admitted publication. Each build
needs both the architecture and guide at their exact NIST locations, pinned
to the observed publisher commit and matched to the independent inventory.
Removed pairs remain historical evidence. A new host or publication requires
a separate admission decision.

## Refresh decisions and health

A large count change is not proof of corruption, and a small one is not proof of
health. A candidate outside the accepted count band is accepted only with
evidence it did not write about itself:

- the publisher revision proves itself (new version, new downloaded bytes,
  complete identity reconciliation); or
- the publisher's own inventory reconciles to the candidate exactly (for DISA,
  every listed publication ingested, none failed or missing) and no more than
  the policy's removal ceiling (default 5 percent) of previously accepted
  identities disappeared.

Anything else is quarantined, and the issue states how many identities were
added, removed and changed. Mass removal is never accepted on a count match.

Reviewed commits can change data without going through refresh (for example a
fix that ingests more publications). The committed data is what production
serves, so refresh adopts it as the reference, still subject to the record floor
and independent-inventory rules, and records the adoption in
`data/source-change-log.json`. A stale baseline can no longer fail every later
refresh.

Every accepted change is written to `data/source-change-log.json` by the run
that accepted it: catalog, previous and current identity (count, checksum,
publisher version when the publisher exposes one), added, removed and changed
counts, lifecycle transitions and accepted time. A field is `null` when it was
not measured. No publisher version is ever invented. The admission gate
recomputes the log and rejects a pull request whose log does not match.

`changed_count` counts records whose own content changed. With
`content_excluding_provenance_and_receipts`, changes confined to the source
snapshot date, version, checksum or recognized file receipts count toward
`stamp_only_count`. A changed clause, authority, marking, location or cited
edition still counts as a revision. The catalog retains all original evidence.
Pulse requires a measured record change or a known inventory change before
announcing a new publisher version.

Older `content_excluding_provenance_stamps` entries excluded only the three
source stamps. For CUI, Pulse uses the exact pair of catalog checksums in
`data/curated/cui-revision-evidence.json` to correct the old revision count.
To reproduce a row, read `data/cui-policy.json` at the two listed commits,
check both file hashes, and run `diffCatalogRecords` on the two lists and
on each common ID separately. The sorted IDs with a positive change count
must match `revised_ids`. The original admission log stays intact. A missing
pair or an unknown comparison basis cannot establish a CUI revision.

Published relationship sets that refresh rewrites (`RELATIONSHIP_SET_ENDPOINTS` in
`scripts/lib/catalog-refresh-profiles.mjs`) are recorded under `relationship_sets`
in the same log, keyed by file. A set's identity is its directed relationships
(source, relationship type, target); a re-fetch that only moves dates or checksums
records nothing. Each entry keeps the previous and current identity and version,
added and removed counts, and direction-preserving samples. A quarantined unit is
rolled back and never recorded.

## Pulse

For accepted content revisions, the generator publishes the measured count as
`counts.revised`. Home reads that field before ranking the newest eligible
change per publication. A missing or zero count cannot establish a revision.

A package version alone stays out of Home and Pulse. Announce an edition
when the accepted evidence shows an addition, removal, revision, supersession
or change in set size. An unmeasured revision cannot establish a change.
The source register and change log retain the edition even when the publisher
only changes objects outside the imported set. A changed relationship uses
its own directed evidence.

Pulse is an output of accepted lifecycle data and Git history, not a crawler:
accepted refresh or merged release, then governed diff, then Pulse artifact, then
site build. `build:site` runs `scripts/build-pulse-artifact.mjs`, which writes
`data/generated/pulse.json` (published at the same path).

Source events come only from `data/source-change-log.json`, the accepted baseline
chain in `data/source-baselines.json`, the served relationship sets and
`data/source-registry.json`. A source event is shown only when its decision is an
accepted one and its snapshot is in the accepted baseline chain. Quarantined
sources are listed with `shown_as_event: false`.

Product events come only from the Git history of the commit being built
(`scripts/lib/product-history.mjs`):

- A feature exists only as a pull request that GitHub merged onto the
  first-parent history of the build commit: a commit on that history, committed by
  `noreply@github.com`, whose subject ends with `(#<number>)`. Its merge SHA and
  UTC timestamp are that commit's. A pull request that is not merged there,
  including one still in review, produces no event.
- A release exists only as a tag whose commit is reachable from the build commit.
  Its timestamp is the tag date (or the tagged commit's date for a lightweight
  tag).
- Without full history (a shallow checkout) no product event is shown, and the
  artifact says why. The CI build job fetches commits and tags only
  (`--filter=tree:0 --unshallow --tags`) before building.

`data/pulse-presentation.json` is presentation metadata, not a release feed: for a
pull request number or a tag it holds a title, a summary and a destination. It
cannot hold a date, commit, issue or any other shipping fact; validation rejects
them. An entry whose pull request or tag is not in the build history is listed as
withheld with its reason.

The artifact records the sha256 of every input file, the dataset identity and
the build head, lists every event with its evidence (change-log pointer, or the
merge commit and subject, or the tag, tag object and commit), and lists every
accepted log entry or presentation entry it did not show with the reason
(`no_verified_content_change`, `not_in_accepted_baseline_chain`,
`decision_not_accepted`, `does_not_match_served_set`,
`pull_request_not_merged_on_build_history`, `tag_not_found`,
`tag_not_reachable_from_build_history`, `git_history_unavailable`). Events are
ordered by their UTC timestamp. The same inputs give the same bytes, and an event
id is derived from its identity (catalog and both snapshot hashes, relationship
set and both identities, pull request number, or tag), so it is stable across
rebuilds and duplicates collapse. No news source, forum or feed is read.

Retrieval failures are separated by whether asking again could help. Timeouts,
dropped connections, HTTP 408, 425, 429 and 5xx are retried: at most three
requests per URL, waiting 1 and 2 seconds (a `Retry-After` is honored up to 15
seconds), each with a 60 second timeout. A whole source that failed that way is
attempted again after 15 seconds, up to its declared attempts. HTTP 404 and 403,
validation rejections and parse errors are the publisher's current answer and are
not retried. The DISA archive keeps its own per-range retry, so the transport
makes one request per attempt there. No mirror is ever contacted. When attempts run out, the source keeps
its accepted files and is quarantined honestly.

OLIR submissions whose mapping can no longer be downloaded keep their exact
accepted mapping and are a recorded limitation, not an incident, when NIST
answered and publishes none (`retention.cause` is `publisher_unavailable`). A
failure that looks temporary is also quiet, until it repeats for three
consecutive refreshes; then the source is quarantined and one issue opens. This
replaces the earlier rule that any retained submission kept the source issue open
forever. Retention with no recorded cause still keeps it open.

Three alert states exist on purpose and must not be merged into one health state:

- **Source alert** (`control-atlas-refresh:<source>` issues, for example OLIR or DISA):
  closes only after the combined refresh report completes successfully, when that
  source is accepted or safely retained under its partial policy with the
  limitation recorded. Failed or running reports retain its incident even if
  an individual source transaction was accepted.
- **Aggregate refresh alert** (`sweep-red-refresh`): closes only when the whole
  refresh job, including repository verification, succeeds. Check the linked
  run when the failure moves between data retrieval and verification.
  A source can recover while this alert stays open.
- **Nightly product alert** (`sweep-red-nightly`): closes only when the Sunday
  sweep passes the build, all six browser shards, accessibility and the merged
  report in the same attempt.

Tests must not pin numbers that a publisher changes. A valid refresh once broke
two tests that hard-coded the CCI-000366 mapping count; read or derive such
counts from the record under test.

One issue tracks each failing sweep. The merged browser report lists failures
and tests that passed on retry separately in its job summary. When the failed
cases change, `tools/report-sweep-alert.mjs` updates the existing incident with
the affected test files, engines and run link. A new run with the same failures
stays quiet. Missing case details cannot clear a failure. Only job outcomes
decide recovery. A job the sweep schedules that was skipped counts as
red, so a sweep that did not run cannot look green. Jobs are never marked
`continue-on-error`.

## Right-sized automation

Do the least work that keeps the trust: stop as soon as the answer is known.

### Release incidents and bounded repair

The existing refresh supervisor also observes completed main CI, Security, and
Deploy runs. `tools/report-release-health.mjs` keeps separate persistent issues
under `release-red-ci`, `release-red-security`, and `release-red-deploy`. It reads
the source run back from GitHub and accepts only the latest run attempt for the
current main commit. Pull-request runs, superseded results, and a deployment
skipped because its upstream CI failed cannot clear a live incident. An actual
successful recovery closes that control's issue. Reporting errors fail the job.

Hosted-runner verification allows at most three inventory reads, separated by
one and two seconds, when GitHub has not yet listed the executing runner. The
same runner, group, commit, active job, image and runtime checks still apply.
Conflicting identities, completed jobs, and ambiguous matches fail immediately;
there is no automatic test relaxation or whole-workflow retry loop.

The existing RAM.BULLS Weekly Operating Review owns the weekly exception check
and practical repairs for Control Atlas. The existing Sunday review uses Bastion
followed by HORN to check current main CI, the deployed SHA, source/sweep/release incidents, and
actionable dependency/security changes before starting any work. Reuse passing
evidence and check other active writers first. A clear, reversible correction
may proceed through a feature branch, focused proof, required hosted gates,
protected PR merge and exact-SHA live verification under Bryant's maintenance
authorization. Record the original failure, correction and result in the same
incident or PR. Reuse the existing receipts to inspect material changes and an
apparently successful sample, such as an unchanged count after a withdrawal.
Reconcile suggested meaning or gaps against publisher evidence before acting.
One optional read-only worker pass may inspect public material changes and one
rotating successful sample. Verify its findings against the publisher before
acting; continue the review without the worker when it is unavailable.
Routine implementation choices do not need founder approval.

Keep one repair candidate at a time, within current shared resource limits.
Use the existing required PR gate DAG for final integration when the exact
base/tree equivalence checks below pass. The existing `task=precommit` dispatch
remains available for a specifically missing integration gate; do not duplicate
successful equivalent PR coverage. Scheduled deep sweeps and all normal PR, main,
security and deployment gates keep their existing coverage.
After two unsupported hypotheses, investigate a different cause rather than
repeating broad runs. Changes to product purpose, data meaning, security policy,
credentials, paid capacity, destructive recovery, or required quality budgets
need an actual owner decision. Other projects' pauses remain binding. If a fix
needs more engineering but no founder decision, retain the actionable incident
and next check; do not manufacture an approval blocker. Weekly agent execution
requires its configured local host and app to be available. GitHub's scheduled
source and security jobs remain independent of that local agent.

| Trigger | Check or fetch | Validation | Rebuild scope | Test scope | Deploy |
|---|---|---|---|---|---|
| Wednesday refresh, nothing changed | Conditional GET per source (304 when unchanged) | Baseline band, identity and inventory rules | None. `tools/classify-refresh-outcome.mjs` restores the tree | None | No PR, no deploy |
| Wednesday refresh, source changed | Same fetch | Per-source transaction, evidence and admission gate | Full generated-data build (the graph is one dependency unit) | Repository verification, then independent PR CI and Security | Automerge, then verified deploy |
| Wednesday refresh, quiet for 21 days | Same fetch | Same | Bookkeeping dates only | Same | PR and deploy, so "last checked" stays inside the 45-day window |
| Pull request | Not applicable | Change map picks affected gates | Affected build | Affected unit, contract and browser subset | No |
| Merge to `main` | Not applicable | Full required CI, Security | Full site build | Full gates, Lighthouse budgets | Verified deploy, production smoke and Lighthouse |
| Sunday sweep, new commit or previous sweep incomplete | Not applicable | Full generated-data contracts | Full site build | All browsers, complete accessibility and merged report | No |
| Monthly OSCAL, only if `main` holds a commit it has not tested | Not applicable | Independent OSCAL cross-check | None | OSCAL validation | No |

The refresh job summary groups each accepted result by task, source, operation
and reason, including on a quiet run. In the pipeline manifest each
`input_decisions` entry describes the corresponding sorted `input_proofs`
entry. Only a complete binding to the reviewed processor, source, input and
output authorizes reuse. A preflight hit counts once if the same result survives
verification. The extra input and dependency digests explain misses only.
Older manifests have no such breakdown, so a miss against one is labeled
`legacy_proof`. A changed processor requires a fresh pass.

Checks still fetch or revalidate publisher inputs, reconcile current source
receipts and enforce quarantine. For DISA, Atlas verifies archive and native
content on every pass. Only validated receipt clocks and the observation-bound
checksum can vary without changing a content decision. Changes to an archive,
disposition, approval scope or native content invalidate reuse. On a quiet run
Atlas validates catalog restamps, keeps the reviewed baseline and change log,
and restores bookkeeping files. A due heartbeat still records the new evidence.

Measured cost (2026-09): refresh data phase about 5 minutes (hydration 97
seconds and resource enrichment 90 seconds dominate); main CI about 4.5 minutes
wall; deploy about 4 minutes; the Sunday sweep about 60 runner minutes (build 5
minutes, six browser shards 6 to 9 minutes each, accessibility 2.3 minutes).

`tools/sweep-due.mjs` skips Sunday only after the latest full attempt for that
commit passed the build, all six browser shards, accessibility and the merged
report in one run. An incomplete run remains due at the next scheduled check.
The existing incident stays open until those results succeed together. Focused
diagnostics and unrelated jobs cannot supply a missing result.

When a pull request needs browser checks, both shards together run the full
Chromium functional suite. They also check tagged regressions in Firefox and
WebKit. Sunday exercises the full suite across all three engines. The monthly
OSCAL check keeps its separate single-job policy. The Wednesday publisher
refresh and Monday security scan run even if the commit is unchanged.

## Execution location and required gates

Local work starts with source edits, Git inspection, `npm run verify:local` and
`npm run verify:affected -- --run`. The affected runner uses installed dependencies,
scoped lint and single-worker tests. Checked JavaScript files bring their
imports into local type checking, including modules outside the configured
file list. Application files use the bundler settings separately. Local checks
cover changed application files. CI checks the full app with generated data.
Changes to the FedRAMP catalog normalizer, source/profile migration or their
canonical inputs also select the exact two producers in a temporary retained-input
sandbox. They run twice; canonical drift or a non-idempotent second run fails
before any graph/corpus generation. The checkout is read-only for this proof.
The local plan runs cheap mapped cases even when an unrelated input lacks
coverage. An unmapped path remains visible and returns exit code 2. A case
requiring a generated corpus, a browser matrix or a release environment stays
pending for the corresponding hosted job. Keep removed paths in the input
fingerprint and omit them from the compiler and linter.

The fresh-checkout job verifies the checkout, current GitHub job and source
hygiene on every standard run. For a pull request the tested merge must include
the job's head as its second parent. The automation job runs the CI contract
suite once. The fresh-checkout job also runs copy, disclaimer and style checks
through `prepush:audit` on every standard run. The generated-data job prepares the corpus for consumers
and runs `test:brand-data` on relevant changes. Unchanged brand data needs
no second pass through the full corpus.

Full integration, security, accessibility and performance gates remain on the
existing GitHub-hosted workflows. Run focused local proof first, then open the PR.
Reuse its successful selected DAG when the existing waiter verifies the current
main comparison base, exact PR head, tested merge parents and identical merge/head
trees, recomputes the trusted change map, and confirms Required CI, checks and the
fresh-checkout audit. A mismatched, partial, stale, failed or unverifiable run
cannot substitute for missing standard coverage. Security and protected-branch
requirements remain independent. Dispatch a standard run only for missing gates. Read the canonical development resource contract installed
in the user's `.agents` directory before producing local output. Repository npm
lifecycle guards enforce the declared heavy script entrypoints; they do not
intercept arbitrary direct shell commands or replace user authorization.

Hosted acceptance requires the actual GitHub runner identity, current checkout and
remote job readback. Local verification always identifies itself as local. Lint,
targeted graph/source/ingestion/process tests, affected verification and artifact
or lockfile inspection can run directly without an approval receipt.

Site and corpus generation, builds and rendered proof use the existing monitored
local wrapper. Supply a checkout-scoped resource plan with permitted `tasks`,
`outputPath`, `temporaryPath`, `expectedSeconds`, `checkCount` and `decision`
fields `Path`, `ExpectedOutputBytes`, `ExpectedTemporaryBytes`, `ReserveBytes`
and `FreeBytes`. These describe workload capacity. A user request reference, permission flags and issue/expiry dates are unnecessary.
A legacy resource decision explicitly marked `Allowed: false` remains rejected. Capacity is checked
again against the actual volume before launch and throughout execution.

The wrapper checks output and temporary growth, retains free-space reserve,
routes temporary files inside the checkout, uses one browser worker, verifies
installed dependencies and prepared-site identity, handles cancellation and
stops only its owned process tree. Rendered proof requires exact existing spec paths and a matching declared case
count. A nonempty grep can narrow those specs. There is no fixed case or spec cap.
Required CI gates and final hosted acceptance remain mandatory.

```sh
npm run local:heavy -- build:site:incremental <resource-plan>
npm run local:heavy -- test:e2e:run <resource-plan> -- tests/e2e/navigation-fidelity.spec.mjs --grep "Forward settles"
npm run serve:static
```

The static preview serves an existing `dist/site` on localhost. For a managed
local preview, check `npm run ports:status` and use `npm run dev:guarded`.
Use its printed PID and port in `npm run ports:free -- --pid <PID> --port <port> --dry-run`.
Remove `--dry-run` to stop just that verified listener. Other processes stay
running. The original terminal can stop a preview launched directly.

Use `--show-target` on the issue commands before changing a repository.
A single checkout remote with no separate GitHub default supplies the target.
Use `--repo OWNER/REPOSITORY` to choose explicitly. It takes precedence over
`GITHUB_REPO`. An empty assignment keeps checkout detection active.
Use `PLAYWRIGHT_BROWSER=firefox` or `webkit` for the same targeted case. The runner
forces one worker and checks the exact installed Playwright package against the lock.
On Windows, reuse an existing compatible dependency installation; do not mutate a
shared junction target to repair another checkout. A version mismatch is an explicit
local limitation, not a passing result. Python suites use the installed Python 3
interpreter (`python -I -B ...` on this laptop); a missing `python3` alias is not a
product failure. No dependency install or full corpus regeneration is implicit.

Each hosted job checks out the workflow commit independently. The required push
audit also verifies Git HEAD equals `GITHUB_SHA` and records a compact summary.
Final acceptance reuses the existing generated-data and immutable site artifacts
across the full required gate DAG: contracts, lint, types, unit tests, browser
shards and accessibility preserve the complete `precommit` coverage without
another build. Lighthouse, visual review, source admission and security remain
additional mandatory gates. Detailed evidence stays on GitHub; inspect summaries
and small logs instead of downloading a full site or corpus to the laptop.

### Production performance measurement

Published storage is measured separately from Lighthouse arrival bytes and the
compressed Actions ZIP. The built site must stay within 1,000,000,000 bytes,
following the [GitHub Pages published-site limit](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits).
The builder verifies byte-identical gzip pairs before omitting duplicate raw JSON
from `atlas-neighborhood`, `graph-data`, `compare-data` and `catalog-records` in
the staged package. Full generated source/evidence artifacts remain available to
validation and reproducible builds. Registries, native-encoded search data and
the research worker's verified payload retain their existing delivery.
Manifest `.json` paths identify decoded artifacts; runtime loading resolves their
existing `.json.gz` representations. Deployment checks the storage limit again,
including when selecting an older artifact for recovery.

Modern browsers use native gzip decoding. Browsers without that API lazily use
the already installed `fflate` decoder; they must not require the omitted raw
duplicates. Existing raw-file fallback remains available for retained and legacy
layouts. Published collection smoke checks explicitly opt into compressed shards;
source-generation checks still require their raw inputs and exact record counts.
The independent site-artifact check counts actual published files and rejects
symbolic links, leftover duplicate large JSON and storage over the hosting limit.

CI's `npm run test:performance:ci` serves the unchanged built site over
localhost HTTPS with HTTP/2, matching the public deployment transport. It uses
an ephemeral one-day localhost certificate and admits only that certificate's
SPKI hash in Chrome. No system trust or general certificate exception changes.
Measured documents and transferred same-origin assets must report `h2`.
The static server's ordinary browser-test mode remains HTTP/1.1.
Runtime data requests, arrival preloads and build diagnostics share
the build commit recorded in `release.json`. Vite supplies it to
`src/shared/runtime-cache-version.mjs` and the inline arrival script. Each
deployment automatically gets a new data cache key. Requests within that
release keep ordinary caching and byte validation. Inline arrival and consent scripts use the
installed bundler's minifier before their exact delivered-byte CSP hashes are
calculated. The standalone consent source and its behavior remain unchanged.

Content-addressed WOFF2 files use Pages' ten-minute cache lifetime so declared
weights can share one font response. Other local assets retain `no-store`.
Each measured Lighthouse sample still starts with a fresh browser profile.
CI collects three fixed cold-browser samples per requested route after two host
warmups. LHCI calculates each metric's median within that route; SPA routes must
never be pooled by their shared final URL. Other audit and byte limits use the
worst sample. Every sample must have valid metrics and transport evidence.
For the font, Sources, Compare, keyboard and footer regressions, the existing
manual nightly task accepts `sweep_mode=reliability` and
`reliability_focus=acceptance`: three fixed repeats in all three engines, zero
retries. This focused diagnostic does not qualify as the complete nightly sweep.
The optional `--compare-http1` runner flag retains a fixed HTTP/1 reference
before the HTTP/2 measurement, with the same build identities, routes, cold
samples, host warmups, throttling and assertions. Reference failures remain in
the comparison artifact; they are not production-transport passes.

Control Atlas is a reference and analysis tool with large connected source data.
Its first useful guidance and publisher text should load promptly; complete
search, comparison and graph context may load progressively with truthful loading
states. Optimize measured bottlenecks without removing source evidence or moving
unbounded work into the first view. A perfect Lighthouse score is not required:
the performance score remains advisory, while task completion, accessibility,
loading stability and the explicit metric/byte budgets are required.

CI and deployed checks target LCP <= 2500 ms, TBT <= 200 ms and CLS <= 0.1 using
the fixed route medians. These are synthetic mobile regression gates, not proof
that every device, connection or visit meets those times. The 400,000-byte script
and 1,800,000-byte total arrival caps are project budgets, not industry standards.
Changing them requires measured task benefit and an explicit tradeoff; a failed
run alone does not justify raising a limit.

[Core Web Vitals](https://web.dev/articles/vitals) defines good real-user LCP
<= 2500 ms, INP <= 200 ms and CLS <= 0.1 at the 75th percentile, with mobile and
desktop assessed separately. Field compliance remains unverified without that
visit data. TBT is a lab diagnostic, not INP. Functional keyboard/search/journey
checks remain necessary alongside loading measurements. Interpret differences
using the documented [lab and field distinction](https://web.dev/articles/lab-and-field-data-differences).

`npm run lighthouse:production` uses two fixed host warmups followed by three
measured cold-browser runs. All three measured runs enter the median; scores do
not trigger retries or selective sampling. LCP, TBT and CLS budgets remain
2500 ms, 200 ms and 0.1. Missing metrics and Lighthouse runtime failures fail
closed. Reports, traces and DevTools logs are retained for diagnosis.

Host warmups follow Lighthouse's
[variance guidance](https://github.com/GoogleChrome/lighthouse/blob/main/docs/variability.md).
They address observed cold-run/garbage-collection variance, not application
regressions. A failed median still fails deployment verification and must be
investigated from the saved reports. Express's transitive `qs` override retains
the compatible security-fixed version until Express updates its own dependency.

### Temporary dependency security fixes

Owner: repository maintainer (RAMBULLS). Review by 2026-11-04 and whenever either
upstream package or parent dependency changes.

`basic-ftp` is pinned to the official 6.2.1 security release across the `get-uri`
families used by browser-download proxy tooling. This deliberately
overrides their 5.x ranges. FTP metadata, LIST fallback, download, error and
separate-transfer-host restrictions must pass `npm run test:dependency-security`.
Do not enable separate transfer hosts to make an incompatible server pass.

`http-cache-semantics` 4.3.0 receives a repository-owned downstream patch for
GHSA-ch52-4w7c-c8xp; 4.3.0 alone is not considered a verified upstream fix.
Both `make-fetch-happen` parent ranges accept 4.3.0. The patch keeps response
revalidation prohibitions separate from ordinary expiry, including after cache
policy serialization. Source refresh continues to use private caching and
mandatory revalidation.

`npm ci` applies the patch through `postinstall`. The exact original and patched
SHA-256 values are enforced by `scripts/security/dependency-patches.mjs`.
`npm run verify:dependency-patches` and `npm run audit:deps` reject missing,
unpatched or changed implementations. Ignoring installation scripts cannot yield
a passing security gate. No audit exceptions authorize these changes.

The unmodified 4.3.0 policy still failed the revalidation test under
`make-fetch-happen` 16.0.2. Retire the downstream patch and both byte pins
together once a supported combination passes the same behavior and security
checks without modification.

The data extractor uses `pdfplumber` for text, coordinates and tables.
`pypdf` 7.2.0 is the first repaired version for GHSA-vxwm-8m4v-3m2w.
Pillow 13.0.0 remains affected by GHSA-rr9w-vmjp-9cg9. Keep image expression
evaluation out of the extraction path and the alert visible. When a fixed
release is available, verify the locked environment, extraction of a local
document and the retained source reconciliation before updating.

Remove the downstream patch only after a verified upstream fix passes the same
negative and positive cache regressions. For rollback, restore the preceding
manifest, lockfile and security tooling together and leave release blocked on
the restored advisories. Never remove only the integrity check. Retain the
security regression tests when adopting an upstream fix.

### Recover a validated refresh PR

If a refresh passes ingestion, repository verification and SBOM generation but
cannot create its PR, retain `automation/source-refresh`. Dispatch **Control Atlas
CI** on `main` with task `recover-refresh-pr`, the original `refresh_run_id`, and
the full `refresh_head_sha` recorded in the failed PR action. Recovery verifies
the run, snapshot parent, recorded SHA and data-only changes before creating a
draft using the Actions token. It never refetches data or merges the draft.
This recovery route is an operator fallback; its draft is not eligible for the
App-authored automatic merge path above.

Use `npm run refresh:recover-pr -- --verify-only` with `GITHUB_REPOSITORY`,
`REFRESH_RUN_ID` and `REFRESH_HEAD_SHA` to inspect the proof without creating a PR.

### Build and verification commands

- `npm run build:data` rebuilds and reconciles generated source truth.
- `npm run build:site` produces `dist/site`.
- `npm run verify:quality` runs discovery, manifest, hygiene, OSCAL, lint, type, unit, browser-contract, DOM, and public-artifact gates.
- `npm run resources:enrich` refreshes README facts and presentation evidence for supported repositories; `npm run resources:validate-media` verifies attributable image responses.
- `npm run verify:ingestion` checks the shared ten-stage lifecycle for all catalog artifacts, all publisher catalogs, and all Resources entries.
- `npm run test:a11y:smoke` checks representative accessibility paths.
- `npm run test:e2e:smoke` checks representative product workflows.
- `npm run precommit` is the complete standalone hosted ship gate; standard CI
  supplies the same coverage through its artifact-reusing required jobs.
- `npm run verify:affected` prints changed paths, selected checks, approximate
  test count, workers, and runtime budget without executing them.
- `npm run verify:affected -- --run` executes that bounded plan. Unknown data or
  UI paths fail closed until a source-specific or route-family mapping exists.

In Windows PowerShell, use `npm.cmd run verify:affected -- --run` or
`node tools/verify-affected.mjs --run`. Some npm PowerShell wrappers drop
`--run` and exit successfully after printing the plan. Check the test results
before treating the run as evidence.

Run focused mapped checks locally with one worker. Case-count estimates and
runtime estimates do not determine whether a suite is allowed to start. Targeted
Node suites run their original files, including dynamically named cases. Existing
per-command timeouts, memory bounds and expensive-suite isolation remain. Required
hosted jobs establish release acceptance.

`packageManager` pins the npm resolver used to validate lockfiles against CI.
`npm run verify:lockfile` checks isolated copies of the manifests with that npm
version, so existing local dependencies cannot conceal missing lock entries.
Refresh dependency metadata with
`npm exec --yes --package=npm@10.9.8 -- npm install --package-lock-only --ignore-scripts`.
Keep the resolver pin and this command aligned when upgrading npm.

## Shipping contract

1. Work on a feature branch and keep commits narrow.
2. Pass local source hygiene and focused affected proof. After inputs freeze,
   require the complete selected hosted gate DAG, reusing equivalent PR evidence
   through the waiter above instead of launching a duplicate standard run.
3. Push with `npm run git:push` and open a pull request to `main`.
   The command uses the checked-out task branch and the configured `origin`.
   It can retry a transport failure twice. It leaves the remote URL, Git hooks
   and system DNS settings alone. A rejection or a branch change stops the push.
4. Require exact-head CI and security checks to pass.
   `npm run checks:wait` allows 20 minutes without progress. The default clock
   restarts when more distinct jobs pass on the same push or PR run. An
   explicit timeout stays fixed. A timeout never counts as a successful check.
5. Verify fresh-checkout acceptance on GitHub, including the checkout SHA and
   the artifact identities. Do not clone and rebuild locally for this step.
6. Merge through the repository ship flow; never merge locally around CI.
7. Verify the deployed `release.json` commit equals merged `main` and that its separately labeled product-release and source-data timestamps match the rendered footer.
8. Inspect representative live desktop and mobile routes, keyboard behavior, overflow, and key source records.
9. Keep release evidence in CI artifacts, the pull request, and the release—not a dated documentation file.
10. Link the verified outcome to the owning issue. Retire a temporary checkout only after confirming the work is preserved.

## Evidence boundaries

Automated browser emulation is not physical-device evidence. Automated axe is not hands-on NVDA, VoiceOver, or TalkBack evidence. Report those external checks as unverified until they actually occur. A release may proceed only when the owner has explicitly accepted any remaining non-blocking external evidence gap.

An obsolete public hostname for an earlier release still exists in the wild and returns a GitHub Pages 404. The account that publishes Control Atlas does not own that repository, so no redirect can be published from here; the 404 is an external ownership limitation, not a defect this repository can close. `tests/browser-contract.test.mjs` fails the build if any tracked product or documentation file reintroduces that hostname. Publish a canonical redirect only if the legacy Pages property ever becomes available.

## Runtime boundary

The deployed site is static and public-data-only. It has no backend, authentication, telemetry, user uploads, organizational data, compliance scoring, operational integrations, or stored generated templates.


For a locally authorized full data projection, use the existing monitored
`npm run local:heavy -- generate:data <resource-plan>` entry point. Its resource plan lists
`generate:data`, its normal `build:data` child, and `migrate:source-truth`.
The monitor measures `data/generated`, the plan's temporary directory, and
only the canonical files owned by those producers. It rejects linked outputs,
checks the reused dependency versions before and after, and binds all other
tracked and nonignored source inputs before and after generation. Source
changes outside those owners fail the proof. Existing disk, runtime and byte
limits still apply. Then use the separately authorized existing
`build:site:incremental` path; this does not authorize `build:site` or arbitrary
commands. Keep one heavy workload at a time.

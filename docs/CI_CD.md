# Control Atlas CI/CD

- **Owner:** Engineering and Reliability
- **Status:** Canonical
- **Last reviewed:** 2026-12-27
- **Supersession:** Update this contract and the corresponding workflows or package scripts in the same change.

Control Atlas separates validation, source-refresh merging and deployment while
sharing one immutable site artifact.

## Workflow responsibilities

- `ci.yml` classifies changes once, runs independent quality gates, builds the site once, and publishes `site-build` for the exact commit SHA.
- `security.yml` runs dependency review, CodeQL, secret scanning, and repository hygiene without rebuilding the site.
- `deploy.yml` accepts only a successful `main` push CI run, verifies `release.json`, deploys that exact artifact, waits for the same SHA at the public edge, then runs production smoke and Lighthouse checks.
- `automerge-refresh.yml` runs after successful refresh PR CI or security
  completion. It loads merge tooling from `main`, requires both workflows to
  succeed for the current PR SHA, and merges only the admitted App-authored
  `automation/source-refresh` PR after path and branch-protection checks.

## Pull request graph

`Change map` determines which gates are required. Lint, types, unit tests, build, contracts, browser shards, accessibility, visual regression, Lighthouse, and workflow lint report independently. `Required CI` fails if any selected gate fails or is cancelled.

Both browser shards use the same built site. The Chromium jobs split the complete functional suite, including critical navigation and benchmark journeys. New functional specs enter this check automatically. Accessibility and visual comparisons use their own configurations. The shorter `test:e2e:smoke` command remains available for focused work.

Each shard also runs the tests tagged `@cross-browser` in one additional engine, Firefox or WebKit. These cover native Back and focus restoration, Library motion and the publisher contracts that previously failed in the weekly sweep. Keep regressions that depend on engine behavior tagged when moving or renaming a test. The scheduled sweep still runs the full suite in all three engines.

The final `checks` job mirrors `Required CI` for compatibility with the repository's existing protected-branch status context. It does not bypass or duplicate validation.

Issue #531 binds the change-map artifact to its candidate SHA. `Required CI`
checks actual hosted job results for each selected gate, including skipped or
missing jobs, and recomputes the map from the comparison commits. The classifier,
verifier, and their locked dependencies come from that comparison base. The first
introduction has one visible bootstrap against the existing `ae08cda80` base and
requires independent review. Manual standard runs compare with current main.
Final compatibility checks fail when Required CI is skipped on a PR or push.
A hand-written success claim cannot satisfy this check. This proves
the selected hosted checks completed. Physical devices, manual accessibility,
production acceptance, and semantic adequacy of tests retain their existing gates.

Required CI publishes the base, tested commit, run, attempt and named job
conclusions in the run summary. The reviewed verifier also emits the selected
methods and required gates together in the job log. A change to the verifier
takes effect after it becomes part of the comparison base.

Keep a method decision only when a change alters the input source, retrieval
method, SDK or its options. The verifier compares both Git blobs, including
deletions and both sides of renames. A log message or comment beside unchanged
retrieval code needs no new entry. Data refreshes retain their separate
publisher admission and per-source quarantine, with the last verified date.
The candidate's `.github/external-methods.json` contains the relevant choices.
During migration include any additional paths required by the reviewed base.
Its `version` is `1` and
`integrations` lists one entry per affected path. Each entry supplies `path`, a named `owner`,
`diffSha256` (SHA-256 of `git diff --no-ext-diff --raw --no-abbrev --no-renames -z BASE..HEAD -- PATH`),
and `directRead`, `directCall`, `scriptedUi`. Use the accountable project owner. Each method supplies a `result` of `selected`, `rejected`, or
`unavailable`, plus `evidence`, an array of `{path, sha256}` references to regular
tracked test sources or fixtures under `tests/`. Exactly one method is selected.
Unknown acceptance fields, stale fixture bytes and evidence symlinks fail.
Detection covers network/SDK code, configuration, workflow, dependency, HTML,
Vue and CSS integration surfaces, including old and new rename paths.
This comparison records a decision supported by reviewed fixtures and source.
Independent review establishes whether those fixtures justify the method choice.
The comparison supplies no acceptance verdict or claim that an external call ran.
Ordinary documentation and admitted source-data refreshes keep their existing
paths and require no method record. Changed verification cannot introduce skipped
or exclusive tests, ignored workflow failures, or remove/skip the evidence steps.
Deleted test or assertion coverage needs replacement. These syntactic checks do
not prove arbitrary assertion changes preserve their meaning. Protected workflow
review remains necessary against deliberate replacement of the workflow itself.
The two evidence jobs install only the base-locked runtime dependencies with
scripts disabled. The pinned YAML and TypeScript parsers inspect structure
without running candidate modules.

### Choosing a method

Read tracked inputs, manifests and the local process table directly when they
establish identity. A screen cannot establish fixture bytes, the listener's
start time or the checked-out commit. For GitHub issues and live job conclusions,
use the supported CLI or API. A local file alone cannot prove a hosted result.
Use browser checks to prove a rendered outcome. Preserve the existing visual,
accessibility and performance thresholds. Source tests check route ownership.
The contracts job checks the 410,000-byte entry stylesheet limit against the
restored site and fails if that output is missing. The method record references the
focused tests for each choice. Keep the execution results on the run.

Routine checkout uses depth 1 and fetches only the comparison base SHA. Full history is reserved for the scheduled deep secret scan.

The deep secret scan retains all refs and full history. It disables rename
similarity detection so renamed files are scanned as complete additions, and
allows up to 20 minutes rather than the snapshot scan's three minutes. Timeout
or incomplete verification removes the report and fails the scan. Main-only
history incidents open on failure and close on a subsequent complete success;
candidate-branch runs cannot close production incidents.

## Change-map policy

- Runtime, style, data, dependency, and browser-test changes produce a site artifact and exercise the relevant browser gates.
- Data and dependency changes force a deterministic full build.
- The automation job runs `test:ci-contracts` once for automation, unit or build changes. Automation edits also select lint. Workflow edits add actionlint.
- Prepare generated data for builds, unit suites or changed corpus inputs. Run the corpus-wide brand check only for changed inputs, dependency locks or the check itself. The fresh-checkout job retains the copy, disclaimer and style checks.
- Every standard run checks the fresh checkout, source hygiene and the identity of the GitHub job.
- Documentation-only changes run hygiene and prose-style contracts without a
  product build.
- Audit evidence changes run the narrow evidence-integrity gate and do not deploy.
- Unknown paths fail closed as runtime code.

## Generated data ownership

`data/generated/` is derived build output. It is ignored by Git and reconstructed from versioned publisher snapshots, curated corrections, registries, schemas, maps, parsers, and generators.

`npm run generate:data` produces the complete derived data surface. CI caches it by canonical-input hash and publishes it as an immutable intermediate artifact. The site build and data-dependent tests consume that same artifact, while browser, accessibility, Lighthouse, and deployment consume the validated `site-build` artifact.

`npm run verify:generated-reproducibility` performs two clean generations and requires identical file counts, byte counts, and SHA-256 tree digests. Generation uses `CONTROL_ATLAS_GENERATED_AT`, `SOURCE_DATE_EPOCH`, or the latest versioned source-observation date, in that order, so output does not depend on a prior generated directory, an unrelated UI commit, or wall-clock time.

If generation changes the tracked `data/fedramp-2026-catalog.json` input, the
existing generated-data job preserves only that exact file, a scoped Git patch,
and a diagnostic receipt in a separate, short-lived Actions artifact. The
receipt binds the task head and checkout SHA, run and attempt, individual
generation-step outcomes, and old/new/patch, raw-source, and generator SHA-256
hashes. Capture runs after an attempted generation even if reproducibility or a
later generator fails; the reproducibility tool restores only `data/generated/`.
The artifact is diagnostic evidence, not an accepted catalog or successful
build. Failed steps remain failures, and the unchanged dirty-input guard still
rejects canonical writes. The artifact grants no publication or merge approval.
Review its exact bytes and provenance before committing the generated catalog
and rerunning all normal gates. Raw publisher snapshots still use the canonical
main-only source-refresh publication path.

Atomic JSON writers preserve identical files and mtimes. `npm run
build:site:incremental` preserves validated staged data and recompresses only
changed JSON while rebuilding application assets.

Scheduled refreshes persist an ignored HTTP cache between runs and issue strict
conditional requests. A 304 reuses previously cached bytes; network failure may
not return stale cached bytes during a required-fresh run. Every request and
redirect must satisfy the static publisher URL policy. GitHub access is limited
to admitted owner/repository pairs and endpoint paths.

The Wednesday 07:17 UTC refresh isolates each source candidate and restores its
last accepted outputs on retrieval or validation failure. Other sources continue;
independent publisher inventories, baseline limits and final candidate checks
govern admission. Supplemental observations can record an explicit unavailable
state. A source cannot grant itself new authority or revise its acceptance policy.

The existing refresh issue distinguishes a failure to refresh build-time
data from a failure to verify the resulting repository. A change of step
updates the run link. Repeated failures at the same step stay quiet.

An always-run alert step reads the source results when a report exists. It
deduplicates quarantine issues by source, reopens recurring failures and closes
only explicit accepted recoveries. After validation, a repository-scoped App
opens a ready data PR so independent CI and security workflows run. Automatic
merge requires the expected App identity, the exact tested SHA, allowed JSON
changes and a clean protected-branch merge state. It does not admit schema,
refresh-policy, refresh-contract, application or workflow changes. A failed gate
prevents publication; routine successful refreshes require no human approval.

## Browser policy

- Pull requests use two Chromium shards, focused Firefox and WebKit cases, axe accessibility checks, and three deliberate visual snapshots.
- Nightly verification runs the complete functional suite in Chromium, Firefox, and WebKit.
- A manually dispatched nightly first runs `npm run precommit` on the hosted
  runner. Its one site build then feeds all six browser shards and accessibility.
  Scheduled sweeps retain their existing build and quality gates.
- Manual `nightly` dispatches may select `sweep_mode=reliability` to diagnose
  the bounded Compare and connection-list regression set in WebKit. This mode
  has a separate build name and concurrency group, runs no acceptance gate,
  never satisfies the scheduled sweep's coverage check, and cannot close alerts.
  Full mode remains the default and always runs for scheduled sweeps.
- Within manual reliability mode, `reliability_focus=atlas` runs the two Atlas
  pointer-selection regressions in Firefox, five times each, with zero retries
  and a ten-minute deadline. It retains failure traces and cannot qualify a
  release or close a scheduled incident. The default focus remains Compare.
- Every nightly browser shard and the accessibility suite write a unique blob
  report name and retain GitHub-readable failure output before reports merge.
- The scheduled incident stays open if the merged report fails. Only a complete
  pass of the build, six shards, accessibility and report covers the same
  commit on a later Sunday. A diagnostic run cannot supply missing results.
- Complete browser shards have a 25-minute Playwright deadline and a 35-minute
  job deadline. A deadline fails the run; it cannot turn incomplete coverage
  into a pass. Per-test progress is logged alongside GitHub annotations and
  the retained blob report so a stalled browser can be diagnosed.
- Browser binaries are installed only for the engine each job needs. They are not cached until timing data justifies that complexity.

## Deployment guarantees

Production deployment never rebuilds routine releases. The deploy workflow downloads `site-build`, verifies that `release.json` matches the successful CI run SHA, and publishes through native GitHub Pages permissions. One bounded readiness job waits for that exact SHA at the public edge before production smoke and Lighthouse begin. It fails if the SHA does not appear within ten minutes, the publication window documented by [GitHub Pages](https://docs.github.com/en/pages/quickstart). Both production checks then test the verified release.

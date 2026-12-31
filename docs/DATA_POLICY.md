# Control Atlas Data and Publisher-Structure Policy

DoD Zero Trust capabilities and the reference architecture use different pillar
numbering. Preserve the native identifiers. Derive containment by matching the
capability family to the architecture title, including the reviewed singular
and plural forms of Applications and Workload. Reject unknown or ambiguous
parents before publication.

- **Owner:** Forge and Sentinel
- **Status:** Canonical
- **Last reviewed:** 2026-08-28
- **Supersession:** Approved source or schema changes update this document, schemas, migration code, and reconciliation tests together.

## Boundary

An active `retained_last_good` artifact hold follows its explicit
`publication_source_id` into the generated publication metadata. Display
the latest affected attempt day when known. Keep the publisher lifecycle,
last successful check and acceptance dates independent. Omit operational
errors. A failed attempt alone cannot establish a new edition. Rebuild
from the active holds on every run so recovery clears the warning.

For a dated Title 32 eCFR file, report a separate verification only for a
successful pinned retrieval whose publication, URL, day, byte count and
SHA-256 agree with the accepted file and receipt. A later file check
does not advance the publication check.

A live Title 32 part-version response may establish edition discovery only when
its title, part, complete section/appendix coverage and revision dates agree
with the pinned XML. Both exact responses require current-transaction byte
receipts. Failed or later-version discovery preserves the earlier publication
check; pinned-file retrieval remains a separate fact.

SP 800-53A procedure-publication verification requires its exact official PDF
and matching NIST edition page. The PDF is reference-only reconciliation
material; procedures extracted from control OSCAL metadata retain that distinct
origin. Rechecking a committed Zero Trust extraction requires matching complete
publisher bytes; an unavailable or changed PDF retains the earlier extraction
and cannot advance its check date.

The reviewed FedRAMP CR26.v33 transition retains five absent prior rules as
historical readers under their original IDs, text, edition and immutable source
provenance. Current publisher inventory remains separate from those retained
readers. Historical rules are excluded from current browse, search, comparison
and Pulse inventory. Only the exact reviewed transition can begin this
partition; unchanged later refreshes preserve it without weakening generic
inventory or discussion-count guards.

Control Atlas ingests only lawfully usable public material. It does not accept user, organization, system, asset, scan, finding, or evidence data. Importers run at build time; the browser consumes deterministic static bundles.

Use discovery in this order: official documented API, stable official JSON, official page data, official download artifact, and explicitly invoked rendered discovery last. Required-fresh work may not silently fall back to stale data.

Every included source records owner, version, canonical URL, access status, lifecycle, use or license notes, retrieval method, provenance, checksum, byte length, and actual record count where available. Unknown upstream facts are `null` with a reason, never estimates.

## Shared ingestion lifecycle

Every catalog artifact and every Resource entry uses the same ordered lifecycle: discover, acquire, attest, parse, normalize, structure, relationships, presentation, reconcile, and publish. A source-specific adapter may combine operations, but it cannot remove a stage. Each stage must end as `complete`, `not_applicable` with a concrete reason, or `failed`.

Format-specific behavior stays inside adapters. Prefer structured official inputs such as APIs, JSON, STIX, OSCAL, XML, Excel, or CSV over extracting the same facts from PDF or prose. PDF, HTML, README, and manually reviewed locator adapters still emit the same normalized contracts and stage evidence. A manually curated external locator may mark byte acquisition and parsing not applicable, but it must still pass source attestation, normalization, presentation, reconciliation, and publication checks.

The catalog ledger covers acquired artifacts and publisher catalogs. The Resource ledger covers every Commons entry, including source-backed overview text, an explicit compatibility disposition, and attributable media or an explicit unavailable reason. `npm run verify:ingestion` must pass both ledgers.

### Change detection and acceptance

Compare the exact publisher bytes with the last accepted input before decoding
a document. A listing, a workbook and each linked file are distinct inputs.
Revalidate independently mutable children even when the listing is identical.
An accepted result can be reused only with the same processor, dependencies,
source identity and intact output. A cache miss or missing evidence requires
normal processing. An access error cannot establish that data is unchanged.

The digest answers whether the input changed. On a change, reconcile publisher
identifiers, relationships and citations against the current source. A removal
changes the input just as a correction or addition does. The same total can hide
replacements. Expose missing or historical records according to the publication's
lifecycle rules. Never infer withdrawal from an absent identifier alone.

Use observed counts for reporting and independent completeness checks. Keep
approved release floors, shrinkage limits, required document roles, reviewed
editions and explicit exclusions. A previous run's observed total or date must
never become an acceptance condition for a changing source. Exact counts belong
in fixed fixtures or in comparisons with independently acquired evidence for
the same snapshot. Keep the review date, retrieval date, latest successful
check and latest changed import separate.

Finish all publisher requests and reconcile their receipts before the final
registry migration. A repeat build from the same inputs must preserve the
accepted artifact, receipt and dates. Compare an archived fixture with its
own recorded evidence. Compare the new release with its own accepted files.
For CSV inputs, parse complete records before counting them. A quoted field
can span lines.

## Containment versus relationships

Each publication has one `CatalogStructureProfile` in `src/shared/catalog-structure.mjs`. Every record has one or more acyclic containment paths rooted in its own publication. Multiple paths are allowed only when the publisher explicitly assigns the same record to multiple structural parents, such as an ATT&CK technique used by more than one tactic. Examples:

- DISA STIG: catalog → benchmark → V-ID.
- MITRE ATT&CK: catalog → tactic → technique → sub-technique.
- NIST SP 800-53: catalog → family → control → enhancement.
- NIST SP 800-53A: catalog → family → assessment procedure.

Containment is publisher-native ownership only. Baselines, applicability, assessment targets, CCIs, crosswalks, mappings, references, implementation aids, evidence expectations, and Control Atlas organization remain typed relationships. They cannot supply `parent`, `ancestors`, structural level, or depth.

Four relationship classes remain distinct:

- `structural`: publisher containment; the only class used for breadcrumbs.
- `applicability`: selections, baselines, and overlays.
- `correlation`: mappings, assessments, implementations, references, and crosswalks.
- `organizing`: Control Atlas editorial navigation above publications.

Official published relationships are visually and semantically distinct from inferred suggestions or editorial guidance.

Resource lifecycle replacements use globally unique canonical Atlas entity IDs. A replacement may resolve to another Resource or to a Publication in the source registry; the UI must preserve that distinction and route to the owning surface. The legacy top-level `supersededBy` field remains a synchronized compatibility alias for the first canonical `lifecycle.replacedBy` ID and must never disagree with it.

An archived or retired upstream project may stay in the directory only when it is represented as legacy: an explicit lifecycle status, an accurate maintenance and official status, and a warning that names what a practitioner must not rely on it for. Silence serves nobody, because a searcher who finds nothing assumes the project is still maintained. Microsoft StigRepo is the current example. The operator-ecosystem specification directed a flat reject; Control Atlas keeps it as `lifecycle.status: archived` with `officialStatus: publisher archived` and a do-not-rely warning, which is the same inclusion gate's legacy allowance. A legacy record must never carry an active lifecycle, a maintained status, or a default collection placement.

## Source presentation

Presentation is a required ingestion stage, not a browser-only cleanup. Every generated record type has a declared presentation profile. Publisher strings remain untouched. `StructuredContentBlock` stores presentation-only offsets for paragraphs, ordered lists, unordered lists, and exact code or configuration. Explicit upstream markup wins. Deterministic detection is permitted only at high confidence; ambiguity stays prose. Copy operations use the exact source slice, not visually reconstructed text. Content without a record page must carry an explicit not-applicable presentation outcome in its ingestion ledger.

Every displayable `catalog_id:record_type` pair has an explicit semantic presentation contract; there is no generic fallback. Contracts classify each substantive captured field as `rendered_primary`, `rendered_secondary`, `source_metadata`, `relationship_evidence`, or `intentionally_hidden`. An intentionally hidden field requires a concrete reason. Required publisher fields, contract shape, and catalog/type coverage are build-time validation boundaries.

Record pages apply `PROMOTE`, `SUMMARIZE`, `COLLAPSE`, or `ATLAS_ONLY` treatments to valid correlation edges. This policy governs practitioner relevance only. It never changes the stored edge, relationship direction/classification, provenance, or evidence. Structural containment remains a separate hierarchy and child-inventory input.

## Semantic and currentness review

`data/source-review-manifest.json` is the governed source-review register for every publication profile. Automated source comparison and AI-assisted engineering review are accepted; no human-review prerequisite applies. Its JSON Schema is validated with the repository's existing AJV 2020 runtime. The generator requires an exact match with the catalog coverage inventory, at least three source-linked samples per profile, official currentness sources, and explicit dispositions for semantic content, locator-only content, and upstream currency. Acceptance requires actual source, identity, content, relationship and edition checks appropriate to the claim. A reviewed sample proves only the named comparison; it does not promote structural or count reconciliation into whole-corpus semantic proof.

The disposition vocabulary is intentionally bounded:

- Semantic: `reviewed_no_known_mismatch`, `remediation_required`, or `blocked`.
- Locator-only: `none`, `justified`, `remediation_required`, or `blocked`.
- Currentness: `current_as_checked`, `refresh_required`, `superseded`, or `blocked`.

A supersession applies to the reviewed edition. Record its `reviewed_version` and cite the publisher’s page or file in `official_sources`. Registry migration follows the catalog bundle to its publication and single primary file. Their version, artifact URL and publication identity must agree before a matching publisher decision can change an active edition to superseded. Keep withdrawals and replacements on the individual record. A different edition cannot inherit that review. Keep archived requirements readable for contracts that name them.

Known remediation remains in the generated audit and must not be converted to a passing state merely to satisfy a gate. Publisher landing pages establish publication identity; direct structured artifacts establish parser input. When those are different, both are retained and labeled.

`last_checked` is the source registry's check date. It is not interchangeable with `retrieved_at` or the governed publication review's `reviewed_at`. Product trust surfaces keep the three evidence classes under separate labels, make a missing source check date explicit on source detail, and show the bounded currentness disposition from the publication review without backfilling that date.

Refresh check dates require successful publisher request receipts from the current
accepted source transaction. The shared fetch adapter records consumed HTTP 200
bytes, including publisher-revalidated cached bytes, only when that transaction
explicitly enables its private receipt file. Local cache hits, failed requests,
retained inputs and committed extractions do not establish a check. Receipt files
belong to the source's rollback boundary and are cleared before each retry. The
existing finalization and publication gates still decide whether candidate data
can ship; a green run alone is never source-check evidence.

`check_evidence` retains the exact public URLs, check timestamps and byte evidence
for the source's required retrievals. Canonical publication aliases are explicit;
references, mappings and shared bundles do not implicitly check another source.
All owned artifacts must succeed before a multi-artifact publication advances.
DISA requires the fixed guest public-inventory receipt within its accepted-count band,
actual archive hash verification and independent native XML reconciliation in the
current source transaction. A range probe, metadata count or same-size cache file
alone cannot advance DISA publication checks or close source incidents.
An admitted publication without evidence gets a null check date, never a date
copied from `generated_at`, a review or a local import.

A fixed eCFR date or pinned repository edition establishes only that edition's
retrieval. It records `last_retrieval_checked` and `retrieval_evidence` with scope
`pinned_edition_retrieval`, without advancing publication `last_checked`. A pinned
artifact may support a publication revision check only alongside the adapter's
current publisher revision discovery and complete required-artifact receipts.
`last_imported` and its normalized content hash remain separate from these checks.

The legacy `nist-800-53a-assessment-procedures` check was advanced from the
SP 800-53 control catalog without an SP 800-53A procedure retrieval. Normal
reconciliation preserves that date and its identity-mismatch reason in
`unsupported_check_history`, then clears the valid check. Runtime loading applies
the same correction before persistence, so existing trust surfaces show retrieval
with no recorded check. An explicit null ledger check cannot fall back to a
legacy source date. A later supported receipt-backed check can establish a valid
date while the unsupported historical entry remains available for audit. That
exception requires the exact official SP 800-53A Rev5 procedure PDF URL and a
matching admitted, 53A-owned publisher artifact checksum and byte length; a
similar document name, mapping, other host or control catalog does not qualify.
A later rejected receipt keeps its own unsupported-artifact reason and evidence,
separate from the original legacy proxy event. No 53A artifact is admitted by
this historical correction.

The platform gate considered OSCAL assessment-results for this register, but rejected it because that model represents system assessment findings rather than publication-source review. JSON Schema 2020-12 plus AJV is the existing MIT-licensed, maintained, repository-native validation path and avoids a semantically false OSCAL document.

## Reconciliation gates

Builds fail on invalid or abbreviated checksums, byte or record-count disagreement, missing discovery artifacts, duplicate releases or canonical IDs, missing containment parents, undeclared duplicate parents, cycles, undeclared levels, foreign-catalog ancestors, invalid structured-content offsets, or relationship edges appearing in ancestry. `verify:discovery`, `verify:manifests`, AJV internal-schema validation, and the independent NIST OSCAL check remain separate scopes.


## Zero Trust mapping scope and source preservation

Zero Trust is not one interchangeable framework. DoD activities and overlays, NIST architectural tenets and example builds, collaborator product functions, and Microsoft's maturity questionnaire retain their own publishers, record types, versions and hierarchy. DoD enterprise and operational-technology activities remain distinct. NIST CSF 1.1 mappings must not be relabelled as CSF 2.0. A product in an official example is not an endorsement or a compliance determination.

For the NIST SP 1800-35 workbooks, parse the leading relationship clause(s), including `Supports`, `Is supported by` / `Supported by`, and `Equivalent`. Preserve the publisher's `example of`, `integral to`, and `precedes` properties and all original cells/locators. Compound assertions remain compound. Shorthand without an explicit resolved predicate stays in the retained source data as unresolved; do not default it to `supports` or fabricate an edge. Regeneration changes derived semantics, not publisher text or retrieval dates.

The generated `compare-data/` files are disposable projections of eligible graph edges, not a second source of mapping truth. Their manifest records endpoint scope. Compare validates scope before payload loading and preserves native direction when presenting a reversed view. Tests reconcile every pair's edges and source evidence to the generated graph.

## Portable reference export and completeness

DISA publishes individual benchmark editions. The compilation has its own name and posting date. Keep these separate from each benchmark’s version and date. Distinguish a manual about an automation product from supplemental automation packages by its package role and the publisher’s classification.

Resolve historical copies by catalog, benchmark, edition, vulnerability ID, rule ID and native locator. Use the exact archived package filename against the accepted public inventory. Only an unambiguous publisher Sunset designation can support that label. Distinguish a missing rule in a still-listed benchmark, an excluded package and a benchmark outside the selected library. Absence alone establishes neither retirement nor a successor. Recompute the result on each accepted publication.

Full prior DISA native editions and distinct captured text variants remain in checksum-verified supporting JSON files under `data/curated/disa/`. The catalog's `record_history` descriptor records the path, actual SHA-256, byte length, item count and retained capture count (`edition_count`). Readers restore complete captured records; this storage split neither creates new item IDs nor drops prior text. A changed capture within the same named edition remains explicit; a retrieval-date change alone creates no duplicate. Manifest validation rejects missing, altered, dangling or mismatched supporting history.

DISA discovery uses only the observed public guest read action at `https://www.cyber.mil/webruntime/api/apex/execute?language=en-US&asGuest=true&htmlEncode=false`. Its fixed class, action, body and request fingerprint are defined in `scripts/lib/disa-public-inventory.mjs`; this is not a general POST allowance. No credentials, redirects, cached substitutes, alternate endpoints or requests to the denied legacy directory are permitted. Response consumption is limited to one MiB and a 20-second deadline. Restricted/classified documents remain out of scope.

Completeness needs no recurring human review (owner decision, 2026-09-09). The consumed response must hold between 90% and 125% of the last accepted row count, read from the tracked `data/disa-artifact-manifest.json`; the first baseline is the 417-row response recorded on 2026-11-11 (`tests/fixtures/disa-public-inventory`). The band is never derived from the response being checked, and the receipt binds it so a widened band cannot recover a transaction. A count outside the band quarantines the source, keeps the last accepted data and opens the refresh incident. Each row's exact publisher fields, link and lifecycle are kept. A publisher link whose only irregularity is a repeated slash (`//wp-content/...`, observed on File-2032) is tested for folder containment with empty segments collapsed and is otherwise used literally. This code change does not itself promote source data.

Latest numeric editions are selected across the entire manual inventory before publisher or filename Sunset/Draft exclusions. Equal numeric editions with different filenames, incomparable version schemes and ambiguous lifecycle-marked identities quarantine the candidate. Every row retains its exact publisher fields/link and a reasoned disposition. Explicit lifecycle exclusions remain attributable history; absence never establishes retirement. Only explicitly selected public manuals enter the current native traversal, while accepted earlier IDs, text, editions and citations remain in history.

Public-inventory observation, historical completeness observation, actual archive retrieval and retained-byte/native verification have separate times and scopes. Reusing archives requires their actual accepted hashes, exact URLs and lengths, and preserves their retrieval timestamps. Metadata-only execution fails the source acceptance gate and preserves quarantine, including existing source incidents. Neither `accepted` nor `accepted_partial` may close a DISA incident without current byte/native evidence. Downstream source-freshness reconciliation may update an import/check date in its own scope, but cannot replace DISA publication or artifact acquisition dates with the run date after a changed normalized projection. Actual acquisition dates remain owned by byte attestation. No currentness is inferred from HEAD/range metadata.

Raw responses, native proof evidence, archives and cache history belong to the DISA source transaction under `tmp/disa-cache`; its transaction receipt is explicitly rollback-owned. Any partial retrieval, unexpected inventory, hash/native mismatch or downstream validation failure restores the previous data, evidence, cache and receipt. Receipts bind consumed byte hashes, the fixed request, accepted-count band and native/output hashes; these are integrity hashes, not cryptographic signatures. A receipt code-commit field is internally consistent provenance, not independent proof of what executed. Final acceptance must separately verify the GitHub run and job head SHA, actual checkout Git HEAD, and GITHUB_SHA against the reviewed exact candidate using the existing hosted identity/push-audit evidence; a matching field inside the receipt alone is insufficient. Synthetic receipt/native fixtures test control flow only and are not evidence that a real compilation or native XML corpus was integrated. Full real-byte/native acceptance and the existing independent review/release gates are required before promotion.

`npm run export:reference` exports complete canonical nodes, edges, sources and supporting reference content to the two reference CSVs and a package README. It does not refresh sources, filter to browser-visible records, infer mappings or convert paths into direct edges. Multiple citations remain on one connection row. Nested content and references without canonical connection IDs remain explicit JSON or documented package inventory rather than fabricated graph objects. `npm run verify:reference-export` independently parses every CSV field and checks the ZIP entries against the canonical data.

`npm run verify:reference-relationships` reconciles normalized catalog assertions, mapping-file rows and retained Zero Trust/IoT workbook assertions against native graph endpoints, predicates and source citations. Known unresolved publisher assertions require a source-linked disposition; missing endpoints and silently dropped assertions fail. NIST's IoT draft workbook cites `PT.PT-1`, which is absent from CSF 1.1. Keep the original cell and unresolved disposition rather than guessing a replacement. Draft and historical source status remain separate from whether an assertion has been publicly published.

Integrity, snapshot regression, publisher inventory completeness and relationship reconciliation are separate results. Reviewed snapshot equality and retained native count totals without independent identities cannot establish publisher completeness. Independent native identity inventories establish coverage only for their declared content scope and edition. They do not prove ingestion of every publisher document or the latest release. Export fidelity can pass with these limits explicitly recorded in the package; it must never be described as proof that every upstream source is complete.

Source recovery preserves stable source, item and connection identities. During explicit refresh/recovery, discover literal links from official inventories before accepting a moved locator. Byte-identical recovered sources can reuse accepted captured content. Changed bytes or formats remain candidates until the existing parser, edition, identity and assertion reconciliation gates pass. Ambiguous links, unsupported formats and failed acquisition remain visible; last-good content is retained with its original evidence and freshness limits. Browser discovery/retrieval belongs to explicit refresh/recovery, never ordinary builds or unit tests.

`npm run acquire:reference-inventories -- <catalog-or-source-id> --require-fresh` revalidates the selected source instead of reusing its evidence snapshot. Downloads use content-addressed local paths. Changed bytes return a visible candidate disposition and retain the last-good receipt; failed retrieval retains last-good evidence without claiming a fresh success. `npm run sync:reference-source-recovery` validates captured official-link discovery and actual recovered bytes before updating locators. These commands extend the existing explicit acquisition/reconciliation lifecycle; they add no scheduler or publication authority.

If explicit acquisition fails for a source with an established official recovery inventory, it makes one bounded rediscovery attempt against that inventory. Each inventory is requested at most once per command. Only a unique literal publisher link can become a candidate; an unchanged failed link is not requested again. The raw discovery snapshot, checksum and recovery decision are retained. Byte-identical recovery reuses the accepted identity; changed bytes stop as candidates. Missing or renamed files, ambiguous links, inaccessible inventories and unsupported formats remain visible for source-specific resolution. This mechanism does not infer replacement identities or rewrite mappings.

Access and lifecycle are separate. HTTP403,404,410 or absence from a library cannot establish deprecation, retirement or replacement. Those transitions require an explicit attributable publisher statement; a replacement must resolve to a registered source identity. Prior editions and assertions remain accessible, and no replacement implies a new control mapping. Public archival copies retain their actual host, checksum and comparison method and never masquerade as current publisher bytes. The DoD CIO relocation and the unavailable original overlays binary are regression cases for these boundaries.

## Literal content and complete inventory comparisons

Compare's Content & revisions mode projects the existing public-record set,
excluding structural and retired records. It retains each record's exact title,
published sections and facts from its governed record-presentation contract,
with source identity, edition, lifecycle, and locators. It does not compare
editorial notes or infer uncaptured source text. Chunk counts, unique record IDs,
catalog membership and source resolution must reconcile before results appear.

Automatic alignment uses record type and publisher identifier, never a claim
of semantic continuity between editions or equivalence between publications.
Repeated identifiers require explicit record selection. Missing primary text is
unavailable, not withdrawn. Only-in-A/B groups describe the selected inventories,
not compliance or a publisher's formal change classification. Historical editions
without imported content are unsupported.

The published-mapping inventory uses every eligible mapping in the selected
pair, before display filters, and lists records without a mapping to a public
record in the other inventory. Mappings retain their publisher relationship and
sources; they are not content equality. CSV includes every filtered result,
complete inventory totals, compared fields, source URLs and locators. Pagination
bounds rendering only. Content projections reuse the bounded compare-data
transport and are disposable views of governed records, not a new source registry.

## Pulse reader news and processing evidence (#542, #554)

The existing Pulse producer retains accepted source-change events and their revision counters as auditable processing evidence. Reader news is a separate projection in the same artifact. It never treats file checksums, retrieval stamps, formatting metadata or current-snapshot presence flags as publisher amendments. Older revision counters without semantic text proof remain out of reader headlines.

DISA posting dates and ZIP destinations come from the admitted public inventory reconciliation in the existing artifact manifest. An upload date is labelled posted, not released. Atlas destinations resolve the admitted benchmark title and edition where available, with the relevant publication query as fallback. Product dates come from reachable Git shipping evidence. Reader filters and event permalinks are URL-owned. No new crawler, external feed or ingestion pipeline is introduced.

A retrieval-only source cannot gain checked_at in validation envelopes. An explicit valid source check remains distinct from the downloaded edition, acceptance date and file verification. Per-source holds keep accepted data and their own limited scope even when the refresh transaction succeeds.

A product presentation may omit a superseded announcement from reader news with `reader_visibility: "omit"`. This editorial choice supplies no shipping or withdrawal fact. The actual Git-derived event remains in the processing audit; omission never creates an event or changes its date.

Reader news retains every eligible entry from the available accepted inputs. The page expands in forty-entry increments through a native URL-owned history link; category choices are derived before that display boundary. Neither a large posting batch nor the bounded raw audit window may remove an older eligible category from reader discovery.

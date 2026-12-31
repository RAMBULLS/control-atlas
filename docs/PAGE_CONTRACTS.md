# Control Atlas Page Contracts

- **Owner:** Product owner and Muse
- **Status:** Canonical
- **Last reviewed:** 2026-12-12
- **Supersession:** New owner-approved page direction replaces the affected section here and its tests in the same change.

Every route uses one of six shared jobs. A route renders one `<main>` and must not mount another page beneath it.

## Shared shell

The six primary destinations are Home, Atlas, Library, Compare, Resources and Pulse. Each stays one click away on desktop and phones. Sources, About and Saved records remain in More pages and the footer. Existing Guides and Templates routes and downloads stay accessible through relevant research and resource links. Header search stays available at every width. Ctrl+K opens global search.

Use the shared spacing and width tokens. Give controls at least 44 pixels of target size, keep keyboard focus visible and pair color with a text label or symbol. Avoid page-level horizontal scrolling.

On desktop, collapse the sidebar to give the map or results more width. Library previews and publication details open in a dismissible side panel. Saving a public record stores its identifier, name and publication in this browser only. On a benchmark, keep the short title, release, date and official link in view. The full title and source belong in Details. Keep the rule identifier, text and written severity together.

Start Here is consolidated into those destinations. Old `/#/start` bookmarks replace to Atlas by default. Saved goal and context answers translate according to the 28-row acceptance matrix in `src/app/start-here-compatibility.mjs`; the mapping can lead to Atlas, Library, Templates, or Resources and never names a publication. Unknown context cannot imply an applicable source. The compatibility route has no separate page or navigation entry.

## A. Landing

Home presents the product purpose, one primary search action, and concise entrances to Atlas, Library, and Resources. It does not duplicate legal, source, or provenance boilerplate already owned by About or the footer.

The reconciled #540 sprint and approved VIII composition supersede the older #283/#525 region arrangement underneath the owner-restored Depth-0 signal cover. The original pre-#526 cover appears on the first Home visit per session, uses real generated scope values and its original rotating Ctrl + Alt signature, and dismisses only with Enter or Enter the Atlas. Keep focus inside the active introduction, block competing search shortcuts, and return focus to the workspace on dismissal. Restore the previous inert/scroll state exactly once on cleanup. Deep links remain directly accessible; no JavaScript leaves the cover hidden; denied session storage must never prevent entry. Cold and hydrated Home share the renderer and controller. Reduced motion is static, including a change during rotation.

Home leads with one working search and the existing Atlas geography. Selecting a territory updates its preview in place, keeps the current scroll and offers an explicit link into Atlas. Enter and Space match pointer selection, including before hydration. Reset clears the preview without changing the route. Native topic links remain available when the illustration cannot be used.

The same bounded generated Pulse briefing appears on Home and its dedicated page with the same titles, dates and destinations. Resources remains adjacent. Home does not fetch the full graph, Library search index, constellation pool or complete Pulse history.

All main destination headers use MissionPageHeader and SITE_COPY for one Oswald title, one Inter action sentence and the common datum rule. Library, Resources and Pulse share CategoryButtons with meaningful Tabler icons, text, a selected state and 44px targets. Library uses the eight publication groups from VIII, with its full direct directory below an optional constellation. The constellation derives every eligible term from the existing Library index, measures its rendered text, packs nonoverlapping targets and preserves a complete rotation pool. Label tones and scale follow VIII, with restrained monospace identifiers. Two-axis label drift stays inside stationary targets; hover, focus and touch lock engaged labels while empty space leaves motion running. Decorative glints never represent relationships. Hover, focus, touch, manual pause and reduced motion stop target replacement. Retain a small weighted orientation set and progressively fade one eligible discovery about every six seconds; rotate oldest eligible discoveries across the field and avoid immediate re-entry. Never repack surviving targets or reset their motion phase during idle turnover. Keep secondary terms proportionate at narrower desktop widths and at least four readable terms where phone geometry permits. Search typing and category scope hide it immediately. Family terms open the exact family in their admitted publication, including the matching STIG/SRG benchmark; they do not use a broad text query for a known family. Cached term destinations are normalized at consumption. Back restores the actual originating link.

## B. Workspace

The Resources selection tray asks for two resources, then one more. With two
or more selected, View comparison focuses the table heading. Keep the selected
comparison available while filtering. Include each resource's purpose.

Atlas links between SP 800-53 and 800-53B open the Baselines chooser in either
direction. Readers choose two baseline records before running the comparison.
Ordinary published framework pairs still open their mapping results directly.

Library and Resources share search, visible desktop facets, a compact responsive filter drawer, result count, sorting, and incrementally rendered results. Empty search presents useful browse choices rather than the full corpus.

The Library Area filter labels its record totals as covering the full Library. The results bar reports the current query and selected filters.

**Compare records** opens selection for published Library records and uses their published mappings. **Compare resources** opens selection for the Resource details table, which requires at least two resources. Both show the selection count and offer **Cancel comparison**, which clears the selection and preserves the search and filters. The global **Compare** link opens the workbench.

When comparing two resources, keep both visible on a phone. Separate supported inputs, outputs, access and limitations. Show the recorded release and its date separately from the date Atlas retrieved tool information. Repository activity does not establish a release. Use the same reading layout for tools from both registers and show access restrictions before the external action. An exact tool name comes first in search, followed by distinct titles that start with that complete name.

In a narrow framework comparison, distinguish the starting requirement from its indented references even when the table headings are out of view.

Library search semantics (`src/app/runtime.mjs`): every word typed must appear somewhere in a record's identifier, title, family, publication name, publisher or official text. An exact identifier, including spaced or zero-padded notation such as `ac 2` or `wn19 dc 000290`, resolves first. Identifier notation is tried before the query's own words, but it is only an aid: if it finds nothing, the search retries with the words as typed, so a query about a product and version (`windows server 2019`, `red hat 8`, `sp 800-53`) never becomes an empty page because it resembled an identifier. Bare numbers match whole numbers only. A query that contains the name of a publication (its governed source name) ranks that publication's records first. A genuine zero says so, keeps the query, and offers only recovery options counted against the real index: dropping one word, or clearing filters.

When a Library search returns no records, the reader can also follow a labeled link to a working file or service that matches a verified search phrase. Show the link only when that destination is available in the current registry. Keep the original query in the Library results history. Global search shows the same verified destinations alongside its existing results.

## C. Adaptive Explorer

Atlas is one route, `/atlas`, drawn as a territory sheet: nine areas laid out as one landmass, with each publication a named place inside its area. The design, its rules and its data are specified in [ATLAS_VNEXT_DESIGN.md](ATLAS_VNEXT_DESIGN.md); this section is the page contract.

The page has these parts and never shows an empty inspector:

1. **Atlas** — the title and, once something is selected, a breadcrumb (`Atlas › Area › Publication › Record`).
2. **Search** — one box for records and publications. An exact record identifier opens that record; a publication name or alias opens the publication; ambiguous text hands off to Library search; no match stays on the page with "Search all records" and "Browse the Library".
3. **Topics** — a list of practitioner journeys in the map sidebar, inside the topics disclosure on phones: RMF & ATO, STIGs & SRGs, Zero Trust, CMMC & CUI, FedRAMP, Controls & baselines, Assessment & evidence, Threats & defenses, Working files. Each opens a card of real destinations: publications with the practitioner name first and the exact publication identity beside it, records, Compare pairs that have published connections, templates and task guides, resources, and the policy cited for those publications. RMF leads with its seven steps, followed by Working files; its expansion and supporting explanation follow these actions. The first working-file link remains visible in the desktop inspector, with 44px action targets. Other journeys retain their introductory explanation near the title. Other journeys lead with their publications or evidence, except Working files itself, which stays file-first. Returning from a journey link restores focus and its position inside the desktop inspector without shifting the whole map to compensate for clipped content. A journey is Control Atlas navigation; it never draws a line or claims applicability. **Policy & directives** sits at the end of the list as a secondary link to the statutes, regulations and directives, grouped as the source register groups them, each with its source record, official text and the publications that cite it.
4. **Context** — narrow by Program, Product and Asset. Choices show as "Showing material for:" chips with Clear context; a publication is highlighted when some of its records match, never because it carries the choice itself.
5. **Layers** — only layers the data supports. Today that is Publisher. A layer changes styling and never moves a landmark.
6. **Share this view** — copies the canonical link and says "Link copied" only after the clipboard accepts it.
7. **Info** — what the map does and does not claim.
8. **Map** — the sheet itself, with a details panel that exists only when something is selected, a pin tray that exists only when something is pinned, and "Other publications · N".

Selection is URL state, so refresh, back, forward and shared links all restore it (`atlasLimb` area, `atlasFramework` publication, `node` record, `atlasJourney` journey, `relationshipView=list` a record's full connection list, `atlasPins`, `atlasResearch` = `path`, `shared` or `upstream`, `atlasFrom`, `atlasTo`, `atlasDirection`, `atlasLayer`, `atlasContext`, `atlasDataset`). A computed path is never written to the URL, only its endpoints. Links from the retired classic Atlas are translated on arrival (`routeIdentity.ts`): `atlasBenchmark`, a record-id `atlasBaseline` or `atlasFamily` open that record; `atlasFamily=group:<catalog>:n` opens the publication; `atlasRmfStep` opens the RMF journey (and the step record when it names one); `relationshipView=list` (or `table`) on a record opens its full connection list; everything that only described how the old board was drawn is dropped.

Rules the drawing must keep:

- Position is navigation only. A landmark's place comes from its explicit slot id in the governed geography file, never from counts, filters, layers, array order or view state. Neighboring territories imply no authority, applicability, equivalence, dependency or hierarchy.
- A line means published records connect two places, and every line opens the evidence behind it. Nothing is drawn from the editorial dependency spine, from shared publishers, or from adjacency.
- A hub shows a bounded, deterministic set of its relationships first (the four with the most published record connections), states how many more exist, offers relationship-type choices and "Show all N", and always lists the complete set in its details.
- Empty territories are drawn muted and carry no name at rest. Names are never shortened by character count; a short name is a reviewed alias.
- Shared ground is stated honestly: all, some, and none. "Nothing is shared" is an answer, not an error. Compare is offered only for exactly two publications; otherwise it is absent, not disabled.
- Motion is decoration and is removed under `prefers-reduced-motion`.

On a phone the page is list first: the territories and the selected item's facts are lists, and a small tappable map shows where you are. Nothing the map shows is available only on the map.

The relationship network (11 MB) and the hierarchy spine do not load for the sheet. It reads a 15 KB publication index built with the site; the connection index used for record traces (67 MB, 2.8 MB compressed) loads in a worker only when a record is focused or a record-level question is asked.

## D. Record detail

Every supported catalog/type resolves to one of six roles: atomic record, container, publication/document, entity/contributor, assessment/question, or implementation artifact. All roles share identity, official source action, source facts, publisher hierarchy, and a bounded relationship handoff; role composers control only the source-native middle of the page.

The owner-approved record mockup for issue #254 governs this composition:

1. **Identity and actions:** Canonical breadcrumb, publisher-native identity, and publisher-authored title. STIG rules and SRG requirements use the native finding identifier alone as the detail H1 (for example, `V-205646`); their full official finding title remains immediately below. The breadcrumb names the area, publisher, concise benchmark, and finding without repeating the umbrella DISA catalog. Full benchmark identity and publisher hierarchy remain available. Critical software measures retain the full objective in the breadcrumb and use the publisher’s measure ID for the H1. Reloading a record and going Back restores focus to the original result and preserves reading position. Qualified identities in Library/Atlas, generated titles, and other record roles are unchanged. On desktop, the primary source, connections, and secondary-action controls form a compact cluster beside the identity. Offer one action per destination. Use **Compare this record** for item comparison and show **Copy link** directly when it is the only secondary action. Copy the canonical record URL and confirm success only after the clipboard write succeeds. Keep failure guidance visible if both clipboard methods fail. The utility rail begins alongside the identity, not beneath the entire header.
2. **Discovery tags:** In **Explore related**, use one compact wrapping strip of clickable pill tags with decorative dimension glyphs. No literal hash prefixes, visible dimension rows, or explanatory heading. Records and Resources share this tag grammar. Only registered stable IDs produce tag filters. Record kind, Atlas area, and publication titles remain facts/navigation, never synthetic tags.
3. **Section navigation:** Visible source sections determine the jump controls. A jump scrolls and moves focus within the current record; it must not replace the hash-router record URL. Absent sections have no jump control.
4. **Source content and hierarchy:** Preserve complete publisher text, source-native fields, and the role-specific structure. For STIG/SRG Overview, show finding identifiers and severity. The full benchmark title/version belong to the rail, not a duplicate Overview fact. Omit the repeated `Publisher source` line for normalized publisher records; retain explicit attribution for Atlas editorial or publisher-derived material and all missing-source warnings.
5. **Related records:** Render inline-visible evidence-backed relationships, compact counts, counterpart navigation, source evidence, and bounded samples. Additional counts point readers to the single **See connections** action. Structural parents/children remain separate. Atlas-only relationships do not create a fake zero-count panel; Atlas navigation remains available.
6. **Utility rail** keeps the official text in view. STIG and SRG findings start with a compact, visible Overview. Use each supported section once, in order.
   - **In this publication** shows the full publication or benchmark title, version, status and scoped browsing links. Use the publisher’s record nouns. Avoid repeating the primary official source.
   - **About this record** shows type, publisher, freshness and source details. On benchmark-backed findings, keep the benchmark date, compilation name, version and source register link under **View source details**. Distinguish compilation facts from benchmark facts.
   - **Explore related** contains clickable tags, their explanations and relevant combinations. Preserve AND/OR filter behavior and distinguish derived associations from direct evidence. In-page jumps preserve the current record route.
   - Show **View in Atlas** if the header lacks an Atlas action. Offer a short list of relevant resources with origin, access restrictions, links to details and separate external links. Keep **Report an issue** directly accessible.

Open only **In this publication** by default on desktop. At 900px and below, place the rail after primary content and Related records with all three disclosures closed. Keep keyboard and touch toggles accessible across breakpoint changes. Let a tall rail scroll with the document. Keep ordinary words intact in mobile actions. Preserve reading order in the DOM without duplicating content for different widths.

- Atomic records lead with official content, then implementation or assessment material and important governed relationships, followed by the utility rail sections.
- Containers lead with publisher description when one exists, hierarchy, child inventory, counts/facets, external governed relationships, followed by the utility rail sections. Missing optional publisher prose is an honest absence, not a record error.
- Publications/documents lead with publisher/version/status, summary, structure/content, contained objects, related publications, and utility sections.
- Entities/contributors lead with publisher context, participation, important related records, and utility sections.
- Assessments/questions lead with subject, procedure/question, objectives/options, methods, related requirement, and utility sections.
- Implementation artifacts lead with what they implement, architecture/function, guidance, mappings, and utility sections.

Commands and exact configuration render as copyable snippets. Explicit sequences render as ordered lists; independent actions render as bullets; ambiguous source text remains prose. `Related records` is grouped by publication and relationship type. Structural parents and children never appear in it. Presentation policy may promote, summarize, collapse, or route valid relationships to Atlas only; the underlying graph remains exhaustive.

Publisher-native identifiers remain identity-led in record headings and browse results. When Control Atlas generates a stable record key, the publisher-authored title becomes the primary identity and the human record type plus governed publication name supplies nearby context. The generated key remains unchanged in routes and data, and appears only as a labeled, copyable `Control Atlas stable ID` detail rather than primary or accessible copy.

## E. Directory

Restricted service results show reviewed access requirements from the resource inventory when available. The card names the provider and links to the resource page with full access details. Tools remain searchable by name, and returning from a resource preserves the query and List or Map view.

Guides and other small curated directories use typed entries, a clear sequence or grouping, and direct destinations. They do not invent another search-workspace pattern. Guides retain task procedures with goals, cited source basis, output checks and a direct next action. A linked publication offers a return to the verified originating guide alongside the Library link. Older explanatory guide links and the RMF overview guide resolve to the Atlas, Library, Compare, Templates or Sources page that now owns that job. An unknown guide shows the current directory with a short explanation.

## F. Focused workbench

Baselines compares complete published control selections using canonical control identity. Only in A, Shared and Only in B describe membership, never compliance or equivalent parameters. Shared rows retain both selections' evidence. Baseline names include publication, version and recorded lifecycle; unsupported selections and missing data remain explicit. Search and group filters apply to all CSV rows, with source URLs and spreadsheet formula protection. Existing pagination bounds the visible controls. Revision text comparison is unavailable here; mapping documents alone cannot stand in for historical catalogs.

Compare, Templates, and other task flows present scope, working controls, results, and next action in that order.

At the start of a comparison, each mode states the result it provides. The mapping workbench shows scope once a source is selected. Compare results lead with the selected publications, the count of published mappings, and the mappings themselves. Frameworks, Implementation, and Specific item have different admission rules. Component-function mappings from NIST Zero Trust are available under Implementation or for an exact item; they must not be presented as whole-framework equivalence. Admission comes from the same published, cited graph edges used to generate the pair read model. An unsupported pair or wrong mode is explained from small metadata before any mapping payload is requested; a wrong mode offers an explicit handoff with the original selections preserved.

Compare downloads only the admitted pair's content-addressed header and bounded chunks, never the full graph or Library search index solely to compare. Chunk size and concurrency are transport budgets, not caps on available mappings. A failed or incomplete load remains an error with Retry and usable selection controls, never an empty successful result. Candidate, structural, authority-only, uncited, and unknown-predicate edges cannot qualify a pair. A stale explicit source filter cannot silently change to another source.

The displayed relationship always reads from the displayed source toward the displayed target. Reversing the columns inverts directed predicates (for example supports / supported by), not the publisher assertion. Evidence and exports retain the original endpoints, original predicate, relationship properties, workbook cells and source references. Search, connection type and crosswalk source share one toolbar. Existing source-row pagination and immediately visible virtualized target windows bound the DOM; counts and exports cover every matching mapping. Modest target sets have no additional reveal click. Evidence details may remain collapsed. Choosing the second publication runs the comparison; a configured link without `compareRun=true` retains its deliberate run action. No published mapping is not a claim that the publications are unrelated.

Full connection lists replace fixed 50-row windows rather than accumulating rows. Lists of 50 or fewer connections show every row without pagination. Larger lists retain complete counts, direction, provenance and source references, with keyboard-accessible Previous, Next and Last controls. Opened Compare evidence similarly uses 25-mapping windows independently of source-record pagination; modest evidence sets remain complete. Target windows, source-page URLs and whole-result exports keep their existing behavior. Library related-content groups show every curated entry; their former eight-entry preview was not a completeness boundary.

Template browse cards lead with the file's purpose, formats and destination. Secondary setup and usage notes use a separate native disclosure, outside the primary link. A cited source does not by itself justify a program-applicability badge. Choosing a document still exposes its purpose, limitations and ordinary setup fields without a reveal click; its governed source basis and selected context remain available.

## G. Publications and Sources (the trust layer)

One resolver, `src/ui/lib/publicationIdentity.ts`, answers who published a publication, which edition Control Atlas uses and how fresh it is. Atlas, the Library, the publication page and Sources all read it; none keeps a naming list of its own. The practitioner name is Atlas's reviewed alias (`atlas-territory-geography.json`) for a mapped publication, otherwise the source register's `display_name`. The exact official title is the register's `name` and is shown beside the practitioner name whenever it says more. The publisher is the register's `owner`, with the long form only where the curated identity registry records one.

A publication page leads with a compact identity, the publisher, version, written status, source freshness, and indexed record count. The official publication link names its destination and announces a new tab. Material edition or coverage warnings stay visible. When a file refresh fails and Atlas retains the accepted edition, the publication and its Sources detail report that outcome and the attempt date if known. At desktop and phone widths the search and first result belong in the opening workspace. The initially closed Publication details section holds the synopsis, record kinds and coverage basis, edition history, recorded policy basis, Atlas destinations, and supported links to crosswalks and templates. Optional sections need supporting data.

DISA browsing starts with the selected public library. A separate history choice keeps earlier benchmarks and rules reachable. Preserve that choice on reload, Back and while narrowing or clearing a query within a selected STIG or SRG publication. A new global query searches across publications. Direct identifiers and saved links resolve even if the record left the current download. Show the edition and the reason for a historical label in search, on the record and in comparisons. Make that information available to people navigating by result link. A missing rule links to the current edition of the same benchmark when available. This link is for navigation. A publisher replacement requires its own evidence.

DISA benchmark results show the indexed release, date if recorded, and release-specific count. Choosing a benchmark clears the benchmark query from the rule search and preserves that query on the return link. The selected benchmark and release frame its rules. Use the first indexed current release by default and label partial retained releases explicitly. A URL retains a chosen release, rule query, and page. An unavailable release shows a recovery choice. Browser Back returns to the selected row with the original scope, focus, and position.

Dates are separate facts and are never merged: the publisher's version or current-through statement, the date Control Atlas retrieved the material, the date it was last checked against the publisher, the date the accepted snapshot entered Control Atlas, and Control Atlas's source review. When a Title 32 publication check is overdue and a later dated-file check is verified, the warning identifies the file edition and both check dates. A retrieval date recorded in the version slot is shown as "Not stated by the publisher" with the retrieval date explained. Lifecycle is the register's value; "Not recorded" never becomes current, and a newer edition existing never retires an older one unless the source review records it.

Sources defaults to the complete canonical publication and policy register. Publications (`layer=publication`) and Policy & directives (`layer=policy`) remain category filters; every matching canonical row is visible without a reveal control. A separately labeled, searchable supporting inventory retains aliases, reference and ingestion material without promoting them to canonical publication identities. Source trust rows wait for source metadata to load; genuine missing fields remain explicitly unrecorded. Resources lists likewise render every matching directory entry, while large record and evidence workspaces retain their existing bounds. The inspector leads with identity, the four status facts (Version / current through, Status, Source freshness, Control Atlas coverage), the official action and the dates, then known limitations and the recorded basis relationships ("Recorded as the basis for" on a policy document, "Recorded policy basis" on a publication, each stating that it does not decide legal precedence or applicability). Source files, published crosswalk evidence and reference material follow; an inventory of more than four items starts collapsed. Stable IDs, checksums and provenance classes live under Technical details. Workflow, branch, job, validator and hold reasons never appear publicly; an update held for review is described only as the previously accepted edition remaining in place.

Use one labelled publisher selector at every width. List every publisher with its count, most sources first. Use **Issuer** for Policy & directives. Restore the selected value from `?publisher=` on shared links and through browser history.

The publication page and Sources share one content grid. They are one journey — a reader arrives from the Library, opens a publication, and follows Source details — and a different page width at any step in it is a visible jump. `tests/e2e/layout-guardrails.spec.mjs` holds the two to the same gutter.

The generated Publication Acceptance Matrix (`npm run audit:publication-matrix`, gated by `tests/graph/publicationAcceptance.test.ts`) covers every public publication in the corpus, classifies each missing source fact, and blocks any publication whose Atlas, Library, publication page and Sources identity disagree.

## Public copy

Public copy is written for the practitioner doing the work, not for the people who built the product. Every default surface answers three questions: what is this, why does it matter to the work I am doing, and what can I do next. If a specific fact exists, state the fact; vague reassurance is not a substitute for a date, a publisher or a count.

**Describe the job, the subject and the payoff, never the interface.** Each line names a real subject, the practitioner's job and a useful outcome: what they can understand, find, trace, compare or build, what changed, and what to do next. It does not narrate how to use the interface, how a page is arranged, how Control Atlas grouped or processed something, or the reader's "work" in the abstract. An implementation fact appears only when a reader needs it to trust a source.

| Interface narration | Job, subject and payoff |
| --- | --- |
| Explore by what you're working on. | See how federal cybersecurity fits together. |
| Records grouped by the question they answer. | Find controls, baselines, assessment procedures, STIGs, threats, and more. |
| Not sure where to start? Start guided setup. | Not sure where to begin? Find a starting point. |
| Ways to work · This page lets you… · Use this to… · Control Atlas organized… | Follow published crosswalks · Build the working files · See what changed · Open the official source |

Ordinary verbs are fine when the object is concrete: "Explore the Atlas", "Browse controls and requirements" and "Open the official source" all name a real thing. The test is the whole phrase, subject plus job plus outcome, not whether it starts with "Explore", "Browse", "Start" or "Use".

Source trust information is concrete: publisher, official title, version or current-through, the retrieval date and the check date kept distinct, lifecycle, what Control Atlas indexes, any known limitation, and the official source.

**Never on a default surface.** Process and meta narration, in any wording:

- how something passed our own review, for example "Nothing appears here until it passes review"
- what Control Atlas has accepted, decided or validated as the subject of a sentence
- the product describing its own pages, for example "Home shows what changed" or "This page now..."
- release announcements as the framing for a source change, for example "New in Control Atlas" when the subject is a publisher's update
- "We shipped", "This feature", and other product-changelog voice
- any mention of CI, builds, tests, review queues or validation machinery
- implementation reassurance, and self-validation that asks the reader to trust the product because our own process says so

**Never on a default surface.** Implementation vocabulary: workflow, job, branch, validator, normalized, build artifact, dataset identity, internal route or state names, quarantine or hold tokens. A reader who opened a technical-details view has asked for that information and may have it there; nobody else has.

The reason an update is held is never public. Say only that the edition Control Atlas last added is what is shown.

**Enforcement.** `PROHIBITED_PRIMARY_SURFACE_PATTERNS` in `src/shared/site-copy.mjs` holds the phrase set; `tests/copy-contract.test.mjs` checks product-authored source files against it, and `tests/e2e/public-copy.spec.mjs` checks the *rendered* text of the critical public routes, which catches copy assembled at runtime that a source scan cannot see. The rendered check exempts a subtree marked `data-technical-details`, which is the only escape hatch and belongs on genuine technical-details disclosures. This is a small, maintained phrase list and a rendered-text check, not a general English linter: it is meant to stop the class of copy we have already shipped once, not to grade prose. The copy-contract test also pins both sides of the interface-narration rule: phrasings that must be caught, and ordinary verb phrases that must stay legal.

## Responsive verification widths

All page contracts are checked at 320, 375, 390, 768, 1024, and 1440 pixels. Required assertions cover visible primary content, document height, useful-space utilization, DOM size, overflow, focus order, keyboard operation, and preserved back/forward and deep-link state. Atlas mobile is list-first; it never presents a shrunken canvas as the only way to reach evidence.

The record acceptance matrix is part of the required browser gate, not only an optional local command. New record screenshots are captured as review-only visual evidence alongside existing committed pixel baselines; capturing an image is not itself an assertion that it matches the approved mockup. Review those images before accepting a record-layout change.

## Templates (working files)

Templates are working files for a practitioner's job. They are not a catalog of things Control Atlas can generate.

- **Entrance.** Files are grouped by the job to be done (for example "Build hardware and software baselines"), not by RMF stage. Each card says what the file is for and what it does not replace. The local navigation offers only the two views of this section, By task and All working files; Resources stays in the main navigation.
- **Steps.** The step bar reads Choose, Set up, Review & download. Each step is a visible panel on the page, and the bar follows the real state: step 3 lights up only when the file is ready to download.
- **Setup inputs.** The template registry declares which fields appear and which are required. The preview and download use the same choices the reader can select. An unavailable choice from a saved link is explained at its field, and changing the catalog clears catalog-specific choices.
- **Context and basis.** "Selected context" is what the reader chose (for example SP 800-53 Rev. 5 and the Moderate baseline). "Artifact basis" is what the file is built on, taken from the template's own `provenance.basis`. Public copy is never chosen by the position of an entry in `source_refs`.
- **Interoperability labels.** Only three are allowed: Verified interchange (tested with the destination), Field-aligned (documented fields and values, import not verified), Concept-aligned (same working concepts, not an interchange schema). Nothing is called compatible unless it is Verified interchange. The registry validator enforces this.
- **Program text.** A program's rules and sources (for example FedRAMP) appear in a file only when that program is the selected context.
- **Validation is per artifact.** Every dropdown, date rule, required flag and column group is declared for one table of one artifact in `src/app/template-columns.mjs`. Nothing is looked up by header name alone. Long lists live on a hidden `_Lists` sheet.
- **One notice.** A generated file carries one short notice, not the long product disclaimer plus the review notice.
- **No inferred decisions.** A control baseline selects controls. It is never turned into a statement about a system's impact level. Files do not fill in implementation status, inheritance, Not Applicable, assessment results, findings, cadences or vendor lifecycle dates.
- **Template definitions.** Indexing and site publication reject duplicate or unsupported document routes, invalid field definitions and unresolved source or resource references. The existing source labels used by older working files remain valid.
- **Tasks.** The selected task leads with its own title and ordered steps. A step may link a companion template declared by its task. Each assigned file appears once, at the step where it helps. Unassigned companions remain available after the steps and handoff checks, followed by a separate list of other working files. A task with no template is guidance only. `tests/artifact-nexus-registry.test.mjs` checks task and step references, and `tests/template-wave3.test.mjs` checks template reachability.

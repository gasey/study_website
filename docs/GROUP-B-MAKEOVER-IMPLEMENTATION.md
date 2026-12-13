# Group B makeover — learner experience and implementation guide

29 November 2026 · Design, implementation guide and local implementation status.

This deliverable designs both Group B Gazetted and Non-Gazetted. The learner and read-only admin source-audit slice described below is deployed on `study.hawayu.in`; it does not certify complete exam or question-bank coverage. The accompanying [interactive prototype](design/group-b-makeover/index.html) uses explicitly labelled illustrative records. Classification decisions follow [the Group B companion guide](GROUP-B-CLASSIFICATION-GUIDE.md) and the existing [question-tagging policy](QUESTION-TAGGING-RULES.md).

### Implementation status (29 November 2026)

- The canonical `/exams/:id` pages now show **Questions · Exams · Subjects · Papers · Progress** for both Group B hubs. Common is the default; its new `reviewed-common` server area requires an approved primary subject path **and** an explicit English or GK/GS source-paper role. Specialist uses the existing explicit technical-paper area. All uses the complete published collection. Original paper links retain the full source.
- Exam selection sends the exact paper IDs in that published source-label group to the question list and facets. The server intersects these with collection membership and chooses provenance from the selected source set. The directory groups only case/whitespace variants and printed `Paper I (Subject)` suffixes; it does not assert that other similar titles are the same recruitment. It links a separate published exam module only when the server finds shared exact paper membership.
- The admin Modules & schemes workspace now has a Group B audit for published source papers, role assignment gaps, zero-extraction papers, held counts, PDF links and exact-paper child-module links. Expected-notice coverage remains **not established** without a reviewed dated inventory. The admin check is read-only; it does not certify or bulk-approve roles.
- Focused API tests pass (`api/tests/test_group_b_study.py`, 6 passed); the web build passes. The live browser confirms the directory, default exclusion, exact two-paper exam selection, source provenance, separate-exam links and admin audit. Production readback gives Non-Gazetted Common 1,265, Specialist 2,422 and All 12,825; Gazetted Common 384, Specialist 0 and All 889. The two-paper Non-Gazetted selection returns 120 Common questions and the same facet count.
- The content choice now persists separately in local storage for each hub. An explicit `content_scope` URL overrides the saved choice. Switching hubs reads the destination hub's own choice. The committed-baseline admin page has a dedicated Group B coverage tab; the locally developed control centre also embeds the same audit in each hub.
- Deployment used the current live frontend as its baseline after a normalized asset comparison showed the local and deployed feature bundles match outside this Group B change. Only three API files were installed; frontend assets were staged with an atomic entry-page switch and rollback backups. A follow-up fixed old paper Browse links that sent Non-Gazetted readers to Gazetted, and replaced unconditional green admin readiness badges with honest unchecked states. See [release receipt](../reports/group-b-makeover-release-20261129/README.md).
- Still pending from the full design below: reviewed recruitment/sitting registry and official expected-exam denominator, structured department/route/discipline filters, appearance-level suitability decisions, and exact learner preview before publication. The live admin audit finds 116 Non-Gazetted paper roles unassigned and one source paper with zero extracted questions; neither is silently treated as Common.

## 1. Product decision

Keep two recognisable preparation hubs, **Group B Non-Gazetted** and **Group B Gazetted**. Each compiles its published sources and lets learners narrow by exam, department, content and subject. Individual exams remain independently accessible. Membership references the same questions and original appearances; it never copies questions into a second bank.

The default for a new, unfiltered visit is **Common subjects**, with **Exclude technical / specialist questions** switched on. This includes reviewed common English, GK/GS, reasoning, arithmetic and other applicable common content even when it came from a technical recruitment. It excludes both specialist content and content whose suitability has not been resolved. A visible **All questions** choice reaches every learner-visible question in the hub, including unresolved classifications and written questions. Existing source, assessment and scoring restrictions still apply.

The checkbox and the three shortcuts are one state, not competing filters:

| Choice | Stored selector | Checkbox | Meaning |
| --- | --- | --- | --- |
| Common subjects | `content_scope=common` | On | Reviewed common preparation; specialist and unresolved content excluded |
| Technical / specialist | `content_scope=specialist` | Off | Reviewed specialist content; discipline filter available |
| All questions | `content_scope=all` | Off | Every available item, including unresolved content |

Turning exclusion on selects `common`; turning it off selects `all`. Selecting Technical selects `specialist`. A study preference is a browsing choice, never a statement that a student is or is not technically qualified. Save it separately for each hub, with explicit URLs taking precedence. Opening an original paper shows the complete permitted paper and clearly states that the common-only filter does not apply there.

## 2. What the current product actually does

Read-only public API and live learner UI inspected on 29 November 2026:

| Hub | Source PDFs | Available questions | PDFs with an explicit entry in the legacy role file |
| --- | ---: | ---: | ---: |
| Non-Gazetted | 168 | 12,825 | 52 |
| Gazetted | 15 | 889 | 6 |

The role configuration reports version `2026-11-04.1`. The last column measures configuration coverage, not missing questions, semantic correctness or answer verification. These are dated observations, not constants for UI code.

The live Non-Gazetted Browse view showed general questions alongside a specialist X-ray-technician question. It offered a long subject selector and paper selector, without a direct common-only exclusion control or structured department/exam directory. The source library has grown faster than its preparation navigation.

Important implementation findings:

- `/exams/:id` uses `ExamPage.tsx` and its generic `ModuleQuestionBrowser`. It currently does not pass a Group B study-area selector. Fixing only the older `/group-b` screen will not fix the canonical learner route.
- `GroupBStudy.tsx`, `groupBStudy.ts` and `group_b_study.py` contain legacy English/GK/technical navigation and explicit paper roles. These are useful migration inputs, not a complete new classification model.
- `services/selector.py` already centralises collection membership. `/questions/facets` already exists. Extend those contracts instead of implementing a second bank or resolver.
- Existing facets accept structural filters, but do not yet implement the complete exam/department/content/discipline selector proposed here or all personal/search intersections.
- The local `ControlCentreModules.tsx` currently labels reference integrity and tag cleanup as successful unconditionally, and converts some failed loads to empty lists. Replace these with measured checks and explicit unknown/error states. This is a source-code finding, not a live-admin certification.
- `PaperProfile` already stores exact scheme revisions and `section_appearances`; reuse this for mixed-paper boundaries. Do not assume printed question numbers are globally unique.
- The earlier [coverage audit](../reports/group-b-non-gazetted-coverage-20261129/README.md) identified 87 archive links needing identity reconciliation, not 87 proven missing PDFs. JSO and other notified recruitments still need separate coverage work.

Earlier plans describe some work as unimplemented that now exists in code. This guide uses the inspected implementation as its baseline. It preserves the established decision against a learner-facing merge engine: selecting exams here narrows one published umbrella collection.

## 3. Learner information architecture

Use the current Finna shell, Figtree and semantic light/night tokens. Keep a compact title, a Gazetted/Non-Gazetted switch, and one navigation row:

**Questions · Exams · Subjects · Papers · Progress**

Put scope guidance under an expandable **About this collection** disclosure. Avoid three overlapping navigation bars or a tall dashboard before the questions. The first viewport should show the content choice, exclusion control and useful content.

### Questions

1. Content shortcuts: Common subjects / Technical & specialist / All questions.
2. The labelled exclusion switch and scope summary: “Common questions from all included exams. Technical and unclassified content excluded.”
3. Primary filters: Subject → Topic → Subtopic, and Exam. Labels are visible, not placeholder-only.
4. **More filters** reveals Department, Discipline, Recruitment route, Year, Question format, Answer status and Your study status. Discipline is enabled only for specialist/all scope. A department does not automatically imply a discipline or technical role.
5. A removable selection summary, result count and **Practise this selection**. Count and practice eligibility must come from the same effective selector.
6. Existing question cards with inline answers, genuine answer labels, exact source appearance, year, printed number and PDF link. Show **Open this exam** when a verified child route exists. Multiple source appearances expand in place.

Use multi-select only where useful: exams, departments and subjects. Values within one dimension are OR; different dimensions are AND. Topic/subtopic choices must belong to selected subjects. All source dimensions must match the same source appearance/sitting; see §6.

No results must name the active filters and offer removal. Never silently turn exclusion off or replace the result with another discipline. Unclassified items have a visible count/link in All questions, not a guessed assignment. Loading, zero results, API failure and classification pending are separate states.

### Exams directory and separate exam pages

Each directory entry has a short reviewed exam/post title, department(s), recruitment route, available years and availability: Questions available / PDF only / Notice only / Coverage under review. Expand an exam into its sittings and papers. Combined recruitments can reference several posts and departments without cloning the source.

Actions: **Study common questions**, **Study specialist questions** when available, **View papers**, **Open separate exam**. The final action uses a published `collection_id` returned by the server. If no separate module exists, show **View this exam in Group B** instead; admins get a create-draft action. Do not invent a live route from an exam name.

A child page keeps its own scheme, sources, progress key and mock readiness. Navigating back to the Group B hub restores the previous filters. “All English across the entire bank” remains the existing subject-module route; it is distinct from English within Group B.

### Gazetted-specific requirements

Gazetted is not one universal syllabus. Distinguish **Direct recruitment**, **Departmental examination**, and **Route not confirmed** as separate source filters. Give each sitting its applicable scheme/year. Do not infer that every departmental question is technical or suitable for a direct-recruitment candidate. Common content can be shared for practice without claiming common eligibility, marks or syllabus.

Use the same UI and resolver for both hubs, with data-driven availability. Do not fabricate technical departments, question counts or a complete direct-recruitment catalog to fill the Gazetted screen. The prototype deliberately demonstrates an empty specialist result for its small Gazetted sample.

### Subjects, papers and progress

- Subjects show taxonomy-derived counts within the selected exams/content scope. GK/GS can be a discovery family; original paper headings and active stored IDs remain unchanged.
- Papers group by exam → sitting → printed paper → booklet. A role badge may say Common, Specialist, Mixed or Not classified. “Mixed” describes a paper, not an extra question role. Exclusion filters in Questions never truncate an original PDF.
- Paper counts distinguish original PDFs from grouped display entries. Do not add overlapping question counts across exams and call the sum unique questions.
- Progress uses existing canonical question/attempt identities and source context. Hub and child counts can overlap. Reading/written work is not automatically scored, and practice accuracy is not syllabus completion.
- Practice from filters is **Filtered practice**, not a full exam mock. The server rechecks eligibility and records the exact selection/rule versions. Offer an exam simulation only under that sitting's independently verified scheme and completeness rules.

## 4. Admin workspace

Extend **Modules & schemes** inside the existing admin shell. Selecting a Group B hub reveals:

**Coverage · Classification · Composition · Learner preview · History**

### Coverage matrix

Rows are expected exam sittings, expandable to printed papers/booklets. Establish the inventory from dated official notices and archives, including candidates with no imported questions. Required columns:

| Column | What it proves |
| --- | --- |
| Post, department, group, route, year | Source identity with evidence; uncertain/conflicting values explicit |
| Expected papers | Exact scheme/source inventory and evidence; unknown shown as unknown |
| Original PDF | Missing / linked / inaccessible / identity uncertain; hash and inspected page |
| Extraction | Not started / partial / complete against inspected original; expected vs actual appearances |
| Learning classification | Approved, unresolved and stale appearance counts; subject/topic gaps separate |
| Common/specialist suitability | Classified and unclassified counts; mixed-paper boundaries visible |
| Answers | Official / verified / other existing statuses / unsolved / held, using existing policy |
| Scheme | Unbound / draft / applicable verified revision / conflict |
| Published access | Umbrella inclusion, separate module link, PDF-only vs question availability |

Never use one “Verified” badge for all eight jobs. Every result carries `checked_at`, the exact evaluated revision, evidence links and a drill-down. An unchecked row says **Not checked**. A failed check says **Could not check**, not zero or green.

Coverage is complete only for an explicit inventory boundary (provider, group, routes, date range and archive snapshot), with an evidence-based expected denominator. Unknown expected counts prevent a completeness claim. “All imported questions are included” is a different claim from “all required exams are covered.”

### Classification editor

Three panes on desktop: original PDF/page; exact appearances and taxonomy; study suitability and evidence. On mobile these stack with the current appearance kept visible. Editors can select a whole reviewed uniform paper, an existing source section, or exact appearance IDs. Show every affected appearance before applying a bulk decision.

Fields: source identity; printed paper title; primary subject/topic/subtopic; related tags; role Common / Technical-specialist / Unresolved; specialist discipline if supported; rationale; source/page/hash; reviewer attribution. Question role, paper summary and recruitment route are separate controls.

AI may prepare suggestions. It cannot label them reviewed through its own confidence. Keep source repairs, taxonomy publication, role decisions and answer decisions as separate workflow actions with their own receipts. Never clear a scoring hold as a side effect of classifying a question.

### Composition, preview and publication

Reuse `ModuleCompositionEditor` and its saved-draft / preview-token / publish flow. Enhance the preview to show:

- Added and removed source IDs; child module/version references; expected missing-source rows.
- Changes to common/specialist/unresolved question counts and a drill-down of exactly which questions move.
- A **Non-technical learner preview** with exclusion on, a **Specialist learner preview**, and **All questions**. Preview is read-only and records no attempts.
- Blockers for stale evidence, invalid references, ambiguous section boundaries or unsupported scheme claims; nonblocking content gaps remain visible.

A role-publication operation must not quietly republish the paper library. A composition operation must not approve question tags or answers. Bind the preview to the versions of both. Publish immutable configuration revisions atomically, invalidate the matching catalog caches, and read back all three learner views. Roll back by publishing a prior configuration as a new version; retain all history and attempts.

## 5. Data model and ownership

Existing authoritative stores stay: `collections` / `collection_papers` / `collection_sections`, canonical questions and appearances, approved taxonomy, scheme revisions, paper profiles, review history, and answer eligibility views.

Add only the missing preparation metadata. The names below are proposed, not deployed tables; check the current schema before implementing to avoid duplicating a registry.

| Proposed entity | Minimum fields / relationships |
| --- | --- |
| Recruitment catalog | Stable ID, provider, reviewed title and aliases; source-backed post/department links |
| Sitting revision | Recruitment ID, year/date precision, route, group classification per post where necessary, notice/source references, evidence fingerprint, revision/status |
| Sitting-paper link | Sitting revision + exact paper ID + printed label; supports one paper used by a combined sitting |
| Hub catalog revision | Hub ID, catalog entries, inclusion basis (`recruitment` or `related_practice`), child collection IDs, published composition version, expected inventory scope |
| Preparation-role revision | Scope (paper, reviewed section or exact appearance set), common/specialist/unresolved, discipline IDs, rationale, content/taxonomy/source signatures, reviewer, superseded revision |
| Published role projection | Derived appearance → effective role/discipline + decision revision, regenerated from published decisions; never a second question store |

Reuse existing paper-profile appearance sections and exact scheme references. Normalise departments and disciplines with stable controlled IDs and aliases; these are source/preparation metadata, not new learning subjects. A sitting may have multiple departments or posts. A classification change over time belongs to that sitting, never a global string rewrite.

Role precedence: valid reviewed appearance override → reviewed explicit section → reviewed uniform paper role → unresolved. Conflicting roles at the same precedence are a blocker. A mixed paper cannot supply a uniform default. A stale specific decision fails closed to unresolved and must not silently fall back to an older broad decision.

Existing role-file entries are migration candidates, not automatic semantic approvals. Preserve their evidence and audit which appearances they actually cover. Extracted filenames and archive folders may suggest matches for review; only reviewed evidence establishes recruitment classification. Maintain an explicit `related_practice` distinction for legacy UDC/Assistant inclusions whose post classification has not been established for every sitting.

Do not add these fields opportunistically to bank question JSON or the existing taxonomy proposal format. Versioned preparation configuration lives in the admin/application store. Canonical taxonomy/content changes still use the guarded Oracle workflow.

## 6. Selector and API contract

Extend one validated selector used by question lists, facets, subject tiles, practice preview/build and progress scope. Retain the single `collection_id`; exam selections below are bounded source narrowing within that collection, not arbitrary collection unions.

```ts
type GroupBSelection = {
  collection_id: string;
  content_scope: 'common' | 'specialist' | 'all';
  recruitment_ids?: string[];
  sitting_ids?: string[];
  department_ids?: string[];
  recruitment_route?: 'direct' | 'departmental' | 'unknown';
  discipline_ids?: string[];
  subject_ids?: string[]; // resolve approved primary paths / approved discovery aliases
  topic_id?: string;
  subtopic_id?: string;
  year_from?: number;
  year_to?: number;
  paper_id?: string;
  format?: 'mcq' | 'written';
  classification_status?: 'resolved' | 'unresolved';
  // Existing search, answer pool/status, personal status, ordering and pagination.
};
```

Contract rules:

1. Resolve live authorised collection membership through `services/selector.py`.
2. Find matching eligible appearances in that membership. Apply sitting, route, department, year, paper, role and discipline constraints together to the same appearance/context. A question appearing in a 2024 nursing paper and a 2026 clerical paper must not satisfy “Nursing + 2026” by combining two appearances.
3. Intersect the approved primary learning path and the effective reviewed preparation role. Related tags alone never pull a specialist item into Common. Source role does not repair an incorrect primary tag.
4. Apply current publication, assessment and eligibility rules, then conservative display grouping. Count the resulting distinct displayed questions; retain all matching provenance. Original-paper view preserves printed appearances and order.
5. Return the effective normalised selector, selection revision/signature, total visible, practice-eligible, unresolved count where permitted, and matching appearance IDs. Do not return counts of private or assessment-locked items.
6. Facets use the same filter contract and dataset revision. Use disjunctive counts within a dimension (remove only that dimension when calculating its choices), while retaining all other filters. Distinguish available candidate counts from the final result total. Personal-status facets use private/no-store responses; never the shared public catalog cache.
7. Reject unknown IDs, invalid parent/child taxonomy, excessive lists and unsupported combinations with a useful 422. A stale saved preference is reconciled visibly. Never silently broaden to All.

Proposed additions to existing API surfaces:

- `GET /api/collections/{id}/preparation-catalog`: published exam/department/sitting navigation, verified child routes, revision and dated coverage summary.
- Extend `GET /api/questions` and `/api/questions/facets` with the selector above; preserve old singular subject and `study_area` parameters through a tested compatibility adapter. Conflicting old/new parameters are rejected, not guessed.
- Extend the existing practice builder preview/create with exactly the same selector and server-side eligibility. No client-only filtering after pagination.
- Add authenticated admin draft/check/preview/publish endpoints for catalog and preparation-role revisions, reusing current identity, owner/reviewer scope, CSRF and stale-source conventions.
- Extend existing module-composition preview with bound catalog/role revisions. Existing callers may ignore additive fields; version incompatible payload changes explicitly.

Public cache keys include every structural selector, collection version, catalog revision, role revision, taxonomy generation and visibility/hold generation. If a hold or source changes, results are invalidated; cached public data cannot bypass eligibility. Account-specific state stays separate. Add indexes only after measuring plans on a fresh disposable clone. No `ORDER BY random()` or browser-side full-bank downloads.

## 7. Navigation and preference contract

Canonical examples (new parameters are proposed):

```text
/exams/group-b-non-gazetted?view=browse&content_scope=common
/exams/group-b-non-gazetted?view=browse&content_scope=specialist&discipline_ids=electrical
/exams/group-b-gazetted?view=browse&content_scope=common&recruitment_route=direct
/exams/group-b-non-gazetted?view=exams
```

Explicit valid URL → saved preference for that hub/account → default Common. Old links with an exact paper remain full-paper selections; explicit legacy `study_area` links keep their intended scope through the adapter. Bare old hub links get the new documented default. Unknown values get a visible recovery state, not a silent switch. Do not put a Non-Gazetted destination behind the Gazetted URL, as the old helper does.

Changing content to Common clears incompatible discipline filters with an announced explanation. It retains compatible source exam/year choices. Changing subject clears incompatible topic/subtopic; every filter change resets pagination and pending practice preview. Switching hubs resets incompatible source IDs and loads that hub's preference. Back/Forward/reload/copied URLs restore the same selection. In-flight responses are bound to request identity, hub and account so stale data cannot flash after a switch.

Save the preference on the device first using the established preferences utility and a versioned per-hub key; account persistence can use the existing preference store once its schema is confirmed. Clear/isolate account-specific preferences on account change. Preference changes must not record question attempts.

## 8. Implementation order and file map

Deliver narrow reviewable slices; the checkout already contains unrelated admin work. Reserve the next migration number at implementation time. Do not reuse migration numbers printed in older plans.

| Phase | Concrete work | Main integration points | Exit evidence |
| --- | --- | --- | --- |
| 0. Inventory | Refresh both published compositions; reconcile notices/archives by provenance and hashes; enumerate unknown roles, child routes and expected papers | Existing audit reports, paper profiles, module composition read APIs | Dated manifest, explicit scope and unresolved list |
| 1. Metadata + admin pilot | Add versioned catalog/role schema and draft workflow; map a small source-bound sample including mixed papers | `bank_organization.py`, `bankOrganization.ts`, `ControlCentreModules.tsx`, new role service/editor | Clone migration preserves old rows; truthful coverage matrix; stale decisions rejected |
| 2. Shared selector | Add contextual common/specialist resolution and complete facets; adapt old study areas | `services/selector.py`, `services/group_b_study.py`, `routers/questions.py`, `routers/collections.py`, practice builder, catalog cache | Same IDs/counts across browse/facets/practice; benchmark receipts |
| 3. Learner makeover | Implement exclusion, scope controls, exam directory, subjects and source links in canonical routes | `ExamPage.tsx`, `ModuleStudy.tsx`, `ExamStudyTopics.tsx`, `ExamPaperList.tsx`, `lib/api.ts`, `lib/groupBStudy.ts` | Responsive functional preview, URL/preferences regression checks |
| 4. Admin completion | Full matrix, role editor, source diff, learner preview and version-bound publication | `ControlCentreModules.tsx`, `ModuleCompositionEditor.tsx`, `EditorialPaperOverview.tsx`, organization/review APIs | Preview reproduces published selector; no unconditional green checks |
| 5. Coverage rollout | Review mappings across the actual inventory, link valid child modules, reconcile missing sources, publish configuration and UI | Existing publisher/workbench and `scripts/deploy.sh` | Exact readback receipts for both hubs; incompleteness still visible where unresolved |

Suggested new components: `GroupBPreparationControls`, `GroupBExamDirectory`, `GroupBCoverageMatrix`, `PreparationRoleEditor`. Share controls and metadata with the existing question browser; do not fork the question renderer or duplicate assessment logic. Replace the legacy Group B route with a compatibility redirect after canonical-route parity is proven.

For Phase 3, derive all UI counts and choices from the API. Prototype samples and snapshot metrics must never become production seed data. Treat links to unpublished exams as catalog entries, not live modules.

## 9. Acceptance tests

| Scenario | Required result |
| --- | --- |
| New non-technical learner | Common selected; exclusion on; no specialist/unresolved items; All visibly available |
| English from a technical recruitment | Included in Common with exact technical-exam provenance |
| Specialist medicine/engineering | Absent from Common; present in matching Specialist/All scope |
| Mixed paper with restarted numbering | Exact appearance boundaries select correctly; full PDF stays complete |
| Unknown, conflicting or stale role | Excluded from Common and Specialist; visible in permitted All + admin queue |
| General science vs specialist science | Source/task-specific classification; no whole-subject guess |
| Same canonical question, multiple years/departments | All source filters match one eligible appearance; canonical card once; matching provenance only |
| Gazetted departmental vs direct | Route filters work; no universal scheme or eligibility claim |
| Child exam open/back | Actual published route, same canonical history, original hub filters restored |
| Questions vs practice | Practice pool is a server-validated subset of this exact view; excluded/held questions never enter |
| Facets | Counts use active intersections; private study-status counts cannot leak between accounts |
| Publication race | Changed composition, PDF, section, tag or role invalidates preview before publication |
| Missing source/extraction | PDF-only/partial/unknown states visible; no false complete/verified badge |
| Error/loading | API failure is not empty catalog or successful check; stale response ignored |
| URL/preference | Reload, Back/Forward, old links, account switch and switch-off/on preserve documented behavior |
| 320/390/768/1280 px, light/night | No clipped labels or horizontal page overflow; 44px touch targets; keyboard controls and focus restoration |

Run existing Group B navigation/design checks and the affected selector, composition, scoring, holds and protected UDC/Prelims regressions. Add tests for the new semantic failures, not just component snapshots. Rehearse migrations on a fresh disposable dump clone and compare pre-existing data. Measure representative cold/warm facet and list latency on the same clone before/after; record query plans and review any regression before release.

## 10. Release and completion

Gate the new hub capability by published configuration. Deploy the additive backend first, then verified role/catalog revisions, then the learner UI behind the capability. Never enable a Common claim backed only by guessed roles. Roll out to one hub with verified pilot coverage, read back counts/IDs/links, then enable the other. Mark partial coverage honestly during the transition.

Build locally and use the existing deployment script only from an isolated reviewed change set. Do not deploy the current mixed working tree wholesale. Preserve all unrelated modules, source IDs, attempt history, reviewer scopes and scoring protections. A rollback restores prior UI/configuration through the existing versioned path; it does not delete newly imported source evidence.

The **design** is delivered by this document, classification companion and interactive prototype. The **software makeover** is complete after phases 1–4 and verified rollout. **Content coverage** is complete only after phase 5 closes an explicitly bounded source inventory. Neither UI release nor a large question count certifies every exam or answer.

Prototype interaction checks and their limits are recorded in [the design verification note](design/group-b-makeover/README.md). Its working single-select controls demonstrate the core flow; the full production contract above includes additional filters, multi-selects, URL handling and server-side enforcement.

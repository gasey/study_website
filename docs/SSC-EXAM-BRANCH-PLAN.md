# SSC as Finna's second exam branch — plan (10 December 2026)

**Status: plan only. Nothing imported, no migration, no bank or database change.**

Owner direction, 10 Dec 2026: the SSC previous-year questions are "for another
exam branch for scaling" and "not for mpsc". So SSC is exam #2: its own branch,
kept out of every MPSC surface. This plan is the onboarding checklist that
FINNAPLAN §VIII.3.2 deferred until a second exam existed.

## 1. What we have

Source: 11 DOCX files, `projects/work/SSC PYQs DOCX File-20260906T130907Z-1-001/`.
They are coaching-style **topic-wise compilations** (one file per subject), not
exam papers. One file is branded Parcham Classes.

Already parsed on 6 Sep 2026 for the work Quiz Hub:
`projects/work/design_handoff_public_quiz_hub/corpus/ssc_bank.json` (parser
`ssc_parse.py` beside it). The same JSON was used on 22 Nov for the 11 SSC
revision guides in `/materials` (`scripts/publish-ssc-materials.py`); no question
ever entered the bank.

| Measure (10 Dec) | Count |
| --- | --- |
| Parsed questions, all 4-option MCQ | 4,764 |
| …with an answer from the compilation | 4,221 (543 without) |
| …with an explanation | 4,400 |
| …tagged with ≥1 sitting it was asked in | 4,614 |
| Distinct raw sitting strings | 1,763 — **886 of them carry one question** |
| Blocks the parser skipped (malformed) | 2,784 |

By subject: Science 1,602 · Geography 901 · Static GK 779 · Polity 553 ·
History 548 · Economy 381. Modern History parsed badly (26 of its questions).
No Reasoning, Maths or English source exists.

By exam family: JE 992 · CHSL 577 · MTS 543 · CPO 228 · CGL 147 · GD 141.

**Correction to the 10 Dec chat estimate:** these cannot be rebuilt into real
papers. 1,763 sitting strings for 4,614 questions, most holding one or two
questions, means the sitting is a provenance tag ("Asked in SSC MTS 2021"),
not a paper. The honest paper identity is the **compilation document itself**.

## 2. What would leak into MPSC today (verified in code)

Adding an `ssc` scope alone does not keep SSC out of MPSC. These must be fixed
**before the first SSC row reaches the database**:

1. **`sync-bank.sh` would wipe a second bank's tags.** Lines 139–141 and 153
   delete every `question_classifications` / `question_topic_links` row not
   present in the JSON being synced. A separately synced SSC file would lose all
   its taxonomy on the next MPSC sync, and vice versa.
2. **Subject-wise practice is built from the whole bank.** `sync-bank.sh:161-168`
   rebuilds `subject-wise-practice` from every approved, scorable question with
   no scope filter.
3. **"All exams" means `TRUE`.** `exam_scope.py` `scope_condition()` /
   `question_scope()` return `TRUE` for `all`, and the web lets a learner pick
   `all` (`examScope.ts`). FINNAPLAN §VIII.3.2 already names this as a live gap
   (games and vocabulary specialisation plans). It must become "enabled scopes
   only", so a hidden SSC scope stays hidden.
4. **Hardcoded collection ids and `bank_source_providers`** (3 rows) assume one
   exam body (§VIII.3.2, first row).
5. **Any query that reads `canonical_questions` / `appearances` without
   `question_scope()`**: home counts, search, stats, Garden/games, mocks. This
   needs an audit sweep: grep the 31 API files that mention `exam_scope`, plus
   any query on the pool tables that has no scope argument at all.

Already done and reusable: V.19 widened `ExamScope` to an open allowlist
(`exam_scope.py` `KNOWN_SCOPES`, mirrored in `web/src/lib/examScope.ts`, guarded
by `test_exam_scope_drift.py`). A registered scope without launch views gets a
correct predicate through `papers.exam_scope_id`.

## 3. Owner decisions needed first (step 0)

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Licensing: may the compilation's **explanations** be published? They are a coaching institute's prose; the questions themselves are public SSC papers. | Import question + options + answer only. Explanations stay out until the licence is settled, or are rewritten. |
| D2 | Answer label. The compilation's answer is not an SSC official key. | `answer_source='derived'`, shown as a worked/unofficial answer. Practice yes; excluded from scored mocks (`v_scorable` admits official/key only). Upgrade per sitting only where an official SSC key is obtained. |
| D3 | Storage: separate bank file vs separate database. | **Separate bank file `ssc_bank_v1.json`, same database, scope `ssc`** (see §4). A separate database would mean pointing every feature at a second DB, i.e. a second app. |
| D4 | Cross-exam duplicates. SSC GK will overlap MPSC questions. | Record as duplicate *links* (`dupe_candidates`), never merge across exams in this phase. |
| D5 | Launch shape. | Hidden until reviewed; then one SSC board/collection, "Coming soon" for CGL/CHSL sections without enough questions. |

## 4. Schema

Draft: `docs/ssc-exam-branch-schema.draft.sql`. It is kept out of `api/migrations/`
because `migrate.sh` applies every file there. It is additive only:

| Change | Purpose |
| --- | --- |
| `exam_scopes` + `listing` (`hidden`/`coming_soon`/`live`), `short_title`, `position` | Card on the exam picker; `live` is impossible while `launch_enabled=false` |
| Row `ssc` (hidden) | The exam itself |
| `bank_source_providers` rows `ssc`, `ssc-pyq-compilation` | Who asked the question vs where the text came from |
| `papers.exam_type` adds `Compilation` | One honest paper per DOCX, not a fake Direct paper |
| `sittings` + `exam_scope_id`, `exam_family`, `tier`, `held_on`, `shift` | Real SSC sittings |
| New `appearance_sittings` | A compilation question asked in several sittings |
| New `exam_syllabus` (Phase F) | Derived relevance, ~100 rows per exam |

Validated 10 Dec on a schema-only restore of the 9 Dec production snapshot:
applies without error, and setting `ssc` to `live` while unlaunched is rejected.
A schema-only restore has no rows, so the MPSC `UPDATE` and provider uniqueness
were not exercised. The Phase E data rehearsal covers them.

## 5. Plan

Phases are ordered; each ends with its check. Estimates are working sessions.

### Phase A — Register the exam, hidden (½ session)
- Migration: `INSERT INTO exam_scopes ('ssc','SSC — Staff Selection Commission', false)`.
- Add `ssc` to `KNOWN_SCOPES` and `KNOWN_EXAM_SCOPES`; drift test passes.
- Learner UI does not offer `ssc` while `launch_enabled=false`.
- Check: API rejects nothing new; MPSC pages unchanged.

### Phase B — Close the leaks (2–3 sessions, the bulk of the work)
- `all` → `exam_scope_id IN (enabled scopes)` in `scope_condition()` /
  `question_scope()` and the `v_all_*` pools (§VIII.3.2 row 8).
- `subject-wise-practice` rebuild filtered to `mizoram-recruitment`; SSC gets
  its own collection later.
- Sweep every pool query for a missing scope (item 5 above). Add a test that
  inserts one fixture question under a disabled scope and asserts it appears on
  **no** learner endpoint.
- Check: the leak test passes on an isolated database.

### Phase C — Two banks, one sync (1–2 sessions)
- `sync-bank.sh` / `bank_to_csv.py` accept a list of bank files and stage them
  together, so the delete-what's-missing steps see both. The alternative (scoping
  every delete by bank) touches more SQL.
- Extend the bank authority policy, `editorial_protection` baselines, the daily
  `ism-workshop-backup` snapshot and the local recovery pull to include
  `ssc_bank_v1.json`. Never reset an existing baseline to do this.
- Check: rehearse a full sync of both files into a clone of the latest snapshot
  (`~/.local/share/ism-oracle-recovery/<latest>/workflow.dump`); MPSC counts
  (82,758 questions / 1,985 papers at 9 Dec) are unchanged.

### Phase D — Prepare the SSC artifact (1 session)
- Bring the parser into this repo (`scripts/prepare-ssc-bank.py`), reading the
  DOCX directly. Do not trust its counts (corpus README): audit the output.
- 11 papers, one per compilation file: `exam_scope_id='ssc'`, `examType='SSC'`,
  `kind` marking a compilation, `pdf_path` to the DOCX archived in the workshop.
- Each question keeps its normalised sittings (`SSC CGL 2019 Tier-I Shift-1`)
  as provenance, so the UI can show "Asked in …" and `times_asked` can count them.
- `answer_source` per D2, explanations per D1, taxonomy mapped to the current
  registry per `docs/QUESTION-TAGGING-RULES.md` with `review_status='pending'`.
- Check: 0 questions with ≠4 options, 0 answer indexes out of range, 0 raw XML,
  0 stems that run into the next question's text; a random 100 compared by hand
  against the DOCX.

### Phase E — Rehearse and audit (1 session)
- Append the artifact to a copy of the bank in the clone (pattern:
  `scripts/import-recovered-mcs-papers.py`: lock, guarded write, receipt).
- Audit what landed, not the report: counts per scope, a fixed sample by id,
  every MPSC endpoint returns identical results before and after.

### Phase F — Production, then open (owner-triggered)
- Owner approves → publish under the bank lock on Oracle, sync, read back.
- Owner review of the pending taxonomy in the admin console.
- Build the SSC board (exam module per `docs/EXAM-MODULE-GUIDELINES.md`), flip
  `launch_enabled`, then an `exam_syllabus` map for SSC (§0.11.1) so relevance is
  derived, not stored.

### Later
- Recover the 2,784 skipped blocks and Modern History.
- Reasoning, Maths and English need a source.
- Official SSC keys, sitting by sitting, to promote answers.

**Total before anything is visible: roughly 6–8 working sessions**, most of it
Phases B and C, which every later exam (UPSC etc.) reuses.

# sscplan — handoff: SSC as Finna's second exam branch

Written 10 December 2026. Read this first, then `docs/SSC-EXAM-BRANCH-PLAN.md`
(the full plan) and `docs/ssc-exam-branch-schema.draft.sql` (the schema).
Repo rules in `CLAUDE.md` still apply: one bank authority on Oracle, guarded
JSON publication, migrations rehearsed on a dump clone, DEVLOG before stopping.

## The ask, in the owner's words

- "this is for another exam branch for scaling"
- "not for mpsc"
- "plan it not import yet if its going to take time"
- "i want the database schema"

So SSC is **exam #2**, its own branch, and must never surface in MPSC views.
It is the first real use of the multi-exam seams FINNAPLAN Part VIII left
(§VIII.3.2 is the deferred checklist this work fills).

## State at handoff

| Item | State |
| --- | --- |
| Plan | `docs/SSC-EXAM-BRANCH-PLAN.md` — done |
| Schema | `docs/ssc-exam-branch-schema.draft.sql` — drafted and validated on a schema-only restore of the 9 Dec snapshot. **Not a migration yet.** |
| Import | **Not started.** Nothing in the bank JSON, database or production. |
| Owner decisions D1–D5 | **Open.** Nothing past Phase A can start without them. |
| Code changes | None. |

## Source material

- DOCX (11 topic-wise compilations, one Parcham Classes branded):
  `~/workspace/projects/work/SSC PYQs DOCX File-20260906T130907Z-1-001/SSC PYQs DOCX File/`
- Parsed JSON + parser (made for the work Quiz Hub, 6 Sep):
  `~/workspace/projects/work/design_handoff_public_quiz_hub/corpus/ssc_bank.json`, `ssc_parse.py`, `README.md`
- Prior use: `scripts/publish-ssc-materials.py` built the 11 `/materials`
  revision guides from it (22 Nov). It never touched the bank.

Counts (10 Dec): 4,764 MCQs, all 4 options · 4,221 with an answer · 4,400 with
an explanation · 4,614 tagged with sittings · 2,784 blocks skipped by the parser.
Science 1,602 · Geography 901 · Static GK 779 · Polity 553 · History 548 ·
Economy 381. No Reasoning, Maths or English.

## Owner decisions to get first

| # | Question | Recommended |
| --- | --- | --- |
| D1 | Publish the coaching explanations? (licensing) | Question + options + answer only for now |
| D2 | Answer label | `answer_source='derived'`: practice yes, scored mocks no |
| D3 | Storage | Separate `ssc_bank_v1.json`, same DB, scope `ssc` |
| D4 | Duplicates with MPSC | Link via `dupe_candidates`, never merge across exams |
| D5 | Launch | Hidden, or `coming_soon` card, until reviewed |

Ask these as plain questions. The owner answers briefly; don't over-explain.

## Phases (estimate 6–8 sessions before anything is visible)

1. **A — Register the exam (½ session).** Copy Part 1 of the schema draft into
   `api/migrations/0155_…sql` (check the next free number first), ending in
   `COMMIT`. Add `ssc` to `KNOWN_SCOPES` in `api/app/exam_scope.py` and
   `KNOWN_EXAM_SCOPES` in `web/src/lib/examScope.ts`, and run
   `test_exam_scope_drift.py`. The picker must not offer a scope whose
   `listing='hidden'`.
2. **B — Close the leaks (2–3 sessions).** See the traps below. Add a test:
   a fixture question under a disabled scope appears on **no** learner endpoint.
3. **C — Two banks, one sync (1–2 sessions).** `sync-bank.sh` / `bank_to_csv.py`
   take a list of bank files and stage them together. Extend authority policy,
   editorial-protection baselines, the `ism-workshop-backup` snapshot and the
   local recovery pull to the new file. **Never reset an existing baseline.**
4. **D — Build the artifact (1 session).** `scripts/prepare-ssc-bank.py` reads
   the DOCX (port the parser; don't trust its counts). One `Compilation` paper
   per DOCX, `exam_scope_id='ssc'`; sittings normalised into `sittings` +
   `appearance_sittings`; taxonomy per `docs/QUESTION-TAGGING-RULES.md`,
   `review_status='pending'`.
5. **E — Rehearse and audit (1 session).** Use a full restore of the latest
   `~/.local/share/ism-oracle-recovery/<ts>/workflow.dump` plus that snapshot's
   `workshop.tar.gz` bank. Append in the manner of
   `scripts/import-recovered-mcs-papers.py` (lock, guarded write, receipt) and
   sync. Audit what landed: per-scope counts, a fixed sample by id, MPSC
   endpoints identical before and after.
6. **F — Production and open (owner-triggered).** Publish on Oracle under the
   bank lock, read back, owner reviews tags, build the SSC module
   (`docs/EXAM-MODULE-GUIDELINES.md`), add `exam_syllabus` rows, set
   `launch_enabled` then `listing='live'`.

## Traps (verified in code, 10 Dec)

- **`sync-bank.sh:139-141, 153` delete every classification and topic link
  missing from the JSON being synced.** A separately synced SSC file would lose
  all its tags on the next MPSC sync. This is why Phase C stages both files together.
- **`sync-bank.sh:161-168` rebuilds `subject-wise-practice` from the whole bank**
  with no scope filter. Restrict it to `mizoram-recruitment`.
- **The `all` scope is `TRUE`** in `scope_condition()` / `question_scope()`, and
  the web lets learners pick it. A hidden exam leaks through it. Make it
  "enabled scopes only".
- **`migrate.sh` applies every file in `api/migrations/`** with no allowlist. That's
  why the schema draft lives in `docs/`. Don't put drafts in that folder.
- **The sittings can't be rebuilt into papers.** 1,763 sitting strings, 886 of
  them holding one question, and some strings concatenate several sittings.
  Split them before normalising.
- **`papers.exam_type` CHECK** allows only MPSC types plus `Community`. The draft adds
  `Compilation`. Don't reuse `Community`: five call sites exclude it from
  scored play (FINNAPLAN §VIII.2.1).
- **The parser's own report has called corrupt output a success before**
  (4,995 rows once). Audit landed rows, not the report.
- **Disk:** about 26 GB free on `/home` at handoff. A full restore of the 537 MB custom
  dump needs several GB. Drop scratch DBs when done.

## Validating the schema draft again

```bash
D=$(ls -d ~/.local/share/ism-oracle-recovery/2*/ | tail -1)workflow.dump
createdb ism_ssc_scratch
pg_restore --schema-only --no-owner --no-privileges -d ism_ssc_scratch "$D"
sed 's/^ROLLBACK;.*/COMMIT;/' docs/ssc-exam-branch-schema.draft.sql | psql -v ON_ERROR_STOP=1 -d ism_ssc_scratch
dropdb ism_ssc_scratch
```

A schema-only restore has no rows. The MPSC `UPDATE` and the provider-label
uniqueness are only exercised by the Phase E data rehearsal.

## Done means

SSC questions are reachable only under `exam_scope=ssc`. MPSC counts and
endpoints are unchanged. Every SSC answer is labelled unofficial. Both banks
survive a sync of either. Results are recorded in `DEVLOG.md`.

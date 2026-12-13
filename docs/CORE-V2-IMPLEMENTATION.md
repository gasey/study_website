# CORE-V2 Implementation Guide

Version 1.0 · 2 December 2026 · **Executable instructions. Nothing in this guide has been executed.**
No migration is written, no file edited, no deploy run, no feature removed.

Companion to [CORE-V2.md](CORE-V2.md), which holds the evidence and the reasoning. This file holds the
work. Read CORE-V2 §10 first: **only three claims in that document were verified line by line.**
Everything else is a lead to re-check before you edit, not an established fact.

---

## 0. Authority and read order

1. `CLAUDE.md` — binding. Nothing here overrides it.
2. `docs/CORE-V2.md` — evidence, goals, open decisions.
3. This file — task sheets.
4. `docs/FINNAPLAN.md` §V.0 gates and §V.8 never-list still apply to anything learner-facing.

**This guide authorizes no bank content change, no answer-key edit, no taxonomy publication and no
account/role change.** If a task appears to need one, stop and ask the owner.

---

## 1. Preconditions — verify before the first edit

Each is a measured fact as of 2 December 2026 and each will bite if assumed away.

| # | Fact | What it means for you |
| --- | --- | --- |
| 1 | Production `schema_migrations` = **147** (newest `0147_admin_fast_loading`). Local tree has **148** files | **`0148_question_report_unmark.sql` is pending and is not your work.** `migrate.sh` applies *every* pending migration in filename order with no bundle concept — your run will apply 0148 too. Confirm with its author before running anything |
| 2 | Next free migration number is **0149** | Never edit an applied migration. Never reserve numbers from an older document |
| 3 | Full API suite ≈14 min: **2551 pass, 7 pre-existing failures** — `test_current_affairs_briefs` (2), `test_desk_goals` (2), `test_referrals` (2), `test_scoring_revisions` (1) | That is the baseline. Do **not** attribute these to your change, and do not "fix" them as part of this work |
| 4 | `main` is worked on by other sessions concurrently | Re-read `DEVLOG.md` before appending. Never commit another session's uncommitted files |
| 5 | Production DB is **`mpsc`** | Not `ism`, not `study`. `migrate.sh` defaults `ISM_DB=mpsc` |
| 6 | `/var/log/caddy/study.log` is empty | You have no request-level evidence. If a task needs it, turn logging on first and wait a day |

---

## 2. Ground rules for every task

**Schema.** New numbered file in `api/migrations/`, additive only. Rehearse on a disposable clone
**on the host** (`pg_dump mpsc | psql clone` ≈110 s for 2.7 GB — do not pull it over the wire).
Drop the clone afterwards.

**Frontend.** Build locally (`cd web && npm run build`). **Never build on Oracle.** Deploy with
`scripts/deploy.sh`.

**Tests.** Disposable database only. Never production fixtures, never synthetic learner activity or
reward receipts in production.

**Exit codes.** A piped exit status is the last command's. Use `${PIPESTATUS[0]}` —
`pytest … | tail` has already produced a false green here. `pytest-timeout` is **not installed** in
`api/.venv`; passing `--timeout=` exits on a usage error that `| tail` hides.

**Evidence.** Booting the app does not exercise its queries. A `LIFESPAN OK` has already passed while
the endpoints in question would have 500'd. Check the schema objects the code actually references.

**Record.** Append results and limitations to `DEVLOG.md` before stopping. Do not rewrite historical
receipts, decisions or applied migrations.

---

## 3. Deploy traps — check every one, every time

- `deploy.sh all` = `deploy_api; deploy_web`, under `set -euo pipefail` — **a failed API deploy
  aborts before web runs.**
- `deploy_api` rsyncs `api/` with `--delete` and **takes no backup of `/srv/api`.**
- **`--delete` removes files that live in `scripts/` but are installed into `/srv/api`.** This has
  bitten twice: `publish-owner-taxonomy-run.py` (11 Nov) and `ops-collector.py` (23 Nov, since
  patched). **After every API deploy, list `/srv/api` and confirm nothing vanished.** Recovery:
  `sudo install -m 644 <workshop>/scripts/<file>.py /srv/api/`.
- `deploy_api` drains publishers first and **aborts before touching files if
  `ism-oracle-bank-review.service` is still running.**
- It health-checks `study.hawayu.in` but **not `family.hawayu.in`** — verify that yourself. Never
  rewrite the shared `/etc/caddy/Caddyfile`; one project's rewrite has already taken the other site
  down.
- Verify a backup **as root**. `pg_restore --list` as `postgres` cannot read a root-owned dump, and a
  trailing `|| true` turns that permission error into a "verified" zero-entry listing.

---

## 4. Task sheets

Format: **Problem → Evidence → Change → Tests → Acceptance → Rollback.** Risk is flagged where it is
not obvious. `file:line` references are from the local checkout on 2 Dec; re-read before editing.

### Phase 0 — correctness. These lose or corrupt data today.

---

#### T-01 · Mock submit silently discards answers inside the grace window

**Problem.** Three different deadline predicates disagree, and the disagreement destroys user input.

**Evidence (verified).**
- `mocks.py:421` — `deadline_passed = now() >= started_at + duration_seconds`, **no grace**
- `mocks.py:435` — `late = elapsed > duration_seconds + GRACE_SECONDS` (`GRACE_SECONDS = 20`, `:30`)
- `mocks.py:460` — `if not s["deadline_passed"]: given.update(body.answers)`
- `mocks.py:384-385` — `PUT /answers` 409s on `deadline_passed`, also without grace

In the window `duration < elapsed ≤ duration + 20`: the body's answers are **discarded**, and because
`late` is false the attempt is scored **as on-time** — so it still counts toward mastery and the
completion-reward trigger. A clean-looking result built from thrown-away input.

**Change.** Define one predicate and use it in all three places:

```
within_grace = elapsed <= duration_seconds + GRACE_SECONDS
```

- `:460` merge body answers when `within_grace`
- `:435` `late = not within_grace`
- `:384-385` accept a `PUT` when `within_grace`

**Risk.** This widens the window in which an answer is accepted by 20 seconds. That is the existing
*stated* intent of `GRACE_SECONDS`; it is currently honoured for scoring and ignored for input. If the
owner prefers strictness, the alternative is to drop the grace everywhere (`late` becomes
`deadline_passed`) — also coherent, also acceptable. **Pick one; do not leave two.**

**Tests.** `api/tests/` — new cases at `elapsed = duration - 1`, `duration + 1`, `duration + 19`,
`duration + 21`. Assert for each: body answers counted or not, `late`, `n_skipped`, and whether the
reward trigger fires. The `duration + 1` case is the regression this task exists for.

**Acceptance.** A submit inside the grace window scores every answer in its body. No submit is ever
scored on-time while discarding input.

**Rollback.** Pure code; redeploy prior API revision. No schema, no data migration.

---

#### T-02 · Study sessions started from any exam serve UDC questions

**Problem.** A study set started from a non-UDC exam page silently draws UDC questions.

**Evidence (verified).**
- `study_sessions.py:43` — `collection_id: str = Field(default="udc", …)`
- `api.ts:845` — `startStudySet` sends only `{request_key, size, filters, review_session_id}`
- `UdcStudySessions.tsx:46` — `getExamStudyTopics('udc')` hardcoded

**Change.**
1. `api.ts:845` — accept and send `collection_id`.
2. `study_sessions.py:43` — **remove the default**, making it required. Safe: there is exactly one
   caller. A missing value should 422, not silently pick an exam.
3. `UdcStudySessions.tsx:46` — take the collection from props/route instead of the literal.

**Risk.** Making the field required is a breaking API change. Grep for callers across `web/`,
`../india-study-map-mobile/src/` and `api/` **before** removing the default. If a caller outside the
repo might exist, keep the field optional and 422 on absence instead.

**Note.** `tests/test_publication_verification.py:167` hand-builds a fake session row; a previous
change in this area broke it. Expect to touch it.

**Tests.** Start a set from two different collections; assert the returned `question_ids` all belong
to the requested collection. Assert a request with no `collection_id` 422s.

**Acceptance.** A session started from exam X contains only exam X's questions. No code path can
default an exam.

**Rollback.** Code only. Restore the default if the required-field change surfaces an unknown caller.

---

#### T-03 · Admin reports "held" three different ways

**Problem.** The same label shows different numbers on different admin screens, so the owner's
instruments disagree with each other.

**Evidence (unverified lead — re-check all three before editing).**
`bank_workspace.py:427`, `bank_overview.py:17`, `admin_workflow.py:79` each compute "held" with a
different predicate. "Missing answers" is similarly computed in three places.

**Change.** One service owns each definition; the other two call it. Do **not** pick a predicate by
preference — determine which is correct against the bank's actual hold semantics
(`review_holds`, `canonical_questions.status`, `held_reason`) and make the others match it.

**Risk.** If the three predicates have been *independently correct for three different questions*,
merging them is a regression. Establish what each screen is actually asking before unifying.

**Tests.** One fixture bank with known held/missing counts; assert all three endpoints return
identical numbers.

**Acceptance.** "Held" and "missing answers" are one number from one service, identical everywhere.

**Rollback.** Code only.

---

### Phase 0b — load relief. One-line scope changes, no behaviour change.

| | Problem | Evidence | Change |
| --- | --- | --- | --- |
| **T-04** | The full progress query — including a live streak computation — runs on **every mount and auth change, app-wide** | `Header.tsx:181`, `activity_progress.py:39` | Fetch only what the header renders, or fetch on the screens that need it |
| **T-05** | A full `canonical_questions` COUNT (82,758 rows) runs on a **30-second poll** | `bank_workspace.py:424-428` | Cache, or widen the poll, or read a rollup |
| **T-06** | `/admin/bank/quality` is fetched by three components in parallel on one screen | `AdminReviewAttention.tsx:19`, `BankQualityDashboard.tsx:51`, `ControlCentreQuestions.tsx:449` | Lift to one fetch and share. `AdminReviewAttention.tsx` has **zero importers** — confirm, then delete it |

**Acceptance for all three.** Loading any page triggers no full-table count and no unrequested
progress query. Verify by watching `journalctl -u ism-api` while navigating, not by reading code.

---

### Phase 1 — the mock entry wall

#### T-07 · Stop the clock starting on page load

**Problem.** Navigating to a mock URL creates a session and starts a timer. This is why 78 guests hold
one abandoned session each and why `mock_session_answers` has 7 rows in the product's lifetime.

**Evidence.** `MockRunner.tsx:90` — `startMock` is called inside a mount effect.

**Change.** Split the mount effect in two.
1. **On mount:** resolve the collection/paper and **render a ready screen** — paper name, question
   count, duration, marking scheme, how many questions carry an official key (see T-12), and a
   resume notice if `currentMock()` returns an open session. **No write.**
2. **On explicit Start:** call `startMock`.

**Risk.** `currentMock()` resume must still work, and the existing `matches()` / `mockResumePath()`
redirect logic at `:60-67,93` must run **before** the ready screen, or a user with an open session
will be offered a new one they cannot start (`mocks.py:125-130` allows only one).

**Tests.** Mount the runner; assert no `POST /api/mocks`. Press Start; assert exactly one. Mount with
an open session; assert redirect to resume, not a second start.

**Acceptance.** A visitor landing on a mock URL creates **no** `mock_sessions` row until they press
Start. Verify on production after deploy by watching the row count across a day.

**Rollback.** Frontend only; redeploy prior web build.

---

#### T-08 · Short by default

**Problem.** The default is a 100-question / 120-minute paper, derived from an invented formula.

**Evidence.** `MockRunner.tsx:72-89` — `targetCount` falls back to `min(100, max(20, availablePool))`;
`targetMinutes` falls back to `count × 1.2` clamped 30–180 **because no paper has a stored duration**
(0 of 1,308 `collection_papers` rows — see T-10).

**Change.** Default to a short set (suggested 20 questions / 25 minutes). Present the full paper as a
deliberate second choice on the ready screen, labelled with its real length and duration once T-10
supplies one.

**Depends on.** T-07 (there must be a ready screen to choose on).

**Acceptance.** The default path is completable in one sitting. The full paper remains reachable in
one click and is never the default.

---

#### T-09 · Reap abandoned sessions server-side

**Problem.** Auto-submit is client-side only, so an abandoned session stays open forever and **blocks
every new mock** until the user reopens the runner.

**Evidence.** `MockRunner.tsx:138` (client tick → `send()`); `mocks.py:125-130` (one open session per
user); no server writer to `mock_sessions` outside `mocks.py`.

**Change.** Depends on the **owner's clock decision** (CORE-V2 §9.1):
- *(a) pause/resume* — the paper runs only while a heartbeat says the user is on it. Needs a new
  column for accumulated active time and a heartbeat endpoint. Kinder; more work; changes the meaning
  of every existing `elapsed_seconds`.
- *(b) wall-clock, stated honestly* — keep current semantics, say so on the ready screen, and add a
  periodic job that submits or expires sessions past their deadline. Much cheaper.

**Do not start this task before that decision is recorded.**

**Acceptance (either option).** An abandoned session never blocks a new one. No session sits open
with a deadline in the past.

---

### Phase 2 — scoring honesty

#### T-10 · Enter the real marking schemes and paper durations — **content, not code**

**Problem.** Mocks score with **zero negative marking**, against exams that penalise. Every score the
product has shown is inflated.

**Evidence (measured).** Of 1,308 `collection_papers`: **0** have a non-zero `marks_wrong`, **0** have
a `duration_minutes`. `bank_scheme_revisions` = 0. `control_centre_exam_blueprints` = 0.
**No marking scheme exists anywhere in the database.**

**Change.** This is a data task first. Someone must establish, per exam, from the official source:
marks per correct answer, the negative fraction, paper duration, question count, and any sectional
rules. Then a migration (0149+) or an admin flow records them.

**Blocked on the owner.** CORE-V2 §9.2 — who supplies the authoritative scheme, and what happens to
the 10 historical submitted results scored without penalty (re-label, or leave and annotate?).
**Do not invent a scheme.** A wrong negative fraction is worse than a stated absence.

**Acceptance.** Every exam a mock can be started from has a recorded scheme and duration, each
traceable to a source.

---

#### T-11 · Wire the scheme through start, display and result

**Depends on** T-10. **Change.** `mocks.py:195-203` reads the stored scheme at start; the ready screen
(T-07) shows it before the user commits; the result screen shows raw and penalised scores separately.
`scheme_snapshot` (`mocks.py:258,262`) is currently **write-only** — either read it here or stop
writing it.

**Acceptance.** A mock's marking scheme is visible before starting, applied at scoring, and restated
on the result. Historical results are labelled, never silently restated.

---

#### T-12 · Disclose key quality on the result screen

**Problem.** Only **13,387 of 72,851** live MCQs are scorable (18.4%); just **103 of 1,985** papers are
fully scorable. A mock may be scored largely against `derived` AI answers via
`answer_mode='derived-practice'`, and the result does not say so.

**Change.** The result screen states how many of its questions carried an official key versus a
reviewed/derived answer. `score_breakdown` (`scoring_revisions.py:281-283`) already re-totals the
official subset — surface it.

**Acceptance.** No score is presented without its key provenance. Honours
`docs/PUBLIC-ANSWER-LANGUAGE.md`.

---

### Phase 3 — the community loop

#### T-13 · Study-note replies notify nobody, ever

**Problem.** A reply to a study note never reaches its author, at post time or after approval.

**Evidence (verified).** `discussions.py:163` suppresses `notify_reply` while `pending`
— correct, since the post is unpublished. `moderation.py:215-218` clears `needs_approval` on approval
and *then* calls `notify_reply` — **so question discussions do work.** But that call is guarded by
`if post['canonical_id'] is not None`, and `study_posts` rows carry no `canonical_id`.

**Change.** Give study notes an approval-time notification: either relax the guard and have
`notify_reply` handle a null `canonical_id`, or add a parallel path for `study_posts`.

**Do not** notify at post time regardless of `pending` — that announces unpublished content.

**Tests.** Two real accounts: A posts a study note, B replies, owner approves, **assert A receives a
`review_notifications` row**. Repeat for a question discussion as a non-regression.

**Acceptance.** Every approved reply notifies its parent author, for notes and discussions alike.

---

#### T-14 · Make the approval queue impossible to miss

**Problem.** Every first post and reply is held (`established` needs 3 published posts; `posts` = 0),
so **nothing a learner writes is visible or notified until the owner acts** — and nothing tells the
owner that something is waiting.

**Change.** Surface a pending count on the owner's Inbox/admin entry point. No new notification
system — `review_notifications` is the single surface and already exists.

**Acceptance.** A held post is visible to the owner without them going looking for it.

---

### Phases 4–7 — specified, not yet detailed

These need their own design pass before task sheets are worth writing. Scope and gates only:

| Phase | Work | Precondition |
| --- | --- | --- |
| **4** | The cuts (§5 below) | Phases 0–3 shipped — shrink a correct surface, not a broken one |
| **5** | One practice engine; one attempt writer; stable idempotency key | CORE-V2 §2.4 P-1/P-3/P-4 |
| **6** | Split Profile into *Mine* / *Everyone*; honest empty states | Needs Phase 5's single attempt shape |
| **7** | Email verification / Google sign-in as the identity primitive | Owner decision on `contribution_public` default (§9.4) |

---

## 5. Cut procedure

Cutting is the largest and least urgent phase. Do it **after** Phases 0–3.

**Per feature, in this order:**
1. **Re-measure.** Confirm the production row count is still zero *on the day you cut*.
2. **Grep for shared code.** The named files may be the only caller of something else. The §6 scale
   estimates in CORE-V2 are line counts, **not measured diffs**.
3. Remove the **web** screens and routes; keep any legacy redirect that preserves an external link.
4. Remove the **mobile** screens.
5. Remove the **API** routers and services.
6. **Schema last, and separately.** Dropping a populated table is never a routine rollback. Prefer
   leaving tables in place at first — the code is the maintenance cost, not the empty table.
7. One feature per deploy. Never bundle two cuts.

**Cut sheets** are in CORE-V2 §6. Order: shareable tests → study desks → personal vault → creator
social → referrals → `MockSelection`/`scheme_snapshot` → daily-revision legacy → dead schema.

**Held:** Atlas. `GET /api/atlas/questions/cq…` is the **top endpoint site-wide** (20,621 requests in
7 days) against eight zero-row tables, and the client generating it is unidentified. **Do not cut
Atlas until that is answered** (CORE-V2 §9.5).

**Not a cut:** the 10 legacy redirects at `App.tsx:396-406`. They preserve old links and cost nothing.

---

## 6. Release sequence

Per deploy, not per task. Keep deploys small.

1. Re-read `DEVLOG.md` (concurrent sessions) and confirm **0148**'s status with its author (§1.1).
2. Run the focused tests for the task. Compare against the **7-failure baseline** (§1.3), using
   `${PIPESTATUS[0]}`.
3. If schema changed: rehearse 0149+ on a disposable host clone under the real application role; check
   rows and read paths before and after; drop the clone.
4. Verify a **current** backup, **as root** (§3).
5. Build web locally. Never on Oracle.
6. `scripts/deploy.sh api` (or `web`, or `all` — remembering `all` aborts web if api fails).
7. **Immediately after an API deploy: list `/srv/api` and confirm no `scripts/`-resident file was
   deleted by `--delete`** (§3).
8. Health-check `study.hawayu.in` **and `family.hawayu.in`** — the script only checks the first.
9. Observe `journalctl -u ism-api` for new errors against a recorded baseline.
10. Append to `DEVLOG.md`: what shipped, what was verified, what was not, and the limitations.

---

## 7. Rollback

- **Code:** redeploy the prior revision. Note from the 23 Nov cutover that the **schema is ahead of
  older API revisions**, so rolling back past that point will crash. Roll back to a revision at or
  after the current schema level.
- **Schema:** back out by disabling new writes and restoring compatible code. **Do not drop populated
  tables and do not restore an old database snapshot over newer learner history as a routine
  rollback.**
- **Content (T-10):** a wrong marking scheme is corrected forward with a new revision and a note, not
  by rewriting history.

---

## 8. What this guide does not authorize

- Any bank content, answer-key, taxonomy or paper-assignment change.
- Lowering `MIN_ATTEMPTS = 20`. It buys ~7 questions of 82,758 and gives up the privacy property.
- Promoting a `derived` answer to an official key anywhere, for any reason.
- Inventing a marking scheme (T-10) or a paper duration.
- Cutting Atlas (§5).
- Changing `contribution_public` for existing rows (CORE-V2 §9.4) — 15,515 accounts, owner decision.
- Running `publish-owner-taxonomy-run.py` or replaying any one-shot operator script.
- Enabling `study_desks_private_enabled` or any flag currently false in `config.py`.
- Claiming any task here is complete without the evidence its Acceptance line names.

## 9. Known gaps in this guide

- Task sheets exist for Phases 0–3 only. Phases 4–7 are scoped, not specified.
- T-03, T-04, T-05, T-06 rest on **unverified** mapping-pass findings. Re-check each `file:line`
  before editing; CORE-V2 §10 lists what was and was not verified.
- T-09 and T-10 are **blocked on owner decisions** and must not be started before they are recorded.
- No effort estimates are given. The only honest input — how long a reviewed change takes in this
  codebase — is not measured here.
- Competitor and learning-science research was commissioned to inform the ready screen, timer
  semantics, result design and review scheduling. **It had not returned when this guide was written**;
  expect T-07, T-08, T-11 and T-12 to need revision once it does.

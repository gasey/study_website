# Core V2 — Practice, Mock, Stats, Community

Version 1.0 · 2 December 2026 · **Plan only. No implementation, migration, deployment, deletion or
configuration change is made or authorized by this document.** Every production query behind it was
read-only.

Covers the four surfaces the owner named: **practice**, **mock**, **the stats page**, and **community
built on real identity**. Each section answers the same three questions in order — *what it does
today*, *what the goals are*, *what to build and what to remove* — and every defect carries a
`file:line` so it can be checked rather than believed.

**Companion:** [CORE-V2-IMPLEMENTATION.md](CORE-V2-IMPLEMENTATION.md) turns §7's phases into task
sheets with files, tests, acceptance criteria and rollback. This document holds the *why*; that one
holds the *work*. Read §10 here before acting on either — only three claims were verified line by
line.

---

## 1. Shared evidence base

All figures measured on live `mpsc` and the API journal, 2 December 2026. They supersede counts in
older documents. Re-measure before acting.

### 1.1 Usage

| | |
| --- | --- |
| `users` rows | 15,514 — **15,465 are `gues_`**, 7 have an email, **0 have `email_verified_at`** |
| New user rows / 30 days | 15,364 (~800/day, flat) |
| Users who ever answered a question | **27** · distinct answerers last 7 days: **4** |
| `attempts` total | **562** — `practice`=534, `game`=19, `review`=5, `mock`=2, `mock-derived`=2 |
| `practice_study_sessions` | **10** (2 finished, 3 users) |
| `mock_sessions` | **89** by 82 users · submitted **10** · **`mock_session_answers` = 7** |
| Questions with ≥20 attempts | **0** (site-wide maximum on any one question: **8**) |
| `user_activity_daily` distinct users | **2** · `user_topic_mastery` users: **2** |
| Every `billing_*` table | **0** — nobody has ever paid |

### 1.2 What is being maintained

| | |
| --- | --- |
| API | 33,468 lines · **72 routers · 129 services** |
| Web screens + components | 64,050 lines · 94 screens · 66 routes (10 are legacy redirects) |
| Mobile | 54,592 lines, mirroring the same surface |
| Migrations | 148 |
| **Tables with zero rows** | **128** |

~152,000 lines across three codebases, serving four weekly active users.

### 1.3 The thing to understand before cutting

**Almost none of this is dead code.** A sweep for orphaned screen files found exactly one
(`ReviewNotifications.tsx`, 1 line). Every screen is routed, every router is mounted, most endpoints
have a caller.

The waste is a different shape: **live, reachable, maintained features that nobody uses.** `vault.tsx`
is 1,476 lines of working mobile code over a table with zero rows. `StudyDesk.tsx` is 2,341 lines
behind a config flag that defaults to off. That cannot be found by a linter, only by comparing code to
usage — which is what §6 does.

One measurement worth staring at: the **top API endpoint site-wide** over the last 7 days is
`GET /api/atlas/questions/cq…` at **20,621 requests**, and all eight `atlas_*` tables hold zero rows.
`Atlas.tsx:18` also polls `/atlas/me/index` every 30 seconds while the tab is visible. I did not
identify the client generating the 20,621 — that is an open question in §9, not a conclusion.

---

## 2. Practice

### 2.1 What it does today

**Two engines, and the better one is unreachable.**

**Engine A — direct answer.** `POST /api/questions/{id}/answer` → `questions.py:1018`. Writes one
`attempts` row with `context='practice'` and nothing else. No session, no position, no set, no
summary. This is what every practice screen actually uses: `QuestionCard.tsx:39`,
`ModuleStudy.tsx:351`, `QuestionDetail.tsx:75`, `PaperViewer.tsx:82`, `Home.tsx:44`,
`Chronicle.tsx:99`, `GuideQuestionBrowser.tsx:145`, `QuestGame.tsx:387`, and mobile `mobile.py:184`.

**Engine B — session-backed.** `practice_study_sessions` with request-key idempotency, advisory
locking, position/version, `viewed_ids` gated on a prior reveal, and a frozen `summary` on finish
(`study_sessions.py:191-370`). It is genuinely better. **Nothing links to it.** `ExamPage.tsx:162,253`
renders the session UI only when the URL *already* carries `?session=`, and no code produces that URL;
the variable is named `legacySavedSession`. `startStudySet` has exactly one caller
(`UdcStudySessions.tsx:96`), behind that dead gate.

That is the whole explanation for **534 practice attempts against 10 session rows**.

**Metering**, for completeness, is two separate limits that most people conflate:
- *Combined search filters* — `browse_allowance.py`. Guest: **0**, 401 on any power filter. Account:
  **3 distinct filter combinations per IST day**. Pro: unlimited. Enforced in one place,
  `questions.py:340-341`.
- *Answering* — **50 `context='practice'` attempts per calendar day** for non-pro,
  `questions.py:1141-1151`.

With every `billing_*` table empty, `account_has_pro` is false for everyone, so **every user on the
site is on the 3-search / 50-answer tier**, and the 15,465 guests are 401'd from combined filters
entirely.

### 2.2 Defects

| | Defect | Evidence |
| --- | --- | --- |
| **P1** | The session engine is unreachable from navigation; the direct path records no set, no progress, no resumable position | `ExamPage.tsx:162,253` |
| **P2** | **Non-UDC exam pages silently serve UDC questions.** `startStudySet` never sends `collection_id`, so `Start.collection_id` defaults to `"udc"`, and `getExamStudyTopics('udc')` is hardcoded | `study_sessions.py:43`, `api.ts:845`, `UdcStudySessions.tsx:46` |
| **P3** | The idempotency layer is inert. `idempotency-key` is `crypto.randomUUID()` regenerated per call, so a retry can never replay — `practice_request_receipts` just grows a row per attempt | `api.ts:329` |
| **P4** | Arcade play pollutes practice counts — the quest game submits `context='practice'` | `QuestGame.tsx:387` |
| **P5** | A "20-question set" can silently contain fewer; non-MCQ items are dropped *after* `size` is applied, while `requested_size` still reports 20 | `study_sessions.py:188` |
| **P6** | A click is silently swallowed once an answer was revealed — no message to the user | `QuestionCard.tsx:32` |
| **P7** | Four attempt writers with three different snapshot shapes | `questions.py:1153`, `mocks.py:482`, `services/games.py:358`, `vocabulary.py:182` |
| **P8** | Abandoned sessions are never expired or reaped — no TTL anywhere | `study_sessions.py:357` |
| **P9** | `POST /api/learning/revision/start` has no caller in web, mobile or API; `DailyRevision.tsx` is unreachable because `tab=legacy` is absent from the tab list | `learning.py:138`, `Revise.tsx:171` |

### 2.3 Goals

1. **One engine.** Every answered question belongs to a session that can be resumed and summarized.
2. **A solitary learner sees progress.** Position, set size, what's left, what was wrong.
3. **A guest can practise.** Today they can answer, but cannot use the filters that find anything.
4. **One grading path and one attempt shape** — the precondition for every stat in §4 being true.

### 2.4 Plan

- **P-1 — Route the direct path through the session engine.** Keep `POST /questions/{id}/answer` as
  the wire format; make it attach to an implicit session when none is named. The session machinery
  already exists and is tested; this is a wiring change, not a rebuild. Fixes P1 and most of P8.
- **P-2 — Fix the UDC default (P2) before anything else.** It is a correctness bug serving wrong
  questions today, independent of this plan.
- **P-3 — Make the idempotency key stable** per logical answer (P3), or delete the layer and the
  receipts table. Choose one; the current state has the cost of both and the benefit of neither.
- **P-4 — Collapse to one attempt writer** (P7) with one snapshot shape, then give games their own
  context so §4 can be honest (P4).
- **P-5 — Re-scope the paywall.** Metering combined filters paywalls the happy path of finding
  anything, for an audience that has never produced a payment. Suggest: metering off until a payment
  exists; revisit with volume. This is an owner policy decision (§9), not a refactor.
- **P-6 — Session TTL and a visible "resume or discard"** (P8).

### 2.5 Cut

`DailyRevision.tsx` + `learning.py:122,138,150` (P9) · the `pool` / `answer_status` /
`year_from` / `year_to` filter options no UI sets · `question_collections`
(`0002_schema_v3.sql:632`, joined at `:753,:758`, **zero application references**) ·
`AnswerSubmission.context` values `'material'` and `'cup'` (`schemas.py:141`).

---

## 3. Mock

### 3.1 What it does today

Eight endpoints (`mocks.py`): start, resume current, save one answer, submit, history, read result,
assessment history, re-assess. Every one has a live caller in web *and* mobile. Scoring compares
`chosen_text == answer_text` so a later key fix re-scores correctly (`mocks.py:477`), skips are
distinguishable from wrong answers, and only one session may be open per user.

The design is sound. The entry is not.

### 3.2 Measured reality — read this before reading the defects

89 sessions by 82 users looks like the most-entered feature on the site: more people have started a
mock (82) than have ever answered any question anywhere (27).

It isn't. The sessions are **uniformly distributed across all 24 hours** — 2 to 6 per hour, no
evening peak, no day/night curve at all. 78 are `guest_` users, **each starting exactly one**, and
**not one of them has a single `attempts` row.** That is a crawler and bounce signature, not study.

Removing them leaves **three real sessions by two people**, and `mock_session_answers` holds **7 rows
in the lifetime of the product**.

Two of those three tell the whole story: `usr_3X` has sessions with `elapsed_seconds` of **62,547**
and **338,944** — 17 hours and 94 hours — scored `0/0/70` and `1/0/99`.

### 3.3 Defects

| | Defect | Evidence |
| --- | --- | --- |
| **M1** | **Opening the URL starts the clock.** `startMock` runs in a mount effect; there is no ready gate, no "begin when you are" | `MockRunner.tsx:90` |
| **M2** | **The default is a 100-question, 120-minute full paper** — the first thing a visitor meets | `MockRunner.tsx:72-89` |
| **M3** | **The timer is wall-clock from `started_at`.** No pause, no active-time. Close the tab, return the next day, the paper is over | `mocks.py:345,421` |
| **M4** | **Auto-submit is client-side only.** No server job closes an expired session, and an abandoned one **blocks every new mock** until the user reopens the runner | `MockRunner.tsx:138`, `mocks.py:125-130` |
| **M5** | **Grace-window answer loss.** `late` honours a 20s grace but the answer merge does not: a submit arriving 1–20s after expiry is scored "on time" and **silently discards every answer in the request body** | `mocks.py:435` vs `:460` |
| **M6** | **Negative marking is unreachable from both UIs.** `marks_wrong` defaults to 0 and no client ever sends it | `schemas.py:361`, `api.ts:733-746`, `MockRunner.tsx:92` |
| **M7** | `MockSelection` — a schema plus an 18-line filter query on the hottest path — is sent by **no client** | `schemas.py:336-344`, `mocks.py:207-228` |
| **M8** | `scheme_snapshot` is write-only: inserted, never read anywhere in api/web/mobile | `mocks.py:258,262` |
| **M9** | A random mock **422s entirely** if any one presentation is excluded, instead of drawing a replacement | `mocks.py:248` |
| **M10** | `save_mock_answer` is annotated `-> None` but returns `{"ok":True}`; FastAPI serializes `null`, so the client's typed result is always null | `mocks.py:374,411` |
| **M11** | The completion-reward trigger is so tight — same IST day, ≥3s per question, every question official/key *and* its snapshot still matching `v_scorable` — that one re-keyed question voids the award. `mock_completion_rewards` = 0 rows | `0095_learning_completion_awards.sql:77-105` |

**M6 deserves emphasis, and it is worse than a UI gap.** The exams this product models use negative
marking — it is in the current MPSC UDC/LDC blueprint. Finna's mocks score with **no penalty by
default**, so every score it has ever shown is inflated relative to the real exam.

The fallback paths cannot rescue it, because **no marking scheme exists anywhere in the database**
(measured 2 Dec):

| | |
| --- | --- |
| `collection_papers` rows | 1,308 |
| …with a non-zero `marks_wrong` | **0** |
| …with a `duration_minutes` | **0** |
| `bank_scheme_revisions` | **0** |
| `control_centre_exam_blueprints` | **0** |

So `mocks.py:195-198` reads a `marks_wrong` that is null or zero on every one of 1,308 rows, and the
client's duration always falls through to the invented `count × 1.2` formula
(`MockRunner.tsx:84-89`) — which is precisely why a 100-question paper is given 120 minutes rather
than its real duration.

**Consequence for the plan: M-5 is a content task before it is a code task.** The real per-exam
scheme and paper duration have to be entered before any wiring is worth doing. That data is not in
the product and this document does not supply it.

**And a content ceiling that bounds the whole feature:** of 72,851 live MCQs, **13,387 are scorable**
(official 12,661 + key 726) — **18.4%**. 59,464 carry `derived` AI answers and 8,223 have no answer at
all. **Only 103 of 1,985 papers are fully scorable.** A "full-length mock on a real past paper with
official keys" is possible on about **5% of papers**; everything else is either shortened or scored
against AI answers via `answer_mode='derived-practice'`.

### 3.4 Goals

1. **A mock you can finish** — one a first-time visitor can complete in a sitting.
2. **A clock that reflects sitting at the paper**, not wall time since a page load.
3. **Scores that match the real exam**, negative marking included.
4. **Honesty about keys** — a mock scored on derived answers must say so, on the result screen.

### 3.5 Plan

- **M-1 — A ready gate (fixes M1).** The runner renders the paper's name, length, duration, marking
  scheme and key quality, and *then* a Start button that creates the session. Single highest-value
  change in this document: it converts a wall into a choice, and it stops crawlers minting rows.
- **M-2 — Short by default (fixes M2).** Default to a 20-question / 25-minute set, with the full paper
  as a deliberate second option presented as the harder thing it is.
- **M-3 — Decide the clock (fixes M3/M4).** Two honest options, and they are a real trade-off:
  *(a)* server-authoritative pause/resume — the paper only runs while a heartbeat says you are on it;
  *(b)* keep wall-clock, but state it plainly on the ready screen and reap expired sessions server-side.
  (a) is kinder and is what the data demands; (b) is truer to exam conditions and is far cheaper.
  **Owner decision (§9).** Either way a server-side reaper is required so an abandoned session stops
  blocking new ones.
- **M-4 — Fix the grace window (M5)** so a late submit cannot silently discard answers. This is a
  data-loss bug and should not wait for the rest.
- **M-5 — Wire the marking scheme (M6).** Take `marks_correct` / `marks_wrong` from the exam
  blueprint, show them on the ready screen and the result, and **re-label historical results** as
  scored without penalty rather than silently restating them.
- **M-6 — Key quality on the result screen.** Given 18.4% scorability, "You scored 72/100" must carry
  how many of those 100 had an official key.

### 3.6 Cut

`MockSelection` (M7) · `scheme_snapshot` writes until a reader exists (M8) · **the entire shareable-test
subsystem** — `shareable_tests.py` (75), `services/shareable_tests.py`, `SharedTests.tsx`,
`TestMaker.tsx`, `TestShare.tsx`, mobile `shared-tests.tsx` (178), the `shared-tests` collection row,
and the `learning_test_*` columns on `mock_sessions` — `learning_test_publications` has **zero rows**
and six endpoints serve it. Fix the `-> None` annotation (M10) and either loosen or remove the
completion-reward trigger (M11).

---

## 4. Stats

### 4.1 First, a naming correction

**`/stats` is not the learner's stats page.** `Stats.tsx` (1,262 lines) is a *public indicator
explorer* — World Bank / HDI / NITI figures served from `stats_releases` by `routers/stats.py`. It has
nothing to do with a learner's progress.

The actual learner stats live inside **`Profile.tsx`** (731 lines) as two tabs:

| Surface | Lines | Shows |
| --- | --- | --- |
| `StudyAnalyticsDeck.tsx` | 602 | 6 KPI tiles, 10-day bar chart, subject/module tabs — the real "my stats" |
| `MasteryMap.tsx` | 237 | Per-topic tiles: exploring / practicing / proficient / mastered, accuracy, rusty flag |
| `QuestionStats.tsx` | 76 | "How others answered" bars, post-reveal |
| `StudyDashboardPanels.tsx` | 29 | "Your week": answers / accuracy / tests |
| `Mistakes.tsx` | 87 | Latest-attempt-wrong wall |
| `Leaderboard.tsx` | 779 | Seven board tabs (XP, Daily Five, Cup, Blocks, Speed, Gauntlet, Duel) |

If the owner asked for "the stats page" meaning their progress, it is `/profile`, and §4.3–4.5 are
about that. If they meant the indicator explorer, that is a separate product with its own §4.6.

### 4.2 Measured reality

Every learner-facing statistic is empty or near-empty, and this is arithmetic, not opinion:

| Stat | Source | Today |
| --- | --- | --- |
| "How others answered" | `v_question_stats` / `v_option_picks`, gated `MIN_ATTEMPTS = 20` (`question_stats.py:28`) | **Renders nowhere.** 562 attempts over 432 user×question rows ≈ **1.3 attempts/question**; max on any one is 8 |
| Deck KPIs / daily bars | `user_activity_daily`, `user_activity_questions` | **2 users** |
| MasteryMap tiers | `user_topic_mastery`; needs ≥5 **verified-key, approved-topic** attempts (`mastery.py:35-40`) | **2 users.** Most of the 562 attempts fail the `official`/`key` filter, so nearly everyone sees the empty state |
| "Resume practice" | `learning_checkpoints` | **2** |
| Boards | `reward_ledger`, `WHERE public AND score>0` (`weekly_boards.py:18`) | Top-10 lists hold 0–3 rows |
| Admin `missed` triage | `authoring_console.py:307`, needs ≥20 attempts | **Permanently empty** |

**Do not lower `MIN_ATTEMPTS = 20.** With a maximum of 8 attempts on any question, "62% chose B" would
be three people. The gate is working; the data is absent.

A new account is *not* shown honest emptiness — the Deck renders every tile populated with zeros
(`answered` 0, `correct` 0, streak 0) and only Accuracy shows `—` (`StudyAnalyticsDeck.tsx:158`),
beside ten empty bar columns. That reads as a broken page rather than a new one.

### 4.3 Defects

| | Defect | Evidence |
| --- | --- | --- |
| **S1** | **Admin shows the same label with different numbers.** "Held" is computed three ways with three different predicates; "missing answers" likewise | `bank_workspace.py:427`, `bank_overview.py:17`, `admin_workflow.py:79` |
| **S2** | The full progress query — including a live streak computation — runs **app-wide on every mount and auth change**, not just on Profile | `Header.tsx:181`, `activity_progress.py:39` |
| **S3** | A full `canonical_questions` COUNT (82,758 rows) runs on a **30-second poll** | `bank_workspace.py:424-428` |
| **S4** | `/admin/bank/quality` is fetched by three separate components in parallel | `AdminReviewAttention.tsx:19`, `BankQualityDashboard.tsx:51`, `ControlCentreQuestions.tsx:449` |
| **S5** | Two workers render `unknown` forever — the health allowlist omits `mastery-nightly` and `account-mail`, which the ops dashboard expects | `worker_health.py:7` vs `ops.py:14,16` |
| **S6** | `/api/me/exam-progress` duplicates `/me/progress?detail=1` but computes from **raw `attempts`** instead of the rollup; called from three screens | `me.py:171`, `StudyHome.tsx:403`, `Library.tsx:120`, `Exams.tsx:249` |
| **S7** | One public indicator card is permanently blank — 10 metrics in `stats_catalog.py`, 9 `stats_releases` | Henley `passport`, `release: null` |
| **S8** | `AdminReviewAttention.tsx` has **zero importers** | — |
| **S9** | `MasteryMap`'s `in_primary_exam` runs a correlated `EXISTS` across four joined tables **per row** | `mastery.py:117-131` |

### 4.4 Goals

Not "more stats":

1. **Show a solitary learner something true about themselves** — answered, wrong, due, coverage. All
   computable at n=1.
2. **Show nothing that needs a crowd**, with an empty state that says *why*, not a zero that implies
   failure.
3. **Give the owner one number per thing**, not three that disagree.

### 4.5 Plan

- **S-1 — Split Profile into *Mine* and *Everyone*.** *Mine* works at n=1. *Everyone* (QuestionStats,
  boards) is hidden entirely until `MIN_ATTEMPTS` is reachable.
- **S-2 — Zeros become explanations.** A new account should read "No answers yet — your first set
  starts here", not six tiles of `0`.
- **S-3 — Fix the three-way admin disagreement (S1) by making one service own each definition.** This
  is the owner's instrument panel and it currently lies in three directions.
- **S-4 — Stop the app-wide progress fetch (S2) and the 30-second full-table count (S3).** These are
  the cheapest performance wins available and both are one-line scope changes.
- **S-5 — Merge `/exam-progress` into `/me/progress` (S6)** so one rollup has one reader.
- **S-6 — Keep admin stats.** Bank coverage and ops are the one stats surface with real data behind it
  (82,758 questions, live worker health) and the owner uses them daily.

### 4.6 Cut

`AdminReviewAttention.tsx` (S8, zero importers) · `stats_decisions` + `routers/stats.py:128` (0 rows,
never exercised) · learner-facing crowd panels until the gate is reachable · the duplicate admin
fetches in S4 · either ship the 10th indicator or remove its catalog entry (S7).

**Keep `v_question_stats` / `v_option_picks`.** They are effectively unread today, but they are three
lines of view definition and they are the correct implementation of a thing that becomes valuable the
moment volume arrives. This is the one place where "unused" is not an argument for deletion.

---

## 5. Community, on real identity

### 5.1 The finding that reframes this section

**There is no real identity on the site today.**

| | |
| --- | --- |
| Accounts with an email | **7** |
| Accounts with `email_verified_at` | **0** |
| `google_identities` (Google sign-in built, `google_auth.py:153`) | **0** |
| Users with a `name` set | **4** |
| Users with a handle | 15,515 — **auto-generated** (`guest-…`, `learner-…`) |
| `contribution_public = true` | **15,515** — the default, including every guest |

The public name on every community surface is `COALESCE(u.handle,'Learner')` — a generated string.
`users.name` is user-chosen, unverified, and appears in **no** public query. `email_verified_at` is
set only via account recovery or Google, and **neither has ever happened**.

So "community from my real identity" is not an upgrade to an existing identity system. **The identity
primitive has to be built first**, and the cheapest one — email verification — already exists in code
and has simply never been used.

### 5.2 What community exists

Everything, and none of it has rows.

| Surface | Code | Rows |
| --- | --- | --- |
| Question discussions | `discussions.py` (322) + `QuestionDiscussion.tsx` (902) | **0** |
| Study notes + replies | `study_posts.py` (162) + service (86) | **0** |
| Feed / standing | `community.py` (103) + `community_people.py` (92) + `Feed.tsx` (802) | **0** |
| Creators: follow/block/report/bio | `creators.py` (536) + `Creators.tsx` (611) | **0** |
| Moderation | `moderation.py` (314) | appeals/sanctions/mod_actions **0**; `content_reports` 3 |
| Study desks | `study_desks.py` (**1,454**) + `StudyDesk.tsx` (**2,341**) + mobile | desks 1, items/messages/invites **0** |
| Referrals | `referrals.py` (29) + service (152) | **0** |

Roughly **8,000 lines** of community code with essentially zero rows behind it.

### 5.3 Why it is empty — three compounding gates, not one

1. **The posting gate.** `community_policy.py:59`:
   `can_create = not sanctioned and (lifted or old_enough and scored_attempts >= 50)`,
   where `lifted` needs `helpful >= 10`, which needs `post_votes`, which is **0**. So `lifted` is
   false for everyone, and `can_create` needs a 3-day-old **email** account with 50 scored attempts.
   **Two accounts on the site have ever cleared 50 attempts.**
2. **The approval gate.** `needs_approval = not established`, where `established` means ≥3 published
   posts (`community_policy.py:39,60`). With `posts = 0`, **every first post by every user is held**,
   and the approval queue requires `role='owner'` (`discussions.py:280`).
3. **The notification gate.** `notify_reply` fires only `if not pending` (`discussions.py:163`), and
   `pending` is true for anyone with <3 published posts — i.e. everyone. So no reply notifies at post
   time.
   **Verified correction:** the loop is not fully broken. `moderation.py:215-218` clears
   `needs_approval` on approval and *then* calls `notify_reply`, so a question-discussion reply does
   reach its author — **but only after the owner manually approves it**, and silently until then.
   Two real gaps remain: **(a)** every reply is invisible and silent until an owner acts, making the
   owner a single point of failure on every interaction; **(b)** that approval call is guarded by
   `if post['canonical_id'] is not None`, and study notes carry no `canonical_id` — so
   **study-note replies notify nobody, at post time or ever after** (`study_posts.py:142-162`).

Also: `study_desks_private_enabled` defaults to **False** (`config.py:42`), so every desk room,
invite and message 409s. That explains those zeros exactly.

Guests — 15,465 of them — hit `account_lock` and get **401 "Sign in to post"** before any of this.

### 5.4 Goals

1. **A learner who asks a question gets an answer, and is told.** Nothing else matters until this
   works.
2. **Identity carries weight proportionate to what it proves** — and today nothing proves anything.
3. **No feature that needs a crowd** until a crowd exists. The prior decision to build no feed,
   follows or profiles stands, and nothing measured here contradicts it.

### 5.5 Staged plan

**Stage 0 — Fix the loop that already exists (no new features).**
Un-break the three gates for the only interaction that works at zero volume:
*learner asks a doubt → Inbox → **the owner** answers → the accepted answer is promoted into the
question's `explanation`.* It works at n=1 because the owner is the respondent, and it feeds the
bank's missing explanations.
Required: (a) make the owner's approval queue impossible to miss — today every single interaction is
invisible and silent until it is actioned, and nothing surfaces that one is waiting; (b) extend the
approval-time notification to study notes by removing the `canonical_id is not None` guard at
`moderation.py:218` or giving `study_posts` its own path; (c) render the question **inline and
answerable** in the feed rather than as a link.

Deliberately *not* required: notifying at post time regardless of `pending`. That would announce
unpublished content. The approval-time notification already exists and is the right design — it is
the queue, not the notification, that needs work.

**Stage 1 — Build the identity primitive.**
Turn on email verification for the existing mail path and set `email_verified_at`. This gives the
first real identity signal on the site. Google sign-in is already written (`google_auth.py:153`,
sets `email_verified_at`) and needs only credentials — it is the cheapest verified identity available
and has never been switched on.

**Stage 2 — Make identity visible and chosen.**
Today `contribution_public` defaults to **true for all 15,515 accounts** including guests, and the
public name is a generated handle. If the owner wants real identity, the defaults invert: display
name becomes a deliberate choice, public attribution becomes opt-in at the moment of first posting,
and verified accounts are marked as such. **This is a privacy change affecting every existing row and
needs an explicit decision (§9).**

**Stage 3 — Re-scope the posting gate.**
`scored_attempts >= 50` was calibrated for a crowd that does not exist. With verified identity as the
signal instead, the gate can be *verified email + N attempts*, with N set low enough that more than
two people qualify. The 3-day age gate should also account for `adopted_by` guest tombstoning —
today account age **restarts at registration**, so a long-time guest who signs up is treated as new.

**Stage 4 — Nothing further until the trigger fires.** The recorded trigger is **50 accounts
answering ≥1 question in a week, or 10 clearing 50 attempts.** Today: **4** and **2**. Below that, no
feed, no follows, no public profiles, no desks.

### 5.6 Cut

`moderators` / `moderator_scopes` — defined in `0002_schema_v3.sql`, referenced by **zero** lines of
application code · referrals (`referrals.py` + 152-line service, 0 rows, and they gate on
`email_verified_at` which is 0) · creator follow/block/report until Stage 4 · **study desks** — 1,454 +
2,341 + mobile lines behind a flag that defaults off, with 1 desk and 0 messages. Keep Inbox,
discussions, materials and guides; those are the Stage 0 loop and the only ones with real rows.

---

## 6. Consolidated cut list

Ordered by lines removed per unit of risk. Nothing here is deleted by this document.

| # | Cut | Approx. scale | Risk |
| --- | --- | --- | --- |
| 1 | Shareable tests (6 endpoints, 4 screens, mobile, collection row, `learning_test_*` columns) | ~600 lines | Low — 0 rows |
| 2 | Study desks (router, screen, mobile, flag) | ~4,000 lines | Low — flag is off, 0 messages |
| 3 | Personal vault (`vault.py` ~470 + mobile `vault.tsx` 1,476 + web) | ~2,500 lines | Low — 0 items |
| 4 | Creator follow/block/report/bio queue | ~1,100 lines | Low — 0 rows |
| 5 | Referrals | ~180 lines | Low — 0 rows, gated on a signal that is 0 |
| 6 | `MockSelection` + `scheme_snapshot` writes | ~40 lines | Low — no caller, no reader |
| 7 | Daily-revision legacy (`learning.py:122,138,150` + `DailyRevision.tsx`) | ~200 lines | Low — unreachable |
| 8 | `moderators` / `moderator_scopes`, `question_collections` | schema only | Low — 0 app references |
| 9 | Atlas | ~320 lines + the top endpoint by volume | **Hold** — §9 open question first |
| 10 | Leaderboards into the hidden half of Profile | UI only | Low |
| 11 | `AdminReviewAttention.tsx` (0 importers) · `stats_decisions` + its endpoint | ~60 lines | Low |

**Not a cut, but free performance:** S-2 (app-wide progress fetch), S-3 (30-second full-table COUNT)
and S-4 (three parallel fetches of the same admin endpoint) are scope changes, not deletions, and are
cheaper than any item in this table.

**What not to cut:** the 10 legacy redirect routes in `App.tsx:396-406`. They preserve old links and
cost nothing — the route table was already consolidated once because the site was confusing, and
these are the scar tissue from that, not new bloat.

---

## 7. Delivery order

Correctness first, then the entry wall, then subtraction, then features.

| Phase | Work | Why here |
| --- | --- | --- |
| **0** | **M5** grace-window answer loss · **P2** UDC default serving wrong questions · **S1** admin "held" reported three different ways | The first two lose or corrupt user data **today**; the third makes the owner's own instruments untrustworthy |
| **0b** | **S-4** app-wide progress fetch · 30s full-table COUNT · triple admin fetch | One-line scope changes, immediate load relief |
| **1** | **M-1** mock ready gate · **M-2** short default | Converts the most-entered screen from a wall into a choice; stops crawler row-minting |
| **2** | **M-5/M-6** marking scheme + key quality on results | Every score shown so far is inflated; fix before anyone trusts one |
| **3** | **Stage 0** community loop — notify the doubt author, notify note replies, answerable inline | Cheapest path to a learner being helped; works at n=1 |
| **4** | **Cuts 1–8** | Do this *after* phases 0–3, so the surface being shrunk is already correct |
| **5** | **P-1/P-4** one practice engine, one attempt writer | Precondition for §4 being true |
| **6** | **S-1/S-2** split stats, honest empty states | Needs phase 5's clean attempt shape |
| **7** | **Stage 1** email verification / Google | The identity primitive, once there is something worth attributing |

Phases 0–3 are small and independently shippable. Phase 4 is the largest and the least urgent — which
is the opposite of how "remove useless features" usually gets scheduled, and is deliberate.

## 8. Acceptance

- A visitor landing on a mock URL creates **no** `mock_sessions` row until they press Start.
- A submit arriving within the grace window scores every answer in its body.
- A mock result states its marking scheme and how many of its questions had an official key.
- An abandoned session never blocks a new one; a reaper closes it server-side.
- A session started from any exam page serves **that exam's** questions.
- Every answered question belongs to a resumable session with a position.
- A learner who asks a doubt receives a notification once the reply is approved — **including for
  study notes**, verified end-to-end with two real accounts, not fixtures.
- A pending approval is visible to the owner without them going looking for it.
- No learner-facing panel renders a crowd statistic below `MIN_ATTEMPTS`; each says why instead.
- A new account's Profile reads as new, not as broken — no wall of zeros.
- "Held" and "missing answers" return one number from one service, identical on every admin screen.
- Loading any page does not trigger a full `canonical_questions` count or an unrequested progress query.
- Every cut in §6 removes API, web, mobile and schema together, leaving no half-deleted feature.
- `attempts` keeps one snapshot shape after phase 5; historical rows are migrated or explicitly
  grandfathered, never rewritten.

## 9. Open decisions — owner only

1. **Mock clock (M-3):** pause/resume, or wall-clock stated honestly plus a reaper? Kinder vs. truer
   to exam conditions.
2. **Marking scheme source:** there is **no scheme stored anywhere** — 0 of 1,308 `collection_papers`
   carry a `marks_wrong` or a `duration_minutes`, and both blueprint tables are empty. Who enters the
   real per-exam scheme and paper durations, and what happens to the 10 historical submitted results
   scored without penalty — re-label, or leave and annotate?
3. **Paywall (P-5):** keep metering combined filters at 3/day with zero payments ever recorded, or
   suspend until a payment exists?
4. **Identity defaults (Stage 2):** `contribution_public` is currently true for all 15,515 accounts.
   Inverting it to opt-in changes an existing privacy posture for every row. Yes or no?
5. **Atlas:** what client is generating 20,621 requests in 7 days against zero-row tables? Cut 9 is
   held until this is answered — it may be a crawler, a polling bug, or a real tool I have not found.
6. **Guest practice:** should an unauthenticated visitor be able to use combined filters at all?

## 10. Verification status

The three Phase-0 items were re-checked directly against source, not taken from the mapping pass:

| Claim | Verdict |
| --- | --- |
| **M5** grace-window answer loss | **Confirmed.** `deadline_passed` is `now() >= started_at + duration_seconds` with *no* grace (`mocks.py:421`), while `late` allows 20s (`:435`). In that 20-second window the body's answers are discarded (`:460`) *and* the attempt is scored as on-time, so it still counts toward mastery and rewards |
| **P2** UDC default | **Confirmed.** `collection_id: str = Field(default="udc")` (`study_sessions.py:43`); `startStudySet` sends only `{request_key, size, filters, review_session_id}` (`api.ts:845`) |
| **Community notification** | **Partly refuted — document corrected.** Approval *does* notify (`moderation.py:215-218`). The surviving defects are the owner-gated silence and the `canonical_id` guard excluding study notes. See §5.3 |

Everything else in this document comes from the mapping pass and production queries and has **not**
been independently re-verified line by line. Treat unverified `file:line` claims as leads to check
before acting on them, not as established fact.

## 11. Limits of this document

- Counts are from 2 December 2026 and will drift. Re-measure before acting.
- The crawler attribution in §3.2 is inferred from a flat 24-hour distribution, 78 one-session guests
  and zero attempts. It is strong but circumstantial — **`/var/log/caddy/study.log` is empty**, so
  there is no user-agent evidence on the box. Turning on request logging would settle it in a day.
- Line counts and `file:line` references are from the local checkout; production may differ. Verify
  against the deployed revision before editing.
- The §6 "approx. scale" column counts lines in the named files. It is a size estimate, not a measured
  diff, and does not include shared code those features may be the only caller of.
- No claim is made that cutting any feature improves learner outcomes. The argument is maintenance
  cost against measured zero usage, which is a different and weaker claim.

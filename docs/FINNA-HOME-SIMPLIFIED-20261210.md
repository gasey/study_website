# Finna simplified Home + one-row header — 10 Dec 2026

Source: `Simplifying website homepage design.zip` → `design_handoff_finna_redesign/`,
copied to `docs/design/finna-20261210/` (README + `.dc.html` designs; fonts and
images are already in `web/public`). The handoff covers seven surfaces. **Only the
first one, Home + global header, is built here.** The owner chose that scope; the
other surfaces are listed below so nothing reads as done when it isn't.

## What landed (branch `finna-home-simplified`)

| File | What |
|---|---|
| `web/src/components/Header.tsx` | Rewritten desktop header: one row with logo + board tag, **Exams ▾** and **Library ▾** mega-panels, search trigger (opens QuickFind, Ctrl K), Community icon, Inbox with badge, avatar menu / Sign in. Click or ArrowDown opens a menu; there is no hover-open. Escape closes and returns focus to the trigger; a pointerdown outside closes. The phone header (<640px) is unchanged. |
| `web/src/screens/FinnaHome.tsx` | New `/home`: Continue strip (signed in, only when there is a real resume target), hero + board switcher + exam search, Your exams, exam groups by category, Today's current affairs, Study tools, subject pills. |
| `web/src/lib/examBoard.ts` | Board state (`localStorage['finna_board_v1']`), category order, stamp palette slots, grouping/search helpers. |
| `web/src/styles/finna-home.css` | `fh-*` (header) and `fhome-*` (Home) classes on finna.css tokens, so night and library themes follow. |
| `web/src/lib/routeModules.ts` | `StudyHome` route key now loads `FinnaHome`. `StudyHome.tsx` is unrouted but kept, because `scripts/check-study-home.cjs` imports it. |
| `web/src/lib/examPresentation.ts` | `examCategory` no longer files Assistant Public Prosecutor / ASI under Clerical because their titles contain "Assistant". |

## Decisions that differ from the prototype

- **SSC / UPSC / More are disabled ("Coming soon").** Collections have no `board`
  field (handoff open item 1), and the prototype's SSC/UPSC exam lists are sample
  data. `boardsWithExams()` enables a board as soon as a real collection reports it.
- **Six exams per category**, with "Show all N" on Home and "All N →" (to
  `/exams?exam_cat=`) in the panel. Production has 91 MPSC exam collections. The
  prototype's 13 fit without a cap, but 91 do not.
- **Avatar always opens the account menu**, on every page. The prototype links to
  Profile outside Home. The menu also keeps **Theme** and the first **staff
  workspace** link, because the header no longer shows either.
- **The Help "?" button is gone from the header.** The `?` shortcut and QuickFind still work.
- The Continue strip is hidden when there is nothing to resume. The prototype always shows it.

## Verified

- Browser checks at 1024px on the dev server (production API, read-only): exam
  groups render from real collections, the board switcher works, search filters
  and shows its empty state, both panels open and close, and Escape closes with
  focus returning to the trigger. Checked in the library and night themes, and at
  375px (no horizontal overflow; the phone header and bottom bar are unchanged).
- Signed-in states were checked by stubbing `fetch` in the preview page (GETs
  faked, writes blocked). Real sign-in from the dev server fails with "request
  origin not allowed", because the live API allows `localhost:5173` only for CORS.
  The Continue strip (resume, streak, level), Your exams with progress, ✓ Tracking,
  the live current-affairs row, the inbox badge and the account menu all render.
  The calendar countdown was not seen: no calendar event in the next year is tied
  to a tracked exam.
- `tsc -b` reports no errors in the touched files. **Committed `main` (1c5043df0)
  does not build on its own.** 40 errors come from modules that exist only as
  uncommitted files in the main checkout (`ControlCentre*`, `groupBPreparation`,
  `prelimsStudyTopics`, …). This branch inherits them, and they are not caused by this change.

## Question card (second pass, same day)

`web/src/components/QuestionCard.tsx` now follows `QuestionCard.dc.html`. Before
answering it shows only the number, passage, stem, options and a ⋯ menu (Save to
vault, Open question page, Report a problem, and **✎ Fix in admin** for staff).
After an answer or a reveal it adds the explanation (the unchanged
`PracticeAnswerPanel`), Atlas links, a meta row (topic, secondary topics, answer
provenance, CA badge, Discuss) and the source footer. The submit, reveal and retry
logic is untouched. `num` is an optional new prop, passed by Bank and by Practice
step mode. `QuestionReport` gained `initialOpen`.

**Kept from the old versions at the owner's request ("salvage anything better"):**
- Card: the **2×2 option grid** and its 2×2/List switch (the design uses one
  column). The disputed-key, source-defect and written-only notes stay *before*
  the answer, because they change how to read the question. The diagram note now
  carries its own PDF link, since the footer is hidden until the answer. Show
  answer, share/WhatsApp/discussion ("More"), the geography map context and the staff Fix link stay.
- Home: per-exam progress (answered · % right) and the next **exam / last date**
  countdown on each "Your exams" card, plus the offline banner.
- Header: the account menu keeps its email/plan/streak summary and the Rewards
  and Plan & billing links.

Not verified: the after-answer state. Answering or revealing through the dev
proxy writes to production (attempts and answer views), so it was not exercised.

## Exam module v2 (landed after the Home commit)

`/exams/:id` now renders `web/src/screens/ExamModule.tsx` for every exam; subject
routes (`/subjects/...`) keep the older `ExamPage`. Config and helpers are in
`web/src/lib/examModule.ts`; styles in `web/src/styles/finna-exam.css`.

- Header: "← All exams", 64px stamp, category eyebrow, relationship line (titles fetched
  from the real collections), Save exam / ★ Saved, Make it my main exam / ● Main exam
  (`saveExamBookmark`, `removeExamBookmark`, `setPrimaryExam`), and the same-syllabus
  suggestion strip (Not now is remembered on the device). The global RouteBackBar is
  hidden on exam landing pages only; paper and mock pages keep it.
- Tabs follow `?view=`; old values (`topics`, `browse`, `progress`) still map to a tab.
- Overview: facts strip, paper cards, CSAT pass-mark bar (filled only from a real
  submitted Paper II mock), related exams with Save, and the syllabus sections as a
  shelf of the Library's `ConceptBook` hardcovers (owner asked to keep the book design).
- Facts: UDC/Assistant from the official 2026 syllabus already quoted in `UdcSubjects.tsx`;
  Prelims from `PrelimsCommandHub.tsx`. Other exams get facts derived from their own
  collection (paper count, years, questions, checked answers); nothing is invented.
- Syllabus: topic checklist from the live study-topic map. Ticks are a device-local
  revision checklist (`finna_revised_topics_v1`), not server progress.
- Past papers: booklet series grouped (`groupSourceBooklets`), year chips, "Include
  Assistant papers" merges the sibling's papers not already in this exam, tagged with their source.
- Practice: reuses the existing `ModuleQuestionBrowser` and its filter rail. That keeps
  the URL filters, facets and answer flow, but not the handoff's new left filter rail or the new QuestionCard.
- Mock tests: section quick mocks (20 Qs, 20 min) and the latest full paper per paper
  number, all through the existing MockRunner; "Your attempts" links to `/results/:id`.
- Right rail: Explore carousel (5s, pauses on hover/focus and hidden tabs, still under
  reduced motion) and a progress card (answered, topics revised, last mock).

Not verified: anything signed in (save/main exam, attempts, progress), because those
need a real session and must not write synthetic data. The mock runner and results
screens are unchanged from the current site.

## Still to build (from the same handoff)

1. Exam module v2 leftovers: **built 10 Dec (second pass)**: `ExamPractice.tsx` rail with
   the new QuestionCard, mock runner/results restyled (see DEVLOG for deviations).
2. Phone navigation: **mobile web done** (see below). The Android-app variant (5-tab
   bottom bar, top app bar) has a design (A1–A7) but no app codebase in this repo.
   The mock runner and results were not restyled: they already follow the design's
   layout, and checking a restyle needs a real started mock (a production write).
3. Profile: **own profile built** (see below); other learners now open `/profile/:user`
   (`LearnerProfile.tsx`), with per-field visibility switches (migration 0156).
4. Community: **built, not deployed** (see below).
5. Finna Garden (`/garden`). It needs per-section mastery, last-practised and due data.

## Mobile-web navigation (W1–W4)

Below 640px the header is the design's slim row: back "‹" (off Home), the 23px
"Finna." logo, search (QuickFind), Community, Inbox (signed in, with badge), avatar
(or Sign in) and ☰. The page title stays as screen-reader text.
`web/src/components/PhoneMenu.tsx` is the ☰ bottom sheet (portal, scrim, grabber,
max 82% height, Escape/scrim/route change close it, focus returns to ☰):
Your exams (tracked, else UDC and MCS Prelims) + All exams; Study (the destinations
the old bottom bar held); Study tools (Atlas, Chronicle, Stats, Exam calendar, Daily
brief); theme and All pages. `BottomBar` is no longer rendered (the file stays because
`scripts/check-v14-surface.cjs` reads it); its body padding rule falls away with it.
Garden is left out of the sheet until it exists. Styles: `web/src/styles/finna-phone.css`.

## Community v3 (rooms, open doubts, study groups) — not deployed

**Owner decision, 10 December 2026.** Asked to "build community", the owner chose
*Full design + backend* over a web-only restyle. That supersedes the FINNAPLAN
Part IX "build no community features" line for this scope, and accepts three
changes it implies: questionless posts, open posting without the 3-day / 50-answer
gate or pre-review, and joinable rooms and private study groups.

- **Migration 0155** (`api/migrations/0155_community_rooms_and_study_groups.sql`):
  `study_groups`, `study_group_members` (one owner, invite code `[A-Z2-9]{8}`), and
  `posts.room_id / group_id / intent`. Room and group threads are `kind='study'`
  rows, so helpful votes, reports, withdrawal and the moderation queue are the
  existing ones. The immutable-anchor trigger is redefined **from 0102** (the
  post-edit version) with the three new columns added. An earlier draft copied
  0100's version and silently dropped post-edit rules; `test_post_edits.py` caught it.
- **API** (`api/app/routers/community_rooms.py`, mounted under `/api/community`):
  `GET /rooms`, `GET|POST /threads`, `GET /threads/{id}`, `POST /threads/{id}/answers`,
  `POST /threads/{id}/accept`, `GET|POST /groups`, `GET /groups/{id}`,
  `POST /groups/{id}/settings`, `POST /groups/join`, `POST /groups/{id}/leave`.
  - Posting: any registered, unsanctioned account. Daily limits and sanctions
    still apply (`posting_guard`). Accounts that are `repeat_flagged` or `pending`
    still wait for approval.
  - Joining a room *is* saving the exam (`user_exam_bookmarks`); no new table.
  - Groups are members-only everywhere: thread list, thread detail, the old
    `/study-posts/{id}` route (via `services/study_posts.visible`) and the public
    feed (`routers/community.py` excludes `group_id`). Members see each other's
    weekly answered count (attempts since IST Monday); this is stated in the panel.
  - Owner leaving archives the group. Limits: 5 owned groups, 30 members.
  - A doubt that attaches a question keeps the existing answer gate: readers who
    have not answered it see the question but not the discussion.
  - Not wired: reply notifications. The other session's uncommitted
    `services/reply_notifications.py` lives only in the main checkout, so
    `routers/study_posts.py`, `discussions.py` and `moderation.py` were not touched.
- **Web** (`web/src/screens/Community.tsx`, `styles/finna-community.css`): three
  columns per `Finna Community.dc.html` (nav · feed · rail), composer (doubt/post,
  paste a `/bank/…` link to attach a question), sort chips, thread view with the
  accepted answer first, Browse rooms, the dark group goal panel with invite code.
  `/community` now shows this screen; the old mixed feed moved to
  `/community/feed`, and old `?compose=`, `?study=`, `?post=` and `?tab=` links
  are forwarded there.
- **Verified:** 6 new tests plus the 134 existing community/discussion/study-post/
  post-edit tests pass on a disposable database (140 passed), run against the main
  checkout's API with these files overlaid, because committed main's API does not
  import (`english_role_source`). Web: list, thread, group panel, rooms, legacy
  redirects and 375 px width checked with in-page fetch stubs; no request was written
  to production. **Not checked:** the signed-in composer and answer form in a
  browser (production has no such endpoints yet), and the migration on a
  production dump clone, which is still required before deploy.

## Profile (own profile) — not deployed

`/profile` now renders `web/src/screens/FinnaProfile.tsx` (`styles/finna-profile.css`),
per `Finna Profile.dc.html`: header band (avatar, name, @handle · main exam · joined,
followers / following / accepted answers), the **You | Public view** switch, and
the tabs Overview · Progress · Mock history · Saved questions · Posts & answers ·
Leaderboard · Settings. `?tab=` and `?as=public` are in the URL; the old
`#mastery` and `#account-tools-title` links map to Progress and Settings.

Built only on existing data, plus one read endpoint (`GET /api/community/answers/mine`,
your room/group answers and your accepted-answer total; tested). Where the design
asks for something the backend does not have, the screen says less, not more:

- **Overview:** My exams (make main / remove, same calls as the exam page),
  Streak & XP from `/rewards/me`, This week from the last 7 IST days of
  `progress.daily_activity`, mocks submitted and answers given. **Finna Garden card
  left out:** the Garden is not built and has no data.
- **Progress:** per-section accuracy from `/me/progress?collection_id=`, plus the
  existing `MasteryMap`. The design's per-section *weak topic* has no source, so
  the lowest-accuracy section is marked "Weakest" instead.
- **Mock history:** `listMocks`; the "Above/Below 66/200" tag shows only for
  Combined Prelims CSAT (Paper II), where that qualifying mark applies.
- **Saved questions:** the vault's saved items, Remove, "Revise all saved →".
- **Posts & answers:** Community v3 threads and answers only. Question-page
  discussions stay in the old feed (linked).
- **Leaderboard:** the existing weekly XP board (`/rewards/leaderboard?contract=2`)
  with your row highlighted and the existing "show me on the board" switch. The
  design's per-room and people-I-follow scopes need new board queries: not built.
- **Settings:** name, public-profile switch (existing `creator_profiles.public`),
  review-digest email, account links, sign out, and the old page's identity,
  referral and account tools. The design's three separate visibility switches
  (exams / posts / progress) need new columns: not built; the screen states that
  progress is never shown to others.
- **Public view** previews your posts and saved exams and warns when the profile is
  private. Other learners' profiles are still the existing `/creators/:id` page;
  the design's `/profile/:user` restyle and Message button are not built.
- The previous `screens/Profile.tsx` is no longer routed but kept, because
  another session has uncommitted work in the main checkout.

**Verified:** every tab, the public view and 375 px width with in-page fetch stubs
for a signed-in account; no request was written to production. Not checked with a
real signed-in session.

## Finna Garden — not deployed

`/garden` (`web/src/screens/Garden.tsx`, `web/src/styles/finna-garden.css`). Sections come from
`GARDEN_EXAMS` in `web/src/lib/examModule.ts`: the practisable sections of UDC and MCS Prelims
(written sections have no subject id). Other exams have no fixed section list, so no garden yet;
`gardenExamFor()` opens Prelims for Prelims, UDC for everything else.

Data (`GET /api/me/garden`, `api/app/services/garden.py`, rule `garden-v2`, nothing stored):

- **Mastery %** = Σ tier weight over the section's topics ÷ number of practisable topics
  (approved classification + scorable question). Weights: exploring .15, practicing .4,
  proficient .75, mastered 1; unstarted topics 0. Tiers are `mastery.tier`, so only
  verified-key answers count. This formula is mine, not the design's. Change the weights in
  one place if the owner wants growth faster or slower.
- **Stage**: seed < 25 ≤ sprout < 50 ≤ growing < 80 ≤ blooming; blooming also needs nothing
  due and not wilting ("revised on time"), else it shows growing.
- **Wilting**: ≥ 7 IST days since the section's last verified answer. Growth is kept.
- **Sections** may group bank subjects (`garden.GROUPS`): `gk-gs` = general-knowledge +
  general-studies; UDC uses `gk-gs-science`, which adds science (the clerical overlay in
  `learning_taxonomy`). Prelims keeps Science as its own plant. One subject per plant.
- **Water**: due question `review_items` counted directly (scorable, approved classification,
  not in a live mock/game). The shared `v_bank_review_items` projection was 11.3 s on
  production data, against 0.7–0.8 s for this query; counts matched it exactly for the test
  learner. A question that also has a word card is skipped, so the count can only undercount. "Water · n" / "Water everything" start a normal Smart
  Review session with `subject_ids`; sessions cap at 20.
- Subjects are shared across exams (UDC and Prelims both use `gk-gs`, `english`,
  `mathematics`), so one plant shows the same growth in both gardens. That matches
  "linked, not copied".

Guests get a create-account card (the endpoint is account-only). Left out: the profile
visibility switch, the exam-rail carousel slide, the phone home chip, and plant illustrations
(the design's bar plants are used, as its README allows).

### Migration 0155 rehearsal (10 Dec 2026)

On the Oracle host, `pg_dump mpsc` → `mpsc_rehearsal_0155` (210 s), then 0155 applied with
`psql -v ON_ERROR_STOP=1`, as `migrate.sh` does. Applies cleanly. The trigger function diff is
only the three new anchor columns; production's body was 0102's. The clone was dropped.

Before deploying, settle how 0155 gets applied: production's ledger has 0152–0154 under
`.sql` names and lacks 0149/0150, so a plain `migrate.sh` would also run those five.
Grants could not be checked on the clone (`--no-privileges`, as `migrate.sh` clones too);
0155 grants `mpsc` on both new tables and the sequence.

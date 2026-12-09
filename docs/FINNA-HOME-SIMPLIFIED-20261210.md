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

1. Exam module v2 leftovers: the handoff's own practice filter rail with the new
   QuestionCard, and the redesigned mock runner and results screens.
2. Phone navigation: **mobile web done** (see below). The Android-app variant (5-tab
   bottom bar, top app bar) has a design (A1–A7) but no app codebase in this repo.
   The mock runner and results were not restyled: they already follow the design's
   layout, and checking a restyle needs a real started mock (a production write).
3. Profile (own/public, leaderboard inside, settings).
4. Community (rooms, doubts, groups). This conflicts with the FINNAPLAN Part IX
   "build no community features" decision and needs backend tables.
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

# Handoff: Finna redesign (simplified home, exam modules, practice, community, profile, garden, mobile + app)

## Overview

Finna (MPSC exam prep, `study.hawayu.in`, repo `finna/web` — Vite + React 18 + TS + Tailwind; Android app via Expo) suffered from decision fatigue: the home page showed ~10 blocks (greeting, welcome hero, XP bar, exam hero, Today card, 3 tabs, resume, current affairs, subject books, vault, quick study) and the header had 2 rows with 6 dropdowns + 8 utilities.

This redesign reduces every surface to **one primary question at a time**:

1. **Home** asks only "which exam?" (search + exams grouped by category).
2. **Exam page** is one module with 5 tabs (Overview · Syllabus · Past papers · Practice · Mock tests).
3. **Question card** shows only the stem and options until the learner answers.
4. Secondary destinations (Atlas, Chronicle, Stats, Garden, community, profile) are reachable but never compete with the primary action.

It also adds: exam-board switching (MPSC / SSC / UPSC / more), save vs. main exam, shared-syllabus handling, a full practice filter, a real community (rooms, doubts, accepted answers, follow, study groups), public/private profiles with leaderboards moved inside Profile, Finna Garden (new concept), and phone (mobile web + Android app) versions.

## About the design files

The files in `designs/` are **design references built in HTML** ("Design Component" `.dc.html` files: markup + a small logic class, rendered by `support.js`). They are prototypes that show the intended look and behaviour. **Do not ship them.** Recreate them in the existing `finna/web` React + Tailwind codebase and the Expo app, using their established patterns: `siteMap.ts` manifest, `Header.tsx`, `BottomBar.tsx`, `finna.css` tokens, and existing API hooks.

To view one, open any `.dc.html` in a browser served from the `designs/` folder; `support.js`, `fonts/` and `images/` must be siblings. Most files expose **Tweaks** props, listed per screen below, to jump to a state.

## Fidelity

**High fidelity.** Colors, type, spacing, radii and interactions are final and come from `finna.css` (`html[data-design="finna"]`, default light theme). Recreate them pixel-for-pixel with the codebase's tokens.

**All data is sample data:** questions, years, counts, people, posts, XP, scores and SSC/UPSC exam lists. The only real data is:
- UDC syllabus and marking (from `UdcSubjects.tsx` / `UdcCommandHub.tsx`)
- Prelims marking and the CSAT 66/200 gate, plus the section question counts 219 / 217 / 217 / 221 / 220 / 211 / 368 / 231 / 203 / 63 / 74 (from `PrelimsCommandHub.tsx`)
- exam categories (from `examPresentation.ts`)

Wire everything to the real API.

---

## Design tokens (from `web/src/styles/finna.css`, light theme)

| Token | Value | Use |
|---|---|---|
| bg-app | `#F3F5FA` | Page background, inputs at rest |
| bg-panel / card | `#FFFFFF` | Cards, header |
| bg-panel-elev / canvas | `#E9EDF9` | Segmented-control track, bar tracks |
| ink / text-primary | `#0E1330` | Text, dark chips, dark panels |
| secondary / muted | `#4A5170` | Secondary text |
| placeholder | `#6B7391` | Disabled board ("More · soon") |
| hairline | `#DDE3F3` | Borders, dividers |
| hairline2 | `#C4CEE7` | Checkbox borders, unchecked switches, inactive dots |
| soft divider | `#EEF1F8` | Inner list dividers |
| primary | `#1F4BE0` | Primary buttons, active tab underline, focus border |
| primary-dark / link | `#1A3FBF` | Links, eyebrows, active text |
| primary-soft / nav-active | `#DCE5FF` | Hover/active nav, selected sidebar rows, tags |
| hover tint | `#F7F9FF` | Row hover, selected option, main-exam card |
| correct | `#0F7A57` / soft `#D5F2E5` | Correct answer, revised tick, pass gate, garden |
| wrong | `#C0301E` / soft `#FBDDD7` | Wrong pick, fail gate, unread badge |
| exams amber | `#B45309` / dark `#92400E` / soft `#FEF3C7` | Streak, "marked for review", doubts, CSAT kicker |
| yellow | `#FFC83D` | Mock Submit, dark-panel accents, XP bar |
| hero muted | `#E0E7FF` | Secondary text on dark `#0E1330` panels |
| garden | leaf `#0F7A57`, light leaf `#7CCBA5`, soil `#EAF6EF`, card border `#BFE3CF`; wilting leaf `#C9A86A`, soil `#F6EBD2`, card bg `#FFFBF0`, border `#E7C98A`; empty leaf `#D6DBE8` |

**Subject / exam stamp palette** (6-slot, from `--subj-*`): `#E0F2FE / #0369A1`, `#DCE5FF / #1A3FBF`, `#FEF3C7 / #92400E`, `#D5F2E5 / #0F7A57`, `#FCE7F3 / #9D174D`, `#F1EAFF / #5B21B6`.

- Exam stamps: UDC teal 0, LDC blue 1, Assistant violet 5, MCS blue 1, ACF green 3, Group B violet / teal, MES / JE / ITI amber 2, Nurse teal 0, MVI rose 4.

**Typography** (self-hosted, `fonts/`):
- **Figtree** 400–900 for all UI.
- **Newsreader** 400–600 for question stems, passages and saved-question text.
- **IBM Plex Mono** 500 for codes, stamps, years, counts, timers and keyboard hints.

Sizes:
- Display 44 / 800 / −0.025em (home h1, result score)
- Page title 34 / 800 / −0.02em (exam, garden); 30 (community, profile)
- Section h2 22 / 700
- Card title 18.5 / 700
- Body 16.5; secondary 15 / 14.5; meta 13 / 12.5
- Eyebrow 11.5 / 700, uppercase, letter-spacing .085em
- Stem 20 / 1.48 (desktop), 18 (phone list), 21 (phone mock)
- Passage 17 / 1.55
- Options 15.5 / 1.35

**Radii:**
- Cards: 20 (large), 18, 16
- Option buttons 13; buttons and inputs 12; segmented track 12–14, inner segments 9
- Chips / pills: 999
- Stamps 8–14
- Phone bottom sheet: 22 (top corners)

**Shadows:**
- Card `0 1px 2px rgba(14,19,48,.05)`
- Hover `0 2px 6px rgba(14,19,48,.08)`
- Menu / dropdown `0 12px 32px -8px rgba(14,19,48,.18)`
- Active segment `0 1px 3px rgba(14,19,48,.12)`

**Spacing:**
- Page gutters 24px.
- Max widths: home 1120, exam / community / profile 1280 (profile body 1120), reader / results 860.
- Gaps: 12 / 14 / 16 / 22 / 28.
- Card padding 20–22.

**Hit targets:** at least 44px on phone; desktop buttons 36–44px.

---

## Global header (desktop) → replaces `components/Header.tsx`

One row, sticky, white, `border-bottom: 1px solid #DDE3F3`. Inner: `max-width 1120/1280; padding 10px 24px; display flex; gap 18px; align-items center`.

From left to right:
1. **Logo:** "Finna" 27 / 800 / −0.035em, with the "." in `#1F4BE0`. Under it, the board tag (Plex Mono 9.5, .12em, uppercase, `#1A3FBF`): "MPSC Study", "SSC Study" or "UPSC Study". It follows the selected board.
2. **Exams ▾:** a button 40px tall, padding 0 14, radius 12, 15 / 700, with a 12px chevron. Hover and open state use `#DCE5FF`. It opens the **Exams mega-panel**:
   - Panel: absolute, top 62px, left/right 24px, max-width 820, radius 20, padding 22, menu shadow, `grid auto-fill minmax(200px,1fr)`, gap 20 / 24.
   - First row (spanning the full grid): board pills, 34px tall, radius 999. Active is `#0E1330` with white text; "More · soon" is disabled.
   - Then one column per category. Each column has an eyebrow heading, then rows made of a stamp (Plex Mono 10.5, min-width 34) and the title (14.5 / 600). Rows hover `#F3F5FA`. Clicking a row opens the exam.
3. **Library ▾** (gap −14px to Exams so they read as a pair): same panel shell, `grid auto-fill minmax(220px,1fr)`. Columns:
   - **Subjects · {board}:** subjects for the current board, then "All subjects & shelves →".
   - **Practice tools:** Question bank, Build a test, Revise.
   - **Guides:** Exam calendar, Atlas, Chronicle, Stats.
   - **Community:** Study materials, Create & contribute.

   Each item is a 14.5 / 700 title plus a 13 / `#4A5170` one-line description. This brings back the per-destination explanation the old mega-menus had (see `FINNA-NAV-REDESIGN-20261122.md`).
4. **Search trigger:** flex 1 1 260px, max-width 440, `margin-right: auto`, height 44, radius 14, border 1.5 `#DDE3F3`, bg `#F3F5FA`. Contains an icon, "Search", and a `Ctrl K` kbd (Plex Mono 11, border, white). `Ctrl/⌘+K` focuses the search.
5. **Community icon:** 42×42, radius 12, a 21px "users" stroke icon. Active (on the community page) uses bg `#DCE5FF` and ink `#1A3FBF`.
6. **Inbox ✉:** 42×42, with an unread badge (16px tall, min-width 16, `#C0301E`, white 10 / 800) at top 5 / right 4.
7. **Avatar:** 38px circle, `#0E1330`, white initials 13 / 800. It links to Profile.
   - On Home, signed in, it opens an account menu: 240 wide, radius 16, items 14.5 / 600. Items: Profile & progress, Saved questions, Mock history, Leaderboard, Study desk, Games, Settings, a divider, then Sign out.
   - Signed out, it is replaced by a **Sign in** button: `#0E1330`, 40px, radius 12.

Behaviour:
- Click or ArrowDown opens a menu; there is no hover-open.
- Escape closes all menus. A pointerdown outside the header closes all menus.
- Opening one menu closes the others.

**Moved out of the header:** Vault and Games (into the avatar menu); Create, Theme and Help (into Settings or the footer); the streak badge (into Home and Profile).

## Phone navigation

- **App:** a bottom tab bar with five tabs: Home · Exams · Library · Community · Profile.
  - Each tab is an icon from `NavIcon` paths, plus a users icon for Community.
  - The active tab has a 56×30 `#DCE5FF` pill behind the icon and ink `#1A3FBF` / 800; inactive tabs are `#4A5170` / 600.
  - Library opens a bottom sheet.
  - Top app bar: a back "‹" (when there's history), the title 21 / 800, search, and the inbox with badge.
- **Mobile web:** no bottom bar. The header row has the logo (23px), search, community, avatar, and ☰.
  - ☰ opens a bottom sheet with an **Exams** group and a **Study tools** group (Atlas, Chronicle, Stats, Exam calendar, Finna Garden).

---

## Screens

### 1. Home: `designs/Finna Home Simplified.dc.html`

Tweaks: `signedIn` (bool), `showSubjects` (bool).

Layout: `main max-width 1120; padding 36 24 80; flex column; gap 28`. Top to bottom:

1. **Continue strip (signed in only).** Card radius 20, padding 16 / 20, flex-wrap.
   - Left: eyebrow "CONTINUE WHERE YOU LEFT OFF", then 16.5 / 700, e.g. "UDC · General English, 2019 paper · question 14".
   - Middle: streak pill "★ 6d streak" (`#FEF3C7` / `#92400E`, 32px tall), then "LV 4" with a 72×6 XP bar (`#1F4BE0` on `#E9EDF9`).
   - Right: primary button "Resume →" (44px, `#1F4BE0`, hover `#1A3FBF`).
2. **Hero** (centered, gap 18, padding-top 28).
   - h1, 44 / 800: signed in "What are you studying today?"; signed out "Prepare for your {BOARD} exam".
   - Subline, 18.5 `#4A5170`, max-width 520: "Choose your exam to open its syllabus, past papers, practice and mock tests."
   - **Board switcher** (role=tablist): track `#E9EDF9`, padding 4, radius 14, gap 4.
     - Tabs: min-height 40, padding 4 / 18, radius 11. Label 15 / 800, sub 11.5 / 600: MPSC "Mizoram", SSC "Central staff", UPSC "Union services", More "State PSCs, banking" (disabled).
     - Active tab: white with the segment shadow, sub in `#1A3FBF`.
     - The choice persists in `localStorage['finna_board_v1']`.
   - **Search:** max-width 640, height 60, radius 18, border 1.5 (`#DDE3F3`, or `#1F4BE0` on focus), shadow `0 2px 6px rgba(14,19,48,.06)`.
     - 22px icon, input 17px, and a round × clear button (28px, `#F3F5FA`) when there's text.
     - Placeholder per board: "Search an exam, e.g. UDC, MES, Staff Nurse" / "…CGL, CHSL, MTS" / "…CSE, NDA, CDS".
     - Live-filters the exam grid by title, short code, category and id.
3. **Your exams (signed in, no query).** Eyebrow in `#1A3FBF`, then the same cards as below but with a 1.5 `#1F4BE0` border and a trailing "→".
4. **Exam groups.** For each category of the board, an eyebrow heading, then a grid `auto-fill minmax(260px,1fr)` with gap 12.
   - Card: padding 16 / 18, radius 16, 1px border, card shadow. Hover: border `#1F4BE0` and the hover shadow.
   - Contents: stamp (Plex Mono 12, min-width 44, padding 8 / 0, radius 10, stamp palette), then title 16.5 / 700. When the exam is tracked, a "✓ Tracking" line (13 / 600 `#1A3FBF`) appears under the title. **Do not repeat the category under the title.**
   - Category order:
     - MPSC: Clerical & Office, Civil Services & Forest, Group B, Engineering & Tech, Medical & Health, Police / Excise & Transport.
     - SSC: Graduate level, 10+2 level, 10th level, Technical.
     - UPSC: Civil Services, Defence, Engineering & Medical.
   - Empty search: "No exam matches "{q}". Search questions and guides instead →".
5. **Today's current affairs (signed in, no query).** A single row card, radius 16: eyebrow in `#9D174D`, a one-line title (ellipsis), "Read →".
6. **Study tools for every exam (MPSC, no query).** Grid `auto-fill minmax(240px,1fr)`, gap 12.
   - Card: padding 10, radius 16. An 84×64 image (radius 10; `images/atlas.webp`, `chronicle.webp`, `stats.webp`), name 16 / 800, line 13.5 `#4A5170`.
   - Atlas "Maps for rivers, peaks, borders and districts"; Chronicle "A timeline of the dates exams keep asking"; Stats "India's ranks and key figures, kept up to date".
7. **"Or study a subject for every exam:"** A centered wrap row above a top hairline. Subject pills: 6 / 12 padding, radius 999, white with a hairline; hover border `#1F4BE0`, ink `#1A3FBF`. The subjects are board-specific:
   - MPSC: English, Mathematics, Reasoning, GK & GS, Mizo, Current affairs
   - SSC: English, Quantitative aptitude, Reasoning, General awareness, Current affairs
   - UPSC: History, Geography, Polity, Economy, Science & tech, Current affairs

### 2. Exam module: `designs/Finna Exam Module v2.dc.html`

Tweaks: `exam` (`udc` | `prelims`), `startScreen`. URL params: `?exam=`, `?screen=`.

One component, driven by a per-exam **config**: stamp, category, facts, papers, sections, papers list, shared papers, siblings, marking per paper, gate, rail order. The superseded `Finna UDC Module` and `Finna MCS Prelims Module` files are the earlier per-exam versions; use v2.

**Exam header** (white band, max-width 1280, padding 22 24 0):
- "← All exams" link.
- Row:
  - **Stamp:** 64px wide, padding 16, radius 14.
  - **Eyebrow:** "MPSC · Clerical & Office".
  - **h1, 34 / 800:** "Upper Division Clerk" or "MCS Combined Prelims".
  - **Relationship line** (14 `#4A5170`): "Same syllabus as **Assistant**" or "Qualify here to sit **MCS Main**". The link scrolls to "Related exams".
  - **Right side:** the save controls (below).
- **Save vs. main exam** (replaces "Track"):
  - "☆ Save exam": primary filled `#1F4BE0` button, 44px. Saved state: "★ Saved", white with a hairline.
  - Saving is a bookmark, so any number of exams can be saved.
  - Exactly one saved exam is the **Main exam**, shown as a badge "● Main exam" (`#DCE5FF` / `#1A3FBF`, 44px tall). Tooltip: "Your main exam sets the defaults for Home, search and practice."
  - A saved exam that isn't main shows a text button "Make it my main exam".
  - Removing the main exam promotes another saved exam; the first save becomes main.
  - **Shared-syllabus suggestion:** right after saving an exam that has a same-syllabus sibling, show an inline strip (bg `#F3F5FA`, radius 14): "Assistant uses the same syllabus and papers. Save it too, so both show on Home?" with buttons [Save Assistant] (primary) and [Not now].
- **Tabs:** Overview · Syllabus · Past papers · Practice · Mock tests. Padding 12 / 16, 15 / 700, 2.5px bottom border (`#1F4BE0` when active); inactive ink `#4A5170`. The strip scrolls horizontally when space is tight.

**Body:** `flex-wrap`, gap 32.
- main: `flex 999 1 500px`.
- **Right rail** `<aside>`: `flex 1 1 280px; max-width 360px; position sticky; top 92px`. Hidden on the Practice tab. When the rail wraps under the content it stays at most 360 wide.

**Right rail contents:**
1. **"Explore Finna" carousel.** Card radius 20, overflow hidden.
   - Slides: a 16:10 image (cover), then kicker (11.5 eyebrow, tone colour), title 18 / 800, line 14 `#4A5170`, "Open {kicker} →".
   - Track uses `transform: translateX(-i*100%)`, transition `.6s cubic-bezier(.22,1,.36,1)`.
   - **Auto-advances every 5 s and pauses on hover.**
   - Dots: active 22×6 `#1F4BE0`, inactive 6×6 `#C4CEE7`, width transition .3s. Plus ‹ › buttons (30px round).
   - Slide order:
     - UDC: Daily brief, Finna Garden, Chronicle, Atlas, Stats, Exam calendar.
     - Prelims: Chronicle, Stats, Atlas, Daily brief, Finna Garden, Exam calendar.
   - Copy:
     - Chronicle: "Dates that keep coming back" / "A timeline of events and important days asked in MPSC papers."
     - Atlas: "See the places behind the questions" / "Maps for rivers, peaks, borders and districts."
     - Daily brief: "Today's current affairs in five minutes"
     - Exam calendar: "Never miss a notification"
     - Stats: "India's ranks, kept up to date" / "Indicators and indices refresh from official sources; the Economic Survey by chapter."
     - Finna Garden: "Watch your sections grow"
2. **"Your {UDC} progress"** card: rows for Practice answered, Topics revised x / N, Last mock.

**Tab: Overview**
- **Continue row** (only once practice has started): "{n} of {N} practice questions answered · {r} right" with a [Keep practising →] button.
- **Facts strip:** grid `auto-fit minmax(200px,1fr)`, cells padding 18 / 22, value 22 / 800 + label 13. It becomes 2×2 at narrow widths.
  - UDC: 2 papers / Paper I and Paper II · 3 hours / for each paper · 400 marks / 350 objective, 50 written · +2 / −⅔ / per MCQ; blanks score 0.
  - Prelims: 2 hours / for each paper · 200 + 200 / marks; only Paper I counts for rank · 66 / 200 / needed in Paper II to qualify · −⅓ / of a question's marks for a wrong answer.
- **Paper cards** (2, `auto-fit minmax(280px,1fr)`): kicker, h3 22 / 800, text, CTA.
  - UDC Paper I "General Knowledge and English": "50 GK and 25 English MCQs, plus written English: précis, essay and comprehension."
  - UDC Paper II "Computer, Arithmetic, Reasoning": "35 computer, 30 arithmetic and 35 reasoning MCQs."
  - Prelims Paper I · General Studies "Decides your rank": "100 questions in 2 hours, 200 marks. Every mark here counts toward the merit list."
  - Prelims Paper II · Aptitude (CSAT) "Pass mark only: 66 of 200": "80 questions in 2 hours. Score 33% to qualify; it does not add to your rank." This card uses an amber kicker and adds a **gate bar**:
    - 10px track; fill is the last CSAT mock percentage (`#0F7A57` at or above 33%, else `#C0301E`); a 2px `#0E1330` marker at 33%.
    - Caption: "Last CSAT mock: 13.33 / 20 (67%) · above the line", or "No CSAT mock yet. The line marks 33%."
    - CTA: "Check with a quick mock →".
- **Related exams** (`id="shared"`): heading plus note ("Linked, not copied: a shared question counts once, wherever you answer it.").
  - Rows: stamp, name 16 / 700, relationship tag, note 13.5, and a ☆ Save / ★ Saved toggle per row.
  - Relationship tags: **Same syllabus** (`#D5F2E5` / `#0F7A57`), **Overlapping subjects** (`#FEF3C7` / `#92400E`), **Group it belongs to** (`#F1EAFF` / `#5B21B6`), **Next stage** (`#DCE5FF` / `#1A3FBF`).
  - UDC siblings:
    - Assistant (same): "Same 2026 combined syllabus and papers. Saving both keeps one study plan."
    - LDC (overlap): "Shares English, GK and arithmetic, but has its own syllabus and marks."
    - Group B Non-Gazetted (umbrella): "UDC is one of its posts. Common English and GK practice lives there too."
  - Prelims siblings: MCS Main (next), UDC (overlap).
- **Sections list** (button rows): grid `60px 1fr minmax(80px,1.2fr) 84px`. Code (Plex Mono 12), name and detail, a bar (value / max) in the section colour, metric ("100 marks" or "219 Qs").
  - Clicking a row opens Practice filtered to that section. Written sections are not clickable.

**Tab: Syllabus**
- Paper I / Paper II segmented control, and "{n} of {N} topics revised".
- One card per section: code, name, detail. Topic rows have a **22px checkbox** (border `#C4CEE7`; when checked, `#0F7A57` fill with a white ✓) and "Practise →" (not shown on Written).
- Checking a topic dims its text to `#4A5170`. The state is the personal revision checklist.

**Tab: Past papers**
- Chips: All / Paper I / Paper II. Active chip `#0E1330` with white text.
- **"Include Assistant papers" toggle chip** (only for exams that have same-syllabus siblings). When on, the chip is `#D5F2E5` with a `#0F7A57` border and checkbox, and shared rows are added with an amber tag "From Assistant 2023 · same syllabus".
- Rows: year (Plex Mono 14), title, detail, [Read & answer] (outline), [Take as mock] (text).
- Prelims titles: "Paper I · General Studies" / "Paper II · Aptitude (CSAT)", with details "100 questions · 2 hours · counts for rank" / "80 questions · 2 hours · qualifying".

**Tab: Practice.** This is the full filter, rebuilt from `screens/Bank.tsx` and `components/FilterRail.tsx`.
- **Toolbar card** (radius 18, padding 14 / 16):
  - Search "Search question text" (42px, matches stem, passage and options).
  - **Type** segmented: All · MCQ · Written. This maps to the existing `pool` / `mode=written`.
  - **Order** segmented: Paper order · Mixed. This maps to `ORDERS`.
  - Row 2: "{n} questions" (14 / 800), then one **active-filter chip** per filter (`#DCE5FF` / `#1A3FBF`, 30px, with "×" to remove), then "Clear all".
- **Layout:** grid `240px 1fr`, gap 24.
- **Filter panel** (sticky top 92, `max-height calc(100vh - 110px)`, scrolls; white, radius 18, padding 16, gap 18). Groups, in order:
  1. **Paper:** segmented control.
  2. **Section:** multi-select checkboxes (18px, radius 5; checked `#1F4BE0` with ✓). Each row shows a **live count** computed with every other filter applied, i.e. a faceted count.
  3. **Topic:** appears once at least one section is picked. Chips "Topic · count", multi-select.
  4. **Your status:** radio (18px ring, 8px dot). Options All / Not answered / Got wrong / Answered, mapping to `STUDY_STATUSES` (`unseen`, `ever_wrong`, `answered`).
  5. **Exam year:** multi-select year chips (Plex Mono). Replaces the From / To inputs.
  6. **Answer key:** checkboxes with helper text, mapped from `SOURCES`:
     - Official key "From the MPSC answer key" (`official`)
     - Verified "Checked by reviewers" (`key`)
     - Suggested "Answer not yet confirmed" (`derived` / `inferred`)
  7. **Asked more than once:** switch (36×22).
- **List:** the title is the paper kicker, or the section name when exactly one section is selected. Progress reads "{a} of {N} answered · {r} right". Then the QuestionCards.
- Empty state: "No questions match these filters." [Clear filters]. For Written: "Written questions for this exam are in Paper I Written English; none are in this practice set yet."
- Changing the paper clears sections and topics. Clicking a section anywhere else pre-sets `secs=[id]`.

**Tab: Mock tests**
- Intro:
  - UDC: "Timed and scored like the real exam: +2 for a right answer, −⅔ for a wrong one, 0 for a blank."
  - Prelims: "Timed and scored like the real exam: a wrong answer loses a third of the question's marks; blanks score 0. Paper II also shows whether you clear the 66/200 pass mark."
- Cards: Paper I quick mock, Paper II / CSAT quick mock ("· shows pass or fail"), Full Paper I, Full Paper II.
  - UDC full papers: 75 MCQs · 3 hours · written part not scored; 100 MCQs · 3 hours.
  - Prelims full papers: 100 questions · 2 hours; 80 questions · 2 hours.
- "Your attempts" row after a mock: title, score, "Review →".

**Paper reader** (`screen=paper`; max-width 860):
- "← UDC past papers".
- Eyebrow "{exam or From …} · {year}", h1 paper title.
- [Original PDF ↗] (outline) and [Take as timed mock] (primary).
- A sticky progress bar (6px, `#1F4BE0`) with "x / N answered · r right".
- QuestionCards in paper order.

**Mock runner** (`screen=mock`; the global header is hidden):
- **Dark bar** `#0E1330`: "Finna." with a `#FFC83D` dot, the title (e.g. "UDC Paper I quick mock · 10 questions"), a countdown timer (Plex Mono 18 on `rgba(255,255,255,.1)`, `mm:ss`, starting at 10:00), and [Submit] (`#FFC83D` / `#0E1330`, 800).
- **Body:** grid `1fr 260px`.
  - Left: QuestionCards in mode=`mock`. Answers stay changeable; nothing is revealed; "⚑ Mark for review" toggle (amber when on); "Clear answer".
  - Right: a sticky **palette**, a 5-column grid of 38px buttons:
    - answered: `#1F4BE0` with white text
    - marked: `#FEF3C7` with a `#B45309` border
    - blank: white
    - Clicking a number smooth-scrolls to that question (offset 90).
  - Legend with counts, then [Submit mock].

**Results** (`screen=results`):
- "← UDC mocks".
- Score card: eyebrow "{mock title} · result", score 44 / 800 "pts / max", [Retake]. Stats in 4 columns: Right `#0F7A57`, Wrong `#C0301E`, Blank, Time taken `mm:ss`.
- **CSAT gate banner** (Paper II mocks for exams with a gate):
  - Pass: "✓ Qualified" (`#D5F2E5` background, `#0F7A57` border).
  - Fail: "✕ Below the line" (`#FBDDD7` background, `#C0301E` border).
  - Text: "{pct}% against the 33% needed. In the real paper that is {pct×200} of 200; you need 66."
- Per-section table: name, a bar in `#0F7A57`, "r / n".
- "Review answers" with filter chips All / Wrong / Blank, then QuestionCards in mode=`review`.

**Scoring:**
- UDC: 2 marks per question, −⅔ for a wrong answer.
- Prelims: GS 2 / −⅔; CSAT 2.5 / −⅚ (one third of the question's marks).
- A blank scores 0. Score = right×m − wrong×m/3, rounded to 2 decimals.
- Gate passes at score / max ≥ 0.33.

### 3. Question card: `designs/QuestionCard.dc.html` → replaces `components/QuestionCard.tsx`

Props: `q`, `num`, `mode` (`practice` | `mock` | `review`), `picked`, `onPick`, `marked`, `onMark`.

The `q` object has: `stem`, `options[]`, `answer`, `explain`, `topic`, `source`, `asked`, `key` (`official` | `verified` | `suggested`), optional `passage`.

- **Card:** white, border 1px `#DDE3F3`, radius 18, padding 22 / 24, gap 16, card shadow.
- **Before answering, show ONLY:**
  - the number (Plex Mono 12 `#4A5170`, min-width 26)
  - an optional **passage** box (`#F3F5FA`, radius 12, padding 14 / 16, Newsreader 17 / 1.55)
  - the stem (Newsreader 20 / 1.48, `text-wrap: pretty`)
  - a **⋯ overflow** button (36px, radius 10). Its menu, 200 wide: Save to vault / ✓ Saved to vault; Open question page; Report a problem.

  This removes the current pre-answer chip bar (MCQ badge, topic, secondary taxonomy, year, provenance, CA badge, "Asked N×", vault, Open, Report).
- **Options:** indented 40px. Each is min-height 50, padding 10 / 16, radius 13, border 1.5. A letter box (28px, radius 8, Plex Mono 12), the text (15.5), and an optional state word as a pill (Plex Mono 11, white on the state colour).
  - Neutral: white / `#DDE3F3`, letter `#F3F5FA` / `#4A5170`. Hover border `#1F4BE0`.
  - Selected (mock): `#F7F9FF` / `#1F4BE0`, letter `#1F4BE0` / white.
  - Revealed correct: `#D5F2E5` / `#0F7A57`, letter `#0F7A57`. Word "Correct" if this was the pick, otherwise "Answer". Use "Suggested answer" if the key isn't trusted, per the existing `answerStatus`.
  - Revealed wrong pick: `#FBDDD7` / `#C0301E`, word "Your pick".
  - Revealed others: ink `#4A5170`. Cursor is default when locked.
- **Feedback is instant on tap** in practice mode, and the card then locks.
- **After answering** (separated by a hairline):
  1. The explanation (15 / 1.55).
  2. Optional Atlas link "View on Atlas · {title}" (12.5 / 600 `#155E75`, underlined), using the existing `AtlasQuestionLinks`.
  3. A meta row: topic tag (`#DCE5FF` / `#1A3FBF`), key label (✓ Official key or ✓ Verified answer in `#0F7A57`; Suggested answer in `#92400E`), then "Discuss" on the right, which opens the community thread.
  4. **Source footer**, the existing `sq-ref-bar` pattern: dashed top border; a "SOURCE" kicker pill (Plex Mono 10 / 800, `#E9EDF9`); the paper label (12.5 / 600); a "PDF ↗" pill; "All {N} appearances ↗" (only if asked > 1). On the right, the existing guide pill `sq-guide-pill` with tone, e.g. "📖 Indian & Mizoram History Guide →" (terracotta) or "📖 Polity Guide →" (cobalt). Use `resolveQuestionGuide`.
- **Mode mock:** "⚑ Mark for review" pill (marked: `#FEF3C7`, border `#B45309`, ink `#92400E`) and "Clear answer". No reveal.
- **Mode review:** always revealed, not clickable.
- **Template note:** build strings like `'All ' + n + ' appearances ↗'` in code. Don't interpolate numbers between words in JSX with stray whitespace.

### 4. Community: `designs/Finna Community.dc.html` → new `/community` (replaces the leaderboard-centric community)

Three columns, `flex-wrap`, gap 28, max-width 1280.
- **Left nav** (220, sticky):
  - Following; Doubts (shows "{n} open"); Your posts & answers. The selected row is `#DCE5FF` / `#1A3FBF`.
  - **YOUR EXAM ROOMS:** stamp + name (UDC & Assistant 2026, MCS Prelims 2026, …), then "+ Browse rooms".
  - **STUDY GROUPS:** 3 overlapping 20px avatars + name, then "+ New study group".
- **Main:**
  - Kicker + h1 (Community / Following, Exam room / {name}, Study group / {name}).
  - **Composer** card:
    - Kind chips: [Ask a doubt] [Share something].
    - "Posting to {room}" on the right.
    - Textarea (`#F3F5FA`, radius 12). Placeholder: "What are you stuck on? Paste the question or describe it." / "Share a tip, a routine or a resource."
    - "Tip: paste a question link to attach it."
    - Primary [Ask] / [Post], disabled (`#C4CEE7`) when empty. **Open posting:** posts appear instantly with no review step.
  - **Sort chips:** Newest · Most helpful · Unanswered.
  - **Post card** (radius 18, padding 18 / 20):
    - 36px avatar, author (links to their profile), "room · time", kind tag (Doubt `#FEF3C7` / `#92400E`; Post `#E9EDF9`).
    - Title 17 / 700, body 15.
    - Optional **attached question** (`#F3F5FA` box: "Q", stem in Newsreader 16.5, source, "Open →").
    - Actions: [▲ Helpful · n] (toggle; on = `#DCE5FF` / `#1F4BE0`), [n answers], "✓ Answered" (`#0F7A57`) when a doubt has an accepted answer, Save, Report.
  - **Thread view:** "← Back"; the post (author with [+ Follow] / [Following]); "{n} answers".
    - Answers sorted **accepted first**. The accepted answer has a 1.5 `#0F7A57` border and a "✓ Accepted answer" tag.
    - Each answer has a ▲ helpful toggle. The author of a doubt sees "✓ Accept answer" / "Unaccept" (single accepted answer).
    - Answer composer placeholder: "Write an answer. Explain the reasoning, not only the option."
  - **Browse rooms:** grid of room cards with [Join room] / [✓ Joined].
  - **Study group view:** above the composer, a dark panel `#0E1330`:
    - "THIS WEEK'S GROUP GOAL" (`#FFC83D`), "Private · 4 members".
    - "310 / 300 questions answered together" (30 / 800) and an 8px bar in `#FFC83D`.
    - Member grid: 28px avatar, name, "{n} this week". Each links to the member's profile.
    - "Next session: Sunday 7 pm · UDC Paper II quick mock, together" with [Join the mock] (`#FFC83D`).
    - Group posts never appear in Following.
- **Right rail** (max 320, sticky):
  - Room info: stamp, name, about, "Go to the exam page →".
  - **Unanswered doubts** (3).
  - **People helping in your rooms** with Follow toggles.

**Rooms vs. groups:** rooms are large, open and per exam. Groups are small, private and goal-based.

### 5. Profile: `designs/Finna Profile.dc.html` → `/profile`, `/profile/:user`

Tweaks: `user` (`me`, `zt`, `vh`, `lr`, `lm`, `rt`), `viewAs` (`me` | `public`). URL `?user=`.

- **Header band** (white):
  - 84px avatar, name 30 / 800, line (@handle · exam · place), optional bio.
  - Counts: followers · following · accepted answers.
  - **Own profile:** "You | Public view" segmented control, with the note "Only you can see these tabs." / "This is what other learners see."
  - **Someone else's profile:** [+ Follow] (primary) / [Following], [Message], [⋯]. Following adds 1 to the follower count.
- **Own tabs:**
  - **Overview** (grid `auto-fit minmax(300px,1fr)`):
    - **My exams:** saved list. The main exam has a `#1F4BE0` border and "● Main exam"; the others show "Make main" and ×. Note: "Your main exam sets the defaults for Home, search and practice."
    - **Streak & XP:** dark card with "6 day streak", "LV 4 Steady learner", a `#FFC83D` XP bar "1,240 / 2,000 XP to level 5", 7 day cells, and "Leaderboard →".
    - **This week:** questions answered, accuracy, mocks, answers given.
    - **Finna Garden card:** `#EAF6EF` / `#BFE3CF`, a mini plant bar, "3 blooming · 1 wilting", "Simple Arithmetic needs water. Open garden →".
  - **Progress:** exam chips. A table with columns Section | Accuracy (bar + %) | Answered | Weak topic (in `#C0301E`).
  - **Mock history:** date, title, detail, score, CSAT tag "✓ Above 66/200" / "✕ Below 66/200", "Review →".
  - **Saved questions:** "Questions you saved to your vault. They also come back in Revise." + "Revise all saved →". Rows show the stem in Newsreader 17 with meta, and Remove.
  - **Posts & answers:** chips All / Posts & doubts / Answers. Cards show a kind tag, room, time, "✓ Accepted", title, body, "▲ n helpful".
  - **Leaderboard** (moved here from community):
    - Scopes: UDC room / MCS Prelims room / People I follow. Caption: "XP this week · resets Monday".
    - Rows: rank (top 3 in `#B45309`), avatar, name, XP. Your own row is highlighted `#F7F9FF` with "(you)".
  - **Settings:**
    - **Public profile:** switches "Show my exams", "Show my posts & answers", "Show my progress" (default off).
    - **Notifications:** "Email me when my doubt is answered", "Weekly study summary".
    - **Account:** Email, Password, Plan (link rows), Dark theme. Then a "Sign out" link in `#C0301E`.
    - Switch: 44×26 (on `#1F4BE0`, off `#C4CEE7`).
- **Public / others' tabs:** Posts & answers · Exams (rows link to the room) · Study groups (public, or shared with you). Add Progress only if they opted in.

### 6. Finna Garden: `designs/Finna Garden.dc.html` (NEW concept, not yet in the codebase) → `/garden`

- **Idea:** each section of an exam is a plant. Correct answers raise mastery, which grows the plant. Answering **due** revision questions "waters" it. **7 days with no practice in that section means it wilts.** Growth is kept; watering revives it.
- **Stages:** Seed < 25%; Sprout ≥ 25%; Growing ≥ 50%; Blooming ≥ 80% and revised on time.
- **Header:**
  - Eyebrow "FINNA GARDEN · UDC" (`#0F7A57`).
  - h1 "Each section is a plant. Practice grows it."
  - Explainer: "Right answers help a plant grow. Revising questions that are due waters it. A section you leave for 7 days starts to wilt."
  - Exam segmented control (UDC / MCS Prelims).
- **Plots grid** (`auto-fill minmax(210px,1fr)`):
  - Card radius 20, border 1.5.
  - A 120px "soil" box with 4 leaf bars, each 14px wide with radius `99 99 4 4`:
    - Grown bars have heights 26 / 46 / 70 / 92; the current stage's bar is dark `#0F7A57`, earlier ones light `#7CCBA5`, ungrown ones 8px `#D6DBE8`.
    - Wilting scales heights × 0.7 and turns them `#C9A86A`, with soil `#F6EBD2` and the card `#FFFBF0` / `#E7C98A`.
    - Height and colour transition over .5s.
  - Stage label in the top-left (Plex Mono 11).
  - Section name 16 / 800.
  - Note: "Not practised for 9 days" (amber), "{n} questions due for revision", or "Watered · nothing due" (green).
  - Mastery bar.
  - Button "Water · n questions" (`#0F7A57`) or "Practise to grow" (outline). It launches revision of that section's due questions.
- **Side panel:**
  - **Today:** "{N} questions need water", a list per section, [Water everything · ~{N×0.75} min].
  - **How plants grow:** the rules list.
  - **Show garden on my profile** switch: "Others see plant stages only, not scores."
- **Where it lives:** the Profile → Overview card (main entry), the exam rail carousel slide, the phone home chip "Garden · 1 wilting", and the ☰ / Library → Study tools sheet.
- **Data needed:**
  - per user × exam × section: mastery %
  - last practised date
  - due-for-revision count (reuse the Revise queue / spaced-repetition data)
- **Art:** the bar plants are placeholders. Commission plant illustrations for 4 stages + a wilted variant and drop them into the same box.

### 7. Phones: `designs/Finna Mobile & App.dc.html` + `designs/FinnaPhone.dc.html`

`FinnaPhone` props: `variant` (`app` | `web`) and `start` (`home`, `exam`, `exam:practice`, `exam:filters`, `mock`, `results`, `community`, `profile`, `garden`). The canvas shows **A1–A7 (Android app)** and **W1–W4 (mobile web)** inside `android-frame.jsx` (412×892). Every phone is fully interactive.

- **All phones:** scrollbars are hidden (`::-webkit-scrollbar{display:none}`, `scrollbar-width:none`). Horizontal rows use `overflow-x:auto; overflow-y:hidden; flex-shrink:0`.
- **Home:**
  - Continue card [Resume].
  - Chips row: "★ 6-day streak", "LV 4 · 62%", "Garden · 1 wilting" (green).
  - h1 26 / 800 "What are you studying today?".
  - 52px search, board chips that scroll sideways.
  - Your exams (14px-radius cards).
  - **Categories as an accordion:** 52px rows with label, count and a rotating "›" (.2s); they expand to exam rows of 48px.
  - Study tools carousel (230px cards with 110px images, scroll-snap).
- **Exam:**
  - Header: 52px stamp, title 22 / 800, Save button + "● Main exam", "Same syllabus as Assistant".
  - Tabs that scroll sideways.
  - Overview: 2×2 facts, paper cards (tap → Practice with that paper), related exams, and the "Explore Finna" carousel (260px cards, scroll-snap), which is the phone version of the side rail.
  - Syllabus: accordion per section with 44px topic checkbox rows.
  - Papers: 60px rows.
  - **Practice:**
    - A sticky bar with a search box and a [Filters · n] button (tinted when active), plus a count and removable chips.
    - **Filter bottom sheet:** scrim `rgba(14,19,48,.45)`, sheet radius 22 top, grabber 40×4, max-height 82%.
    - Sheet groups: Paper (Both / I / II), Section, Your status, Exam year. All chips are 40px tall. "Clear all"; footer button "Show {n} questions" (50px).
    - Question cards with a 16px radius, Newsreader 18 stems, 48px options.
  - Mocks: list with [Start].
- **Mock (phone): one question per screen.**
  - Dark bar: title, timer, [Submit].
  - Progress segments: current `#0E1330`, answered `#1F4BE0`, marked `#FFC83D`, else `#DDE3F3`.
  - "Question x of N", stem in Newsreader 21, 54px options, mark toggle.
  - **Bottom bar:** [‹ Prev] [x / N answered → opens palette sheet] [Next ›].
  - Palette sheet: 5-column grid of 48px buttons. The current one has a `#0E1330` border.
- **Results:**
  - Dark score card: score 40 / 800; Right `#7CCBA5`, Wrong `#FF8674`, Blank.
  - [Retake] and [Practise mistakes]. The latter opens Practice with status=wrong.
  - Review list: 4px left edge in the state colour, the state word, the stem, "Answer: …".
- **Community:**
  - Room chips: Following / Doubts / UDC 2026 / MCS 2026 / My study group. The group shows the dark goal panel.
  - Post cards (tap to open the thread).
  - Thread: accepted answer first. The answer composer is pinned to the bottom (44px input + [Post]).
- **Profile:** header with 64px avatar, name and counts. Tabs: Overview (streak card, garden card, my exams), Progress (bars), Leaderboard.
- **Garden:** 2-column plots with 80px soil boxes and "Water · n" buttons.
- **App vs. web:**
  - The app has the top app bar with back, title, search and inbox, plus the bottom tab bar. Library opens a sheet with Subjects & shelves, Question bank, Revise, and Study tools.
  - Web has a URL bar (shown in the frame only) and the slim header with ☰. The ☰ sheet holds Exams (UDC, MCS Prelims, All exams) and Study tools.

---

## Interactions & behaviour summary

- **Board:** a global state used by Home, the Exams panel, the Library subjects and the brand tag. Persisted in `localStorage['finna_board_v1']`. Selecting a board clears the search and returns to Home.
- **Saved exams / main exam:**
  - Saved = the bookmark set; main = exactly one (or none if nothing is saved). The first save becomes main; removing main promotes another.
  - Main drives defaults. Saved exams appear in Home's "Your exams" and Profile.
  - Server: reuse `saveExamBookmark` / `removeExamBookmark` / `setPrimaryExam`.
- **Shared syllabus:** a relationship table between exams with types `same`, `overlap`, `umbrella`, `next`.
  - A `same` sibling triggers the save suggestion and the "Include {sibling} papers" toggle.
  - Papers are **linked, not copied** (`collection_papers`; see `EXAM-MODULE-GUIDELINES.md`).
  - Group B is an umbrella: UDC / LDC / Assistant keep their own pages, and Group B links to them.
- **Practice filters:** all are client-visible URL params (extend the existing `Bank.tsx` params: `q`, `pool` / `mode`, `order`, `secs`, `topics`, `status`, `years`, `keys`, `repeat`). Counts are faceted, using `/api/questions/facets`.
- **Answer reveal:** instant in practice, the paper reader and subject browse; hidden until submit in mocks; always shown in review.
- **Mock timer:** counts down from the paper duration and auto-submits at 0 (prototype uses 10:00). Marking state is kept per question.
- **Carousel:** 5s auto-advance, pause on hover, dots and arrows. Respect `prefers-reduced-motion` (no auto-advance).
- **Menus:** click to open, Escape and outside-click to close, focus returns to the trigger.
- **Responsive:** the right rail wraps below the content and is capped at 360px. The facts strip becomes 2×2. Under ~760px, switch to the phone layouts.
- **Transitions:** tab underline is instant; carousel `.6s cubic-bezier(.22,1,.36,1)`; dots `.3s`; garden leaves `.5s`; accordion chevron `.2s`.

## State (per surface)

- **Home:** `board`, `query`, `signedIn`, `menuOpen`, `libOpen`, `avatarOpen`, `trackedExamIds`.
- **Exam module:**
  - `exam`, `screen`
  - `saved{}`, `main`, `suggest`
  - `paperP`
  - practice filter `pf {q, pool, order, secs[], topics[], status, years[], keys[], repeat}`
  - `ans{ns:qid → index}` with namespaces `practice`, `paper`, `subject`, `mock`
  - `revised{exam:section:topic}`
  - `includeShared`, `paperKey`
  - mock: `mockKind`, `mockStart`, `mockEnd`, `marked{}`, `reviewF`, `gateLast`, `lastScore`
  - carousel: `railIdx`, `railHold`
- **Community:** `view` (`following` | `doubts` | `mine` | `room` | `browse`), `room`, `thread`, `posts[]` (with `liked`, `saved`, `replies[]` carrying `accepted` and `liked`), `joined{}`, `follow{}`, `kind`, `draft`, `reply`, `sort`.
- **Profile:** `user`, `as`, `tab`, `saved{}`, `main`, `progEx`, `savedQs`, `postF`, `boardScope`, `settings{publicExams, publicPosts, publicProgress, emailAnswers, emailDigest, darkTheme}`, `followingU{}`.
- **Garden:** `exam`, `watered{}`, `share`.

**New backend needs:**
- community: rooms, groups, posts, answers, accepted-answer, helpful votes, follows, group goals and sessions
- profile visibility flags
- the garden per-section mastery / last-practised / due counts
- the exam relationship table
- question `key` trust level (already exists as `answer_source`)

## Assets

- `designs/fonts/`: Figtree (variable), Newsreader (variable), IBM Plex Mono 500. Copied from `web/public/fonts/`.
- `designs/images/`: `atlas.webp`, `calendar.webp`, `chronicle.webp`, `games.webp`, `guides.webp`, `stats.webp`. Copied from `web/public/images/discover/`.
- **Icons:** stroke paths from `components/NavIcon.tsx` (home, exam, library, profile, search, more). The **community "users" icon is new**: path `M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75`. Add it to `NavIcon`.
- The inbox ✉ and theme glyphs follow the current `Header.tsx`.
- Garden plant art is a placeholder (bars). It needs illustrations.

## Files

| File | What it is | Replaces / maps to |
|---|---|---|
| `designs/Finna Home Simplified.dc.html` | Home + global header, Exams and Library panels, board switcher | `screens/StudyHome.tsx`, `components/Header.tsx`, `lib/siteMap.ts` menus |
| `designs/Finna Exam Module v2.dc.html` | Exam module (UDC + Prelims config), practice filter, paper reader, mock runner, results, subject browse, right rail | `ExamSubRoute`, `ExamOverview.tsx`, `flagship/UdcCommandHub.tsx`, `flagship/PrelimsCommandHub.tsx`, `screens/Bank.tsx`, `FilterRail.tsx`, `MockRunner`, `Results` |
| `designs/QuestionCard.dc.html` | Question card (practice / mock / review) | `components/QuestionCard.tsx` |
| `designs/Finna Community.dc.html` | Community: rooms, doubts, threads, study groups | `CommunityRoute` (`/community/:sub?`) |
| `designs/Finna Profile.dc.html` | Own and others' profiles, leaderboard, settings | `ProfileRoute`, `/creators/:id`, `/board` |
| `designs/Finna Garden.dc.html` | Finna Garden (new) | new `/garden` |
| `designs/Finna Mobile & App.dc.html` | Canvas of all phone screens | `BottomBar.tsx`, phone header, Expo app |
| `designs/FinnaPhone.dc.html` | Interactive phone app/web component used by the canvas | — |
| `designs/android-frame.jsx` | Device bezel for the canvas only | — |
| `designs/support.js` | Runtime for viewing `.dc.html` files only; do not port | — |
| `designs/superseded/*` | Earlier per-exam module versions, for reference only | — |

### Screenshots (`screenshots/`)

| File | State |
|---|---|
| `01-01-home.png` | Home, signed out (MPSC) |
| `02-01-home.png` | Home, signed in (Continue strip, Your exams, current affairs) |
| `03-01-home.png` | Exams ▾ panel open |
| `04-01-home.png` | Library ▾ panel open |
| `01-exam.png` | UDC exam: Overview with right rail |
| `02-exam.png` | Syllabus tab |
| `03-exam.png` | Past papers with "Include Assistant papers" on |
| `04-exam.png` | Practice tab with the full filter panel |
| `05-exam.png` | Mock tests tab |
| `06-exam.png` | Mock runner (timer, palette) |
| `07-exam.png` | Results |
| `01-community.png` | Community: Following feed + composer |
| `02-community.png` | Thread with accepted answer |
| `03-community.png` | Study group with goal panel |
| `04-community.png` | Browse exam rooms |
| `01-profile.png` … `05-profile.png` | Own profile: Overview, Progress, Mock history, Leaderboard, Settings |
| `06-profile.png` | Own profile in Public view |
| `garden.png` | Finna Garden |
| `01-phone.png` … `04-phone.png` | Phones at 55% zoom: A1–A3, A4–A6, A7, and the W1–W4 mobile web row |
| `01-phones.png`, `02-phones.png` | Phone canvas, top and bottom |

The HTML files remain the source of truth. Screenshots are taken at the preview width (about 909px), so desktop layouts appear in their narrower wrapped state.

### Open items for the team

1. Wire SSC / UPSC exam lists from real collections. A `board` field is needed on exams.
2. Exam relationship data (same / overlap / umbrella / next) for every exam.
3. Garden: decide on the mastery formula and the due-question source.
4. Stats page itself (`FINNA-STATS-DESIGN.md`) is placed, not designed here. Entry points: Library → Guides, the rail slide, and the Home tools row.
5. Search should also surface Atlas / Chronicle / Stats entries (e.g. "Godavari" → Atlas).

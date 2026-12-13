# Handoff: Finna Admin Control Centre

## Overview
A redesign of Finna's admin (`/admin/bank?tab=…`, 40 tools in 4 groups) into one control centre for a single owner. It is organised into 9 task-based sections: Today, Questions, Modules & exams, Content, Community, Events, People & billing, Insights and System.

Goals:
- Edit → save → move on, with no self-approval queues.
- Impact previews for consequential changes (answers, scoring, visibility, money).
- Revision history and undo everywhere.
- A data model that supports future exams, general questions and personal banks without a redesign.

## About the design files
The files in this bundle are **design references created in HTML**: prototypes showing the intended look and behaviour, not production code to copy. Recreate them in the existing Finna web codebase (React 18 + TypeScript + Vite + Tailwind, `src/`), using its patterns:
- `reviewRequest` for API calls
- Tailwind tokens from `tailwind.config.js` and `src/styles/index.css`
- `finna-admin.css`
- `ui.tsx` primitives

The new admin replaces `src/screens/BankAdmin.tsx`, `src/components/AdminNavigation.tsx` and `src/lib/adminNavigation.ts` as the shell. It mounts at `/admin/*` (route `/admin/:section` already exists in `App.tsx`).

Open the `.dc.html` files directly in a browser (`support.js` must sit beside them).

## Files
| File | What it is |
|---|---|
| `Finna Admin.dc.html` | Clickable prototype of the full shell and core journeys. The template is HTML with `{{ }}` holes; the logic class at the bottom holds all sample data (`static QS`, `MODS`, `CE`, `REPS`, `EVS`, `METRICS`, `DOMAINS`, `ENT`, `JOBS`, `AUDIT`, `PH`) and behaviour. |
| `Finna Admin Blueprint.dc.html` | **The product and engineering spec.** Contents: feature inventory (65 rows), coverage matrix, sitemap and legacy redirects, vocabulary, before/after flows with interaction counts, question/bank dimensions, module model, content types, moderation rules, event spec, payment rules, analytics catalogue, architecture, entity constraints and indexes, component and state rules, new features, API changes, 6-phase migration, 21-item backlog, acceptance criteria, gap review. **Read this first.** |
| `fonts/` | Figtree (variable), Newsreader (variable), IBM Plex Mono 400/500, copied from `public/fonts`. |
| `support.js` | Runtime needed only to open the prototypes. Not for production. |

## Fidelity
**High-fidelity** for the shell, Questions workspace, Modules, Content, Community, Events, People, Insights and System › Data model / Add an exam / Jobs / Audit. Use the exact colours, type and spacing below.

Sub-tabs marked "Not built in this prototype" are specified in prose only. Each lists the legacy tabs it replaces.

All records are **sample data**. The only real figure is 81,627 canonical questions (4 Nov 2026 docs).

## Global layout
- Root: `display:flex; height:100vh; overflow:hidden`.
- **Sidebar**: 228px.
  - Background `#1D1B18`, text `#E9E1D2`, borders `#3A3631`.
  - Wordmark "Finna" in Newsreader 22/600 `#F5F0E6` with a gold `#FFC83D` "."; label "CONTROL CENTRE" in Plex Mono 10px, letter-spacing .1em, `#A89F8E`.
  - Search button: 36px, border `#3A3631`, background `#141210`, radius 8, ⌘K hint.
  - Nav items: min-height 38, radius 8, 14px.
    - Active: weight 800, background `#2C2925`, text `#FFFDF9`, 3×16 gold bar on the left.
    - Inactive: weight 500, `#CFC6B5`.
    - Count pill: Plex Mono 10.5, background `#3A3631`, only where work waits.
  - "Pinned views" list, then the owner footer.
- **Header**: background `#FFFDF9`, bottom border `#E2D9C5`.
  - Row 52px: title 15/800, crumb in Plex Mono 11 `#6B6356`, "+ New" button (32px, ink `#1C1915`, paper text, radius 8, 13/700).
  - Sub-tabs: 13px; active weight 800 with a 2px ink underline (`box-shadow: inset 0 -2px 0`).
- **Main**: scrolls, canvas `#F5F0E6`.

## Screens

### Today
- Container: max-width 1280, padding 24/28.
- Heading: H1 Newsreader 32/500.
- Left column (flex 2, basis 560): **Work inbox** in 4 groups.
  - Groups: "Affects learners now" (dot `#C43C29`), "Due soon" (`#B86B00`), "Queues" (`#2557D6`), "Background" (`#6B6356`).
  - Group card: `#FFFDF9`, 1px `#E2D9C5`, radius 12. Group header on `#FBF7EE`.
  - Each row: kind pill (Plex Mono 10, uppercase, tinted), title 14/600, meta 12.5 `#4A443A`, and an action button (border `#D5CAB3`, radius 8, 12.5/700) that deep-links to the record.
- Right column (basis 300): Continue where you left off, System health (dot + label + mono value), shortcut hint card (dashed border).

### Questions › All questions
Three panes:
1. **Views rail**: 200px, `#FBF7EE`. Shown when the viewport is ≥ 1280px; below that it becomes a `<select>` at the top of the list.
   - Views: All, Recently edited, Awaiting classification, Intentionally unclassified, Reported, Answer conflicts, Missing answer, Missing explanation, Unpublished, Possible duplicates. Each shows a count.
   - Then "Browse by": Exam, Paper, Module, Subject, Bank.
2. **List**: flex 1 1 340, min-width 260, `#FFFDF9`.
   - Search: 34px, `#F5F0E6`, matches text, options, ID, source and paper. The `/` key focuses it.
   - Filters toggle opens a grid of selects: Subject, Status, Bank, Exam, Year, Type, Language, Source.
   - Active filters show as removable chips (`#E4ECFF` / `#1A3FA3`).
   - Count line: "N questions in this view".
   - Rows: checkbox 16px; stem in Newsreader 15.5 clamped to 2 lines; meta line in Plex Mono 11 (`ID · source`); at most one issue marker ("● text" in the tone colour); "Unsaved" marker.
   - Selected row: background `#F1EADB` with a 3px ink inset bar.
   - When anything is selected, an ink bulk bar replaces the header: "N selected", Edit tags (gold button), Add to module, Change status, Clear.
3. **Editor**: flex 1.4 1 460, min-width 400, `#F5F0E6`.
   - Header: ID (mono, no wrap), status pill, bank, "i of N", ‹ › buttons.
   - Tabs: Edit / Learner preview / History, plus a "Show source" toggle. The source pane is 280px; it only appears when the viewport is ≥ 1180px.
   - Edit tab:
     - Question textarea (Newsreader 17).
     - Options: a 30px letter circle sets the answer (green `#248046` when selected), an inline input, and a note column ("Printed key" in red when it differs from the answer).
     - **Answer evidence** block: official key / learners scored on / basis.
     - **Impact panel**, shown only when the answer changes: 1.5px border `#B86B00`, background `#FFF8EA`. Lists attempts kept as scored, modules auto-updated, reports that will close, and the live event with a choice "Leave event as scored" / "Rescore event". Optional note.
     - Explanation textarea.
     - Classification segmented control: Classified / Classify later / Intentionally unclassified.
     - "Appears in" list.
   - Banners:
     - Recovered draft: `#E4ECFF`.
     - Changed elsewhere (concurrent edit): `#F9EBD0`.
   - Footer: save dot (amber when dirty, green when saved) + text, Discard, Save (⌘S), Save & next (⌘↵).
- **Bulk "Edit tags" drawer**: right side, 560px.
  - Mode: Add / Replace subject-topic / Remove.
  - Tag chips.
  - Preview with before (red strikethrough) → after (green).
  - Summary: no answers change; source checks stay valid.
  - "Apply to N questions". The toast offers Undo.
- **New question drawer** (N key or "+ New"): 600px.
  - Type: Single, Multiple, Written, Passage.
  - Stem, options with answer letter.
  - Classification radio; default "Leave unclassified (intentional)".
  - Bank and Source selects.
  - Save as draft / Create & publish.
  - Validation: stem required; answer required for MCQ.

### Questions › Banks
- Table: Bank, Owner, Visibility, Membership, Questions, Status.
- 3 explainer cards: Reference vs Fork vs scoped admin access.

### Modules & exams › Modules
- Left list: 240px (shrinks to 190).
- Builder:
  - Kind eyebrow in Plex Mono, `#5B21B6`.
  - H1 Newsreader 28.
  - Mapping chips: `#F0E7FE`.
  - Version strip: `#F9EBD0`.
  - Section cards. Each row has a drag handle, a kind pill (Rule/Pinned/Guide/Atlas/Mock…), text and a mono count.
- Right rail (max 360, sticky): Readiness checks (✓ green / ! amber / ! red; never blocking), Learners, Publish, Preview, Duplicate / Archive / Versions.
- "+ Add" on a section opens a dialog that **skips questions already in the module**.
- Publish opens an impact dialog.

### Content › Library
- Types rail: 200px when ≥ 1280px, otherwise a select.
- Entry list: 280px, min 220.
- Editor: eyebrow `type · /slug`, title input (Newsreader 30), typed blocks, "+ Block".
- Right rail:
  - Publishing: segmented Publish now / Schedule, date + time (IST), audience, expiry, template, primary button.
  - Connected items.
  - Checks (links, alt text, expiry).

### Community › Reports
- List: 360px. Filter chips: Open, All types, Spam, Harassment & hate, Resolved. Items show severity dot, reason, type, count, 2-line excerpt and state.
- Detail:
  - Thread with the reported message highlighted (`#FBE3DE`).
  - Scoped-view banner for private desks.
  - Report breakdown.
  - "Content report → open question" bridge.
- Act rail: Dismiss (D), Hide (H), Remove as spam (S), Lock (L), Restrict 7 days (R), Suspend… (dialog, reason required). Checkbox "Also apply to N similar posts". Optional note.
- Author card: account age, rate limits, prior actions.
- Acting advances to the next open item; the toast offers Undo.

### Events › Schedule
- Left: next-7-days cards with day block, name, meta and status pill. Statuses: Live / Scheduled / Not picked / Confirmed.
- Right: set detail.
  - Window in IST.
  - Note banner, tinted by state.
  - Theme chips: balanced, GK, English, Maths, Computer. "Re-pick all".
  - Question rows with "Swap" (editable sets) or "Locked" / "Void…" (live sets).
  - Rules grid.
- Void dialog: rescore all entries and keep a "before correction" snapshot.

### People & billing › Accounts
- Search (email, handle, user ID, payment or order ID).
- Account header with access and points pills.
- **Diagnosis banner**: red when there is a mismatch, green when resolved. Action: "Re-process payment event".
- Access timeline: each grant names its cause.
- Payments table: Date, Payment, Amount, Provider status, Finna status, Refund….
- Rewards ledger, support context, account actions.
- Grant and refund dialogs spell out money vs access, idempotency and reason rules.

### Insights
Metric cards (min 300). Each shows name, window, value (Newsreader 30), definition, source and next action. Uncollected metrics get a greyed card (`#F1EADB`) and name the event that would provide them.

### System
- **Data model**:
  - Domain chips; Current / Proposed toggle.
  - 440px canvas with an SVG `<line>` overlay: solid = required, dashed = optional.
  - Node buttons coloured by status: Exists `#DEF3E5` / `#185A30`; Extend `#E4ECFF` / `#1A3FA3`; New `#F0E7FE` / `#5B21B6`.
  - Clicking a node highlights its edges and fills the entity panel: description, today's equivalent, lifecycle, fields, relationships, migration.
  - Read-only.
- **Add an exam**: 5-step wizard (Identity → Syllabus → Papers & scoring → Pages & modules → Review). The side panel lists what will be created, including "Schema migrations: 0".
- **Jobs**: table of jobs with state, last success and an action.
- **Audit log**: timeline.

## Interactions & behaviour
- **Keyboard**:
  - ⌘K: command search.
  - N: new question.
  - `/`: focus search.
  - J / K: next / previous question in the current filtered set.
  - X: select.
  - ⌘S: save.
  - ⌘↵: save & next.
  - Esc: close overlays.
  - D / H / S / L / R: moderation actions.
  - Ignored while typing, except ⌘S and ⌘↵.
- **Save** publishes the owner's edit directly; there is no proposal step for the owner (non-owners keep proposals).
  - An answer change records an *editorial correction*; the official key stays in history.
  - Linked reports close on save.
  - The toast offers Undo (6s).
- **Save & next** moves to the next item in the *current filtered list*, computed before saving.
- **Drafts** persist per record (IndexedDB in production). A crashed tab offers Restore / Discard.
- **Concurrent edit**: merge when the fields differ; show Compare when they overlap.
- **Confirm dialogs** only for: refunds, suspensions, voiding a live event question, module publish with learner impact, and bulk changes affecting more than 50 records. No success dialogs; use toasts.
- **URL holds state**: view, filters, selected ID and tab. Legacy `/admin/bank?tab=…` redirects are listed in Blueprint §3.
- **Responsive**:
  - Below 1280px: rails become selects.
  - Below 1180px: no source pane.
  - Below 1100px (production): the editor becomes a full page with a back link.
  - Below 768px: a section select, as today. Touch targets ≥ 44px.
- **Focus ring**: `:focus-visible { outline: 2px solid #2557D6; outline-offset: 2px }`. Gold `#FFC83D` on the dark sidebar.

## State management
- **Server state** (react-query or the existing `reviewRequest` + cache): question list (cursor), question detail + impact, modules, content, moderation items, events, account billing.
- **Client state**: current section and sub-tab, view and filters, selection set, drafts per record, open drawer or dialog, toast + undo callback.
- **Writes**: send `expected_revision` and an idempotency key. Keep the key until success (current `BillingAccessAdmin` pattern). Never auto-retry writes.

API endpoints, the phase each lands in, and which are UI-only vs backend vs schema: Blueprint §15. Migration order: §16. Backlog: §17. Acceptance criteria: §18.

## Design tokens (from Finna `index.css` paper theme, admin density)
- **Surfaces**:
  - Canvas `#F5F0E6`
  - Card `#FFFDF9`
  - Panel `#FBF7EE`
  - Selected row `#F1EADB`
  - Canvas-2 `#EBE3D3`
  - Hairline `#E2D9C5`
  - Inner divider `#EFE8D9`
  - Input border `#D5CAB3`
- **Text**: Ink `#1C1915`, Secondary `#4A443A`, Muted `#6B6356`, Placeholder `#7A7265`.
- **Sidebar**: `#1D1B18`, hover `#2C2925`, border `#3A3631`, muted `#A89F8E`, gold `#FFC83D`.
- **Status tones** (soft / dark):
  - Ok `#DEF3E5` / `#185A30` (solid `#248046`)
  - Warn `#F9EBD0` / `#7E4800` (solid `#B86B00`)
  - Bad `#FBE3DE` / `#99291A` (solid `#C43C29`)
  - Info `#E4ECFF` / `#1A3FA3` (solid `#2557D6`)
  - Violet `#F0E7FE` / `#5B21B6`
  - Teal `#DCF2F3` / `#085E61`
  - Pink `#F8E3F2` / `#86206E`
  - Olive `#EFF1D1` / `#4F5606`
- **Type**:
  - Figtree for UI: 12–15px, weights 500 / 600 / 700 / 800.
  - Newsreader for H1 (28–32/500), question stems (15.5–19) and article text.
  - IBM Plex Mono for IDs, dates, counts and eyebrows: 10–12.5px, uppercase eyebrows with letter-spacing .06–.1em.
- **Radii**: 6 (small inputs), 8 (buttons, inputs), 10–12 (cards), 14 (dialogs), 999 (pills). The learner site's 18–20px radii are not used in the admin.
- **Spacing**: 4 / 6 / 8 / 10 / 12 / 14 / 16 / 20 / 24 / 28. Row padding 9–12px vertical. Card padding 14–18px.
- **Shadows**: rows and cards none. Drawers `-8px 0 24px rgba(0,0,0,.12)`. Dialogs `0 20px 50px rgba(0,0,0,.25)`.

## Assets
Fonts only (in `fonts/`, from the Finna repo `public/fonts`). No icons or images; status is conveyed with text and dots.

## Evidence caveats
The design is based on the frontend snapshot and docs only. Before building, confirm against the backend repo:
- Table names and migrations
- Razorpay webhook storage
- Weekly Cup and game scoring, and tie-breaks
- Exact event windows
- Privacy request types

See Blueprint §19, the gap review.

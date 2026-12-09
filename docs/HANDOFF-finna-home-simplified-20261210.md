# Handoff — branch `finna-home-simplified` (10 December 2026)

Start here in the next chat. Full detail, decisions and limits are in
`docs/FINNA-HOME-SIMPLIFIED-20261210.md`; the design is `docs/design/finna-20261210/`
(prototype markup beats its README).

## Where things are

- Worktree: `finna/.claude/worktrees/finna-home-simplified`, branch `finna-home-simplified`,
  based on local main `1c5043df0`. Nothing pushed, nothing deployed.
- Committed on the branch:
  - `4b1096cdb` Home, one-row header, question card
  - `d1fd13fd3` Exam module v2
  - `056b1b308` Mobile-web navigation
- `76708afff` Community v3, own Profile and Finna Garden (owner said "Commit all three",
  10 Dec 2026):
  - Community v3: `api/migrations/0155_community_rooms_and_study_groups.sql`,
    `api/app/routers/community_rooms.py` (mounted in `routers/community.py`),
    `api/app/services/study_posts.py` (group membership in `visible()`),
    `api/tests/test_community_rooms.py`, `web/src/screens/Community.tsx`,
    `web/src/styles/finna-community.css`.
  - Profile: `web/src/screens/FinnaProfile.tsx`, `web/src/styles/finna-profile.css`.
  - Routing: `web/src/App.tsx` (`/community` → Community, old feed → `/community/feed`),
    `web/src/lib/routeModules.ts` (`Profile` → FinnaProfile).
  - Finna Garden: `api/app/services/garden.py`, `api/tests/test_garden.py`,
    `api/app/routers/learning_loop.py` (`/api/me/garden`, `subject_ids`),
    `api/app/services/review_queue.py`, `web/src/screens/Garden.tsx`,
    `web/src/styles/finna-garden.css`, plus edits to `lib/api.ts`, `lib/examModule.ts`,
    `lib/siteMap.ts`, `components/PhoneMenu.tsx`, `FinnaProfile.tsx`/`finna-profile.css`.
  - `DEVLOG.md`, `docs/FINNA-HOME-SIMPLIFIED-20261210.md`, this file.

## Owner decisions this session

- "build community" → **Full design + backend** (10 Dec 2026): questionless posts, open
  posting (no 3-day / 50-answer gate, no pre-review; limits, sanctions and flagged-account
  approval still apply), joinable rooms (= saved exams), private study groups. This
  supersedes FINNAPLAN Part IX "no community features" for that scope.
- Profile after Community — done (own profile; others still on `/creators/:id`).
- Commit only when the owner says. Deploy only with separate explicit approval.

## Next steps, in order

1. ~~Commit~~ Done: `76708afff` (Community, Profile, Garden). Nothing is pushed.
2. ~~Rehearse 0155~~ Done 10 Dec on a production clone: applies cleanly (details in the
   record doc). **Do not run `scripts/migrate.sh` as-is**: production recorded 0152–0154
   with a `.sql` suffix, so it would re-run them, and it would also apply 0149/0150 (another
   session's, never applied on production). Apply 0155 alone and insert its ledger row
   (`0155_community_rooms_and_study_groups`, `sha256sum | cut -c1-16`), or settle the
   ledger with the owner first.
3. Deploy (API + web) with `scripts/deploy.sh` after approval; never build on Oracle;
   verify study.hawayu.in and family.hawayu.in.
4. Then test signed-in flows on production with the owner (posting, answering, accept,
   group create/join, profile settings) — not possible before deploy.
5. Finna Garden is **committed, not deployed** (`/garden`, `api/app/services/garden.py`,
   `api/tests/test_garden.py`, `subject_ids` on review start; no migration). See the record doc.
   Remaining handoff surfaces: exam-module leftovers (practice filter rail, mock runner
   and results restyle), `/profile/:user` restyle for other learners, room-scoped
   leaderboards, per-field profile visibility switches (incl. "show garden"). Android app
   has a design but no codebase in this repo.

## Traps

- **Committed main's API does not import** (`english_role_source` missing from
  `group_b_study.py`). Test the API by copying the main checkout's `api/` to the
  scratchpad, overlaying the branch's changed files, and running
  `finna/api/.venv/bin/pytest` there. Last run: 7 room tests + the existing community,
  discussion, study-post and post-edit suites all pass (140+).
- When redefining `discussion_post_content_immutable()`, copy the **0102** version (post
  edits), not 0100 — the 0100 copy silently broke 11 post-edit tests.
- Do **not** edit `api/app/routers/study_posts.py`, `discussions.py`, `moderation.py`,
  `deps.py`: the main checkout has another session's uncommitted changes there. Because
  of that, reply notifications are not wired for room/group answers.
- `web` `tsc -b` on this branch shows one pre-existing error (`BankAdmin.tsx` →
  missing `ControlCentreCommunity`); filter errors to your own files.
- The dev server (`finna-web-home-worktree`, port 5173) proxies to **production**. Never
  submit answers, post or save there. Verify with in-page `window.fetch` stubs that answer
  every non-GET locally (that is how Community and Profile were checked).
- Git in this session is worktree-isolated: no `git -C` or `cd` into the main checkout.
- The old `web/src/screens/Profile.tsx` is unrouted but kept to avoid conflicting with
  the main checkout's work; delete it only after that work lands.

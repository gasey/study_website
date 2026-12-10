# Handoff — branch `finna-home-simplified` (updated 10 December 2026, end of session)

Start here in the next chat. Full detail, decisions and limits are in
`docs/FINNA-HOME-SIMPLIFIED-20261210.md`; the design is `docs/design/finna-20261210/`
(prototype markup beats its README). Results are logged at the top of `DEVLOG.md`.

## State in one paragraph

Every surface of the Dec 2026 redesign handoff that has backend data is built and committed
on this branch: Home, exam module v2, mobile-web navigation, Community v3, own Profile and
Finna Garden. **Nothing is pushed. No branch code is deployed.** Migration **0155 is live on
production** (applied alone on 09 Dec 23:05 UTC); the live API ignores its new columns, so
the site is unchanged. **The branch cannot be deployed yet** (see "Blocker").

## Where things are

- Worktree `finna/.claude/worktrees/finna-home-simplified`, branch `finna-home-simplified`,
  based on local main `1c5043df0`. Working tree clean.
- Commits on the branch (oldest first):
  - `4b1096cdb` Home, one-row header, question card
  - `d1fd13fd3` Exam module v2
  - `056b1b308` Mobile-web navigation
  - `76708afff` Community v3 (migration 0155, `routers/community_rooms.py`,
    `screens/Community.tsx`), own Profile (`screens/FinnaProfile.tsx`) and Finna Garden
    (`services/garden.py`, `/api/me/garden`, `screens/Garden.tsx`)
  - `149db4e4b` handoff note
  - `22ad55c6d` Garden fixes found rehearsing 0155: due count read directly from
    `review_items` (11.3 s → 0.7–0.8 s on production data) and grouped GK sections
    (`gk-gs`, `gk-gs-science` for UDC)
  - `4c666ab70` record of the 0155 production apply

## Blocker: the branch does not build or import on its own

Checked 10 Dec on a clean tree:

- `cd web && npm run build` → exit 2, **40 `tsc` errors**, none in this branch's files
  (e.g. `components/AdminHome.tsx` needs `./AdminReviewAttention`,
  `GroupBPreparation.tsx` needs `lib/groupBPreparation`).
- `api`: `import app.main` fails, because `english_role_source` is missing from
  `services/group_b_study.py`.

Both come from **local main `1c5043df0`**, which depends on files that exist only
*uncommitted* in the main checkout (another session's work). Deploying this branch as-is
would crash the API, and the web build stops before `vite build`.

**Path to deploy:** the owner (or that session) commits the main checkout's work on main;
then merge main into this branch, re-run the API suites in the scratch overlay and
`npm run build`, and only then `scripts/deploy.sh` with explicit owner approval.
This session never touches the main checkout itself.

## Production facts (verified 10 Dec)

- `schema_migrations`: **152 rows, latest `0155_community_rooms_and_study_groups`**
  (checksum `4af6bef0ba352c78`, migrate.sh format). Backup taken before:
  `/srv/study/backups/mpsc-before-0155-20261209T230359Z.dump` (538 MB, root-only, verified).
- **Do not run `scripts/migrate.sh` as-is.** Production recorded 0152–0154 as
  `NNNN_name.sql` with full checksums, so the script would re-run them, and it would also
  apply **0149/0150** (another session's, never applied on production). `deploy.sh` does
  not run migrations, so a code deploy is unaffected.
- **Pre-existing, unfixed slowness:** `v_bank_review_items` re-evaluates
  `v_vocabulary_eligible` once per review item: about 11 s for a 45-item queue. It backs
  `/api/me/review-queue` (twice per Revise load) and every review-session start, including
  Garden's "Water". It needs its own migration; worth proposing to the owner.

## Owner decisions

- "build community" → **Full design + backend** (10 Dec 2026): questionless posts, open
  posting (no 3-day / 50-answer gate, no pre-review; limits, sanctions and flagged-account
  approval still apply), joinable rooms (= saved exams), private study groups. This
  supersedes FINNAPLAN Part IX "no community features" for that scope only.
- "Commit all three" (Community, Profile, Garden) and "Apply 0155 alone", both 10 Dec.
- Commit only when the owner says. **Deploy only with separate explicit approval.**
- Flag to the owner: Garden's mastery % uses **my** tier weights (exploring .15,
  practicing .4, proficient .75, mastered 1, unstarted topics 0, in `garden.TIER_WEIGHT`).
  The design does not define them.

## Next steps, in order

1. Unblock: main's uncommitted work committed → merge main into this branch → re-test.
2. Deploy API + web with `scripts/deploy.sh` after approval; never build on Oracle; then
   verify study.hawayu.in **and** family.hawayu.in, and check `/srv/api` for files that live
   in `scripts/` (deploy.sh `--delete` trap).
3. Test signed-in flows on production with the owner (posting, answering, accept, group
   create/join, profile settings, Garden "Water"). Not possible before deploy.
4. Uncommitted on this branch (10 Dec, second pass): privacy fix for group posts on
   public profiles, migration **0156** (profile visibility switches), room/following
   leaderboards, `/profile/:user`, exam practice rail, mock restyle, Garden slide and
   Home chip. See DEVLOG. 0156 still needs a production-clone rehearsal and the owner's
   approval before it is applied; apply it **before** deploying the API that reads it.
   The Android app has a design (A1–A7) but no codebase in this repo.

## Traps

- **API tests:** copy the main checkout's `api/` to the scratchpad as `<dir>/api` plus
  `<dir>/scripts` (conftest reads migrations from the parent of `api/`), overlay the
  branch's changed files, and run `finna/api/.venv/bin/pytest` from `<dir>/api`. Check
  `${PIPESTATUS[0]}`, not a piped tail. Last runs: community/discussion/study-post/post-edit
  suites (140+) and Garden (3) pass. `test_learning_loop.py::test_seed_latest_wrong_only…`
  fails identically on untouched main, so it is not this branch's regression.
- **Rehearse on the host**, not over the wire: `pg_dump --no-owner --no-privileges mpsc |
  psql <clone>` takes about 210 s; grants are absent on such a clone, so check them on
  production after applying. Run real query paths on the clone, because booting the app does
  not exercise them; that is how both Garden bugs were found.
- When redefining `discussion_post_content_immutable()`, copy the latest body (0102 +
  0155's anchors), never 0100's.
- Do **not** edit `api/app/routers/study_posts.py`, `discussions.py`, `moderation.py`,
  `deps.py`: the main checkout has another session's uncommitted changes there. Because
  of that, reply notifications are not wired for room/group answers.
- `tsc -b` errors: filter to your own files (see Blocker).
- The dev server (`finna-web-home-worktree` in `personal/.claude/launch.json`; it moves to
  5174 if 5173 is taken) proxies to **production**. Never answer, post or save there.
  Verify with in-page `window.fetch` stubs that answer every non-GET locally, installed
  after load and followed by `history.pushState` + `popstate` navigation.
- Theme storage key is `ism-study-theme-v2`; the default theme id is `library`, the dark
  one `night`.
- Git in this session is worktree-isolated: no `git -C` or `cd` into the main checkout.
- The old `web/src/screens/Profile.tsx` is unrouted but kept to avoid conflicting with
  the main checkout's work; delete it only after that work lands.

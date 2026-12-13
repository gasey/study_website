# Core V2 — stopped by owner, 4 December 2026

**STOP HERE.** The owner requested deployment if possible and then to stop and mark
the checkpoint. Do not continue Core V2 implementation or deployment until the
owner asks to resume. No automatic follow-up is scheduled.

## Current state

- First implementation pass and release-check repairs are complete locally.
- **Deployed:** four API files for published/approved reply notifications, including
  the shared helper and existing question-discussion compatibility.
- Production preimages matched exactly. The release checked every API source and
  migration file, preserved static files and migration history, restarted only
  ism-api, and verified HTTP200 for API health, Study and Family.
- **Not deployed:** mock ready/Start screen, collection-routing web changes, Inbox
  study-note destination link, mobile Review routing, native lint fixes and CI/test
  changes. Production note notices can display their message; their new direct
  study-note link requires the pending web release.
- Web deployment was deferred because the shared checkout/build contains extensive
  unrelated admin/content changes. A future web release needs an isolated, reviewed
  source baseline that preserves the currently deployed website.
- No signed mobile build/update, production migration, provider activation or
  question-bank publication was made by this task. Changes remain uncommitted.

## Evidence and recovery

Implementation and current validation: [milestone receipt](../reports/core-v2-milestone-a-20261204/README.md).
Deployment output and exact source hashes:
[deployment receipt](../reports/core-v2-milestone-a-20261204/deployment/deployment-stdout.txt).

Oracle prior-file backup: `/root/finna-core-v2-api-backup-0syohre_`.
It contains the prior three routers, release scope/operator and receipt. The new
helper had no prior file. Automatic rollback was available for deployment failure;
any later recovery must verify current source hashes before restoring these files.
Never overwrite subsequent releases or roll back learner data.

Latest checks:54 web tests,183 mobile component tests,65 mobile logic tests,
73 follow-up API tests, web typecheck/build and mobile lint/typecheck/export pass.
Hosted CI and physical/signed-device acceptance were not performed.

## Resume boundary

First reconcile this checkpoint with current production and both dirty repositories.
Finish the isolated web/native release if requested. Then consult
[the consolidated plan](CORE-V2-CONSOLIDATED.md) for milestones B–E and owner choices.
Preserve current strict answer cutoff and submission-grace semantics, source IDs,
history, audience/assessment restrictions and all unrelated work.

# Finna Core V2 Consolidated Implementation Guide

**Stopped by owner, 4 December 2026.** See [current checkpoint](CORE-V2-CHECKPOINT.md) before resuming. API reply notifications deployed; web/native changes remain local.

3 December 2026 · Plan and review synthesis · Implementation not started by this guide

This guide combines Opus’s Core V2 assessment and task sheets with the subsequent source review and system-upgrade recommendations. It covers practice, mocks, learner statistics, community replies and the release foundations they depend on. The first delivery should make existing study flows correct and recoverable. Feature removal, a unified attempt engine and offline packs follow only after their separate design and compatibility checks.

Use this as the consolidated planning entry point. [CORE-V2.md](CORE-V2.md) and [CORE-V2-IMPLEMENTATION.md](CORE-V2-IMPLEMENTATION.md) remain unchanged as source records. Their disputed claims are resolved below rather than carried forward as instructions. This guide does not override `CLAUDE.md`, `docs/FINNAPLAN.md` sections V.0 and V.8, current content policies, or the owner’s decisions. The older [FINNAPLANV2.md](FINNAPLANV2.md) concerns modules and bank navigation; it is a separate plan.

## Evidence and scope

Opus reported the following production measurements on 2 December 2026. The subsequent review checked selected local source paths, not the production database. Re-measure these figures before using them to justify a release or removal.

| Reported measurement | Planning implication and limit |
| --- | --- |
| 15,514 users, predominantly guests; 4 distinct answerers in the preceding week | Prioritise the individual learner’s study loop. Guest rows are not active-person counts. |
| 562 attempts; 10 practice sessions, 2 finished | Investigate session discoverability and client usage. This does not prove the session engine has no callers. |
| 89 mocks, 10 submitted; 7 saved-answer rows | Add an explicit start gate and investigate abandonment. The crawler explanation is a hypothesis, not established identity attribution. |
| 128 empty tables | Identify dormant or disabled features. Empty tables alone do not establish that deleting their code is safe. |
| No marking schemes in the examined paper/revision/blueprint records | Verify official schemes and all runtime fallbacks. Do not conclude every historical score is inflated without checking its scheme and answers. |
| 13,387 scorable live MCQs; 103 fully scorable papers | Recheck eligibility and denominators, then disclose actual session provenance. Do not infer eligibility from raw answer-source labels alone. |
| 7 accounts with email, none with a verification timestamp | Test verification delivery and adoption. Email verification establishes control of a mailbox, not a person’s legal identity. |
| 20,621 Atlas question requests in seven days despite empty Atlas tables | Investigate the calling client and the endpoint’s actual data sources. Hold Atlas removal. |

The earlier local audit found app lint failures and an ineffective website typecheck entry point. Those are dated observations to reproduce on the implementation revision, not permanent baseline exemptions.

## Corrections that govern implementation

| Topic | Consolidated finding | Implementation consequence |
| --- | --- | --- |
| UDC default | The legacy web `startStudySet` omits `collection_id`, but `ExamPage` mounts that component only for UDC with a session parameter. Native `useStartPractice` sends the selected collection. | Make collection selection explicit and test all callers. Do not describe a platform-wide wrong-exam failure as reproduced. |
| Session reachability | The legacy web entry is restricted; native creation and saved-session paths exist. | Audit web and native journeys separately. Preserve native session behaviour during web changes. |
| Mock grace | Answer acceptance ends at the deadline while submission can remain on-time during grace. The source explicitly restricts post-deadline scoring to acknowledged answers. | Distinguish the answering deadline from the submission deadline. Extending answer acceptance by 20 seconds is an owner policy decision, not an automatic correction. |
| Study-note notifications | The approval path skips notes with null `canonical_id`. Immediately published note replies also lack a notification call. | Cover both immediate publication and later approval with one idempotent, visibility-aware helper. |
| Pro access | `account_has_pro` also examines user plan fields and reward redemptions, as well as billing grants. | Empty billing tables do not prove all accounts are free. Measure effective access before changing metering. |
| Community gate | `posting_guard` applies the 3-day/50-attempt creation gate when `study=True`; question discussions and replies use different checks. | Document permissions per action. Do not relax a supposed universal gate that does not exist. |
| Admin counts | Different screens may count held MCQs, all held items, or unresolved review holds. | Define each metric’s population and meaning before sharing its implementation. Different scopes may correctly produce different counts. |
| Scheme snapshots | A snapshot can be valuable historical evidence even before a UI reads it. | Preserve snapshots and add readers; do not remove them solely because they appear write-only. |
| Feature cuts | Blocking/reporting, installed clients and shared dependencies can outlive an empty feature table. | Hide or retire entry points first; retain protection and compatibility paths. Schema retirement is a separate final step. |
| One practice engine | Session unification affects quotas, identities, concurrency, scoring and rewards. | Treat it as a dedicated design and migration, not a wiring-only refactor. |

Relevant sources: [ExamPage](../web/src/screens/ExamPage.tsx), [UdcStudySessions](../web/src/components/UdcStudySessions.tsx), [native practice creation](../../india-study-map-mobile/src/features/useStartPractice.ts), [mock handling](../api/app/routers/mocks.py), [study notes](../api/app/routers/study_posts.py), [moderation](../api/app/routers/moderation.py), [community policy](../api/app/services/community_policy.py), and [access-function migration](../api/migrations/0097_owned_calendar.sql). Applied migrations are evidence, not files to edit.

## Delivery order

| Milestone | Work | Exit condition |
| --- | --- | --- |
| A | Establish checks and baseline; verify deadline behaviour; make collection routing explicit; mock ready screen; complete reply notifications | Focused regressions pass, compatibility is demonstrated, and new behaviour is observable |
| B | Official marking schemes, result provenance, abandoned-mock handling, approval visibility and scoped count fixes | Results state their actual rules; abandoned sessions stop blocking learners; admin metrics have defined scopes |
| C | Shared study actions, resume/retry experience, measured performance improvements and personal-stat empty states | Both clients open the intended task and recover reliably |
| D | Separate design for session/attempt consolidation; approved feature retirements; identity and metering decisions | Explicit contracts and owner choices precede cross-cutting changes |
| E | Offline reading, then offline practice; independent recovery completion | Offline and restore rehearsals pass without weakening assessment or account boundaries |

Do not delay honest empty states or useful personal statistics until every attempt writer is unified. Preserve each existing metric’s eligibility definition while improving its presentation.

## Milestone A task sheets

### A1 Establish reliable checks and current state

Re-read `AGENTS.md`, `CLAUDE.md`, `DEVLOG.md` and the relevant standing gates. Record both repository revisions and dirty paths. Preserve concurrent work. Inspect deployed code and migration state before any release; do not reserve 0149 or assume 0148 is pending from the older guide.

In [web/package.json](../web/package.json), replace the empty-root typecheck with explicit checks of `tsconfig.app.json` and `tsconfig.node.json`, or an equivalent verified project-build check. Reproduce and fix mobile lint errors without globally disabling rules. Use the project’s supported Node runtime consistently.

Extend [mobile CI](../../india-study-map-mobile/.github/workflows/checks.yml) with existing contract, exam-guide and Atlas drift checks. Their scripts read sibling website sources: check out a compatible website revision at the expected location, or provide versioned shared inputs. Merely adding commands to a standalone checkout is insufficient.

**Acceptance:** a deliberate source type error and contract mismatch fail the relevant check; normal checks pass. Record existing failures individually and compare changed paths, rather than treating a historical total of seven failures as acceptable forever.

### A2 Define and test mock deadline semantics

**Original task:** T-01. The current source uses separate answer and submission cutoffs. Reproduce the observed response with saved answers and conflicting submission-body answers before changing it.

Record one policy:

- Strict answering deadline with a submission grace period: retain acknowledged answers, reject late edits explicitly, and explain which answers were accepted.
- Answer acceptance extends through grace: apply the same server-time acceptance cutoff consistently to answer saves and submitted answers, and state the effective duration honestly.

Do not silently choose the second policy because `GRACE_SECONDS` exists. Use server timestamps consistently; check rounding and exact equality at each boundary.

**Tests:** before, exactly at and after both cutoffs; acknowledged versus unsaved answers; changed submission-body answers; duplicate submissions; answer-save versus submit races; result and reward eligibility. Reuse server-side idempotency and locking rather than trusting client timestamps.

**Acceptance:** results and rejected input agree with the documented policy. Retries and concurrent requests cannot produce duplicate attempts or awards. Roll back through compatible API code without rewriting completed attempts.

### A3 Make collection routing explicit

**Original task:** T-02, narrowed to the verified legacy caller and compatibility cleanup.

Pass the collection into the web session component, request payload, topic loader, list query and exit/resume links. Check all web, native and server callers, including old installed app versions. Add explicit collection data before tightening server validation.

Making the field optional but returning 422 when omitted is still a breaking behavioural change. If a compatibility period is needed, define its scope and removal date instead of claiming this preserves compatibility.

**Tests:** sets from at least two collections contain only eligible questions for the requested collection; UDC legacy resume, review and onboarding remain correct; missing and invalid collections follow the agreed compatibility policy.

**Acceptance:** no new client relies on an implicit exam; old supported clients and saved sessions remain usable. Roll back with a compatible request contract.

### A4 Add a mock ready screen

**Original tasks:** T-07 and T-08.

Resolve existing sessions before offering a new one. Opening the runner should read metadata and render a ready screen without starting a session. Show the paper or practice-set name, question count, duration, scoring rules, key coverage and clock behaviour. An explicit Start creates exactly one session.

Offer a short practice set as a proposed default. The suggested 20 questions/25 minutes is a product choice, not an official exam duration. Keep full-paper simulation distinct and use sourced scheme metadata when available.

**Tests:** mount causes no start POST; double-click and retry cannot create two sessions; an existing mock offers the correct resume route; loading failures are recoverable; native and web entry flows are checked separately.

**Acceptance:** opening a URL does not start the timer or create a mock. Verify the actual interaction and request trace; an aggregate row count across a day cannot prove the absence of auto-starts.

### A5 Complete reply notifications

**Original task:** T-13, expanded to both publication paths.

Create or extend a shared reply-notification helper called after an immediately published note reply and after approval of a pending reply. Preserve the existing question-discussion path. Use a stable event key so replay or repeated approval cannot duplicate a notice.

Check parent visibility, withdrawal, moderation, self-replies, creator blocks, audience restrictions, recipient closure and notification preferences. A pending or rejected reply must not leak unpublished content. Hiding a creator profile must not disable these protections.

**Tests:** two isolated test accounts plus a moderator, for both note and question replies; immediate publication; pending then approved; rejection; repeated request; blocked recipient; private or withdrawn parent; self-reply. Run real application paths in staging and isolate fixtures from production.

**Acceptance:** each eligible published reply produces one permitted notice, and inaccessible replies produce none. Do not interpret this as authorization to post from real learner accounts or send external messages.

## Milestone B task sheets

### B1 Record and apply authoritative marking schemes

**Original tasks:** T-10, T-11 and T-12.

Verify marking rules per exam, paper, year and scheme version against official sources. Record correct-answer marks, wrong-answer penalty, duration, question count and sectional rules through the current approved content workflow. Do not insert bank-content changes through direct SQL or treat a generic migration instruction as permission to bypass publication rules.

Preserve the scheme snapshot taken at session start. Show it before starting and on the result, alongside the actual scored/excluded question counts and answer provenance using `PUBLIC-ANSWER-LANGUAGE.md`. Show clearly labelled practice scoring when no official scheme is established; do not market it as an official simulation.

Historical results retain their original scheme and identity. Correct forward with explicit revisions and annotations where needed. An accepted community reply may become a source-bound explanation proposal; it must not automatically overwrite a canonical explanation or answer key.

**Acceptance:** each official simulation uses a traceable scheme; a later scheme change cannot silently alter an earlier result. Test penalties, skips, excluded questions, provisional/disputed keys and historical readback.

### B2 Resolve abandoned mocks

**Original task:** T-09. Owner decision: strict wall-clock simulation or a separate resumable practice mode. A missing heartbeat must not automatically grant unlimited exam time.

Define a state machine for open, submitted, expired and explicitly abandoned sessions. Specify whether expiry finalises acknowledged answers or closes without scoring. A periodic job and/or guarded start-time reconciliation can release an expired session; it must share locks and idempotency rules with submission.

**Acceptance:** an expired session cannot indefinitely block a new mock; a reaper racing with submission creates one final state and at most one set of attempts/rewards. Choose the cadence and user-visible expiry behaviour explicitly.

### B3 Expose approvals and define admin metrics

**Original tasks:** T-03 and T-14.

Show pending approvals at the owner’s Inbox/admin entry without requiring a search through tools. Reuse the existing notification and permission model.

For held/missing-answer counts, specify entity type, scope, lifecycle status and treatment of review holds. Centralise identical definitions. Where scopes differ, retain distinct queries and label them clearly; do not force equal numbers just to satisfy the old acceptance line.

**Acceptance:** an eligible pending item is discoverable, and fixtures demonstrate each count’s stated meaning. Permission and visibility checks remain intact.

## Milestone C shared learning experience

### C1 Use typed study actions

The app maps quest keys using string matching. The backend emits `review_ring`, while the app checks for `revision`; that falls through to ordinary browsing. Replace heuristic routing with explicit action kinds and platform-specific route adapters.

Keep actual daily-plan tasks separate from reward rings. Extend the existing daily-plan service rather than creating a second planner. Possible actions include `review_due`, scoped `practice`, `daily_five` and `resume_session`. Add fields compatibly; unknown actions should have an honest unavailable state instead of opening an unrelated destination. Any new mobile endpoint requires the standing allowlist, capability and boundary-test changes.

**Acceptance:** both clients open the activity that can fulfil each task; fixed daily targets, server-computed progress and reward rules remain unchanged.

### C2 Unify resume and section recovery

Build a Home resume panel from existing unfinished practice/review sessions and reading positions. Include stable identifiers, exam/scope, last activity, progress and a permitted action. Keep reading progress separate from scored attempts. Use account-scoped state, revisions for competing position updates and device-local guest state where appropriate.

Give each failed Home section its own retry path. Preserve the native durable pending-answer protocol, which writes before sending and waits for an authoritative receipt.

**Acceptance:** process restart restores the correct session; account changes cannot leak state; retry creates one attempt; one failed optional panel does not block studying.

### C3 Measure and reduce unnecessary work

**Original tasks:** T-04, T-05 and T-06; additional leads S5, S6 and S9.

Verify actual header consumers before removing progress fetches. Confirm mounted callers before deduplicating quality requests. Measure count-query cost before introducing caches or rollups. Resolve omitted worker-health identities. Compare raw-attempt and rollup eligibility before merging progress endpoints.

Record request counts and durations with suitable instrumentation; normal API journal messages alone may not show individual database queries. Track question-load and answer-submit p50/p95, error rates, connection-pool waits and worker backlog. Keep bind values, credentials and learner answer bodies out of diagnostic logs. Preserve private response caching rules and scope/version invalidation.

**Acceptance:** measured requests or latency improve without stale cross-account data, missing header content or changed statistical meaning. Do not promise that these changes are one-line or that no page may ever need a full count.

### C4 Show useful personal statistics

Distinguish learner analytics in Profile from the public indicator explorer at `/stats`. Prioritise personal answered/wrong/due/coverage values. Use explanatory empty states and preserve eligibility labels; zero is appropriate when it actually describes measured activity.

Keep the `MIN_ATTEMPTS = 20` crowd-stat privacy threshold. Do not make unrelated boards depend on that question-stat threshold; each surface needs its own eligibility rule. Personal improvements need not wait for the writer consolidation.

Small usability follow-ups: move exam search above promotional shelves, allow setup exam names to wrap, simplify Home around Continue/Review/Practice, and reconcile website/native navigation names through their shared manifest.

## Milestone D architecture and retirement

### D1 Design session and attempt consolidation

Preserve stable idempotency keys per logical answer, payload binding, ownership and replay checks. Never remove receipts merely because one caller generates a fresh key on retry.

Before implementation, specify guest adoption, session boundaries, simultaneous tabs/devices, quota counting, retries after uncertain responses, finish rules, question snapshots, review scheduling and reward triggers. Define a common core attempt representation with context-specific fields. Games, vocabulary, mocks and practice must retain distinct timing and eligibility semantics.

An implicit session for direct answers is a proposal. Prove that it preserves low-friction one-question practice and does not silently change quotas or mastery. Preserve historical attempts or provide explicit interpretation rules; do not rewrite history to force a uniform shape.

**Acceptance:** differential tests compare old and new outcomes, and replay/cap tests cover every changed reward path. Roll out behind a scoped feature flag with compatible old-client behaviour.

### D2 Retire features only after dependency and usage review

Candidates from Opus’s assessment: shareable tests, study desks, personal vault, creator social features, referrals, unused mock selection, legacy daily revision and apparently unused schema. These remain candidates, not approved deletions.

For each candidate, measure current use across relevant tables and logs, inspect flags and access constraints, trace callers and shared dependencies, and identify supported installed clients. Low use can reflect a disabled entry point or unmet prerequisites. Preserve creator blocking/reporting used by other features, marking snapshots, source records and existing learner data.

Retire one feature at a time: hide new entry points, preserve existing reads and deep links, stop new writes through an explicit compatible policy, monitor, then separately consider API and schema retirement. Retain the ten legacy redirects unless a specific replacement is established. Hold Atlas changes until its traffic is understood.

**Acceptance:** supported clients remain usable; unrelated visibility or moderation protections survive; saved data stays accessible under the agreed policy. A code rollback must not require restoring an old database over newer history.

### D3 Identity and community policy

Verify the existing email/Google paths and provider configuration before building another identity system. Describe verification as account or mailbox verification, not proof of real-world identity. Keep public display names deliberate and avoid exposing email addresses as public identity.

Record owner decisions on new-account public attribution, existing-account treatment, action-specific posting thresholds, guest filtering and metering. Measure effective Pro entitlement rather than billing rows alone. Preserve sanctions, moderation, privacy, account closure and current adult-only requirements.

Opus proposed delaying further social expansion until 50 weekly answerers or 10 accounts with 50 attempts. Treat those figures as a proposed product gate unless the owner’s current decision explicitly adopts them.

## Milestone E offline study and independent recovery

Offline reading comes first: explicit pack selection, manifest/version, size, completeness verification, access conditions, updates and removal. Only after that, add durable queued answers with stable request IDs and visible pending/syncing/confirmed/needs-attention states. Keep scores and rewards server-verified. Do not include answer material that bypasses assessment reveal restrictions. Timed mocks and multiplayer remain separate design work.

**Acceptance:** airplane-mode reading survives restart; incomplete packs are never marked ready; repeated sync cannot duplicate attempts or rewards; account changes and revoked access follow an explicit policy.

Verify outstanding independent backup and recovery-identity arrangements in [FINNA-REMAINING.md](FINNA-REMAINING.md) against current evidence. Rehearse restoring database, bank, media, secrets and service configuration together in isolation. Record recovery duration and snapshot age. Never use a routine rollback to erase newer learner history.

## Remaining leads from the original inventory

These retain their original identifiers so none disappear during consolidation. They need reproduction before being promoted to implementation tasks.

| Original lead | Required investigation |
| --- | --- |
| P3 direct-answer idempotency | Verify retry key lifecycle per caller; fix key persistence rather than removing replay protection |
| P4 quest counted as practice | Check intended activity/economy attribution before changing context |
| P5 fewer questions than requested | Check type/eligibility filtering order; expose actual set size and reasons for short sets |
| P6 repeated click after reveal | Distinguish intentional answer lock from missing feedback; preserve reveal gates |
| P7 multiple attempt writers | Address through D1, not a mechanical merge |
| P8 practice-session expiry | Define resumability and explicit abandonment independently of timed mocks |
| P9 legacy revision | Confirm callers, saved links and installed-client dependencies before retirement |
| M7 mock selection | Verify all request producers and compatibility obligations before removing schema fields |
| M9 excluded presentation aborts mock | Define exact-paper versus sampled-set semantics before replacing questions |
| M10 save-answer response annotation | Verify runtime response and client expectations; align annotation, schema and tests |
| M11 zero completion awards | Check designed eligibility with eligible/ineligible fixtures; zero awards alone does not justify weakening reward guards |
| S5 worker health allowlist | Compare installed worker names, collector output and UI expectations |
| S6 duplicate progress readers | Compare scope, eligibility and freshness before reusing a rollup |
| S7 missing public indicator | Establish source availability; show an honest unavailable state or remove the catalogue entry |
| S8 orphan attention component | Confirm zero imports and no generated/dynamic use before removal |
| S9 mastery correlated query | Measure the query plan and runtime on representative data before redesign |

## Owner decisions before dependent work

1. Mock answering and submission deadlines, including whether grace allows answer changes.
2. Wall-clock exam simulation versus a distinct pauseable practice mode; expiry outcomes.
3. Official scheme provenance and treatment of historical results whose scheme is absent or incorrect.
4. Short-set defaults versus full-paper defaults, with honest practice/simulation labels.
5. Guest filtering and pricing policy after measuring actual entitlement.
6. Public attribution defaults, existing-account treatment and action-specific community thresholds.
7. Each feature retirement, supported-client policy and retained data access.

Independent checks and non-dependent implementation can proceed within separately granted implementation scope. Merging these documents does not itself approve policy changes, deployments, provider activation, bank publication or feature deletion.

## Release and rollback procedure

1. Re-read current instructions and `DEVLOG.md`; bind the intended files and revisions. Recheck deployed schema and all pending migrations. `migrate.sh` may apply every pending migration, not just this task’s file.
2. Reproduce the finding and run focused checks on an isolated database. Capture real exit status; do not let a pipe to `tail` hide failure or assume `pytest-timeout` is installed.
3. For schema changes, use a new available number and rehearse on an isolated clone under the application role. Protect the copied data, measure apply/read paths and clean up only the owned disposable clone.
4. Verify a current backup with an identity that can actually read it. A permission failure followed by `|| true` is not verification. Capture exact code/configuration preimages as well.
5. Build frontend assets locally. Review the current deploy script, pending migrations, publisher drain and rsync exclusions. The older assessment reports API deployment uses `--delete` and lacks an automatic API backup; verify before relying on it.
6. Use the approved scoped release workflow and repository deployment tooling. Account for API-before-web failure behaviour. Explicitly preserve operator files installed from `scripts/`; prevent their removal rather than treating post-deploy repair as the primary safeguard.
7. Verify both `study.hawayu.in` and `family.hawayu.in`, relevant read/write journeys in staging, supported old clients and deployed API schema compatibility. Never rewrite the shared Caddyfile.
8. Observe task-specific metrics and errors. Record what shipped, tests, limitations and rollback inputs in `DEVLOG.md`.

Roll back to compatible code while retaining new learner history and schema evidence. Disable new writes when appropriate. Never restore a stale database over subsequent activity as routine rollback, replay frozen operators, edit applied migrations, or enable unrelated disabled flags.

## Implementation model and review workflow

Use a strong reasoning model for deadline semantics, transactions, scoring, migrations and D1. The review recommended Astra at High effort for those tasks, with Opus as a separate reviewer; the session exposed GPT-6 Astra. Current model availability should be checked in the picker. The official [model-selection guide](https://developers.openai.com/api/docs/guides/model-selection) recommends GPT-6.2 Astra for complex engineering when available. Sol is suitable for bounded UI work after the requirements are settled. This is a workload recommendation, not a measured Opus-versus-Astra benchmark.

Give the implementer one task at a time with its source references, explicit policy decisions, acceptance checks and rollback constraints. Have the reviewer inspect the actual diff and test evidence, including whether the diagnosis was correct. No model should execute the entire historical cut list or treat the author’s claims as a substitute for reproduction.

## Completion checklist

- [ ] Current baseline, migration state and supported-client scope recorded
- [ ] Website and native checks exercise actual source and shared contracts
- [ ] Deadline policy decided and boundary/race tests pass
- [ ] Collection routing explicit and compatible
- [ ] Mock navigation creates no session until Start
- [ ] Immediate and approved replies notify exactly once when permitted
- [ ] Official simulations show sourced schemes and actual key provenance
- [ ] Expired mocks cannot indefinitely block new sessions
- [ ] Approval queues and admin metric scopes are clear
- [ ] Daily-plan routing and resume/retry work on both clients
- [ ] Performance improvements have before/after evidence
- [ ] Session consolidation has a separate approved design
- [ ] Every retirement has dependency, client and data-retention checks
- [ ] Offline and recovery work have isolated acceptance evidence

Mark only the completed task’s checks. A successful local slice is not completion of Core V2 or authorization for production rollout.

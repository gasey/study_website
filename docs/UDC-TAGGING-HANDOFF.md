# UDC tagging handoff and prevention guide

Read this before changing UDC classifications. This guide applies the single policy
[`study-tagging-v1`](QUESTION-TAGGING-RULES.md); it does not replace that policy,
the active taxonomy registry, or publication authorization.

## What caused the observed mistakes

The reviewed stored tags often followed the recruiting department, paper title or
an incidental word instead of the knowledge being tested. These are observed
classification failure patterns; the cleanup did not establish a particular
parser or application code defect as their origin.

Examples: a Fisheries recruitment paper contained English and arithmetic; a
sentence about a computer tested English; a ladder reaching a “window” tested
geometry; numbers and ratios were placed under Financial Rules and Accounts.
Mizoram facts were sometimes confused with Mizo language. Classify the learner's
task, keeping recruitment/source identity separate.

## Classification decisions to repeat

Read the complete question, options, directions, emphasis, passage and figures.
Ask what knowledge is necessary to answer it before looking for a taxonomy path.
Fetch the current active registry and use its exact IDs and parent relationships.
The paths below are examples from the completed review, not a permanent registry.

| Tested task | Correct routing principle | Reviewed example |
| --- | --- | --- |
| Identify a clause in “Whatever we study increases our knowledge” | English grammar, regardless of sentence subject | `cq_0e319dbbb083268b`: `english/grammar` |
| Write a complaint about a faulty computer | English letter writing | `cq_c6b404268f08e287`: `english/writing/letter` |
| 13 m ladder reaching a window 12 m high | Geometry, triangles | `cq_5181bbb6778fbfe3`: `mathematics/geometry/triangles` |
| MS Word citation feature | Actual software knowledge: Office Applications | `cq_2232561bc476b66e`: `computer-science/office-applications` |
| Rearrange alphabet pairs | Reasoning series | `cq_0543a017945d0f79`: `reasoning-and-aptitude/series` |
| Mizo novel or literary knowledge | Mizo literature, even when the question is written in English | `cq_5cf576372736660d`: `mizo/literature` |
| Mizo time-of-day vocabulary | Mizo subject; record the missing vocabulary topic if still absent | `cq_74037b4f2b0adc0c`: `mizo` |
| Historical minister in a specified year | Current Affairs with the original reference period | `cq_20134c1355422069`: `general-studies/current-affairs` |
| NEP educational principles | Education/pedagogy when that knowledge is tested | `cq_7f81e1ddc62cd35e`: retained |

English wording alone does not make a question English. Mizoram geography,
regional administration and officeholders do not become Mizo language merely
because they concern Mizoram. Genuine technical departmental questions can use
departmental subjects: the routes removed in this cleanup are not a denylist.
Related paths require additional tested knowledge, not alternative guesses.

Use a supported broader path and record a taxonomy gap when no suitable active
topic exists. Do not force Mizo vocabulary into Literature, invent topic IDs, or
empty every topic-null record. The checkpoint included gaps for vocabulary,
AI/NFT and sets/combinatorics; refresh the registry because gaps can later close.
Keep historical answers and exam-year context. Never substitute today's facts;
leave syllabus relevance `not-reviewed` unless separately checked.

## Start future work from fresh evidence

1. Read [tagging rules](QUESTION-TAGGING-RULES.md), the
   [model contract](QUESTION-TAGGING-MODEL-PROMPT.md),
   [worker prompt](TAGGING-WORKER-PROMPT.md) and
   [coordination guide](TAGGING-COORDINATION.md).
2. Inspect the central coordinator status and resume existing claims before
   claiming new targets. Check review coverage; avoid silently repeating completed
   work. An explicitly requested re-review needs its reason and fresh baselines.
3. Obtain fresh authoritative Oracle records and the active taxonomy. Bind each
   candidate to exact canonical/appearance IDs, current paths, source fingerprints
   and registered document hash/page. Inspect required source context. A registered
   PDF hash is not evidence that every page was visually inspected.
4. Review each candidate as keep, retag or hold with actual evidence and truthful
   AI attribution. Screening files and keyword matches only identify candidates.
   Resolve ambiguity through the policy's hold/owner workflow. Never fabricate a
   human sign-off or claim answer/source review from a tagging review.
5. Keep the change tag-only. Preserve answers, question text, options, directions,
   passages, markup, source identity, defects, holds and assignments. Source or
   answer problems need their own correction lane.

## Publish through the supported guarded workflow

Use [the fast correction runbook](AI-FAST-SOLVING-WORKFLOW.md). Oracle is the
writable authority; the local bank is a recovery snapshot. The deployed operator
connection is `ssh ubuntu@152.67.31.231`; confirm current deployment instructions
in `CLAUDE.md` before operating. Read-only database audits can help locate errors;
production content corrections go through reviewed proposals, guarded JSON
publication and normal sync, never direct SQL updates.

For an authorized larger taxonomy run, the supported
`scripts/publish-owner-taxonomy-run.py` and
`scripts/publish-owner-review-batch.py --taxonomy-run` support bounded validated
candidate groups and atomic publication. Follow their current runbook and
preflight requirements: exact frozen scope, SHA bindings, fresh snapshots,
explicit owner authorization, dry run, immutable receipts and exact readback.
Do not replay the completed cleanup's frozen scopes or historical preparation
scripts. Old authorization does not authorize unseen future batches. A submitted
candidate is not approval to publish. Do not bypass protections or regenerate
baselines to make a batch pass.

If the supported serial workflow pauses the normal review timer, arrange restoration
on exit and verify its final state. Check exact final primary/related tags and
unchanged source/status snapshots, completed sync checksum, waiting exports and
the learner's exam/subject filters. Preserve unrelated historical failed exports;
do not retry stale manifests to clear a count.

## Completed checkpoint — 30 November 2026

The authoritative historical receipt is the
[completion report](../reports/udc-module-polish-20261129/COMPLETION.md), with
[exact verification](../reports/udc-module-polish-20261129/completion-verification.json)
and publication receipts in that report directory.

- This continuation published **364 additional distinct corrections**: five admin
  changes and 359 through four guarded runs. Exact readback matched **553 reviewed
  targets**, with zero mismatches. The earlier **174 Mizo corrections** also matched.
- All 128 reviewed Agriculture corrections and 112 Financial Rules and Accounts
  targets were complete. Five genuine NEP Education records were retained.
- All 3,930 UDC statuses were unchanged: 3,855 live and 75 held. No answers or source
  content were changed. There were zero missing subjects and 21 topic-null records;
  this does not establish that every null topic is an intentional gap.
- Mizo had 19 raw canonical members and **15 learner-eligible results**; all 15 were
  inspected without misplaced English grammar or arithmetic. Raw membership and
  learner eligibility are different counts; investigate filters before declaring
  a regression from a count difference.
- Zero waiting publication exports; ordinary timer active/waiting. Completed sync
  4659 and source bank matched SHA256
  `9161a6f4b352da1556966ccfcaf84462dd7cd5e2541a419aa525849320583786`.
  These are historical receipts, never expected values for a future publication.

The full module export was screened for leakage, with identified candidates reviewed
against exported task context and selected source renders. This was not independent
human review, full-PDF inspection or answer recertification of all 3,930 questions.
Existing source defects, holds and separate explanation/scheme work remain separate.

# Finna Fast AI Question-Solving, Correction, Classification & Filter Guide

> **Purpose:** Single-file operational guide for AI models (Antigravity, Claude Code, Codex, Gemini, ChatGPT) and the owner to **solve answers, record provisional solutions over wrong official keys, classify/tag questions for filters, and repair transcription/source defects** in fast **50–100 question atomic batches (~2–4 min/wave)** instead of 1-by-1 loops (~40+ min/wave).
>
> **Policy authorities:** `docs/QUESTION-REVIEW-RULES.md` (`study-review-v2`), `docs/QUESTION-TAGGING-RULES.md`, and `docs/PUBLIC-ANSWER-LANGUAGE.md`.

---

## Why Old AI Runs Were Slow (and the 5 Speed Fixes)

| Old Bottleneck | Old Cost (50 Qs) | Fast Workflow Fix | New Cost (50 Qs) |
|---|---:|---|---:|
| Running `sync-bank.sh` once per question (`bank-review-worker.py` timer) | ~25–40 min | Publish **50–100 answers/repairs** (or **up to 1,000 tags**) in **1 atomic sync** via `publish-owner-review-batch.py` | **~30 sec** |
| Querying `v_bank_answer_status` directly | 7.0–8.5 s per query | Query `bank_answer_status_cache` (migration `0147`, trigger-synced) | **~25 ms** |
| Reading 170+ KB of legacy handoff docs | 5–10 min + huge context | Read **this file** + `QUESTION-REVIEW-RULES.md` (and `QUESTION-TAGGING-RULES.md` for tagging) | **< 20 sec** |
| Solving 1 question per turn & re-opening the same PDF 20× | 200+ tool calls | **Group batches by `paper_id`** (inspect PDF once per paper) + solve **25 Qs/turn** (or 4 parallel subagents) | **2–4 turns** |
| Per-item shell loops (`prepare` → `draft` → `check` → `publish`) | 250 CLI calls | 1 batch export → 1 verification pass → 1 batch stage → 1 atomic publish | **4 commands** |

---

## Pick the Right Correction Lane (Never Mix Lanes in One Patch)

| Lane | What It Fixes | Batch Limit / Sync | Primary Mechanism |
|---|---|---:|---|
| **1. Answer & Explanation Solving** | Missing answers, `needs-review`, missing explanations | 50 (UI) / 100 (CLI) | Control Centre **`AI Solve`** (`/api/admin/cc/solver/*`) or `publish-owner-review-batch.py` |
| **2. Wrong Official Keys (Keep Key + Provisional Solution)** | Examiner official key is factually wrong or disputed | 50 (UI) / 100 (CLI) | `preserve_official_key = true` via `/api/admin/cc/solver/apply` or `/api/admin/bank/questions/{id}/answer-decision` |
| **3. Classification & Filter Tagging** | Subject / Topic / Subtopic, Related tags, Period, Region, Time behavior, CA relevance | 20/chunk (UI) / **up to 1,000** (CLI) | Control Centre Bulk **`Edit tags`** or `publish-owner-review-batch.py --taxonomy-run` |
| **4. Source, OCR, Option & Defect Repairs** | Typos, broken options, missing direction/passage, page/qnum, clearing `duplicate-options` / `unresolved-source` | 100 (CLI) | `operator_maintenance.queue_source_batch` + `publish-owner-review-batch.py` |
| **5. Filter & Coverage Audit** | Making sure every solved/corrected Q appears cleanly in learner & admin filters | Instant SQL check | `bank_answer_status_cache`, `question_classifications`, `bank_paper_profiles`, `bank_question_contexts` |

---

## Step 0 — Always Check Live Oracle State First (< 1s)

Check Oracle free disk (`>= 10 GB` required), waiting publications, and real live backlog counts before choosing a batch:

```bash
ssh ubuntu@152.67.31.231 "df -h / /srv/study && sudo -u postgres psql -d mpsc -c \"
SELECT state, count(*) FROM bank_publications WHERE state IN ('exported','failed') GROUP BY 1;
SELECT answer_status, count(*) FROM bank_answer_status_cache GROUP BY 1 ORDER BY 2 DESC;
SELECT
  count(*) FILTER(WHERE q.type='mcq' AND q.status='live' AND q.answer_text IS NULL AND qc.subject_id IS NOT NULL) AS missing_answer_ready,
  count(*) FILTER(WHERE q.type='mcq' AND q.status='live' AND NULLIF(btrim(q.explanation),'') IS NULL AND q.answer_text IS NOT NULL) AS missing_expl_ready,
  count(*) FILTER(WHERE q.status='live' AND qc.subject_id IS NULL) AS missing_subject,
  count(*) FILTER(WHERE q.status='live' AND qc.subject_id IS NOT NULL AND NULLIF(qc.topic_id,'') IS NULL) AS missing_topic,
  count(*) FILTER(WHERE q.source_defect IS NOT NULL OR q.key_disputed) AS source_or_key_issues,
  count(*) FILTER(WHERE q.status='held') AS held_total
FROM canonical_questions q
LEFT JOIN question_classifications qc ON qc.question_id=q.id AND qc.review_status='approved';
\""
```

> **Stop & reconcile first** if `bank_publications` shows any `exported` or `failed` rows, or if Oracle free disk is `< 10 GB`.

---

## Lane 1 — Fast Answer Solving & Explanations

### Option 1A — Browser Control Centre (Fastest for Owner + ChatGPT / Gemini Chat)
1. Open `https://study.hawayu.in/admin/questions` and filter to `Missing answer`, `Needs review`, `Missing explanation`, `Official keys`, or any **Exam / Paper / Subject**.
2. Click **`AI Solve`** next to `Filters` (or check rows and click **`AI Solve (N)`**).
3. Choose **`10` / `25` / `50 Qs`**:
   - **Free ChatGPT / Gemini Copy-Paste:** Click **`Copy Prompt`** → paste into ChatGPT or Gemini → paste the JSON reply back → review diff table → click **`Publish N verified answers`** → click **`Load next 50 questions →`**.
   - **Built-in 1-Click AI API:** Click **`Auto-Solve 25 Qs via API`** (enabled automatically once `SOLVER_GEMINI_API_KEY` or `SOLVER_OPENAI_API_KEY` is in `/etc/mpsc/db.env`).
4. For 1 question inside the Editor: click **`AI / Chat Solve`** next to `Show source` → copy/paste reply → auto-fills option + explanation → press **`⌘↵`**.

### Option 1B — AI Coding Agent Batch (50–100 MCQs in 1 Atomic Sync)
1. Export 50–100 clean MCQs **grouped by `paper_id`** so each PDF is opened once per paper:
   ```bash
   ssh ubuntu@152.67.31.231 "sudo -u postgres psql -d mpsc -qtA -c \"
   SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) FROM (
     SELECT q.id AS canonical_id, a.id AS appearance_id, a.paper_id, a.qnum, a.page,
            p.exam_name AS paper_title, p.year, qc.subject_id, qc.subject_label,
            q.question, q.direction, q.passage, q.options,
            q.answer_text, q.answer_source, bs.answer_status, q.explanation,
            a.has_diagram, a.figure_image
     FROM canonical_questions q
     JOIN bank_answer_status_cache bs ON bs.id = q.id
     JOIN question_classifications qc ON qc.question_id = q.id AND qc.review_status = 'approved'
     JOIN appearances a ON a.canonical_id = q.id AND a.is_primary
     JOIN papers p ON p.id = a.paper_id
     WHERE q.type = 'mcq' AND q.status = 'live'
       AND NOT q.key_disputed
       AND q.source_defect IS DISTINCT FROM 'duplicate-options'
       AND q.source_defect IS DISTINCT FROM 'unresolved-source'
       AND (NOT a.has_diagram OR NULLIF(btrim(a.figure_image),'') IS NOT NULL)
       AND valid_scoring_options(q.options)
       AND NOT EXISTS (
         SELECT 1 FROM bank_contributions bc
         WHERE bc.canonical_id = q.id AND bc.state IN ('accepted','publishing')
       )
       AND q.answer_text IS NULL   -- swap for: bs.answer_status = 'needs-review'  OR  missing explanation
     ORDER BY a.paper_id, a.page NULLS LAST, a.qnum_seq NULLS LAST, q.id
     LIMIT 100
   ) t;
   \"" > /tmp/finna_batch.json
   ```
2. Solve in **25-question chunks** (or 4 parallel subagents × 25 Qs):
   - Always verify arithmetic, ratios, percentages, sequences, and logic with Python.
   - For `needs-review`, test the existing answer first; preserve it if valid, change only with proof.
   - Skip and report any question with missing context/diagram, duplicate options, or genuine ambiguity — never guess.
   - Write concise, accurate learner explanations (`>= 20` chars) with **zero AI/model/batch text**.
3. Stage all 1–100 items together and publish in **ONE atomic sync** (see **Atomic Publish Protocol** below).

---

## Lane 2 — Wrong Official Keys (Keep Official Key + Save Provisional Solution)

Official examiner keys can sometimes be factually wrong (misprints, bad board keys, or unresolved objections). Finna has a **built-in dual-answer provision** (`preserve_official_key = true` + `app/services/answer_comparison.py`) so you **never lose the official examiner record** AND **still give learners the verified provisional solution**:

### How It Works
When an AI or owner independently solves an official-keyed question (`answer_source IN ('official', 'key')`) and proves the official key is wrong:
1. **Solve blind first** (do not bias the solver toward the printed key; compare only after solving).
2. **Never overwrite `answerSource = 'official'/'key'` or delete `answerKeyRef`.**
3. **Submit with `preserve_official_key = true`** (via Control Centre **`AI Solve`** → **`Approve provisional on conflicts (N)`**, single Editor → *Keep official key*, or API `POST /api/admin/cc/solver/apply` / `POST /api/admin/bank/questions/{id}/answer-decision`):
   - **Official key stays intact** (`answerIndex`, `answerSource = 'official'/'key'`, `answerKeyRef` untouched).
   - **Provisional worked solution is published alongside it:**
     `Reviewed solution (unofficial): <Option>. <Worked explanation> Official key retained: <Official Option>. The answers differ; this question is held from scoring.`
   - **Dual comparison activates automatically** (`answer_comparison.py` surfaces `official` vs `solution` with `relation = 'disagree'`).
   - **Audit & scoring protection:** Logs `admin_solution_key_conflict` in `contribution_events`, saves a `provisional-over-official` snapshot in `question_revisions`, and places a scoring hold (`status = 'held'`) so learners aren't unfairly penalized by a disputed official key.
4. **If the board later issues a revised final key:** Register the final official key PDF in **Questions › PDF Library** and map it via **Answer Evidence › Official key PDF** to lift the hold cleanly.

---

## Lane 3 — Fast Classification, Taxonomy & Filter Metadata

Every learner and admin filter (`Subject`, `Topic`, `Subtopic`, `Exam`, `Paper`, `Year`, `Period`, `Region`, `Time behavior`, `Current affairs relevance`) depends on clean registry-bound metadata.

### Active Taxonomy Registry (Always Pull Live IDs — Never Invent Slugs)
```bash
ssh ubuntu@152.67.31.231 "sudo -u postgres psql -d mpsc -qtA -c \"
SELECT json_agg(row_to_json(t)) FROM (
  SELECT id, level, parent_id, label, version FROM review_taxonomy WHERE active ORDER BY id
) t;
\"" > /tmp/finna_taxonomy.json
```

### Rules for Fast Batch Classification
1. **Check the shared tagging queue first:** Run `python3 scripts/tagging-work.py status` (see `docs/QUESTION-TAGGING-RULES.md`) so workers never collide on the same packet.
2. **Valid hierarchy only:** Every `subject_id` must have `level='subject'`, `topic_id` must have `parent_id = subject_id`, `subtopic_id` must have `parent_id = topic_id`.
3. **Primary vs Related tags:** Put the dominant exam syllabus subject/topic in `classification` (`is_primary = true`), and secondary cross-subject tags (e.g., Economy + Current Affairs) in `relatedClassifications` (`question_topic_links`).
4. **Standalone / General questions:** Leave as `Intentionally unclassified` only when deliberately created outside exam papers; exam-paper questions should always have an approved `subject_id` + `topic_id`.
5. **Fast Batch Publishing for Tags:**
   - **Control Centre UI:** In **Questions**, select any number of rows (`X`), click gold **`Edit tags`** (`Replace subject/topic`, `Add tag`, or `Remove tag`). Selections over 20 auto-chunk into atomic 20-item batches.
   - **CLI Bulk Scale (up to 1,000 items in 1 atomic sync!):** Freeze a SHA-verified taxonomy run JSON and run `publish-owner-review-batch.py --publications /tmp/pub_ids.json --taxonomy-run /tmp/run.json`.

### Additional Filter Metadata Tables (Keep Clean for Search & Filters)
| Filter in Web / Admin | Authoritative Table & Column | Values / Rules |
|---|---|---|
| Subject / Topic / Subtopic | `question_classifications` + `question_topic_links` | Active `review_taxonomy` IDs (`review_status = 'approved'`) |
| Answer status (`official`, `verified`, `needs-review`, `unsolved`, `written`) | `bank_answer_status_cache` (auto-synced from `v_bank_answer_status`) | Trigger-maintained automatically — never edit manually |
| Exam & Paper & Year | `bank_exam_papers`, `collection_papers`, `papers.year` | Bound to registered paper IDs (`allow_browse = true`) |
| Era / Period (`legacy`, `current`, `unknown`) | `bank_paper_profiles.period` | Set per paper in **Modules & exams** or `bank_organization` |
| Region / Time behavior / Current Affairs | `bank_question_contexts` (`payload->>'region'`, `payload->>'time_behavior'`, `current_affairs_relevance`) | `time_behavior`: `static` / `dated-event` / `changes-over-time`; `current_affairs_relevance`: `relevant` / `irrelevant` / `not-reviewed` |
| Retired Difficulty | `canonical_questions.difficulty` | Always `NULL` (retired learner field; never re-populate) |

---

## Lane 4 — Source, OCR, Option & Defect Repairs

Fix source problems **before** verifying answers (never certify an answer on a corrupted stem or duplicate option):

1. **Patch kinds supported by `operator_maintenance.queue_source_batch` (1–100 items in 1 atomic sync):**
   - `transcription`: repair `question`, `direction`, `questionMarkup`, `optionsMarkup`, `passage`, `options`, `hasDiagram`, `figureImage` (and remap `answerIndex` **only** to the identical existing answer text).
   - `source_reference`: fix `page` and `qnum` against the registered PDF.
   - `defect`: flag `sourceDefect = 'unresolved-source'` on genuinely broken unanswered items, OR clear obsolete `duplicate-options` / `unresolved-source` flags after the underlying options/text are fixed (`disputeNote >= 20` chars required).
2. **Every source repair must cite the exact registered paper PDF** (`review_documents.id`, `sha256`, physical `page`).
3. **Order of operations for a broken question:**
   1. Publish `transcription` / `source_reference` / `defect` clearance first (Batch 1).
   2. After live readback confirms clean text/options, publish the verified `answer` + `explanation` (Batch 2).

---

## Atomic Single-Sync Publish Protocol (CLI — ~30s for up to 100 Items)

Instead of letting `ism-oracle-bank-review.timer` run `sync-bank.sh` 100 separate times (~50 min):

```bash
# 1. Pause Oracle bank-review timer and wait if a run is currently active
ssh ubuntu@152.67.31.231 "sudo systemctl stop ism-oracle-bank-review.timer && sudo systemctl is-active ism-oracle-bank-review.service || true"

# 2. Dry-run the 1–100 exported publication IDs (checks all hashes, manifests, locks & options)
ssh ubuntu@152.67.31.231 "sudo bash -c 'cd /srv/study/workshop/india-study-map-app && ISM_DB_TRANSPORT=local /srv/api/.venv/bin/python scripts/publish-owner-review-batch.py --publications /tmp/pub_ids.json --dry-run'"

# 3. Execute ONE atomic JSON write + ONE sync-bank.sh + full live readback verification
ssh ubuntu@152.67.31.231 "sudo bash -c 'cd /srv/study/workshop/india-study-map-app && ISM_DB_TRANSPORT=local /srv/api/.venv/bin/python scripts/publish-owner-review-batch.py --publications /tmp/pub_ids.json'"

# 4. ALWAYS restart the Oracle timer immediately afterward
ssh ubuntu@152.67.31.231 "sudo systemctl start ism-oracle-bank-review.timer"
```

---

## Lane 5 — Post-Batch Filter & Parity Verification (< 1s)

Run after any batch to confirm every updated question is live, searchable, and properly indexed in filters:

```bash
ssh ubuntu@152.67.31.231 "sudo -u postgres psql -d mpsc -c \"
SELECT id, bank_checksum, finished_at FROM sync_log WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1;
SELECT answer_status, count(*) FROM bank_answer_status_cache GROUP BY 1 ORDER BY 2 DESC;
SELECT count(*) AS open_conflicts FROM contribution_events WHERE action='admin_solution_key_conflict' AND created_at > now() - interval '24 hours';
\""
```

---

## Ready-to-Paste Prompts for Any AI Model

### Prompt A — Fast Answer Solving (Including Provisional Solutions Over Wrong Official Keys)
```text
Follow docs/AI-FAST-SOLVING-WORKFLOW.md and docs/QUESTION-REVIEW-RULES.md.

Task: Solve and publish [50 / 100] MCQs from the [missing-answer / needs-review / missing-explanation / official-key audit] queue (scope: [exam / subject / paper or all]).

Rules:
1. Check Oracle disk (>= 10 GB), waiting publications, and backlog via bank_answer_status_cache first.
2. Export 1 paper-grouped batch of [50 / 100] clean MCQs; solve in 25-Q chunks (use parallel subagents if available; verify all math/logic with Python).
3. Official keys can be wrong: solve blind first. If verified proof contradicts an official key (answer_source IN ('official','key')), NEVER overwrite the official key — instead save a provisional worked solution with preserve_official_key=true (retains official key, publishes provisional solution alongside it, logs admin_solution_key_conflict, and holds scoring).
4. Never guess on defective/ambiguous stems or missing diagrams — drop and list those IDs separately for Lane 4 source repair.
5. Write concise, accurate learner explanations (>= 20 chars) with zero AI/model/batch labels.
6. Publish via ONE atomic sync (publish-owner-review-batch.py --dry-run then live, pausing & restoring ism-oracle-bank-review.timer) or /api/admin/cc/solver/apply for provisional official-key overrides.
7. Report exact counts: published verified, provisional over official-key conflicts, skipped/defective IDs, live bank_sha256, and remaining backlog.
```

### Prompt B — Fast Classification, Filter Tagging & Source Cleanup
```text
Follow docs/AI-FAST-SOLVING-WORKFLOW.md (Lanes 3–5) and docs/QUESTION-TAGGING-RULES.md.

Task: Classify / repair [100] questions from the [missing-subject / missing-topic / invalid-tags / source-defect / filter-metadata] queue (scope: [exam / paper / subject]).

Rules:
1. Check `python3 scripts/tagging-work.py status` and live Oracle state first. Pull active IDs from `review_taxonomy WHERE active` — never invent taxonomy slugs.
2. Keep classification, source/transcription repairs, and answer decisions in separate clean patches.
3. For source/OCR/option defects, cite the exact registered paper PDF (`review_documents.id`, `sha256`, physical `page`) and publish via `operator_maintenance.queue_source_batch` + 1 atomic `publish-owner-review-batch.py` sync.
4. For filter readiness, populate primary `classification`, secondary `relatedClassifications` where cross-topic, and `bank_question_contexts` (`region`, `time_behavior`, `current_affairs_relevance`) where applicable. Keep `difficulty` NULL.
5. Report exact published counts, skipped/ambiguous IDs, live bank_sha256, and filter verification counts.
```

---

## Running 3 Codex CLI Accounts in Parallel (3× Speed, Zero Lock Conflicts)

With `codex-cli 0.162.0` and 3 ChatGPT Plus/Pro accounts, isolate each account via `CODEX_HOME` + `--no-daemon` (so they do not collide on the shared app-server daemon):

### One-Time Setup (Sign In Each Account Once)
```bash
mkdir -p ~/.codex-1 ~/.codex-2 ~/.codex-3
# Account 1 (or reuse existing ~/.codex)
CODEX_HOME=~/.codex-1 codex --no-daemon login
# Account 2 (sign in with ChatGPT account #2 in browser)
CODEX_HOME=~/.codex-2 codex --no-daemon login
# Account 3 (sign in with ChatGPT account #3 in browser)
CODEX_HOME=~/.codex-3 codex --no-daemon login

# Verify all 3 accounts are authenticated
for d in ~/.codex-1 ~/.codex-2 ~/.codex-3; do echo "=== $d ==="; CODEX_HOME="$d" codex --no-daemon login status; done
```

### The `3 Solvers + 1 Publisher` Architecture (Critical Rule!)
- **NEVER run `publish-owner-review-batch.py` / `sync-bank.sh` from 2 Codex terminals at the same time** — Oracle has a single `bank_lock`, so parallel publishers collide and fail.
- **DO run all 3 Codex accounts in parallel for solving / classifying / auditing**, writing to 3 separate JSON files, then run **1 atomic publish pass** per 100-item file (~30 sec each):
  - **Terminal 1 (`CODEX_HOME=~/.codex-1`):** Export & solve **Batch 1** (e.g. `OFFSET 0 LIMIT 100`, or Subject A) → write `/tmp/finna_solved_1.json` (read-only on Oracle; **do NOT publish**).
  - **Terminal 2 (`CODEX_HOME=~/.codex-2`):** Export & solve **Batch 2** (`OFFSET 100 LIMIT 100`, or Subject B) → write `/tmp/finna_solved_2.json` (read-only on Oracle; **do NOT publish**).
  - **Terminal 3 (`CODEX_HOME=~/.codex-3`):** Export & solve **Batch 3** (`OFFSET 200 LIMIT 100`, or Official-Key Conflict Audit / Classification) → write `/tmp/finna_solved_3.json` (read-only on Oracle; **do NOT publish**).
  - **Terminal 1 (Publisher pass):** Stage & publish `/tmp/finna_solved_1.json`, then `_2.json`, then `_3.json` one by one via `publish-owner-review-batch.py` (~30s sync × 3 = **300 questions published in ~90s of sync time**).

### Optional Shell Shortcuts (Add to `~/.bashrc`)
```bash
alias codex1='CODEX_HOME="$HOME/.codex-1" codex --no-daemon -C /home/hruaia/workspace/projects/personal/finna'
alias codex2='CODEX_HOME="$HOME/.codex-2" codex --no-daemon -C /home/hruaia/workspace/projects/personal/finna'
alias codex3='CODEX_HOME="$HOME/.codex-3" codex --no-daemon -C /home/hruaia/workspace/projects/personal/finna'
```

---

## 8 Non-Negotiable Safety Guardrails (Never Skip for Speed)

1. **Never patch `canonical_questions` directly with SQL** — every content change flows through `mpsc_bank_v2.json` under `bank_lock` + `sync-bank.sh`.
2. **Never delete or overwrite official examiner keys** — when an official key is wrong, use `preserve_official_key = true` to retain the official key AND publish the provisional worked solution alongside it (with scoring hold).
3. **Never invent taxonomy IDs** — only use active IDs from `review_taxonomy WHERE active`.
4. **Never certify answers on broken stems/options** — repair source/transcription first (Lane 4), then solve (Lane 1).
5. **Never guess to finish a batch** — drop ambiguous/diagram-missing items and report their IDs.
6. **Never leak AI/model/batch text into learner explanations** — keep tool/model attribution strictly in audit metadata.
7. **Never publish when Oracle free disk `< 10 GB`** (`df -h / /srv/study`) or bypass `bank_lock` / protection baselines.
8. **Always restore `ism-oracle-bank-review.timer`** after CLI batch publishing and verify live readback (`sync_log.bank_checksum == output_sha256`).

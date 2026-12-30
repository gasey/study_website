# SSC Exam Branch — Guardrails & Official Examination Schemes

**Authority document for Finna's SSC exam branch (`exam_scope_id = 'ssc'`, `board = 'ssc'`).**  
**Official source portal:** `https://ssc.gov.in/`  
**Schemes verified against published SSC notices:** `2026-12-29`  
**Bank import & rollout prerequisites:** `docs/sscplan.md` and `docs/SSC-EXAM-BRANCH-PLAN.md`

This reference establishes the non-negotiable engineering and editorial guardrails for Staff Selection Commission (SSC) examinations on Finna, documents the official exam patterns and syllabi for all 7 core SSC examinations (plus preserved superseded legacy patterns), and defines the admin scheme templates in `api/app/data/exam-scheme-templates.json`.

---

## 1. Six Non-Negotiable SSC Guardrails (S1–S6)

Every database migration, bank sync, scheme template, backend query, and frontend/mobile surface touching SSC must satisfy all six guardrails below.

### S1 — Strict Scope & Board Isolation (Zero MPSC Leakage)
- SSC lives strictly under `exam_scope_id = 'ssc'` and `board = 'ssc'`.
- Never surface SSC compilations, papers, or questions inside MPSC views, MPSC `subject-wise-practice`, MPSC mocks, or the `"all"` scope while `launch_enabled = false`.
- Never canonically merge MPSC and SSC questions even when static GK stems overlap. Record cross-exam overlaps as duplicate links in `dupe_candidates` only, preserving independent paper provenance and scope boundaries.

### S2 — Honest Source & Answer Provenance
- Coaching and topic-wise compilation answers (such as the 11 SSC PYQ DOCX files) must stay `answer_source = 'derived'` and be shown honestly as worked/unofficial practice answers — never labeled `official_key` and never admitted to `as_mock = true` / `v_scorable` scored mocks.
- Only sitting-verified official SSC answer keys (linked to an inspected official SSC paper/sitting) may enter official-key scored mocks.
- Every admin scheme template in `api/app/data/exam-scheme-templates.json` ships as `state = 'draft'`, `source_checked = false`, and `source_sha256 = null` until an editor verifies the exact recruitment notification PDF, checksum, and evidence page.

### S3 — Zero Cross-Exam Scheme Inheritance & Historical Preservation
- Never copy marks per question, total durations, sectional timers, or negative-marking fractions from one SSC exam to another (for example, SSC GD uses `-0.25` on `+2` = `1/8`, SSC MTS Session 1 has `0` negative marking while Session 2 uses `-1` on `+3` = `1/3`, and SSC CGL/CHSL Tier-I use `-0.50` on `+2` = `1/4`).
- Preserve superseded historical schemes under distinct `schemeId`s without overwriting current schemes or silently migrating learner progress:
  - `ssc-cgl-2023-legacy` preserves the 2022–23 Tier-II Paper-III (AAO General Studies — Finance & Economics).
  - `ssc-cpo-2024-legacy` preserves the pre-revision 200-question Paper-I and 200-question English-only Paper-II.

### S4 — SSC Syllabus-Scope & Mizo Protection Parity
- General SSC examinations (`CGL`, `CHSL`, `MTS`, `GD`, `CPO`, `Stenographer`) stay strictly within general syllabus subjects: `reasoning-and-aptitude`, `general-knowledge`, `general-studies` (and its national/world child topics), `science`, `mathematics`, `english` (and its child topics), and `computer-science`.
- **Never** tag SSC questions with `mizo`, retired `general-studies/mizoram`, `mizoram-administration-and-law`, or unrelated specialist tags (`dental`, `medicine`, `agriculture`, `animal-husbandry`, etc.).
- Technical engineering subjects belong strictly to `SSC JE` branches (`Civil & Structural`, `Electrical`, `Mechanical`).
- `Statistics` belongs strictly to `SSC CGL` Tier-II Paper-II (Junior Statistical Officer — JSO).
- Until dedicated SSC technical/specialist taxonomy paths are approved in `review_taxonomy`, those scheme sections keep `paths: []` rather than overloading unrelated general subjects.

### S5 — Multi-Tier, Session-Split & Qualifying Integrity
- Preserve qualifying vs. merit boundaries explicitly in both scheme metadata (`counts_for_merit`) and scoring/reporting views:
  - **CGL Tier-I** and **CHSL Tier-I** are qualifying screening stages (`counts_for_merit = false`).
  - **MTS Session 1** (Numerical & Mathematical Ability + Reasoning) is qualifying with **zero negative marking** (`negative_fraction = 0`, `counts_for_merit = false`), whereas **Session 2** (General Awareness + English) is merit-deciding (`+3 / -1`, `negative_fraction = 0.3333`, `counts_for_merit = true`).
  - **Computer Knowledge** modules (CGL Tier-II Section III Module I, CHSL Tier-II Section III Module I), **DEST / Typing Tests**, **Stenography Skill Tests**, and **PET / PST / DME** stages are strictly qualifying (`counts_for_merit = false`) and must never be summed into merit totals.
- Respect mandatory sectional timers where prescribed by SSC notices (e.g., CHSL Tier-I 15-min sectional timers, CPO revised Paper-I 15-min sectional timers and Paper-II 20/20/20/60-min sectional timers, CGL/CHSL Tier-II 60/60/15-min section timers).

### S6 — Shared Finna Content Guardrails
All existing Finna learner-content guardrails apply identically to SSC:
1. **Human-Voice & Zero-AI-Mention Guardrail** (`docs/HUMAN-VOICE-GUARDRAIL.md`, enforced by `api/tests/test_human_voice_guardrail.py`): zero AI, LLM, or model/provider mentions in any learner-facing UI, explanation, revision guide, or scheme copy.
2. **Complete-Question Presentation Guardrail** (`CLAUDE.md` #4): every published MCQ is self-contained with populated `passage`, `<u>...</u>` `questionMarkup` for underlined targets, and explicit section `direction` for bare-sentence grammar/vocabulary items.
3. **Duplicate-Options Policy** (`CLAUDE.md` #5): hold OCR/symbol-loss duplicate options for repair; credit matching option text cleanly on genuine printed duplicates.

---

## 2. Master Official Scheme Comparison Table (All 7 SSC Exams)

*Checked `2026-12-29` against official SSC recruitment notices published on `https://ssc.gov.in/`. Confirm exact recruitment-year notification PDFs and SHA-256 checksums before marking any scheme `verified`.*

| # | Exam | Stage / Paper | Qs | Max Marks | Duration & Timers | Marking (+ / − & Fraction) | Merit / Qualifying | Legacy Preserved |
|---|---|---|---|---|---|---|---|---|
| 1 | **SSC CGL** (`ssc-cgl-2025`) | Tier-I CBT | 100 | 200 | 60m | `+2 / -0.50` (`1/4`) | **Qualifying** | `ssc-cgl-2023-legacy` (includes Paper-III AAO Finance & Economics) |
| | | Tier-II Paper-I Sec I (Math 30 + Reas 30) | 60 | 180 | 60m (sectional) | `+3 / -1` (`1/3`) | **Merit** | |
| | | Tier-II Paper-I Sec II (Eng 45 + GA 25) | 70 | 210 | 60m (sectional) | `+3 / -1` (`1/3`) | **Merit** | |
| | | Tier-II Paper-I Sec III Mod I (Computer) | 20 | 60 | 15m (sectional) | `+3 / -1` (`1/3`) | **Qualifying** | |
| | | Tier-II Paper-I Session II (DEST) | — | — | 15m | Skill standard | **Qualifying** | |
| | | Tier-II Paper-II (JSO — Statistics) | 100 | 200 | 120m | `+2 / -0.50` (`1/4`) | **Merit (JSO)** | |
| 2 | **SSC CHSL** (`ssc-chsl-2025`) | Tier-I CBT | 100 | 200 | 60m (4 × 15m sectional) | `+2 / -0.50` (`1/4`) | **Qualifying** | — |
| | | Tier-II Session I Sec I (Math 30 + Reas 30) | 60 | 180 | 60m (sectional) | `+3 / -1` (`1/3`) | **Merit** | |
| | | Tier-II Session I Sec II (Eng 40 + GA 20) | 60 | 180 | 60m (sectional) | `+3 / -1` (`1/3`) | **Merit** | |
| | | Tier-II Session I Sec III Mod I (Computer) | 15 | 45 | 15m (sectional) | `+3 / -1` (`1/3`) | **Qualifying** | |
| | | Tier-II Session II (Skill / Typing Test) | — | — | 15m DEO / 10m LDC-JSA | Skill standard | **Qualifying** | |
| 3 | **SSC MTS & Havaldar** (`ssc-mts-2025`) | Session 1 (Math 20 + Reas 20) | 40 | 120 | 45m | `+3 / 0` (**`0` negative**) | **Qualifying** | — |
| | | Session 2 (GA 25 + Eng 25) | 50 | 150 | 45m | `+3 / -1` (`1/3`) | **Merit** | |
| | | Havaldar PET / PST | — | — | Event-based | Physical standard | **Qualifying** | |
| 4 | **SSC GD Constable** (`ssc-gd-2025`) | CBT (Reas 20 + GK 20 + Math 20 + Eng/Hi 20) | 80 | 160 | 60m | `+2 / -0.25` (**`1/8`**) | **Merit** | — |
| | | PET / PST + DME / RME | — | — | Event-based | Physical / Medical | **Qualifying** | |
| 5 | **SSC CPO** (`ssc-cpo-2025`) | Paper-I CBT (Revised) | 100 | 100 | 60m (4 × 15m sectional) | `+1 / -0.25` (`1/4`) | **Merit** | `ssc-cpo-2024-legacy` (200-Q Paper-I + 200-Q English Paper-II) |
| | | PET / PST | — | — | Event-based | Physical standard | **Qualifying** | |
| | | Paper-II CBT (Revised: 20/20/20/100) | 160 | 320 | 120m (20/20/20/60m) | `+2 / -0.50` (`1/4`) | **Merit** | |
| | | DME / RME | — | — | Event-based | Medical standard | **Qualifying** | |
| 6 | **SSC JE** (`ssc-je-2025`) | Paper-I CBT (Reas 50 + GA 50 + Engg 100) | 200 | 200 | 120m | `+1 / -0.25` (`1/4`) | **Merit** | — |
| | | Paper-II CBT Objective (Branch-Specific) | 100 | 300 | 120m | `+3 / -1` (`1/3`) | **Merit** | |
| 7 | **SSC Stenographer** (`ssc-steno-2025`) | CBT (Reas 50 + GA 50 + Eng 100) | 200 | 200 | 120m | `+1 / -0.25` (`1/4`) | **Merit** | — |
| | | Skill Test (10m dictation + transcription) | — | — | 10m dictation | Gr C 100 WPM / Gr D 80 WPM | **Qualifying** | |

---

## 3. Detailed Official Scheme Breakdown (All 7 Exams + 2 Legacy Schemes)

### 3.1 SSC CGL — Combined Graduate Level Examination
- **Template IDs:** `ssc-cgl-2025` (`period: "current"`), `ssc-cgl-2023-legacy` (`period: "legacy"`)
- **Official source note:** Combined Graduate Level Examination Notice (`https://ssc.gov.in/`, checked `2026-12-29`).
- **Tier-I (CBT — Qualifying):**
  - 100 MCQs, 200 marks, 60 minutes (80 minutes for eligible scribe candidates).
  - Marking: `+2` correct, `-0.50` wrong (`negative_fraction: 0.25`).
  - Four sections of 25 Qs / 50 marks each: General Intelligence & Reasoning, General Awareness, Quantitative Aptitude, English Comprehension.
  - Marks are used strictly to shortlist candidates for Tier-II (`counts_for_merit: false`).
- **Tier-II Paper-I (Compulsory for all posts):**
  - **Session I — Section I (60m, Merit):** Module I Mathematical Abilities (30 Qs / 90m) + Module II Reasoning & General Intelligence (30 Qs / 90m) = 60 Qs / 180 marks; `+3 / -1` (`negative_fraction: 0.3333`).
  - **Session I — Section II (60m, Merit):** Module I English Language & Comprehension (45 Qs / 135m) + Module II General Awareness (25 Qs / 75m) = 70 Qs / 210 marks; `+3 / -1` (`negative_fraction: 0.3333`).
  - **Session I — Section III, Module I (15m, Qualifying):** Computer Knowledge Test — 20 Qs / 60 marks; `+3 / -1` (`negative_fraction: 0.3333`). Mandatory qualifying (higher standard applies to CPT-designated posts); never merged into the 390-mark Paper-I merit total.
  - **Session II — Section III, Module II (15m, Qualifying):** Data Entry Speed Test (DEST) — 2,000 key depressions in 15 minutes. Qualifying only (`counts_for_merit: false`).
- **Tier-II Paper-II (Junior Statistical Officer — JSO):**
  - Statistics: 100 Qs / 200 marks / 120 minutes; `+2 / -0.50` (`negative_fraction: 0.25`), merit-deciding alongside Paper-I for JSO posts.
- **Preserved Legacy Scheme — `ssc-cgl-2023-legacy`:**
  - Retains **Tier-II Paper-III (General Studies — Finance & Economics)** for Assistant Audit Officer (AAO) / Assistant Accounts Officer posts: 100 Qs / 200 marks / 120 minutes (`+2 / -0.50`, `negative_fraction: 0.25`), split into Part A Finance & Accounts (40 Qs / 80m) and Part B Economics & Governance (60 Qs / 120m). Never overwrite or merge this legacy paper into `ssc-cgl-2025`.

### 3.2 SSC CHSL — Combined Higher Secondary (10+2) Level Examination
- **Template ID:** `ssc-chsl-2025` (`period: "current"`)
- **Official source note:** Combined Higher Secondary (10+2) Level Examination Notice (`https://ssc.gov.in/`, checked `2026-12-29`).
- **Tier-I (CBT — Qualifying):**
  - 100 MCQs, 200 marks, 60 minutes total with **15-minute sectional timers** across the four 25-Q / 50-mark parts (English Language, General Intelligence, Quantitative Aptitude, General Awareness).
  - Marking: `+2 / -0.50` (`negative_fraction: 0.25`), `counts_for_merit: false`.
- **Tier-II (Session I + Session II):**
  - **Session I — Section I (60m, Merit):** Module I Mathematical Abilities (30 Qs / 90m) + Module II Reasoning & General Intelligence (30 Qs / 90m) = 60 Qs / 180 marks; `+3 / -1` (`negative_fraction: 0.3333`).
  - **Session I — Section II (60m, Merit):** Module I English Language & Comprehension (40 Qs / 120m) + Module II General Awareness (20 Qs / 60m) = 60 Qs / 180 marks; `+3 / -1` (`negative_fraction: 0.3333`).
  - **Session I — Section III, Module I (15m, Qualifying):** Computer Knowledge Module — 15 Qs / 45 marks; `+3 / -1` (`negative_fraction: 0.3333`), `counts_for_merit: false`.
  - **Session II — Section III, Module II (Qualifying):** Skill Test for Data Entry Operators (15 minutes) / Typing Test for LDC & JSA (10 minutes). Qualifying only (`counts_for_merit: false`).

### 3.3 SSC MTS & Havaldar — Multi-Tasking (Non-Technical) Staff and Havaldar (CBIC & CBN)
- **Template ID:** `ssc-mts-2025` (`period: "current"`)
- **Official source note:** Multi-Tasking (Non-Technical) Staff and Havaldar Examination Notice (`https://ssc.gov.in/`, checked `2026-12-29`).
- **Session 1 (CBT — Qualifying, Zero Negative Marking):**
  - 40 MCQs, 120 marks, 45 minutes: Numerical & Mathematical Ability (20 Qs / 60m) + Reasoning Ability & Problem Solving (20 Qs / 60m).
  - Marking: `+3` correct, **`0` negative marking** (`negative_fraction: 0`). Strictly qualifying (`counts_for_merit: false`); Session 2 is evaluated only for candidates who qualify Session 1.
- **Session 2 (CBT — Merit-Deciding):**
  - 50 MCQs, 150 marks, 45 minutes: General Awareness (25 Qs / 75m) + English Language & Comprehension (25 Qs / 75m).
  - Marking: `+3` correct, **`-1` wrong** (`negative_fraction: 0.3333`). Final MTS merit is prepared solely from Session 2 (`counts_for_merit: true`).
- **Havaldar PET / PST (Qualifying):**
  - Physical Efficiency Test (walking) & Physical Standard Test for Havaldar (CBIC & CBN) posts only (`counts_for_merit: false`).

### 3.4 SSC GD Constable — Constable (GD) in CAPFs, SSF, Rifleman (GD) in Assam Rifles, and Sepoy in NCB
- **Template ID:** `ssc-gd-2025` (`period: "current"`)
- **Official source note:** Constable (GD) Examination Notice (`https://ssc.gov.in/`, checked `2026-12-29`).
- **Computer-Based Examination (CBT — Merit):**
  - 80 MCQs, 160 marks, 60 minutes.
  - Four parts of 20 Qs / 40 marks each:
    - Part A: General Intelligence & Reasoning
    - Part B: General Knowledge & General Awareness
    - Part C: Elementary Mathematics
    - Part D: English / Hindi (candidate selects one language)
  - Marking: `+2` correct, **`-0.25` wrong** (`negative_fraction: 0.125`, i.e., **1/8** — never substitute `0.25` from CGL/CHSL!).
- **PET / PST and DME / RME (Qualifying):**
  - Physical Efficiency Test, Physical Standard Test, and Detailed / Review Medical Examination are strictly qualifying (`counts_for_merit: false`).

### 3.5 SSC CPO — Sub-Inspector in Delhi Police and Central Armed Police Forces (CAPFs)
- **Template IDs:** `ssc-cpo-2025` (`period: "current"`), `ssc-cpo-2024-legacy` (`period: "legacy"`)
- **Official source note:** Sub-Inspector in Delhi Police and CAPFs Examination Notice (`https://ssc.gov.in/`, checked `2026-12-29`).
- **Current Revised Pattern (`ssc-cpo-2025`):**
  - **Paper-I CBT (Merit):** 100 MCQs, 100 marks, 60 minutes with **15-minute sectional timers** across four 25-Q / 25-mark parts (General Intelligence & Reasoning, General Knowledge & General Awareness, Quantitative Aptitude, English Comprehension); `+1 / -0.25` (`negative_fraction: 0.25`).
  - **PET / PST (Qualifying):** Mandatory physical standard and endurance screening between Paper-I and Paper-II (`counts_for_merit: false`).
  - **Paper-II CBT (Merit):** 160 MCQs, 320 marks, 120 minutes with sectional timers:
    - Reasoning: 20 Qs / 40 marks / 20 minutes
    - General Awareness: 20 Qs / 40 marks / 20 minutes
    - Quantitative Aptitude: 20 Qs / 40 marks / 20 minutes
    - English Language & Comprehension: 100 Qs / 200 marks / 60 minutes
    - Marking: `+2 / -0.50` (`negative_fraction: 0.25`).
  - **DME / RME (Qualifying):** Detailed / Review Medical Examination (`counts_for_merit: false`).
- **Preserved Legacy 2024 Pattern (`ssc-cpo-2024-legacy`):**
  - **Paper-I CBT (Merit):** 200 MCQs, 200 marks, 120 minutes (four 50-Q / 50-mark parts: Reasoning, GK/GA, Quantitative Aptitude, English Comprehension); `+1 / -0.25` (`negative_fraction: 0.25`).
  - **PET / PST (Qualifying):** Screening stage (`counts_for_merit: false`).
  - **Paper-II CBT (Merit):** English Language & Comprehension only — 200 MCQs, 200 marks, 120 minutes; `+1 / -0.25` (`negative_fraction: 0.25`).

### 3.6 SSC JE — Junior Engineer (Civil, Mechanical & Electrical)
- **Template ID:** `ssc-je-2025` (`period: "current"`)
- **Official source note:** Junior Engineer (Civil, Mechanical & Electrical) Examination Notice (`https://ssc.gov.in/`, checked `2026-12-29`).
- **Paper-I (CBT — Merit):**
  - 200 MCQs, 200 marks, 120 minutes; `+1 / -0.25` (`negative_fraction: 0.25`).
  - General Intelligence & Reasoning (50 Qs / 50m) + General Awareness (50 Qs / 50m) + General Engineering (100 Qs / 100m — candidate selects Part-A Civil & Structural, Part-B Electrical, or Part-C Mechanical).
- **Paper-II (CBT Objective — Merit):**
  - 100 MCQs, 300 marks, 120 minutes; `+3 / -1` (`negative_fraction: 0.3333`).
  - Discipline-specific objective paper matching candidate's chosen branch (Part-A Civil & Structural, Part-B Electrical, or Part-C Mechanical).

### 3.7 SSC Stenographer Grade 'C' & 'D'
- **Template ID:** `ssc-steno-2025` (`period: "current"`)
- **Official source note:** Stenographer Grade 'C' & 'D' Examination Notice (`https://ssc.gov.in/`, checked `2026-12-29`).
- **Computer-Based Examination (CBT — Merit):**
  - 200 MCQs, 200 marks, 120 minutes; `+1 / -0.25` (`negative_fraction: 0.25`).
  - General Intelligence & Reasoning (50 Qs / 50m) + General Awareness (50 Qs / 50m) + English Language & Comprehension (100 Qs / 100m). Note: **no Quantitative Aptitude / Mathematics section** in Stenographer.
- **Skill Test in Stenography (Qualifying):**
  - 10-minute dictation in English or Hindi: **100 WPM** for Grade 'C' and **80 WPM** for Grade 'D', followed by timed computer transcription (`counts_for_merit: false`).

---

## 4. Full Syllabus Breakdown by Subject & Exam

### 4.1 General Syllabus Subjects (Mapped to Active Finna Taxonomy)

| Subject Area | Approved Finna Taxonomy Paths | Exams Covered | Core SSC Syllabus Scope |
|---|---|---|---|
| **General Intelligence & Reasoning** | `reasoning-and-aptitude` | CGL, CHSL, MTS, GD, CPO, JE, Stenographer | Analogies, similarities & differences, space visualization, spatial orientation, problem solving, analysis, judgment, decision making, visual memory, discrimination, observation, relationship concepts, arithmetical reasoning, figural classification, number/figural series, non-verbal series, coding-decoding, statement-conclusion, syllogisms, Venn diagrams, embedded figures, paper folding/cutting. |
| **General Awareness / General Knowledge** | `general-knowledge`, `general-studies`, `general-studies/indian-history`, `general-studies/geography`, `general-studies/indian-polity`, `general-studies/indian-economy`, `general-studies/environment`, `general-studies/current-affairs`, `science` | CGL, CHSL, MTS, GD, CPO, JE, Stenographer | Indian History (Ancient, Medieval, Modern & Culture), Physical & Indian Geography, Indian Polity & Constitution, Indian Economy & Budget/Schemes, General Science (Physics, Chemistry, Biology up to 10th/12th standard), Environment & Ecology, Static GK (awards, books, sports, international bodies, classical arts), and national/international Current Affairs. **Never** Mizoram-specific `mizo` or `general-studies/mizoram`. |
| **Quantitative Aptitude / Mathematics** | `mathematics` | CGL (Tier-I & II), CHSL (Tier-I & II), MTS (Session 1), GD (Elementary Math), CPO (Paper-I & revised Paper-II) *(excluded from JE & Stenographer)* | **Arithmetic (all 5):** Number systems, HCF/LCM, percentages, ratio & proportion, averages, simple & compound interest, profit/loss/discount, partnership, mixture & alligation, time & distance, time & work. **Advanced Math (CGL, CHSL, CPO):** Algebra, basic surds, linear graphs, geometry (triangles, circles, tangents, polygons), mensuration (2D/3D prisms, cones, cylinders, spheres, pyramids), trigonometry, heights & distances, data interpretation (histograms, pie charts, bar diagrams); CGL/CHSL Tier-II also includes basic statistics & probability. |
| **English Language & Comprehension** | `english`, `english/grammar`, `english/vocabulary`, `english/comprehension`, `english/sentence-correction` | CGL, CHSL, MTS (Session 2), GD (English option), CPO, Stenographer *(excluded from JE)* | Spot the error, fill in the blanks, synonyms/homonyms, antonyms, spellings, idioms & phrases, one-word substitution, sentence improvement, active/passive voice, direct/indirect narration, sentence rearrangement / para-jumbles, cloze passage, and reading comprehension passages (higher weight & editorial/analytical passages in CGL Tier-II, CPO Paper-II, and Stenographer). |
| **Computer Knowledge** | `computer-science` | CGL Tier-II Sec III (20 Qs), CHSL Tier-II Sec III (15 Qs) | Computer basics (CPU, I/O devices, memory organization, backup, ports, Windows Explorer, keyboard shortcuts), MS Office (Word, Excel, PowerPoint), working with internet & email (browsing, searching, downloading/uploading, e-banking), and basics of networking & cyber security (protocols, threats, viruses, malware, firewalls, preventive measures). |

### 4.2 Specialist & Branch-Restricted Subjects (Keep `paths: []` Until Registered)

| Specialist Domain | Restricted Exam & Paper | Scope & Taxonomy Rule |
|---|---|---|
| **Statistics** | `SSC CGL` Tier-II Paper-II (JSO only) | Collection, classification & presentation of statistical data, measures of central tendency & dispersion, moments/skewness/kurtosis, correlation & regression, probability theory, random variables & distributions, sampling theory, statistical inference, ANOVA, time series analysis, index numbers. Keep `paths: []` in scheme templates until an approved `statistics` taxonomy branch exists. |
| **Finance & Economics (AAO — Legacy)** | `SSC CGL` 2022–23 Legacy Tier-II Paper-III (`ssc-cgl-2023-legacy`) | Financial accounting fundamentals, basic accounting concepts, CAG/Finance Commission, micro & macro economics, Indian economic reforms, money & banking, IT in governance. Keep `paths: []` and preserve under `ssc-cgl-2023-legacy` only. |
| **Civil & Structural Engineering** | `SSC JE` Paper-I (Part-A) & Paper-II (Part-A) | Building materials, estimating/costing/valuation, surveying, soil mechanics, hydraulics, irrigation, transportation, environmental engineering, theory of structures, concrete technology, RCC & steel design. Keep `paths: []` until engineering taxonomy paths are approved. |
| **Electrical Engineering** | `SSC JE` Paper-I (Part-B) & Paper-II (Part-B) | Basic concepts, circuit law, magnetic circuits, AC fundamentals, measurement & measuring instruments, electrical machines, fractional kW motors, synchronous machines, generation/transmission/distribution, estimation & costing, utilization of electrical energy, basic electronics. Keep `paths: []` until engineering taxonomy paths are approved. |
| **Mechanical Engineering** | `SSC JE` Paper-I (Part-C) & Paper-II (Part-C) | Theory of machines & machine design, engineering mechanics & strength of materials, properties of pure substances, 1st & 2nd laws of thermodynamics, air standard cycles for IC engines, IC engine performance/combustion/cooling, Rankine cycle, boilers, refrigeration cycles, fluid mechanics & hydraulic machinery, production engineering. Keep `paths: []` until engineering taxonomy paths are approved. |
| **Skill, Typing, Stenography & Physical Tests** | CGL DEST, CHSL Skill/Typing, Stenographer Skill Test, MTS Havaldar / GD / CPO PET-PST & DME | Non-MCQ qualifying stages (`format: "written"`, `counts_for_merit: false`, `marks: null`, `questions: null`, `paths: []`). |

---

## 5. Admin Scheme Templates (`api/app/data/exam-scheme-templates.json`)

All 9 SSC templates live in `api/app/data/exam-scheme-templates.json` alongside the 6 existing MPSC templates and validate strictly against `api/app/services/bank_organization.py` (`Scheme`, `SchemePaper`, `SchemeSection`):

| Template ID | `exam_key` | `period` | State / Verification | Key Guardrail Highlights |
|---|---|---|---|---|
| `ssc-cgl-2025` | `ssc-cgl` | `current` | `draft` / `source_checked: false` | Tier-I qualifying (`0.25`), Tier-II Sec I & II merit (`0.3333`), Computer & DEST qualifying, Paper-II JSO Statistics (`0.25`) |
| `ssc-cgl-2023-legacy` | `ssc-cgl` | `legacy` | `draft` / `source_checked: false` | Preserves Tier-II Paper-III AAO Finance & Economics (100 Qs / 200m / 120m / `0.25`) separately from `ssc-cgl-2025` |
| `ssc-chsl-2025` | `ssc-chsl` | `current` | `draft` / `source_checked: false` | Tier-I qualifying with 15-min sectional timers (`0.25`), Tier-II Sec I & II merit (`0.3333`), Computer & Skill/Typing qualifying |
| `ssc-mts-2025` | `ssc-mts` | `current` | `draft` / `source_checked: false` | Session 1 qualifying with **`negative_fraction: 0`**, Session 2 merit with **`negative_fraction: 0.3333`**, Havaldar PET/PST qualifying |
| `ssc-gd-2025` | `ssc-gd` | `current` | `draft` / `source_checked: false` | CBT 80 Qs / 160m / 60m with **`negative_fraction: 0.125`** (`+2 / -0.25`), PET/PST & DME qualifying |
| `ssc-cpo-2025` | `ssc-cpo` | `current` | `draft` / `source_checked: false` | Revised Paper-I (100 Qs / 100m / 60m, 15-min timers, `0.25`) + PET/PST + Revised Paper-II (160 Qs / 320m / 120m, 20/20/20/60m timers, `0.25`) |
| `ssc-cpo-2024-legacy` | `ssc-cpo` | `legacy` | `draft` / `source_checked: false` | Preserves legacy Paper-I (200 Qs / 200m / 120m, `0.25`) + legacy English-only Paper-II (200 Qs / 200m / 120m, `0.25`) |
| `ssc-je-2025` | `ssc-je` | `current` | `draft` / `source_checked: false` | Paper-I (`0.25`) + Paper-II Objective (`0.3333`); discipline-specific engineering sections hold `paths: []` |
| `ssc-steno-2025` | `ssc-steno` | `current` | `draft` / `source_checked: false` | CBT 200 Qs / 200m / 120m (`0.25`, no Math section) + Qualifying Stenography Skill Test (Gr C 100 WPM / Gr D 80 WPM) |

**Promotion to `verified`:** An admin/owner may flip a saved scheme revision from `draft` to `verified` only after attaching the exact recruitment-year notification `source_url`, `source_sha256`, `evidence_page`, and setting `source_checked: true` (enforced by `Scheme.coherent()` in `api/app/services/bank_organization.py`).

---

## 6. Bank Onboarding Cross-Reference (`docs/sscplan.md` & `docs/SSC-EXAM-BRANCH-PLAN.md`)

Creating SSC scheme templates and guardrails does **not** import the 4,764 SSC PYQ DOCX compilation questions (Science 1,602 · Geography 901 · Static GK 779 · Polity 553 · History 548 · Economy 381). Before any SSC question row enters PostgreSQL or a bank JSON file, complete the prerequisites in `docs/sscplan.md` and `docs/SSC-EXAM-BRANCH-PLAN.md`:

1. **Resolve Owner Decisions D1–D5** (`docs/sscplan.md`):
   - **D1:** Coaching explanation licensing (recommended: import question + options + answer only; hold third-party coaching prose out).
   - **D2:** Answer provenance (`answer_source = 'derived'`, practice only, excluded from official-key scored mocks until sitting-verified keys are obtained).
   - **D3:** Storage topology (separate `ssc_bank_v1.json`, same PostgreSQL database, `exam_scope_id = 'ssc'`).
   - **D4:** Cross-exam overlap with MPSC (link via `dupe_candidates`, never canonical merge).
   - **D5:** Launch visibility (`hidden` or `coming_soon` card until reviewed).
2. **Execute Phases A–F in Order** (`docs/SSC-EXAM-BRANCH-PLAN.md` §5):
   - **Phase A:** Register `exam_scopes` row `ssc` (`launch_enabled = false`, `listing = 'hidden'`) via numbered migration, update `KNOWN_SCOPES` / `KNOWN_EXAM_SCOPES`, pass `test_exam_scope_drift.py`.
   - **Phase B:** Close all multi-exam leaks (`all` → enabled scopes only; restrict `subject-wise-practice` rebuild to `mizoram-recruitment`; audit pool queries; pass the disabled-scope zero-leak test).
   - **Phase C:** Multi-bank sync (`sync-bank.sh` / `bank_to_csv.py` staging MPSC + SSC files together so tag deletes never wipe either bank; extend authority policy, baselines without resetting existing baselines, and backups).
   - **Phase D:** Build & audit `scripts/prepare-ssc-bank.py` directly from the 11 DOCX files as `Compilation` papers with normalized sitting provenance and `review_status = 'pending'`.
   - **Phase E:** Rehearse full import & sync on a disposable restore of the Oracle snapshot; verify MPSC endpoints and counts are byte-for-byte unchanged.
   - **Phase F:** Owner-triggered publication on Oracle under the bank lock, taxonomy review, SSC module setup (`docs/EXAM-MODULE-GUIDELINES.md`), `exam_syllabus` population, and controlled launch.

-- 0184_bank_wide_purity_sweep.sql
-- Whole-Bank Purification Sweep (DIM 1, DIM 2a, DIM 2b, DIM 4).
-- Atomic, 100% idempotent, and safe on both production `mpsc` and fresh test DBs.
--
--   DIM 1 : Reclassify live passage-backed comprehension MCQs misfiled under
--           english/vocabulary or english/grammar -> english/comprehension.
--   DIM 2a: Clear stale internal source-image recovery placeholder `direction`
--           strings on live canonical_questions and matching appearances when
--           no diagram/figure is attached OR when `passage` is already present.
--   DIM 2b: Hold 2 verified missing-figure MCQs whose printed diagrams are not
--           embedded in the bank yet (safe no-op if absent).
--   DIM 4 : Backfill missing appearances.essay_kind on live descriptive
--           composition prompts and ensure canonical_questions.written_kind is
--           set to 'composition' when NULL.

BEGIN;

-- ---------------------------------------------------------------------------
-- DIM 1: Passage-backed comprehension MCQs misfiled in vocabulary / grammar
-- ---------------------------------------------------------------------------
UPDATE question_classifications qc
   SET topic_id       = 'english/comprehension',
       topic_label    = 'Comprehension',
       subtopic_id    = NULL,
       subtopic_label = NULL,
       updated_at     = now()
  FROM canonical_questions q
 WHERE qc.question_id = q.id
   AND qc.topic_id IN ('english/vocabulary', 'english/grammar')
   AND q.status = 'live'
   AND q.type = 'mcq'
   AND NULLIF(TRIM(q.passage), '') IS NOT NULL
   AND q.question ~* '(in the passage|from the passage|according to the passage|used in the passage|above passage)';

-- ---------------------------------------------------------------------------
-- DIM 2a: Stale internal recovery placeholder `direction` strings
-- ---------------------------------------------------------------------------
UPDATE appearances a
   SET direction = NULL
  FROM canonical_questions q
 WHERE a.canonical_id = q.id
   AND q.status = 'live'
   AND a.direction ~* 'Read the printed question and all shared passages, tables and figures in the source image'
   AND (
       NOT EXISTS (
           SELECT 1
             FROM appearances a2
            WHERE a2.canonical_id = q.id
              AND (COALESCE(a2.has_diagram, FALSE) OR NULLIF(TRIM(a2.figure_image), '') IS NOT NULL)
       )
       OR NULLIF(TRIM(COALESCE(a.passage, q.passage)), '') IS NOT NULL
   );

UPDATE canonical_questions q
   SET direction  = NULL,
       updated_at = now()
 WHERE q.status = 'live'
   AND q.direction ~* 'Read the printed question and all shared passages, tables and figures in the source image'
   AND (
       NOT EXISTS (
           SELECT 1
             FROM appearances a
            WHERE a.canonical_id = q.id
              AND (COALESCE(a.has_diagram, FALSE) OR NULLIF(TRIM(a.figure_image), '') IS NOT NULL)
       )
       OR NULLIF(TRIM(q.passage), '') IS NOT NULL
   );

-- ---------------------------------------------------------------------------
-- DIM 2b: Hold 2 verified missing-figure MCQs (no-op if absent in test DBs)
--   - cq_5ce75fc4d7827b5b: je-civil-under-pe-oct-2026-paper-iv-technical-.pdf Q95
--   - cq_087ebfbab5cc8dc2: Asst Controller of Mines 2022 Paper-II Q50
-- ---------------------------------------------------------------------------
UPDATE canonical_questions
   SET status        = 'held',
       held_reason   = 'missing-figure-image',
       source_defect = 'diagram-not-embedded',
       updated_at    = now()
 WHERE id IN ('cq_5ce75fc4d7827b5b', 'cq_087ebfbab5cc8dc2')
   AND status <> 'merged'
   AND (
       status IS DISTINCT FROM 'held'
       OR held_reason IS DISTINCT FROM 'missing-figure-image'
       OR source_defect IS DISTINCT FROM 'diagram-not-embedded'
   );

-- ---------------------------------------------------------------------------
-- DIM 4: Backfill missing appearances.essay_kind on live descriptive
--        composition prompts + ensure canonical_questions.written_kind
-- ---------------------------------------------------------------------------
UPDATE appearances a
   SET essay_kind = CASE
     WHEN a.question ~* '(write a pr[eé]cis|pr[eé]cis of the)'
       THEN 'precis'
     WHEN a.question ~* 'write a (formal |informal )?letter'
       THEN 'letter'
     WHEN a.question ~* 'write an essay'
       THEN 'essay'
     WHEN a.question ~* 'read the (following |given )?passages?'
       THEN 'comprehension'
     ELSE a.essay_kind
   END
  FROM canonical_questions q
 WHERE a.canonical_id = q.id
   AND a.type = 'descriptive'
   AND a.essay_kind IS NULL
   AND q.status = 'live'
   AND a.question ~* '(write an essay|write a pr[eé]cis|pr[eé]cis of the|write a (formal |informal )?letter|read the (following |given )?passages?)';

UPDATE canonical_questions q
   SET written_kind = 'composition',
       updated_at   = now()
 WHERE q.type = 'descriptive'
   AND q.status = 'live'
   AND q.written_kind IS NULL
   AND EXISTS (
       SELECT 1
         FROM appearances a
        WHERE a.canonical_id = q.id
          AND a.essay_kind IN ('essay', 'precis', 'letter', 'comprehension')
   );

COMMIT;

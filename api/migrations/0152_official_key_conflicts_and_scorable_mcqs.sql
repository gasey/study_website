BEGIN;

-- 1. Official Key Conflicts registry:
--    Official answer keys are only removed/overridden for documented factual conflict.
--    This table preserves the printed official key & ref so learners are transparently
--    informed alongside our verified solution, while keeping the question scorable/mockable.
CREATE TABLE IF NOT EXISTS official_key_conflicts (
  canonical_id text PRIMARY KEY REFERENCES canonical_questions(id),
  official_answer_text text NOT NULL,
  official_key_ref text,
  official_source text NOT NULL DEFAULT 'official' CHECK (official_source IN ('official', 'key')),
  solution_answer_text text NOT NULL,
  conflict_note text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'restored')),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS official_key_conflicts_status_idx
  ON official_key_conflicts(status, updated_at DESC);

GRANT SELECT, INSERT, UPDATE ON official_key_conflicts TO mpsc;

-- 2. Broaden v_scorable so every live MCQ with a usable answer & valid options
--    (official, key, derived, or editorial — including conflict-resolved solutions)
--    is scorable and mockable.
CREATE OR REPLACE VIEW v_scorable AS
SELECT id,
       type,
       question,
       options,
       answer_text,
       answer_source,
       answer_key_ref,
       subject,
       subject_source,
       topic,
       difficulty,
       concept_id,
       status,
       held_reason,
       merged_into,
       key_disputed,
       dispute_note,
       source_defect,
       explanation,
       times_asked,
       first_year,
       last_year,
       fingerprint,
       stem_norm,
       search,
       checked_at,
       created_at,
       updated_at,
       direction,
       question_markup,
       options_markup,
       passage,
       source_context_ref
  FROM canonical_questions
 WHERE status = 'live'::text
   AND type = 'mcq'::text
   AND answer_text IS NOT NULL
   AND btrim(answer_text) <> ''::text
   AND answer_source = ANY (ARRAY['official'::text, 'key'::text, 'derived'::text, 'editorial'::text])
   AND source_defect IS DISTINCT FROM 'duplicate-options'::text
   AND source_defect IS DISTINCT FROM 'unresolved-source'::text
   AND valid_scoring_options(options);

-- 3. Keep v_bank_answer_status aligned: solved derived/editorial MCQs with valid
--    options count as verified/scorable rather than stalled in needs-review.
CREATE OR REPLACE VIEW v_bank_answer_status AS
SELECT id,
       CASE
           WHEN type <> 'mcq'::text THEN 'written'::text
           WHEN status = 'held'::text OR key_disputed OR (source_defect = ANY (ARRAY['duplicate-options'::text, 'unresolved-source'::text])) THEN 'needs-review'::text
           WHEN answer_text IS NULL OR btrim(answer_text) = ''::text THEN 'unsolved'::text
           WHEN answer_source = ANY (ARRAY['official'::text, 'key'::text]) THEN
               CASE WHEN valid_scoring_options(options) THEN 'official'::text ELSE 'needs-review'::text END
           WHEN answer_source = ANY (ARRAY['derived'::text, 'editorial'::text]) THEN
               CASE WHEN valid_scoring_options(options) THEN 'verified'::text ELSE 'needs-review'::text END
           ELSE 'needs-review'::text
       END AS answer_status
  FROM canonical_questions q;

-- 4. Enable timed mocks on every collection paper that has at least one scorable MCQ.
UPDATE collection_papers cp
   SET as_mock = true
 WHERE NOT cp.as_mock
   AND EXISTS (
     SELECT 1
       FROM appearances a
       JOIN v_scorable v ON v.id = a.canonical_id
      WHERE a.paper_id = cp.paper_id
   );

GRANT SELECT ON v_scorable, v_bank_answer_status TO mpsc;

COMMIT;

-- 0172_written_question_tiers.sql
-- Adds written_kind tiering for descriptive/written questions:
--   'objective'   — short, verifiable factual/grammar/numerical prompts (prime for AI model answers)
--   'structured'  — Mains/departmental bullet-rubric & rule-citation questions
--   'composition' — open-ended essays, official letters, precis, and comprehension writing
-- Also backfills missing appearances.essay_kind='essay' for unmistakable essay prompts.

BEGIN;

ALTER TABLE canonical_questions
  ADD COLUMN IF NOT EXISTS written_kind TEXT
  CHECK (written_kind IN ('objective', 'structured', 'composition'));

CREATE INDEX IF NOT EXISTS idx_cq_written_kind
  ON canonical_questions (written_kind)
  WHERE type = 'descriptive';

-- Backfill unmistakable essay prompts that missed essay_kind tagging
UPDATE appearances a
   SET essay_kind = 'essay'
  FROM canonical_questions cq
 WHERE a.canonical_id = cq.id
   AND cq.type = 'descriptive'
   AND cq.status = 'live'
   AND a.essay_kind IS NULL
   AND cq.question ~* '(write an essay|write a critical essay|essay on any (one|1)|essay writing on)';

-- Classify all descriptive questions into objective / structured / composition
UPDATE canonical_questions cq
   SET written_kind = CASE
     WHEN EXISTS (
       SELECT 1 FROM appearances a
        WHERE a.canonical_id = cq.id
          AND a.essay_kind IN ('essay', 'letter', 'precis', 'comprehension')
     )
     OR cq.question ~* '(write an essay|essay on any|essay writing|write a letter|official letter|write a precis|write a pr[eé]cis|read the following passage and answer)'
     THEN 'composition'
     WHEN cq.question ~* '(fill in the blank|correct the following|rewrite the following|change the voice|change into|indirect speech|direct speech|translate the following|antonym|synonym|idiom|one word substitution|give the plural|change the gender|punctuate the following|correct tense|suitable preposition|make sentence|use the following in sentence|calculate |find the value|find the |solve |compute |evaluate |simplify |what is the value|convert |determine the |how many |prove that |derive |full form of|expand the following|abbreviation)'
     THEN 'objective'
     ELSE 'structured'
   END
 WHERE cq.type = 'descriptive';

COMMIT;

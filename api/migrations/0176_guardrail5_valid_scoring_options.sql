-- 0176: Align valid_scoring_options() with Guardrail #5 (Duplicate-Options Policy).
-- Genuine printed exam papers occasionally print two identical options (e.g. a duplicated
-- distractor or two identical correct options). Backend grading matches by option text
-- (questions.py) and QuestionCard highlights all matching options on reveal.
-- Require 2–8 non-empty string options with at least 2 distinct choices, rather than
-- rejecting all audited duplicate-option questions.

CREATE OR REPLACE FUNCTION public.valid_scoring_options(opts jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
AS $function$
  SELECT jsonb_typeof(opts) = 'array'
    AND jsonb_array_length(opts) BETWEEN 2 AND 8
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(opts) v
      WHERE jsonb_typeof(v) <> 'string' OR btrim(v #>> '{}') = ''
    )
    AND (
      SELECT count(DISTINCT btrim(v)) >= 2
      FROM jsonb_array_elements_text(opts) v
    )
$function$;

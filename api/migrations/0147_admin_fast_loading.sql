BEGIN;

-- ═══════════════════════════════════════════════════════════════════════════
-- 0147_admin_fast_loading.sql
--
-- Accelerates /api/admin/bank/questions (~7.0s → ~30ms) and
-- /api/admin/bank/quality (~8.5s → ~50ms) by maintaining an exact,
-- trigger-synchronized table `bank_answer_status_cache` mirroring
-- `v_bank_answer_status`, plus targeted partial indexes for outstanding
-- contributions (~477 rows of 159k) and missing-figure appearances (~176 rows).
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS bank_answer_status_cache (
  id TEXT PRIMARY KEY REFERENCES canonical_questions(id) ON DELETE CASCADE,
  answer_status TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bank_answer_status_cache_status_id
  ON bank_answer_status_cache (answer_status, id);

-- One-time backfill using a hash-join against verified publications so
-- migration completes in ~4-5s across 82k questions and 157k publications.
WITH verified AS (
  SELECT DISTINCT b.canonical_id
  FROM bank_contributions b
  JOIN bank_publications p ON p.contribution_id = b.id
  JOIN canonical_questions c ON c.id = b.canonical_id
  JOIN appearances a ON a.id = b.appearance_id AND a.is_primary
  WHERE p.state = 'applied'
    AND b.state = 'published'
    AND b.kind IN ('answer', 'new_question', 'transcription')
    AND c.status = 'live'
    AND c.type = 'mcq'
    AND c.answer_text IS NOT NULL
    AND c.answer_source = 'derived'
    AND NOT c.key_disputed
    AND c.source_defect IS DISTINCT FROM 'duplicate-options'
    AND c.source_defect IS DISTINCT FROM 'unresolved-source'
    AND ((p.manifest -> 'payload') -> 'patch') ? 'answerIndex'
    AND ((p.receipt -> 'after') ->> 'answerSource') = 'derived'
    AND jsonb_typeof((p.receipt -> 'after') -> 'answerIndex') = 'number'
    AND ((p.receipt -> 'after') ->> 'question') = c.question
    AND ((p.receipt -> 'after') -> 'options') = c.options
    AND NOT ((p.receipt -> 'after') ->> 'direction') IS DISTINCT FROM COALESCE(a.direction, c.direction)
    AND NOT ((p.receipt -> 'after') ->> 'passage') IS DISTINCT FROM COALESCE(a.passage, c.passage)
    AND NOT ((p.receipt -> 'after') ->> 'questionMarkup') IS DISTINCT FROM COALESCE(a.question_markup, c.question_markup)
    AND NOT NULLIF((p.receipt -> 'after') -> 'optionsMarkup', 'null'::jsonb) IS DISTINCT FROM COALESCE(a.options_markup, c.options_markup)
    AND (((p.receipt -> 'after') ->> 'hasDiagram')::boolean) = a.has_diagram
    AND NOT ((p.receipt -> 'after') ->> 'figureImage') IS DISTINCT FROM a.figure_image
    AND (((p.receipt -> 'after') -> 'options') ->> (((p.receipt -> 'after') ->> 'answerIndex')::integer)) = c.answer_text
    AND valid_scoring_options(c.options)
)
INSERT INTO bank_answer_status_cache (id, answer_status)
SELECT q.id,
  CASE
    WHEN q.type <> 'mcq' THEN 'written'
    WHEN q.status = 'held'
      OR q.key_disputed
      OR q.source_defect = ANY (ARRAY['duplicate-options', 'unresolved-source']) THEN 'needs-review'
    WHEN q.answer_text IS NULL THEN 'unsolved'
    WHEN q.answer_source = ANY (ARRAY['official', 'key']) THEN
      CASE WHEN valid_scoring_options(q.options) THEN 'official' ELSE 'needs-review' END
    WHEN q.answer_source = 'derived' AND v.canonical_id IS NOT NULL THEN 'verified'
    ELSE 'needs-review'
  END
FROM canonical_questions q
LEFT JOIN verified v ON v.canonical_id = q.id
ON CONFLICT (id) DO UPDATE SET answer_status = EXCLUDED.answer_status;

-- Point-lookup refresher: single source of truth via v_bank_answer_status (~0.1ms/row)
CREATE OR REPLACE FUNCTION refresh_bank_answer_status(qid TEXT) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF qid IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO bank_answer_status_cache (id, answer_status)
  SELECT v.id, v.answer_status
  FROM v_bank_answer_status v
  WHERE v.id = qid
  ON CONFLICT (id) DO UPDATE SET answer_status = EXCLUDED.answer_status;
END;
$$;

CREATE OR REPLACE FUNCTION trg_basc_canonical_fn() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM refresh_bank_answer_status(NEW.id);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_basc_canonical_ins ON canonical_questions;
CREATE TRIGGER trg_basc_canonical_ins
AFTER INSERT ON canonical_questions
FOR EACH ROW EXECUTE FUNCTION trg_basc_canonical_fn();

DROP TRIGGER IF EXISTS trg_basc_canonical_upd ON canonical_questions;
CREATE TRIGGER trg_basc_canonical_upd
AFTER UPDATE ON canonical_questions
FOR EACH ROW
WHEN (
  OLD.type IS DISTINCT FROM NEW.type
  OR OLD.status IS DISTINCT FROM NEW.status
  OR OLD.key_disputed IS DISTINCT FROM NEW.key_disputed
  OR OLD.source_defect IS DISTINCT FROM NEW.source_defect
  OR OLD.answer_text IS DISTINCT FROM NEW.answer_text
  OR OLD.answer_source IS DISTINCT FROM NEW.answer_source
  OR OLD.options IS DISTINCT FROM NEW.options
  OR OLD.question IS DISTINCT FROM NEW.question
  OR OLD.direction IS DISTINCT FROM NEW.direction
  OR OLD.passage IS DISTINCT FROM NEW.passage
  OR OLD.question_markup IS DISTINCT FROM NEW.question_markup
  OR OLD.options_markup IS DISTINCT FROM NEW.options_markup
)
EXECUTE FUNCTION trg_basc_canonical_fn();

CREATE OR REPLACE FUNCTION trg_basc_appearances_fn() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_primary THEN
      PERFORM refresh_bank_answer_status(OLD.canonical_id);
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_primary THEN
      PERFORM refresh_bank_answer_status(NEW.canonical_id);
    END IF;
    RETURN NULL;
  END IF;
  IF (OLD.is_primary OR NEW.is_primary) AND (
    OLD.canonical_id IS DISTINCT FROM NEW.canonical_id
    OR OLD.is_primary IS DISTINCT FROM NEW.is_primary
    OR OLD.direction IS DISTINCT FROM NEW.direction
    OR OLD.passage IS DISTINCT FROM NEW.passage
    OR OLD.question_markup IS DISTINCT FROM NEW.question_markup
    OR OLD.options_markup IS DISTINCT FROM NEW.options_markup
    OR OLD.has_diagram IS DISTINCT FROM NEW.has_diagram
    OR OLD.figure_image IS DISTINCT FROM NEW.figure_image
  ) THEN
    IF OLD.canonical_id IS DISTINCT FROM NEW.canonical_id THEN
      PERFORM refresh_bank_answer_status(OLD.canonical_id);
    END IF;
    PERFORM refresh_bank_answer_status(NEW.canonical_id);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_basc_appearances ON appearances;
CREATE TRIGGER trg_basc_appearances
AFTER INSERT OR UPDATE OR DELETE ON appearances
FOR EACH ROW EXECUTE FUNCTION trg_basc_appearances_fn();

CREATE OR REPLACE FUNCTION trg_basc_contributions_fn() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.canonical_id IS NOT NULL AND OLD.state = 'published' THEN
      PERFORM refresh_bank_answer_status(OLD.canonical_id);
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.canonical_id IS NOT NULL AND NEW.state = 'published'
       AND NEW.kind IN ('answer', 'new_question', 'transcription') THEN
      PERFORM refresh_bank_answer_status(NEW.canonical_id);
    END IF;
    RETURN NULL;
  END IF;
  IF (OLD.state = 'published' OR NEW.state = 'published')
     AND (OLD.kind IN ('answer', 'new_question', 'transcription') OR NEW.kind IN ('answer', 'new_question', 'transcription'))
     AND (
       OLD.state IS DISTINCT FROM NEW.state
       OR OLD.canonical_id IS DISTINCT FROM NEW.canonical_id
       OR OLD.appearance_id IS DISTINCT FROM NEW.appearance_id
       OR OLD.kind IS DISTINCT FROM NEW.kind
     ) THEN
    IF OLD.canonical_id IS DISTINCT FROM NEW.canonical_id THEN
      PERFORM refresh_bank_answer_status(OLD.canonical_id);
    END IF;
    PERFORM refresh_bank_answer_status(NEW.canonical_id);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_basc_contributions ON bank_contributions;
CREATE TRIGGER trg_basc_contributions
AFTER INSERT OR UPDATE OR DELETE ON bank_contributions
FOR EACH ROW EXECUTE FUNCTION trg_basc_contributions_fn();

CREATE OR REPLACE FUNCTION trg_basc_publications_fn() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  cid TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.state = 'applied' THEN
      SELECT canonical_id INTO cid FROM bank_contributions WHERE id = OLD.contribution_id;
      PERFORM refresh_bank_answer_status(cid);
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state = 'applied' THEN
      SELECT canonical_id INTO cid FROM bank_contributions WHERE id = NEW.contribution_id;
      PERFORM refresh_bank_answer_status(cid);
    END IF;
    RETURN NULL;
  END IF;
  IF (OLD.state = 'applied' OR NEW.state = 'applied') AND (
    OLD.state IS DISTINCT FROM NEW.state
    OR OLD.contribution_id IS DISTINCT FROM NEW.contribution_id
    OR OLD.manifest IS DISTINCT FROM NEW.manifest
    OR OLD.receipt IS DISTINCT FROM NEW.receipt
  ) THEN
    SELECT canonical_id INTO cid FROM bank_contributions WHERE id = NEW.contribution_id;
    PERFORM refresh_bank_answer_status(cid);
    IF OLD.contribution_id IS DISTINCT FROM NEW.contribution_id THEN
      SELECT canonical_id INTO cid FROM bank_contributions WHERE id = OLD.contribution_id;
      PERFORM refresh_bank_answer_status(cid);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_basc_publications ON bank_publications;
CREATE TRIGGER trg_basc_publications
AFTER INSERT OR UPDATE OR DELETE ON bank_publications
FOR EACH ROW EXECUTE FUNCTION trg_basc_publications_fn();

-- Partial index for missing-figure appearances (~176 rows of 82k+)
CREATE INDEX IF NOT EXISTS idx_appearances_missing_figure
  ON appearances (canonical_id, paper_id)
  WHERE has_diagram AND NULLIF(btrim(figure_image), '') IS NULL;

-- Partial indexes for outstanding review queue lookups (~477 rows of 159k+)
CREATE INDEX IF NOT EXISTS idx_bank_contributions_outstanding_canonical
  ON bank_contributions (canonical_id)
  WHERE canonical_id IS NOT NULL AND state IN ('accepted', 'publishing', 'publication_failed');

CREATE INDEX IF NOT EXISTS idx_bank_contributions_canonical_kind_latest
  ON bank_contributions (canonical_id, kind, updated_at DESC, id DESC)
  WHERE canonical_id IS NOT NULL AND state <> 'draft';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mpsc') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON bank_answer_status_cache TO mpsc;
    GRANT EXECUTE ON FUNCTION refresh_bank_answer_status(TEXT) TO mpsc;
  END IF;
END $$;

COMMIT;

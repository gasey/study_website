-- Phase A + B: SSC exam branch schema foundation & enabled-scope pool views.
-- Implements docs/ssc-exam-branch-schema.draft.sql (Part 1 + exam_syllabus)
-- plus enabled-scope pool views (v_enabled_*) so exam_scope=all and hidden
-- exam scopes never leak disabled-scope questions onto any learner surface.

BEGIN;

-- 1a. Exam scope listing state and ordering.
--     hidden      = invisible everywhere
--     coming_soon = card shown, not selectable, no questions served
--     live        = selectable (requires launch_enabled = true)
ALTER TABLE exam_scopes
  ADD COLUMN IF NOT EXISTS listing TEXT NOT NULL DEFAULT 'hidden'
    CHECK (listing IN ('hidden', 'coming_soon', 'live')),
  ADD COLUMN IF NOT EXISTS short_title TEXT,
  ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 100;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'exam_scopes_live_needs_launch'
       AND conrelid = 'exam_scopes'::regclass
  ) THEN
    ALTER TABLE exam_scopes
      ADD CONSTRAINT exam_scopes_live_needs_launch
      CHECK (listing <> 'live' OR launch_enabled);
  END IF;
END $$;

UPDATE exam_scopes
   SET listing = 'live',
       short_title = 'MPSC',
       position = 0
 WHERE id = 'mizoram-recruitment';

INSERT INTO exam_scopes (id, title, launch_enabled, listing, short_title, position)
VALUES ('ssc', 'SSC — Staff Selection Commission', false, 'hidden', 'SSC', 10)
ON CONFLICT (id) DO NOTHING;

-- 1b. Exam body and compilation provenance providers.
INSERT INTO bank_source_providers (id, label, kind, url) VALUES
  ('ssc', 'Staff Selection Commission', 'exam-board', 'https://ssc.gov.in'),
  ('ssc-pyq-compilation', 'SSC PYQ subject compilations (DOCX)', 'book', NULL)
ON CONFLICT (id) DO NOTHING;

-- 1c. Allow honest 'Compilation' paper type for topic-wise PYQ compilations.
ALTER TABLE papers DROP CONSTRAINT IF EXISTS papers_exam_type_check;
ALTER TABLE papers ADD CONSTRAINT papers_exam_type_check
  CHECK (exam_type IN ('Departmental', 'Direct', 'Direct_NG', 'LDE', 'Community', 'Compilation'));

-- 1d. Multi-sitting provenance for compilation questions.
ALTER TABLE sittings
  ADD COLUMN IF NOT EXISTS exam_scope_id TEXT REFERENCES exam_scopes(id),
  ADD COLUMN IF NOT EXISTS exam_family TEXT,
  ADD COLUMN IF NOT EXISTS tier TEXT,
  ADD COLUMN IF NOT EXISTS held_on DATE,
  ADD COLUMN IF NOT EXISTS shift TEXT;

CREATE INDEX IF NOT EXISTS sittings_scope_family
  ON sittings (exam_scope_id, exam_family, year);

CREATE TABLE IF NOT EXISTS appearance_sittings (
  appearance_id TEXT NOT NULL REFERENCES appearances(id) ON DELETE CASCADE,
  sitting_id    TEXT NOT NULL REFERENCES sittings(id),
  raw_label     TEXT NOT NULL,
  PRIMARY KEY (appearance_id, sitting_id)
);

CREATE INDEX IF NOT EXISTS appearance_sittings_sitting
  ON appearance_sittings (sitting_id);

-- 1e. Derived syllabus relevance map (Phase F).
CREATE TABLE IF NOT EXISTS exam_syllabus (
  exam_scope_id TEXT NOT NULL REFERENCES exam_scopes(id),
  section       TEXT NOT NULL,
  subject_id    TEXT NOT NULL,
  topic_id      TEXT,
  weight        NUMERIC,
  display_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE NULLS NOT DISTINCT (exam_scope_id, section, subject_id, topic_id)
);

-- 2. Enabled-scope pool views (Phase B leak closure).
--    `exam_scope=all` and unmaterialised scopes read these views so any
--    exam scope with launch_enabled=false is strictly invisible to learners.
CREATE OR REPLACE VIEW v_enabled_all AS
SELECT v.*
  FROM v_all_questions v
 WHERE v.id IN (
   SELECT a.canonical_id
     FROM appearances a
     JOIN papers p ON p.id = a.paper_id
     JOIN exam_scopes es ON es.id = p.exam_scope_id
    WHERE es.launch_enabled
 );

CREATE OR REPLACE VIEW v_enabled_practice AS
SELECT v.*
  FROM v_practice v
 WHERE v.id IN (
   SELECT a.canonical_id
     FROM appearances a
     JOIN papers p ON p.id = a.paper_id
     JOIN exam_scopes es ON es.id = p.exam_scope_id
    WHERE es.launch_enabled
 );

CREATE OR REPLACE VIEW v_enabled_scorable AS
SELECT v.*
  FROM v_scorable v
 WHERE v.id IN (
   SELECT a.canonical_id
     FROM appearances a
     JOIN papers p ON p.id = a.paper_id
     JOIN exam_scopes es ON es.id = p.exam_scope_id
    WHERE es.launch_enabled
 );

CREATE OR REPLACE VIEW v_enabled_mock_practice AS
SELECT v.*
  FROM v_mock_practice v
 WHERE v.id IN (
   SELECT a.canonical_id
     FROM appearances a
     JOIN papers p ON p.id = a.paper_id
     JOIN exam_scopes es ON es.id = p.exam_scope_id
    WHERE es.launch_enabled
 );

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mpsc') THEN
    GRANT SELECT ON appearance_sittings, exam_syllabus,
      v_enabled_all, v_enabled_practice, v_enabled_scorable, v_enabled_mock_practice
      TO mpsc;
  END IF;
END $$;

COMMIT;

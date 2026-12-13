-- SSC exam branch — DRAFT schema (10 December 2026). NOT A MIGRATION.
--
-- Kept in docs/ on purpose: scripts/migrate.sh applies every file in
-- api/migrations/ in filename order with no allowlist, so a draft placed there
-- would ship on the next deploy. When the owner approves, copy Part 1 into the
-- next free number (currently 0155) and rehearse on a dump clone (CLAUDE.md).
-- Plan and reasoning: docs/SSC-EXAM-BRANCH-PLAN.md.
--
-- Design rules this follows:
--   * Exam identity is data, never code (FINNAPLAN §0.10 rule 1). Every SSC
--     difference below is a row or a nullable column; nothing branches on 'ssc'.
--   * Additive only. No existing row, constraint meaning or applied migration
--     changes. MPSC data is untouched.
--   * SSC questions reuse canonical_questions / appearances / papers. A separate
--     question table would need every feature (practice, search, mocks, admin,
--     explanations) rebuilt for it.

BEGIN;

-- ── Part 1 — Phase A: register the exam, hidden ─────────────────────────────

-- 1a. How an exam appears to learners. launch_enabled stays the gate every
--     query already reads; `listing` only controls the home/exam picker card.
--     hidden      = invisible everywhere
--     coming_soon = card shown, not selectable, no questions served
--     live        = selectable (requires launch_enabled = true)
ALTER TABLE exam_scopes
  ADD COLUMN listing TEXT NOT NULL DEFAULT 'hidden'
    CHECK (listing IN ('hidden','coming_soon','live')),
  ADD COLUMN short_title TEXT,
  ADD COLUMN position INTEGER NOT NULL DEFAULT 100,
  ADD CONSTRAINT exam_scopes_live_needs_launch
    CHECK (listing <> 'live' OR launch_enabled);

UPDATE exam_scopes SET listing='live', short_title='MPSC', position=0
 WHERE id='mizoram-recruitment';

INSERT INTO exam_scopes (id, title, launch_enabled, listing, short_title, position)
VALUES ('ssc', 'SSC — Staff Selection Commission', false, 'hidden', 'SSC', 10);

-- 1b. The exam body, alongside the existing 'mpsc' provider (0078), plus the
--     compilation the questions were transcribed from. The questions were asked
--     by SSC; the text and answers came from a coaching compilation, so both are
--     recorded and neither stands in for the other.
INSERT INTO bank_source_providers (id, label, kind, url) VALUES
  ('ssc', 'Staff Selection Commission', 'exam-board', 'https://ssc.gov.in'),
  ('ssc-pyq-compilation', 'SSC PYQ subject compilations (DOCX)', 'book', NULL);

-- 1c. A compilation is a source document but not a printed exam paper.
--     'Compilation' marks that honestly instead of pretending it was a Direct
--     recruitment paper (FINNAPLAN §VIII.2.1: no fabricated paper identities).
ALTER TABLE papers DROP CONSTRAINT papers_exam_type_check;
ALTER TABLE papers ADD CONSTRAINT papers_exam_type_check
  CHECK (exam_type IN ('Departmental','Direct','Direct_NG','LDE','Community','Compilation'));

-- 1d. Where a question was actually asked. MPSC papers ARE sittings, so they use
--     papers.sitting_id. A compilation question can carry several sittings
--     ("SSC CGL 2019 Tier-I Shift-1", "SSC CHSL 2020 Shift-3"), so it needs a
--     link table. The existing `sittings` table (0001) is reused and widened.
ALTER TABLE sittings
  ADD COLUMN exam_scope_id TEXT REFERENCES exam_scopes(id),
  ADD COLUMN exam_family  TEXT,          -- 'CGL','CHSL','MTS','CPO','GD','JE','Steno'
  ADD COLUMN tier         TEXT,          -- 'Tier-I', 'Paper-I', NULL
  ADD COLUMN held_on      DATE,          -- NULL when only the year is known
  ADD COLUMN shift        TEXT;          -- 'Shift-1', '10:00 am', NULL

CREATE INDEX sittings_scope_family ON sittings (exam_scope_id, exam_family, year);

CREATE TABLE appearance_sittings (
  appearance_id TEXT NOT NULL REFERENCES appearances(id) ON DELETE CASCADE,
  sitting_id    TEXT NOT NULL REFERENCES sittings(id),
  raw_label     TEXT NOT NULL,           -- exactly as printed, for audit
  PRIMARY KEY (appearance_id, sitting_id)
);
CREATE INDEX appearance_sittings_sitting ON appearance_sittings (sitting_id);

GRANT SELECT ON appearance_sittings TO mpsc;

-- ── Part 2 — Phase F: derived relevance (later migration, after review) ────
-- FINNAPLAN §0.11.1 / §VIII.4: relevance is derived from a syllabus map, never
-- stored per question. Onboarding an exam is ~100 rows here, not 4,764 tags.

CREATE TABLE exam_syllabus (
  exam_scope_id TEXT NOT NULL REFERENCES exam_scopes(id),
  section       TEXT NOT NULL,           -- 'General Awareness', 'Reasoning', ...
  subject_id    TEXT NOT NULL,           -- taxonomy registry id
  topic_id      TEXT,                    -- NULL = whole subject
  weight        NUMERIC,                 -- share of the paper, when published
  display_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE NULLS NOT DISTINCT (exam_scope_id, section, subject_id, topic_id)
);

GRANT SELECT ON exam_syllabus TO mpsc;

-- Not in this draft, deliberately:
--   * exam_scope_id on canonical_questions: scope is resolved through
--     appearances → papers.exam_scope_id (exam_scope.py question_scope()); a
--     second copy would drift.
--   * launch views for 'ssc': question_scope() already has a correct predicate
--     for unmaterialised scopes. Materialise only if it measures slow.
--   * The leak fixes (all = enabled scopes, scoped subject-wise practice, scoped
--     sync deletes) are code and view changes, Phase B/C, not table changes.

ROLLBACK;  -- draft: validated with ROLLBACK; the real migration ends in COMMIT

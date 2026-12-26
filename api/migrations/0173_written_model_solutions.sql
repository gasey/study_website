-- 0173_written_model_solutions.sql
-- Review-gated worked solutions for written/descriptive questions (starting with
-- the 'objective' written tier). Kept in PostgreSQL as study-support content,
-- separate from historical bank JSON and official examination keys.

BEGIN;

CREATE TABLE IF NOT EXISTS written_model_solutions (
  canonical_id TEXT PRIMARY KEY REFERENCES canonical_questions(id) ON DELETE CASCADE,
  final_answer TEXT NOT NULL,
  worked_steps TEXT NOT NULL,
  key_note TEXT,
  solution_kind TEXT NOT NULL DEFAULT 'objective'
    CHECK (solution_kind IN ('objective', 'structured')),
  bucket TEXT NOT NULL DEFAULT 'language'
    CHECK (bucket IN ('language', 'stem', 'general')),
  status TEXT NOT NULL DEFAULT 'staged'
    CHECK (status IN ('staged', 'published', 'rejected')),
  verification_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'checked', 'owner_verified')),
  voice_score INTEGER NOT NULL DEFAULT 0,
  source_question_sha256 TEXT NOT NULL,
  -- Internal audit/provenance columns (never returned to public learner APIs)
  provider_name TEXT,
  model_name TEXT,
  prompt_version TEXT,
  check_note TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_written_model_solutions_status
  ON written_model_solutions (status, solution_kind, bucket);

CREATE INDEX IF NOT EXISTS idx_written_model_solutions_published
  ON written_model_solutions (canonical_id)
  WHERE status = 'published';

COMMIT;

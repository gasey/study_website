-- 0157_fsrs_revision_scheduler.sql
-- Upgrade Personal Vault and Shared Review Queue from fixed Leitner boxes
-- to adaptive FSRS-5 (Free Spaced Repetition Scheduler), while keeping
-- mastery_box / box columns as live derived projections for backward compatibility.

ALTER TABLE personal_vault_items
  ADD COLUMN IF NOT EXISTS fsrs_stability REAL,
  ADD COLUMN IF NOT EXISTS fsrs_difficulty REAL,
  ADD COLUMN IF NOT EXISTS fsrs_reps INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fsrs_lapses INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fsrs_state TEXT NOT NULL DEFAULT 'new';

ALTER TABLE review_items
  ADD COLUMN IF NOT EXISTS fsrs_stability REAL,
  ADD COLUMN IF NOT EXISTS fsrs_difficulty REAL,
  ADD COLUMN IF NOT EXISTS fsrs_reps INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fsrs_lapses INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fsrs_state TEXT NOT NULL DEFAULT 'new',
  ADD COLUMN IF NOT EXISTS last_reviewed_at TIMESTAMPTZ;

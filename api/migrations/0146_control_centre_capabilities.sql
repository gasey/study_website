BEGIN;

-- Finna Admin Control Centre (Blueprint Phases 1-3, additive-only tables).
-- Zero destructive changes to existing bank, billing, or leaderboard tables.

CREATE TABLE IF NOT EXISTS question_revisions (
  id BIGSERIAL PRIMARY KEY,
  canonical_id TEXT NOT NULL REFERENCES canonical_questions(id) ON DELETE RESTRICT,
  revision_no INTEGER NOT NULL CHECK (revision_no >= 1),
  stem TEXT NOT NULL,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  answer_index INTEGER,
  explanation TEXT NOT NULL DEFAULT '',
  basis TEXT NOT NULL DEFAULT 'editorial',
  reason TEXT NOT NULL DEFAULT '',
  actor_id TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (canonical_id, revision_no)
);
CREATE INDEX IF NOT EXISTS idx_question_revisions_canonical
  ON question_revisions (canonical_id, revision_no DESC);

CREATE TABLE IF NOT EXISTS control_centre_exam_blueprints (
  id BIGSERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 160),
  body TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  syllabus_label TEXT NOT NULL DEFAULT '',
  effective_from DATE,
  paper_pattern JSONB NOT NULL DEFAULT '{}'::jsonb,
  scoring_scheme JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by TEXT REFERENCES users(id),
  updated_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS leaderboard_question_voids (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('daily', 'cup')),
  set_id TEXT NOT NULL CHECK (length(btrim(set_id)) BETWEEN 4 AND 40),
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 24),
  canonical_id TEXT REFERENCES canonical_questions(id),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) >= 10),
  actor_id TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (kind, set_id, position)
);
CREATE INDEX IF NOT EXISTS idx_leaderboard_voids_set
  ON leaderboard_question_voids (kind, set_id);

CREATE TABLE IF NOT EXISTS search_query_events (
  id BIGSERIAL PRIMARY KEY,
  query_text TEXT NOT NULL CHECK (length(btrim(query_text)) BETWEEN 1 AND 200),
  result_count INTEGER NOT NULL DEFAULT 0 CHECK (result_count >= 0),
  surface TEXT NOT NULL DEFAULT 'web',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_search_query_events_zero
  ON search_query_events (created_at DESC) WHERE result_count = 0;

GRANT SELECT, INSERT ON question_revisions TO mpsc;
GRANT USAGE, SELECT ON SEQUENCE question_revisions_id_seq TO mpsc;

GRANT SELECT, INSERT, UPDATE ON control_centre_exam_blueprints TO mpsc;
GRANT USAGE, SELECT ON SEQUENCE control_centre_exam_blueprints_id_seq TO mpsc;

GRANT SELECT, INSERT ON leaderboard_question_voids TO mpsc;
GRANT USAGE, SELECT ON SEQUENCE leaderboard_question_voids_id_seq TO mpsc;

GRANT SELECT, INSERT ON search_query_events TO mpsc;
GRANT USAGE, SELECT ON SEQUENCE search_query_events_id_seq TO mpsc;

COMMIT;

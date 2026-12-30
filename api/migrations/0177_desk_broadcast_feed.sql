-- 0177_desk_broadcast_feed.sql
-- Desk broadcast feed: staff-authored study notes, quiz/opinion polls, posters, tips,
-- and news cards, plus per-viewer poll votes and emoji reactions.

BEGIN;

CREATE TABLE IF NOT EXISTS desk_broadcast_posts (
    id                 TEXT PRIMARY KEY,
    kind               TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'poll', 'poster', 'tip', 'news')),
    tag                TEXT NOT NULL DEFAULT '',
    title              TEXT NOT NULL DEFAULT '',
    body               TEXT NOT NULL DEFAULT '',
    poster_name        TEXT NOT NULL DEFAULT 'Finna Desk',
    poster_role        TEXT NOT NULL DEFAULT 'Admin',
    credit_text        TEXT NOT NULL DEFAULT '',
    source_url         TEXT NOT NULL DEFAULT '',
    image_data         TEXT,
    image_caption      TEXT NOT NULL DEFAULT '',
    poll_question      TEXT NOT NULL DEFAULT '',
    poll_options       JSONB NOT NULL DEFAULT '[]'::jsonb,
    poll_correct_index INTEGER,
    poll_explanation   TEXT NOT NULL DEFAULT '',
    pinned             BOOLEAN NOT NULL DEFAULT FALSE,
    published          BOOLEAN NOT NULL DEFAULT TRUE,
    created_by         TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS desk_broadcast_votes (
    post_id      TEXT NOT NULL REFERENCES desk_broadcast_posts(id) ON DELETE CASCADE,
    voter_key    TEXT NOT NULL,
    option_index INTEGER NOT NULL CHECK (option_index >= 0 AND option_index < 6),
    voted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (post_id, voter_key)
);

CREATE TABLE IF NOT EXISTS desk_broadcast_reactions (
    post_id     TEXT NOT NULL REFERENCES desk_broadcast_posts(id) ON DELETE CASCADE,
    reactor_key TEXT NOT NULL,
    emoji       TEXT NOT NULL CHECK (emoji IN ('fire', 'like', 'bulb', 'heart', 'clap')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (post_id, reactor_key, emoji)
);

CREATE INDEX IF NOT EXISTS idx_desk_broadcast_feed
    ON desk_broadcast_posts (pinned DESC, created_at DESC)
    WHERE published;

CREATE INDEX IF NOT EXISTS idx_desk_broadcast_votes_post
    ON desk_broadcast_votes (post_id);

CREATE INDEX IF NOT EXISTS idx_desk_broadcast_reactions_post
    ON desk_broadcast_reactions (post_id);

GRANT SELECT, INSERT, UPDATE, DELETE
    ON desk_broadcast_posts, desk_broadcast_votes, desk_broadcast_reactions
    TO mpsc;

COMMIT;

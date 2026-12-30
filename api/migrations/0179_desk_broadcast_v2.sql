-- 0179_desk_broadcast_v2.sql
-- Desk broadcast feed v2: multi-image posts, quoted follow-ups, optional comments,
-- scheduled publishing, internal Finna CTAs, bookmarks, and view counts.

BEGIN;

ALTER TABLE desk_broadcast_posts
    ADD COLUMN IF NOT EXISTS images JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS reply_to_id TEXT REFERENCES desk_broadcast_posts(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS allow_comments BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS publish_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cta_label TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS cta_path TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS view_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS desk_broadcast_comments (
    id          TEXT PRIMARY KEY,
    post_id     TEXT NOT NULL REFERENCES desk_broadcast_posts(id) ON DELETE CASCADE,
    user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
    author_name TEXT NOT NULL,
    is_staff    BOOLEAN NOT NULL DEFAULT FALSE,
    body        TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS desk_broadcast_bookmarks (
    post_id    TEXT NOT NULL REFERENCES desk_broadcast_posts(id) ON DELETE CASCADE,
    saver_key  TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (post_id, saver_key)
);

CREATE INDEX IF NOT EXISTS idx_desk_broadcast_publish_at
    ON desk_broadcast_posts (publish_at)
    WHERE published AND publish_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_desk_broadcast_comments_post
    ON desk_broadcast_comments (post_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_desk_broadcast_bookmarks_saver
    ON desk_broadcast_bookmarks (saver_key, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE
    ON desk_broadcast_comments, desk_broadcast_bookmarks
    TO mpsc;

COMMIT;

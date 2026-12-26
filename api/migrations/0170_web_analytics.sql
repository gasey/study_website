-- 0170_web_analytics.sql
-- First-party, privacy-respecting website & app analytics events table.
-- Stores anonymous daily-hashed visitor IDs (no raw IPs or PII) for owner-only
-- traffic, engagement, platform, referrer, and funnel dashboards.

CREATE TABLE IF NOT EXISTS web_analytics_events (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    occurred_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    event_type       TEXT NOT NULL CHECK (event_type IN ('pageview', 'engagement', 'vital')),
    visitor_hash     TEXT NOT NULL,
    session_id       TEXT NOT NULL,
    user_id          TEXT NULL,
    is_authenticated BOOLEAN NOT NULL DEFAULT FALSE,
    path             TEXT NOT NULL,
    exam_id          TEXT NULL,
    referrer_host    TEXT NULL,
    utm_source       TEXT NULL,
    utm_medium       TEXT NULL,
    utm_campaign     TEXT NULL,
    surface          TEXT NOT NULL DEFAULT 'web' CHECK (surface IN ('web', 'mobile_web', 'android_app', 'ios_app')),
    device_type      TEXT NOT NULL DEFAULT 'desktop' CHECK (device_type IN ('mobile', 'tablet', 'desktop')),
    os_name          TEXT NULL,
    browser_name     TEXT NULL,
    viewport_w       INT NULL,
    duration_ms      INT NULL CHECK (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 3600000)),
    lcp_ms           INT NULL CHECK (lcp_ms IS NULL OR (lcp_ms >= 0 AND lcp_ms <= 60000)),
    inp_ms           INT NULL CHECK (inp_ms IS NULL OR (inp_ms >= 0 AND inp_ms <= 60000)),
    cls_score        REAL NULL CHECK (cls_score IS NULL OR (cls_score >= 0 AND cls_score <= 10)),
    ttfb_ms          INT NULL CHECK (ttfb_ms IS NULL OR (ttfb_ms >= 0 AND ttfb_ms <= 60000))
);

CREATE INDEX IF NOT EXISTS idx_wae_occurred_type
    ON web_analytics_events (occurred_at DESC, event_type);

CREATE INDEX IF NOT EXISTS idx_wae_path_occurred
    ON web_analytics_events (path, occurred_at DESC)
    WHERE event_type = 'pageview';

CREATE INDEX IF NOT EXISTS idx_wae_exam_occurred
    ON web_analytics_events (exam_id, occurred_at DESC)
    WHERE exam_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_wae_visitor_occurred
    ON web_analytics_events (visitor_hash, occurred_at DESC);

GRANT SELECT, INSERT, DELETE ON web_analytics_events TO mpsc;
GRANT USAGE, SELECT ON SEQUENCE web_analytics_events_id_seq TO mpsc;

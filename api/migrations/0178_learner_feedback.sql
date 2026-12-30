-- 0178_learner_feedback.sql
-- Learner feedback, bug reports, question error flags, complaints, and feature requests,
-- with staff triage workflow and learner-visible admin replies.

BEGIN;

CREATE TABLE IF NOT EXISTS learner_feedback_tickets (
    id              TEXT PRIMARY KEY,
    reference_code  TEXT NOT NULL UNIQUE,
    category        TEXT NOT NULL CHECK (
        category IN (
            'bug',
            'question_error',
            'complaint',
            'feature',
            'content_request',
            'account_billing',
            'other'
        )
    ),
    severity        TEXT NOT NULL DEFAULT 'normal' CHECK (
        severity IN ('low', 'normal', 'urgent')
    ),
    subject         TEXT NOT NULL,
    message         TEXT NOT NULL,
    page_url        TEXT NOT NULL DEFAULT '',
    platform        TEXT NOT NULL DEFAULT 'web' CHECK (
        platform IN ('web', 'android_app', 'ios_app', 'expo_native')
    ),
    app_version     TEXT NOT NULL DEFAULT '',
    contact_name    TEXT NOT NULL DEFAULT '',
    contact_email   TEXT NOT NULL DEFAULT '',
    screenshot_data TEXT,
    user_id         TEXT REFERENCES users(id) ON DELETE SET NULL,
    device_key      TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'open' CHECK (
        status IN ('open', 'in_review', 'resolved', 'closed')
    ),
    admin_reply     TEXT NOT NULL DEFAULT '',
    admin_notes     TEXT NOT NULL DEFAULT '',
    resolved_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
    resolved_at     TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feedback_status_created
    ON learner_feedback_tickets (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_feedback_user_created
    ON learner_feedback_tickets (user_id, created_at DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_feedback_device_created
    ON learner_feedback_tickets (device_key, created_at DESC)
    WHERE device_key <> '';

CREATE INDEX IF NOT EXISTS idx_feedback_category_status
    ON learner_feedback_tickets (category, status);

GRANT SELECT, INSERT, UPDATE, DELETE
    ON learner_feedback_tickets
    TO mpsc;

COMMIT;

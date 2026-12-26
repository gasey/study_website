-- 0163_calendar_tentative_and_cms.sql
-- Adds tentative/flexible date precision, custom date labels, vacancies, and
-- Home-pinning support to exam_calendar_events so staff can manage upcoming
-- MPSC exam schedules (e.g. "Junior Accounts Officer (JAO) · Feb 2027 · Tentative")
-- cleanly from the Exam Dates CMS.

ALTER TABLE exam_calendar_events
  ADD COLUMN IF NOT EXISTS date_precision TEXT NOT NULL DEFAULT 'exact'
    CHECK (date_precision IN ('exact', 'month', 'quarter', 'tba')),
  ADD COLUMN IF NOT EXISTS tentative BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS date_label TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS vacancies TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE;

-- Allow TBA events (without an exact starts_on date yet) for any event kind.
ALTER TABLE exam_calendar_events
  DROP CONSTRAINT IF EXISTS exam_calendar_events_check1;

ALTER TABLE exam_calendar_events
  ADD CONSTRAINT exam_calendar_events_check1
  CHECK (kind = 'notification' OR date_precision = 'tba' OR starts_on IS NOT NULL);

CREATE INDEX IF NOT EXISTS calendar_public_upcoming
  ON exam_calendar_events (pinned DESC, starts_on ASC NULLS LAST, published_at DESC)
  WHERE state = 'published';

-- Seed the upcoming Junior Accounts Officer (JAO) tentative Feb 2027 exam entry
-- (idempotent; staff can edit, pin, update to an exact date, or archive via CMS).
INSERT INTO exam_calendar_events (
  id, collection_id, title, kind, starts_on, ends_on,
  date_precision, tentative, date_label, vacancies, pinned,
  summary, source_url, source_reference, verification_note,
  verified_on, state, version, published_at
)
VALUES (
  'cal_jao_feb_2027',
  'junior-accounts-officer',
  'Junior Accounts Officer (JAO) · Tentative Exam',
  'exam',
  DATE '2027-02-01',
  NULL,
  'month',
  TRUE,
  'Feb 2027',
  '',
  TRUE,
  'Tentative examination schedule for Junior Accounts Officer (JAO) under MPSC Mizoram. Exact exam dates and admit card notices will be updated once officially notified.',
  'https://mpsc.mizoram.gov.in',
  'MPSC Mizoram Tentative Schedule',
  'Added as tentative upcoming exam schedule; update to exact date upon official MPSC notification.',
  CURRENT_DATE,
  'published',
  1,
  now()
)
ON CONFLICT (id) DO NOTHING;

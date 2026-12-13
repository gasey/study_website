BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Withdrawing a personal marker preserves its report, notes and audit history.
ALTER TABLE content_reports DROP CONSTRAINT content_reports_status_check;
ALTER TABLE content_reports ADD CONSTRAINT content_reports_status_check
  CHECK (status IN ('open','confirmed','fixed','rejected','withdrawn'));
COMMIT;

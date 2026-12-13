BEGIN;

-- A dedicated, filterable review field. Existing contexts remain unset.
ALTER TABLE bank_question_contexts
  ADD COLUMN IF NOT EXISTS current_affairs_relevance text
  CHECK (current_affairs_relevance IS NULL OR current_affairs_relevance IN ('relevant','irrelevant','not-reviewed'));

UPDATE bank_question_contexts
SET current_affairs_relevance = payload->>'current_affairs_relevance'
WHERE current_affairs_relevance IS NULL
  AND payload->>'current_affairs_relevance' IN ('relevant','irrelevant','not-reviewed');

UPDATE bank_question_contexts
SET payload = payload - 'current_affairs_relevance'
WHERE payload->>'current_affairs_relevance' IN ('relevant','irrelevant','not-reviewed');

CREATE INDEX IF NOT EXISTS idx_bank_question_contexts_ca_relevance
  ON bank_question_contexts(current_affairs_relevance)
  WHERE current_affairs_relevance IS NOT NULL;

COMMIT;

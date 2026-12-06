BEGIN;

-- Allow an authenticated global owner to publish their own reviewed Current Affairs
-- dated-fact revisions while preserving immutable revision content and required reviewer_id.
ALTER TABLE current_affairs_revisions
  DROP CONSTRAINT IF EXISTS current_affairs_revisions_check;

ALTER TABLE current_affairs_revisions
  ADD CONSTRAINT current_affairs_revisions_check
  CHECK (
    state <> ALL (ARRAY['published'::text, 'superseded'::text])
    OR reviewer_id IS NOT NULL
  );

COMMIT;

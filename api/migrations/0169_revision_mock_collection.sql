BEGIN;

-- Hidden tool collection used by Revision Mock Tests launched from /revise.
-- Follows the exact same pattern as 'shared-tests' (0079_shareable_tests.sql)
-- so revision mocks inherit full timed mock_sessions, snapshot scoring,
-- /results/:id review, and automatic FSRS-5 review_queue updates on submit.
INSERT INTO collections(id, title, kind, route, visibility, position)
VALUES ('revision-mock', 'Revision mock test', 'tool', '/revise', 'hidden', 1001)
ON CONFLICT (id) DO NOTHING;

COMMIT;

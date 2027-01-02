-- Classify all remaining unclassified live 2026 MPSC questions (2,272 rows across
-- LDC Nov/Dec 2026, MVI Oct 2026, JE Civil Oct 2026, Staff Nurse Aug 2026,
-- Legal Officer Nov 2026, plus 2 stragglers) from their verified canonical_questions.subject.
-- Guardrail C1 compliant: passage-backed English MCQs map to english/comprehension.

BEGIN;

WITH mapping(raw_subject, subject_id, subject_label) AS (
  VALUES
    ('Mechanical Engineering', 'mechanical-engineering', 'Mechanical Engineering'),
    ('English',                'english',                'English'),
    ('General Knowledge',      'general-knowledge',      'General Knowledge'),
    ('General Studies',        'general-studies',        'General Studies'),
    ('Computer Science',       'computer-science',       'Computer Science'),
    ('Nursing',                'nursing',                'Nursing'),
    ('Civil Engineering',      'civil-engineering',      'Civil Engineering'),
    ('Law',                    'law',                    'Law'),
    ('Reasoning & Aptitude',   'reasoning-and-aptitude', 'Reasoning and Aptitude'),
    ('Mathematics',            'mathematics',            'Mathematics'),
    ('Science',                'science',                'General Science'),
    ('Mizo',                   'mizo',                   'Mizo')
),
targets AS (
  SELECT q.id AS question_id,
         m.subject_id,
         m.subject_label,
         CASE
           WHEN m.subject_id = 'english' AND q.type = 'mcq'
                AND NULLIF(btrim(COALESCE(q.passage, '')), '') IS NOT NULL
             THEN 'english/comprehension'
           WHEN m.subject_id = 'english' AND q.type = 'descriptive'
             THEN 'english/composition'
           ELSE NULL
         END AS topic_id,
         CASE
           WHEN m.subject_id = 'english' AND q.type = 'mcq'
                AND NULLIF(btrim(COALESCE(q.passage, '')), '') IS NOT NULL
             THEN 'Reading Comprehension'
           WHEN m.subject_id = 'english' AND q.type = 'descriptive'
             THEN 'Composition'
           ELSE NULL
         END AS topic_label
    FROM canonical_questions q
    JOIN mapping m ON m.raw_subject = q.subject
   WHERE q.status = 'live'
     AND NOT EXISTS (
       SELECT 1
         FROM question_classifications qc
        WHERE qc.question_id = q.id
          AND qc.review_status = 'approved'
     )
)
INSERT INTO question_classifications (
  question_id, subject_id, subject_label,
  topic_id, topic_label,
  taxonomy_version, source, review_status,
  confidence, evidence, is_primary, updated_at
)
SELECT
  t.question_id, t.subject_id, t.subject_label,
  t.topic_id, t.topic_label,
  '2.3', 'manual', 'approved',
  0.95, 'Backfilled from verified 2026 MPSC paper subject (migration 0187)', true, now()
FROM targets t
ON CONFLICT (question_id) DO UPDATE
  SET subject_id    = EXCLUDED.subject_id,
      subject_label = EXCLUDED.subject_label,
      topic_id      = COALESCE(question_classifications.topic_id, EXCLUDED.topic_id),
      topic_label   = COALESCE(question_classifications.topic_label, EXCLUDED.topic_label),
      review_status = 'approved',
      is_primary    = true,
      updated_at    = now();

COMMIT;

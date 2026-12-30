-- 0182_restore_cross_domain_boilerplate_leaks.sql
-- Restores all remaining cross-domain subject overwrites produced by the faulty
-- boilerplate bulk-tagging batches (2026-11-08, 2026-11-25, 2026-11-26, 2026-12-26)
-- across all subjects (financial-rules-and-accounts, nursing, electrical-engineering,
-- computer-science, mathematics, mizoram-administration-and-law, service-rules,
-- agriculture, mechanical-engineering, public-health, commerce, civil-engineering, etc.)
-- back to their saved contribution_revisions.baseline classifications.
--
-- Preserves close sibling refinements:
--   * general-knowledge <-> general-studies
--   * reasoning-and-aptitude -> mathematics
--   * law -> mizoram-administration-and-law
--   * financial-rules-and-accounts <-> service-rules-and-office-procedure
--   * medicine -> nursing when the question belongs to staff-nurse or nursing-lecturer papers.

BEGIN;

WITH subj_labels AS (
    SELECT DISTINCT ON (subject_id) subject_id, subject_label
    FROM question_classifications
    ORDER BY subject_id, updated_at DESC
),
topic_labels AS (
    SELECT DISTINCT ON (topic_id) topic_id, topic_label
    FROM question_classifications
    WHERE topic_id IS NOT NULL
    ORDER BY topic_id, updated_at DESC
),
subtopic_labels AS (
    SELECT DISTINCT ON (subtopic_id) subtopic_id, subtopic_label
    FROM question_classifications
    WHERE subtopic_id IS NOT NULL
    ORDER BY subtopic_id, updated_at DESC
),
candidates AS (
    SELECT
        qc.question_id,
        CASE
            WHEN (cr.baseline->'record'->'classification'->>'topic_id') = 'general-studies/mizoram'
                THEN 'mizo'
            ELSE cr.baseline->'record'->'classification'->>'subject_id'
        END AS target_subject_id,
        CASE
            WHEN (cr.baseline->'record'->'classification'->>'topic_id') = 'general-studies/mizoram'
                THEN 'mizo/history'
            ELSE NULLIF(cr.baseline->'record'->'classification'->>'topic_id', '')
        END AS target_topic_id,
        CASE
            WHEN (cr.baseline->'record'->'classification'->>'topic_id') = 'general-studies/mizoram'
                THEN NULL
            ELSE NULLIF(cr.baseline->'record'->'classification'->>'subtopic_id', '')
        END AS target_subtopic_id
    FROM question_classifications qc
    JOIN contribution_revisions cr
      ON qc.evidence = 'Published review ' || cr.contribution_id
     AND cr.revision = 1
    WHERE cr.payload->>'rationale' ~ 'Question ([0-9]+|None|W[0-9]+) assesses '
      AND NULLIF(cr.baseline->'record'->'classification'->>'subject_id', '') IS NOT NULL
      AND (cr.baseline->'record'->'classification'->>'subject_id') <> qc.subject_id
      AND NOT (
          (cr.baseline->'record'->'classification'->>'subject_id' = 'general-knowledge' AND qc.subject_id = 'general-studies')
          OR (cr.baseline->'record'->'classification'->>'subject_id' = 'general-studies' AND qc.subject_id = 'general-knowledge')
          OR (cr.baseline->'record'->'classification'->>'subject_id' = 'reasoning-and-aptitude' AND qc.subject_id = 'mathematics')
          OR (cr.baseline->'record'->'classification'->>'subject_id' = 'law' AND qc.subject_id = 'mizoram-administration-and-law')
          OR (cr.baseline->'record'->'classification'->>'subject_id' = 'financial-rules-and-accounts' AND qc.subject_id = 'service-rules-and-office-procedure')
          OR (cr.baseline->'record'->'classification'->>'subject_id' = 'service-rules-and-office-procedure' AND qc.subject_id = 'financial-rules-and-accounts')
          OR (
              qc.subject_id = 'nursing'
              AND cr.baseline->'record'->'classification'->>'subject_id' = 'medicine'
              AND EXISTS (
                  SELECT 1
                  FROM appearances a2
                  JOIN collection_papers cp2 ON cp2.paper_id = a2.paper_id
                  WHERE a2.canonical_id = qc.question_id
                    AND cp2.collection_id IN ('staff-nurse', 'lecturer-obstetric-obstetrical-n')
              )
          )
      )
)
UPDATE question_classifications qc
SET subject_id     = c.target_subject_id,
    subject_label  = COALESCE(sl.subject_label, initcap(replace(c.target_subject_id, '-', ' '))),
    topic_id       = c.target_topic_id,
    topic_label    = CASE
                        WHEN c.target_topic_id IS NULL THEN NULL
                        ELSE COALESCE(tl.topic_label, initcap(replace(split_part(c.target_topic_id, '/', 2), '-', ' ')))
                     END,
    subtopic_id    = c.target_subtopic_id,
    subtopic_label = CASE
                        WHEN c.target_subtopic_id IS NULL THEN NULL
                        ELSE COALESCE(stl.subtopic_label, initcap(replace(split_part(c.target_subtopic_id, '/', 3), '-', ' ')))
                     END,
    evidence       = 'Restored pre-boilerplate baseline classification (0182)',
    updated_at     = now()
FROM candidates c
LEFT JOIN subj_labels sl ON sl.subject_id = c.target_subject_id
LEFT JOIN topic_labels tl ON tl.topic_id = c.target_topic_id
LEFT JOIN subtopic_labels stl ON stl.subtopic_id = c.target_subtopic_id
WHERE qc.question_id = c.question_id;

COMMIT;

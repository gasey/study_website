-- 0164_aao_single_series_and_rules.sql
-- Clean up Assistant Accounts Officer (AAO) & Field Facilitator 2025:
-- 1. Archive duplicate Series B booklets (General English Series B = 60/60 dup;
--    General Knowledge Series B = broken partial 20-Q dup) in both AAO and Group B NG.
-- 2. Split AAO into Paper-I (General English) and Paper-II (GK, Arithmetic & Reasoning).
-- 3. Fix exam_name typo ("Facilatator" -> "Facilitator") and align official
--    May 2025 MPSC Group 'B' Non-Gazetted timing/marking metadata.

UPDATE collection_papers
   SET allow_browse = FALSE
 WHERE paper_id IN (
   'Old_Questions/Direct_NG_2024-2027/General English - Series B..pdf',
   'Old_Questions/Direct_NG_2024-2027/General Knowledge - Series B..pdf'
 );

UPDATE papers
   SET exam_name = REPLACE(exam_name, 'Facilatator', 'Facilitator')
 WHERE id = 'Old_Questions/Direct_NG_2024-2027/General Knowledge - Series A..pdf'
   AND exam_name LIKE '%Facilatator%';

-- Remove archived Series B papers from group-b-non-gazetted's live general/common section
UPDATE collection_sections cs
   SET query = jsonb_set(
         cs.query,
         '{paper_ids}',
         COALESCE(
           (SELECT jsonb_agg(p)
              FROM jsonb_array_elements_text(cs.query->'paper_ids') AS p
             WHERE p NOT IN (
               'Old_Questions/Direct_NG_2024-2027/General English - Series B..pdf',
               'Old_Questions/Direct_NG_2024-2027/General Knowledge - Series B..pdf'
             )),
           '[]'::jsonb
         )
       )
  FROM collections c
 WHERE c.id = cs.collection_id
   AND c.live_version = cs.version
   AND cs.collection_id = 'group-b-non-gazetted'
   AND cs.query ? 'paper_ids';

-- Split aao-t-w-aaao-field-facilitator-2 cleanly into Paper-I and Paper-II
UPDATE collection_papers cp
   SET section_path = CASE cp.paper_id
     WHEN 'Old_Questions/Direct_NG_2024-2027/General English - Series A..pdf' THEN 'paper-1'
     WHEN 'Old_Questions/Direct_NG_2024-2027/General Knowledge - Series A..pdf' THEN 'paper-2'
     ELSE cp.section_path
   END
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.collection_id = 'aao-t-w-aaao-field-facilitator-2'
   AND cp.allow_browse = TRUE;

DELETE FROM collection_sections cs
 USING collections c
 WHERE c.id = cs.collection_id
   AND c.live_version = cs.version
   AND cs.collection_id = 'aao-t-w-aaao-field-facilitator-2';

INSERT INTO collection_sections (collection_id, version, path, title, position, formats, query, pins, excludes)
SELECT c.id, c.live_version, v.path, v.title, v.pos, '{}', v.query::jsonb, '{}', '{}'
  FROM collections c
  CROSS JOIN (VALUES
    ('paper-1', 'Paper-I · General English', 1, '{"paper_ids": ["Old_Questions/Direct_NG_2024-2027/General English - Series A..pdf"]}'),
    ('paper-2', 'Paper-II · General Knowledge, Arithmetic & Reasoning', 2, '{"paper_ids": ["Old_Questions/Direct_NG_2024-2027/General Knowledge - Series A..pdf"]}')
  ) AS v(path, title, pos, query)
 WHERE c.id = 'aao-t-w-aaao-field-facilitator-2';

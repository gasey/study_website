-- 0166_cao_official_sections_and_titles.sql
-- Organize Cooperative Audit Officer (CAO) into the official 5-paper MPSC
-- Gazetted General Competitive structure (General English, GS I, GS II, GS III, Essay)
-- with clean, readable paper titles.

UPDATE collection_papers cp
   SET section_path = CASE cp.paper_id
         WHEN 'Old_Questions/Direct_2025-2027/CAO March-2026 General English (Series A)..pdf' THEN 'general-english'
         WHEN 'Old_Questions/Direct_2022-2023/General English Paper-I (CAO).pdf' THEN 'general-english'
         WHEN 'Old_Questions/Direct_2022-2023/General English Paper-II (CAO).pdf' THEN 'general-english'
         WHEN 'Old_Questions/Direct_2025-2027/CAO March-2026 General Studies Paper-I (Series A)..pdf' THEN 'gs-1'
         WHEN 'Old_Questions/Direct_2022-2023/General Studies Paper-I (CAO).pdf' THEN 'gs-1'
         WHEN 'Old_Questions/Direct_2025-2027/CAO March-2026 General Studies -II- Series-A..pdf' THEN 'gs-2'
         WHEN 'Old_Questions/Direct_2022-2023/General Studies Paper-II (CAO).pdf' THEN 'gs-2'
         WHEN 'Old_Questions/Direct_2025-2027/CAO March-2026 General Studies- III Series A..pdf' THEN 'gs-3'
         WHEN 'Old_Questions/Direct_2022-2023/General Studies Paper-III (CAO).pdf' THEN 'gs-3'
         WHEN 'Old_Questions/Direct_2025-2027/CAO March-2026 General Essay..pdf' THEN 'essay'
         ELSE cp.section_path
       END,
       display_title = CASE cp.paper_id
         WHEN 'Old_Questions/Direct_2025-2027/CAO March-2026 General English (Series A)..pdf' THEN 'General English (March 2026)'
         WHEN 'Old_Questions/Direct_2022-2023/General English Paper-I (CAO).pdf' THEN 'General English · Paper I (Written)'
         WHEN 'Old_Questions/Direct_2022-2023/General English Paper-II (CAO).pdf' THEN 'General English · Paper II (Objective)'
         WHEN 'Old_Questions/Direct_2025-2027/CAO March-2026 General Studies Paper-I (Series A)..pdf' THEN 'General Studies · Paper I (History & Current Events)'
         WHEN 'Old_Questions/Direct_2022-2023/General Studies Paper-I (CAO).pdf' THEN 'General Studies · Paper I'
         WHEN 'Old_Questions/Direct_2025-2027/CAO March-2026 General Studies -II- Series-A..pdf' THEN 'General Studies · Paper II (Polity, Economy & Geography)'
         WHEN 'Old_Questions/Direct_2022-2023/General Studies Paper-II (CAO).pdf' THEN 'General Studies · Paper II'
         WHEN 'Old_Questions/Direct_2025-2027/CAO March-2026 General Studies- III Series A..pdf' THEN 'General Studies · Paper III (Science, Mizoram & Aptitude)'
         WHEN 'Old_Questions/Direct_2022-2023/General Studies Paper-III (CAO).pdf' THEN 'General Studies · Paper III'
         WHEN 'Old_Questions/Direct_2025-2027/CAO March-2026 General Essay..pdf' THEN 'General Essay (March 2026)'
         ELSE cp.display_title
       END
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.collection_id = 'cooperative-audit-officer'
   AND cp.allow_browse = TRUE;

DELETE FROM collection_sections cs
 USING collections c
 WHERE c.id = cs.collection_id
   AND c.live_version = cs.version
   AND cs.collection_id = 'cooperative-audit-officer';

INSERT INTO collection_sections (collection_id, version, path, title, position, formats, query, pins, excludes)
SELECT c.id, c.live_version, v.path, v.title, v.pos, '{}',
       jsonb_build_object(
         'paper_ids',
         COALESCE(
           (SELECT jsonb_agg(cp.paper_id ORDER BY cp.paper_id)
              FROM collection_papers cp
             WHERE cp.collection_id = c.id
               AND cp.version = c.live_version
               AND cp.allow_browse = TRUE
               AND cp.section_path = v.path),
           '[]'::jsonb
         )
       ),
       '{}', '{}'
  FROM collections c
  CROSS JOIN (VALUES
    ('general-english', 'General English', 1),
    ('gs-1', 'GS Paper-I · History & Current Events', 2),
    ('gs-2', 'GS Paper-II · Polity, Economy & Geography', 3),
    ('gs-3', 'GS Paper-III · Science, Mizoram & Aptitude', 4),
    ('essay', 'General Essay', 5)
  ) AS v(path, title, pos)
 WHERE c.id = 'cooperative-audit-officer';

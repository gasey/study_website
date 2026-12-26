-- Keep only ONE canonical booklet series (Series A) per year and paper in
-- combined-prelims (MCS Prelims), archiving duplicate Series B, C, and D copies
-- so Practice, Syllabus, Mocks, and Past Papers show zero duplicate questions.
--
-- Kept: 15 unique papers (8 Paper I GS + 7 Paper II Aptitude: 2014-2025).
-- Archived (allow_browse/practice/as_mock = false): 15 duplicate Series B/C/D
-- copies across 2025 Paper I & II, 2023 Paper I & II, and 2016 Paper I.

UPDATE collection_papers cp
   SET allow_browse = false,
       allow_practice = false,
       as_mock = false
  FROM collections c
 WHERE cp.collection_id = 'combined-prelims'
   AND c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.paper_id IN (
     'Old_Questions/Direct_2025-2027/MCS Combined 2025 Preliminary Exam Paper-I Series-B..pdf',
     'Old_Questions/Direct_2025-2027/MCS Combined 2025 Preliminary Exam Paper-I Series-C..pdf',
     'Old_Questions/Direct_2025-2027/MCS Combined 2025 Preliminary Exam Paper-I Series-D..pdf',
     'Old_Questions/Direct_2025-2027/MCS Combined 2025 Preliminary Exam Paper-II Series-B..pdf',
     'Old_Questions/Direct_2025-2027/MCS Combined 2025 Preliminary Exam Paper-II Series-C..pdf',
     'Old_Questions/Direct_2025-2027/MCS Combined 2025 Preliminary Exam Paper-II Series-D..pdf',
     'Old_Questions/Direct_2023-2025/MCS Combined 2023 Preliminary Exam Paper-I Series ''B''..pdf',
     'Old_Questions/Direct_2023-2025/MCS Combined 2023 Preliminary Exam Paper-I Series ''C''..pdf',
     'Old_Questions/Direct_2023-2025/MCS Combined 2023 Preliminary Exam Paper-I Series ''D''.pdf',
     'Old_Questions/Direct_2023-2025/MCS Combined 2023 Preliminary Exam Paper-II Series ''B''.pdf',
     'Old_Questions/Direct_2023-2025/MCS Combined 2023 Preliminary Exam Paper-II Series ''C''.pdf',
     'Old_Questions/Direct_2023-2025/MCS Combined 2023 Preliminary Exam Paper-II Series ''D''.pdf',
     'Old_Questions/Direct_2014-2018/3.MCS Combined 2016 Preliminary Exam Paper I - Series B.pdf',
     'Old_Questions/Direct_2014-2018/4.MCS Combined 2016 Preliminary Exam Paper I - Series C.pdf',
     'Old_Questions/Direct_2014-2018/5.MCS Combined 2016 Preliminary Exam Paper I - Series D.pdf'
   );

UPDATE collection_sections cs
   SET query = jsonb_set(
         cs.query,
         '{paper_ids}',
         COALESCE(
           (
             SELECT jsonb_agg(cp.paper_id ORDER BY cp.paper_id)
               FROM collection_papers cp
              WHERE cp.collection_id = cs.collection_id
                AND cp.version = cs.version
                AND cp.section_path = cs.path
                AND cp.allow_browse
           ),
           '[]'::jsonb
         )
       )
  FROM collections c
 WHERE cs.collection_id = 'combined-prelims'
   AND c.id = cs.collection_id
   AND c.live_version = cs.version
   AND cs.path IN ('gs', 'aptitude');

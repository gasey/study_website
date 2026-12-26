-- 0165_acf_and_bank_accuracy_cleanup.sql
-- Comprehensive past-paper accuracy cleanup across ACF and related MPSC collections.
-- Zero questions or answers are deleted; misplaced papers remain in their true exam
-- and duplicate Series B/C/D booklets are archived in favor of complete Series A booklets.

-- 1. Remove misplaced ASI Ministerial papers from ACF (already live in assistant-sub-inspector-2018-und)
UPDATE collection_papers cp
   SET allow_browse = FALSE,
       allow_practice = FALSE,
       as_mock = FALSE
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.collection_id = 'acf'
   AND cp.paper_id IN (
     'Old_Questions/Direct_2014-2018/11..pdf',
     'Old_Questions/Direct_2014-2018/14..pdf'
   );

-- 2. Backfill missing year=2009 on the 5 undated 2009 ACF papers & fix cryptic exam_name
UPDATE papers
   SET year = 2009
 WHERE year IS NULL
   AND id IN (
     'Old_Questions/Direct_2014-2018/4.Civil Engineering.pdf',
     'Old_Questions/Direct_2014-2018/6.General English.pdf',
     'Old_Questions/Direct_2014-2018/7.General Knowledge.pdf',
     'Old_Questions/Direct_2014-2018/12.Physics.pdf',
     'Old_Questions/Direct_2014-2018/14.Statistics.pdf'
   );

UPDATE papers
   SET exam_name = 'Mizoram Forest Service (ACF) - Physics'
 WHERE id = 'Old_Questions/Direct_2014-2018/12.Physics.pdf'
   AND exam_name = 'SC(MP)ACFTCE';

-- Clear inaccurate Paper-I number on 2018 ACF Civil Engineering optional (ACF optionals are single papers)
UPDATE papers
   SET paper_number = NULL
 WHERE id = 'Old_Questions/Direct_2014-2018/6.Civil Engineering.pdf'
   AND paper_number = 'I';

-- 3. Set crisp, accurate display_title on all 24 live ACF papers
UPDATE collection_papers cp
   SET display_title = CASE cp.paper_id
     WHEN 'Old_Questions/Direct_2014-2018/ACF General English.pdf' THEN 'General English (Compulsory)'
     WHEN 'Old_Questions/Direct_2014-2018/ACF General Knowledge.pdf' THEN 'General Knowledge (Compulsory)'
     WHEN 'Old_Questions/Direct_2014-2018/6.General English.pdf' THEN 'General English (Compulsory)'
     WHEN 'Old_Questions/Direct_2014-2018/7.General Knowledge.pdf' THEN 'General Knowledge (Compulsory)'
     WHEN 'Old_Questions/Direct_2014-2018/1.Agronomy.pdf' THEN 'Agronomy (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/2.Agronomy.pdf' THEN 'Agronomy (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/agriculture-engineering.pdf' THEN 'Agricultural Engineering (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/4.Chemical Engineering.pdf' THEN 'Chemical Engineering (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/3.Chemistry.pdf' THEN 'Chemistry (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/5.Chemistry.pdf' THEN 'Chemistry (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/4.Civil Engineering.pdf' THEN 'Civil Engineering (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/6.Civil Engineering.pdf' THEN 'Civil Engineering (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/7.Electrical Engineering.pdf' THEN 'Electrical Engineering (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/8.Electronic Engineering.pdf' THEN 'Electronics Engineering (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/5.Forestry.pdf' THEN 'Forestry (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/8.Geology.pdf' THEN 'Geology (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/12.Geology.pdf' THEN 'Geology (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/9.Horticulture.pdf' THEN 'Horticulture (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/13.Horticulture.pdf' THEN 'Horticulture (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/15.Mechanical Engineering.pdf' THEN 'Mechanical Engineering (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/12.Physics.pdf' THEN 'Physics (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/16.Physics.pdf' THEN 'Physics (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/14.Statistics.pdf' THEN 'Statistics (Optional)'
     WHEN 'Old_Questions/Direct_2014-2018/18.Statistics.pdf' THEN 'Statistics (Optional)'
     ELSE cp.display_title
   END
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.collection_id = 'acf'
   AND cp.allow_browse = TRUE;

-- 4. Remove misplaced Junior Engineer (IWRD) Civil Engineering papers from
--    inspector-of-legal-metrology and mcs-main (both remain live in junior-engineer)
UPDATE collection_papers cp
   SET allow_browse = FALSE,
       allow_practice = FALSE,
       as_mock = FALSE
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.collection_id IN ('inspector-of-legal-metrology', 'mcs-main')
   AND cp.paper_id IN (
     'Old_Questions/Direct_2014-2018/7.Civil Engineering Paper-I.pdf',
     'Old_Questions/Direct_2014-2018/8.Civil Engineering Paper-II.pdf'
   );

-- 5. Move misplaced 2019 Computer Operator (AH&Vety Deptt.) papers from
--    jr-grade-of-mah-and-vety-science into computer-operator
UPDATE collection_papers cp
   SET allow_browse = FALSE,
       allow_practice = FALSE,
       as_mock = FALSE
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.collection_id = 'jr-grade-of-mah-and-vety-science'
   AND cp.paper_id IN (
     'Old_Questions/Direct_2019-2020/General English(AH&Vety).pdf',
     'Old_Questions/Direct_2019-2020/Paper-I (AH&Vety).pdf',
     'Old_Questions/Direct_2019-2020/Paper-II(AH&Vety).pdf'
   );

INSERT INTO collection_papers (collection_id, version, paper_id, as_mock, section_path, display_title, allow_browse, allow_practice, rule_source)
SELECT c.id, c.live_version, v.paper_id, TRUE, 'papers', v.display_title, TRUE, TRUE, 'platform-default'
  FROM collections c
  CROSS JOIN (VALUES
    ('Old_Questions/Direct_2019-2020/General English(AH&Vety).pdf', 'Computer Operator (AH&Vety) · General English'),
    ('Old_Questions/Direct_2019-2020/Paper-I (AH&Vety).pdf', 'Computer Operator (AH&Vety) · Paper I'),
    ('Old_Questions/Direct_2019-2020/Paper-II(AH&Vety).pdf', 'Computer Operator (AH&Vety) · Paper II')
  ) AS v(paper_id, display_title)
 WHERE c.id = 'computer-operator'
   AND EXISTS (SELECT 1 FROM papers p WHERE p.id = v.paper_id)
ON CONFLICT (collection_id, version, paper_id) DO UPDATE
   SET allow_browse = TRUE,
       allow_practice = TRUE,
       section_path = 'papers',
       display_title = COALESCE(NULLIF(btrim(collection_papers.display_title), ''), EXCLUDED.display_title);

-- 6. Archive duplicate / broken Series B, C, D booklets where complete Series A exists
UPDATE collection_papers cp
   SET allow_browse = FALSE,
       allow_practice = FALSE,
       as_mock = FALSE
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.collection_id IN (
     'circle-officer',
     'cooperative-audit-officer',
     'group-b-gazetted',
     'junior-accounts-officer',
     'group-b-non-gazetted',
     'sub-inspector-fcs-ca',
     'si-receptionist-combined'
   )
   AND cp.paper_id IN (
     'Old_Questions/Direct_2025-2027/Circle Officer April-2026 Paper-I (Series B)..pdf',
     'Old_Questions/Direct_2025-2027/Circle Officer April-2026 Paper-II (Series B)..pdf',
     'Old_Questions/Direct_2025-2027/CAO March-2026 General English (Series B)..pdf',
     'Old_Questions/Direct_2025-2027/CAO March-2026 General Studies -II- Series-B..pdf',
     'Old_Questions/Direct_2025-2027/CAO March-2026 General Studies Paper-I (Series B)..pdf',
     'Old_Questions/Direct_2025-2027/CAO March-2026 General Studies- III Series B..pdf',
     'Old_Questions/Direct_2025-2027/Jr. Accounts Officer Paper-I (General English) - Series-B..pdf',
     'Old_Questions/Direct_2025-2027/Jr. Accounts Officer Paper-II (GK, Arithmetic & Reasoning) -Series-B..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-I Series B..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-I Series C..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-I Series D..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-II Series B..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-II Series C..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-II Series D..pdf',
     'Old_Questions/Direct_NG_2024-2027/Paper-I General English (Series B)..pdf',
     'Old_Questions/Direct_NG_2024-2027/Paper-I General English (Series C)..pdf',
     'Old_Questions/Direct_NG_2024-2027/Paper-I General English (Series D)..pdf',
     'Old_Questions/Direct_NG_2024-2027/Paper-II (Series B)..pdf',
     'Old_Questions/Direct_NG_2024-2027/Paper-II (Series C)..pdf',
     'Old_Questions/Direct_NG_2024-2027/Paper-II (Series D)..pdf'
   );

-- 7. Synchronize collection_sections.query->'paper_ids' directly from live allow_browse papers
--    for every collection touched above so section counts and paper lists stay 100% in sync.
UPDATE collection_sections cs
   SET query = jsonb_set(
         cs.query,
         '{paper_ids}',
         COALESCE(
           (SELECT jsonb_agg(cp.paper_id ORDER BY cp.paper_id)
              FROM collection_papers cp
             WHERE cp.collection_id = cs.collection_id
               AND cp.version = cs.version
               AND cp.allow_browse = TRUE
               AND (
                 cp.section_path = cs.path
                 OR (cs.path = 'papers' AND (cp.section_path IS NULL OR cp.section_path = 'papers'))
               )),
           '[]'::jsonb
         )
       )
  FROM collections c
 WHERE c.id = cs.collection_id
   AND c.live_version = cs.version
   AND cs.query ? 'paper_ids'
   AND cs.collection_id IN (
     'acf',
     'inspector-of-legal-metrology',
     'mcs-main',
     'jr-grade-of-mah-and-vety-science',
     'computer-operator',
     'circle-officer',
     'cooperative-audit-officer',
     'group-b-gazetted',
     'group-b-non-gazetted',
     'junior-accounts-officer',
     'sub-inspector-fcs-ca',
     'si-receptionist-combined'
   );

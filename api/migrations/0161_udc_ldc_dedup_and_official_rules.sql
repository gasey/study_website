-- Deduplicate multi-series papers in UDC / Assistant / Combined NG,
-- apply official 2025 Gazette marking rules (180 min, +2 / -2/3) to UDC family & LDC,
-- and backfill missing topic_id on Mizo society/culture questions in UDC & LDC.

BEGIN;

-- 1. Single-series deduplication: keep Series A for 2025 Assistant/UDC Paper I & II
UPDATE collection_papers
   SET allow_browse = false,
       allow_practice = false,
       as_mock = false
 WHERE collection_id IN ('udc', 'assistant', 'assistant-udc-combined')
   AND paper_id IN (
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-I Series B..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-I Series C..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-I Series D..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-II Series B..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-II Series C..pdf',
     'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-II Series D..pdf'
   );

-- 2. Single-series deduplication for Combined Group B (NG) Dec 2024:
--    Keep Booklet A for Paper-I (78/75) and Booklet B for Paper-II (100/96; Booklet A only has 83/78).
UPDATE collection_papers
   SET allow_browse = false,
       allow_practice = false,
       as_mock = false
 WHERE collection_id = 'combined-non-gazetted'
   AND paper_id IN (
     'Old_Questions/Direct_NG_2024-2027/Combined Group B (NG) Paper-I December-2024 Booklet B..pdf',
     'Old_Questions/Direct_NG_2024-2027/Combined Group B (NG) Paper-I December-2024 Booklet C..pdf',
     'Old_Questions/Direct_NG_2024-2027/Combined Group B (NG) Paper-II December-2024 Booklet A..pdf',
     'Old_Questions/Direct_NG_2024-2027/Combined Group B (NG) Paper-II December-2024 Booklet C..pdf',
     'Old_Questions/Direct_NG_2024-2027/Combined Group B (NG) Paper-II December-2024 Booklet D..pdf'
   );

-- 3. Deduplicate 2010 Assistant Grade Paper-II exact duplicate copy (19/19 identical questions)
UPDATE collection_papers
   SET allow_browse = false,
       allow_practice = false,
       as_mock = false
 WHERE collection_id = 'assistant'
   AND paper_id = 'Old_Questions/Direct_2014-2018/4.Assistant Grade under GOM 2010 Simple ari.pdf';

-- 4. Apply official Mizoram Gazette Extraordinary No. 582 (18.8.2025) marking & timing rules
--    (Schedules I, II, III: 3 hours = 180 min, +2 per correct MCQ, -1/3 = -0.6667 wrong penalty)
UPDATE collection_papers cp
   SET duration_minutes = 180,
       marks_correct = 2,
       marks_wrong = 0.6667,
       rule_source = 'official-notice'
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.collection_id IN ('udc', 'assistant', 'assistant-udc-combined', 'combined-non-gazetted', 'ldc')
   AND cp.allow_browse;

-- 5. Backfill topic_id for untagged Mizo society/culture questions in UDC family & LDC
UPDATE question_classifications qc
   SET topic_id = 'mizo/society-and-culture',
       topic_label = 'Mizo Society, Culture & Heritage'
 WHERE qc.subject_id = 'mizo'
   AND qc.topic_id IS NULL
   AND qc.review_status = 'approved'
   AND EXISTS (
     SELECT 1
       FROM appearances a
       JOIN collection_papers cp ON cp.paper_id = a.paper_id
       JOIN collections c ON c.id = cp.collection_id AND c.live_version = cp.version
      WHERE a.canonical_id = qc.question_id
        AND cp.collection_id IN ('udc', 'assistant', 'assistant-udc-combined', 'combined-non-gazetted', 'ldc')
   );

COMMIT;

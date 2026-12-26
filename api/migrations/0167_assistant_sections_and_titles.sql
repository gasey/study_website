-- 0167_assistant_sections_and_titles.sql
-- Give all 17 Assistant Grade papers clean, readable Paper I / Paper II titles
-- and ensure the 2 Nov 2026 combined papers have section_path = 'papers' synced
-- with collection_sections (matching UDC & Combined Non-Gazetted).

UPDATE collection_papers cp
   SET section_path = 'papers',
       display_title = CASE cp.paper_id
         WHEN 'intake/batch1_2026_direct/direct/assistant-udc-combined-november-2026-paper-i-series-a.pdf' THEN 'Assistant & UDC Combined (Nov 2026) · Paper I'
         WHEN 'intake/batch1_2026_direct/direct/assistant-udc-combined-november-2026-paper-ii-series-a.pdf' THEN 'Assistant & UDC Combined (Nov 2026) · Paper II'
         WHEN 'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-I Series A..pdf' THEN 'Assistant & UDC Combined · Paper I'
         WHEN 'Old_Questions/Direct_NG_2024-2027/Assistant, UDC Paper-II Series A..pdf' THEN 'Assistant & UDC Combined · Paper II'
         WHEN 'Old_Questions/Direct_NG_2024-2027/Assistant UDC under MPSC paper-I..pdf' THEN 'Assistant & UDC (MPSC) · Paper I'
         WHEN 'Old_Questions/Direct_NG_2024-2027/Assistant UDC under MPSC paper-II..pdf' THEN 'Assistant & UDC (MPSC) · Paper II'
         WHEN 'Old_Questions/Direct_2019-2020/Asst. Grade under MPSC Paper-1.pdf' THEN 'Assistant Grade (MPSC) · Paper I'
         WHEN 'Old_Questions/Direct_2019-2020/Asst. Grade under MPSC Paper-II.pdf' THEN 'Assistant Grade (MPSC) · Paper II'
         WHEN 'Old_Questions/Direct_2014-2018/1.Assistant Grade Paper-I.pdf' THEN 'Assistant Grade (DP&AR) · Paper I (Written)'
         WHEN 'Old_Questions/Direct_2014-2018/2.Assistant Grade Paper-II.pdf' THEN 'Assistant Grade (DP&AR) · Paper II'
         WHEN 'Old_Questions/Direct_2014-2018/1.Assistant Grade-2015 under GOM Paper-I.pdf' THEN 'Assistant Grade (GOM) · Paper I (Written)'
         WHEN 'Old_Questions/Direct_2014-2018/2.Assistant Grade-2015 under GOM Paper-II.pdf' THEN 'Assistant Grade (GOM) · Paper II'
         WHEN 'Old_Questions/Direct_2014-2018/1.Assistant Grade-2014 under GOM Paper-I.pdf' THEN 'Assistant Grade (GOM) · Paper I (Written)'
         WHEN 'Old_Questions/Direct_2014-2018/2.Assistant Grade-2014under GOM Paper-II.pdf' THEN 'Assistant Grade (GOM) · Paper II'
         WHEN 'Old_Questions/Direct_2014-2018/1.Assistant Grade under GOM 2010 Paper-I.pdf' THEN 'Assistant Grade (GOM) · Paper I (Written)'
         WHEN 'Old_Questions/Direct_2014-2018/2.Assistant Grade under GOM 2010 Paper-II Series A.pdf' THEN 'Assistant Grade (GOM) · Paper II'
         WHEN 'Old_Questions/Direct_2014-2018/3.Assistant Grade under GOM 2010 Paper-II.pdf' THEN 'Assistant Grade (GOM) · Paper II (Arithmetic & Written)'
         ELSE cp.display_title
       END
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.collection_id = 'assistant'
   AND cp.allow_browse = TRUE;

UPDATE collection_sections cs
   SET query = jsonb_set(
         cs.query,
         '{paper_ids}',
         COALESCE(
           (SELECT jsonb_agg(cp.paper_id ORDER BY cp.paper_id)
              FROM collection_papers cp
             WHERE cp.collection_id = cs.collection_id
               AND cp.version = cs.version
               AND cp.allow_browse = TRUE),
           '[]'::jsonb
         )
       )
  FROM collections c
 WHERE c.id = cs.collection_id
   AND c.live_version = cs.version
   AND cs.collection_id = 'assistant'
   AND cs.query ? 'paper_ids';

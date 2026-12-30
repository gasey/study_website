-- 0180_stage1_sections_rules_and_essays.sql
-- Stage-One Production DB Cleanup:
-- 1. Assign section_path = 'papers' to the 21 newly ingested 2026 papers with NULL section_path
--    (8 LDC = 708 Qs, 4 UDC = 344 Qs, 4 Staff Nurse = 358 Qs, 5 JAG = 306 Qs) and resync
--    collection_sections.query->'paper_ids' from allow_browse = TRUE papers (also clearing stale
--    disabled Series B/C/D paper IDs from udc, assistant-udc-combined, combined-non-gazetted).
-- 2. Apply official MPSC timing & marking rules (180 min, +2 / -0.6667) where NULL on Stage-1
--    collections (Group B Gazetted & Non-Gazetted, AAO, JAO, CAO, MES, UDC, Assistant).
-- 3. Backfill missing appearances.essay_kind ('essay', 'letter', 'precis', 'comprehension') on
--    unmistakable live descriptive composition prompts so the Essays & Writing tab works across
--    Assistant, UDC, Group B Non-Gazetted, and Group B Gazetted.

BEGIN;

-- 1a. Assign section_path = 'papers' on browseable 2026 papers that arrived with NULL section_path
UPDATE collection_papers cp
   SET section_path = 'papers'
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.allow_browse = TRUE
   AND cp.section_path IS NULL
   AND cp.collection_id IN (
     'ldc',
     'udc',
     'staff-nurse',
     'jag-of-mizoram-legal-service-201'
   );

-- 1b. Resync collection_sections.query->'paper_ids' from active allow_browse = TRUE papers
--     so newly assigned 2026 papers immediately appear in Practice & Mocks and retired Series B/C/D
--     duplicates no longer inflate section counts.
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
               AND (cp.section_path = cs.path OR cs.path = 'papers')),
           '[]'::jsonb
         )
       )
  FROM collections c
 WHERE c.id = cs.collection_id
   AND c.live_version = cs.version
   AND cs.collection_id IN (
     'ldc',
     'udc',
     'assistant-udc-combined',
     'combined-non-gazetted',
     'staff-nurse',
     'jag-of-mizoram-legal-service-201'
   )
   AND cs.query ? 'paper_ids';

-- 2. Apply official MPSC 3-hour (180 min) & +2 / -1/3 (-0.6667) rules where missing on Stage-1 collections
UPDATE collection_papers cp
   SET duration_minutes = COALESCE(cp.duration_minutes, 180),
       marks_correct = COALESCE(cp.marks_correct, 2),
       marks_wrong = COALESCE(cp.marks_wrong, 0.6667),
       rule_source = CASE
         WHEN cp.rule_source IS NULL OR cp.rule_source = 'platform-default' THEN 'official-notice'
         ELSE cp.rule_source
       END
  FROM collections c
 WHERE c.id = cp.collection_id
   AND c.live_version = cp.version
   AND cp.allow_browse = TRUE
   AND cp.collection_id IN (
     'group-b-gazetted',
     'group-b-non-gazetted',
     'aao-t-w-aaao-field-facilitator-2',
     'junior-accounts-officer',
     'cooperative-audit-officer',
     'mes',
     'udc',
     'assistant'
   )
   AND (cp.duration_minutes IS NULL OR cp.marks_correct IS NULL OR cp.marks_wrong IS NULL);

-- 3. Backfill appearances.essay_kind on live descriptive composition prompts (pattern from 0172)
UPDATE appearances a
   SET essay_kind = CASE
     WHEN cq.question ~* '(write\s+a\s+pr[eé]cis|pr[eé]cis\s+of\s+the\s+(?:given|following)|make\s+a\s+pr[eé]cis|summarize\s+the\s+following\s+passage)'
       THEN 'precis'
     WHEN cq.question ~* '(write\s+a\s+letter|official\s+letter|write\s+an\s+application|draft\s+a\s+letter|letter\s+to\s+the\s+editor)'
       THEN 'letter'
     WHEN cq.question ~* '(read\s+the\s+(?:given|following)\s+passage\s+(?:carefully\s+)?and\s+answer|comprehension\s+passage)'
       THEN 'comprehension'
     WHEN cq.question ~* '(write\s+an?\s+(?:critical\s+)?essay\b|essay\s+on\s+any|essay\s+writing)'
       THEN 'essay'
     ELSE a.essay_kind
   END
  FROM canonical_questions cq
 WHERE a.canonical_id = cq.id
   AND cq.type = 'descriptive'
   AND cq.status = 'live'
   AND a.essay_kind IS NULL
   AND cq.question ~* '(write\s+a\s+pr[eé]cis|pr[eé]cis\s+of\s+the\s+(?:given|following)|make\s+a\s+pr[eé]cis|summarize\s+the\s+following\s+passage|write\s+a\s+letter|official\s+letter|write\s+an\s+application|draft\s+a\s+letter|letter\s+to\s+the\s+editor|read\s+the\s+(?:given|following)\s+passage\s+(?:carefully\s+)?and\s+answer|comprehension\s+passage|write\s+an?\s+(?:critical\s+)?essay\b|essay\s+on\s+any|essay\s+writing)';

COMMIT;

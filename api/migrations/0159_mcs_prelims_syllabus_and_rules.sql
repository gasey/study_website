-- Official 2025 MPSC Combined Competitive Preliminary Examination (MCS CCE 2025)
-- taxonomy additions and paper marking/duration rules.
--
-- 1. Add missing official MCS Prelims syllabus topics to review_taxonomy:
--    - Paper I(h): Mizo Society, Culture & Heritage (mizo/society-and-culture)
--    - Paper II(b): Interpersonal & Communication Skills
--    - Paper II(d): Decision Making & Problem Solving
-- 2. Apply official MCS Prelims rules (2 hours, 100 Qs x 2 marks = 200 marks,
--    -1/3 negative marking = 0.6667) to combined-prelims live collection_papers.

INSERT INTO review_taxonomy (id, label, parent_id, level, version, active)
SELECT 'mizo/society-and-culture', 'Mizo Society, Culture & Heritage', 'mizo', 'topic', '2.2+mcs-prelims-20261220', true
WHERE EXISTS (SELECT 1 FROM review_taxonomy WHERE id = 'mizo')
ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, active = true;

INSERT INTO review_taxonomy (id, label, parent_id, level, version, active)
SELECT 'reasoning-and-aptitude/interpersonal-and-communication', 'Interpersonal & Communication Skills', 'reasoning-and-aptitude', 'topic', '2.2+mcs-prelims-20261220', true
WHERE EXISTS (SELECT 1 FROM review_taxonomy WHERE id = 'reasoning-and-aptitude')
ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, active = true;

INSERT INTO review_taxonomy (id, label, parent_id, level, version, active)
SELECT 'reasoning-and-aptitude/decision-making-and-problem-solving', 'Decision Making & Problem Solving', 'reasoning-and-aptitude', 'topic', '2.2+mcs-prelims-20261220', true
WHERE EXISTS (SELECT 1 FROM review_taxonomy WHERE id = 'reasoning-and-aptitude')
ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, active = true;

UPDATE collection_papers cp
   SET duration_minutes = 120,
       marks_correct = 2,
       marks_wrong = 0.6667,
       rule_source = 'official-notice'
  FROM collections c
 WHERE cp.collection_id = 'combined-prelims'
   AND c.id = cp.collection_id
   AND c.live_version = cp.version;

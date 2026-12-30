-- 0183_zero_remaining_taxonomy_and_paper_leaks.sql
-- Eliminates every remaining cross-domain taxonomy leak (all 29 residual
-- items from audit_taxonomy_leaks.py + 5 additional cross-collection edge
-- cases) and removes the 3 misplaced 2019 Computer Operator papers from
-- jr-grade-of-mah-and-vety-science (already present in computer-operator).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Remove 3 misplaced 2019 Computer Operator (AH&Vety) papers from
--    Veterinary Officer (jr-grade-of-mah-and-vety-science). All 3 remain
--    live in the computer-operator collection.
-- ---------------------------------------------------------------------------
DELETE FROM collection_papers
WHERE collection_id = 'jr-grade-of-mah-and-vety-science'
  AND paper_id IN (
      'Old_Questions/Direct_2019-2020/General English(AH&Vety).pdf',
      'Old_Questions/Direct_2019-2020/Paper-I (AH&Vety).pdf',
      'Old_Questions/Direct_2019-2020/Paper-II(AH&Vety).pdf'
  );

UPDATE collection_sections cs
SET query = jsonb_set(
        COALESCE(cs.query, '{}'::jsonb),
        '{paper_ids}',
        COALESCE(
            (
                SELECT jsonb_agg(DISTINCT cp.paper_id ORDER BY cp.paper_id)
                FROM collection_papers cp
                WHERE cp.collection_id = cs.collection_id
                  AND cp.version = cs.version
                  AND cp.section_path = cs.path
            ),
            '[]'::jsonb
        )
    )
WHERE cs.collection_id = 'jr-grade-of-mah-and-vety-science';

-- ---------------------------------------------------------------------------
-- 2. Fix all 21 remaining mizoram-health-service leaks (19 nursing -> medicine,
--    1 horticulture -> medicine [Ayurveda], 1 veterinary -> medicine [Toxicology])
-- ---------------------------------------------------------------------------
UPDATE question_classifications
SET subject_id     = 'medicine',
    subject_label  = 'Medicine',
    topic_id       = CASE
                         WHEN id_match = 'cq_0dc07069664bcd96' OR id_match = 'cq_1064389c40641c2d'
                             THEN 'medicine/obstetrics-and-gynaecology'
                         WHEN id_match = 'cq_170edd4462edb22a'
                             THEN 'medicine/forensic-medicine'
                         WHEN id_match IN ('cq_3e3f61a9e6d81765', 'cq_0221ea2718d76023')
                             THEN 'medicine/pharmacology'
                         ELSE 'medicine/paediatrics'
                     END,
    topic_label    = CASE
                         WHEN id_match = 'cq_0dc07069664bcd96' OR id_match = 'cq_1064389c40641c2d'
                             THEN 'Obstetrics and Gynaecology'
                         WHEN id_match = 'cq_170edd4462edb22a'
                             THEN 'Forensic Medicine'
                         WHEN id_match IN ('cq_3e3f61a9e6d81765', 'cq_0221ea2718d76023')
                             THEN 'Pharmacology'
                         ELSE 'Paediatrics'
                     END,
    subtopic_id    = NULL,
    subtopic_label = NULL,
    evidence       = 'Domain leak cleanup: MHS GDMO/AYUSH medical question (0183)',
    updated_at     = now()
FROM (
    SELECT unnest(ARRAY[
        'cq_0221ea2718d76023', 'cq_170edd4462edb22a',
        'cq_25b3c9d0eef707e9', 'cq_2e6f5a9864c7e0a5', 'cq_4cdd01e1f4b62bb3',
        'cq_5356294aa29736df', 'cq_58f83bb2fdfed33a', 'cq_8b59d92dd9fbb656',
        'cq_4022a54b8e8bcc97', 'cq_0dc07069664bcd96', 'cq_1064389c40641c2d',
        'cq_87e34ce4953f8fcd', 'cq_e19818d85349f354', 'cq_f4e34b51489e86fb',
        'cq_3e3f61a9e6d81765', 'cq_3b9f495a3b5e569c', 'cq_e90b95b795c45955',
        'cq_efa7f36238739d37', 'cq_7b6b0bb2c522489b', 'cq_7d243603d82f19e0',
        'cq_6277bd4c47bd650e'
    ]) AS id_match
) m
WHERE question_classifications.question_id = m.id_match;

-- ---------------------------------------------------------------------------
-- 3. Fix all 6 remaining MES leaks (financial-rules, mizoram-admin-law, public-health)
-- ---------------------------------------------------------------------------
UPDATE question_classifications
SET subject_id = 'general-studies', subject_label = 'General Studies',
    topic_id = 'general-studies/indian-economy', topic_label = 'Indian Economy',
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: MES General Studies economy question (0183)',
    updated_at = now()
WHERE question_id = 'cq_539e751271470b90';

UPDATE question_classifications
SET subject_id = 'civil-engineering', subject_label = 'Civil Engineering',
    topic_id = 'civil-engineering/building-materials', topic_label = 'Building Materials',
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: MES Civil Paper-III estimating & costing question (0183)',
    updated_at = now()
WHERE question_id = 'cq_74273006abdad726';

UPDATE question_classifications
SET subject_id = 'general-studies', subject_label = 'General Studies',
    topic_id = 'general-studies/indian-polity', topic_label = 'Indian Polity',
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: MES General Studies Article 371G polity question (0183)',
    updated_at = now()
WHERE question_id = 'cq_e282458facad2124';

UPDATE question_classifications
SET subject_id = 'general-knowledge', subject_label = 'General Knowledge',
    topic_id = NULL, topic_label = NULL,
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: MES General Studies GK question (0183)',
    updated_at = now()
WHERE question_id IN ('cq_7f8272fc9c3720bd', 'cq_384e01bd28dc42d9');

UPDATE question_classifications
SET subject_id = 'science', subject_label = 'General Science',
    topic_id = 'science/biology', topic_label = 'Biology',
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: MES General Studies human biology question (0183)',
    updated_at = now()
WHERE question_id = 'cq_d2e96793709e056d';

-- ---------------------------------------------------------------------------
-- 4. Fix final 2 tracked leaks (staff-nurse & udc) + 5 cross-collection strays
-- ---------------------------------------------------------------------------
UPDATE question_classifications
SET subject_id = 'nursing', subject_label = 'Nursing',
    topic_id = 'nursing/fundamentals-of-nursing', topic_label = 'Fundamentals of Nursing',
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: Staff Nurse Paper-II nursing administration question (0183)',
    updated_at = now()
WHERE question_id = 'cq_ba4ae316de773728';

UPDATE question_classifications
SET subject_id = 'computer-science', subject_label = 'Computer Science',
    topic_id = 'computer-science/networking', topic_label = 'Networking',
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: UDC Basic IT/Computer Knowledge acronym (0183)',
    updated_at = now()
WHERE question_id = 'cq_e656d3a44f199536';

UPDATE question_classifications
SET subject_id = 'english', subject_label = 'English',
    topic_id = 'english/vocabulary', topic_label = 'Vocabulary',
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: English one-word substitution (0183)',
    updated_at = now()
WHERE question_id = 'cq_1b3104a72aacd6f7';

UPDATE question_classifications
SET subject_id = 'general-studies', subject_label = 'General Studies',
    topic_id = 'general-studies/current-affairs', topic_label = 'Current Affairs',
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: Indian Railways Kavach current affairs question (0183)',
    updated_at = now()
WHERE question_id = 'cq_491e4707c93bfed3';

UPDATE question_classifications
SET subject_id = 'medicine', subject_label = 'Medicine',
    topic_id = 'medicine/microbiology', topic_label = 'Microbiology',
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: Clinical Research Officer virology question (0183)',
    updated_at = now()
WHERE question_id = 'cq_d86c2bb37e214403';

UPDATE question_classifications
SET subject_id = 'agriculture', subject_label = 'Agriculture',
    topic_id = NULL, topic_label = NULL,
    subtopic_id = NULL, subtopic_label = NULL,
    evidence = 'Domain leak cleanup: Sericulture Extension Officer technical question (0183)',
    updated_at = now()
WHERE question_id IN ('cq_ca04002bab38e820', 'cq_79a6153dfe15eb8d');

COMMIT;

-- Phase F Step 2: SSC Official General Awareness Syllabus & Hidden SSC PYQ Collection.
-- Strictly scoped to exam_scope_id = 'ssc'. While exam_scopes('ssc').launch_enabled = false,
-- this collection is completely invisible to all learner endpoints (including exam_scope=all).

BEGIN;

-- 1. Official SSC General Awareness syllabus map (weights reflect Tier-I/II GA distribution).
INSERT INTO exam_syllabus (exam_scope_id, section, subject_id, topic_id, weight, display_order) VALUES
  ('ssc', 'general-awareness', 'general-studies',   'general-studies/geography',      0.18, 10),
  ('ssc', 'general-awareness', 'science',           'science/biology',                0.16, 20),
  ('ssc', 'general-awareness', 'general-knowledge', 'general-knowledge/static-gk',    0.18, 30),
  ('ssc', 'general-awareness', 'general-studies',   'general-studies/indian-polity',  0.14, 40),
  ('ssc', 'general-awareness', 'general-studies',   'general-studies/indian-history', 0.14, 50),
  ('ssc', 'general-awareness', 'general-studies',   'general-studies/indian-economy', 0.08, 60),
  ('ssc', 'general-awareness', 'science',           'science/chemistry',              0.06, 70),
  ('ssc', 'general-awareness', 'science',           'science/physics',                0.06, 80)
ON CONFLICT (exam_scope_id, section, subject_id, topic_id) DO UPDATE
  SET weight = EXCLUDED.weight,
      display_order = EXCLUDED.display_order;

-- 2. SSC General Awareness PYQ Bank collection (11 Compilation papers, 6 clean topic sections).
INSERT INTO collections (
  id, title, kind, route, visibility, position,
  live_version, draft_version, exam_scope_id,
  series_grouping, science_projection, gk_gs_label, updated_at
) VALUES (
  'ssc-general-awareness',
  'SSC General Awareness PYQ Bank',
  'exam',
  '/exams/ssc-general-awareness',
  'public',
  10,
  1,
  NULL,
  'ssc',
  false,
  true,
  'General Awareness',
  now()
)
ON CONFLICT (id) DO UPDATE
  SET title = EXCLUDED.title,
      route = EXCLUDED.route,
      exam_scope_id = 'ssc',
      live_version = COALESCE(collections.live_version, 1),
      updated_at = now();

-- 3. Six paper-backed topic sections (works cleanly with Compilation papers).
INSERT INTO collection_sections (
  collection_id, version, path, title, position, formats, query, pins, excludes, note
) VALUES
  (
    'ssc-general-awareness', 1, 'general-science', 'General Science (Biology, Chemistry & Physics)', 10,
    ARRAY['mcq'],
    '{"paper_ids":["ssc/compilations/general-science-biology.docx","ssc/compilations/general-science-chemistry.docx","ssc/compilations/general-science-physics.docx"]}'::jsonb,
    '{}', '{}',
    'SSC PYQ compilations covering Biology, Chemistry, and Physics. Compilation-derived unofficial answers.'
  ),
  (
    'ssc-general-awareness', 1, 'geography', 'Indian & Physical Geography', 20,
    ARRAY['mcq'],
    '{"paper_ids":["ssc/compilations/indian-geography.docx","ssc/compilations/physical-geography.docx"]}'::jsonb,
    '{}', '{}',
    'SSC PYQ compilations covering Indian and Physical Geography. Compilation-derived unofficial answers.'
  ),
  (
    'ssc-general-awareness', 1, 'static-gk', 'Static GK', 30,
    ARRAY['mcq'],
    '{"paper_ids":["ssc/compilations/static-gk.docx"]}'::jsonb,
    '{}', '{}',
    'SSC PYQ compilation covering Static General Knowledge. Compilation-derived unofficial answers.'
  ),
  (
    'ssc-general-awareness', 1, 'indian-polity', 'Indian Polity & Constitution', 40,
    ARRAY['mcq'],
    '{"paper_ids":["ssc/compilations/indian-polity.docx"]}'::jsonb,
    '{}', '{}',
    'SSC PYQ compilation covering Indian Polity & Constitution. Compilation-derived unofficial answers.'
  ),
  (
    'ssc-general-awareness', 1, 'indian-history', 'Indian History (Ancient, Medieval & Modern)', 50,
    ARRAY['mcq'],
    '{"paper_ids":["ssc/compilations/ancient-history.docx","ssc/compilations/medieval-history.docx","ssc/compilations/modern-history.docx"]}'::jsonb,
    '{}', '{}',
    'SSC PYQ compilations covering Ancient, Medieval, and Modern Indian History. Compilation-derived unofficial answers.'
  ),
  (
    'ssc-general-awareness', 1, 'indian-economy', 'Indian Economy', 60,
    ARRAY['mcq'],
    '{"paper_ids":["ssc/compilations/economics.docx"]}'::jsonb,
    '{}', '{}',
    'SSC PYQ compilation covering Indian Economy. Compilation-derived unofficial answers.'
  )
ON CONFLICT (collection_id, version, path) DO UPDATE
  SET title = EXCLUDED.title,
      position = EXCLUDED.position,
      query = EXCLUDED.query,
      note = EXCLUDED.note;

-- 4. Link any present SSC Compilation papers into collection_papers
--    (guarded by EXISTS so empty/disposable test DBs apply cleanly).
INSERT INTO collection_papers (
  collection_id, version, paper_id, as_mock, section_path,
  display_title, duration_minutes, marks_correct, marks_wrong,
  instructions, allow_browse, allow_practice, rule_source
)
SELECT
  'ssc-general-awareness',
  1,
  v.paper_id,
  false,
  v.section_path,
  v.display_title,
  25,
  2,
  0.5,
  'SSC General Awareness PYQ compilation (+2 / -0.50 standard Tier-I scheme). Answers are compilation-derived (unofficial).',
  true,
  true,
  'official-notice'
FROM (VALUES
  ('ssc/compilations/general-science-biology.docx',   'general-science', 'General Science — Biology (SSC PYQs)'),
  ('ssc/compilations/general-science-chemistry.docx', 'general-science', 'General Science — Chemistry (SSC PYQs)'),
  ('ssc/compilations/general-science-physics.docx',   'general-science', 'General Science — Physics (SSC PYQs)'),
  ('ssc/compilations/indian-geography.docx',          'geography',       'Indian Geography (SSC PYQs)'),
  ('ssc/compilations/physical-geography.docx',        'geography',       'Physical Geography (SSC PYQs)'),
  ('ssc/compilations/static-gk.docx',                 'static-gk',       'Static GK (SSC PYQs)'),
  ('ssc/compilations/indian-polity.docx',             'indian-polity',   'Indian Polity & Constitution (SSC PYQs)'),
  ('ssc/compilations/ancient-history.docx',           'indian-history',  'Ancient Indian History (SSC PYQs)'),
  ('ssc/compilations/medieval-history.docx',          'indian-history',  'Medieval Indian History (SSC PYQs)'),
  ('ssc/compilations/modern-history.docx',            'indian-history',  'Modern Indian History (SSC PYQs)'),
  ('ssc/compilations/economics.docx',                 'indian-economy',  'Indian Economy (SSC PYQs)')
) AS v(paper_id, section_path, display_title)
WHERE EXISTS (SELECT 1 FROM papers p WHERE p.id = v.paper_id)
ON CONFLICT (collection_id, version, paper_id) DO UPDATE
  SET section_path = EXCLUDED.section_path,
      display_title = EXCLUDED.display_title,
      as_mock = false,
      allow_browse = true,
      allow_practice = true;

COMMIT;

-- 0174_mizo_syllabus_taxonomy_refactor.sql
-- Aligns Finna's Mizo taxonomy (`subject_id = 'mizo'`) with official MPSC syllabi
-- (MCS Prelims Paper I(h), MCS Mains, Group B G/NG, UDC, LDC Gazette No. 582, and
-- Mizo Language Proficiency):
--   1. Adds `mizo/history` and `mizo/geography-and-economy`, and sharpens labels on
--      `mizo/society-and-culture`, `mizo/literature`, and `mizo/grammar`.
--   2. Retires legacy `general-studies/mizoram` (migrating its rows into `mizo`).
--   3. Evicts non-Mizo technical/optional paper pollution dumped into `mizo`
--      (Tourist Officer, Philosophy, GS-IV Ethics, Anthropology, Chemist Archives,
--       MES Architecture, Mizoram Police Manual / Excise / JERC, English-only MCQs).
--   4. Rescues static Mizoram knowledge sitting in general-knowledge / general-studies
--      (keeping dated Mizoram current affairs in `general-studies/current-affairs`).
--   5. Categorizes untopic'd and misplaced `mizo` rows across all 5 MPSC Mizo topics.

BEGIN;

-- 1. Upgrade Mizo taxonomy in review_taxonomy to the 5 official MPSC syllabus topics
--    (Guarded by EXISTS(mizo) so blank test DB fixtures remain compatible.)
INSERT INTO review_taxonomy (id, label, parent_id, level, version, active)
SELECT v.id, v.label, v.parent_id, v.level, v.version, v.active
FROM (VALUES
  ('mizo/society-and-culture', 'Mizo Society, Culture & Heritage', 'mizo', 'topic', '2.4-mizo-syllabus', true),
  ('mizo/history', 'History of Mizoram', 'mizo', 'topic', '2.4-mizo-syllabus', true),
  ('mizo/geography-and-economy', 'Mizoram Geography, Economy & Polity', 'mizo', 'topic', '2.4-mizo-syllabus', true),
  ('mizo/literature', 'Mizo Literature & Folk Songs', 'mizo', 'topic', '2.4-mizo-syllabus', true),
  ('mizo/grammar', 'Mizo Language, Grammar & Idioms', 'mizo', 'topic', '2.4-mizo-syllabus', true)
) AS v(id, label, parent_id, level, version, active)
WHERE EXISTS (SELECT 1 FROM review_taxonomy WHERE id = 'mizo')
ON CONFLICT (id) DO UPDATE
   SET label = excluded.label,
       parent_id = excluded.parent_id,
       level = excluded.level,
       version = excluded.version,
       active = true;

-- Migrate any legacy general-studies/mizoram rows into mizo before deactivating it
UPDATE question_classifications
   SET subject_id = 'mizo',
       subject_label = 'Mizo',
       topic_id = NULL,
       topic_label = NULL,
       taxonomy_version = '2.4-mizo-syllabus',
       updated_at = now()
 WHERE topic_id = 'general-studies/mizoram';

UPDATE review_taxonomy
   SET active = false
 WHERE id = 'general-studies/mizoram';

-- Refresh Mizoram GK & Heritage library shelf to match all 5 Mizo topics
UPDATE library_shelves
   SET title = 'Mizoram GK & Heritage',
       description = 'Mizo society, culture & heritage, History of Mizoram, geography, economy, polity, literature, language & state administration from all MPSC exams.',
       match_ids = ARRAY[
         'mizo',
         'mizo/society-and-culture',
         'mizo/history',
         'mizo/geography-and-economy',
         'mizo/literature',
         'mizo/grammar',
         'mizoram-administration-and-law'
       ]
 WHERE id = 'mizoram-gk';

-- 2. Evict unmistakable non-Mizo paper pollution out of `mizo`
--    Guard: NEVER evict any question whose text explicitly mentions Mizo/Mizoram/Lushai/Lusei/Aizawl/Mizo cultural terms.
WITH mizo_rows AS (
  SELECT qc.question_id,
         qc.topic_id,
         q.question,
         q.options::text AS options_text,
         q.type,
         (SELECT p2.exam_name
            FROM appearances a2
            JOIN papers p2 ON p2.id = a2.paper_id
           WHERE a2.canonical_id = q.id
           ORDER BY p2.year DESC NULLS LAST
           LIMIT 1) AS exam_name
    FROM question_classifications qc
    JOIN canonical_questions q ON q.id = qc.question_id
   WHERE qc.subject_id = 'mizo'
     AND qc.review_status = 'approved'
     AND q.status <> 'merged'
),
evictions AS (
  SELECT question_id,
    CASE
      -- Mizoram Police Manual / Police Act / JERC / Excise Inspector service duty questions -> Mizoram Admin & Law
      WHEN (
        exam_name ~* '(Mizoram Police Manual|MIZORAM POLICE ACT|MIZORAM POLICE SERVICE)'
        OR question ~* '(JERC Regulations|General Diary.*First Information Report|Police Beat Post|Subordinate Officers of Police|Striking Reserve|inspector of Excise & Narcotics.*duty|social responsibilities of the Police)'
      ) THEN 'mizoram-administration-and-law'

      -- Below rules strictly require NO genuine Mizo/Mizoram content in stem
      WHEN question ~* '(mizo|mizoram|aizawl|lunglei|champhai|serchhip|kolasib|mamit|lawngtlai|siaha|saiha|saitual|khawzawl|hnahthial|lushai|lusei|zawlbuk|bawi|chapchar|mim kut|pawl kut|cheraw|khuallam|chheihlam|solakia|thangchhuah|tlawmngaihna|ropuiliani|vanhnuailiana|khuangchera|taitesena|laldenga|buanga|sap upa|savidge|lorrain|lalthanhawla|zoramthanga|lalduhoma|371g|dampa|phawngpui|murlen|palak|tam dil|tlawng|chhimtuipui|tuirial|tuivawl|lengpui|bairabi|sairang|thenzawl|reiek|vantawng|tawng|thufing|sadawt|puithiam|chhiah|puan|selesih|vangchhia|val upa|dar hla|khawzim|zohnahthlak|chhinlung|thlang tlak|mautam|thingtam|hrisel|tunge|zirtirtu|khawl chhut)'
        THEN NULL

      WHEN exam_name ~* '(TOURIST OFFICER|Assistant Tourist Officer).*TECHNICAL PAPER'
        OR (topic_id = 'mizo/grammar' AND exam_name ~* 'TOURIST OFFICER')
        THEN 'commerce'
      WHEN exam_name ~* '(Philosophy Paper|GENERAL STUDIES-IV)'
        THEN 'general-studies'
      WHEN exam_name ~* 'Anthropology Paper'
        THEN 'sociology'
      WHEN exam_name ~* 'CHEMIST-II \(ARCHIVES\)'
        THEN 'chemistry'
      WHEN exam_name ~* '(M\.E\.S\. - ARCHITECTURE|ARCHITECTURE ENGINEERING)'
        THEN 'architecture'
      WHEN topic_id = 'mizo/grammar' AND exam_name ~* 'MUSEUM GUIDE' AND question ~* '(figure|series|pattern)'
        THEN 'reasoning-and-aptitude'
      WHEN topic_id = 'mizo/grammar' AND question ~* '(THAAD|missile defense)'
        THEN 'general-knowledge'
      WHEN topic_id = 'mizo/grammar'
        AND question ~* '(Choose one word for|Choose the correct Punctuation|Choose appropriate sentence|Choose the correctly spelt|Antonym of|Synonym of|Change the voice|direct speech|indirect speech|Which great Indian personality)'
        AND options_text !~* '(tawng|mizo|hrisel|chuan|zirtir|thufing|khuang|puan|zawlbuk|thangchhuah)'
        THEN 'english'
      WHEN topic_id IS NULL AND question ~* '(procedure for communication of information to the press|No question may be asked \(in the House\))'
        THEN 'general-studies'
      ELSE NULL
    END AS new_subject_id,
    CASE
      WHEN (
        exam_name ~* '(Mizoram Police Manual|MIZORAM POLICE ACT|MIZORAM POLICE SERVICE)'
        OR question ~* '(JERC Regulations|General Diary.*First Information Report|Police Beat Post|Subordinate Officers of Police|Striking Reserve|inspector of Excise & Narcotics.*duty|social responsibilities of the Police)'
      ) THEN 'mizoram-administration-and-law/state-acts-and-rules'
      WHEN exam_name ~* '(TOURIST OFFICER|Assistant Tourist Officer).*TECHNICAL PAPER'
        OR (topic_id = 'mizo/grammar' AND exam_name ~* 'TOURIST OFFICER')
        THEN 'commerce/business-management'
      WHEN exam_name ~* 'CHEMIST-II \(ARCHIVES\)'
        THEN 'chemistry/applied-chemistry'
      WHEN exam_name ~* '(M\.E\.S\. - ARCHITECTURE|ARCHITECTURE ENGINEERING)'
        THEN 'architecture/building-construction'
      WHEN topic_id = 'mizo/grammar' AND question ~* '(THAAD|missile defense)'
        THEN 'general-knowledge/static-gk'
      WHEN topic_id = 'mizo/grammar' AND question ~* '(Choose one word for|Antonym of|Synonym of)'
        THEN 'english/vocabulary'
      WHEN topic_id = 'mizo/grammar' AND question ~* '(Choose the correct Punctuation|Choose appropriate sentence|Choose the correctly spelt|Change the voice|direct speech|indirect speech)'
        THEN 'english/grammar'
      WHEN topic_id = 'mizo/grammar' AND question ~* 'Which great Indian personality'
        THEN 'english/writing'
      ELSE NULL
    END AS new_topic_id
  FROM mizo_rows
)
UPDATE question_classifications qc
   SET subject_id = e.new_subject_id,
       subject_label = rt_sub.label,
       topic_id = e.new_topic_id,
       topic_label = rt_top.label,
       subtopic_id = NULL,
       subtopic_label = NULL,
       taxonomy_version = '2.4-mizo-syllabus',
       updated_at = now()
  FROM evictions e
  JOIN review_taxonomy rt_sub ON rt_sub.id = e.new_subject_id
  LEFT JOIN review_taxonomy rt_top ON rt_top.id = e.new_topic_id
 WHERE qc.question_id = e.question_id
   AND e.new_subject_id IS NOT NULL;

-- 3. Rescue unmistakable static Mizoram questions from general-knowledge & general-studies
--    Excludes `general-studies/current-affairs`, sports match news, and dated 2018-2026 events.
UPDATE question_classifications qc
   SET subject_id = 'mizo',
       subject_label = 'Mizo',
       topic_id = NULL,
       topic_label = NULL,
       subtopic_id = NULL,
       subtopic_label = NULL,
       taxonomy_version = '2.4-mizo-syllabus',
       updated_at = now()
  FROM canonical_questions q
 WHERE qc.question_id = q.id
   AND qc.review_status = 'approved'
   AND q.status <> 'merged'
   AND qc.subject_id IN ('general-knowledge', 'general-studies')
   AND COALESCE(qc.topic_id, '') NOT IN ('general-studies/current-affairs', 'general-knowledge/sports')
   AND q.question !~* '\y(201[89]|202[0-6]|recently|current chief minister|present governor|budget 20|election 20|i-league|football club)\y'
   AND q.question ~* '\y(mizoram|aizawl|lunglei|champhai|serchhip|kolasib|mamit|lawngtlai|siaha|saiha|saitual|khawzawl|hnahthial|lushai|lusei|mizo|zawlbuk|bawi|chapchar kut|mim kut|pawl kut|cheraw|khuallam|chheihlam|solakia|thangchhuah|tlawmngaihna|ropuiliani|vanhnuailiana|khuangchera|taitesena|laldenga|pu buanga|sap upa|savidge|lorrain|371g|371\s*\(g\)|mizo accord|peace accord 1986|dampa|phawngpui|murlen|palak|tam dil|tlawng|chhimtuipui|tuirial|tuivawl|vantawng|tumphit|vangchhia|selesih|nuchhimi|phawthira|thaichhawninu|chhura|liandova)\y';

-- 4. Categorize ALL `subject_id = 'mizo'` rows cleanly across the 5 official MPSC Mizo topics
WITH classified AS (
  SELECT qc.question_id,
    CASE
      -- (1) Mizo Language, Grammar & Idioms
      WHEN q.question ~* '(translate.*into mizo|translate.*into english.*(tunge|zirtir|chuan|khawl|leh)|mizo idiom|tawng upa|thufing|mizo proverb|mizo grammar|mizo tawng|ziak dan|opposite of hrisel|mizo language|meaning of the mizo (word|phrase|term|expression)|in mizo means|mizo dictionary|mizo alphabet|a aw b|vowels? in mizo|consonants? in mizo|thumal|thu zawmna|thiltih)'
        THEN 'mizo/grammar'

      -- (2) Mizo Literature & Folk Songs
      WHEN q.question ~* '(author of|who wrote|who composed|pen name|pseudonym|padma shri.*literature|mizo literature|mizo essay|mizo novel|mizo poem|mizo poet|mizo writer|book of the year|mizo academy of letters|chanchinbu|newspaper.*mizoram|first mizo newspaper|lushei kuki clans|nunna kawng|thlirtu|being mizo|oh,?\s*mizoram|dar hla|puma zai|chawngchen zai|lengzem|bawh hla|hlado|chai hla|folk song|composer of|lyricist|pi pute hla|hla phuahtu|ziaktu|novelist|autobiography|biography of.*mizo|first mizo book|bible.*mizo|translated.*mizo)'
        THEN 'mizo/literature'

      -- (3) History of Mizoram
      WHEN q.question ~* '(chhak leh thlang|selesih|chhinlung|thlang tlak|migration of.*mizo|origin of.*mizo|lushai expedition|british.*lushai|british.*mizoram|circle administration|superintendent of lushai|first superintendent|rev\.?\s*j\.?h\.?\s*lorrain|savidge|pu buanga|sap upa|d\.?e\.?\s*jones|zirtirtu hmasa|christian missionary|missionaries.*aizawl|missionaries.*mizoram|first church.*mizoram|harhna|revival.*mizoram|ropuiliani|vanhnuailiana|suakpuilala|bengkhuaia|khuangchera|taitesena|lalsavunga|vuta|zakapa|kairuma|pasaltha|mautam|thingtam|famine.*mizoram|mizo union|mizo national front|\ymnf\y|laldenga|insurgency|rambuai|peace accord|memorandum of settlement|1986 accord|union territory.*1972|statehood.*1987|23rd state|first chief minister|first governor|first speaker|first mp.*mizoram|abolition of chieftainship|chieftainship.*abolished|lushai hills district|mary winchester|zoluti|alexandrapur|bawi controversy|dr\.?\s*peter fraser|historical|history of mizoram|pre-?colonial|post-?independence.*mizoram|world war.*mizo|labour corps.*mizo)'
        THEN 'mizo/history'

      -- (4) Mizoram Geography, Economy & Polity
      WHEN q.question ~* '(district.*mizoram|smallest district|largest district|how many districts.*mizoram|area of mizoram|boundary|border.*mizoram|international border|tropic of cancer.*mizoram|phawngpui|blue mountain|lengteng|highest peak.*mizoram|longest river.*mizoram|river.*mizoram|tlawng|chhimtuipui|kaladan|tuirial|tuivawl|khawthlangtuipui|serlui|palak|tam dil|rungdil|vantawng|waterfall.*mizoram|dampa|murlen|khawnglung|ngengpui|national park.*mizoram|wildlife sanctuary.*mizoram|tiger reserve.*mizoram|national highway|nh-?\s*\d+|aizawl to silchar|lengpui|bairabi|sairang|railway.*mizoram|airport.*mizoram|census.*mizoram|mizoram.*census|population.*mizoram|literacy.*mizoram|sex ratio.*mizoram|density.*mizoram|jhum|shifting cultivation.*mizoram|grainage|sericulture.*mizoram|bamboo.*mizoram|horticulture.*mizoram|forest cover.*mizoram|hydel|hydroelectric.*mizoram|climate.*mizoram|rainfall.*mizoram|soil.*mizoram|environmental issues in mizoram|mineral.*mizoram|economy.*mizoram|gsdp.*mizoram|article 371g|371\s*\(g\)|legislative assembly.*mizoram|assembly constituencies.*mizoram|autonomous district council|\yladc\y|\ymadc\y|\ycadc\y|lai autonomous|mara autonomous|chakma autonomous|sixth schedule.*mizoram|state bird|state animal|state flower|state tree|vavu|saza|senhri|herhse|hume.?s pheasant|panchayati raj.*mizoram|village council.*mizoram|capital of mizoram|located in.*district)'
        THEN 'mizo/geography-and-economy'

      -- (5) Mizo Society, Culture & Heritage
      WHEN q.question ~* '(zawlbuk|tlawmngaihna|thangchhuah|\ybawi\y|val upa|sadawt|puithiam|chhiah|fathang|sachhiah|khawtlang|hnatlang|lal leh upa|chief.?s? (house|tax|court)|village official|forefathers of mizo|traditional mizo|mizo society|mizo customary|marriage|bride|bridegroom|palai|lawichal|\ysawn\y|\yfalak\y|bride price|man leh mual|chapchar kut|mim kut|pawl kut|\ykut\y|cheraw|khuallam|chheihlam|solakia|sarlamkai|parlam|chai dance|bamboo dance|puan|ngotekherh|puanchei|pawndum|tawlhlohpuan|special cloth|attire|tumphit|khuang|musical instrument|folktale|folk tale|mythology|fairy|lasi|khuavang|khawzim|pathian|phawthira|nuchhimi|thaichhawninu|chhura|liandova|tualvungi|zawlpala|mauruangi|kungawrhi|rairahtea|rimenhawihi|chawngchili|vangchhia|megalith|sibuta|fiara tui|monument.*mizoram|heritage.*mizoram|traditional game|inbuan|insuknawr|kalchhet|hunting.*mizo|ceremony.*mizo|unnatural death|sarthi|thianglo|mizo cuisine|sa-?um|traditional (school|dormitory|box|dress|dance|festival|custom|weapon|tool))'
        THEN 'mizo/society-and-culture'

      -- Keep existing valid literature/society/grammar assignments if no stronger rule fired
      WHEN qc.topic_id IN ('mizo/literature', 'mizo/society-and-culture', 'mizo/grammar')
        THEN qc.topic_id
      ELSE NULL
    END AS new_topic_id
  FROM question_classifications qc
  JOIN canonical_questions q ON q.id = qc.question_id
  WHERE qc.subject_id = 'mizo'
    AND qc.review_status = 'approved'
    AND q.status <> 'merged'
)
UPDATE question_classifications qc
   SET topic_id = c.new_topic_id,
       topic_label = rt.label,
       taxonomy_version = '2.4-mizo-syllabus',
       updated_at = now()
  FROM classified c
  LEFT JOIN review_taxonomy rt ON rt.id = c.new_topic_id
 WHERE qc.question_id = c.question_id
   AND qc.subject_id = 'mizo'
   AND (qc.topic_id IS DISTINCT FROM c.new_topic_id OR qc.topic_label IS DISTINCT FROM rt.label);

COMMIT;

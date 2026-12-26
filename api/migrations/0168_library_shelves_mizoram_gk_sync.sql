-- 0168_library_shelves_mizoram_gk_sync.sql
-- Refresh curated library_shelves so Mizoram GK includes Mizo society, culture,
-- heritage & literature (all ~1,560+ Mizo/Mizoram questions alongside state admin),
-- History includes Art & Culture, and Science includes Science in the News.

UPDATE library_shelves
   SET title = 'Mizoram GK & Heritage',
       description = 'Mizoram history, Mizo society, culture, heritage, literature, geography & state administration from all MPSC exams.',
       match_ids = ARRAY[
         'mizo',
         'mizo/society-and-culture',
         'mizo/literature',
         'general-studies/mizoram',
         'mizoram-administration-and-law'
       ]
 WHERE id = 'mizoram-gk';

UPDATE library_shelves
   SET title = 'History & Culture',
       match_ids = ARRAY[
         'history',
         'general-studies/indian-history',
         'general-studies/world-history',
         'general-knowledge/art-and-culture'
       ]
 WHERE id = 'history';

UPDATE library_shelves
   SET match_ids = ARRAY[
         'science',
         'general-knowledge/science-in-the-news'
       ]
 WHERE id = 'science';

-- 0175_library_mizo_shelf_separation.sql
-- Removes overlap between Core Subject Book Vol. V (Mizo & Mizoram Heritage:
-- subject_id = 'mizo', 5 official MPSC Mizo syllabus units) and Topic Shelf
-- Vol. 07 (narrowed strictly to Mizoram State Acts, Land Revenue, Police Manual
-- & Village/District Councils: subject_id = 'mizoram-administration-and-law').

BEGIN;

UPDATE library_shelves
   SET title = 'Mizoram Acts & Administration',
       description = 'Mizoram State Acts & Rules, Land & Revenue, Police Manual, and Village & District Councils for departmental & administrative exams.',
       match_ids = ARRAY['mizoram-administration-and-law']
 WHERE id = 'mizoram-gk';

COMMIT;

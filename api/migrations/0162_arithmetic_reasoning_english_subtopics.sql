-- Granular concept-level subtopics for Arithmetic, Reasoning, and English Grammar.
-- Shared across ALL exams (MCS Prelims, UDC, LDC, Group B, future SSC/UPSC, etc.)
-- so students can learn each concept and drill only matching PYQs directly inside
-- any Exam Module.

INSERT INTO review_taxonomy (id, label, parent_id, level, version, active)
SELECT v.id, v.label, v.parent_id, 'subtopic', '2.3+concept-subtopics-20261220', true
FROM (VALUES
  -- Arithmetic (11 new, joining averages, percentages, profit-and-loss, ratio-and-proportion)
  ('mathematics/arithmetic/number-system', 'Number System, Surds & Roots', 'mathematics/arithmetic'),
  ('mathematics/arithmetic/hcf-and-lcm', 'HCF & LCM', 'mathematics/arithmetic'),
  ('mathematics/arithmetic/simplification', 'Simplification (BODMAS)', 'mathematics/arithmetic'),
  ('mathematics/arithmetic/simple-and-compound-interest', 'Simple & Compound Interest', 'mathematics/arithmetic'),
  ('mathematics/arithmetic/time-and-work', 'Time, Work & Pipes', 'mathematics/arithmetic'),
  ('mathematics/arithmetic/time-speed-distance', 'Time, Speed, Distance & Trains', 'mathematics/arithmetic'),
  ('mathematics/arithmetic/ages', 'Problems on Ages', 'mathematics/arithmetic'),
  ('mathematics/arithmetic/mixtures-and-alligation', 'Mixtures & Alligation', 'mathematics/arithmetic'),
  ('mathematics/arithmetic/partnership', 'Partnership', 'mathematics/arithmetic'),
  ('mathematics/arithmetic/discount', 'Discount & Marked Price', 'mathematics/arithmetic'),
  ('mathematics/arithmetic/sequences-and-progressions', 'Sequences & Progressions', 'mathematics/arithmetic'),

  -- Reasoning (10 new under verbal-reasoning)
  ('reasoning-and-aptitude/verbal-reasoning/coding-decoding', 'Coding-Decoding', 'reasoning-and-aptitude/verbal-reasoning'),
  ('reasoning-and-aptitude/verbal-reasoning/analogy', 'Analogy', 'reasoning-and-aptitude/verbal-reasoning'),
  ('reasoning-and-aptitude/verbal-reasoning/classification-odd-one-out', 'Odd One Out (Classification)', 'reasoning-and-aptitude/verbal-reasoning'),
  ('reasoning-and-aptitude/verbal-reasoning/blood-relations', 'Blood Relations', 'reasoning-and-aptitude/verbal-reasoning'),
  ('reasoning-and-aptitude/verbal-reasoning/direction-sense', 'Direction Sense', 'reasoning-and-aptitude/verbal-reasoning'),
  ('reasoning-and-aptitude/verbal-reasoning/ranking-and-seating', 'Ranking & Seating Arrangement', 'reasoning-and-aptitude/verbal-reasoning'),
  ('reasoning-and-aptitude/verbal-reasoning/calendar-and-clocks', 'Calendar & Clocks', 'reasoning-and-aptitude/verbal-reasoning'),
  ('reasoning-and-aptitude/verbal-reasoning/syllogism-and-venn', 'Syllogism & Venn Diagrams', 'reasoning-and-aptitude/verbal-reasoning'),
  ('reasoning-and-aptitude/verbal-reasoning/mathematical-operations', 'Mathematical Operations', 'reasoning-and-aptitude/verbal-reasoning'),
  ('reasoning-and-aptitude/verbal-reasoning/dice-and-cubes', 'Dice & Cubes', 'reasoning-and-aptitude/verbal-reasoning'),

  -- English Grammar (3 new, joining articles, parts-of-speech, prepositions, reported-speech, subject-verb-agreement, tenses, voice)
  ('english/grammar/conditionals', 'Conditionals', 'english/grammar'),
  ('english/grammar/modals', 'Modal Verbs', 'english/grammar'),
  ('english/grammar/conjunctions-and-connectors', 'Conjunctions & Connectors', 'english/grammar')
) AS v(id, label, parent_id)
WHERE EXISTS (SELECT 1 FROM review_taxonomy p WHERE p.id = v.parent_id)
ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, active = true;

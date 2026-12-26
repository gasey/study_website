-- 0171_separate_technical_science_subjects.sql
-- Separates graduate / technical Physics, Chemistry, Biology & Home Science
-- from everyday General Science (MCS Prelims, LDC, UDC, Group B General).
-- Preserves every canonical question and exam paper appearance untouched.

BEGIN;

-- 1. Clarify General Science labels in review_taxonomy and library_shelves
UPDATE review_taxonomy SET label = 'General Science', active = true WHERE id = 'science';
UPDATE review_taxonomy SET label = 'Everyday Physics', active = true WHERE id = 'science/physics';
UPDATE review_taxonomy SET label = 'Everyday Chemistry', active = true WHERE id = 'science/chemistry';
UPDATE review_taxonomy SET label = 'Everyday Biology', active = true WHERE id = 'science/biology';

UPDATE library_shelves
   SET title = 'General Science',
       description = 'Everyday physics, chemistry, biology & science-in-the-news for MCS Prelims, LDC, UDC & General Studies exams. Graduate Physics, Chemistry & Biology live under Technical Subjects.'
 WHERE id = 'science';

-- 2. Add dedicated Degree & Technical Science subjects + branch topics
INSERT INTO review_taxonomy (id, label, parent_id, level, version, active) VALUES
  ('physics', 'Physics (Degree & Technical)', NULL, 'subject', '2.3', true),
  ('physics/mechanics-and-properties', 'Mechanics & Properties of Matter', 'physics', 'topic', '2.3', true),
  ('physics/electromagnetism-and-electronics', 'Electromagnetism & Electronics', 'physics', 'topic', '2.3', true),
  ('physics/optics-and-waves', 'Optics, Waves & Acoustics', 'physics', 'topic', '2.3', true),
  ('physics/thermodynamics-and-statistical', 'Thermodynamics & Statistical Physics', 'physics', 'topic', '2.3', true),
  ('physics/modern-and-nuclear', 'Modern, Quantum & Nuclear Physics', 'physics', 'topic', '2.3', true),
  ('physics/applied-and-general-physics', 'Applied & Engineering Physics', 'physics', 'topic', '2.3', true),

  ('chemistry', 'Chemistry (Degree & Technical)', NULL, 'subject', '2.3', true),
  ('chemistry/physical-chemistry', 'Physical Chemistry', 'chemistry', 'topic', '2.3', true),
  ('chemistry/organic-chemistry', 'Organic Chemistry', 'chemistry', 'topic', '2.3', true),
  ('chemistry/inorganic-and-analytical', 'Inorganic & Analytical Chemistry', 'chemistry', 'topic', '2.3', true),
  ('chemistry/applied-chemistry', 'Applied & Industrial Chemistry', 'chemistry', 'topic', '2.3', true),

  ('biology', 'Biology & Life Sciences (Technical)', NULL, 'subject', '2.3', true),
  ('biology/cell-genetics-and-molecular', 'Cell, Genetics & Molecular Biology', 'biology', 'topic', '2.3', true),
  ('biology/anatomy-and-physiology', 'Human Anatomy & Physiology', 'biology', 'topic', '2.3', true),
  ('biology/botany-and-ecology', 'Botany, Plant Science & Ecology', 'biology', 'topic', '2.3', true),
  ('biology/microbiology-and-lab-sciences', 'Microbiology & Clinical Lab Sciences', 'biology', 'topic', '2.3', true),
  ('biology/zoology-and-animal-science', 'Zoology & Animal Science', 'biology', 'topic', '2.3', true),

  ('home-science', 'Home Science', NULL, 'subject', '2.3', true),
  ('home-science/nutrition-and-food', 'Nutrition & Food Science', 'home-science', 'topic', '2.3', true),
  ('home-science/human-development-and-family', 'Human Development & Family Studies', 'home-science', 'topic', '2.3', true),
  ('home-science/textiles-and-resource-management', 'Textiles, Management & Extension', 'home-science', 'topic', '2.3', true)
ON CONFLICT (id) DO UPDATE
   SET label = excluded.label,
       parent_id = excluded.parent_id,
       level = excluded.level,
       active = true;

-- 3. Reclassify strictly specialist/degree paper questions out of General Science
--    Any question that ALSO appears in a General Studies / Prelims / LDC / UDC /
--    General Science paper stays safely in General Science.
WITH paper_flags AS (
  SELECT p.id AS paper_id,
    (
      (p.id ~* '(general.?stud|gs.?paper|prelim|general.?know|\bgk\b|ldc|udc|assistant|combined.*non|mts|clerk|typist|constable|general.?science|basic.?science|everyday|high.?school|middle.?school|primary.?school|employment.?officer|cao|excise|cooperative|audit|sub.?inspector|circle.?officer|accounts.?officer|mcs.?series|aptitude|surveyor)'
       OR p.exam_name ~* '(general studies|preliminary|general knowledge|general science|basic sciences|lower division|upper division|cooperative audit|inspector of excise|sub.?inspector|employment officer|middle school|primary school|high school|circle officer|accounts officer|general aptitude)')
      AND p.exam_name !~* '(physics paper|physics engineering|chemistry paper|zoology|botany|home science|legal metrology.*physics|x-ray technician|laboratory technician|laboratory assistant|chemist-ii|junior scientific officer|clinical research|microbiology|biochemistry|nursing science|forensic)'
      AND p.id !~* '(physics|physic|chemistry|chem\b|zoology|botany|home.?sc|x-ray|xray|lab.?tech|laboratory|clinical.?research|nursing|technical.?paper)'
    ) AS is_general,
    (p.id ~* 'home.?sc' OR p.exam_name ~* 'home science') AS is_home_science,
    (
      p.id ~* '(physics|physic|metrology|x-ray|xray|technical|tech\.|lab|chemist|iti|instructor|engineer|asce|mes|acf|scientific|forensic|electronics|electrical|mechanical|mining|architect|geology|fisheries|clinical|nurse|nursing|vet|agri|horti|coach|sericulture|forest.?service|zoology|botany|bio|pharma|medical|dental|chem)'
      OR p.exam_name ~* '(physics paper|physics engineering|chemistry|chemist|zoology|botany|biology|legal metrology|x-ray technician|laboratory|instructor.*iti|technical|scientific officer|engineering|asce|acf|forest service|clinical research|nursing|fisheries|horticulture|agriculture|veterinary|architect|mining|forensic|pharma|medical|dental|coach|sericulture|physics$)'
    ) AS is_specialist
  FROM papers p
),
q_routing AS (
  SELECT qc.question_id,
         qc.topic_id,
         cq.question,
         bool_or(pf.is_general) AS in_general,
         bool_or(pf.is_home_science) AS in_home_science,
         bool_or(pf.is_specialist AND NOT pf.is_general) AS in_specialist
  FROM question_classifications qc
  JOIN canonical_questions cq ON cq.id = qc.question_id
  JOIN appearances a ON a.canonical_id = qc.question_id
  JOIN paper_flags pf ON pf.paper_id = a.paper_id
  WHERE qc.subject_id = 'science' AND qc.review_status = 'approved'
  GROUP BY qc.question_id, qc.topic_id, cq.question
),
resolved AS (
  SELECT question_id,
    CASE
      WHEN in_home_science THEN 'home-science'
      WHEN topic_id = 'science/physics' THEN 'physics'
      WHEN topic_id = 'science/chemistry' THEN 'chemistry'
      WHEN topic_id = 'science/biology' THEN 'biology'
    END AS new_subject_id,
    CASE
      WHEN in_home_science THEN
        CASE
          WHEN question ~* '(nutri|vitamin|protein|calori|diet|food|malnutri|cook|meal|iron|calcium|carbohydrate|fat\b)' THEN 'home-science/nutrition-and-food'
          WHEN question ~* '(child|infant|adolescen|family|marriage|parent|pregnan|growth|development|preschool|play\b)' THEN 'home-science/human-development-and-family'
          ELSE 'home-science/textiles-and-resource-management'
        END
      WHEN topic_id = 'science/physics' THEN
        CASE
          WHEN question ~* '(quantum|planck|schr[oö]dinger|heisenberg|bohr|de broglie|photoelectric|compton|x-?ray|nuclear|radioactiv|fission|fusion|alpha|beta|gamma|decay|half.?life|relativity|lorentz|photon|laser|spectr|zeeman|stark|crystal|lattice|bragg|superconduct)' THEN 'physics/modern-and-nuclear'
          WHEN question ~* '(maxwell|gauss|biot.?savart|ampere|faraday|induct|capacit|magnetic|diamagnet|paramagnet|ferromagnet|electric|coulomb|poynting|dielectric|kirchhoff|transistor|diode|semiconductor|rectifier|amplifier|oscillator|logic gate|transformer|impedance|ac circuit|hall effect)' THEN 'physics/electromagnetism-and-electronics'
          WHEN question ~* '(interfer|diffract|polari[sz]|refract|reflect|lens|mirror|prism|grating|newton.?s ring|michelson|fresnel|fraunhofer|snell|wave|doppler|acoustic|ultrasonic|harmonic|resonance|standing wave|fiber optic|fibre optic|coherent)' THEN 'physics/optics-and-waves'
          WHEN question ~* '(thermo|entropy|enthalpy|carnot|isothermal|adiabatic|boltzmann|fermi.?dirac|bose.?einstein|maxwell.?boltzmann|black.?body|stefan|wien|specific heat|clausius|joule.?thomson|kinetic theory|mean free path|heat engine|partition function)' THEN 'physics/thermodynamics-and-statistical'
          WHEN question ~* '(orbit|kepler|gravitat|moment of inertia|angular momentum|torque|lagrang|hamilton|coriolis|centrifug|viscos|surface tension|bernoulli|poiseuille|reynold|elastic|young.?s modulus|poisson|rigidity|pendulum|rigid body|projectile|momentum|collision|friction)' THEN 'physics/mechanics-and-properties'
          ELSE 'physics/applied-and-general-physics'
        END
      WHEN topic_id = 'science/chemistry' THEN
        CASE
          WHEN question ~* '(alkane|alkene|alkyne|benzene|aromatic|alcohol|phenol|aldehyde|ketone|carboxylic|ester|amine|amide|polymer|isomer|chirality|enantiomer|sn1|sn2|aldol|cannizzaro|friedel|grignard|nucleophil|electrophil|hydrocarbon|iupac)' THEN 'chemistry/organic-chemistry'
          WHEN question ~* '(enthalpy|entropy|gibbs|equilibrium|kinetics|rate constant|order of reaction|arrhenius|electrode|nernst|electrochem|conductance|molarity|molality|colligative|raoult|osmotic|ph\b|buffer|thermodynamic|adsorption|colloid|phase rule|spectroscop)' THEN 'chemistry/physical-chemistry'
          WHEN question ~* '(periodic|orbital|hybridi[sz]|coordination|ligand|crystal field|lanthanide|actinide|transition metal|oxidation state|titration|chromatograph|gravimetric|qualitative|reagent|acid|base|salt|halide|oxide|complex)' THEN 'chemistry/inorganic-and-analytical'
          ELSE 'chemistry/applied-chemistry'
        END
      WHEN topic_id = 'science/biology' THEN
        CASE
          WHEN question ~* '(dna|rna|gene|genetic|chromosom|mitosis|meiosis|ribosom|mitochondri|cell|enzyme|protein synthesis|transcription|translation|mutation|mendel|allele|pcr|cloning|biotech|crispr|atp|glycolysis|krebs)' THEN 'biology/cell-genetics-and-molecular'
          WHEN question ~* '(bacteria|virus|fungus|fungi|microb|pathogen|stain|gram|culture|sterili[sz]|antibiotic|immun|antigen|antibod|vaccine|elisa|haematolog|hematolog|blood smear|urinalysis|centrifuge|microscop|autoclave|biopsy|serum|plasma)' THEN 'biology/microbiology-and-lab-sciences'
          WHEN question ~* '(plant|leaf|root|stem|xylem|phloem|photosynth|chlorophyll|flower|seed|fruit|angiosperm|gymnosperm|bryophyt|pteridophyt|algae|botany|ecosystem|biodiversity|food chain|transpiration|stomata|hormone.*auxin|gibberellin)' THEN 'biology/botany-and-ecology'
          WHEN question ~* '(heart|lung|kidney|liver|brain|nervous|neuron|endocrine|hormone|blood|digesti|respirat|excret|muscle|skeleton|bone|joint|eye|ear|reproduct|cardiac|renal|pulmonary|anatomy|physiology)' THEN 'biology/anatomy-and-physiology'
          ELSE 'biology/zoology-and-animal-science'
        END
    END AS new_topic_id
  FROM q_routing
  WHERE NOT in_general AND (in_home_science OR in_specialist)
    AND (in_home_science OR topic_id IN ('science/physics', 'science/chemistry', 'science/biology'))
)
UPDATE question_classifications qc
   SET subject_id = r.new_subject_id,
       subject_label = rt_sub.label,
       topic_id = r.new_topic_id,
       topic_label = rt_top.label,
       subtopic_id = NULL,
       subtopic_label = NULL,
       taxonomy_version = '2.3-science-split',
       updated_at = now()
  FROM resolved r
  JOIN review_taxonomy rt_sub ON rt_sub.id = r.new_subject_id
  JOIN review_taxonomy rt_top ON rt_top.id = r.new_topic_id
 WHERE qc.question_id = r.question_id
   AND qc.subject_id = 'science';

-- 4. Sync remaining General Science labels cleanly
UPDATE question_classifications qc
   SET subject_label = 'General Science',
       topic_label = COALESCE(rt.label, qc.topic_label),
       updated_at = now()
  FROM review_taxonomy rt
 WHERE qc.subject_id = 'science'
   AND qc.topic_id = rt.id
   AND (qc.subject_label <> 'General Science' OR qc.topic_label IS DISTINCT FROM rt.label);

UPDATE question_classifications
   SET subject_label = 'General Science',
       updated_at = now()
 WHERE subject_id = 'science'
   AND topic_id IS NULL
   AND subject_label <> 'General Science';

COMMIT;

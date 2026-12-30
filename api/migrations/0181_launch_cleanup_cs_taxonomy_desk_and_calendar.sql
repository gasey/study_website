-- 0181_launch_cleanup_cs_taxonomy_desk_and_calendar.sql
-- 1. Restore 1,915 non-CS questions corrupted to computer-science by the 2026-11-08
--    boilerplate tagging batch back to their saved contribution_revisions baseline
--    (eliminating 158 false CS rows in mizoram-health-service and purifying the
--    Computer Knowledge library and Group B / Stage-1 modules).
-- 2. Replace the 3 placeholder Finna Desk demo posts with real launch posts.
-- 3. Publish verified early-2027 MPSC schedule events (Notification No. 10 & Advts.
--    27–28 of 2026–27) plus honest 2027 Cycle TBA watch notices for Stage-1 modules.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Restore 2026-11-08 boilerplate false-positive computer-science rows
-- ---------------------------------------------------------------------------
WITH subj_labels AS (
    SELECT DISTINCT ON (subject_id) subject_id, subject_label
    FROM question_classifications
    ORDER BY subject_id, updated_at DESC
),
topic_labels AS (
    SELECT DISTINCT ON (topic_id) topic_id, topic_label
    FROM question_classifications
    WHERE topic_id IS NOT NULL
    ORDER BY topic_id, updated_at DESC
),
subtopic_labels AS (
    SELECT DISTINCT ON (subtopic_id) subtopic_id, subtopic_label
    FROM question_classifications
    WHERE subtopic_id IS NOT NULL
    ORDER BY subtopic_id, updated_at DESC
),
candidates AS (
    SELECT
        qc.question_id,
        CASE
            WHEN (cr.baseline->'record'->'classification'->>'topic_id') = 'general-studies/mizoram'
                THEN 'mizo'
            ELSE cr.baseline->'record'->'classification'->>'subject_id'
        END AS target_subject_id,
        CASE
            WHEN (cr.baseline->'record'->'classification'->>'topic_id') = 'general-studies/mizoram'
                THEN 'mizo/history'
            ELSE NULLIF(cr.baseline->'record'->'classification'->>'topic_id', '')
        END AS target_topic_id,
        CASE
            WHEN (cr.baseline->'record'->'classification'->>'topic_id') = 'general-studies/mizoram'
                THEN NULL
            ELSE NULLIF(cr.baseline->'record'->'classification'->>'subtopic_id', '')
        END AS target_subtopic_id
    FROM question_classifications qc
    JOIN contribution_revisions cr
      ON qc.evidence = 'Published review ' || cr.contribution_id
     AND cr.revision = 1
    WHERE qc.updated_at::date = '2026-11-08'
      AND qc.subject_id = 'computer-science'
      AND cr.payload->>'rationale' ~ 'Question ([0-9]+|None|W[0-9]+) assesses (computer science: Digital system hardware|computer networks: O|office applications:|databases: Relationa|operating systems: K)'
      AND NULLIF(cr.baseline->'record'->'classification'->>'subject_id', '') IS NOT NULL
      AND (cr.baseline->'record'->'classification'->>'subject_id') <> 'computer-science'
)
UPDATE question_classifications qc
SET subject_id     = c.target_subject_id,
    subject_label  = COALESCE(sl.subject_label, initcap(replace(c.target_subject_id, '-', ' '))),
    topic_id       = c.target_topic_id,
    topic_label    = CASE
                        WHEN c.target_topic_id IS NULL THEN NULL
                        ELSE COALESCE(tl.topic_label, initcap(replace(split_part(c.target_topic_id, '/', 2), '-', ' ')))
                     END,
    subtopic_id    = c.target_subtopic_id,
    subtopic_label = CASE
                        WHEN c.target_subtopic_id IS NULL THEN NULL
                        ELSE COALESCE(stl.subtopic_label, initcap(replace(split_part(c.target_subtopic_id, '/', 3), '-', ' ')))
                     END,
    evidence       = 'Restored pre-2026-11-08 baseline classification (0181)',
    updated_at     = now()
FROM candidates c
LEFT JOIN subj_labels sl ON sl.subject_id = c.target_subject_id
LEFT JOIN topic_labels tl ON tl.topic_id = c.target_topic_id
LEFT JOIN subtopic_labels stl ON stl.subtopic_id = c.target_subtopic_id
WHERE qc.question_id = c.question_id;

-- ---------------------------------------------------------------------------
-- 2. Replace the 3 Finna Desk demo posts with real launch posts
-- ---------------------------------------------------------------------------
DELETE FROM desk_broadcast_posts
WHERE id IN (
    'post_demo_taxicab_1729',
    'post_demo_neg_marking_poster',
    'post_demo_sunday_poll'
);

INSERT INTO desk_broadcast_posts (
    id, kind, tag, title, body,
    poster_name, poster_role, credit_text, source_url,
    poll_question, poll_options, poll_correct_index, poll_explanation,
    pinned, published, allow_comments, cta_label, cta_path,
    created_at, updated_at
) VALUES
(
    'post_launch_welcome_2026',
    'note',
    'Welcome',
    'Welcome to Finna — MPSC Past Papers, Mocks & Exam Countdowns',
    E'Everything you need for Mizoram PSC preparation is ready in one workspace:\n\n• **Stage-1 Exam Modules**: MCS Prelims, Group B (Gazetted & Non-Gazetted), LDC, UDC, Assistant, AAO, JAO, CAO, and MES (all 7 engineering branches).\n• **Full-Scroll Past Papers**: Practise continuously from where you left off and hide revealed answers anytime to re-test yourself.\n• **Timed Mocks & Custom Mixes**: Attempt any full past paper under official timing or generate a custom random subject-mix paper.\n• **Personal Exam Countdown**: Set your target exam date on Home or any exam page to track daily pace and calendar reminders.',
    'Finna Desk',
    'Editorial Team',
    'Finna · Mizoram PSC Study Workspace',
    '',
    '',
    '[]'::jsonb,
    NULL,
    '',
    TRUE,
    TRUE,
    TRUE,
    'Browse All Exam Modules',
    '/exams',
    now() - interval '5 minutes',
    now() - interval '5 minutes'
),
(
    'post_launch_mpsc_marking_poll_2026',
    'poll',
    'MPSC Quick Check',
    'MPSC Objective Paper Marking Rule',
    'Quick pre-mock check before you start a timed paper on Finna. How does negative marking apply to a 2-mark objective question in MPSC direct recruitment papers (MCS Prelims, Group B, LDC, UDC, JAO, MES)?',
    'Finna Desk',
    'Editorial Team',
    'Based on MPSC Combined Examination Notices',
    '',
    'In a 2-mark MPSC objective paper with one-third negative marking, how much is deducted for each wrong answer?',
    '["No negative marking (0)", "0.25 marks (one-eighth)", "0.50 marks (one-fourth)", "0.67 marks (one-third of 2 marks)"]'::jsonb,
    3,
    'Under MPSC''s standard 1/3rd negative marking rule, each wrong answer deducts one-third of the marks assigned to that question — 0.67 marks on a 2-mark MCQ. Unattempted questions carry zero penalty, so smart elimination beats blind guessing.',
    FALSE,
    TRUE,
    TRUE,
    'Practise Group B Papers',
    '/exams/group-b-non-gazetted',
    now() - interval '15 minutes',
    now() - interval '15 minutes'
),
(
    'post_launch_daily_study_tip_2026',
    'tip',
    'Study Tip',
    'Daily Current Affairs Briefs & Computer Knowledge Library',
    E'Two high-scoring habits you can build in 15 minutes a day:\n\n1. **Current Affairs Hub**: Read today''s official Daily Brief (compiled from DIPR Mizoram, PIB, RBI, and AIR releases) and review verified **Then vs Now** updates on past MPSC questions.\n2. **Computer Knowledge Library**: Switch between **Non-Technical** (LDC, UDC, Assistant, Group B) and **Technical** (MES Computer & IT, JE, Programmer) tracks tailored to your exam syllabus.',
    'Finna Desk',
    'Editorial Team',
    'Finna Study Desk',
    '',
    '',
    '[]'::jsonb,
    NULL,
    '',
    FALSE,
    TRUE,
    FALSE,
    'Open Current Affairs Hub',
    '/subjects/current-affairs',
    now() - interval '30 minutes',
    now() - interval '30 minutes'
)
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. Verified early-2027 MPSC schedule + honest 2027 Cycle TBA watch notices
-- ---------------------------------------------------------------------------
UPDATE exam_calendar_events
SET title             = 'Junior Accounts Officer (JAO) · Written Examination',
    starts_on         = DATE '2027-02-11',
    ends_on           = DATE '2027-02-11',
    date_precision    = 'exact',
    tentative         = FALSE,
    date_label        = '11 Feb 2027',
    summary           = 'Written examination for Junior Accounts Officer (JAO) under Advt. No. 24 of 2026–27 (MPSC Admit Card Download Notification No. 10 of 2026–27). Admit cards available 16–31 Jan 2027 on mpsconline.mizoram.gov.in.',
    source_url        = 'https://mpsc.mizoram.gov.in/page/2026-schedulep',
    source_reference  = 'MPSC Notification No. 10 of 2026–27 (Advt. No. 24 of 2026–27)',
    verification_note = 'Verified against MPSC 2026–27 official exam schedule & admit card notice.',
    verified_on       = DATE '2026-12-30',
    pinned            = TRUE,
    state             = 'published',
    updated_at        = now()
WHERE id = 'cal_jao_feb_2027';

INSERT INTO exam_calendar_events (
    id, collection_id, title, kind, starts_on, ends_on,
    summary, source_url, source_reference, verification_note, verified_on,
    state, date_precision, tentative, date_label, vacancies, pinned, published_at
) VALUES
(
    'cal_jao_admit_2027',
    'junior-accounts-officer',
    'Junior Accounts Officer (JAO) · Admit Card Download Window',
    'admit_card',
    DATE '2027-01-16',
    DATE '2027-01-31',
    'Download hall tickets for Junior Accounts Officer (Advt. No. 24 of 2026–27) from the MPSC Online Portal ahead of the 11 Feb 2027 written exam.',
    'https://mpsconline.mizoram.gov.in',
    'MPSC Notification No. 10 of 2026–27',
    'Official admit card download window.',
    DATE '2026-12-30',
    'published', 'exact', FALSE, '16–31 Jan 2027', '', FALSE, now()
),
(
    'cal_mhs_spec_exam_2027',
    'mizoram-health-service',
    'Senior Grade of Mizoram Health Service (Specialist) · Written Exam',
    'exam',
    DATE '2027-01-19',
    DATE '2027-01-20',
    'Written examination for Senior Grade of Mizoram Health Service (Specialist Sub-Cadre) under Advt. No. 23 of 2026–27. Admit card download: 6–16 Jan 2027.',
    'https://mpsc.mizoram.gov.in/page/2026-schedulep',
    'MPSC Notification No. 10 of 2026–27 (Advt. No. 23 of 2026–27)',
    'Verified against MPSC 2026–27 schedule.',
    DATE '2026-12-30',
    'published', 'exact', FALSE, '19–20 Jan 2027', '', TRUE, now()
),
(
    'cal_jso_exam_2027',
    'junior-scientific-officer-chemis',
    'Junior Scientific Officer (Forensic Science Lab) · Written Exam',
    'exam',
    DATE '2027-01-28',
    DATE '2027-02-05',
    'Written examination for Junior Scientific Officer (Directorate of Forensic Science Laboratory) under Advt. No. 18 of 2026–27. Admit card download: 9–22 Jan 2027.',
    'https://mpsc.mizoram.gov.in/page/2026-schedulep',
    'MPSC Notification No. 10 of 2026–27 (Advt. No. 18 of 2026–27)',
    'Verified against MPSC 2026–27 schedule.',
    DATE '2026-12-30',
    'published', 'exact', FALSE, '28 Jan – 5 Feb 2027', '', FALSE, now()
),
(
    'cal_io_ict_deadline_2027',
    NULL,
    'Informatics Officer (ICT Dept.) · Application Deadline',
    'deadline',
    DATE '2027-01-21',
    DATE '2027-01-21',
    'Last date for online application to Informatics Officer under ICT Department (Advt. No. 28 of 2026–27, 4 posts) on mpsconline.mizoram.gov.in.',
    'https://mpsc.mizoram.gov.in/page/advertisement-2026-2027p',
    'MPSC Advt. No. 28 of 2026–27',
    'Verified against MPSC 2026–27 advertisements page.',
    DATE '2026-12-30',
    'published', 'exact', FALSE, '21 Jan 2027', '4 posts', FALSE, now()
),
(
    'cal_hst_deadline_2027',
    'high-school-teacher-science-math',
    'High School Teacher (General, Maths & Science) · Application Deadline',
    'deadline',
    DATE '2027-02-04',
    DATE '2027-02-04',
    'Last date for online applications to High School Teacher under School Education Department (Advt. No. 27 of 2026–27, 57 vacancies across General, Mathematics, and Science).',
    'https://mpsc.mizoram.gov.in/page/advertisement-2026-2027p',
    'MPSC Advt. No. 27 of 2026–27',
    'Verified against MPSC 2026–27 advertisements page.',
    DATE '2026-12-30',
    'published', 'exact', FALSE, '4 Feb 2027', '57 posts', TRUE, now()
),
(
    'cal_watch_mcs_prelims_2027',
    'combined-prelims',
    'MCS Combined Competitive (Prelims) · 2027 Cycle Watch',
    'notification',
    NULL, NULL,
    'Official 2027 notification date is awaited from MPSC. Set your own target date in the Exam Countdown banner to pace your MCS Prelims revision; Finna will update this entry once MPSC publishes the official notice.',
    'https://mpsc.mizoram.gov.in/page/2026-schedulep',
    'MPSC Official Schedule Portal',
    'Honest TBA watch entry pending official MPSC 2027 notification.',
    DATE '2026-12-30',
    'published', 'tba', TRUE, '2027 Cycle · TBA', '', FALSE, now()
),
(
    'cal_watch_group_b_gaz_2027',
    'group-b-gazetted',
    'Group B (Gazetted) Combined Competitive · 2027 Cycle Watch',
    'notification',
    NULL, NULL,
    'Official 2027 Group B (Gazetted) recruitment dates are awaited from MPSC. Use the personal Exam Countdown on the Group B Gazetted module to plan your syllabus and mock pace.',
    'https://mpsc.mizoram.gov.in/page/advertisement-2026-2027p',
    'MPSC Official Advertisements Portal',
    'Honest TBA watch entry pending official MPSC 2027 notification.',
    DATE '2026-12-30',
    'published', 'tba', TRUE, '2027 Cycle · TBA', '', FALSE, now()
),
(
    'cal_watch_group_b_ng_2027',
    'group-b-non-gazetted',
    'Group B (Non-Gazetted) Combined Competitive · 2027 Cycle Watch',
    'notification',
    NULL, NULL,
    'Official 2027 Group B (Non-Gazetted) schedule is awaited from MPSC. Practise Common and Technical branch papers now and set a personal study target date.',
    'https://mpsc.mizoram.gov.in/page/advertisement-2026-2027p',
    'MPSC Official Advertisements Portal',
    'Honest TBA watch entry pending official MPSC 2027 notification.',
    DATE '2026-12-30',
    'published', 'tba', TRUE, '2027 Cycle · TBA', '', FALSE, now()
),
(
    'cal_watch_ldc_2027',
    'ldc',
    'Lower Divisional Clerk (LDC) · 2027 Cycle Watch',
    'notification',
    NULL, NULL,
    'Following the late-2026 LDC written and typing cycle, the next MPSC LDC notification date is awaited. Watch the official MPSC portal and keep Basic Computer Knowledge sharp.',
    'https://mpsc.mizoram.gov.in/page/2026-schedulep',
    'MPSC Official Schedule Portal',
    'Honest TBA watch entry pending official MPSC 2027 notification.',
    DATE '2026-12-30',
    'published', 'tba', TRUE, '2027 Cycle · TBA', '', FALSE, now()
),
(
    'cal_watch_udc_2027',
    'udc',
    'Upper Divisional Clerk (UDC) · 2027 Cycle Watch',
    'notification',
    NULL, NULL,
    'Following the 19 Nov 2026 UDC written exam, the next UDC recruitment schedule is awaited from MPSC. All 2026 UDC papers are available for practice and timed mocks on Finna.',
    'https://mpsc.mizoram.gov.in/page/2026-schedulep',
    'MPSC Official Schedule Portal',
    'Honest TBA watch entry pending official MPSC 2027 notification.',
    DATE '2026-12-30',
    'published', 'tba', TRUE, '2027 Cycle · TBA', '', FALSE, now()
),
(
    'cal_watch_assistant_2027',
    'assistant',
    'Assistant (Mizoram Secretariat / Ministerial) · 2027 Cycle Watch',
    'notification',
    NULL, NULL,
    'Official 2027 Assistant exam dates are awaited from MPSC. Practise past papers, essay/precis prompts, and full timed mocks in the Assistant module.',
    'https://mpsc.mizoram.gov.in/page/advertisement-2026-2027p',
    'MPSC Official Advertisements Portal',
    'Honest TBA watch entry pending official MPSC 2027 notification.',
    DATE '2026-12-30',
    'published', 'tba', TRUE, '2027 Cycle · TBA', '', FALSE, now()
),
(
    'cal_watch_aao_2027',
    'aao-t-w-aaao-field-facilitator-2',
    'Assistant Audit / Accounts Officer (AAO) · 2027 Cycle Watch',
    'notification',
    NULL, NULL,
    'Official 2027 AAO notification date is awaited from MPSC. Set a personal target date on the AAO exam page to track daily practice.',
    'https://mpsc.mizoram.gov.in/page/advertisement-2026-2027p',
    'MPSC Official Advertisements Portal',
    'Honest TBA watch entry pending official MPSC 2027 notification.',
    DATE '2026-12-30',
    'published', 'tba', TRUE, '2027 Cycle · TBA', '', FALSE, now()
),
(
    'cal_watch_cao_2027',
    'cooperative-audit-officer',
    'Cooperative Audit Officer (CAO) · 2027 Cycle Watch',
    'notification',
    NULL, NULL,
    'Official 2027 CAO recruitment schedule is awaited from MPSC. All past GS I–III and Cooperative papers are ready for full-scroll practice and timed mocks.',
    'https://mpsc.mizoram.gov.in/page/advertisement-2026-2027p',
    'MPSC Official Advertisements Portal',
    'Honest TBA watch entry pending official MPSC 2027 notification.',
    DATE '2026-12-30',
    'published', 'tba', TRUE, '2027 Cycle · TBA', '', FALSE, now()
),
(
    'cal_watch_mes_2027',
    'mes',
    'Mizoram Engineering Service (MES) · 2027 Cycle Watch',
    'notification',
    NULL, NULL,
    'Official 2027 MES Combined Competitive schedule is awaited from MPSC. Use the 7-branch MES Official Guide & Syllabus Checklist to track branch coverage.',
    'https://mpsc.mizoram.gov.in/page/2026-schedulep',
    'MPSC Official Schedule Portal',
    'Honest TBA watch entry pending official MPSC 2027 notification.',
    DATE '2026-12-30',
    'published', 'tba', TRUE, '2027 Cycle · TBA', '', FALSE, now()
)
ON CONFLICT (id) DO NOTHING;

COMMIT;

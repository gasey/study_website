"""Tests for Taxonomy Leak Guardrail (Guardrails T1–T4)."""

from app.services.taxonomy_guardrail import (
    check_comprehension_passage_integrity,
    check_mcq_integrity,
    check_placeholder_direction,
    check_taxonomy_assignment,
    is_boilerplate_rationale,
    requires_comprehension_passage,
    scrub_known_substring_traps,
)


def test_t1_blocks_boilerplate_bulk_tagging_rationale():
    bad_rationale = (
        "Owner delegated acceptance of saved AI tagging review; no independent human or answer verification. "
        "Question 78 assesses computer science: Digital system hardware, CPU architecture, and basic computing tools. "
        "Appropriately classified under computer-science."
    )
    assert is_boilerplate_rationale(bad_rationale) is True
    errors = check_taxonomy_assignment(
        new_subject_id="computer-science",
        old_subject_id="dental",
        question_text="Port wine stain is characteristic feature of:",
        options=["Peutz Jegers Syndrome", "Sturge weber Syndrome", "Albright's Syndrome", "Lymphangioma"],
        paper_title="Technical Paper-I - Jr. of MHS (Dental Surgeon Sub-Cadre), 2025",
        collection_ids=["mizoram-health-service"],
        rationale=bad_rationale,
    )
    assert any("Guardrail T1" in e for e in errors)
    assert any("Guardrail T2" in e for e in errors)
    assert any("Guardrail T3" in e for e in errors)


def test_t2_blocks_medical_dental_questions_leaking_into_cs_finance_or_nursing():
    # Dental cusp question cannot be tagged financial-rules-and-accounts
    errs_fin = check_taxonomy_assignment(
        new_subject_id="financial-rules-and-accounts",
        old_subject_id="dental",
        question_text="Which cusp is poorly developed in a permanent maxillary second molar?",
        paper_title="Grade-III of Mizoram Health Service (Dental Surgeon Sub-Cadre)",
        collection_ids=["mizoram-health-service"],
    )
    assert any("Guardrail T2" in e for e in errs_fin)
    assert any("Guardrail T3" in e for e in errs_fin)

    # GDMO doctor question in MHS cannot be tagged nursing
    errs_nurse = check_taxonomy_assignment(
        new_subject_id="nursing",
        old_subject_id="medicine",
        question_text="First enzyme to be raised in myocardial infarction is:",
        paper_title="Technical Competitive Examination for Junior Grade of MHS (GDMO Sub-Cadre)",
        collection_ids=["mizoram-health-service"],
    )
    assert any("Guardrail T2" in e for e in errs_nurse)

    # MES engineering paper cannot be tagged financial-rules-and-accounts
    errs_mes = check_taxonomy_assignment(
        new_subject_id="financial-rules-and-accounts",
        old_subject_id="civil-engineering",
        question_text="The water-cement ratio for concrete slump test is governed by:",
        paper_title="Mizoram Engineering Service (MES) Civil Paper-I",
        collection_ids=["mes"],
    )
    assert any("Guardrail T2" in e for e in errs_mes)


def test_t3_rejects_known_substring_traps_for_computer_science():
    # Each of these historically tricked naive substring matchers (Ram, Java, LAN, Port, Register)
    traps = [
        ("general-studies", "Give an account of the contributions of Raja Ram Mohan Roy in the making of modern India."),
        ("general-studies", "Shri Ram Nath Kovind is the second President of India who has visited Siachen."),
        ("general-knowledge", "The VB-G RAM G Act (2025) is intended to replace which of the following?"),
        ("general-knowledge", "How are In Lama Thangchhuah and Ram Lama Thangchhuah different from each other?"),
        ("general-knowledge", "Which man is known as Java Man?"),
        ("dental", "Clavulanic acid is used to inhibit beta-lactamase in oral infections."),
        ("dental", "Port wine stain is characteristic feature of Sturge Weber Syndrome."),
        ("medicine", "The most common cause of removing name of a doctor from the Medical Register is:"),
        ("medicine", "In posterior triangle of the neck, the anterior rami of C5 to T1 intermingle."),
        ("general-studies", "The slogan 'Go back to the Vedas' was propounded by:"),
    ]
    for old_subj, stem in traps:
        errs = check_taxonomy_assignment(
            new_subject_id="computer-science",
            old_subject_id=old_subj,
            question_text=stem,
            paper_title="Combined Competitive Examination 2026",
        )
        assert errs, f"Expected Guardrail T3 to reject trap: {stem}"
        assert any("Guardrail T3" in e for e in errs)


def test_t3_allows_genuine_computer_science_and_domain_questions():
    # Real Basic Computer Knowledge question on LDC/UDC paper passes cleanly
    assert (
        check_taxonomy_assignment(
            new_subject_id="computer-science",
            old_subject_id="general-knowledge",
            question_text="Which of the following is volatile primary memory in a computer system?",
            options=["RAM", "ROM", "Hard Disk", "SSD"],
            paper_title="Lower Division Clerk (LDC) Paper-II",
            collection_ids=["ldc"],
            rationale="Question directly tests volatile RAM vs non-volatile storage.",
        )
        == []
    )

    # Real Electrical Engineering question on MES passes cleanly
    assert (
        check_taxonomy_assignment(
            new_subject_id="electrical-engineering",
            old_subject_id="electronics-and-communication",
            question_text="During forward blocking state, a thyristor conducts leakage current across its junction.",
            paper_title="Mizoram Engineering Service (MES) Electrical Paper-I",
            collection_ids=["mes"],
            rationale="Power electronics thyristor switching characteristics.",
        )
        == []
    )

    # Real Nursing question on Staff Nurse paper passes cleanly
    assert (
        check_taxonomy_assignment(
            new_subject_id="nursing",
            old_subject_id="medicine",
            question_text="Which nursing intervention prevents bed sores in a bedridden ward patient?",
            paper_title="Staff Nurse Direct Recruitment 2026",
            collection_ids=["staff-nurse"],
            rationale="Bedside nursing care for pressure ulcer prevention.",
        )
        == []
    )


def test_t4_allows_within_subject_and_close_sibling_refinements():
    # Same subject topic refinement (non-boilerplate) is always allowed
    assert (
        check_taxonomy_assignment(
            new_subject_id="medicine",
            old_subject_id="medicine",
            question_text="Most common chromosomal anomaly in abortion is:",
            collection_ids=["mizoram-health-service"],
            rationale="Refining topic to obstetrics-and-gynaecology.",
        )
        == []
    )

    # Close sibling transitions (GK <-> GS, Law <-> Mizoram Admin & Law, Financial <-> Service Rules)
    assert (
        check_taxonomy_assignment(
            new_subject_id="general-studies",
            old_subject_id="general-knowledge",
            question_text="Who founded the Brahmo Samaj?",
            rationale="Standardizing under Indian History topic.",
        )
        == []
    )
    assert (
        check_taxonomy_assignment(
            new_subject_id="mizoram-administration-and-law",
            old_subject_id="law",
            question_text="Discuss the Mizoram Prevention of Malpractices at Examination Act, 1990.",
            rationale="State-specific Mizoram statute.",
        )
        == []
    )


def test_explicit_owner_cross_domain_override_works_when_non_boilerplate():
    # Single-question owner override skips T2/T3 while still enforcing T1 boilerplate block
    assert (
        check_taxonomy_assignment(
            new_subject_id="financial-rules-and-accounts",
            old_subject_id="general-studies",
            question_text="Which rule governs departmental procurement limits?",
            collection_ids=["mes"],
            rationale="Confirmed directly from printed paper question text.",
            allow_cross_domain_override=True,
        )
        == []
    )
    assert scrub_known_substring_traps("Raja Ram Mohan Roy and Java Man").strip() == "and"


def test_c1_blocks_passage_dependent_comprehension_mcq_without_passage():
    errs = check_comprehension_passage_integrity(
        question_text="According to the passage, science and religion both:",
        passage=None,
        question_type="mcq",
        status="live",
    )
    assert errs and "Guardrail C1" in errs[0]
    assert requires_comprehension_passage("What is the appropriate title for the above passage?") is True

    # Passes cleanly once passage is attached
    assert (
        check_comprehension_passage_integrity(
            question_text="According to the passage, science and religion both:",
            passage="Science and religion have long been seen as complementary quests for truth...",
            question_type="mcq",
            status="live",
        )
        == []
    )

    # Self-contained inline mini-passage (>= 170 chars) and grammar-usage questions pass cleanly
    inline = (
        'In the passage: "Then the mother rose and came into the kitchen. She looked at the two women, '
        'at her children, and then slowly closed the window against the cold evening wind." '
        'What is the mood of the mother?'
    )
    assert check_comprehension_passage_integrity(question_text=inline, passage=None) == []
    assert (
        check_comprehension_passage_integrity(
            question_text="Read the above passage again. Identify the part of speech of 'above'",
            passage=None,
        )
        == []
    )


def test_d1_blocks_stale_placeholder_direction_on_live_questions():
    placeholder = (
        "Read the printed question and all shared passages, tables and figures in the source image."
    )

    # Rejects live question with placeholder direction and no diagram/figure
    errs_no_fig = check_placeholder_direction(placeholder)
    assert errs_no_fig and "Guardrail D1" in errs_no_fig[0]

    # Rejects live question with placeholder direction when passage is already attached (even with figure)
    errs_with_passage = check_placeholder_direction(
        direction=placeholder,
        passage="The monsoon arrives in Mizoram by early June...",
        has_diagram=True,
        figure_image="figures/map.png",
        status="live",
    )
    assert errs_with_passage and "Guardrail D1" in errs_with_passage[0]

    # Passes when diagram or figure image is attached and no passage is present
    assert check_placeholder_direction(placeholder, has_diagram=True) == []
    assert check_placeholder_direction(placeholder, figure_image="figures/q95.png") == []

    # Passes when status is held (not live)
    assert check_placeholder_direction(placeholder, status="held") == []

    # Passes for normal editorial directions or empty direction
    assert check_placeholder_direction("Choose the word nearest in meaning to the underlined word.") == []
    assert check_placeholder_direction(None) == []


def test_m1_enforces_mcq_option_and_keyed_answer_integrity():
    # Rejects < 2 options on live MCQ
    for bad_opts in (None, [], ["Only option"]):
        errs = check_mcq_integrity(question_type="mcq", options=bad_opts, status="live")
        assert errs and any("Guardrail M1" in e for e in errs)

    # Rejects blank / whitespace-only options
    errs_blank = check_mcq_integrity(
        question_type="mcq",
        options=["Aizawl", "   ", "Lunglei", "Champhai"],
        answer_text="Aizawl",
        answer_source="official",
    )
    assert errs_blank and any("Guardrail M1" in e for e in errs_blank)

    # Rejects keyed answer_text not present in options across official/key/derived sources
    for src in ("official", "key", "derived"):
        errs_mismatch = check_mcq_integrity(
            question_type="mcq",
            options=["Aizawl", "Lunglei", "Champhai", "Kolasib"],
            answer_text="Serchhip",
            answer_source=src,
            status="live",
        )
        assert errs_mismatch and any("Guardrail M1" in e for e in errs_mismatch)

    # Passes valid live MCQs (keyed and unkeyed)
    assert (
        check_mcq_integrity(
            question_type="mcq",
            options=["Aizawl", "Lunglei", "Champhai", "Kolasib"],
            answer_text="Aizawl",
            answer_source="official",
            status="live",
        )
        == []
    )
    assert (
        check_mcq_integrity(
            question_type="mcq",
            options=["True", "False"],
            answer_text=None,
            answer_source="none",
            status="live",
        )
        == []
    )

    # Passes descriptive questions and held questions without triggering M1
    assert check_mcq_integrity(question_type="descriptive", options=[], status="live") == []
    assert (
        check_mcq_integrity(
            question_type="mcq",
            options=["Only one"],
            answer_text="Missing",
            answer_source="official",
            status="held",
        )
        == []
    )


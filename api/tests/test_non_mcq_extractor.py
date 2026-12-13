"""Unit tests for the read-only MCQ -> Non-MCQ extraction guardrails & grader."""
from app.services.non_mcq_extractor import (
    classify_question,
    grade_submission,
    project_public_item,
)


def _row(
    question: str,
    answer_text: str,
    *,
    options: list[str] | None = None,
    direction: str = "",
    passage: str = "",
    has_diagram: bool = False,
    figure_image: str | None = None,
    qid: str = "q-1",
) -> dict:
    return {
        "id": qid,
        "question": question,
        "options": options or [answer_text, "Distractor 1", "Distractor 2", "Distractor 3"],
        "answer_text": answer_text,
        "direction": direction,
        "passage": passage,
        "has_diagram": has_diagram,
        "figure_image": figure_image,
    }


def test_global_hard_rejects():
    # Diagram
    r = classify_question(_row("Identify the part marked X.", "Nucleus", has_diagram=True), ["science/biology"])
    assert r.status == "rejected" and r.reject_reason == "has_diagram"

    # Passage
    r = classify_question(_row("What does the author mean?", "Freedom", passage="Long passage..."), ["english/grammar"])
    assert r.status == "rejected" and r.reject_reason == "has_passage"

    # Multi-statement
    r = classify_question(_row("Consider the following statements: 1. ... 2. ...", "1 only"), ["general-studies/indian-polity"])
    assert r.status == "rejected" and r.reject_reason == "multi_part_or_match_list"

    # Meta-answer
    r = classify_question(_row("What is true about Parliament?", "All of the above"), ["general-studies/indian-polity"])
    assert r.status == "rejected" and r.reject_reason == "meta_answer"

    # Option-dependent stem (with rewrite candidate flag)
    r = classify_question(
        _row("Which of the following is the capital of Mizoram?", "Aizawl"),
        ["general-studies/geography"],
    )
    assert r.status == "rejected"
    assert r.reject_reason == "option_dependent_stem"
    assert r.rewrite_candidate is True

    # Negative stem
    r = classify_question(_row("Which river is NOT a tributary of Ganga?", "Narmada"), ["general-studies/geography"])
    assert r.status == "rejected" and r.reject_reason == "negative_or_exclusion_stem"


def test_english_guardrails():
    # Cloze preposition -> fill_blank auto_approved + hint_tag extracted
    r = classify_question(
        _row("Fill in the blank with the correct preposition: She is fond ____ music.", "of"),
        ["english/grammar"],
    )
    assert r.status == "auto_approved"
    assert "fill_blank" in r.eligible_modes
    assert r.hint_tag == "Preposition"
    assert r.prompt_text == "She is fond ____ music."
    assert grade_submission("of", r.answer_canonical, r.answer_aliases, r.answer_type).correct is True
    assert grade_submission("on", r.answer_canonical, r.answer_aliases, r.answer_type).correct is False

    # Synonym/Antonym -> reveal_recall only (never open typed single_answer)
    r = classify_question(
        _row("Choose the synonym of the word 'Benevolent'.", "Kind"),
        ["english/vocabulary"],
    )
    assert "single_answer" not in r.eligible_modes
    assert r.eligible_modes == ("reveal_recall",)

    # Error spotting -> hard reject
    r = classify_question(
        _row("(A) He go / (B) to school / (C) every day / (D) No error", "No error"),
        ["english/sentence-correction"],
    )
    assert r.status == "rejected" and r.reject_reason == "english_error_spotting"

    # Comprehension excluded
    r = classify_question(_row("What is the main theme?", "Courage"), ["english/comprehension"])
    assert r.status == "rejected" and r.reject_reason == "outside_priority_domains"


def test_polity_guardrails_and_strict_grading():
    r = classify_question(
        _row("Which Article of the Indian Constitution abolishes untouchability?", "Article 17"),
        ["general-studies/indian-polity"],
    )
    assert r.status == "auto_approved"
    assert "single_answer" in r.eligible_modes
    assert r.answer_type == "article"
    assert "17" in r.answer_aliases
    assert "art 17" in r.answer_aliases

    # Strict 0-typo grading on articles
    assert grade_submission("17", r.answer_canonical, r.answer_aliases, r.answer_type).correct is True
    assert grade_submission("Art. 17", r.answer_canonical, r.answer_aliases, r.answer_type).correct is True
    assert grade_submission("Article 18", r.answer_canonical, r.answer_aliases, r.answer_type).correct is False

    # Schedule Roman/Arabic aliases
    r2 = classify_question(
        _row("Which Schedule deals with official languages?", "Eighth Schedule"),
        ["general-knowledge/indian-polity"],
    )
    assert r2.status == "auto_approved"
    assert grade_submission("8th Schedule", r2.answer_canonical, r2.answer_aliases, r2.answer_type).correct is True
    assert grade_submission("8", r2.answer_canonical, r2.answer_aliases, r2.answer_type).correct is True


def test_history_guardrails_honorifics_and_years():
    # Honorific stripping + curated aliases
    r = classify_question(
        _row("Who founded the Brahmo Samaj?", "Raja Ram Mohan Roy"),
        ["general-studies/indian-history"],
    )
    assert r.status == "auto_approved"
    assert grade_submission("Ram Mohan Roy", r.answer_canonical, r.answer_aliases, r.answer_type).correct is True

    # Year promotion + strict 0-typo grading on years
    r2 = classify_question(
        _row("In which year was the Battle of Plassey fought?", "23 June 1757"),
        ["general-studies/indian-history"],
    )
    assert r2.status == "auto_approved"
    assert r2.answer_canonical == "1757"
    assert r2.answer_type == "year"
    assert grade_submission("1757", r2.answer_canonical, r2.answer_aliases, r2.answer_type).correct is True
    assert grade_submission("1758", r2.answer_canonical, r2.answer_aliases, r2.answer_type).correct is False


def test_geography_guardrails():
    # Context-aware suffix stripping ("River" in prompt)
    r = classify_question(
        _row("Which river is known as the Dakshin Ganga?", "Godavari River"),
        ["general-studies/geography"],
    )
    assert r.status == "auto_approved"
    assert grade_submission("Godavari", r.answer_canonical, r.answer_aliases, r.answer_type).correct is True

    # Spatial ordering -> rejected with future_mode='ordering'
    r2 = classify_question(
        _row("Arrange the following peaks from north to south.", "K2, Nanda Devi, Anamudi"),
        ["general-studies/geography"],
    )
    assert r2.status == "rejected" and r2.future_mode == "ordering"

    # Coordinate normalization + strict 0-typo grading
    r3 = classify_question(
        _row("What is the Standard Meridian of India?", "82.5° E"),
        ["general-studies/geography"],
    )
    assert r3.status == "auto_approved"
    assert r3.answer_type == "coordinate"
    assert grade_submission("82.5 E", r3.answer_canonical, r3.answer_aliases, r3.answer_type).correct is True
    assert grade_submission("82.5 W", r3.answer_canonical, r3.answer_aliases, r3.answer_type).correct is False


def test_general_science_non_technical_gate():
    # Everyday science -> auto_approved + alias equivalence
    r = classify_question(
        _row("What is the chemical name of baking soda?", "Sodium bicarbonate"),
        ["science/chemistry"],
    )
    assert r.status == "auto_approved"
    assert grade_submission("NaHCO3", r.answer_canonical, r.answer_aliases, r.answer_type).correct is True

    # SI unit symbol accepted when stem asks for unit
    r_unit = classify_question(
        _row("What is the SI unit of force?", "Newton"),
        ["science/physics"],
    )
    assert r_unit.status == "auto_approved"
    assert grade_submission("N", r_unit.answer_canonical, r_unit.answer_aliases, r_unit.answer_type).correct is True

    # Technical calculation / circuit / stoichiometry -> hard reject
    r_tech1 = classify_question(
        _row("Calculate the molarity of a 0.5 mol NaCl solution in 250 cm3.", "2 M"),
        ["science/chemistry"],
    )
    assert r_tech1.status == "rejected" and r_tech1.reject_reason == "technical_science_stem"

    r_tech2 = classify_question(
        _row("A body of 5 kg moves at 10 m/s. Find its kinetic energy.", "250 J"),
        ["science/physics"],
    )
    assert r_tech2.status == "rejected" and r_tech2.reject_reason == "technical_science_numerical_problem"

    # Zero-leak public projection
    pub = project_public_item(r)
    assert "options" not in pub
    assert "answer_text" not in pub
    assert "answer_canonical" not in pub
    assert pub["can_reveal_options"] is True
    assert pub["word_count"] == 2

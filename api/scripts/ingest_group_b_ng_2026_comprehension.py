#!/usr/bin/env python3
"""Ingest 2026 Group B (Non-Gazetted) Part-A Reading Comprehension & Précis passages
directly from verified official MPSC PDFs on Oracle, plus tidy Group B NG
comprehension topic tags.

Idempotent: deterministic IDs with ON CONFLICT DO NOTHING.
Dry-run by default; pass --apply to write to Postgres.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

import psycopg

SCRIPT_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPT_DIR))
import recover_comprehension_passages as rcp

DEFAULT_PDF_ROOT = Path("/srv/study/papers/source")


def pdf_text(pdf_path: Path, first_page: int, last_page: int) -> str:
    raw = subprocess.run(
        ["pdftotext", "-f", str(first_page), "-l", str(last_page), str(pdf_path), "-"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return rcp.clean_pdf_text(raw)


def slice_between(text: str, start_anchor: str, end_anchor: str | None) -> str:
    m1 = re.search(start_anchor, text, re.IGNORECASE | re.DOTALL)
    if not m1:
        raise ValueError(f"Start anchor not found: {start_anchor!r}")
    sub = text[m1.start() :]
    if end_anchor:
        m2 = re.search(end_anchor, sub, re.IGNORECASE | re.DOTALL)
        if not m2:
            raise ValueError(f"End anchor not found: {end_anchor!r}")
        return sub[: m2.start()].strip()
    return sub.strip()


def clean_questions_block(raw: str) -> str:
    lines = [ln.strip() for ln in raw.replace("\r\n", "\n").splitlines() if ln.strip()]
    out = []
    for ln in lines:
        if re.fullmatch(r"Series\s*-\s*[A-D]", ln, re.IGNORECASE):
            continue
        if re.fullmatch(r"\*+", ln):
            continue
        out.append(ln)
    return "\n".join(out).strip()


def build_records(pdf_root: Path) -> list[dict]:
    records: list[dict] = []

    # 1. Circle Officer April-2026 Paper-I (Series A)
    p_co = "Old_Questions/Direct_2025-2027/Circle Officer April-2026 Paper-I (Series A)..pdf"
    t_co = pdf_text(pdf_root / p_co, 1, 3)
    co_comp_pas = rcp.unwrap_passage_paragraphs(
        slice_between(
            t_co,
            r"In the contemporary digital era, social media",
            r"Answer the following questions below:",
        )
    )
    co_comp_qs = clean_questions_block(
        slice_between(
            t_co,
            r"Answer the following questions below:",
            r"\(e\)\s+In the sentence:",
        )
    )
    records.append(
        {
            "key": "co26_comp",
            "paper_id": p_co,
            "qnum": "4",
            "qnum_seq": 4,
            "page": 2,
            "type": "descriptive",
            "essay_kind": "comprehension",
            "topic_id": "english/comprehension",
            "topic_label": "Comprehension",
            "marks": 8,
            "passage": co_comp_pas,
            "question": f"Read the passage carefully and answer the questions below:\n\n{co_comp_qs}",
        }
    )
    # Two objective MCQs embedded inside Circle Officer Part-A Q4(e) & Q4(f)
    records.append(
        {
            "key": "co26_comp_mcq_e",
            "paper_id": p_co,
            "qnum": "4(e)",
            "qnum_seq": 4,
            "page": 3,
            "type": "mcq",
            "topic_id": "english/comprehension",
            "topic_label": "Comprehension",
            "marks": 1,
            "passage": co_comp_pas,
            "question": (
                'In the sentence: "The constant exposure to curated and idealized representations '
                'of life often leads to unhealthy comparisons..." — Choose the word closest in '
                'meaning to "curated" in this context:'
            ),
            "options": ["Random", "Carefully selected", "Overlooked", "Haphazard"],
            "answer_index": 1,
            "answer_text": "Carefully selected",
            "explanation": 'In the context of social media feeds, "curated" means deliberately chosen and arranged — i.e., carefully selected.',
        }
    )
    records.append(
        {
            "key": "co26_comp_mcq_f",
            "paper_id": p_co,
            "qnum": "4(f)",
            "qnum_seq": 4,
            "page": 3,
            "type": "mcq",
            "topic_id": "english/comprehension",
            "topic_label": "Comprehension",
            "marks": 1,
            "passage": co_comp_pas,
            "question": (
                'In the sentence: "It is important to acknowledge that social media is not '
                'inherently detrimental..." — Choose the word most opposite in meaning to '
                '"inherently" in the context of the passage:'
            ),
            "options": ["Naturally", "Intrinsically", "Incidentally", "Fundamentally"],
            "answer_index": 2,
            "answer_text": "Incidentally",
            "explanation": '"Inherently" means existing as a natural, permanent, or intrinsic part of something; its opposite here is "Incidentally" (by chance or as a minor accompaniment).',
        }
    )
    co_precis_pas = rcp.unwrap_passage_paragraphs(
        slice_between(
            t_co,
            r"The rapid pace of urbanisation in the modern era",
            r"3\.\s+",
        )
    )
    records.append(
        {
            "key": "co26_precis",
            "paper_id": p_co,
            "qnum": "2",
            "qnum_seq": 2,
            "page": 2,
            "type": "descriptive",
            "essay_kind": "precis",
            "topic_id": "english/writing",
            "topic_label": "Writing & Composition",
            "marks": 10,
            "passage": co_precis_pas,
            "question": "Write a précis of the passage in about one-third of its length and give a suitable title.",
        }
    )

    # 2. Instructor, ITI 2026 Paper-I (General English)
    p_iti = "Old_Questions/Direct_2025-2027/Paper-I (General English)..pdf"
    t_iti = pdf_text(pdf_root / p_iti, 1, 3)
    iti_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_iti, r"Industrial training plays an important role", r"\(i\)\s+What is the main purpose")
    )
    iti_qs = clean_questions_block(
        slice_between(t_iti, r"\(i\)\s+What is the main purpose", r"4\.\s+Write an essay")
    )
    records.append(
        {
            "key": "iti26_comp",
            "paper_id": p_iti,
            "qnum": "3",
            "qnum_seq": 3,
            "page": 2,
            "type": "descriptive",
            "essay_kind": "comprehension",
            "topic_id": "english/comprehension",
            "topic_label": "Comprehension",
            "marks": 10,
            "passage": iti_pas,
            "question": f"Read the passage carefully and answer the following questions:\n\n{iti_qs}",
        }
    )

    # 3. JE (Electrical) under PHE March-2026 Paper-I (Part-B Conventional p.10-12)
    p_je = "Old_Questions/Direct_NG_2024-2027/JE under PHE March 2026 Paper-I..pdf"
    t_je = pdf_text(pdf_root / p_je, 10, 12)
    je_precis_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_je, r"Orville and Wilbur Wright had always had", r"2\.\s+Write an essay")
    )
    je_comp_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_je, r"In 2016, a NASA-trained engineer named Mark Rober", r"\(i\)\s+What was the reason Rober")
    )
    je_comp_qs = clean_questions_block(
        slice_between(t_je, r"\(i\)\s+What was the reason Rober", r"\*{3,}|$")
    )
    records.append(
        {
            "key": "jephe26_precis",
            "paper_id": p_je,
            "qnum": "B-1",
            "qnum_seq": 1,
            "page": 10,
            "type": "descriptive",
            "essay_kind": "precis",
            "topic_id": "english/writing",
            "topic_label": "Writing & Composition",
            "marks": 10,
            "passage": je_precis_pas,
            "question": "Write a précis of the passage and give a suitable title.",
        }
    )
    records.append(
        {
            "key": "jephe26_comp",
            "paper_id": p_je,
            "qnum": "B-3",
            "qnum_seq": 3,
            "page": 10,
            "type": "descriptive",
            "essay_kind": "comprehension",
            "topic_id": "english/comprehension",
            "topic_label": "Comprehension",
            "marks": 20,
            "passage": je_comp_pas,
            "question": f"Read the passage and answer the questions that follow:\n\n{je_comp_qs}",
        }
    )

    # 4. Radiotherapy Technologist April-2026 Paper-I (General English)
    p_rt = "Old_Questions/Direct_NG_2024-2027/Radiotherapy Technologist Paper-I (English)..pdf"
    t_rt = pdf_text(pdf_root / p_rt, 1, 2)
    rt_precis_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_rt, r"Trees give shade for the benefit of others", r"3\.\s+During the past year")
    )
    rt_comp_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_rt, r"Many people believe that science and religion are contrary", r"\(a\)\s+Why does man worship")
    )
    rt_comp_qs = clean_questions_block(
        slice_between(t_rt, r"\(a\)\s+Why does man worship", None)
    )
    records.append(
        {
            "key": "rt26_precis",
            "paper_id": p_rt,
            "qnum": "2",
            "qnum_seq": 2,
            "page": 1,
            "type": "descriptive",
            "essay_kind": "precis",
            "topic_id": "english/writing",
            "topic_label": "Writing & Composition",
            "marks": 10,
            "passage": rt_precis_pas,
            "question": "Write a précis of the passage in about one-third of its original length and give a suitable title.",
        }
    )
    records.append(
        {
            "key": "rt26_comp",
            "paper_id": p_rt,
            "qnum": "4",
            "qnum_seq": 4,
            "page": 2,
            "type": "descriptive",
            "essay_kind": "comprehension",
            "topic_id": "english/comprehension",
            "topic_label": "Comprehension",
            "marks": 10,
            "passage": rt_comp_pas,
            "question": f"Read the passage and answer the questions given below:\n\n{rt_comp_qs}",
        }
    )

    # 5. Research Investigator May-2026 Paper-I (General English)
    p_ri = "Old_Questions/Direct_NG_2024-2027/Research Invetigator May-2026 Paper-I..pdf"
    t_ri = pdf_text(pdf_root / p_ri, 1, 2)
    ri_precis_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_ri, r"Trees give shade for the benefit of others", r"3\.\s+Write a letter")
    )
    ri_comp_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_ri, r"In recent years, the rapid advancement of technology", r"4\.\s+What are the two main benefits")
    )
    ri_comp_qs = clean_questions_block(
        slice_between(t_ri, r"4\.\s+What are the two main benefits", None)
    )
    records.append(
        {
            "key": "ri26_precis",
            "paper_id": p_ri,
            "qnum": "2",
            "qnum_seq": 2,
            "page": 1,
            "type": "descriptive",
            "essay_kind": "precis",
            "topic_id": "english/writing",
            "topic_label": "Writing & Composition",
            "marks": 10,
            "passage": ri_precis_pas,
            "question": "Write a précis of the passage by reducing it to one-third of its length.",
        }
    )
    records.append(
        {
            "key": "ri26_comp",
            "paper_id": p_ri,
            "qnum": "4-8",
            "qnum_seq": 4,
            "page": 1,
            "type": "descriptive",
            "essay_kind": "comprehension",
            "topic_id": "english/comprehension",
            "topic_label": "Comprehension",
            "marks": 10,
            "passage": ri_comp_pas,
            "question": f"Read the passage and answer Questions 4–8 based on the passage:\n\n{ri_comp_qs}",
        }
    )

    # 6. Sub-Inspector of Police (UB) March-2026 Paper-I
    p_sip = "Old_Questions/Direct_NG_2024-2027/Sub-Inspector of Police (UB) March-2026 Paper-I.pdf"
    t_sip = pdf_text(pdf_root / p_sip, 1, 2)
    sip_precis_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_sip, r"Reading is one of the most valuable habits", r"3\.\s+")
    )
    sip_comp_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_sip, r"Studies serve for delight, for ornament", r"\(a\)")
    )
    sip_comp_qs = clean_questions_block(
        slice_between(t_sip, r"\(a\)", r"SECTION\s*-\s*B")
    )
    records.append(
        {
            "key": "sip26_precis",
            "paper_id": p_sip,
            "qnum": "2",
            "qnum_seq": 2,
            "page": 1,
            "type": "descriptive",
            "essay_kind": "precis",
            "topic_id": "english/writing",
            "topic_label": "Writing & Composition",
            "marks": 10,
            "passage": sip_precis_pas,
            "question": "Write a précis of the passage by reducing it to one-third of its length.",
        }
    )
    records.append(
        {
            "key": "sip26_comp",
            "paper_id": p_sip,
            "qnum": "4",
            "qnum_seq": 4,
            "page": 2,
            "type": "descriptive",
            "essay_kind": "comprehension",
            "topic_id": "english/comprehension",
            "topic_label": "Comprehension",
            "marks": 10,
            "passage": sip_comp_pas,
            "question": f"Read the passage and answer the questions based on it:\n\n{sip_comp_qs}",
        }
    )

    # 7. Sub-Inspector of Statistics 2026 Paper-I
    p_sis = "Old_Questions/Direct_NG_2024-2027/Sub-Inspector of Statistic Paper-I..pdf"
    t_sis = pdf_text(pdf_root / p_sis, 1, 2)
    sis_comp_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_sis, r"Regular exercise provides a wide array of benefits", r"\(a\)\s+What induces a longer life")
    )
    sis_comp_qs = clean_questions_block(
        slice_between(t_sis, r"\(a\)\s+What induces a longer life", r"3\.\s+Write a precis")
    )
    sis_precis_pas = rcp.unwrap_passage_paragraphs(
        slice_between(t_sis, r"The rise of social media has fundamentally changed", r"SECTION\s*-\s*B")
    )
    records.append(
        {
            "key": "sis26_comp",
            "paper_id": p_sis,
            "qnum": "2",
            "qnum_seq": 2,
            "page": 1,
            "type": "descriptive",
            "essay_kind": "comprehension",
            "topic_id": "english/comprehension",
            "topic_label": "Comprehension",
            "marks": 10,
            "passage": sis_comp_pas,
            "question": f"Read the passage and answer the questions that follow:\n\n{sis_comp_qs}",
        }
    )
    records.append(
        {
            "key": "sis26_precis",
            "paper_id": p_sis,
            "qnum": "3",
            "qnum_seq": 3,
            "page": 2,
            "type": "descriptive",
            "essay_kind": "precis",
            "topic_id": "english/writing",
            "topic_label": "Writing & Composition",
            "marks": 20,
            "passage": sis_precis_pas,
            "question": "Write a précis of the given passage.",
        }
    )

    for rec in records:
        assert rcp.looks_like_valid_passage(rec["passage"]), f"Invalid passage for {rec['key']}: {rec['passage'][:120]}"
    return records


def run(dsn: str, pdf_root: Path, apply: bool) -> dict:
    records = build_records(pdf_root)
    inserted_cq = 0
    inserted_ap = 0
    cleaned_tags = {}

    if apply:
        with psycopg.connect(dsn) as conn:
            with conn.cursor() as cur:
                for rec in records:
                    cq_id = "cq_gbn26_" + rec["key"]
                    ap_id = "ap_gbn26_" + rec["key"]
                    pas = rec["passage"]
                    pg_id = "pg_rec_" + hashlib.sha256(pas.encode("utf-8")).hexdigest()[:16]
                    cur.execute(
                        "INSERT INTO passage_groups(id, passage) VALUES (%s, %s) ON CONFLICT (id) DO NOTHING",
                        (pg_id, pas),
                    )
                    opts = rec.get("options") or []
                    ans_text = rec.get("answer_text")
                    ans_src = "derived" if rec["type"] == "mcq" else "none"
                    ans_idx = rec.get("answer_index")
                    ekind = rec.get("essay_kind")
                    wkind = "composition" if rec["type"] == "descriptive" else None
                    cur.execute(
                        """
                        INSERT INTO canonical_questions (
                            id, type, question, options, answer_text, answer_source,
                            subject, topic, status, passage, explanation,
                            times_asked, first_year, last_year, written_kind,
                            created_at, updated_at
                        ) VALUES (
                            %s, %s, %s, %s::jsonb, %s, %s,
                            'English', %s, 'live', %s, %s,
                            1, 2026, 2026, %s,
                            now(), now()
                        )
                        ON CONFLICT (id) DO NOTHING
                        """,
                        (
                            cq_id,
                            rec["type"],
                            rec["question"],
                            json.dumps(opts, ensure_ascii=False),
                            ans_text,
                            ans_src,
                            rec["topic_label"],
                            pas,
                            rec.get("explanation"),
                            wkind,
                        ),
                    )
                    inserted_cq += cur.rowcount

                    cur.execute(
                        """
                        INSERT INTO appearances (
                            id, paper_id, type, qnum, qnum_seq, page,
                            question, options, answer_index, answer_source,
                            subject, topic, explanation, marks,
                            passage, passage_id, essay_kind,
                            canonical_id, is_primary, created_at
                        ) VALUES (
                            %s, %s, %s, %s, %s, %s,
                            %s, %s::jsonb, %s, %s,
                            'English', %s, %s, %s,
                            %s, %s, %s,
                            %s, true, now()
                        )
                        ON CONFLICT (id) DO NOTHING
                        """,
                        (
                            ap_id,
                            rec["paper_id"],
                            rec["type"],
                            rec["qnum"],
                            rec["qnum_seq"],
                            rec["page"],
                            rec["question"],
                            json.dumps(opts, ensure_ascii=False),
                            ans_idx,
                            ans_src,
                            rec["topic_label"],
                            rec.get("explanation"),
                            rec.get("marks"),
                            pas,
                            pg_id,
                            ekind,
                            cq_id,
                        ),
                    )
                    inserted_ap += cur.rowcount

                    cur.execute(
                        """
                        INSERT INTO question_classifications (
                            question_id, subject_id, subject_label,
                            topic_id, topic_label,
                            taxonomy_version, source, review_status,
                            confidence, evidence, is_primary, updated_at
                        ) VALUES (
                            %s, 'english', 'English',
                            %s, %s,
                            '2.3', 'manual', 'approved',
                            1.0, 'Verbatim 2026 Group B (NG) Part-A PDF extraction', true, now()
                        )
                        ON CONFLICT (question_id) DO NOTHING
                        """,
                        (cq_id, rec["topic_id"], rec["topic_label"]),
                    )

                # Tidy Group B (NG) comprehension topic precision:
                # 1. Move Graham Bell passage vocab MCQ into english/comprehension
                cur.execute(
                    """
                    UPDATE question_classifications
                    SET topic_id = 'english/comprehension', topic_label = 'Comprehension', updated_at = now()
                    WHERE question_id = 'cq_b2c8bd6cb1f69504'
                      AND topic_id <> 'english/comprehension'
                    """
                )
                cleaned_tags["moved_graham_bell_to_comprehension"] = cur.rowcount

                # 2. Move 3 "Choose the correct sequence. (P)..." MCQs to english/sentence-correction
                cur.execute(
                    """
                    UPDATE question_classifications qc
                    SET topic_id = 'english/sentence-correction', topic_label = 'Sentence Correction', updated_at = now()
                    FROM canonical_questions q
                    WHERE q.id = qc.question_id
                      AND qc.topic_id = 'english/comprehension'
                      AND q.id IN ('cq_24d09f9dd6781376', 'cq_2f560c74a5edec40', 'cq_78370cfa77d27fc8')
                    """
                )
                cleaned_tags["moved_sequence_mcqs_to_sentence_correction"] = cur.rowcount

                # 3. Move 9 descriptive grammar/vocab drills out of english/comprehension
                cur.execute(
                    """
                    UPDATE question_classifications qc
                    SET topic_id = CASE
                            WHEN q.question ~* 'make (meaningful )?sentences' THEN 'english/vocabulary'
                            ELSE 'english/grammar'
                        END,
                        topic_label = CASE
                            WHEN q.question ~* 'make (meaningful )?sentences' THEN 'Vocabulary'
                            ELSE 'Grammar'
                        END,
                        updated_at = now()
                    FROM canonical_questions q
                    WHERE q.id = qc.question_id
                      AND qc.topic_id = 'english/comprehension'
                      AND q.type = 'descriptive'
                      AND q.id IN (
                          'cq_303b68b47435dd92', 'cq_5958eec36291c08a', 'cq_5cfcb83efc93a124',
                          'cq_79bec5376d8c31e2', 'cq_880df910982ab35d', 'cq_a9b5a24575035b2b',
                          'cq_b5ba608f5b2d61c1', 'cq_c4f837c8c2a9785b', 'cq_cefed3a0d52c373e'
                      )
                    """
                )
                cleaned_tags["moved_desc_grammar_vocab_out_of_comprehension"] = cur.rowcount

                conn.commit()

    return {
        "apply": apply,
        "prepared_records": len(records),
        "inserted_canonical_questions": inserted_cq,
        "inserted_appearances": inserted_ap,
        "cleaned_tags": cleaned_tags,
        "summary": [
            {
                "key": r["key"],
                "type": r["type"],
                "kind": r.get("essay_kind") or "mcq",
                "topic": r["topic_id"],
                "passage_len": len(r["passage"]),
                "paper": r["paper_id"].split("/")[-1],
            }
            for r in records
        ],
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dsn", default="dbname=mpsc")
    ap.add_argument("--pdf-root", type=Path, default=DEFAULT_PDF_ROOT)
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    print(json.dumps(run(args.dsn, args.pdf_root, args.apply), indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

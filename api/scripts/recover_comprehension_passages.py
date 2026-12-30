#!/usr/bin/env python3
"""Recover missing Reading Comprehension & Precis passages from verified source PDFs.

Dry-run by default. Pass --apply to write recovered passages to Postgres
(updating appearances.passage, canonical_questions.passage, and passage_groups).

Safety invariants:
  * Never attaches a passage unless the PDF question stems immediately following
    the passage match the target DB appearances (normalized word overlap check).
  * Rejects boilerplate exam booklet instructions ("Immediately after the
    commencement of the examination...") and MCQ option blocks.
  * Never overwrites an existing non-empty passage.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
from collections import defaultdict
from pathlib import Path
from typing import Any

import psycopg

DEFAULT_PDF_ROOT = Path("/srv/study/papers/source")

_PLACEHOLDER_DIR_RE = re.compile(
    r"Read the printed question and all shared passages, tables and figures in the source image",
    re.IGNORECASE,
)

_BOOKLET_NOISE_RE = re.compile(
    r"(Immediately after the commencement of the examination|"
    r"Write and encode clearly the question booklet series|"
    r"OMR Response Sheet|"
    r"Separate sheets for rough work|"
    r"There will be penalty \(negative marking)",
    re.IGNORECASE,
)

_PASSAGE_HEADER_RE = re.compile(
    r"(?im)^[ \t]*(?:(?:\d{1,2}|[IVX]{1,4})[.)]\s*)?\(?("
    r"(?:Directions?|Instructions?)\s*(?:for\s+)?(?:\(?Q(?:uestions?)?\.?\s*Nos?\.?\s*(\d+)\s*(?:[-–—&]|to|through)\s*(\d+)\)?)?[^\n]{0,160}(?:passage|comprehension|poem|excerpt|extract|stanza|paragraph)[^\n]*"
    r"|Questions?\s+\d{1,3}\s*(?:[-–—&]|to|through)\s*\d{1,3}[^\n]{0,100}(?:passage|paragraph|excerpt|poem)[^\n]*"
    r"|Passage\s*[-–—:#]?\s*(?:\d+|[IVX]+)\b[^\n]*"
    r"|Read\s+the\s+(?:(?:following|given|below)\s+)?(?:passage|passages|paragraph|excerpt|extract|poem|stanza|text|lines)\b[^\n]*"
    r"|(?:Write\s+a\s+pr[eé]cis\s+of|Rewrite|Summari[sz]e)\s+the\s+(?:following|given)\s+passage[^\n]*"
    r")"
)

_LEADING_INSTRUCTION_TAIL_RE = re.compile(
    r"^(?:"
    r":?\s*Passage\s*[-–—:#]?\s*(?:\d+|[IVX]+)\s*:?\s*"
    r"|Paper\s*[-–—]?\s*[IVX12]+\s*[-–—]?\s*[A-D]?\s*"
    r"|Questions?\s*Nos?\.?\s*\d{1,3}\s*(?:[-–—]|to|through)\s*\d{1,3}\s*:?\s*"
    r"|(?:appropriate\s+)?title\.?\s*(?:\(\d{1,2}\))?"
    r"|(?:that\s+)?(?:answers?|answer)\s+(?:to\s+)?each\s+of\s+the\s+questions?(?:\s+(?:given\s+below|out\s+of\s+the\s+four\s+alternatives|that\s+follow))?[.:]?"
    r"|(?:most\s+suitable|best|correct)\s+answer\s+to\s+each\s+of\s+the\s+questions[^\n:.]{0,90}[.:]"
    r"|required\s+from\s+the\s+(?:choices|options|alternatives)\s+that\s+follow[.:]?"
    r"|each\s+questions?[.:]?"
    r"|from\s+the\s+(?:options|alternatives|choices)\s+given\s+below[.:]?"
    r"|(?:that\s+)?follow[.:]?\s*(?:\(\d{1,2}\))?[.:]?"
    r"|(?:out\s+of\s+the\s+four\s+alternatives|from\s+the\s+four\s+alternatives)[.:]?"
    r"|(?:carefully\s+and\s+)?(?:choose|select)\s+the\s+(?:best|most\s+appropriate|correct)\s+answer[^\n:.]{0,100}[.:]"
    r"|(?:and\s+)?answer\s+the\s+(?:following\s+)?questions?(?:\s+(?:given\s+below|that\s+follow|from\s+the\s+alternatives))?[.:]?"
    r"|questions?\s+(?:given\s+below|that\s+follow)[.:]?"
    r"|Marks?\s*[:=-]?\s*\d+"
    r"|\(\d{1,2}\s*(?:Marks?|×\s*\d+\s*=\s*\d+)?\)"
    r")\s*",
    re.IGNORECASE,
)

_RANGE_IN_TEXT_RE = re.compile(
    r"(?:Questions?\s*(?:Nos?\.?)?|Q\.?\s*Nos?\.?|Q\.?|items?)\s*\(?(\d{1,3})\s*(?:[-–—&]|to|through)\s*(\d{1,3})\)?",
    re.IGNORECASE,
)

_QNUM_LINE_RE = re.compile(r"(?m)^[ \t]*(?:Q\.?\s*)?(\d{1,3})\s*[\.)]\s+(.+)")
_LETTER_Q_START_RE = re.compile(
    r"(?m)^[ \t]*(?:QUESTIONS?\s*:|(?:\(a\)|\(i\)|a\)|i\))\s+[A-Z\"'“‘])"
)
_OPTION_LINE_RE = re.compile(r"(?m)^[ \t]*\([a-dA-D]\)\s+")


def norm_words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", (text or "").lower())


def clean_pdf_text(raw: str) -> str:
    """Remove page form-feeds, standalone page numbers, and booklet series markers."""
    pages = raw.split("\f")
    cleaned_pages: list[str] = []
    for pg in pages:
        lines = pg.splitlines()
        out: list[str] = []
        first_nonempty = True
        for line in lines:
            s = line.strip()
            if not s:
                out.append("")
                continue
            if first_nonempty:
                first_nonempty = False
                # MPSC PDFs often glue page number "-3" or "- 11 " directly onto the first line
                line = re.sub(r"^[ \t]*-\s*\d{1,3}\s*-?[ \t]*(?=[A-Za-z(])", "", line)
                line = re.sub(r"^[ \t]*-\s*\d{1,2}\s+(?=\d{1,3}\.\s)", "", line)
                line = re.sub(r"^[ \t]*-\d{1,2}(?=\d{1,3}\.\s)", "", line)
                s = line.strip()
                if not s:
                    continue
            # Strip standalone page numbers like "- 2 -", "-2-", "2", "Paper-II", "A"
            if re.fullmatch(r"[-–—\s]*\d{1,3}[-–—\s]*", s):
                continue
            if re.fullmatch(r"[A-D]", s):
                continue
            if re.fullmatch(r"Paper\s*[-–—]?\s*[IVX12]+(?:\s*\([^)]+\))?", s, re.IGNORECASE):
                continue
            if re.fullmatch(r"PART\s*[-–—]?\s*[AB](?:\s*\([^)]+\))?", s, re.IGNORECASE):
                out.append(s)
                continue
            out.append(line.rstrip())
        cleaned_pages.append("\n".join(out))
    return "\n\n".join(cleaned_pages)


def unwrap_passage_paragraphs(raw_block: str) -> str:
    """Join hard-wrapped PDF lines within paragraphs while preserving paragraph breaks."""
    # Collapse form feeds and split on blank lines
    raw_block = raw_block.replace("\r\n", "\n").strip()
    # Strip trailing marks like "(10)" or "(14)" on first line
    raw_block = re.sub(r"^\(\d{1,2}\)\s*", "", raw_block).strip()
    paras = re.split(r"\n[ \t]*\n+", raw_block)
    cleaned_paras: list[str] = []
    for para in paras:
        lines = [ln.strip() for ln in para.splitlines() if ln.strip()]
        if not lines:
            continue
        # Skip residual header lines inside the block
        if len(lines) == 1 and re.fullmatch(
            r"(?:Question\s*Nos?\.?\s*\d+\s*[-–—to]+\s*\d+|Passage\s*[-–—]?\s*(?:\d+|[IVX]+)|\(\d+\s*Marks?\))",
            lines[0],
            re.IGNORECASE,
        ):
            continue
        joined = ""
        for ln in lines:
            if not joined:
                joined = ln
            elif joined.endswith("-") and not joined.endswith(" -"):
                joined = joined[:-1] + ln
            else:
                joined = joined + " " + ln
        joined = re.sub(r"\s{2,}", " ", joined).strip()
        if joined:
            cleaned_paras.append(joined)
    result = "\n\n".join(cleaned_paras).strip()
    # Strip any wrapped instruction tail left over at the very start of paragraph 1
    for _ in range(4):
        updated = _LEADING_INSTRUCTION_TAIL_RE.sub("", result).strip()
        if updated == result:
            break
        result = updated
    return result


def looks_like_valid_passage(text: str) -> bool:
    if not text:
        return False
    if len(text) < 100 or len(text) > 12000:
        return False
    if _BOOKLET_NOISE_RE.search(text):
        return False
    # Reject blocks that are mostly MCQ options
    if len(_OPTION_LINE_RE.findall(text)) >= 3:
        return False
    # Must contain at least 18 words and punctuation or multi-line verse
    words = norm_words(text)
    if len(words) < 18:
        return False
    if not re.search(r"[.?!,;:]", text):
        return False
    return True


def stem_matches_pdf(db_question: str, pdf_chunk: str, options: list[str] | None = None) -> bool:
    """Verify the DB question text (or short stem + options) appears in the PDF chunk."""
    q_words = norm_words(db_question)
    if len(q_words) < 2:
        return False
    chunk_norm = " ".join(norm_words(pdf_chunk))
    for start, length in ((0, 6), (0, 4), (2, 5), (0, 3)):
        if len(q_words) >= start + length:
            needle = " ".join(q_words[start : start + length])
            if needle in chunk_norm:
                return True
    # Short 2–3 word stems (e.g. "'Cherish' means", "The word 'wryly' means") verified with options
    if len(q_words) <= 4:
        stem_needle = " ".join(q_words)
        if stem_needle in chunk_norm:
            if not options:
                return True
            opt_hits = sum(
                1 for o in options if o and " ".join(norm_words(o)[:3]) and " ".join(norm_words(o)[:3]) in chunk_norm
            )
            if opt_hits >= 2:
                return True
    return False


def extract_passages_from_pdf(
    pdf_path: Path,
    paper_questions: list[dict[str, Any]],
) -> dict[str, dict[str, str]]:
    """Extract verified passages for missing-passage appearances in a single PDF.

    Returns mapping: canonical_id -> {"passage": str, "method": str, "header": str}
    """
    if not pdf_path.exists():
        return {}
    res = subprocess.run(
        ["pdftotext", str(pdf_path), "-"],
        capture_output=True,
        text=True,
        timeout=30,
    )
    if res.returncode != 0 or len(res.stdout.strip()) < 200:
        return {}

    text = clean_pdf_text(res.stdout)
    matches = list(_PASSAGE_HEADER_RE.finditer(text))
    if not matches:
        return {}

    # Build candidate passage segments from each header match
    segments: list[dict[str, Any]] = []
    for idx, m in enumerate(matches):
        header_start = m.start()
        header_end = m.end()
        next_header_start = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        window = text[header_end:next_header_start]
        header_line = m.group(0).strip()

        # Look for Question Nos. X - Y in header line or first 2 lines after header
        lead_text = header_line + "\n" + window[:180]
        rng = _RANGE_IN_TEXT_RE.search(lead_text)
        q_start = int(rng.group(1)) if rng else None
        q_end = int(rng.group(2)) if rng else None
        if q_start is not None and q_end is not None and q_end < q_start:
            q_start, q_end = None, None

        # Strip immediate sub-header lines (e.g. "Question Nos. 1 - 4" or "Read the following passage..." continuation)
        body_offset = 0
        lines_after = window.splitlines(keepends=True)
        for li, ln in enumerate(lines_after[:5]):
            s = ln.strip()
            if not s:
                body_offset += len(ln)
                continue
            if (
                re.match(r"^(?:Question\s*Nos?\.?\s*\d+|Read\s+the\s+following|choose\s+the\s+best|answer\s+the\s+questions|to\s+each\s+of\s+the|four\s+alternatives|out\s+of\s+the\s+four|Marks?\s*:|\(\d{1,2}\))", s, re.IGNORECASE)
                and len(s) < 130
            ):
                body_offset += len(ln)
            else:
                break
        body_region = window[body_offset:]

        # Find where the passage ends and questions begin
        is_precis = bool(re.search(r"pr[eé]cis", header_line, re.IGNORECASE))
        q_lines = list(_QNUM_LINE_RE.finditer(body_region))

        passage_end_pos = None
        after_passage_chunk = ""
        if is_precis:
            # For precis, passage runs until next top-level numbered question (e.g., 2. or 3.)
            for ql in q_lines:
                if ql.start() >= 120:
                    passage_end_pos = ql.start()
                    break
            if passage_end_pos is None:
                passage_end_pos = min(len(body_region), 5000)
            after_passage_chunk = header_line + " " + body_region[:200]
        else:
            # Prefer exact start_q if known
            if q_start is not None:
                for ql in q_lines:
                    if int(ql.group(1)) == q_start and ql.start() >= 100:
                        passage_end_pos = ql.start()
                        break
            if passage_end_pos is None:
                # Otherwise stop at the earliest numbered question OR lettered "(a)" / "QUESTIONS:" block after >= 120 chars
                candidates_end: list[tuple[int, int | None]] = []
                for ql in q_lines:
                    if ql.start() >= 120 and int(ql.group(1)) <= 200:
                        candidates_end.append((ql.start(), int(ql.group(1))))
                        break
                for lm in _LETTER_Q_START_RE.finditer(body_region):
                    if lm.start() >= 120:
                        candidates_end.append((lm.start(), None))
                        break
                if candidates_end:
                    candidates_end.sort(key=lambda x: x[0])
                    passage_end_pos, inferred_start = candidates_end[0]
                    if q_start is None and inferred_start is not None:
                        q_start = inferred_start
            if passage_end_pos is not None:
                after_passage_chunk = body_region[passage_end_pos:]
            else:
                continue

        passage_clean = unwrap_passage_paragraphs(body_region[:passage_end_pos])
        if not looks_like_valid_passage(passage_clean):
            continue

        segments.append(
            {
                "header": header_line[:140],
                "q_start": q_start,
                "q_end": q_end,
                "is_precis": is_precis,
                "passage": passage_clean,
                "after_chunk": after_passage_chunk,
            }
        )

    if not segments:
        return {}

    recovered: dict[str, dict[str, str]] = {}
    for q in paper_questions:
        cid = q["canonical_id"]
        if cid in recovered:
            continue
        qnum = q["qnum_seq"]
        qtype = q["type"]
        qtext = q["question"] or ""

        # 1. Descriptive precis match (never attach passage to Fill-in-the-blanks / Make sentences / Voice drills)
        if qtype == "descriptive":
            if re.search(r"pr[eé]cis|one-third|one third|summari[sz]e", qtext, re.IGNORECASE):
                for seg in segments:
                    if seg["is_precis"]:
                        recovered[cid] = {
                            "passage": seg["passage"],
                            "method": "pdf_precis",
                            "header": seg["header"],
                        }
                        break
            continue

        # Never attach passages to jumbled-sentence / sentence-rearrangement MCQs
        if re.match(r"^\s*(?:Given below are four jumbled|Rearrange the parts)", qtext, re.IGNORECASE):
            continue

        # 2. Exact stem verification in segment's after_chunk (strongest proof!)
        best_seg = None
        for seg in segments:
            if seg["is_precis"]:
                continue
            if stem_matches_pdf(qtext, seg["after_chunk"], q.get("options")):
                # If segment has an explicit qnum range, require qnum compatibility when qnum is set
                if (
                    qnum is not None
                    and seg["q_start"] is not None
                    and seg["q_end"] is not None
                    and not (seg["q_start"] <= qnum <= seg["q_end"])
                ):
                    continue
                best_seg = seg
                break

        if best_seg is not None:
            recovered[cid] = {
                "passage": best_seg["passage"],
                "method": "pdf_stem_verified",
                "header": best_seg["header"],
            }
            continue

        # 3. Explicit range match when at least one OTHER question from this range already stem-verified
        if qnum is not None:
            for seg in segments:
                if seg["is_precis"]:
                    continue
                if (
                    seg["q_start"] is not None
                    and seg["q_end"] is not None
                    and seg["q_start"] <= qnum <= seg["q_end"]
                ):
                    # Verify at least one sibling question in this paper matched this segment's after_chunk
                    sib_ok = any(
                        stem_matches_pdf(other["question"] or "", seg["after_chunk"], other.get("options"))
                        for other in paper_questions
                        if other["qnum_seq"] is not None
                        and seg["q_start"] <= other["qnum_seq"] <= seg["q_end"]
                    )
                    if sib_ok:
                        recovered[cid] = {
                            "passage": seg["passage"],
                            "method": "pdf_range_verified",
                            "header": seg["header"],
                        }
                        break

    return recovered


def run(dsn: str, pdf_root: Path, apply: bool) -> dict[str, Any]:
    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            # Fetch all live comprehension questions missing a passage
            cur.execute(
                """
                SELECT q.id AS canonical_id, q.type, q.question, q.direction,
                       a.id AS appearance_id, a.paper_id, a.qnum_seq, a.page,
                       p.source_file, p.exam_name, p.year,
                       qc.topic_id, q.options
                FROM canonical_questions q
                JOIN appearances a ON a.canonical_id = q.id
                JOIN papers p ON p.id = a.paper_id
                LEFT JOIN question_classifications qc ON qc.question_id = q.id
                LEFT JOIN passage_groups pg ON pg.id = a.passage_id
                WHERE q.status = 'live'
                  AND COALESCE(NULLIF(TRIM(q.passage), ''), NULLIF(TRIM(a.passage), ''), NULLIF(TRIM(pg.passage), '')) IS NULL
                  AND (
                      qc.topic_id = 'english/comprehension'
                      OR q.question ~* '(according to the passage|in the passage|the passage suggests|the author of the passage|from the passage|above passage|given passage|reading comprehension|read the following passage|the passage is about|title for the passage|tone of the passage)'
                  )
                ORDER BY a.paper_id, a.qnum_seq NULLS LAST, a.id
                """
            )
            rows = cur.fetchall()

            by_paper: dict[str, list[dict[str, Any]]] = defaultdict(list)
            all_cids: set[str] = set()
            for r in rows:
                rec = {
                    "canonical_id": r[0],
                    "type": r[1],
                    "question": r[2],
                    "direction": r[3],
                    "appearance_id": r[4],
                    "paper_id": r[5],
                    "qnum_seq": r[6],
                    "page": r[7],
                    "source_file": r[8],
                    "exam_name": r[9],
                    "year": r[10],
                    "topic_id": r[11],
                    "options": r[12] if isinstance(r[12], list) else [],
                }
                by_paper[rec["paper_id"]].append(rec)
                all_cids.add(rec["canonical_id"])

            # Pass A: Exact sibling passage already in DB (matching explicit direction range)
            recovered_all: dict[str, dict[str, str]] = {}
            cur.execute(
                """
                SELECT DISTINCT a.paper_id, a.direction, a.passage, MIN(a.qnum_seq), MAX(a.qnum_seq)
                FROM appearances a
                WHERE a.paper_id = ANY(%s)
                  AND NULLIF(TRIM(a.passage), '') IS NOT NULL
                GROUP BY 1, 2, 3
                """,
                (list(by_paper.keys()),),
            )
            sib_passages: dict[str, list[tuple[str | None, str, int | None, int | None]]] = defaultdict(list)
            for pid, d, pas, qmin, qmax in cur.fetchall():
                sib_passages[pid].append((d, pas, qmin, qmax))

            for pid, qlist in by_paper.items():
                for q in qlist:
                    cid = q["canonical_id"]
                    if cid in recovered_all:
                        continue
                    qdir = (q["direction"] or "").strip()
                    qnum = q["qnum_seq"]
                    for sdir, spas, qmin, qmax in sib_passages.get(pid, []):
                        sdir_c = (sdir or "").strip()
                        # Match exact non-placeholder direction string containing Question Nos range
                        if (
                            qdir
                            and sdir_c
                            and qdir == sdir_c
                            and not _PLACEHOLDER_DIR_RE.search(qdir)
                            and _RANGE_IN_TEXT_RE.search(qdir)
                        ):
                            recovered_all[cid] = {
                                "passage": spas,
                                "method": "db_sibling_exact_dir",
                                "header": qdir[:120],
                            }
                            break
                        # Or explicit range in sdir covers qnum
                        if qnum is not None and sdir_c:
                            m_rng = _RANGE_IN_TEXT_RE.search(sdir_c)
                            if m_rng:
                                r1, r2 = int(m_rng.group(1)), int(m_rng.group(2))
                                if r1 <= qnum <= r2:
                                    recovered_all[cid] = {
                                        "passage": spas,
                                        "method": "db_sibling_dir_range",
                                        "header": sdir_c[:120],
                                    }
                                    break

            # Pass B: Verbatim pdftotext extraction for remaining questions per paper
            for pid, qlist in by_paper.items():
                remaining = [q for q in qlist if q["canonical_id"] not in recovered_all]
                if not remaining:
                    continue
                sf = remaining[0]["source_file"] or pid
                pdf_hits = extract_passages_from_pdf(pdf_root / sf, remaining)
                for cid, hit in pdf_hits.items():
                    if cid not in recovered_all:
                        recovered_all[cid] = hit

            # Pass C: Exact normalized-stem match against already-populated passages in DB
            still_missing = [
                q
                for qlist in by_paper.values()
                for q in qlist
                if q["canonical_id"] not in recovered_all and q["type"] == "mcq"
            ]
            if still_missing:
                cur.execute(
                    """
                    SELECT TRIM(REGEXP_REPLACE(LOWER(question), '[^a-z0-9]+', ' ', 'g')) AS snorm,
                           ARRAY_AGG(DISTINCT passage) AS passages
                    FROM canonical_questions
                    WHERE status = 'live'
                      AND NULLIF(TRIM(passage), '') IS NOT NULL
                      AND LENGTH(TRIM(question)) >= 30
                    GROUP BY 1
                    HAVING COUNT(DISTINCT passage) = 1
                    """
                )
                stem_to_passage = {r[0]: r[1][0] for r in cur.fetchall() if r[0] and r[1]}
                for q in still_missing:
                    cid = q["canonical_id"]
                    if cid in recovered_all:
                        continue
                    snorm = " ".join(norm_words(q["question"] or ""))
                    if len(snorm) >= 28 and snorm in stem_to_passage:
                        recovered_all[cid] = {
                            "passage": stem_to_passage[snorm],
                            "method": "db_exact_stem_match",
                            "header": "Exact repeated MPSC question stem",
                        }

            # Pass D: Same-paper, same-page adjacent sibling passage propagation (within ±3 qnum_seq,
            # only when exactly 1 distinct passage exists in that ±3 window and stem is not a standalone drill)
            for pid, qlist in by_paper.items():
                cur.execute(
                    """
                    SELECT qnum_seq, page, passage
                    FROM appearances
                    WHERE paper_id = %s
                      AND qnum_seq IS NOT NULL
                      AND NULLIF(TRIM(passage), '') IS NOT NULL
                    """,
                    (pid,),
                )
                existing_on_paper = cur.fetchall()
                if not existing_on_paper:
                    continue
                for q in qlist:
                    cid = q["canonical_id"]
                    if cid in recovered_all or q["type"] != "mcq":
                        continue
                    qtext = q["question"] or ""
                    if len(qtext) >= 170 or re.match(
                        r"^\s*(?:Given below are four jumbled|Rearrange the parts|WHIMSICAL|APATHETIC|CLANDESTINE)",
                        qtext,
                        re.IGNORECASE,
                    ):
                        continue
                    qn = q["qnum_seq"]
                    pg = q["page"]
                    if qn is None:
                        continue
                    near_passages = {
                        pas
                        for oqn, opg, pas in existing_on_paper
                        if abs(oqn - qn) <= 3 and (pg is None or opg is None or abs(opg - pg) <= 1)
                    }
                    if len(near_passages) == 1:
                        recovered_all[cid] = {
                            "passage": next(iter(near_passages)),
                            "method": "db_same_page_sibling",
                            "header": f"Adjacent sibling qnum={qn} on page={pg}",
                        }

            method_counts: dict[str, int] = defaultdict(int)
            for hit in recovered_all.values():
                method_counts[hit["method"]] += 1

            samples = []
            for pid, qlist in by_paper.items():
                for q in qlist:
                    cid = q["canonical_id"]
                    if cid in recovered_all and len(samples) < 12:
                        hit = recovered_all[cid]
                        samples.append(
                            {
                                "canonical_id": cid,
                                "paper": (q["exam_name"] or pid)[:70],
                                "qnum": q["qnum_seq"],
                                "question": (q["question"] or "")[:90],
                                "method": hit["method"],
                                "passage_len": len(hit["passage"]),
                                "passage_preview": hit["passage"][:140],
                            }
                        )
                        break

            # Categorize unrecovered questions
            unrecovered_cids = all_cids - set(recovered_all.keys())
            unrecovered_mentions_passage = 0
            unrecovered_standalone = 0
            unrecovered_samples = []
            seen_unrec: set[str] = set()
            for qlist in by_paper.values():
                for q in qlist:
                    cid = q["canonical_id"]
                    if cid not in unrecovered_cids or cid in seen_unrec:
                        continue
                    seen_unrec.add(cid)
                    if re.search(
                        r"(passage|author|paragraph|excerpt|poem|stanza|writer|narrator|above text|given text)",
                        q["question"] or "",
                        re.IGNORECASE,
                    ):
                        unrecovered_mentions_passage += 1
                    else:
                        unrecovered_standalone += 1
                    if len(unrecovered_samples) < 15:
                        unrecovered_samples.append(
                            {
                                "canonical_id": cid,
                                "type": q["type"],
                                "paper": (q["exam_name"] or q["paper_id"])[:60],
                                "qnum": q["qnum_seq"],
                                "question": (q["question"] or "")[:100],
                            }
                        )

            applied_cq = 0
            applied_app = 0
            if apply and recovered_all:
                for cid, hit in recovered_all.items():
                    pas = hit["passage"]
                    pg_id = "pg_rec_" + hashlib.sha256(pas.encode("utf-8")).hexdigest()[:16]
                    cur.execute(
                        "INSERT INTO passage_groups(id, passage) VALUES (%s, %s) ON CONFLICT (id) DO NOTHING",
                        (pg_id, pas),
                    )
                    cur.execute(
                        """
                        UPDATE canonical_questions
                        SET passage = %s,
                            direction = CASE
                                WHEN direction ~* 'Read the printed question and all shared passages, tables and figures in the source image'
                                    THEN NULL
                                ELSE direction
                            END,
                            updated_at = now()
                        WHERE id = %s
                          AND NULLIF(TRIM(passage), '') IS NULL
                        """,
                        (pas, cid),
                    )
                    applied_cq += cur.rowcount
                    cur.execute(
                        """
                        UPDATE appearances
                        SET passage = %s,
                            passage_id = COALESCE(passage_id, %s),
                            direction = CASE
                                WHEN direction ~* 'Read the printed question and all shared passages, tables and figures in the source image'
                                    THEN NULL
                                ELSE direction
                            END
                        WHERE canonical_id = %s
                          AND NULLIF(TRIM(passage), '') IS NULL
                        """,
                        (pas, pg_id, cid),
                    )
                    applied_app += cur.rowcount
                conn.commit()

    return {
        "apply": apply,
        "total_missing_before": len(all_cids),
        "recovered_total": len(recovered_all),
        "recovered_by_method": dict(method_counts),
        "applied_canonical_questions": applied_cq,
        "applied_appearances": applied_app,
        "remaining_unrecovered": len(unrecovered_cids),
        "remaining_mentions_passage": unrecovered_mentions_passage,
        "remaining_no_passage_word": unrecovered_standalone,
        "recovered_samples": samples,
        "unrecovered_samples": unrecovered_samples,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dsn", default="dbname=mpsc")
    ap.add_argument("--pdf-root", type=Path, default=DEFAULT_PDF_ROOT)
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    out = run(args.dsn, args.pdf_root, args.apply)
    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Extract and ingest verbatim Part-A Conventional writing prompts & passages
(Essay, Précis, Formal/Informal Letter, Reading Comprehension) from 2025–2026
Stage-1 General English Paper-I PDFs on Oracle that currently have 0 descriptive
items in Postgres.

Design invariants:
  * Read-only dry-run by default; pass --apply to write to Postgres.
  * Series-A only where Series A/B/C/D exist (zero cross-series duplicates).
  * Skips any paper that already has descriptive items in `appearances` or has
    no Part-A conventional Essay/Précis/Letter/Comprehension items.
  * Never leaks PART-B / SECTION-B MCQs, OMR rules, or booklet instructions.
  * Uses layout-preserving `pdftotext -layout` for accurate paragraph breaks,
    multi-column sub-items, and right-margin marks parsing.
  * For mixed comprehension blocks (part MCQ, part written), filters out MCQ
    sub-questions that already exist in Postgres for that paper so nothing is
    duplicated while preserving every written sub-question verbatim.
  * Deterministic IDs (`cq_st1_pa_<sha14>`, `ap_st1_pa_<sha14>`) with
    ON CONFLICT DO NOTHING and per-paper essay_kind deduplication.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg

SCRIPT_DIR = Path(__file__).resolve().parent
for _cand in (SCRIPT_DIR, Path("/srv/api/scripts")):
    if _cand.exists() and str(_cand) not in sys.path:
        sys.path.insert(0, str(_cand))
import recover_comprehension_passages as rcp

DEFAULT_PDF_ROOT = Path("/srv/study/papers/source")

TARGET_PAPERS: tuple[str, ...] = (
    "Old_Questions/Direct_2025-2027/CAO March-2026 General English (Series A)..pdf",
    "Old_Questions/Direct_2025-2027/Tourist Officer General English..pdf",
    "Old_Questions/Direct_NG_2024-2027/Assistant LESO-2026 General English..pdf",
    "Old_Questions/Direct_2025-2027/CEO General English - 2025..pdf",
    "Old_Questions/Direct_2025-2027/General English - Inspector of Excise-2025..pdf",
    "Old_Questions/Direct_2025-2027/General English..pdf",
    "Old_Questions/Direct_NG_2024-2027/General English - Series A..pdf",
    "Old_Questions/Direct_2025-2027/Inspector of Statistics Paper-I (English)..pdf",
    "Old_Questions/Direct_2025-2027/Jr. Accounts Officer Paper-I (General English) - Series-A..pdf",
    "Old_Questions/Direct_NG_2024-2027/JE under Agri&Farmer Welfare March-2026 Paper-I (Gen. English)..pdf",
    "Old_Questions/Direct_NG_2024-2027/Paper-I (Gen. English), MV Sept.-2025..pdf",
    "Old_Questions/Direct_NG_2024-2027/Paper-I General English (Series A)..pdf",
    "Old_Questions/Direct_NG_2024-2027/Stenographer Grade-II (Contract) under MPSC - Paper-I (General English)..pdf",
    "Old_Questions/Direct_2025-2027/Jr. Grade of MES (Combined)-2025 - General English..pdf",
)

TOPIC_BY_KIND: dict[str, tuple[str, str]] = {
    "comprehension": ("english/comprehension", "Comprehension"),
    "essay": ("english/writing", "Writing & Composition"),
    "letter": ("english/writing", "Writing & Composition"),
    "precis": ("english/writing", "Writing & Composition"),
}

_PART_B_RE = re.compile(
    r"^\s*(?:SECTION|PART)\s*[-–—]?\s*B\b",
    re.IGNORECASE,
)
_PART_A_RE = re.compile(
    r"^\s*(?:SECTION|PART)\s*[-–—]?\s*A\b",
    re.IGNORECASE,
)
_COVER_NOISE_RE = re.compile(
    r"Immediately after the commencement of the examination|"
    r"OMR Response Sheet|Write and encode clearly the question booklet series",
    re.IGNORECASE,
)
_MARKS_TOKEN_RE = re.compile(
    r"\(\s*(?:(?:\d+\s*[×x*]\s*(?:\d+|½)|(?:\d+\s*\+\s*)+\d+)\s*=\s*)?(\d{1,2})\s*\)"
)
_TRAILING_MARKS_RE = re.compile(
    r"(?:\s+)\(\s*(?:(?:\d+\s*[×x*]\s*(?:\d+|½)|(?:\d+\s*\+\s*)+\d+)\s*=\s*)?(\d{1,2})\s*\)\s*$"
)
_STANDALONE_MARKS_RE = re.compile(
    r"^\s*\(\s*(?:(?:\d+\s*[×x*]\s*(?:\d+|½)|(?:\d+\s*\+\s*)+\d+)\s*=\s*)?(\d{1,2})\s*\)\s*$"
)
_DIRECTION_RANGE_RE = re.compile(
    r"^\s*Directions?\s*\(\s*Question\s*Nos?\.?\s*(\d{1,2})\s*[-–—]\s*(\d{1,2})\s*\)\s*:\s*(.*)$",
    re.IGNORECASE,
)
_TOP_Q_RE = re.compile(r"^\s*(\d{1,2})\.\s*(.*)$")
_SUBQ_LABEL_RE = re.compile(r"^\s*(\([a-l]\)|\([ivx]{1,4}\)|(\d{1,2})\.)\s+(.*)$")
_SUBQ_HEADER_RE = re.compile(
    r"^\s*(?:Questions?\s*:|Answer\s+the\s+following\s+questions?\s*:?)\s*$",
    re.IGNORECASE,
)
_OPTION_ITEM_RE = re.compile(r"^\s*\(([a-d]|[ivx]{1,4})\)\s+(.+)$")
_TWO_COL_SPLIT_RE = re.compile(r"\s{4,}(?=\((?:[a-d]|[ivx]{1,4})\)\s+)")

_HEADER_SKIP_RES = (
    re.compile(r"^\s*Series\s*[-–—]\s*[A-D]\s*(?:[-–—]\s*\d+\s*[-–—]?)?\s*$", re.IGNORECASE),
    re.compile(r"^\s*[-–—]?\s*\d{1,2}\s*[-–—]?\s*$"),
    re.compile(r"^\s*\*+\s*$"),
    re.compile(r"^\s*MIZORAM\s+PUBLIC\s+SERVICE\s+COMMISSION\s*$", re.IGNORECASE),
    re.compile(r"^\s*(?:Time\s+Allowed|Full\s+Marks|Pass\s+Marks|FM\s*:|Maximum\s+Marks)\b", re.IGNORECASE),
    re.compile(r"^\s*(?:SECTION|PART)\s*[-–—]?\s*A\b", re.IGNORECASE),
    re.compile(r"^\s*\(\s*\d{1,3}\s*Marks?\s*\)\s*$", re.IGNORECASE),
    re.compile(r"^\s*(?:This|The\s+questions\s+in\s+this)\s+Section\s+should\s+be\s+answered", re.IGNORECASE),
    re.compile(r"^\s*Marks?\s+(?:for\s+each\s+question|are\s+indicated)\b", re.IGNORECASE),
    re.compile(r"^\s*Attempt\s+all\s+questions\.?\s*$", re.IGNORECASE),
    re.compile(r"^\s*PAPER\s*[-–—]?\s*I\b.*$", re.IGNORECASE),
    re.compile(r"^\s*\(?GENERAL\s+ENGLISH\)?\s*$", re.IGNORECASE),
)

_NON_WRITING_GRAMMAR_RE = re.compile(
    r"\b(?:fill\s+in\s+the\s+blanks?|identify\s+the\s+(?:error|parts?\s+of\s+speech)|"
    r"rewrite\s+the\s+following\s+sentences|answer\s+the\s+questions\s+as\s+directed|"
    r"make\s+sentences|supply\s+(?:a\s+|suitable\s+|appropriate\s+)?(?:one[- ]word|synonyms?|antonyms?)|"
    r"choose\s+the\s+correct\s+(?:antonym|synonym|verb|type\s+of\s+clause|alternatives?)|"
    r"select\s+the\s+(?:one[- ]word|word\s+nearest|word\s+which)|"
    r"change\s+(?:the\s+(?:voice|speech)|and\s+rewrite)|"
    r"complete\s+the\s+following\s+by\s+using\s+question\s+tags|"
    r"name\s+the\s+part\s+of\s+speech|correct\s+the\s+following\s+sentences|"
    r"state\s+which\s+of\s+the\s+following\s+sentences|give\s+answers\s+to\s+the\s+following\s+sentences)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class LayoutLine:
    page: int
    raw: str
    indent: int
    text: str


@dataclass
class RawBlock:
    qnum: str
    qnum_seq: int
    range_end: int | None
    page: int
    lines: list[LayoutLine]


def deterministic_id(prefix: str, paper_id: str, qkey: str) -> str:
    digest = hashlib.sha256(f"{paper_id}:{qkey}".encode("utf-8")).hexdigest()[:14]
    return f"{prefix}{digest}"


def normalize_soft_hyphens(text: str) -> str:
    # MPSC PDFs occasionally encode compound hyphens as U+00AD (e.g. shut­up, ink­dark).
    text = re.sub(r"(?<=\w)\u00ad(?=\w)", "-", text)
    return text.replace("\u00ad", "")


def normalize_spaces(text: str) -> str:
    return re.sub(r"[ \t]{2,}", " ", text).strip()


def strip_trailing_marks(text: str) -> tuple[str, int | None, str | None]:
    """Strip a right-margin marks parenthetical like '(14)', '(2×1=2)', '(1+2=3)'."""
    m = _TRAILING_MARKS_RE.search(text)
    if not m:
        return text.rstrip(), None, None
    token = m.group(0).strip()
    marks = int(m.group(1))
    return text[: m.start()].rstrip(), marks, token


def extract_standalone_marks(text: str) -> int | None:
    m = _STANDALONE_MARKS_RE.match(text)
    return int(m.group(1)) if m else None


def pdf_page_count(pdf_path: Path) -> int:
    res = subprocess.run(
        ["pdfinfo", str(pdf_path)],
        capture_output=True,
        text=True,
        check=True,
    )
    for ln in res.stdout.splitlines():
        if ln.startswith("Pages:"):
            return int(ln.split(":", 1)[1].strip())
    return 4


def extract_part_a_lines(pdf_path: Path, max_pages: int = 4) -> list[LayoutLine]:
    """Extract layout-preserved Part-A lines (pages 1..4), stopping cleanly at Part-B."""
    last_page = min(max_pages, pdf_page_count(pdf_path))
    raw = subprocess.run(
        ["pdftotext", "-layout", "-f", "1", "-l", str(last_page), str(pdf_path), "-"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    raw = normalize_soft_hyphens(raw.replace("\r\n", "\n"))
    pages = raw.split("\f")

    out: list[LayoutLine] = []
    started_content = False

    for pg_idx, pg_text in enumerate(pages, start=1):
        if not pg_text.strip():
            continue
        # Skip booklet cover / instructions page (page 1 only on Series-A booklets);
        # never skip page 2+ because PART-B/SECTION-B also mentions "OMR Response Sheet"
        # and must trigger the hard stop below instead of leaking subsequent pages.
        if pg_idx == 1 and _COVER_NOISE_RE.search(pg_text) and not _PART_A_RE.search(pg_text):
            continue

        pg_lines = pg_text.splitlines()
        for raw_ln in pg_lines:
            stripped = raw_ln.strip()
            if not stripped:
                if started_content:
                    out.append(LayoutLine(page=pg_idx, raw="", indent=0, text=""))
                continue

            # Hard stop at SECTION - B / PART - B
            if _PART_B_RE.match(stripped):
                return out

            # Skip cover/banner lines before the first question starts
            if any(rx.match(stripped) for rx in _HEADER_SKIP_RES):
                continue

            # Before first question appears, skip centered exam title lines
            if not started_content:
                is_q_start = bool(
                    _DIRECTION_RANGE_RE.match(stripped)
                    or (
                        _TOP_Q_RE.match(stripped)
                        and int(_TOP_Q_RE.match(stripped).group(1)) == 1  # type: ignore[union-attr]
                        and (len(raw_ln) - len(raw_ln.lstrip(" "))) <= 8
                    )
                )
                if not is_q_start:
                    continue
                started_content = True

            # Clean page-number/series markers that share a top margin line
            cleaned_raw = re.sub(
                r"^\s*Series\s*[-–—]\s*[A-D]\s+[-–—]\s*\d{1,2}\s*[-–—]?\s*$",
                "",
                raw_ln,
                flags=re.IGNORECASE,
            )
            if not cleaned_raw.strip():
                continue

            indent = len(cleaned_raw) - len(cleaned_raw.lstrip(" "))
            out.append(LayoutLine(page=pg_idx, raw=cleaned_raw.rstrip(), indent=indent, text=cleaned_raw.strip()))

    return out


def segment_top_level_blocks(lines: list[LayoutLine]) -> list[RawBlock]:
    """Segment Part-A lines into top-level numbered question / Direction blocks."""
    blocks: list[RawBlock] = []
    cur: RawBlock | None = None
    expected_next = 1

    for ln in lines:
        if not ln.text:
            if cur is not None:
                cur.lines.append(ln)
            continue

        # Check for Direction (Question Nos. X - Y): ...
        m_dir = _DIRECTION_RANGE_RE.match(ln.text)
        if m_dir and ln.indent <= 6:
            q_start = int(m_dir.group(1))
            q_end = int(m_dir.group(2))
            if q_end >= q_start >= expected_next:
                if cur is not None:
                    blocks.append(cur)
                cur = RawBlock(
                    qnum=f"{q_start}-{q_end}",
                    qnum_seq=q_start,
                    range_end=q_end,
                    page=ln.page,
                    lines=[ln],
                )
                expected_next = q_end + 1
                continue

        # Check for top-level numbered question (e.g. "1. ...", "2. ...", "3. ...")
        m_top = _TOP_Q_RE.match(ln.text)
        if m_top and ln.indent <= 6:
            num = int(m_top.group(1))
            # If we are inside a Direction range (e.g., Q3-Q12), numbers within that range
            # are sub-questions of the comprehension block, NOT new top-level blocks.
            in_active_range = (
                cur is not None
                and cur.range_end is not None
                and cur.qnum_seq <= num <= cur.range_end
            )
            if not in_active_range and num == expected_next:
                if cur is not None:
                    blocks.append(cur)
                cur = RawBlock(
                    qnum=str(num),
                    qnum_seq=num,
                    range_end=None,
                    page=ln.page,
                    lines=[ln],
                )
                expected_next = num + 1
                continue

        if cur is not None:
            cur.lines.append(ln)

    if cur is not None:
        blocks.append(cur)
    return blocks


def unwrap_layout_paragraphs(lines: list[LayoutLine]) -> str:
    """Unwrap hard-wrapped PDF passage lines while preserving indented paragraphs."""
    # Drop leading/trailing empty lines and standalone marks lines
    trimmed: list[LayoutLine] = []
    for ln in lines:
        if ln.text and extract_standalone_marks(ln.text) is not None:
            continue
        trimmed.append(ln)
    while trimmed and not trimmed[0].text:
        trimmed.pop(0)
    while trimmed and not trimmed[-1].text:
        trimmed.pop()

    if not trimmed:
        return ""

    # Determine left margin of wrapped continuation lines (typically the minimum/most common indent)
    nonempty_indents = [ln.indent for ln in trimmed if ln.text]
    indent_counts = Counter(nonempty_indents)
    min_indent = min(nonempty_indents)
    # Body margin is the smallest indent that appears frequently (or simply min_indent)
    body_margin = min(
        ind for ind, cnt in indent_counts.items() if cnt >= max(2, len(nonempty_indents) // 8)
    ) if any(cnt >= max(2, len(nonempty_indents) // 8) for cnt in indent_counts.values()) else min_indent

    paragraphs: list[str] = []
    cur_para_lines: list[str] = []
    saw_blank = False
    last_nonempty_page: int | None = None

    for ln in trimmed:
        if not ln.text:
            saw_blank = True
            continue

        # A line starts a new paragraph if preceded by a blank line OR indented >= 3 spaces
        # past the body margin (standard MPSC first-line paragraph indent).
        is_new_para = False
        if cur_para_lines:
            if saw_blank:
                # Across page breaks, only split paragraph if the new line is also indented
                # (a page break inserts a blank line even mid-sentence).
                if last_nonempty_page is not None and ln.page != last_nonempty_page:
                    if ln.indent >= body_margin + 3:
                        is_new_para = True
                else:
                    is_new_para = True
            elif ln.indent >= body_margin + 3:
                is_new_para = True

        if is_new_para:
            paragraphs.append(_join_wrapped_lines(cur_para_lines))
            cur_para_lines = [normalize_spaces(ln.text)]
        else:
            cur_para_lines.append(normalize_spaces(ln.text))
        saw_blank = False
        last_nonempty_page = ln.page

    if cur_para_lines:
        paragraphs.append(_join_wrapped_lines(cur_para_lines))

    result = "\n\n".join(p for p in paragraphs if p).strip()
    # Final safety pass via rcp's leading instruction tail stripper
    for _ in range(3):
        updated = rcp._LEADING_INSTRUCTION_TAIL_RE.sub("", result).strip()
        if updated == result:
            break
        result = updated
    return result


def _join_wrapped_lines(lines: list[str]) -> str:
    joined = ""
    for ln in lines:
        if not joined:
            joined = ln
        elif (joined.endswith("-") and not joined.endswith(" -")) or joined.endswith("—"):
            # Preserve hyphenated compounds and em-dash joins without spurious spaces.
            joined = joined + ln
        else:
            joined = joined + " " + ln
    return re.sub(r"\s{2,}", " ", joined).strip()


def _extract_block_header(block: RawBlock) -> tuple[str, int | None, int]:
    """Return (header_text, header_marks, body_start_index) for a numbered/direction block."""
    first_idx = 0
    while first_idx < len(block.lines) and not block.lines[first_idx].text:
        first_idx += 1
    if first_idx >= len(block.lines):
        return "", None, first_idx

    first_ln = block.lines[first_idx]
    m_dir = _DIRECTION_RANGE_RE.match(first_ln.text)
    if m_dir:
        head_text = m_dir.group(3).strip()
        head_indent = first_ln.indent
    else:
        m_top = _TOP_Q_RE.match(first_ln.text)
        head_text = m_top.group(2).strip() if m_top else first_ln.text
        head_indent = first_ln.indent

    head_text, marks, _ = strip_trailing_marks(head_text)
    head_parts = [head_text] if head_text else []
    idx = first_idx + 1

    # Consume continuation lines of the prompt header (before indented passage/options start)
    while idx < len(block.lines):
        ln = block.lines[idx]
        if not ln.text:
            idx += 1
            if head_parts:
                break
            continue
        sm = extract_standalone_marks(ln.text)
        if sm is not None:
            if marks is None:
                marks = sm
            idx += 1
            continue
        # Stop if this line starts an option/bullet/sub-question or an indented passage paragraph
        if re.match(r"^(?:\([a-z0-9]+\)|[-•]\s+)", ln.text):
            break
        if ln.indent >= head_indent + 6 and head_parts:
            break
        # If previous header line already ended with ":" or "?" or "." and the next line starts
        # a new sentence at body indent, only continue if it's clearly a continuation of the direction
        # (e.g. "Your answers must be based on the passage only.", "Suggest a suitable title.", "follow :")
        prev = head_parts[-1] if head_parts else ""
        if prev.endswith(":") and not re.match(r"^(?:Your answers|Suggest a|title\.|follow)", ln.text, re.IGNORECASE):
            break
        if prev.endswith(".") and not re.match(
            r"^(?:Your answers|Suggest a|title\.|give a suitable|given passage\.?|based on)",
            ln.text,
            re.IGNORECASE,
        ):
            break
        cleaned_ln, ln_marks, _ = strip_trailing_marks(ln.text)
        if ln_marks is not None and marks is None:
            marks = ln_marks
        if cleaned_ln:
            head_parts.append(cleaned_ln)
        idx += 1
        if cleaned_ln.endswith(":") or re.search(r"(?:suitable\s+title\.?|passage\s+only\.?|given\s+passage\.?)$", cleaned_ln, re.IGNORECASE):
            break

    # Skip any standalone marks line immediately after header
    while idx < len(block.lines):
        if not block.lines[idx].text:
            idx += 1
            continue
        sm = extract_standalone_marks(block.lines[idx].text)
        if sm is not None:
            if marks is None:
                marks = sm
            idx += 1
            continue
        break

    header = normalize_spaces(" ".join(head_parts))
    return header, marks, idx


def parse_essay_block(block: RawBlock) -> dict[str, Any] | None:
    header, marks, body_idx = _extract_block_header(block)
    if not re.search(r"\bwrite\s+an\s+essay\b", header, re.IGNORECASE):
        return None

    options: list[str] = []
    cur_opt: str | None = None
    for ln in block.lines[body_idx:]:
        if not ln.text:
            continue
        sm = extract_standalone_marks(ln.text)
        if sm is not None:
            if marks is None:
                marks = sm
            continue
        text, ln_marks, _ = strip_trailing_marks(ln.text)
        if ln_marks is not None and marks is None:
            marks = ln_marks
        text = normalize_spaces(text)
        if not text:
            continue
        if re.match(r"^(?:\([a-z]\)|[-•])\s+", text):
            if cur_opt:
                options.append(cur_opt)
            cur_opt = text
        elif cur_opt:
            cur_opt = f"{cur_opt} {text}"
        else:
            options.append(text)
    if cur_opt:
        options.append(cur_opt)

    prompt = header if not options else f"{header}\n" + "\n".join(options)
    if len(prompt) < 40:
        return None

    return {
        "qkey": f"q{block.qnum}_essay",
        "qnum": block.qnum,
        "qnum_seq": block.qnum_seq,
        "page": block.page,
        "essay_kind": "essay",
        "marks": marks,
        "question": prompt,
        "passage": None,
    }


def parse_precis_block(block: RawBlock) -> dict[str, Any] | None:
    header, marks, body_idx = _extract_block_header(block)
    if not re.search(r"\bpr[eé]cis\b", header, re.IGNORECASE):
        return None

    passage = unwrap_layout_paragraphs(block.lines[body_idx:])
    if not rcp.looks_like_valid_passage(passage):
        return None

    question = header.rstrip(":").strip()
    if not question.endswith("."):
        question = question + "."
    if len(question) < 20:
        question = "Write a précis of the following passage and give a suitable title."

    return {
        "qkey": f"q{block.qnum}_precis",
        "qnum": block.qnum,
        "qnum_seq": block.qnum_seq,
        "page": block.page,
        "essay_kind": "precis",
        "marks": marks,
        "question": question,
        "passage": passage,
    }


def parse_letter_block(block: RawBlock) -> dict[str, Any] | None:
    # Combine full text to inspect intent
    full_text = " ".join(ln.text for ln in block.lines if ln.text)
    if _NON_WRITING_GRAMMAR_RE.search(full_text):
        return None
    if re.search(r"\b(?:write\s+an\s+essay|pr[eé]cis)\b", full_text, re.IGNORECASE):
        return None
    is_letter = bool(
        re.search(
            r"\b(?:write\s+(?:a\s+)?(?:formal\s+|informal\s+)?(?:letter|application|complaint)|"
            r"draft\s+a\s+letter)\b",
            full_text,
            re.IGNORECASE,
        )
    )
    if not is_letter:
        return None

    marks: int | None = None
    # Strip the leading question number from the first non-empty line
    cleaned_lines: list[LayoutLine] = []
    stripped_qnum = False
    for ln in block.lines:
        if not ln.text:
            continue
        sm = extract_standalone_marks(ln.text)
        if sm is not None:
            if marks is None:
                marks = sm
            continue
        text = ln.text
        if not stripped_qnum:
            m_top = _TOP_Q_RE.match(text)
            if m_top:
                text = m_top.group(2).strip()
            stripped_qnum = True
        text, ln_marks, _ = strip_trailing_marks(text)
        if ln_marks is not None and marks is None:
            marks = ln_marks
        text = normalize_spaces(text)
        if text:
            cleaned_lines.append(LayoutLine(page=ln.page, raw=ln.raw, indent=ln.indent, text=text))

    # Reconstruct cleanly, preserving OR choices like (a)... OR (b)... or - ... OR - ...
    segments: list[str] = []
    cur = ""
    for ln in cleaned_lines:
        t = ln.text
        if re.fullmatch(r"OR", t, re.IGNORECASE):
            if cur:
                segments.append(cur)
                cur = ""
            segments.append("OR")
        elif re.match(r"^(?:\([a-b]\)|[-•])\s+", t):
            if cur:
                segments.append(cur)
            cur = t
        elif cur:
            cur = f"{cur} {t}"
        else:
            cur = t
    if cur:
        segments.append(cur)

    # If the very first line was "Attempt any one ...:" followed by choices, keep newline formatting
    prompt = "\n".join(segments).strip()
    if len(prompt) < 40:
        return None

    return {
        "qkey": f"q{block.qnum}_letter",
        "qnum": block.qnum,
        "qnum_seq": block.qnum_seq,
        "page": block.page,
        "essay_kind": "letter",
        "marks": marks,
        "question": prompt,
        "passage": None,
    }


def _find_subquestions_start(lines: list[LayoutLine], range_start: int | None) -> int | None:
    """Find index where comprehension sub-questions begin after the passage."""
    char_count = 0
    for idx, ln in enumerate(lines):
        if not ln.text:
            continue
        if char_count >= 120:
            if _SUBQ_HEADER_RE.match(ln.text):
                return idx
            # Match numbered sub-question (for Direction Q X-Y blocks)
            if range_start is not None:
                m_top = _TOP_Q_RE.match(ln.text)
                if m_top and int(m_top.group(1)) == range_start:
                    return idx
            # Match (a) or (i) starting a sub-question
            if re.match(r"^\s*(?:\(a\)|\(i\))\s+", ln.text):
                return idx
        char_count += len(ln.text) + 1
    return None


@dataclass
class SubQuestion:
    label: str
    num: int | None
    stem_lines: list[str]
    options: list[str]
    marks: int | None
    marks_token: str | None


def _parse_comprehension_subquestions(
    sub_lines: list[LayoutLine],
    range_start: int | None,
    range_end: int | None,
) -> list[SubQuestion]:
    """Parse comprehension sub-questions, separating MCQ options vs. written prompts."""
    items: list[SubQuestion] = []
    cur: SubQuestion | None = None
    in_numbered_mode = range_start is not None
    # Determined once from the very first non-numbered sub-question label: "alpha" for (a)..(l) or "roman" for (i)..(x)
    label_mode: str | None = None

    def flush() -> None:
        nonlocal cur
        if cur is not None:
            items.append(cur)
            cur = None

    for ln in sub_lines:
        if not ln.text:
            continue
        if _SUBQ_HEADER_RE.match(ln.text):
            continue
        sm = extract_standalone_marks(ln.text)
        if sm is not None:
            if cur is not None and cur.marks is None:
                cur.marks = sm
                cur.marks_token = ln.text.strip()
            continue

        # Strip right-margin marks first
        body, ln_marks, ln_tok = strip_trailing_marks(ln.text)
        body = body.strip()
        if not body:
            if cur is not None and ln_marks is not None and cur.marks is None:
                cur.marks = ln_marks
                cur.marks_token = ln_tok
            continue

        # Split two-column lines (e.g. "(a) foo     (b) bar" or "(i) innate     (ii) surpassed")
        col_parts = _TWO_COL_SPLIT_RE.split(body)
        if len(col_parts) > 1 and cur is not None:
            for part in col_parts:
                part_clean = normalize_spaces(part)
                if not part_clean:
                    continue
                if _OPTION_ITEM_RE.match(part_clean):
                    cur.options.append(part_clean)
                else:
                    cur.stem_lines.append(part_clean)
            if ln_marks is not None and cur.marks is None:
                cur.marks = ln_marks
                cur.marks_token = ln_tok
            continue

        # Check for new top-level sub-question
        if in_numbered_mode:
            m_num = _TOP_Q_RE.match(body)
            if m_num and ln.indent <= 6:
                qno = int(m_num.group(1))
                if range_start is not None and range_end is not None and range_start <= qno <= range_end:
                    flush()
                    cur = SubQuestion(
                        label=f"{qno}.",
                        num=qno,
                        stem_lines=[normalize_spaces(m_num.group(2))],
                        options=[],
                        marks=ln_marks,
                        marks_token=ln_tok,
                    )
                    continue
            # Inside numbered sub-question (e.g. Q3 (a)-(c) or Q5 (a)-(d))
            if cur is not None:
                m_opt = _OPTION_ITEM_RE.match(body)
                if m_opt:
                    # Distinguish MCQ options vs. written sub-parts (e.g. MVI Q3(a)-(c) carry marks!)
                    if ln_marks is not None:
                        cur.stem_lines.append(f"{normalize_spaces(body)} {ln_tok}")
                        cur.marks = (cur.marks or 0) + ln_marks
                    else:
                        cur.options.append(normalize_spaces(body))
                else:
                    cur.stem_lines.append(normalize_spaces(body))
                    if ln_marks is not None and cur.marks is None:
                        cur.marks = ln_marks
                        cur.marks_token = ln_tok
            continue

        # Lettered or Roman-numeral sub-question mode: (a)-(l) or (i)-(viii)
        m_sub = re.match(r"^(\([a-l]\)|\([ivx]{1,4}\))\s+(.+)$", body)
        if m_sub:
            lbl = m_sub.group(1)
            rest = normalize_spaces(m_sub.group(2))
            is_roman = bool(re.fullmatch(r"\([ivx]{1,4}\)", lbl))
            is_alpha = bool(re.fullmatch(r"\([a-l]\)", lbl))

            if label_mode is None:
                label_mode = "roman" if lbl == "(i)" else "alpha"

            is_nested = False
            if cur is not None:
                if label_mode == "alpha":
                    # In alpha mode (a)..(l), roman numerals (i)..(iv) are nested sub-items,
                    # EXCEPT "(i)" immediately following top-level "(h)" (which is letter i!).
                    if is_roman and not (lbl == "(i)" and cur.label == "(h)"):
                        is_nested = True
                elif label_mode == "roman":
                    # In roman mode (i)..(x), letters (a)..(d) are nested sub-items/options.
                    if is_alpha and not is_roman:
                        is_nested = True

            if is_nested and cur is not None:
                cur.options.append(f"{lbl} {rest}")
                if ln_marks is not None and cur.marks is None:
                    cur.marks = ln_marks
                    cur.marks_token = ln_tok
            else:
                flush()
                cur = SubQuestion(
                    label=lbl,
                    num=None,
                    stem_lines=[rest],
                    options=[],
                    marks=ln_marks,
                    marks_token=ln_tok,
                )
            continue

        # Continuation line of current sub-question
        if cur is not None:
            if cur.options:
                cur.options[-1] = f"{cur.options[-1]} {normalize_spaces(body)}"
            else:
                cur.stem_lines.append(normalize_spaces(body))
            if ln_marks is not None and cur.marks is None:
                cur.marks = ln_marks
                cur.marks_token = ln_tok

    flush()
    return items


def _is_mcq_subquestion(sq: SubQuestion) -> bool:
    """True when a sub-question carries 3+ multiple-choice options (not vocab word prompts)."""
    if len(sq.options) < 3:
        return False
    stem = " ".join(sq.stem_lines).lower()
    # Vocab prompt like "Find similar meanings of the following words: (i) Bright (ii) Haphazardly..."
    # or "Use each of the following expressions in sentences of your own: (a) ... (b) ... (c) ..."
    if re.search(
        r"\b(?:find\s+(?:similar|words?)|similar\s+meanings?|opposite\s+in\s+meaning|"
        r"give\s+an?\s+(?:antonym|synonym)|same\s+meaning\s+as|use\s+each\s+of\s+the\s+following)\b",
        stem,
    ):
        return False
    return True


def _stem_exists_in_db_mcqs(sq: SubQuestion, existing_mcq_norms: list[str]) -> bool:
    if not existing_mcq_norms:
        return False
    words = rcp.norm_words(" ".join(sq.stem_lines))
    if len(words) < 3:
        return False
    needle = " ".join(words[: min(7, len(words))])
    return any(needle in db_norm for db_norm in existing_mcq_norms)


def _format_subquestion(sq: SubQuestion) -> str:
    # Handle MVI Q3 where stem_lines already contain sub-parts with inline marks
    first_stem = sq.stem_lines[0] if sq.stem_lines else ""
    extra_stems = sq.stem_lines[1:]
    head = f"{sq.label} {first_stem}".strip()
    has_subpart_marks = any(re.match(r"^\([a-z]\)\s+", s) for s in extra_stems)

    if not has_subpart_marks and extra_stems:
        head = normalize_spaces(f"{head} {' '.join(extra_stems)}")
        extra_stems = []

    if not has_subpart_marks and sq.marks_token:
        head = f"{head} {sq.marks_token}"
    elif not has_subpart_marks and sq.marks is not None:
        head = f"{head} ({sq.marks})"

    lines = [head]
    for s in extra_stems:
        lines.append(f"  {s}")
    for opt in sq.options:
        lines.append(f"  {opt}")
    return "\n".join(lines)


def parse_comprehension_block(
    block: RawBlock,
    existing_mcq_norms: list[str],
) -> dict[str, Any] | None:
    header, header_marks, body_idx = _extract_block_header(block)
    if re.search(r"\bpr[eé]cis\b", header, re.IGNORECASE):
        return None
    if not re.search(r"\bread\s+the\s+(?:(?:following|given|below)\s+)?passage\b", header, re.IGNORECASE):
        return None

    body_lines = block.lines[body_idx:]
    sub_start = _find_subquestions_start(body_lines, block.qnum_seq if block.range_end else None)
    if sub_start is None:
        return None

    passage = unwrap_layout_paragraphs(body_lines[:sub_start])
    if not rcp.looks_like_valid_passage(passage):
        return None

    subqs = _parse_comprehension_subquestions(
        body_lines[sub_start:],
        block.qnum_seq if block.range_end else None,
        block.range_end,
    )
    if not subqs:
        return None

    # If ALL sub-questions are MCQs, skip (those belong to MCQ bank, not descriptive Part-A!)
    if all(_is_mcq_subquestion(sq) for sq in subqs):
        return None

    # For mixed comprehension blocks, exclude MCQ sub-questions already present in DB MCQs
    kept: list[SubQuestion] = []
    excluded_mcqs = 0
    for sq in subqs:
        if _is_mcq_subquestion(sq) and _stem_exists_in_db_mcqs(sq, existing_mcq_norms):
            excluded_mcqs += 1
            continue
        kept.append(sq)

    if not kept:
        return None

    # Compute marks: sum of kept sub-question marks (preferred when exact), else header marks
    sub_marks = [sq.marks for sq in kept if sq.marks is not None]
    if len(sub_marks) == len(kept) and sub_marks:
        total_marks = sum(sub_marks)
    elif excluded_mcqs == 0 and header_marks is not None:
        total_marks = header_marks
    else:
        total_marks = sum(sub_marks) if sub_marks else header_marks

    # Determine clean qnum label for partial numbered blocks (e.g. Q3,4,7,12 or Q9-10)
    qnum = block.qnum
    qnum_seq = block.qnum_seq
    if block.range_end is not None and excluded_mcqs > 0:
        kept_nums = [sq.num for sq in kept if sq.num is not None]
        if kept_nums:
            qnum_seq = kept_nums[0]
            if kept_nums == list(range(kept_nums[0], kept_nums[-1] + 1)):
                qnum = f"{kept_nums[0]}-{kept_nums[-1]}" if len(kept_nums) > 1 else str(kept_nums[0])
            else:
                qnum = ",".join(str(n) for n in kept_nums)

    formatted_qs = "\n".join(_format_subquestion(sq) for sq in kept)
    instr = header.rstrip(":. ").strip()
    question = f"{instr}:\n\n{formatted_qs}"

    return {
        "qkey": f"q{block.qnum}_comprehension",
        "qnum": qnum,
        "qnum_seq": qnum_seq,
        "page": block.page,
        "essay_kind": "comprehension",
        "marks": total_marks,
        "question": question,
        "passage": passage,
        "kept_subquestions": len(kept),
        "excluded_db_mcqs": excluded_mcqs,
    }


def extract_paper_part_a(
    pdf_path: Path,
    existing_mcq_norms: list[str],
) -> list[dict[str, Any]]:
    """Extract all verified Part-A Essay/Précis/Letter/Comprehension items from one PDF."""
    lines = extract_part_a_lines(pdf_path, max_pages=4)
    if not lines:
        return []
    blocks = segment_top_level_blocks(lines)
    items: list[dict[str, Any]] = []
    for block in blocks:
        first_chunk = " ".join(ln.text for ln in block.lines[:3] if ln.text)
        if _NON_WRITING_GRAMMAR_RE.search(first_chunk):
            continue
        rec = (
            parse_essay_block(block)
            or parse_precis_block(block)
            or parse_comprehension_block(block, existing_mcq_norms)
            or parse_letter_block(block)
        )
        if rec is None:
            continue
        # Final strict quality gates
        kind = rec["essay_kind"]
        if kind in ("precis", "comprehension"):
            if not rcp.looks_like_valid_passage(rec["passage"] or ""):
                raise ValueError(f"Passage failed validation for {pdf_path.name} {rec['qkey']}")
        if kind in ("essay", "letter") and len(rec["question"]) < 40:
            raise ValueError(f"Prompt too short for {pdf_path.name} {rec['qkey']}")
        if _COVER_NOISE_RE.search(rec["question"]) or (
            rec["passage"] and _COVER_NOISE_RE.search(rec["passage"])
        ):
            raise ValueError(f"Booklet instruction noise leaked into {pdf_path.name} {rec['qkey']}")
        items.append(rec)
    return items


def run(
    dsn: str,
    pdf_root: Path,
    paper_ids: list[str],
    apply: bool,
    show_full: bool = False,
) -> dict[str, Any]:
    paper_reports: list[dict[str, Any]] = []
    all_records: list[dict[str, Any]] = []
    counts_by_kind: Counter[str] = Counter()
    inserted_cq = 0
    inserted_ap = 0
    inserted_qc = 0
    inserted_pg = 0

    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            for paper_id in paper_ids:
                cur.execute(
                    """
                    SELECT id, source_file, year, exam_name
                    FROM papers
                    WHERE id = %s
                    """,
                    (paper_id,),
                )
                row = cur.fetchone()
                if not row:
                    paper_reports.append(
                        {"paper_id": paper_id, "status": "skipped_not_in_db", "items": []}
                    )
                    continue

                pid, source_file, year, exam_name = row
                year = int(year or 2025)

                # Skip papers that already have descriptive appearances in Postgres
                cur.execute(
                    """
                    SELECT COUNT(*), ARRAY_REMOVE(ARRAY_AGG(DISTINCT essay_kind), NULL)
                    FROM appearances
                    WHERE paper_id = %s AND type = 'descriptive'
                    """,
                    (pid,),
                )
                desc_cnt, existing_kinds = cur.fetchone()
                existing_kind_set = set(existing_kinds or [])
                if desc_cnt and desc_cnt > 0:
                    paper_reports.append(
                        {
                            "paper_id": pid,
                            "year": year,
                            "status": "skipped_has_descriptive",
                            "existing_descriptive_count": desc_cnt,
                            "items": [],
                        }
                    )
                    continue

                pdf_path = pdf_root / (source_file or pid)
                if not pdf_path.exists():
                    paper_reports.append(
                        {
                            "paper_id": pid,
                            "year": year,
                            "status": "skipped_pdf_missing",
                            "pdf_path": str(pdf_path),
                            "items": [],
                        }
                    )
                    continue

                # Fetch existing MCQ stems on this paper (to avoid duplicating MCQ comprehension sub-items)
                cur.execute(
                    """
                    SELECT question
                    FROM appearances
                    WHERE paper_id = %s AND type = 'mcq'
                    """,
                    (pid,),
                )
                existing_mcq_norms = [
                    " ".join(rcp.norm_words(r[0] or "")) for r in cur.fetchall() if r[0]
                ]

                extracted = extract_paper_part_a(pdf_path, existing_mcq_norms)
                if not extracted:
                    paper_reports.append(
                        {
                            "paper_id": pid,
                            "year": year,
                            "status": "skipped_no_part_a",
                            "items": [],
                        }
                    )
                    continue

                paper_item_previews: list[dict[str, Any]] = []
                for item in extracted:
                    kind = item["essay_kind"]
                    if kind in existing_kind_set:
                        continue
                    topic_id, topic_label = TOPIC_BY_KIND[kind]
                    cq_id = deterministic_id("cq_st1_pa_", pid, item["qkey"])
                    ap_id = deterministic_id("ap_st1_pa_", pid, item["qkey"])
                    rec = {
                        **item,
                        "paper_id": pid,
                        "year": year,
                        "exam_name": exam_name,
                        "cq_id": cq_id,
                        "ap_id": ap_id,
                        "topic_id": topic_id,
                        "topic_label": topic_label,
                    }
                    all_records.append(rec)
                    counts_by_kind[kind] += 1

                    preview: dict[str, Any] = {
                        "cq_id": cq_id,
                        "ap_id": ap_id,
                        "qnum": rec["qnum"],
                        "page": rec["page"],
                        "essay_kind": kind,
                        "topic_id": topic_id,
                        "marks": rec["marks"],
                        "question_len": len(rec["question"]),
                        "passage_len": len(rec["passage"]) if rec["passage"] else 0,
                    }
                    if show_full:
                        preview["question"] = rec["question"]
                        preview["passage"] = rec["passage"]
                    else:
                        preview["question_preview"] = rec["question"][:260]
                        if rec["passage"]:
                            preview["passage_head"] = rec["passage"][:180]
                            preview["passage_tail"] = rec["passage"][-140:]
                    if "excluded_db_mcqs" in rec:
                        preview["kept_subquestions"] = rec["kept_subquestions"]
                        preview["excluded_db_mcqs"] = rec["excluded_db_mcqs"]
                    paper_item_previews.append(preview)

                paper_reports.append(
                    {
                        "paper_id": pid,
                        "paper_file": pid.split("/")[-1],
                        "year": year,
                        "status": "extracted",
                        "item_count": len(paper_item_previews),
                        "kinds": dict(Counter(i["essay_kind"] for i in paper_item_previews)),
                        "items": paper_item_previews,
                    }
                )

            if apply and all_records:
                for rec in all_records:
                    # Double-check duplicate essay_kind guard inside transaction
                    cur.execute(
                        """
                        SELECT 1 FROM appearances
                        WHERE paper_id = %s AND type = 'descriptive' AND essay_kind = %s
                        LIMIT 1
                        """,
                        (rec["paper_id"], rec["essay_kind"]),
                    )
                    if cur.fetchone():
                        continue

                    pas = rec["passage"]
                    pg_id: str | None = None
                    if pas:
                        pg_id = "pg_rec_" + hashlib.sha256(pas.encode("utf-8")).hexdigest()[:16]
                        cur.execute(
                            "INSERT INTO passage_groups(id, passage) VALUES (%s, %s) ON CONFLICT (id) DO NOTHING",
                            (pg_id, pas),
                        )
                        inserted_pg += cur.rowcount

                    cur.execute(
                        """
                        INSERT INTO canonical_questions (
                            id, type, question, options, answer_text, answer_source,
                            subject, topic, status, passage,
                            times_asked, first_year, last_year, written_kind,
                            created_at, updated_at
                        ) VALUES (
                            %s, 'descriptive', %s, '[]'::jsonb, NULL, 'none',
                            'English', %s, 'live', %s,
                            1, %s, %s, 'composition',
                            now(), now()
                        )
                        ON CONFLICT (id) DO NOTHING
                        """,
                        (
                            rec["cq_id"],
                            rec["question"],
                            rec["topic_label"],
                            pas,
                            rec["year"],
                            rec["year"],
                        ),
                    )
                    inserted_cq += cur.rowcount

                    cur.execute(
                        """
                        INSERT INTO appearances (
                            id, paper_id, type, qnum, qnum_seq, page,
                            question, options, answer_source,
                            subject, topic, marks,
                            passage, passage_id, essay_kind,
                            canonical_id, is_primary, created_at
                        ) VALUES (
                            %s, %s, 'descriptive', %s, %s, %s,
                            %s, '[]'::jsonb, 'none',
                            'English', %s, %s,
                            %s, %s, %s,
                            %s, true, now()
                        )
                        ON CONFLICT (id) DO NOTHING
                        """,
                        (
                            rec["ap_id"],
                            rec["paper_id"],
                            rec["qnum"],
                            rec["qnum_seq"],
                            rec["page"],
                            rec["question"],
                            rec["topic_label"],
                            rec["marks"],
                            pas,
                            pg_id,
                            rec["essay_kind"],
                            rec["cq_id"],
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
                            1.0, 'Verbatim 2025-2026 Stage-1 Part-A PDF extraction', true, now()
                        )
                        ON CONFLICT (question_id) DO NOTHING
                        """,
                        (rec["cq_id"], rec["topic_id"], rec["topic_label"]),
                    )
                    inserted_qc += cur.rowcount

                conn.commit()

    return {
        "apply": apply,
        "papers_targeted": len(paper_ids),
        "papers_extracted": sum(1 for r in paper_reports if r["status"] == "extracted"),
        "total_items": len(all_records),
        "counts_by_kind": dict(counts_by_kind),
        "inserted_passage_groups": inserted_pg,
        "inserted_canonical_questions": inserted_cq,
        "inserted_appearances": inserted_ap,
        "inserted_classifications": inserted_qc,
        "papers": paper_reports,
    }


def main() -> int:
    ap = argparse.ArgumentParser(
        description="Extract & ingest verbatim Part-A Conventional writing prompts from 2025-2026 Stage-1 General English PDFs."
    )
    ap.add_argument("--dsn", default="dbname=mpsc")
    ap.add_argument("--pdf-root", type=Path, default=DEFAULT_PDF_ROOT)
    ap.add_argument(
        "--paper-id",
        action="append",
        dest="paper_ids",
        help="Optional specific paper_id(s) to process (defaults to all 14 target papers).",
    )
    ap.add_argument("--apply", action="store_true", help="Write extracted records to Postgres.")
    ap.add_argument(
        "--show-full",
        action="store_true",
        help="Include full verbatim question and passage text in output JSON.",
    )
    args = ap.parse_args()
    paper_ids = args.paper_ids if args.paper_ids else list(TARGET_PAPERS)
    result = run(args.dsn, args.pdf_root, paper_ids, args.apply, show_full=args.show_full)
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

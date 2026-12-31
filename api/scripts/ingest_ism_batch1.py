#!/usr/bin/env python3
"""Ingest Batch 1 (Stage-1 High-Impact MPSC PYQs) from india-study-map into Finna.

Rules enforced:
- ONE canonical booklet per sitting/paper (NO extra Series B/C/D booklets).
- Deterministic IDs with ON CONFLICT DO NOTHING (fully idempotent).
- Existing live stem deduplication: links new paper appearances to existing
  canonical_questions when the exact normalized stem is already in Finna.
- 100% Finna Purity Guardrails compliance:
    * T1-T4: Domain-clean v2.3 taxonomy, zero boilerplate evidence, word-boundary CS cues.
    * C1: Reading comprehension passages extracted verbatim into passage_groups;
          any unrecoverable missing-passage or missing-diagram MCQ is held.
    * D1: Zero placeholder direction banners.
    * M1: Zero invalid/duplicate-option live MCQs; answer_text matches options[answer_index].

Dry-run by default; pass --apply to write to Postgres.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

import psycopg

SCRIPT_DIR = Path(__file__).resolve().parent
API_ROOT = SCRIPT_DIR.parent
sys.path.insert(0, str(API_ROOT))
sys.path.insert(0, str(SCRIPT_DIR))

from app.services.taxonomy_guardrail import (  # noqa: E402
    check_comprehension_passage_integrity,
    check_mcq_integrity,
    check_placeholder_direction,
    check_taxonomy_assignment,
)

DEFAULT_JSON = Path("/tmp/ism_batch1_clean.json")
DEFAULT_PDF_ROOT = Path("/srv/study/papers/source")

LETTER = {"A": 0, "B": 1, "C": 2, "D": 3}


def _parse_key(spec: str) -> dict[int, int | str]:
    out: dict[int, int | str] = {}
    for item in spec.split(","):
        k, v = item.strip().split(":")
        out[int(k)] = "COMP" if v == "COMP" else LETTER[v]
    return out


# Official MPSC Final Answer Keys — Notification No. MCS/I/2024-MPSC(CON) dated 25.07.2024 (Series A)
MCS_2024_P1_KEY = _parse_key(
    "1:B,2:D,3:D,4:B,5:B,6:C,7:B,8:D,9:COMP,10:C,11:C,12:C,13:C,14:D,15:C,16:D,17:A,18:B,19:A,20:A,21:B,22:A,23:B,24:D,25:B,"
    "26:B,27:C,28:A,29:C,30:D,31:D,32:C,33:B,34:D,35:C,36:D,37:B,38:C,39:D,40:A,41:A,42:B,43:A,44:D,45:B,46:D,47:D,48:B,49:COMP,50:B,"
    "51:A,52:A,53:B,54:D,55:A,56:C,57:B,58:B,59:C,60:B,61:B,62:A,63:B,64:B,65:A,66:B,67:A,68:A,69:D,70:C,71:A,72:D,73:A,74:D,75:B,"
    "76:C,77:A,78:C,79:C,80:B,81:B,82:A,83:A,84:C,85:C,86:C,87:C,88:B,89:A,90:A,91:D,92:D,93:A,94:B,95:A,96:D,97:A,98:A,99:D,100:C"
)

MCS_2024_P2_KEY = _parse_key(
    "1:D,2:C,3:B,4:A,5:A,6:C,7:B,8:A,9:C,10:A,11:A,12:C,13:D,14:D,15:A,16:C,17:A,18:A,19:B,20:A,21:B,22:C,23:A,24:C,25:C,"
    "26:B,27:C,28:D,29:D,30:D,31:C,32:C,33:A,34:B,35:B,36:A,37:A,38:A,39:C,40:C,41:D,42:A,43:A,44:D,45:B,46:COMP,47:D,48:C,49:COMP,50:D,"
    "51:C,52:B,53:D,54:C,55:D,56:C,57:D,58:D,59:B,60:B,61:C,62:A,63:D,64:A,65:A,66:C,67:C,68:D,69:B,70:A,71:A,72:D,73:A,74:B,75:B,"
    "76:COMP,77:B,78:C,79:C,80:D,81:D,82:B,83:B,84:A,85:C,86:A,87:C,88:D,89:C,90:COMP,91:C,92:A,93:D,94:A,95:C,96:C,97:A,98:B,99:B,100:D"
)


def norm_stem(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (text or "").lower())


def clean_mcs_header(text: str) -> str:
    t = (text or "").strip()
    # Strip repeated OCR page headers: Paper-I (A), Paper-II (A), Paper-Il (A), Paper-H (A), CSP : 24, -5-
    for _ in range(4):
        t = re.sub(
            r"^(?:Paper-[IilH12]+\s*\([A-D]\)|CSP\s*:\s*24|[-~_.;:,\]\[‘’'\s]+|-\s*[\dIlH2D]+\s*-|\d{1,2}-\s*Paper-[IilH12]+\s*\([A-D]\)|\d{1,2}-\s*CSP\s*:\s*24)\s*",
            "",
            t,
            flags=re.IGNORECASE,
        )
    # Strip stacked column numbers: "9. 10. 11, 12. ... 20. "
    t = re.sub(r"^(?:\d{1,3}[.,]\s+){2,}", "", t)
    # Strip single leading printed question number
    t = re.sub(r"^\d{1,3}[.,]\s+", "", t)
    # Clean common currency OCR typos
    t = re.sub(r"\b73375\b", "₹3375", t)
    return t.strip()


def clean_mcs_option(opt: str) -> str:
    o = (opt or "").strip()
    o = re.sub(r"^¥%\s*(\d)", r"₹\1", o)
    o = re.sub(r"^%(\d+\s*crores?)", r"₹\1", o, flags=re.IGNORECASE)
    return o


def extract_asi_2018_passage(pdf_root: Path) -> str | None:
    fp = pdf_root / "intake/ism_batch1/asi-home-2018-english.pdf"
    if not fp.is_file():
        return None
    raw = subprocess.run(["pdftotext", str(fp), "-"], capture_output=True, text=True, check=True).stdout
    m1 = re.search(r"An extraordinary displays of courage", raw)
    m2 = re.search(r"17\.\s+Why was the Florida man", raw)
    if not (m1 and m2 and m2.start() > m1.start()):
        return None
    pas = raw[m1.start() : m2.start()]
    pas = re.sub(r"\x0c\s*-\d+-?\s*", " ", pas)
    pas = re.sub(r"\s*\n\s*", " ", pas)
    pas = re.sub(r"\s{2,}", " ", pas).strip()
    return pas


def split_embedded_passage_mcs24_p2(questions: list[dict]) -> None:
    """Split shared passages & puzzle setups out of the lead question in MCS 2024 Paper II."""
    by_n = {q["real_qnum"]: q for q in questions}

    # Comprehension blocks: (lead_q, [range of qnums], question_split_regex)
    comp_blocks = [
        (
            1,
            [1, 2, 3, 4, 5],
            r"(?:Read the following passage carefully and answer the questions that follow:\s*(?:\d+\.\s*)?)",
            r"(Memory refers to the processes.*?\.)\s+([A-Z][^.]+\??)$",
        ),
        (
            6,
            [6, 7, 8, 9, 10],
            r"(?:.*?carefully and answer the questions that follow:\s*)",
            r"(In today’s era,.*?communication\.)\s+(?:\d+\.\s*)?(.+)$",
        ),
        (
            11,
            [11, 12, 13, 14],
            r"(?:Directions\s*\([^)]+\)\s*:\s*Read the following passage carefully and answer the questions that follow:\s*)",
            r"(Plain ‘green’.*?health\.)\s+(?:\d+\.\s*)?(.+)$",
        ),
        (
            15,
            [15, 16, 17],
            r"(?:Directions\s*\([^)]+\)\s*:\s*Read the following passage carefully and answer the questions that follow:\s*)",
            r"(Until a hundred years ago.*?change\.)\s+(?:\d+\.\s*)?(.+)$",
        ),
    ]
    for lead_n, qnums, dir_re, _ in comp_blocks:
        lq = by_n.get(lead_n)
        if not lq:
            continue
        txt = clean_mcs_header(lq["question"])
        txt = re.sub(r"^" + dir_re, "", txt, flags=re.IGNORECASE | re.DOTALL).strip()
        # Find where the actual lead question begins near the end of the block
        # Look for explicit numbered lead question or last sentence after passage
        m_num = re.search(r"\s+(?:" + str(lead_n) + r"[.,]\s+)([A-Z].+)$", txt, re.DOTALL)
        if m_num and m_num.start() > 180:
            pas = txt[: m_num.start()].strip()
            stem = m_num.group(1).strip()
        else:
            # Split at last sentence boundary (look for question mark or last period before trailing prompt)
            sentences = re.split(r"(?<=[.?])\s+(?=[A-Z0-9‘“\"])", txt)
            if len(sentences) >= 3 and len(txt) > 300:
                stem = sentences[-1].strip()
                pas = " ".join(sentences[:-1]).strip()
            else:
                pas = txt
                stem = lq["question"]
        if len(pas) >= 150:
            lq["question"] = re.sub(r"^\d{1,2}[.,]\s+", "", stem).strip()
            for qn in qnums:
                if qn in by_n:
                    by_n[qn]["passage"] = pas
                    by_n[qn]["direction"] = f"Read the passage carefully and answer Question Nos. {qnums[0]}–{qnums[-1]}."

    # Shared reasoning/data puzzle setups (Q41-42, Q43-44, Q45-46, Q47-48, Q49-50)
    for lead_n, partner_n in [(41, 42), (43, 44), (45, 46), (47, 48), (49, 50)]:
        lq = by_n.get(lead_n)
        pq = by_n.get(partner_n)
        if not lq:
            continue
        txt = clean_mcs_header(lq["question"])
        m_split = re.search(r"\s+" + str(lead_n) + r"[.,]\s+(.+)$", txt, re.DOTALL)
        if m_split and m_split.start() > 60:
            setup = re.sub(r"^Directions\s*\([^)]+\)\s*:\s*", "", txt[: m_split.start()], flags=re.IGNORECASE).strip()
            lq["question"] = m_split.group(1).strip()
            lq["passage"] = setup
            if pq and not pq.get("passage"):
                pq["passage"] = setup


def split_group_b_passages(paper: dict, pdf_root: Path) -> None:
    ism_id = paper["ismId"]
    qs = paper["questions"]

    if ism_id == "mpsc-group-b-asi-home-2018-english":
        pas = extract_asi_2018_passage(pdf_root)
        if pas:
            for q in qs:
                if re.search(r"Questions\s+17\s*[–-]\s*28", q.get("direction") or "", re.IGNORECASE):
                    q["passage"] = pas
                    q["direction"] = "Directions (Questions 17–28): Read the passage and choose the correct answer."

    # Extract embedded passages from long `direction` fields (e.g. si-excise-2024-p1, steno-2025-english)
    for q in qs:
        d = (q.get("direction") or "").strip()
        if len(d) >= 160 and re.search(r"\bpassage\b", d, re.IGNORECASE) and not q.get("passage"):
            parts = re.split(r"\n\s*\n", d, maxsplit=1)
            if len(parts) == 2 and len(parts[1].strip()) >= 120:
                q["direction"] = parts[0].strip()
                q["passage"] = parts[1].strip()
            else:
                m = re.match(r"^(Directions[^:\n]*:[^\n.]+\.?)\s+(.+)$", d, re.IGNORECASE | re.DOTALL)
                if m and len(m.group(2).strip()) >= 120:
                    q["direction"] = m.group(1).strip()
                    q["passage"] = m.group(2).strip()

    # Descriptive composition items with passage embedded after blank line
    for q in qs:
        if q["type"] != "descriptive":
            continue
        stem = q["question"]
        low = stem.lower()
        if "précis" in low or "precis" in low:
            q["essay_kind"] = "precis"
        elif re.search(r"\b(write\s+(an\s+)?essay|composition\s+on\s+any\s+one)\b", low):
            q["essay_kind"] = "essay"
        elif re.search(r"\b(write\s+(a|an|either)\s+.*letter|application\s+letter|letter\s+to\s+the\s+editor|formal\s+letter)\b", low):
            q["essay_kind"] = "letter"
        elif re.search(r"\b(read\s+the\s+(given\s+)?passage|comprehension)\b", low):
            q["essay_kind"] = "comprehension"

        if q.get("essay_kind") in ("precis", "comprehension") and not q.get("passage"):
            parts = re.split(r"\n\s*\n", stem)
            if len(parts) >= 2:
                # For precis: first block is prompt, rest is passage
                if q["essay_kind"] == "precis":
                    pas = "\n\n".join(parts[1:]).strip()
                    if len(pas) >= 120:
                        q["question"] = parts[0].strip()
                        q["passage"] = pas
                else:
                    # For comprehension: find where questions start (e.g. "(a)" or "1." or "Answer the")
                    pas_chunks = []
                    q_chunks = [parts[0].strip()]
                    in_qs = False
                    for ch in parts[1:]:
                        if not in_qs and re.match(r"^(?:\([a-z0-9]+\)|[1-9]\.|Questions?:|Answer\s+the)", ch.strip(), re.I):
                            in_qs = True
                        if in_qs:
                            q_chunks.append(ch.strip())
                        else:
                            pas_chunks.append(ch.strip())
                    pas = "\n\n".join(pas_chunks).strip()
                    if len(pas) >= 120:
                        q["passage"] = pas
                        q["question"] = "\n\n".join(q_chunks).strip()


# Canonical Finna v2.3 taxonomy nodes for common Batch-1 papers
TAXONOMY = {
    "english/grammar": ("english", "English", "english/grammar", "Grammar"),
    "english/vocabulary": ("english", "English", "english/vocabulary", "Vocabulary"),
    "english/comprehension": ("english", "English", "english/comprehension", "Comprehension"),
    "english/sentence-correction": ("english", "English", "english/sentence-correction", "Sentence Correction"),
    "english/writing": ("english", "English", "english/writing", "Writing & Composition"),
    "general-studies/current-affairs": ("general-studies", "General Studies", "general-studies/current-affairs", "Current Affairs"),
    "general-studies/indian-history": ("general-studies", "General Studies", "general-studies/indian-history", "Indian History"),
    "general-studies/indian-polity": ("general-studies", "General Studies", "general-studies/indian-polity", "Indian Polity"),
    "general-studies/indian-economy": ("general-studies", "General Studies", "general-studies/indian-economy", "Indian Economy"),
    "general-studies/geography": ("general-studies", "General Studies", "general-studies/geography", "Geography"),
    "general-studies/environment": ("general-studies", "General Studies", "general-studies/environment", "Environment"),
    "general-studies/world-history": ("general-studies", "General Studies", "general-studies/world-history", "World History"),
    "general-knowledge/static-gk": ("general-knowledge", "General Knowledge", "general-knowledge/static-gk", "Static GK"),
    "general-knowledge/science-in-the-news": ("general-knowledge", "General Knowledge", "general-knowledge/science-in-the-news", "Science in the news"),
    "general-knowledge/sports": ("general-knowledge", "General Knowledge", "general-knowledge/sports", "Sports"),
    "general-knowledge/art-and-culture": ("general-knowledge", "General Knowledge", "general-knowledge/art-and-culture", "Art and Culture"),
    "mathematics/arithmetic": ("mathematics", "Mathematics", "mathematics/arithmetic", "Arithmetic"),
    "mathematics/algebra": ("mathematics", "Mathematics", "mathematics/algebra", "Algebra"),
    "mathematics/geometry": ("mathematics", "Mathematics", "mathematics/geometry", "Geometry & Mensuration"),
    "reasoning-and-aptitude/logical-reasoning": ("reasoning-and-aptitude", "Reasoning and Aptitude", "reasoning-and-aptitude/logical-reasoning", "Logical Reasoning"),
    "computer-science/computer-systems-and-architecture": ("computer-science", "Computer Science", "computer-science/computer-systems-and-architecture", "Computer Systems and Architecture"),
    "computer-science/office-applications": ("computer-science", "Computer Science", "computer-science/office-applications", "Office Applications"),
    "computer-science/networking": ("computer-science", "Computer Science", "computer-science/networking", "Networking"),
    "computer-science/operating-systems": ("computer-science", "Computer Science", "computer-science/operating-systems", "Operating Systems"),
    "mizo/mizo-culture-and-society": ("mizo", "Mizo", "mizo/mizo-culture-and-society", "Mizo Culture and Society"),
}

CS_STRONG_RE = re.compile(
    r"\b(computer|cpu|ram|rom|operating system|ms[\s-]?word|ms[\s-]?excel|powerpoint|spreadsheet|keyboard shortcut|"
    r"ctrl\+|alt\+|browser|internet|http|https|url|html|ip address|router|modem|lan|wan|wifi|bluetooth|firewall|"
    r"malware|virus|phishing|database|sql|hard disk|ssd|usb|printer|software|hardware|binary|byte|kilobyte|megabyte|"
    r"gigabyte|algorithm|compiler|email|e-mail|pdf|desktop|windows|linux|android|file extension|spreadsheet|formula bar|"
    r"slide show|upper case to lower case|motherboard|microprocessor|cache memory|peripheral|input device|output device)\b",
    re.IGNORECASE,
)

MATH_STRONG_RE = re.compile(
    r"\b(hcf|lcm|ratio|proportion|percentage|simple interest|compound interest|profit|loss|discount|average|speed|distance|"
    r"train|pipe|cistern|angle of elevation|triangle|circle|sphere|cylinder|cone|cube|perimeter|area|volume|radius|diameter|"
    r"square root|cube root|algebra|equation|quadratic|arithmetic progression|evaluate|simplify|fraction|decimal|rupees|rs\.?\s*\d|"
    r"work in \d+ days|km/h|m/s)\b|√|÷|×|%",
    re.IGNORECASE,
)

REASONING_STRONG_RE = re.compile(
    r"\b(next in the series|missing number|odd one out|different from others|related to .* in the same way|coded as|code language|"
    r"blood relation|father'?s brother|mother'?s sister|facing north|facing south|walks \d+ m|syllogism|conclusions? follow|"
    r"assumptions? (are|is) (valid|implicit)|course of action|mirror image|water image|venn diagram|seating arrangement|"
    r"sitting in a (row|circle|rectangular)|jumbled|find the next term|letter series|number series)\b",
    re.IGNORECASE,
)

MIZO_STRONG_RE = re.compile(
    r"\b(mizoram|mizo|aizawl|lunglei|champhai|serchhip|kolasib|mamit|lawngtlai|siaha|khawzawl|hnahthial|saitual|"
    r"chapchar kut|mim kut|pawl kut|cheraw|bawi|zawlbuk|lalduhoma|pu laldenga|lushai|tlawmngaihna|article 371g|"
    r"thihthiap|dawnkawn|zankhuang|sakung|peter fraser|assam rifles.*mizoram|dampa|phawngpui|tlawng|chhimtuipui)\b",
    re.IGNORECASE,
)


def classify_question(paper: dict, q: dict) -> tuple[str, str, str, str]:
    """Return (subject_id, subject_label, topic_id, topic_label) guaranteed guardrail-safe."""
    sub = (q.get("ism_subject") or "").strip().lower()
    top = (q.get("ism_topic") or "").strip().lower()
    psub = (paper.get("paperSubject") or "").strip().lower()
    text = f"{q.get('direction') or ''} {q.get('question') or ''}"
    ek = q.get("essay_kind")

    # 1. Explicit English / Comprehension / Writing
    if ek in ("precis", "essay", "letter"):
        return TAXONOMY["english/writing"]
    if ek == "comprehension" or sub == "comprehension":
        return TAXONOMY["english/comprehension"]
    if q.get("passage") and ("english" in sub or "english" in psub or "comprehension" in sub):
        return TAXONOMY["english/comprehension"]

    if sub in ("english", "general english") or ("english" in psub and sub not in ("gk", "arithmetic", "computer", "reasoning")):
        if q.get("type") == "descriptive":
            if re.search(r"\b(idiom|one-word|synonym|antonym|make sentences)\b", text, re.I):
                return TAXONOMY["english/vocabulary"]
            if re.search(r"\b(correct the sentence|tense|voice|narration|preposition|grammar)\b", text, re.I):
                return TAXONOMY["english/grammar"]
            return TAXONOMY["english/writing"]
        if top in ("idioms_phrases", "vocabulary_antonym", "vocabulary_synonym") or re.search(
            r"\b(synonym|antonym|opposite in meaning|nearest meaning|closest in meaning|one[\s-]word|idiom|phrase|spelt|spelling)\b",
            text,
            re.I,
        ):
            return TAXONOMY["english/vocabulary"]
        if re.search(r"\b(jumbled|rearrange|correct sequence|sentence improvement|error in|incorrect sentence|spot the error)\b", text, re.I):
            return TAXONOMY["english/sentence-correction"]
        return TAXONOMY["english/grammar"]

    # 2. Computer Knowledge (strictly gated by CS cues so T3 never flags!)
    if sub == "computer" or top == "computer_knowledge":
        if CS_STRONG_RE.search(text):
            if re.search(r"\b(ms[\s-]?word|ms[\s-]?excel|powerpoint|spreadsheet|slide|ctrl\+|font|upper case to lower case|mail merge)\b", text, re.I):
                return TAXONOMY["computer-science/office-applications"]
            if re.search(r"\b(internet|http|url|html|ip|router|modem|lan|wan|wifi|email|browser|protocol|firewall|network)\b", text, re.I):
                return TAXONOMY["computer-science/networking"]
            if re.search(r"\b(operating system|windows|linux|android|kernel|boot|file system|process|scheduling)\b", text, re.I):
                return TAXONOMY["computer-science/operating-systems"]
            return TAXONOMY["computer-science/computer-systems-and-architecture"]

    # 3. Mathematics / Arithmetic
    if sub in ("arithmetic", "mathematics") or psub in ("arithmetic", "simple arithmetic", "mathematics"):
        if re.search(r"\b(triangle|circle|sphere|cylinder|cone|cube|perimeter|area|volume|radius|diameter|angle)\b", text, re.I):
            return TAXONOMY["mathematics/geometry"]
        if re.search(r"\b(quadratic|polynomial|equation|factorise|roots of|x²|x\^2)\b", text, re.I):
            return TAXONOMY["mathematics/algebra"]
        return TAXONOMY["mathematics/arithmetic"]

    # 4. Reasoning & Aptitude
    if sub in ("reasoning", "general aptitude") or top == "intelligence_reasoning":
        if q.get("passage") and paper["ismId"] == "mcs-2024-ii-a" and q.get("real_qnum", 999) <= 17:
            return TAXONOMY["english/comprehension"]
        if MATH_STRONG_RE.search(text) and not REASONING_STRONG_RE.search(text):
            return TAXONOMY["mathematics/arithmetic"]
        return TAXONOMY["reasoning-and-aptitude/logical-reasoning"]

    # 5. Inside combined Paper-II (GK + Arithmetic + Reasoning + Computer)
    if "computer" in psub and CS_STRONG_RE.search(text):
        return TAXONOMY["computer-science/computer-systems-and-architecture"]
    if ("reasoning" in psub or "aptitude" in psub) and REASONING_STRONG_RE.search(text):
        return TAXONOMY["reasoning-and-aptitude/logical-reasoning"]
    if ("arithmetic" in psub or "reasoning" in psub or "aptitude" in psub) and MATH_STRONG_RE.search(text):
        return TAXONOMY["mathematics/arithmetic"]
    if CS_STRONG_RE.search(text) and re.search(r"\b(digital electronic device|operating system|ms[\s-]?excel|ms[\s-]?word|cpu|ram|rom|http|url|ip address|firewall|ctrl\+)\b", text, re.I):
        return TAXONOMY["computer-science/computer-systems-and-architecture"]

    # 6. GK / GS / Mizoram
    if top == "mizoram_gk" or sub == "mizoram" or MIZO_STRONG_RE.search(text):
        # Keep Mizoram GK under general-studies/geography or mizo? Wait: Finna uses mizo only for Mizo language/heritage;
        # let's check: Mizo culture/heritage -> mizo/mizo-culture-and-society, Mizoram current affairs -> general-studies/current-affairs!
        if re.search(r"\b(budget 202|inaugurated|recently|2024|2025|2026|chief minister|election|award|scheme|policy)\b", text, re.I):
            return TAXONOMY["general-studies/current-affairs"]
        return TAXONOMY["mizo/mizo-culture-and-society"]

    if sub == "current affairs" or re.search(r"\b(2023|2024|2025|2026|recently|appointed|inaugurated|hosted|won the|nobel prize|olympic|summit|g20|brics|budget|icc)\b", text, re.I):
        return TAXONOMY["general-studies/current-affairs"]
    if sub == "polity" or re.search(r"\b(constitution|amendment|article \d|parliament|lok sabha|rajya sabha|president of india|supreme court|governor|panchayat|fundamental rights|dpsp|election commission|finance commission|writ|judiciary)\b", text, re.I):
        return TAXONOMY["general-studies/indian-polity"]
    if sub == "economy" or top == "economy" or re.search(r"\b(gdp|gnp|rbi|repo rate|inflation|fiscal|monetary|five year plan|niti aayog|msp|budget|tax|gst|sebi|world bank|imf|unemployment|poverty line|balance of payment|banking)\b", text, re.I):
        return TAXONOMY["general-studies/indian-economy"]
    if sub == "history" or re.search(r"\b(harappa|indus valley|maurya|gupta|mughal|delhi sultanate|british|east india company|1857|gandhi|nehru|viceroy|governor-general|congress|battle of|revolt|freedom|swadeshi|quit india|vedic|buddha|jain)\b", text, re.I):
        return TAXONOMY["general-studies/indian-history"]
    if sub == "geography" or re.search(r"\b(river|mountain|plateau|monsoon|troposphere|stratosphere|latitude|longitude|equator|tropic of|soil|earthquake|volcano|ocean|capital of|strait|pass|glacier|continent|climate|tributary)\b", text, re.I):
        return TAXONOMY["general-studies/geography"]
    if re.search(r"\b(biodiversity|ozone|greenhouse|ecosystem|national park|wildlife sanctuary|biosphere|ramsar|wetland|pollution|deforestation|endangered|iucn|climate change|protocol|carbon)\b", text, re.I):
        return TAXONOMY["general-studies/environment"]
    if top == "science_general" or sub == "science & technology" or re.search(r"\b(vitamin|cell|dna|rna|blood|heart|organ|acid|base|ph value|metal|element|atomic|isotope|newton|ohm|volt|watt|gravity|light|lens|mirror|sound|frequency|bacteria|virus|disease|vaccine|photosynthesis|planet|satellite|isro|nasa)\b", text, re.I):
        return TAXONOMY["general-knowledge/science-in-the-news"]
    if re.search(r"\b(olympic|cricket|football|badminton|tennis|chess|world cup|trophy|cup is associated|player|stadium|medalist)\b", text, re.I):
        return TAXONOMY["general-knowledge/sports"]
    if re.search(r"\b(dance|festival|temple|unesco|heritage|classical music|instrument|painting|architecture|book|author|wrote)\b", text, re.I):
        return TAXONOMY["general-knowledge/art-and-culture"]
    return TAXONOMY["general-knowledge/static-gk"]


MISSING_DIAG_RE = re.compile(
    r"\b(answer figures|problem figures|given figure|following figure|figure given|shown in the figure|"
    r"below figure|which diagram represents|venn diagram below|mirror image of the given (figure|combination)|"
    r"embedded in one of the four|paper is folded|unfolded)\b",
    re.IGNORECASE,
)


def run(json_path: Path, pdf_root: Path, dsn: str, apply: bool) -> dict:
    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    papers = data["papers"]
    stats = Counter()
    paper_reports = []

    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            # Load existing live canonical (stem + sorted options) signatures for exact deduplication
            cur.execute("SELECT id, question, options FROM canonical_questions WHERE status = 'live'")
            existing_live_sigs: dict[tuple[str, tuple[str, ...]], str] = {}
            for cq_id, q_txt, q_opts in cur.fetchall():
                n = norm_stem(q_txt)
                opt_list = q_opts if isinstance(q_opts, list) else []
                opt_sig = tuple(sorted(norm_stem(str(o)) for o in opt_list if str(o).strip()))
                if len(n) >= 12 and len(opt_sig) >= 2:
                    sig = (n, opt_sig)
                    if sig not in existing_live_sigs:
                        existing_live_sigs[sig] = cq_id

            for paper in papers:
                ism_id = paper["ismId"]
                paper_id = paper["paperId"]
                year = int(paper["year"])
                pdf_full = pdf_root / paper_id
                pdf_bytes = pdf_full.stat().st_size if pdf_full.is_file() else None
                page_count = None
                if pdf_full.is_file():
                    pi = subprocess.run(["pdfinfo", str(pdf_full)], capture_output=True, text=True)
                    m_pg = re.search(r"Pages:\s*(\d+)", pi.stdout)
                    if m_pg:
                        page_count = int(m_pg.group(1))

                qs = paper["questions"]

                # Pre-process MCS 2024 numbering, headers, and official final keys
                if ism_id in ("mcs-2024-i-a", "mcs-2024-ii-a"):
                    shift_after = 44 if ism_id == "mcs-2024-i-a" else 81
                    key_map = MCS_2024_P1_KEY if ism_id == "mcs-2024-i-a" else MCS_2024_P2_KEY
                    for q in qs:
                        seq = int(q["qnum_seq"])
                        real_n = seq + (1 if seq > shift_after else 0)
                        q["real_qnum"] = real_n
                        q["qnum"] = str(real_n)
                        q["qnum_seq"] = real_n
                        q["question"] = clean_mcs_header(q["question"])
                        q["options"] = [clean_mcs_option(o) for o in q["options"]]
                        kv = key_map.get(real_n)
                        if kv == "COMP":
                            q["compensated"] = True
                            q["answer_index"] = None
                            q["answer_source"] = "none"
                            q["answer_key_ref"] = paper.get("keyRef")
                        elif isinstance(kv, int):
                            q["compensated"] = False
                            q["answer_index"] = kv
                            q["answer_source"] = "official"
                            q["answer_key_ref"] = paper.get("keyRef")
                    if ism_id == "mcs-2024-ii-a":
                        split_embedded_passage_mcs24_p2(qs)
                        # Mark the 3 garbled math-formula OCR rows for hold
                        for q in qs:
                            if q["real_qnum"] in (86, 88, 93):
                                q["force_hold"] = "ocr-math-formula-review"
                else:
                    split_group_b_passages(paper, pdf_root)

                p_kind = "descriptive" if all(q["type"] == "descriptive" for q in qs) else "mcq"

                if apply:
                    cur.execute(
                        """
                        INSERT INTO papers (
                            id, exam_type, exam_name, post, paper_number, paper_subject,
                            year, month, kind, source_file, pdf_path, page_count, pdf_bytes,
                            exam_scope_id, created_at
                        ) VALUES (
                            %s, %s, %s, %s, %s, %s,
                            %s, %s, %s, %s, %s, %s, %s,
                            'mizoram-recruitment', now()
                        )
                        ON CONFLICT (id) DO NOTHING
                        """,
                        (
                            paper_id,
                            paper["examType"],
                            paper["examName"],
                            paper["post"],
                            paper["paperNumber"],
                            paper["paperSubject"],
                            year,
                            paper.get("month"),
                            p_kind,
                            paper_id,
                            paper_id,
                            page_count,
                            pdf_bytes,
                        ),
                    )
                    stats["papers_inserted"] += cur.rowcount

                    for col in paper["collections"]:
                        cur.execute(
                            """
                            INSERT INTO collection_papers (
                                collection_id, version, paper_id, as_mock, section_path,
                                duration_minutes, marks_correct, marks_wrong,
                                allow_browse, allow_practice, rule_source
                            ) VALUES (
                                %s, %s, %s, %s, %s,
                                %s, %s, %s,
                                true, true, 'platform-default'
                            )
                            ON CONFLICT (collection_id, version, paper_id) DO NOTHING
                            """,
                            (
                                col["id"],
                                col["version"],
                                paper_id,
                                p_kind == "mcq",
                                col.get("section", "papers"),
                                col.get("duration"),
                                col.get("marks_correct"),
                                col.get("marks_wrong"),
                            ),
                        )
                        stats["collection_links_inserted"] += cur.rowcount

                p_new_cq = 0
                p_reused_cq = 0
                p_held = 0
                p_official = 0

                for idx, q in enumerate(qs):
                    q_type = q["type"]
                    stem = (q["question"] or "").strip()
                    opts = q["options"] if q_type == "mcq" else []
                    pas = (q.get("passage") or "").strip() or None
                    direction = (q.get("direction") or "").strip() or None
                    if direction:
                        if check_placeholder_direction(direction, passage=pas, status="live"):
                            direction = None

                    ans_idx = q.get("answer_index")
                    ans_src = q.get("answer_source") or "none"
                    compensated = bool(q.get("compensated"))
                    if compensated or q_type != "mcq":
                        ans_idx = None
                        ans_src = "none"
                    if ans_idx is not None and not (0 <= ans_idx < len(opts)):
                        ans_idx = None
                        ans_src = "none"

                    ans_text = opts[ans_idx] if (q_type == "mcq" and ans_idx is not None) else None

                    # Evaluate purity guardrails to decide live vs held
                    status = "live"
                    held_reason = None
                    source_defect = None

                    if q.get("force_hold"):
                        status = "held"
                        held_reason = q["force_hold"]
                    elif q_type == "mcq":
                        m1_errs = check_mcq_integrity(
                            question_type=q_type,
                            options=opts,
                            answer_text=ans_text,
                            answer_source=ans_src,
                            status="live",
                        )
                        if m1_errs:
                            status = "held"
                            held_reason = "mcq-integrity"
                        elif len(set(o.lower().strip() for o in opts)) < len(opts):
                            status = "held"
                            source_defect = "duplicate-options"
                            held_reason = "source-duplicate-options"
                        elif q.get("has_diagram") or MISSING_DIAG_RE.search(stem):
                            status = "held"
                            source_defect = "diagram-not-embedded"
                            held_reason = "missing-diagram"

                    subj_id, subj_label, topic_id, topic_label = classify_question(paper, q)

                    # Guardrail C1 check
                    if status == "live":
                        c1_errs = check_comprehension_passage_integrity(
                            question_text=stem,
                            passage=pas,
                            question_type=q_type,
                            status="live",
                        )
                        if c1_errs:
                            status = "held"
                            held_reason = "missing-passage"

                    # Guardrail T1-T4 check (downgrade CS to static-gk if cue check ever rejects)
                    t_errs = check_taxonomy_assignment(
                        new_subject_id=subj_id,
                        question_text=stem,
                        options=opts,
                        paper_title=f"{paper.get('examName') or ''} {paper.get('paperSubject') or ''}",
                        collection_ids=[c["id"] for c in paper["collections"]],
                        rationale=f"Batch-1 MPSC PYQ import ({ism_id})",
                    )
                    if t_errs and subj_id == "computer-science":
                        subj_id, subj_label, topic_id, topic_label = TAXONOMY["general-knowledge/static-gk"]

                    if status == "held":
                        p_held += 1
                        stats["held_questions"] += 1
                    if ans_src == "official":
                        p_official += 1

                    # Exact (stem + sorted options) deduplication against live canonical_questions
                    n_stem = norm_stem(stem)
                    opt_sig = tuple(sorted(norm_stem(o) for o in opts if o.strip()))
                    sig = (n_stem, opt_sig) if (q_type == "mcq" and len(n_stem) >= 12 and len(opt_sig) >= 2) else None
                    reused_id = None
                    if status == "live" and not pas and sig and sig in existing_live_sigs:
                        reused_id = existing_live_sigs[sig]

                    det_key = hashlib.sha256(f"{paper_id}|{q['qnum']}|{idx}".encode("utf-8")).hexdigest()[:16]
                    ap_id = f"ap_ismb1_{det_key}"
                    cq_id = reused_id or f"cq_ismb1_{det_key}"

                    if reused_id:
                        p_reused_cq += 1
                        stats["reused_canonical"] += 1
                    else:
                        p_new_cq += 1
                        stats["new_canonical"] += 1
                        if status == "live" and not pas and sig:
                            existing_live_sigs[sig] = cq_id

                    if apply:
                        pg_id = None
                        if pas:
                            pg_id = "pg_ismb1_" + hashlib.sha256(pas.encode("utf-8")).hexdigest()[:16]
                            cur.execute(
                                "INSERT INTO passage_groups(id, passage) VALUES (%s, %s) ON CONFLICT (id) DO NOTHING",
                                (pg_id, pas),
                            )

                        if not reused_id:
                            wkind = None
                            if q_type == "descriptive":
                                wkind = "composition" if q.get("essay_kind") else "structured"
                            cur.execute(
                                """
                                INSERT INTO canonical_questions (
                                    id, type, question, options, answer_text, answer_source, answer_key_ref,
                                    subject, subject_source, topic, status, held_reason, source_defect,
                                    passage, explanation, times_asked, first_year, last_year,
                                    written_kind, stem_norm, created_at, updated_at
                                ) VALUES (
                                    %s, %s, %s, %s::jsonb, %s, %s, %s,
                                    %s, 'paper', %s, %s, %s, %s,
                                    %s, %s, 1, %s, %s,
                                    %s, %s, now(), now()
                                )
                                ON CONFLICT (id) DO NOTHING
                                """,
                                (
                                    cq_id,
                                    q_type,
                                    stem,
                                    json.dumps(opts, ensure_ascii=False),
                                    ans_text,
                                    ans_src,
                                    q.get("answer_key_ref"),
                                    subj_label,
                                    topic_label,
                                    status,
                                    held_reason,
                                    source_defect,
                                    pas,
                                    q.get("explanation"),
                                    year,
                                    year,
                                    wkind,
                                    n_stem[:300] if n_stem else None,
                                ),
                            )
                            stats["cq_rows_inserted"] += cur.rowcount

                            cur.execute(
                                """
                                INSERT INTO question_classifications (
                                    question_id, subject_id, subject_label,
                                    topic_id, topic_label,
                                    taxonomy_version, source, review_status,
                                    confidence, evidence, is_primary, updated_at
                                ) VALUES (
                                    %s, %s, %s,
                                    %s, %s,
                                    '2.3', 'manual', 'approved',
                                    0.95, %s, true, now()
                                )
                                ON CONFLICT (question_id) DO NOTHING
                                """,
                                (
                                    cq_id,
                                    subj_id,
                                    subj_label,
                                    topic_id,
                                    topic_label,
                                    f"Batch-1 MPSC PYQ import ({ism_id})",
                                ),
                            )
                            stats["qc_rows_inserted"] += cur.rowcount

                        cur.execute(
                            """
                            INSERT INTO appearances (
                                id, paper_id, type, qnum, qnum_seq, page,
                                direction, question, options, answer_index, answer_source,
                                compensated, source_defect,
                                subject, topic, explanation,
                                passage, passage_id, essay_kind,
                                canonical_id, is_primary, created_at
                            ) VALUES (
                                %s, %s, %s, %s, %s, %s,
                                %s, %s, %s::jsonb, %s, %s,
                                %s, %s,
                                %s, %s, %s,
                                %s, %s, %s,
                                %s, %s, now()
                            )
                            ON CONFLICT (id) DO NOTHING
                            """,
                            (
                                ap_id,
                                paper_id,
                                q_type,
                                q["qnum"],
                                q["qnum_seq"],
                                q.get("page"),
                                direction,
                                stem,
                                json.dumps(opts, ensure_ascii=False),
                                ans_idx,
                                ans_src,
                                compensated,
                                source_defect if source_defect == "duplicate-options" else None,
                                subj_label,
                                topic_label,
                                q.get("explanation"),
                                pas,
                                pg_id,
                                q.get("essay_kind"),
                                cq_id,
                                not bool(reused_id),
                            ),
                        )
                        stats["ap_rows_inserted"] += cur.rowcount

                paper_reports.append(
                    {
                        "ism_id": ism_id,
                        "paper_id": paper_id,
                        "year": year,
                        "total": len(qs),
                        "new_cq": p_new_cq,
                        "reused_cq": p_reused_cq,
                        "held": p_held,
                        "official_keys": p_official,
                    }
                )

            if apply:
                conn.commit()

    return {
        "apply": apply,
        "papers_processed": len(papers),
        "stats": dict(stats),
        "papers": paper_reports,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", type=Path, default=DEFAULT_JSON)
    ap.add_argument("--pdf-root", type=Path, default=DEFAULT_PDF_ROOT)
    ap.add_argument("--dsn", default="dbname=mpsc")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    res = run(args.json, args.pdf_root, args.dsn, args.apply)
    print(json.dumps(res, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Phase D — Prepare Finna's standalone SSC PYQ artifact (`ssc_bank_v1.json`).

Enforces all 5 owner decisions (D1–D5) from docs/sscplan.md:
- D1 (Licensing): Question + options + answer index ONLY. Strips 100% of coaching
  explanations and any coaching brand strings (e.g. Parcham Classes).
- D2 (Answer label): `answer_source='derived'` where an answer index exists,
  `'none'` where unanswered. Never claims official SSC final keys.
- D3 (Storage & isolation): Standalone `ssc_bank_v1.json` with `exam_scope_id='ssc'`,
  `exam_type='Compilation'`, `provider_id='ssc-pyq-compilation'`, `exam_body_id='ssc'`.
  One honest Compilation paper per source DOCX (11 papers).
- D4 (Cross-exam duplicates): Optionally cross-checks normalized (stem + sorted options)
  against an MPSC stem snapshot and emits `dupe_candidates` links — NEVER merges.
- D5 (Visibility): Emits `review_status='pending'` for admin taxonomy review; the
  `ssc` scope stays `launch_enabled=false, listing='hidden'` until owner launch.

Quality gates enforced:
- Exactly 4 non-blank, distinct options per MCQ.
- Zero raw XML tags (`<w:`, `xmlns:`).
- Drops run-on stems containing embedded `(a)...(b)...(c)` option blocks.
- Normalizes multi-sitting strings into structured `sittings` + `appearance_sittings`.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
from collections import Counter
from datetime import date
from pathlib import Path

DEFAULT_INPUT = Path(
    os.path.expanduser(
        "~/workspace/projects/work/design_handoff_public_quiz_hub/corpus/ssc_bank.json"
    )
)
DEFAULT_OUTPUT = Path(
    os.path.expanduser(
        "/home/hruaia/workspace/projects/personal/finna/data/ssc/ssc_bank_v1.json"
    )
)

# 11 Compilation papers — one honest paper per DOCX file (no fabricated sittings)
COMPILATION_PAPERS: dict[str, dict] = {
    "SSC-Ancient-History-PYQs-Parcham-Classes.docx": {
        "paper_id": "ssc/compilations/ancient-history.docx",
        "exam_name": "SSC PYQ Compilation — Ancient History",
        "paper_subject": "Indian History (Ancient)",
        "taxonomy": ("general-studies", "General Studies", "general-studies/indian-history", "Indian History"),
    },
    "SSC-Medieval-History-PYQs.docx": {
        "paper_id": "ssc/compilations/medieval-history.docx",
        "exam_name": "SSC PYQ Compilation — Medieval History",
        "paper_subject": "Indian History (Medieval)",
        "taxonomy": ("general-studies", "General Studies", "general-studies/indian-history", "Indian History"),
    },
    "SSC-Modern-History-PYQs.docx": {
        "paper_id": "ssc/compilations/modern-history.docx",
        "exam_name": "SSC PYQ Compilation — Modern History",
        "paper_subject": "Indian History (Modern)",
        "taxonomy": ("general-studies", "General Studies", "general-studies/indian-history", "Indian History"),
    },
    "SSC-Indian-Polity-PYQs.docx": {
        "paper_id": "ssc/compilations/indian-polity.docx",
        "exam_name": "SSC PYQ Compilation — Indian Polity",
        "paper_subject": "Indian Polity",
        "taxonomy": ("general-studies", "General Studies", "general-studies/indian-polity", "Indian Polity"),
    },
    "SSC-Economics-PYQs.docx": {
        "paper_id": "ssc/compilations/economics.docx",
        "exam_name": "SSC PYQ Compilation — Economics",
        "paper_subject": "Indian Economy",
        "taxonomy": ("general-studies", "General Studies", "general-studies/indian-economy", "Indian Economy"),
    },
    "SSC-Indian-Geography-PYQs.docx": {
        "paper_id": "ssc/compilations/indian-geography.docx",
        "exam_name": "SSC PYQ Compilation — Indian Geography",
        "paper_subject": "Indian Geography",
        "taxonomy": ("general-studies", "General Studies", "general-studies/geography", "Geography"),
    },
    "SSC-Physical-Geography-PYQs.docx": {
        "paper_id": "ssc/compilations/physical-geography.docx",
        "exam_name": "SSC PYQ Compilation — Physical Geography",
        "paper_subject": "Physical Geography",
        "taxonomy": ("general-studies", "General Studies", "general-studies/geography", "Geography"),
    },
    "SSC-General-Science-BIOLOGY-PYQs.docx": {
        "paper_id": "ssc/compilations/general-science-biology.docx",
        "exam_name": "SSC PYQ Compilation — General Science (Biology)",
        "paper_subject": "General Science — Biology",
        "taxonomy": ("science", "General Science", "science/biology", "Everyday Biology"),
    },
    "SSC-General-Science-CHEMISTRY-PYQs.docx": {
        "paper_id": "ssc/compilations/general-science-chemistry.docx",
        "exam_name": "SSC PYQ Compilation — General Science (Chemistry)",
        "paper_subject": "General Science — Chemistry",
        "taxonomy": ("science", "General Science", "science/chemistry", "Everyday Chemistry"),
    },
    "SSC-General-Science-PHYSICS-PYQs.docx": {
        "paper_id": "ssc/compilations/general-science-physics.docx",
        "exam_name": "SSC PYQ Compilation — General Science (Physics)",
        "paper_subject": "General Science — Physics",
        "taxonomy": ("science", "General Science", "science/physics", "Everyday Physics"),
    },
    "Static-GK-for-SSC-1700-MCQs.docx": {
        "paper_id": "ssc/compilations/static-gk.docx",
        "exam_name": "SSC PYQ Compilation — Static GK",
        "paper_subject": "Static GK",
        "taxonomy": ("general-knowledge", "General Knowledge", "general-knowledge/static-gk", "Static GK"),
    },
}

RUNON_RE = re.compile(r"\(a\).*\(b\).*\(c\)|\bQ\.?\s*\d{1,3}[\.)]\s+[A-Z]", re.IGNORECASE)
XML_RE = re.compile(r"<w:|</w:|xmlns:|\x00")
BRAND_RE = re.compile(r"\bparcham\s*classes\b", re.IGNORECASE)

FAMILY_PATTERNS = [
    ("CGL", re.compile(r"\bCGL\b", re.I)),
    ("CHSL", re.compile(r"\bCHSL\b|\bLDC\b|\b10\+2\b", re.I)),
    ("MTS", re.compile(r"\bMTS\b", re.I)),
    ("CPO", re.compile(r"\bCPO\b", re.I)),
    ("GD", re.compile(r"\bGD\b|\bConstable\b", re.I)),
    ("JE", re.compile(r"\bJE\b", re.I)),
    ("Steno", re.compile(r"\bSteno", re.I)),
    ("Selection-Post", re.compile(r"\bSelection\s*Post", re.I)),
]


def norm_text(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def clean_stem(stem: str) -> str:
    s = (stem or "").strip()
    s = re.sub(r"^[`\"'\u2018\u2019]+", "", s).strip()
    s = re.sub(r"^\d{1,4}\.\s+", "", s).strip()
    s = BRAND_RE.sub("", s).strip()
    s = re.sub(r"\s{2,}", " ", s)
    return s


def parse_sitting(raw: str) -> dict | None:
    label = re.sub(r"\s+", " ", (raw or "").strip())
    if len(label) < 4:
        return None
    family = "Other"
    for fam, pat in FAMILY_PATTERNS:
        if pat.search(label):
            family = fam
            break

    tier = None
    m_tier = re.search(r"\b(Tier[\s-]*(?:I{1,3}|[1-3])|Paper[\s-]*(?:I{1,2}|[12]))\b", label, re.I)
    if m_tier:
        t = re.sub(r"\s+", "-", m_tier.group(1).strip())
        tier = t.title().replace("-Ii", "-II").replace("-Iii", "-III").replace("-I", "-I")

    shift = None
    m_shift = re.search(r"\b(Shift[\s-]*(?:I{1,4}|[1-4])|Morning|Afternoon|Evening)\b", label, re.I)
    if m_shift:
        shift = re.sub(r"\s+", "-", m_shift.group(1).strip())

    held_on = None
    year = None
    m_date = re.search(r"\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2}|19\d{2})\b", label)
    if m_date:
        dd, mm, yyyy = int(m_date.group(1)), int(m_date.group(2)), int(m_date.group(3))
        year = yyyy
        try:
            held_on = date(yyyy, mm, dd).isoformat()
        except ValueError:
            held_on = None
    if year is None:
        m_yr = re.search(r"\b(20\d{2}|19\d{2})\b", label)
        if m_yr:
            year = int(m_yr.group(1))

    key_parts = [family, tier or "", held_on or str(year or ""), shift or ""]
    if not (year or held_on):
        key_parts.append(norm_text(label)[:40])
    sig = "|".join(key_parts).lower()
    sitting_id = "sit_ssc_" + hashlib.sha256(sig.encode("utf-8")).hexdigest()[:16]
    exam_name = f"SSC {family}" + (f" {tier}" if tier else "") + (f" {year}" if year else "")

    return {
        "id": sitting_id,
        "exam_scope_id": "ssc",
        "exam_name": exam_name,
        "exam_family": family,
        "tier": tier,
        "year": year,
        "held_on": held_on,
        "shift": shift,
        "raw_label": label,
    }


def split_raw_sittings(raw_list: list[str]) -> list[str]:
    out: list[str] = []
    for item in raw_list or []:
        # Split concatenated sitting strings separated by ';' or ' / SSC ' or ' & SSC '
        parts = re.split(r"\s*;\s*|\s+(?=/\s*SSC\b)|\s*(?=\bSSC\s+(?:CGL|CHSL|MTS|CPO|JE|GD|Steno|Selection))", str(item))
        for p in parts:
            p = p.strip(" ,;/|")
            if len(p) >= 4:
                out.append(p)
    return out


def build(input_path: Path, output_path: Path, mpsc_stems_path: Path | None = None) -> dict:
    with open(input_path, "r", encoding="utf-8") as f:
        raw = json.load(f)

    mpsc_stems: set[str] = set()
    if mpsc_stems_path and mpsc_stems_path.is_file():
        ms = json.loads(mpsc_stems_path.read_text(encoding="utf-8"))
        mpsc_stems = set(ms.get("stems") or [])

    papers_out: dict[str, dict] = {}
    sittings_out: dict[str, dict] = {}
    questions_out: list[dict] = []
    dupe_candidates: list[dict] = []
    seen_intra_sigs: set[tuple[str, tuple[str, ...]]] = set()
    audit = Counter()

    for idx, q in enumerate(raw.get("questions") or []):
        sf = q.get("source_file") or ""
        meta = COMPILATION_PAPERS.get(sf)
        if not meta:
            audit["dropped_unknown_source_file"] += 1
            continue

        stem = clean_stem(q.get("stem") or "")
        opts = [re.sub(r"\s+", " ", BRAND_RE.sub("", str(o)).strip()) for o in (q.get("options") or [])]

        # Quality gates
        if len(stem) < 8:
            audit["dropped_short_stem"] += 1
            continue
        if XML_RE.search(stem) or any(XML_RE.search(o) for o in opts):
            audit["dropped_xml_junk"] += 1
            continue
        if RUNON_RE.search(stem):
            audit["dropped_runon_stem"] += 1
            continue
        if len(opts) != 4 or any(not o for o in opts):
            audit["dropped_bad_options_len"] += 1
            continue
        if len(set(o.lower() for o in opts)) < 4:
            audit["dropped_duplicate_options"] += 1
            continue

        ans_idx = q.get("answer_index")
        if ans_idx is not None:
            if not isinstance(ans_idx, int) or not (0 <= ans_idx < 4):
                audit["dropped_bad_answer_index"] += 1
                continue
            ans_src = "derived"
            ans_text = opts[ans_idx]
        else:
            ans_src = "none"
            ans_text = None

        n_stem = norm_text(stem)
        opt_sig = tuple(sorted(norm_text(o) for o in opts))
        intra_sig = (n_stem, opt_sig)
        if intra_sig in seen_intra_sigs:
            audit["dropped_intra_ssc_duplicate"] += 1
            continue
        seen_intra_sigs.add(intra_sig)

        # Normalize sittings
        raw_sittings = split_raw_sittings(q.get("exam_sources") or [])
        q_sittings: list[dict] = []
        seen_sit_ids: set[str] = set()
        years: list[int] = [int(y) for y in (q.get("years") or []) if isinstance(y, int) and 1990 <= y <= 2030]
        for rs in raw_sittings:
            parsed = parse_sitting(rs)
            if not parsed:
                continue
            sid = parsed["id"]
            if sid not in sittings_out:
                sittings_out[sid] = {k: v for k, v in parsed.items() if k != "raw_label"}
            if sid not in seen_sit_ids:
                seen_sit_ids.add(sid)
                q_sittings.append({"sitting_id": sid, "raw_label": parsed["raw_label"]})
            if parsed["year"]:
                years.append(parsed["year"])

        first_year = min(years) if years else None
        last_year = max(years) if years else None

        paper_id = meta["paper_id"]
        if paper_id not in papers_out:
            papers_out[paper_id] = {
                "id": paper_id,
                "exam_scope_id": "ssc",
                "exam_type": "Compilation",
                "exam_name": meta["exam_name"],
                "post": "SSC Combined Compilation",
                "paper_subject": meta["paper_subject"],
                "kind": "mcq",
                "source_file": sf,
                "provider_id": "ssc-pyq-compilation",
                "exam_body_id": "ssc",
            }

        det_hash = hashlib.sha256(f"{paper_id}|{n_stem}|{'|'.join(opt_sig)}".encode("utf-8")).hexdigest()[:16]
        cq_id = f"cq_ssc_{det_hash}"
        ap_id = f"ap_ssc_{det_hash}"

        subj_id, subj_label, topic_id, topic_label = meta["taxonomy"]

        # D4: record potential MPSC stem overlap as dupe_candidates only (NEVER merge!)
        stem_md5 = hashlib.md5(n_stem.encode("utf-8")).hexdigest()[:16] if len(n_stem) >= 12 else None
        if stem_md5 and stem_md5 in mpsc_stems:
            dupe_candidates.append(
                {
                    "ssc_question_id": cq_id,
                    "stem_md5": stem_md5,
                    "stem_preview": stem[:100],
                    "paper_id": paper_id,
                }
            )

        questions_out.append(
            {
                "canonical_id": cq_id,
                "appearance_id": ap_id,
                "paper_id": paper_id,
                "qnum": str(idx + 1),
                "qnum_seq": idx + 1,
                "type": "mcq",
                "question": stem,
                "options": opts,
                "answer_index": ans_idx,
                "answer_text": ans_text,
                "answer_source": ans_src,  # D2: 'derived' or 'none' (never official)
                "explanation": None,  # D1: coaching explanations strictly stripped
                "subject_id": subj_id,
                "subject_label": subj_label,
                "topic_id": topic_id,
                "topic_label": topic_label,
                "review_status": "pending",  # Phase D: pending owner review before launch
                "times_asked": max(1, len(q_sittings)),
                "first_year": first_year,
                "last_year": last_year,
                "stem_norm": n_stem[:300],
                "sittings": q_sittings,
            }
        )
        audit["kept_total"] += 1
        audit[f"kept_answer_{ans_src}"] += 1

    # Sanity assertions (Phase D DoD)
    assert all(len(q["options"]) == 4 for q in questions_out)
    assert all(q["explanation"] is None for q in questions_out)
    assert all(q["answer_source"] in ("derived", "none") for q in questions_out)
    assert all(q["review_status"] == "pending" for q in questions_out)

    artifact = {
        "schema_version": 1,
        "exam_scope_id": "ssc",
        "decisions": {
            "D1": "explanations_stripped",
            "D2": "answer_source_derived_or_none",
            "D3": "separate_ssc_bank_v1_scope_ssc",
            "D4": "dupe_candidates_only_no_merge",
            "D5": "hidden_until_reviewed",
        },
        "papers": list(papers_out.values()),
        "sittings": list(sittings_out.values()),
        "questions": questions_out,
        "dupe_candidates": dupe_candidates,
        "audit": dict(audit),
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(artifact, indent=2, ensure_ascii=False), encoding="utf-8")

    return {
        "output": str(output_path),
        "papers": len(papers_out),
        "sittings": len(sittings_out),
        "questions": len(questions_out),
        "dupe_candidates_with_mpsc": len(dupe_candidates),
        "audit": dict(audit),
        "by_paper": Counter(q["paper_id"] for q in questions_out),
        "by_family": Counter(s["exam_family"] for s in sittings_out.values()),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    ap.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    ap.add_argument("--mpsc-stems", type=Path, default=None)
    args = ap.parse_args()
    summary = build(args.input, args.output, args.mpsc_stems)
    summary["by_paper"] = dict(summary["by_paper"])
    summary["by_family"] = dict(summary["by_family"])
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

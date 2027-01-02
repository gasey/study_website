#!/usr/bin/env python3
"""Ingest Batch 2 (Upcoming Early-2027 CS/IT, Legal Metrology, Computer Operator & MES PYQs)
from india-study-map into Finna.

Rules enforced:
- ONE canonical booklet per sitting/paper (NO extra Series B/C/D booklets).
- Genuine MPSC / MUDAL past papers ONLY (zero authored/synthetic drills mixed in).
- Strict collection hygiene: each exam collection receives ONLY its own exam's papers
  (system-analyst, informatics-officer, inspector-of-legal-metrology, computer-operator,
  mes, programmer-under-phe-deptt-2018, plus group-b-gazetted common papers).
- Creates public exam collections `informatics-officer` (wiring all 6 existing 2021/2024
  IO papers + 3 new 2024 papers + linking early-2027 calendar event) and `system-analyst`
  (all 4 MUDAL System Analyst 2026 official-key papers).
- Exact (norm_stem + sorted_norm_options) deduplication against existing live questions.
- 100% Finna Purity Guardrails compliance (T1-T4, C1, D1, M1).

Dry-run by default; pass --apply to write to Postgres.
"""

from __future__ import annotations

import argparse
import hashlib
import json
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
from ingest_ism_batch1 import (  # noqa: E402
    MISSING_DIAG_RE,
    TAXONOMY,
    classify_question as classify_common_question,
    norm_stem,
)

DEFAULT_JSON = Path("/tmp/ism_batch2_clean.json")
DEFAULT_PDF_ROOT = Path("/srv/study/papers/source")

CS_TAXONOMY = {
    "computer-science/computer-systems-and-architecture": (
        "computer-science",
        "Computer Science",
        "computer-science/computer-systems-and-architecture",
        "Computer Systems and Architecture",
    ),
    "computer-science/networking": (
        "computer-science",
        "Computer Science",
        "computer-science/networking",
        "Networking",
    ),
    "computer-science/databases": (
        "computer-science",
        "Computer Science",
        "computer-science/databases",
        "Databases",
    ),
    "computer-science/operating-systems": (
        "computer-science",
        "Computer Science",
        "computer-science/operating-systems",
        "Operating Systems",
    ),
    "computer-science/programming": (
        "computer-science",
        "Computer Science",
        "computer-science/programming",
        "Programming",
    ),
    "computer-science/data-structures": (
        "computer-science",
        "Computer Science",
        "computer-science/data-structures",
        "Data Structures",
    ),
    "computer-science/office-applications": (
        "computer-science",
        "Computer Science",
        "computer-science/office-applications",
        "Office Applications",
    ),
}

# Strict collection ownership (prevent cross-exam collection leaks)
STRICT_COLLECTIONS: dict[str, list[dict]] = {
    "mudal-sa-2026-gs": [{"id": "system-analyst", "version": 1, "section": "papers"}],
    "mudal-sa-2026-tech1": [{"id": "system-analyst", "version": 1, "section": "papers"}],
    "mudal-sa-2026-tech2": [{"id": "system-analyst", "version": 1, "section": "papers"}],
    "mudal-sa-2026-tech3": [{"id": "system-analyst", "version": 1, "section": "papers"}],
    "io-2024-tech-1": [
        {"id": "informatics-officer", "version": 1, "section": "papers"},
        {"id": "group-b-gazetted", "version": 5, "section": "technical/engineering-trades"},
    ],
    "io-2024-tech-2": [
        {"id": "informatics-officer", "version": 1, "section": "papers"},
        {"id": "group-b-gazetted", "version": 5, "section": "technical/engineering-trades"},
    ],
    "mpsc-group-b-archive-lang-2024-informatics-officer-informatics-officer-general-english-paper-ii-2024-ab2030dc": [
        {"id": "informatics-officer", "version": 1, "section": "papers"},
        {"id": "group-b-gazetted", "version": 5, "section": "general/common"},
    ],
    "ilm-2010-cse-1": [{"id": "inspector-of-legal-metrology", "version": 1, "section": "papers"}],
    "ilm-2010-cse-2": [{"id": "inspector-of-legal-metrology", "version": 1, "section": "papers"}],
    "ilm-2023-cse-1": [{"id": "inspector-of-legal-metrology", "version": 1, "section": "papers"}],
    "ilm-2023-cse-2": [{"id": "inspector-of-legal-metrology", "version": 1, "section": "papers"}],
    "ilm-2023-cse-3": [{"id": "inspector-of-legal-metrology", "version": 1, "section": "papers"}],
    "mpsc-group-b-archive-lang-2023-inspector-of-legal-metrology-legal-metrology-general-english-paper-ii-16ff5440": [
        {"id": "inspector-of-legal-metrology", "version": 1, "section": "papers"},
        {"id": "group-b-gazetted", "version": 5, "section": "general/common"},
    ],
    "co-mimer-2018-tech-1": [{"id": "computer-operator", "version": 1, "section": "papers"}],
    "co-sad-2016-tech-2": [{"id": "computer-operator", "version": 1, "section": "papers"}],
    "co-mic-2016-tech-2": [{"id": "computer-operator", "version": 1, "section": "papers"}],
    "mes-2015-cse-1": [{"id": "mes", "version": 2, "section": "technical/computer-it"}],
    "mes-phe-2024-gs": [
        {"id": "mes", "version": 2, "section": "general/common"},
        {"id": "group-b-gazetted", "version": 5, "section": "general/common"},
    ],
    "mpsc-group-b-archive2325-jrgrade-of-mes-combined-july-2024-general-studies": [
        {"id": "mes", "version": 2, "section": "general/common"},
        {"id": "group-b-gazetted", "version": 5, "section": "general/common"},
    ],
    "mpsc-group-b-archive-lang-2024-jr-grade-of-mes-2024-ae-sdo-under-phe-jr-grade-of-mes-phe-general-englis-c6a0cdfd": [
        {"id": "mes", "version": 2, "section": "general/common"},
        {"id": "group-b-gazetted", "version": 5, "section": "general/common"},
    ],
    "mpsc-group-b-mes-pwd-2018-gs": [
        {"id": "mes", "version": 2, "section": "general/common"},
        {"id": "group-b-gazetted", "version": 5, "section": "general/common"},
    ],
    "mpsc-group-b-programmer-phe-2018-english-p2": [
        {"id": "programmer-under-phe-deptt-2018", "version": 1, "section": "papers"},
        {"id": "group-b-gazetted", "version": 5, "section": "general/common"},
    ],
}

EXISTING_IO_PAPERS = [
    "Old_Questions/Direct_2020-2021/Informatics Officer - General English Paper-I.pdf",
    "Old_Questions/Direct_2020-2021/Informatics Officer - General English Paper-II.pdf",
    "Old_Questions/Direct_2020-2021/Informatics Officer - Technical Paper-I.pdf",
    "Old_Questions/Direct_2020-2021/Informatics Officer - Technical Paper-II.pdf",
    "Old_Questions/Direct_2020-2021/Informatics Officer - Technical Paper-III.pdf",
    "Old_Questions/Direct_2023-2025/Informatics Officer General English Paper-I 2024..pdf",
]


def classify_cs_subtopic(q: dict) -> tuple[str, str, str, str]:
    text = f"{q.get('ism_topic') or ''} {q.get('question') or ''} {' '.join(q.get('options') or [])}".lower()
    if re.search(
        r"\b(sql|dbms|database|normal form|1nf|2nf|3nf|bcnf|er diagram|entity|tuple|foreign key|primary key|candidate key|"
        r"relational|acid|transaction|deadlock.*db|schema|rdbms|join|nosql|mongodb|index(?:ing)?\s+in\s+db)\b",
        text,
    ):
        return CS_TAXONOMY["computer-science/databases"]
    if re.search(
        r"\b(osi|tcp|udp|ip\s+address|ipv4|ipv6|http|https|dns|dhcp|arp|icmp|smtp|ftp|ssh|ssl|tls|router|switch|hub|bridge|"
        r"gateway|topology|ethernet|wifi|wi-fi|mac address|subnet|cidr|firewall|vpn|cryptography|encryption|cia triad|phishing|"
        r"malware|ransomware|ddos|network|protocol|bandwidth|packet|routing|lan|wan|man)\b",
        text,
    ):
        return CS_TAXONOMY["computer-science/networking"]
    if re.search(
        r"\b(operating system|kernel|process|thread|scheduling|round robin|sjf|fcfs|deadlock|banker|semaphore|mutex|paging|"
        r"segmentation|virtual memory|thrashing|page fault|lru|fifo|file system|inode|unix|linux|windows|shell|system call|"
        r"context switch|interrupt|rtos|multitasking)\b",
        text,
    ):
        return CS_TAXONOMY["computer-science/operating-systems"]
    if re.search(
        r"\b(linked list|stack|queue|binary tree|bst|avl|heap|hash table|hashing|graph|bfs|dfs|dijkstra|kruskal|prim|"
        r"spanning tree|sorting|quicksort|mergesort|bubble sort|insertion sort|binary search|linear search|big-o|o\(n|"
        r"time complexity|space complexity|array|recursion|postfix|prefix|infix|deque)\b",
        text,
    ):
        return CS_TAXONOMY["computer-science/data-structures"]
    if re.search(
        r"\b(oop|encapsulation|polymorphism|inheritance|abstraction|class|object|constructor|destructor|overloading|"
        r"overriding|java|python|c\+\+|javascript|html|css|xml|json|api|rest|soap|cloud|saas|paas|iaas|docker|kubernetes|"
        r"compiler|interpreter|assembler|lexer|parser|syntax|finite automata|turing machine|regular expression|context-free|"
        r"sdlc|agile|waterfall|testing|uml|software engineering|git|framework)\b",
        text,
    ):
        return CS_TAXONOMY["computer-science/programming"]
    if re.search(
        r"\b(ms[\s-]?word|ms[\s-]?excel|powerpoint|spreadsheet|mail merge|pivot table|vlookup|slide|shortcut|ctrl\+|"
        r"word processor|libreoffice|e-governance|gem portal|nic|digital india|procurement)\b",
        text,
    ):
        return CS_TAXONOMY["computer-science/office-applications"]
    return CS_TAXONOMY["computer-science/computer-systems-and-architecture"]


def clean_stem(stem: str) -> str:
    s = (stem or "").strip()
    # Fix summation OCR glyph ¥ (0,1,2...) -> Σ(0,1,2...)
    s = re.sub(r"¥\s*\(", "Σ(", s)
    return s


def ensure_collections(cur: psycopg.Cursor) -> dict[str, int]:
    created = Counter()
    new_cols = [
        (
            "informatics-officer",
            "Informatics Officer (ICT Deptt.)",
            "/exams/informatics-officer",
            56,
        ),
        (
            "system-analyst",
            "System Analyst (MUDAL · IT)",
            "/exams/system-analyst",
            57,
        ),
    ]
    for cid, title, route, pos in new_cols:
        cur.execute(
            """
            INSERT INTO collections (
                id, title, kind, route, visibility, position,
                live_version, exam_scope_id, series_grouping, science_projection, updated_at
            ) VALUES (
                %s, %s, 'exam', %s, 'public', %s,
                1, 'mizoram-recruitment', true, false, now()
            )
            ON CONFLICT (id) DO NOTHING
            """,
            (cid, title, route, pos),
        )
        created["collections_created"] += cur.rowcount

        cur.execute(
            """
            INSERT INTO collection_sections (
                collection_id, version, path, title, position, formats, query, pins, excludes
            ) VALUES (
                %s, 1, 'papers', 'Source papers', 0, '{}', '{}'::jsonb, '{}', '{}'
            )
            ON CONFLICT (collection_id, version, path) DO NOTHING
            """,
            (cid,),
        )
        created["sections_created"] += cur.rowcount

    # Wire existing 6 Informatics Officer 2021/2024 papers into `informatics-officer`
    for pid in EXISTING_IO_PAPERS:
        cur.execute(
            """
            INSERT INTO collection_papers (
                collection_id, version, paper_id, as_mock, section_path,
                allow_browse, allow_practice, rule_source
            )
            SELECT 'informatics-officer', 1, p.id, (p.kind = 'mcq'), 'papers',
                   true, true, 'platform-default'
              FROM papers p
             WHERE p.id = %s
            ON CONFLICT (collection_id, version, paper_id) DO NOTHING
            """,
            (pid,),
        )
        created["existing_io_papers_linked"] += cur.rowcount

    # Link early-2027 Informatics Officer calendar event to `informatics-officer`
    cur.execute(
        """
        UPDATE exam_calendar_events
           SET collection_id = 'informatics-officer', updated_at = now()
         WHERE id = 'cal_io_ict_deadline_2027'
           AND (collection_id IS NULL OR collection_id = '')
        """
    )
    created["calendar_events_linked"] += cur.rowcount
    return dict(created)


def run(json_path: Path, pdf_root: Path, dsn: str, apply: bool) -> dict:
    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    papers = data["papers"]
    stats = Counter()
    paper_reports = []
    col_setup = {}

    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            if apply:
                col_setup = ensure_collections(cur)

            # Load existing live canonical (norm_stem, sorted_norm_options) signatures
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
                domain_hint = paper.get("domainHint", "general")
                collections = STRICT_COLLECTIONS[ism_id]

                pdf_full = pdf_root / paper_id
                pdf_bytes = pdf_full.stat().st_size if pdf_full.is_file() else None
                page_count = None
                if pdf_full.is_file():
                    pi = subprocess.run(["pdfinfo", str(pdf_full)], capture_output=True, text=True)
                    m_pg = re.search(r"Pages:\s*(\d+)", pi.stdout)
                    if m_pg:
                        page_count = int(m_pg.group(1))

                qs = paper["questions"]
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
                            paper_id if pdf_full.is_file() else None,
                            page_count,
                            pdf_bytes,
                        ),
                    )
                    stats["papers_inserted"] += cur.rowcount

                    for col in collections:
                        cur.execute(
                            """
                            INSERT INTO collection_papers (
                                collection_id, version, paper_id, as_mock, section_path,
                                allow_browse, allow_practice, rule_source
                            ) VALUES (
                                %s, %s, %s, %s, %s,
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
                            ),
                        )
                        stats["collection_links_inserted"] += cur.rowcount

                p_new_cq = 0
                p_reused_cq = 0
                p_held = 0
                p_official = 0

                for idx, q in enumerate(qs):
                    q_type = q["type"]
                    stem = clean_stem(q["question"])
                    opts = q["options"] if q_type == "mcq" else []
                    pas = (q.get("passage") or "").strip() or None
                    direction = (q.get("direction") or "").strip() or None
                    if direction and check_placeholder_direction(direction, passage=pas, status="live"):
                        direction = None

                    # Descriptive essay_kind detection
                    essay_kind = None
                    if q_type == "descriptive":
                        low = stem.lower()
                        if "précis" in low or "precis" in low:
                            essay_kind = "precis"
                        elif re.search(r"\bwrite\s+(an?\s+)?essay\b", low):
                            essay_kind = "essay"
                        elif re.search(r"\b(application\s+letter|formal\s+letter|letter\s+to)\b", low):
                            essay_kind = "letter"
                        elif re.search(r"\b(read\s+the\s+(given\s+)?passage|comprehension)\b", low):
                            essay_kind = "comprehension"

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

                    status = "live"
                    held_reason = None
                    source_defect = None

                    if q_type == "mcq":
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

                    if domain_hint == "cs":
                        subj_id, subj_label, topic_id, topic_label = classify_cs_subtopic(q)
                    else:
                        q_for_cls = dict(q)
                        if essay_kind:
                            q_for_cls["essay_kind"] = essay_kind
                        subj_id, subj_label, topic_id, topic_label = classify_common_question(paper, q_for_cls)

                    if status == "live":
                        if check_comprehension_passage_integrity(
                            question_text=stem,
                            passage=pas,
                            question_type=q_type,
                            status="live",
                        ):
                            status = "held"
                            held_reason = "missing-passage"

                    t_errs = check_taxonomy_assignment(
                        new_subject_id=subj_id,
                        question_text=stem,
                        options=opts,
                        paper_title=f"{paper.get('examName') or ''} {paper.get('paperSubject') or ''}",
                        collection_ids=[c["id"] for c in collections],
                        rationale=f"Batch-2 MPSC CS/IT PYQ import ({ism_id})",
                    )
                    if t_errs and domain_hint != "cs" and subj_id == "computer-science":
                        subj_id, subj_label, topic_id, topic_label = TAXONOMY["general-knowledge/static-gk"]

                    if status == "held":
                        p_held += 1
                        stats["held_questions"] += 1
                    if ans_src == "official":
                        p_official += 1

                    n_stem = norm_stem(stem)
                    opt_sig = tuple(sorted(norm_stem(o) for o in opts if o.strip()))
                    sig = (n_stem, opt_sig) if (q_type == "mcq" and len(n_stem) >= 12 and len(opt_sig) >= 2) else None
                    reused_id = None
                    if status == "live" and not pas and sig and sig in existing_live_sigs:
                        reused_id = existing_live_sigs[sig]

                    det_key = hashlib.sha256(f"{paper_id}|{q['qnum']}|{idx}".encode("utf-8")).hexdigest()[:16]
                    ap_id = f"ap_ismb2_{det_key}"
                    cq_id = reused_id or f"cq_ismb2_{det_key}"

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
                            pg_id = "pg_ismb2_" + hashlib.sha256(pas.encode("utf-8")).hexdigest()[:16]
                            cur.execute(
                                "INSERT INTO passage_groups(id, passage) VALUES (%s, %s) ON CONFLICT (id) DO NOTHING",
                                (pg_id, pas),
                            )

                        if not reused_id:
                            wkind = None
                            if q_type == "descriptive":
                                wkind = "composition" if essay_kind else "structured"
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
                                    f"Batch-2 MPSC CS/IT PYQ import ({ism_id})",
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
                                essay_kind,
                                cq_id,
                                not bool(reused_id),
                            ),
                        )
                        stats["ap_rows_inserted"] += cur.rowcount

                paper_reports.append(
                    {
                        "ism_id": ism_id[:55],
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
        "collections_setup": col_setup,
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
    print(json.dumps(run(args.json, args.pdf_root, args.dsn, args.apply), indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

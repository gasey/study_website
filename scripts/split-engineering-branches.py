#!/usr/bin/env python3
"""
Split multi-branch Engineering collections (junior-engineer,
junior-engineer-departmental, mes) out of one flat `section_path = 'papers'`
bucket into structured `general/common` + `technical/<branch>` sections so
a Civil student sees Common + Civil without Electrical, Mechanical, or
Agriculture noise.
"""
from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict

import psycopg

TARGET_COLLECTIONS = ("junior-engineer", "junior-engineer-departmental", "mes")

SECTION_META: dict[str, tuple[str, int]] = {
    "general/common": ("Common (English, GK & Accounts)", 1),
    "technical/civil": ("Civil Engineering", 2),
    "technical/electrical": ("Electrical Engineering", 3),
    "technical/mechanical": ("Mechanical Engineering", 4),
    "technical/electronics": ("Electronics & Communication", 5),
    "technical/computer-it": ("Computer Science & IT", 6),
    "technical/agriculture-allied": ("Agriculture & Horticulture", 7),
    "technical/architecture": ("Architecture", 8),
    "technical/geology": ("Geology & Mining", 9),
}


def classify_paper(pid: str, name: str, subjs: set[str]) -> str:
    text = f"{pid} {name}".lower()

    # 1. Explicit Common / General / Accounts / Mizo / English / GK papers
    if re.search(
        r"\b(general\s*english|gen\.?\s*english|paper[- ]?i\s*\(?\s*gen|"
        r"general\s*knowledge|paper[- ]?ii\s*\(?\s*gk|\bgk\b|general\s*studies|"
        r"mizo\s+paper|mizo\s+language|essay|aptitude|common\)|accounts?\s+paper|"
        r"account\s+paper|departmental\s+accounts|service\s+rules|"
        r"engineering\s+paper\s*i\s*\(common\))\b",
        text,
    ):
        if not re.search(r"\btechnical\s+paper\b", text):
            return "general/common"

    # 2. Explicit branch keywords in filename / title
    if re.search(
        r"\b(civil\s+eng|civil\s+paper|\(civil\)|civil\s*eng|public\s+works.*technical|civil\b)",
        text,
    ) and not re.search(r"civil\s*&\s*elect|civil\s+and\s+elect", text):
        return "technical/civil"
    if re.search(
        r"\b(electrical\s+eng|electrical\s+paper|\(electrical|elect\.?\s+eng|electrical\b)",
        text,
    ) and not re.search(r"civil\s*&\s*elect", text):
        return "technical/electrical"
    if re.search(
        r"\b(mechanical\s+eng|mechanical\s+paper|\(mechanical|mech\.?\s+eng|mechanical\b|automobile)",
        text,
    ):
        return "technical/mechanical"
    if re.search(r"\b(electronics|electronic\s+eng|e&c|ece|telecommunication)", text):
        return "technical/electronics"
    if re.search(r"\b(computer\s+sc|computer\s+eng|informatics|information\s+tech|\bit\s+eng|\bcse\b)", text):
        return "technical/computer-it"
    if re.search(r"\b(agricult|horticult|agri&farmer|agri\s+eng)", text):
        return "technical/agriculture-allied"
    if re.search(r"\b(architect)", text):
        return "technical/architecture"
    if re.search(r"\b(geolog|mining)", text):
        return "technical/geology"

    # 3. Fallback by question subjects
    common_only = {
        "english",
        "general-knowledge",
        "general-studies",
        "mizo",
        "reasoning-and-aptitude",
        "financial-rules-and-accounts",
        "service-rules-and-office-procedure",
        "mizoram-administration-and-law",
    }
    if subjs and subjs <= common_only:
        return "general/common"
    for subj, path in (
        ("civil-engineering", "technical/civil"),
        ("electrical-engineering", "technical/electrical"),
        ("mechanical-engineering", "technical/mechanical"),
        ("electronics-and-communication", "technical/electronics"),
        ("agricultural-engineering", "technical/agriculture-allied"),
        ("agriculture", "technical/agriculture-allied"),
        ("computer-science", "technical/computer-it"),
        ("architecture", "technical/architecture"),
        ("geology", "technical/geology"),
    ):
        if subj in subjs:
            return path
    return "general/common"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dsn", default="dbname=mpsc")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    with psycopg.connect(args.dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT cp.collection_id, cp.version, p.id, COALESCE(p.exam_name, ''),
                          COALESCE(ARRAY_AGG(DISTINCT qc.subject_id) FILTER (WHERE qc.subject_id IS NOT NULL), '{}')
                     FROM collection_papers cp
                     JOIN collections c ON c.id = cp.collection_id AND c.live_version = cp.version
                     JOIN papers p ON p.id = cp.paper_id
                     LEFT JOIN appearances a ON a.paper_id = p.id
                     LEFT JOIN question_classifications qc
                       ON qc.question_id = a.canonical_id AND qc.review_status = 'approved'
                    WHERE cp.collection_id = ANY(%s)
                      AND cp.allow_browse = TRUE
                    GROUP BY cp.collection_id, cp.version, p.id, p.exam_name
                    ORDER BY cp.collection_id, p.id""",
                (list(TARGET_COLLECTIONS),),
            )
            rows = cur.fetchall()

        by_col_ver: dict[tuple[str, int], dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
        paper_updates: list[tuple[str, str, int, str]] = []

        for col_id, version, pid, name, subjs in rows:
            sp = classify_paper(pid, name, set(subjs or ()))
            by_col_ver[(col_id, version)][sp].append(pid)
            paper_updates.append((sp, col_id, version, pid))

        for (col_id, ver), groups in sorted(by_col_ver.items()):
            print(f"=== {col_id} (v{ver}) ===")
            for sp, pids in sorted(groups.items(), key=lambda kv: SECTION_META.get(kv[0], (kv[0], 99))[1]):
                title = SECTION_META.get(sp, (sp, 99))[0]
                print(f"  {sp:30s} -> {title:34s} ({len(pids)} papers)")

        if not args.apply:
            print("\nDRY RUN ONLY (pass --apply to commit).")
            return 0

        with conn.cursor() as cur:
            cur.executemany(
                """UPDATE collection_papers
                      SET section_path = %s
                    WHERE collection_id = %s AND version = %s AND paper_id = %s""",
                paper_updates,
            )
            for (col_id, ver), groups in by_col_ver.items():
                cur.execute(
                    "DELETE FROM collection_sections WHERE collection_id = %s AND version = %s",
                    (col_id, ver),
                )
                for sp, pids in sorted(groups.items(), key=lambda kv: SECTION_META.get(kv[0], (kv[0], 99))[1]):
                    title, pos = SECTION_META.get(sp, (sp, 50))
                    cur.execute(
                        """INSERT INTO collection_sections
                             (collection_id, version, path, title, position, formats, query, pins, excludes)
                           VALUES (%s, %s, %s, %s, %s, '{}', %s::jsonb, '{}', '{}')""",
                        (col_id, ver, sp, title, pos, json.dumps({"paper_ids": sorted(pids)}, ensure_ascii=False)),
                    )
        conn.commit()
        print(f"\nAPPLIED {len(paper_updates)} paper section_path updates across {len(by_col_ver)} collections.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

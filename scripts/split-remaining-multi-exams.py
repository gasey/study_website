#!/usr/bin/env python3
"""
Split the remaining 6 multi-stream / multi-optional MPSC exams into clean
`general/common` + `technical/<branch>` sections and standardize all DB
section & collection titles to authentic MPSC terminology (removing
non-MPSC 'Specialist' labels).

Collections updated:
  - cdpo-under-social-welfare-deptt (16 papers: Common + Home Science + Social Work)
  - motor-vehicle-inspector (16 papers: Common + Automobile + Mechanical)
  - assistant-leso-april-2026 (11 papers: Common + Electrical + Electronics + Law)
  - inspector-of-statistics-under-pl (12 papers: Common + Commerce/Economics/Maths/Statistics)
  - acf (26 papers: Compulsory + Optional subjects)
  - cdpo-seo-lde (8 papers: CDPO LDE + SEO LDE)
  - group-b-non-gazetted & group-b-gazetted (rename technical/specialist-dept -> technical/departmental)
  - mizoram-health-service (clean MPSC sub-cadre titles)
"""
from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict

import psycopg

META: dict[str, dict[str, tuple[str, int]]] = {
    "cdpo-under-social-welfare-deptt": {
        "general/common": ("Common (General English & General Studies)", 1),
        "technical/home-science": ("Home Science", 2),
        "technical/social-work": ("Social Work", 3),
    },
    "motor-vehicle-inspector": {
        "general/common": ("Common (General English & GK)", 1),
        "technical/automobile": ("Automobile Engineering", 2),
        "technical/mechanical": ("Mechanical Engineering", 3),
    },
    "assistant-leso-april-2026": {
        "general/common": ("Common (General English & General Studies)", 1),
        "technical/electrical": ("Electrical Engineering", 2),
        "technical/electronics": ("Electronics & Communication", 3),
        "technical/law": ("Law", 4),
    },
    "inspector-of-statistics-under-pl": {
        "general/common": ("Common (General English & Paper-II)", 1),
        "technical/statistics": ("Paper-III · Statistics", 2),
        "technical/mathematics": ("Paper-III · Mathematics", 3),
        "technical/economics": ("Paper-III · Economics", 4),
        "technical/commerce": ("Paper-III · Commerce", 5),
    },
    "acf": {
        "general/common": ("Compulsory (General English & GK)", 1),
        "technical/forestry": ("Forestry", 2),
        "technical/agronomy": ("Agronomy", 3),
        "technical/horticulture": ("Horticulture", 4),
        "technical/agricultural-engineering": ("Agricultural Engineering", 5),
        "technical/chemistry": ("Chemistry", 6),
        "technical/physics": ("Physics", 7),
        "technical/geology": ("Geology", 8),
        "technical/statistics": ("Statistics", 9),
        "technical/civil-engineering": ("Civil Engineering", 10),
        "technical/mechanical-engineering": ("Mechanical Engineering", 11),
        "technical/electrical-engineering": ("Electrical Engineering", 12),
        "technical/electronics-engineering": ("Electronics Engineering", 13),
        "technical/chemical-engineering": ("Chemical Engineering", 14),
    },
    "cdpo-seo-lde": {
        "technical/cdpo": ("CDPO · LDE", 1),
        "technical/seo": ("Sericulture Extension Officer · LDE", 2),
    },
}


def classify(col_id: str, pid: str, name: str) -> str:
    t = f"{pid} {name}".lower()

    if col_id == "cdpo-under-social-welfare-deptt":
        if re.search(r"home\s+science", t):
            return "technical/home-science"
        if re.search(r"social\s+work", t):
            return "technical/social-work"
        return "general/common"

    if col_id == "motor-vehicle-inspector":
        if re.search(r"automobile", t):
            return "technical/automobile"
        if re.search(r"mechanical", t):
            return "technical/mechanical"
        return "general/common"

    if col_id == "assistant-leso-april-2026":
        if re.search(r"electrical", t):
            return "technical/electrical"
        if re.search(r"electronics", t):
            return "technical/electronics"
        if re.search(r"\blaw\s+paper\b", t):
            return "technical/law"
        return "general/common"

    if col_id == "inspector-of-statistics-under-pl":
        if re.search(r"paper[- ]?iii.*commerce", t):
            return "technical/commerce"
        if re.search(r"paper[- ]?iii.*economics", t):
            return "technical/economics"
        if re.search(r"paper[- ]?iii.*mathematics", t):
            return "technical/mathematics"
        if re.search(r"paper[- ]?iii.*statistics", t):
            return "technical/statistics"
        return "general/common"

    if col_id == "acf":
        if re.search(r"general\s+english|general\s+knowledge", t):
            return "general/common"
        for sp, pat in (
            ("technical/agricultural-engineering", r"agriculture-engineering|agricultural\s+eng"),
            ("technical/chemical-engineering", r"chemical\s+eng"),
            ("technical/civil-engineering", r"civil\s+eng"),
            ("technical/mechanical-engineering", r"mechanical\s+eng"),
            ("technical/electrical-engineering", r"electrical\s+eng"),
            ("technical/electronics-engineering", r"electronic"),
            ("technical/forestry", r"\bforestry\b"),
            ("technical/agronomy", r"\bagronomy\b"),
            ("technical/horticulture", r"\bhorticulture\b"),
            ("technical/chemistry", r"\bchemistry\b"),
            ("technical/physics", r"\bphysics\b"),
            ("technical/geology", r"\bgeology\b"),
            ("technical/statistics", r"\bstatistics\b"),
        ):
            if re.search(pat, t):
                return sp
        return "general/common"

    if col_id == "cdpo-seo-lde":
        if re.search(r"\bseo\b|sericulture", t):
            return "technical/seo"
        return "technical/cdpo"

    return "general/common"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dsn", default="dbname=mpsc")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    target_cols = list(META.keys())

    with psycopg.connect(args.dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT cp.collection_id, cp.version, p.id, COALESCE(p.exam_name, '')
                     FROM collection_papers cp
                     JOIN collections c ON c.id = cp.collection_id AND c.live_version = cp.version
                     JOIN papers p ON p.id = cp.paper_id
                    WHERE cp.collection_id = ANY(%s)
                      AND cp.allow_browse = TRUE
                    ORDER BY cp.collection_id, p.id""",
                (target_cols,),
            )
            rows = cur.fetchall()

        by_col_ver: dict[tuple[str, int], dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
        paper_updates: list[tuple[str, str, int, str]] = []

        for col_id, ver, pid, name in rows:
            sp = classify(col_id, pid, name)
            by_col_ver[(col_id, ver)][sp].append(pid)
            paper_updates.append((sp, col_id, ver, pid))

        for (col_id, ver), groups in sorted(by_col_ver.items()):
            meta = META[col_id]
            print(f"=== {col_id} (v{ver}) ===")
            for sp, pids in sorted(groups.items(), key=lambda kv: meta.get(kv[0], (kv[0], 99))[1]):
                title = meta.get(sp, (sp, 99))[0]
                print(f"  {sp:36s} -> {title:42s} ({len(pids)} papers)")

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
                meta = META[col_id]
                cur.execute(
                    "DELETE FROM collection_sections WHERE collection_id = %s AND version = %s",
                    (col_id, ver),
                )
                for sp, pids in sorted(groups.items(), key=lambda kv: meta.get(kv[0], (kv[0], 99))[1]):
                    title, pos = meta.get(sp, (sp, 50))
                    cur.execute(
                        """INSERT INTO collection_sections
                             (collection_id, version, path, title, position, formats, query, pins, excludes)
                           VALUES (%s, %s, %s, %s, %s, '{}', %s::jsonb, '{}', '{}')""",
                        (col_id, ver, sp, title, pos, json.dumps({"paper_ids": sorted(pids)}, ensure_ascii=False)),
                    )

            # Standardize Group B section paths & titles to authentic MPSC terminology (no 'Specialist')
            cur.execute(
                """UPDATE collection_papers
                      SET section_path = 'technical/departmental'
                    WHERE collection_id IN ('group-b-gazetted', 'group-b-non-gazetted')
                      AND section_path = 'technical/specialist-dept'"""
            )
            cur.execute(
                """UPDATE collection_sections
                      SET path = 'technical/departmental',
                          title = 'Departmental & Allied'
                    WHERE collection_id IN ('group-b-gazetted', 'group-b-non-gazetted')
                      AND path = 'technical/specialist-dept'"""
            )
            cur.execute(
                """UPDATE collection_sections
                      SET title = CASE path
                        WHEN 'general/common' THEN 'Common Papers (General English, GK, Arithmetic & Computer)'
                        WHEN 'technical/engineering-trades' THEN 'Engineering & ITI'
                        WHEN 'technical/medical-health' THEN 'Health & Medical'
                        WHEN 'technical/agriculture-allied' THEN 'Agri, Horti & Sericulture'
                        ELSE title
                      END
                    WHERE collection_id IN ('group-b-gazetted', 'group-b-non-gazetted')"""
            )

            # Standardize MHS titles (authentic MPSC sub-cadre names, no 'Specialist')
            cur.execute(
                """UPDATE collections
                      SET title = 'Mizoram Health Service (MHS · GDMO, Dental & Grade-II)'
                    WHERE id = 'mizoram-health-service'"""
            )
            cur.execute(
                """UPDATE collection_sections
                      SET title = CASE path
                        WHEN 'technical/anaesthesiology' THEN 'Anaesthesiology (Grade-II)'
                        WHEN 'technical/general-surgery' THEN 'General Surgery (Grade-II)'
                        WHEN 'technical/obstetrics-gynae' THEN 'Obstetrics & Gynae (Grade-II)'
                        WHEN 'technical/paediatrics' THEN 'Paediatrics (Grade-II)'
                        ELSE title
                      END
                    WHERE collection_id = 'mizoram-health-service'"""
            )

        conn.commit()
        print(f"\nAPPLIED {len(paper_updates)} paper splits across {len(by_col_ver)} collections + MPSC terminology cleanup.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

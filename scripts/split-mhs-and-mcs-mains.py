#!/usr/bin/env python3
"""
Split `mizoram-health-service` (36 papers) into Common + medical sub-cadres
(GDMO, Dental, AYUSH, Anaesthesiology, General Surgery, Obstetrics & Gynae,
Paediatrics) and `mcs-main` (182 papers) into Compulsory (GS & English) +
individual Optional subjects.
"""
from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict

import psycopg

MHS_META: dict[str, tuple[str, int]] = {
    "general/common": ("Common (English & General Studies)", 1),
    "technical/gdmo": ("GDMO (Allopathy)", 2),
    "technical/dental": ("Dental Surgeon", 3),
    "technical/ayush": ("AYUSH (Ayurveda & Homoeopathy)", 4),
    "technical/anaesthesiology": ("Specialist · Anaesthesiology", 5),
    "technical/general-surgery": ("Specialist · General Surgery", 6),
    "technical/obstetrics-gynae": ("Specialist · Obstetrics & Gynae", 7),
    "technical/paediatrics": ("Specialist · Paediatrics", 8),
}

MCS_MAIN_META: dict[str, tuple[str, int]] = {
    "general/compulsory": ("Compulsory (GS, English & Mizo)", 1),
    "technical/public-administration": ("Public Administration", 2),
    "technical/history": ("History", 3),
    "technical/geography": ("Geography", 4),
    "technical/political-science": ("Political Science & IR", 5),
    "technical/sociology": ("Sociology", 6),
    "technical/economics": ("Economics", 7),
    "technical/education": ("Education", 8),
    "technical/philosophy": ("Philosophy", 9),
    "technical/psychology": ("Psychology", 10),
    "technical/management": ("Management", 11),
    "technical/commerce-accountancy": ("Commerce & Accountancy", 12),
    "technical/law": ("Law", 13),
    "technical/english-lit": ("English Literature", 14),
    "technical/home-science": ("Home Science", 15),
    "technical/anthropology": ("Anthropology", 16),
    "technical/agriculture": ("Agriculture", 17),
    "technical/forestry": ("Forestry", 18),
    "technical/geology": ("Geology", 19),
    "technical/physics": ("Physics", 20),
    "technical/chemistry": ("Chemistry", 21),
    "technical/zoology": ("Zoology", 22),
    "technical/medical-science": ("Medical Science", 23),
    "technical/veterinary": ("Veterinary Science & AH", 24),
    "technical/civil-engineering": ("Civil Engineering", 25),
    "technical/mechanical-engineering": ("Mechanical Engineering", 26),
}

MCS_EXPLICIT: dict[str, str] = {
    "Old_Questions/Direct_2014-2018/47..pdf": "technical/political-science",
    "Old_Questions/Direct_2014-2018/48..pdf": "technical/political-science",
    "Old_Questions/Direct_2014-2018/53..pdf": "technical/sociology",
}


def classify_mhs(pid: str, name: str) -> str:
    t = f"{pid} {name}".lower()
    if re.search(r"general\s+english|general\s+studies|\bcommon\b", t):
        return "general/common"
    if re.search(r"anaesthesiolog", t):
        return "technical/anaesthesiology"
    if re.search(r"general\s+surgery", t):
        return "technical/general-surgery"
    if re.search(r"obstetric|gynae", t):
        return "technical/obstetrics-gynae"
    if re.search(r"paediatric|pediatric", t):
        return "technical/paediatrics"
    if re.search(r"\bdental\b", t):
        return "technical/dental"
    if re.search(r"\bayush\b|ayurveda|homoeopathy|homeopathy", t):
        return "technical/ayush"
    if re.search(r"\bgdmo\b|allopathy", t):
        return "technical/gdmo"
    return "general/common"


def classify_mcs_main(pid: str, name: str) -> str:
    if pid in MCS_EXPLICIT:
        return MCS_EXPLICIT[pid]
    t = f"{pid} {name}".lower()
    if re.search(r"general\s+studies|gs\s+paper|gs-[iv]+|general\s+english|\bessay\b|mizo\s+paper|mizo\s+language|compulsory", t):
        if not re.search(r"english\s+literature|english\s+paper\s+[iv]+", t):
            return "general/compulsory"
    rules = (
        ("technical/public-administration", r"public\s+admin|pub\.?\s*adm"),
        ("technical/history", r"\bhistory\b"),
        ("technical/geography", r"\bgeography\b"),
        ("technical/political-science", r"political\s+sc|pol\.?\s*sc|international\s+rel"),
        ("technical/sociology", r"\bsociology\b"),
        ("technical/economics", r"\beconomics\b"),
        ("technical/education", r"\beducation\b"),
        ("technical/psychology", r"\bpsychology\b"),
        ("technical/philosophy", r"\bphilosophy\b"),
        ("technical/commerce-accountancy", r"commerce|accountancy"),
        ("technical/management", r"\bmanagement\b"),
        ("technical/law", r"\blaw\b"),
        ("technical/agriculture", r"\bagriculture\b"),
        ("technical/forestry", r"\bforestry\b"),
        ("technical/geology", r"\bgeology\b"),
        ("technical/home-science", r"home\s+science"),
        ("technical/medical-science", r"medical\s+science"),
        ("technical/veterinary", r"vety|veterinary|animal\s+husbandry"),
        ("technical/english-lit", r"english\s+lit|english\s+paper\s+[iv]+|\benglish\b"),
        ("technical/anthropology", r"\banthropology\b"),
        ("technical/zoology", r"\bzoology\b"),
        ("technical/chemistry", r"\bchemistry\b"),
        ("technical/physics", r"\bphysic"),
        ("technical/civil-engineering", r"civil\s+eng"),
        ("technical/mechanical-engineering", r"mechanical\s+eng"),
    )
    for sp, pat in rules:
        if re.search(pat, t):
            return sp
    return "general/compulsory"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dsn", default="dbname=mpsc")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    meta_by_col = {
        "mizoram-health-service": MHS_META,
        "mcs-main": MCS_MAIN_META,
    }

    with psycopg.connect(args.dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT cp.collection_id, cp.version, p.id, COALESCE(p.exam_name, '')
                     FROM collection_papers cp
                     JOIN collections c ON c.id = cp.collection_id AND c.live_version = cp.version
                     JOIN papers p ON p.id = cp.paper_id
                    WHERE cp.collection_id IN ('mizoram-health-service', 'mcs-main')
                      AND cp.allow_browse = TRUE
                    ORDER BY cp.collection_id, p.id"""
            )
            rows = cur.fetchall()

        by_col_ver: dict[tuple[str, int], dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
        paper_updates: list[tuple[str, str, int, str]] = []

        for col_id, ver, pid, name in rows:
            sp = classify_mhs(pid, name) if col_id == "mizoram-health-service" else classify_mcs_main(pid, name)
            by_col_ver[(col_id, ver)][sp].append(pid)
            paper_updates.append((sp, col_id, ver, pid))

        for (col_id, ver), groups in sorted(by_col_ver.items()):
            meta = meta_by_col[col_id]
            print(f"=== {col_id} (v{ver}) ===")
            for sp, pids in sorted(groups.items(), key=lambda kv: meta.get(kv[0], (kv[0], 99))[1]):
                title = meta.get(sp, (sp, 99))[0]
                print(f"  {sp:36s} -> {title:36s} ({len(pids)} papers)")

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
                meta = meta_by_col[col_id]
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
        conn.commit()
        print(f"\nAPPLIED {len(paper_updates)} paper section_path updates across {len(by_col_ver)} collections.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

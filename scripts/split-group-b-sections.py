#!/usr/bin/env python3
"""
Paper-level split for `group-b-non-gazetted` (168 papers) and `group-b-gazetted`
(57 papers).

Crucially, this splits by **paper** rather than by **exam**: General English,
General Studies, GK, Arithmetic, Reasoning, Basic Computer, Essay, and Mizo
papers stay in `general/common` EVEN when they came from a technical exam
(e.g. JE PHE Paper-I/II, Surveyor Paper-I/II, Sericulture General English/GS,
Assistant LESO General English/GS, Librarian English/GK, Group B NG Technical
Common Paper-I/II). Only actual specialist/technical subject papers move into
`technical/<branch>` so Non-Technical aspirants keep all useful general papers
while excluding technical noise.
"""
from __future__ import annotations

import argparse
import json
import re
from collections import defaultdict

import psycopg

TARGET_COLLECTIONS = ("group-b-gazetted", "group-b-non-gazetted")

SECTION_META: dict[str, tuple[str, int]] = {
    "general/common": ("Non-Technical & Common (English, GK, Maths & Computer)", 1),
    "technical/engineering-trades": ("Engineering & Trades", 2),
    "technical/medical-health": ("Medical & Health", 3),
    "technical/agriculture-allied": ("Agriculture & Allied", 4),
    "technical/specialist-dept": ("Specialist & Departmental", 5),
}

COMMON_SUBJECTS = {
    "english",
    "general-knowledge",
    "general-studies",
    "mathematics",
    "reasoning-and-aptitude",
    "mizo",
    "computer-science",
    "science",
    "financial-rules-and-accounts",
    "service-rules-and-office-procedure",
    "mizoram-administration-and-law",
}


def classify_group_b_paper(pid: str, name: str, subjs: set[str], subj_counts: dict[str, int]) -> str:
    fname = pid.split("/")[-1].lower()
    full = f"{fname} {name}".lower()

    # 1. Explicit technical/specialist paper markers (Paper III/IV/V, Technical Subject/Paper,
    #    explicit trade/branch paper titles, Law Paper, Excise Dept II-V, Stats Paper III).
    is_explicit_tech = bool(
        re.search(
            r"technical\s+subject|technical\s+paper|"
            r"\bpaper[- ]?(iii|iv|v)\b|"
            r"(electrical|electronics|civil|mechanical|automobile)\s+engineer|"
            r"\b(copa|electrician|wireman|carpenter|baker|workshop\s+calc|electronics\s+mechanic)|"
            r"\blaw\s+paper\b|"
            r"excise\s+2016\s+paper\s+(ii|iii|iv|v)|"
            r"inspector\s+\(group\s+'b'\s+gazetted\).*paper[- ]?(ii|iii|iv|v)",
            full,
        )
    )

    # Note: "General Studies Paper-III" / "CAO General Studies- III" is NOT technical!
    if re.search(r"general\s+studies\s*(paper)?[- ]*iii\b", full):
        is_explicit_tech = False

    # 2. Explicit General / Common papers (General English, GK, GS, Essay, Aptitude, Arithmetic,
    #    UDC / Assistant / LDC / Combined NG Common Paper-I/II) — keep in general/common!
    is_explicit_common = bool(
        re.search(
            r"general\s+english|gen\.?\s*english|general\s+studies|general\s+knowledge|"
            r"general\s+essay|\bessay\b|paper[- ]?i\s*\(?common|\bcommon\b.*paper[- ]?(i|ii)|"
            r"simple\s+arithmetic|basic\s+computer|\baptitude\b|"
            r"\b(udc|u\.d\.c\.|upper\s+division\s+clerk|assistant\s+grade|lower\s+division|ldc|stenographer|receptionist)\b",
            full,
        )
    )
    if is_explicit_common and not is_explicit_tech:
        return "general/common"

    # 3. For Paper-I / Paper-II of technical recruitments (Surveyor Paper-I/II, JE PHE Paper-I/II,
    #    SI/Inspector Statistics Paper-I/II, Librarian English/GK): inspect actual question subjects!
    total_q = sum(subj_counts.values())
    common_q = sum(cnt for s, cnt in subj_counts.items() if s in COMMON_SUBJECTS)
    if not is_explicit_tech and total_q > 0 and (common_q / total_q) >= 0.70:
        return "general/common"

    # 4. Classify technical / specialist papers into clean branch buckets
    if re.search(
        r"electrical|electronics|civil\s+eng|mechanical|automobile|motor\s+vehicle|"
        r"copa|electrician|wireman|carpenter|workshop\s+calc|baker|iti\s+instructor|"
        r"instructor|surveyor|draftsman|je\s+under\s+phe|junior\s+eng.*(electric|civil|mech)",
        full,
    ) and not re.search(r"agri|horti|sericult", full):
        return "technical/engineering-trades"

    if re.search(
        r"dialysis|laboratory|lab\s+tech|x-?ray|radiotherapy|radiograph|pharmacist|pharmacy|"
        r"nurse|nursing|medical\s+record|tutor\s*&\s*warden|health|dental|gdmo|ayush|clinical",
        full,
    ) or bool(subjs & {"nursing", "pharmacy", "medical-science", "medicine"}):
        return "technical/medical-health"

    if re.search(r"sericult|horticult|agricult|fisheries|forest|vety|veterinary", full):
        return "technical/agriculture-allied"

    if is_explicit_tech or re.search(
        r"statistics|statistical|library|librarian|law\s+paper|excise|tourist\s+officer|"
        r"language\s+interpreter|forensic|legal\s+metrology|geolog|mining",
        full,
    ) or "library-science" in subjs:
        return "technical/specialist-dept"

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
                          qc.subject_id, COUNT(DISTINCT a.canonical_id)::int
                     FROM collection_papers cp
                     JOIN collections c ON c.id = cp.collection_id AND c.live_version = cp.version
                     JOIN papers p ON p.id = cp.paper_id
                     LEFT JOIN appearances a ON a.paper_id = p.id
                     LEFT JOIN question_classifications qc
                       ON qc.question_id = a.canonical_id AND qc.review_status = 'approved'
                    WHERE cp.collection_id = ANY(%s)
                      AND cp.allow_browse = TRUE
                    GROUP BY cp.collection_id, cp.version, p.id, p.exam_name, qc.subject_id
                    ORDER BY cp.collection_id, p.id""",
                (list(TARGET_COLLECTIONS),),
            )
            rows = cur.fetchall()

        papers: dict[tuple[str, int, str], tuple[str, dict[str, int]]] = {}
        for col_id, ver, pid, name, subj_id, cnt in rows:
            key = (col_id, ver, pid)
            if key not in papers:
                papers[key] = (name, {})
            if subj_id:
                papers[key][1][subj_id] = cnt

        by_col_ver: dict[tuple[str, int], dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
        paper_updates: list[tuple[str, str, int, str]] = []

        for (col_id, ver, pid), (name, subj_counts) in sorted(papers.items()):
            sp = classify_group_b_paper(pid, name, set(subj_counts.keys()), subj_counts)
            by_col_ver[(col_id, ver)][sp].append(pid)
            paper_updates.append((sp, col_id, ver, pid))

        for (col_id, ver), groups in sorted(by_col_ver.items()):
            print(f"=== {col_id} (v{ver}) ===")
            for sp, pids in sorted(groups.items(), key=lambda kv: SECTION_META.get(kv[0], (kv[0], 99))[1]):
                title = SECTION_META.get(sp, (sp, 99))[0]
                print(f"  {sp:32s} -> {title:52s} ({len(pids)} papers)")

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

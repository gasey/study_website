#!/usr/bin/env python3
"""Parse and generate idempotent SQL for Batch 1 (Oct-Nov 2026) MPSC Direct papers.

Covers the 12 native-text Direct papers with native-text Official Provisional Answer Keys:
  - Assistant & UDC (Combined) November 2026: Paper-I (Series A) & Paper-II (Series A)
    -> linked to both `udc` (v4) and `assistant` (v2)
  - Junior Engineer (Civil) under P&E, Oct-2026: Paper-I, II, III, IV
    -> linked to `junior-engineer` (v2)
  - Motor Vehicle Inspector (MVI) under Transport Dept., Oct-2026:
    Paper-I, II, III (Mech), III (Auto), IV (Mech), IV (Auto)
    -> linked to `motor-vehicle-inspector` (v2)

Strict safety invariant: any answer key page whose parsed column count does NOT
match the expected exact count (e.g. 60, 75, or 100) is NOT shifted — its questions
are imported with answer_source='none' or skipped from key-matching so we NEVER
attach an off-by-one answer key.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

BASE = Path('/home/hruaia/workspace/projects/personal/finna/intake/batch1_2026_direct')
LETTER_TO_IDX = {'A': 0, 'B': 1, 'C': 2, 'D': 3}

PAPER_SPECS = [
    # Assistant & UDC (Combined) November 2026
    {
        'file': 'direct/assistant-udc-combined-november-2026-paper-i-series-a.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-asst-udc-combined-under-various-deptt-2026.pdf',
        'key_page': 1,
        'expected_keys': 75,
        'exam_type': 'Direct_NG',
        'exam_name': 'Combined Competitive Examination for Assistant Grade & UDC (November 2026)',
        'paper_number': 'Paper-I',
        'paper_subject': 'General English & General Knowledge (Series-A)',
        'display_title': 'Assistant & UDC Combined (Nov 2026) — Paper I (Series A)',
        'year': 2026,
        'month': 'November',
        'collections': [('udc', 4), ('assistant', 2)],
        'default_subject': ('english', 'English'),
        'split_subject_after': (25, ('general-studies', 'General Studies')),
    },
    {
        'file': 'direct/assistant-udc-combined-november-2026-paper-ii-series-a.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-asst-udc-combined-under-various-deptt-2026.pdf',
        'key_page': 3,
        'expected_keys': 100,
        'exam_type': 'Direct_NG',
        'exam_name': 'Combined Competitive Examination for Assistant Grade & UDC (November 2026)',
        'paper_number': 'Paper-II',
        'paper_subject': 'Aptitude, Arithmetic & Computer Knowledge (Series-A)',
        'display_title': 'Assistant & UDC Combined (Nov 2026) — Paper II (Series A)',
        'year': 2026,
        'month': 'November',
        'collections': [('udc', 4), ('assistant', 2)],
        'default_subject': ('mathematics', 'Mathematics'),
    },
    # JE (Civil) under P&E, Oct-2026
    {
        'file': 'direct/je-civil-under-pe-oct-2026-paper-i-general-english-.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-je-civil-under-pe-deptt-2026.pdf',
        'key_page': 1,
        'expected_keys': 60,
        'exam_type': 'Direct_NG',
        'exam_name': 'Junior Engineer (Civil) under Power & Electricity Dept., Oct 2026',
        'paper_number': 'Paper-I',
        'paper_subject': 'General English',
        'display_title': 'JE (Civil) P&E (Oct 2026) — Paper I (General English)',
        'year': 2026,
        'month': 'October',
        'collections': [('junior-engineer', 2)],
        'default_subject': ('english', 'English'),
    },
    {
        'file': 'direct/je-civil-under-pe-oct-2026-paper-ii-gk-.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-je-civil-under-pe-deptt-2026.pdf',
        'key_page': 2,
        'expected_keys': 100,
        'exam_type': 'Direct_NG',
        'exam_name': 'Junior Engineer (Civil) under Power & Electricity Dept., Oct 2026',
        'paper_number': 'Paper-II',
        'paper_subject': 'General Knowledge',
        'display_title': 'JE (Civil) P&E (Oct 2026) — Paper II (General Knowledge)',
        'year': 2026,
        'month': 'October',
        'collections': [('junior-engineer', 2)],
        'default_subject': ('general-knowledge', 'General Knowledge'),
    },
    {
        'file': 'direct/je-civil-under-pe-oct-2026-paper-iii-technical-.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-je-civil-under-pe-deptt-2026.pdf',
        'key_page': 3,
        'expected_keys': 100,
        'exam_type': 'Direct_NG',
        'exam_name': 'Junior Engineer (Civil) under Power & Electricity Dept., Oct 2026',
        'paper_number': 'Paper-III',
        'paper_subject': 'Civil Engineering Technical Paper-III',
        'display_title': 'JE (Civil) P&E (Oct 2026) — Paper III (Technical)',
        'year': 2026,
        'month': 'October',
        'collections': [('junior-engineer', 2)],
        'default_subject': ('civil-engineering', 'Civil Engineering'),
    },
    {
        'file': 'direct/je-civil-under-pe-oct-2026-paper-iv-technical-.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-je-civil-under-pe-deptt-2026.pdf',
        'key_page': 4,
        'expected_keys': 100,
        'exam_type': 'Direct_NG',
        'exam_name': 'Junior Engineer (Civil) under Power & Electricity Dept., Oct 2026',
        'paper_number': 'Paper-IV',
        'paper_subject': 'Civil Engineering Technical Paper-IV',
        'display_title': 'JE (Civil) P&E (Oct 2026) — Paper IV (Technical)',
        'year': 2026,
        'month': 'October',
        'collections': [('junior-engineer', 2)],
        'default_subject': ('civil-engineering', 'Civil Engineering'),
    },
    # MVI under Transport Dept., Oct-2026
    {
        'file': 'direct/mvi-oct-2026-paper-i-gen-english.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-motor-vehicle-inspector-mvi-under-transport-deptt-2026.pdf',
        'key_page': 1,
        'expected_keys': 60,
        'exam_type': 'Direct_NG',
        'exam_name': 'Motor Vehicle Inspector (MVI) under Transport Dept., Oct 2026',
        'paper_number': 'Paper-I',
        'paper_subject': 'General English',
        'display_title': 'MVI Transport (Oct 2026) — Paper I (General English)',
        'year': 2026,
        'month': 'October',
        'collections': [('motor-vehicle-inspector', 2)],
        'default_subject': ('english', 'English'),
    },
    {
        'file': 'direct/mvi-oct-2026-paper-ii-general-knowledge.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-motor-vehicle-inspector-mvi-under-transport-deptt-2026.pdf',
        'key_page': 2,
        'expected_keys': 100,
        'exam_type': 'Direct_NG',
        'exam_name': 'Motor Vehicle Inspector (MVI) under Transport Dept., Oct 2026',
        'paper_number': 'Paper-II',
        'paper_subject': 'General Knowledge',
        'display_title': 'MVI Transport (Oct 2026) — Paper II (General Knowledge)',
        'year': 2026,
        'month': 'October',
        'collections': [('motor-vehicle-inspector', 2)],
        'default_subject': ('general-knowledge', 'General Knowledge'),
    },
    {
        'file': 'direct/mvi-oct-2026-paper-iii-mechanical.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-motor-vehicle-inspector-mvi-under-transport-deptt-2026.pdf',
        'key_page': 3,
        'expected_keys': 100,
        'exam_type': 'Direct_NG',
        'exam_name': 'Motor Vehicle Inspector (MVI) under Transport Dept., Oct 2026',
        'paper_number': 'Paper-III',
        'paper_subject': 'Mechanical Engineering',
        'display_title': 'MVI Transport (Oct 2026) — Paper III (Mechanical)',
        'year': 2026,
        'month': 'October',
        'collections': [('motor-vehicle-inspector', 2)],
        'default_subject': ('mechanical-engineering', 'Mechanical Engineering'),
    },
    {
        'file': 'direct/mvi-oct-2026-paper-iv-mechanical.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-motor-vehicle-inspector-mvi-under-transport-deptt-2026.pdf',
        'key_page': 4,
        'expected_keys': 100,
        'exam_type': 'Direct_NG',
        'exam_name': 'Motor Vehicle Inspector (MVI) under Transport Dept., Oct 2026',
        'paper_number': 'Paper-IV',
        'paper_subject': 'Mechanical Engineering Paper-IV',
        'display_title': 'MVI Transport (Oct 2026) — Paper IV (Mechanical)',
        'year': 2026,
        'month': 'October',
        'collections': [('motor-vehicle-inspector', 2)],
        'default_subject': ('mechanical-engineering', 'Mechanical Engineering'),
    },
    {
        'file': 'direct/mvi-oct-2026-paper-iii-automobile.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-motor-vehicle-inspector-mvi-under-transport-deptt-2026.pdf',
        'key_page': 5,
        'expected_keys': 100,
        'exam_type': 'Direct_NG',
        'exam_name': 'Motor Vehicle Inspector (MVI) under Transport Dept., Oct 2026',
        'paper_number': 'Paper-III',
        'paper_subject': 'Automobile Engineering',
        'display_title': 'MVI Transport (Oct 2026) — Paper III (Automobile)',
        'year': 2026,
        'month': 'October',
        'collections': [('motor-vehicle-inspector', 2)],
        'default_subject': ('mechanical-engineering', 'Mechanical Engineering'),
    },
    {
        'file': 'direct/mvi-oct-2026-paper-iv-automobile.pdf',
        'key_file': 'answer_keys/provisional-answer-key-of-motor-vehicle-inspector-mvi-under-transport-deptt-2026.pdf',
        'key_page': 6,
        'expected_keys': 100,
        'exam_type': 'Direct_NG',
        'exam_name': 'Motor Vehicle Inspector (MVI) under Transport Dept., Oct 2026',
        'paper_number': 'Paper-IV',
        'paper_subject': 'Automobile Engineering Paper-IV',
        'display_title': 'MVI Transport (Oct 2026) — Paper IV (Automobile)',
        'year': 2026,
        'month': 'October',
        'collections': [('motor-vehicle-inspector', 2)],
        'default_subject': ('mechanical-engineering', 'Mechanical Engineering'),
    },
]


def pdftotext_layout(rel: str) -> str:
    return subprocess.run(
        ['pdftotext', '-layout', str(BASE / rel), '-'],
        capture_output=True,
        text=True,
        check=True,
    ).stdout


def pdf_page_count(rel: str) -> int:
    out = subprocess.run(['pdfinfo', str(BASE / rel)], capture_output=True, text=True, check=True).stdout
    m = re.search(r'^Pages:\s+(\d+)', out, re.M)
    return int(m.group(1)) if m else 0


def parse_questions(rel: str) -> list[dict]:
    raw = pdftotext_layout(rel)
    lines = []
    for line in raw.splitlines():
        s = line.strip()
        if re.match(r'^-\s*\d+\s*-$', s):
            continue
        if re.match(r'^Paper-[IVX]+.*$', s, re.I) and len(s) < 35:
            continue
        lines.append(line)
    text = '\n'.join(lines)

    # Determine whether PART-B / SECTION-B is the MCQ section or Descriptive section
    m_sb = re.search(r'(?im)^\s*(?:SECTION|PART)\s*[-–]?\s*B\b.*$', text)
    if m_sb:
        hdr_line = m_sb.group(0).upper()
        after_b = text[m_sb.start():]
        before_b = text[:m_sb.start()]
        if 'MULTIPLE CHOICE' in hdr_line or 'OMR' in after_b[:400].upper() or '(a)' not in before_b:
            text = after_b
        else:
            text = before_b

    directions: dict[int, str] = {}
    dir_pat = re.compile(
        r'(?is)Directions?\s*\(\s*Question\s*Nos?\.?\s*(\d+)\s*(?:[-–]|to)\s*(\d+)\s*\)\s*:?\s*(.+?)(?=\n\s*\d{1,3}\.\s+)'
    )
    for dm in dir_pat.finditer(text):
        lo, hi = int(dm.group(1)), int(dm.group(2))
        dtxt = re.sub(r'\s+', ' ', dm.group(3)).strip()
        for qn in range(lo, hi + 1):
            directions[qn] = dtxt

    q_pat = re.compile(r'(?m)^\s*(\d{1,3})\.\s+')
    matches = list(q_pat.finditer(text))
    opt_first = re.search(r'\(a\)', text)
    start_pos = 0
    if opt_first:
        prior = [m for m in matches if m.start() < opt_first.start() and int(m.group(1)) == 1]
        if prior:
            start_pos = prior[-1].start()

    matches = [m for m in matches if m.start() >= start_pos]
    seq = []
    expected = 0
    for m in matches:
        num = int(m.group(1))
        if num == expected + 1 or (expected > 0 and expected < num <= expected + 5):
            seq.append((num, m.start(), m.end()))
            expected = num

    questions = []
    for idx, (num, _st, en) in enumerate(seq):
        end_pos = seq[idx + 1][1] if idx + 1 < len(seq) else len(text)
        block = text[en:end_pos]
        block = re.split(r'(?im)^\s*Directions?\s*\(\s*Question', block, maxsplit=1)[0]
        block = re.split(r'(?im)^\s*(?:SECTION|PART)\s*[-–]?\s*[A-Z]\b', block, maxsplit=1)[0]

        opt_m = list(re.finditer(r'(?:^|\s)\(([a-d])\)\s*', block))
        chosen = None
        for i in range(len(opt_m) - 3):
            if [opt_m[i + k].group(1) for k in range(4)] == ['a', 'b', 'c', 'd']:
                chosen = opt_m[i : i + 4]
        if not chosen:
            continue

        stem = re.sub(r'\s+', ' ', block[: chosen[0].start()]).strip()
        opts = []
        for k in range(4):
            o_start = chosen[k].end()
            o_end = chosen[k + 1].start() if k < 3 else len(block)
            opt_txt = re.sub(r'\s+', ' ', block[o_start:o_end]).strip()
            opts.append(opt_txt)

        if stem and all(opts):
            questions.append({
                'qnum': num,
                'question': stem,
                'options': opts,
                'direction': directions.get(num, ''),
            })
    return questions


def parse_key_page(rel: str, page_num: int, expected_total: int) -> tuple[dict[int, str], list[int]]:
    txt = pdftotext_layout(rel)
    pages = txt.split('\f')
    pg = pages[page_num - 1]
    hits_all = []
    for li, line in enumerate(pg.splitlines()):
        for h in re.finditer(r'[\(\[\{tI1]\s*[,.;\']?\s*([A-Da-d])\s*[\)\]\}]', line):
            letter = h.group(1).upper()
            pre = line[max(0, h.start() - 14) : h.start()].strip()
            if re.search(r'[A-Za-z]{4,}', pre):
                continue
            hits_all.append((h.start(), li, pre, letter))
    if not hits_all:
        return {}, []
    xs = sorted(h[0] for h in hits_all)
    clusters = [[xs[0]]]
    for x in xs[1:]:
        if x - clusters[-1][-1] > 8:
            clusters.append([x])
        else:
            clusters[-1].append(x)
    col_centers = [sum(c) / len(c) for c in clusters if len(c) >= 10]
    cols: list[list[tuple[int, str, str]]] = [[] for _ in col_centers]
    for xpos, li, pre, letter in hits_all:
        ci = min(range(len(col_centers)), key=lambda i: abs(xpos - col_centers[i]))
        if abs(xpos - col_centers[ci]) <= 10:
            cols[ci].append((li, pre, letter))

    col_lens = [len(c) for c in cols]
    # Strict safety: only assign sequential numbers to columns with exact expected length
    per_col = expected_total // len(cols) if cols else 0
    key_map: dict[int, str] = {}
    for ci, col in enumerate(cols):
        col.sort(key=lambda t: t[0])
        if len(col) == per_col:
            for row_i, (_li, _pre, letter) in enumerate(col, 1):
                key_map[ci * per_col + row_i] = letter
    return key_map, col_lens


def sql_str(s: str | None) -> str:
    if s is None:
        return 'NULL'
    return "'" + s.replace("'", "''") + "'"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--out-sql', default='/tmp/batch1_2026_import.sql')
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    sql: list[str] = ['BEGIN;']
    total_papers = 0
    total_mcqs = 0
    total_keyed = 0

    for spec in PAPER_SPECS:
        rel = spec['file']
        qs = parse_questions(rel)
        key_map, col_lens = parse_key_page(spec['key_file'], spec['key_page'], spec['expected_keys'])
        matched = sum(1 for q in qs if q['qnum'] in key_map)
        total_papers += 1
        total_mcqs += len(qs)
        total_keyed += matched
        print(
            f"{spec['display_title']:56s} | qs={len(qs):3d} | keys={len(key_map):3d}/{spec['expected_keys']:3d} "
            f"cols={col_lens} | keyed={matched:3d}"
        )

        paper_id = f"intake/batch1_2026_direct/{rel}"
        pdf_url = f"/papers/{paper_id}"
        pdf_bytes = (BASE / rel).stat().st_size
        pages = pdf_page_count(rel)

        sql.append(
            f"INSERT INTO papers(id, exam_type, exam_name, paper_number, paper_subject, year, month, kind, "
            f"pdf_path, pdf_url, page_count, pdf_bytes, exam_scope_id) VALUES ("
            f"{sql_str(paper_id)}, {sql_str(spec['exam_type'])}, {sql_str(spec['exam_name'])}, "
            f"{sql_str(spec['paper_number'])}, {sql_str(spec['paper_subject'])}, {spec['year']}, "
            f"{sql_str(spec['month'])}, 'mcq', {sql_str(paper_id)}, {sql_str(pdf_url)}, "
            f"{pages}, {pdf_bytes}, 'mizoram-recruitment') ON CONFLICT (id) DO NOTHING;"
        )

        for col_id, ver in spec['collections']:
            sql.append(
                f"INSERT INTO collection_papers(collection_id, version, paper_id, as_mock, display_title, "
                f"allow_browse, allow_practice, rule_source) VALUES ("
                f"{sql_str(col_id)}, {ver}, {sql_str(paper_id)}, true, {sql_str(spec['display_title'])}, "
                f"true, true, 'paper-instructions') ON CONFLICT (collection_id, version, paper_id) DO NOTHING;"
            )

        for q in qs:
            qn = q['qnum']
            letter = key_map.get(qn)
            ans_idx = LETTER_TO_IDX[letter] if letter else None
            ans_text = q['options'][ans_idx] if ans_idx is not None else None
            ans_source = 'key' if ans_idx is not None else 'none'

            sig = hashlib.sha256(
                (q['question'].lower() + '|' + '|'.join(o.lower() for o in q['options'])).encode()
            ).hexdigest()[:16]
            cq_id = f"cq_{sig}"
            app_sig = hashlib.sha256(f"{paper_id}#{qn}".encode()).hexdigest()[:16]
            app_id = f"app_2026_{app_sig}"
            opts_json = json.dumps(q['options'], ensure_ascii=False)
            direction = q['direction'] or None

            subj_id, subj_label = spec['default_subject']
            if 'split_subject_after' in spec and qn > spec['split_subject_after'][0]:
                subj_id, subj_label = spec['split_subject_after'][1]

            sql.append(
                f"INSERT INTO canonical_questions(id, type, question, options, answer_text, "
                f"answer_source, direction, subject, first_year, last_year, status) VALUES ("
                f"{sql_str(cq_id)}, 'mcq', {sql_str(q['question'])}, {sql_str(opts_json)}::jsonb, "
                f"{sql_str(ans_text)}, {sql_str(ans_source)}, "
                f"{sql_str(direction)}, {sql_str(subj_label)}, {spec['year']}, {spec['year']}, 'live') "
                f"ON CONFLICT (id) DO NOTHING;"
            )
            sql.append(
                f"INSERT INTO appearances(id, paper_id, canonical_id, qnum, type, question, options, "
                f"answer_index, answer_source, direction, subject, is_primary) VALUES ("
                f"{sql_str(app_id)}, {sql_str(paper_id)}, {sql_str(cq_id)}, {sql_str(str(qn))}, 'mcq', "
                f"{sql_str(q['question'])}, {sql_str(opts_json)}::jsonb, "
                f"{'NULL' if ans_idx is None else ans_idx}, {sql_str(ans_source)}, "
                f"{sql_str(direction)}, {sql_str(subj_label)}, true) ON CONFLICT (id) DO NOTHING;"
            )
            sql.append(
                f"INSERT INTO question_classifications(question_id, subject_id, subject_label, "
                f"taxonomy_version, source, review_status, is_primary) VALUES ("
                f"{sql_str(cq_id)}, {sql_str(subj_id)}, {sql_str(subj_label)}, '2.2', 'manual', 'approved', true) "
                f"ON CONFLICT DO NOTHING;"
            )

    sql.append('COMMIT;')
    print(f"\nSUMMARY: {total_papers} papers | {total_mcqs} parsed MCQs | {total_keyed} keyed with Official Provisional Key")
    if not args.dry_run:
        Path(args.out_sql).write_text('\n'.join(sql) + '\n')
        print(f"Wrote SQL to {args.out_sql} ({len(sql)} statements)")


if __name__ == '__main__':
    main()

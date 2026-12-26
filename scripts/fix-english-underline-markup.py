#!/usr/bin/env python3
"""Deterministically restore `question_markup` (`<u>...</u>`, `<em>...</em>`,
`<strong>...</strong>`) for live English questions where the prompt explicitly
quotes the target word/phrase (e.g. "Name the Part of Speech of the underlined
word 'Alas'"), without altering `canonical_questions.question`.

Ambiguous questions (where the target span is not quoted in the prompt) are
left untouched and summarized by paper/category for PDF visual verification.

Usage:
  python3 scripts/fix-english-underline-markup.py --dry-run
  python3 scripts/fix-english-underline-markup.py --apply
"""
from __future__ import annotations

import argparse
import html
import os
import re
import sys

import psycopg
from psycopg.rows import dict_row

QUOTED_TARGET_RE = re.compile(
    r"""(?P<style>underlined|italicis\w*|italiciz\w*|in\s+italics|bold(?:ed)?|in\s+bold|highlighted)\s+
        (?:word|phrase|part|expression|idiom|verb|noun|adjective|adverb|clause|preposition|conjunction|pronoun|gerund|term)s?
        \s*[:\-–—]?\s*
        ['"‘“](?P<target>[^'"’”]{1,70})['"’”]""",
    re.I | re.X,
)


def tag_for_style(style: str) -> str:
    s = style.lower()
    if 'italic' in s:
        return 'em'
    if 'bold' in s:
        return 'strong'
    return 'u'


def build_deterministic_markup(question: str) -> tuple[str, str, str] | None:
    """Return `(markup, target, tag)` if the prompt unambiguously quotes its target span."""
    m = QUOTED_TARGET_RE.search(question)
    if not m:
        return None
    target = m.group('target').strip()
    if not target:
        return None
    tag = tag_for_style(m.group('style'))

    # Search for the target OUTSIDE the matched instruction span so we underline
    # the occurrence in the actual sentence, not the quote inside the instruction.
    inst_start, inst_end = m.span()
    before = question[:inst_start]
    after = question[inst_end:]

    pattern = re.compile(r'(?<!\w)' + re.escape(target) + r'(?!\w)', re.I)

    def wrap_first(segment: str) -> str | None:
        hit = pattern.search(segment)
        if not hit:
            return None
        s, e = hit.span()
        return (
            html.escape(segment[:s])
            + f'<{tag}>{html.escape(segment[s:e])}</{tag}>'
            + html.escape(segment[e:])
        )

    # Prefer occurrence before the instruction (e.g. "Alas! He is dead. Name ... 'Alas'."),
    # otherwise after (e.g. "Name ... 'Alas': Alas! He is dead.").
    wrapped_before = wrap_first(before)
    if wrapped_before is not None:
        markup = wrapped_before + html.escape(question[inst_start:])
        return markup, target, tag

    wrapped_after = wrap_first(after)
    if wrapped_after is not None:
        markup = html.escape(question[:inst_end]) + wrapped_after
        return markup, target, tag

    return None


def main() -> int:
    parser = argparse.ArgumentParser(description='Restore deterministic underline/bold/italic markup on English questions.')
    parser.add_argument('--apply', action='store_true', help='Write question_markup updates to PostgreSQL')
    parser.add_argument('--limit', type=int, default=1000)
    args = parser.parse_args()

    dsn = os.environ.get('DATABASE_URL') or ''
    if not dsn and not os.environ.get('PGDATABASE'):
        print('ERROR: Set DATABASE_URL or PGHOST/PGUSER/PGPASSWORD/PGDATABASE.', file=sys.stderr)
        return 2

    with psycopg.connect(dsn, row_factory=dict_row) as conn:
        rows = conn.execute(
            """SELECT q.id, q.question, q.direction
                 FROM canonical_questions q
                WHERE q.status = 'live'
                  AND q.id IN (SELECT question_id FROM question_classifications WHERE subject_id = 'english')
                  AND (q.question ~* '\\y(underlined|italicis|italiciz|bold|italics|highlighted)\\y'
                       OR COALESCE(q.direction, '') ~* '\\y(underlined|italicis|italiciz|bold|italics|highlighted)\\y')
                  AND (q.question_markup IS NULL OR q.question_markup !~* '(<(u|em|i|strong|b|mark)|\\*\\*|__)')
                ORDER BY q.id
                LIMIT %s""",
            (args.limit,),
        ).fetchall()

        fixable: list[tuple[str, str, str, str]] = []
        remaining = 0
        for r in rows:
            res = build_deterministic_markup(r['question'])
            if res:
                markup, target, tag = res
                fixable.append((r['id'], markup, target, tag))
            else:
                remaining += 1

        print(f'Scanned {len(rows)} English missing-markup questions: deterministic_fixable={len(fixable)}, needs_pdf_or_review={remaining}')
        for qid, markup, target, tag in fixable[:6]:
            print(f'  sample {qid} (<{tag}>{target}</{tag}>): {markup[:130]}')

        if not args.apply:
            print('Dry-run only. Re-run with --apply to write updates.')
            return 0

        with conn.transaction():
            for qid, markup, _, _ in fixable:
                conn.execute(
                    'UPDATE canonical_questions SET question_markup = %s WHERE id = %s',
                    (markup, qid),
                )
                conn.execute(
                    """UPDATE appearances
                          SET question_markup = %s
                        WHERE canonical_id = %s
                          AND (question_markup IS NULL OR question_markup = '')""",
                    (markup, qid),
                )
        print(f'Applied question_markup to {len(fixable)} canonical questions (and synced empty appearances).')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

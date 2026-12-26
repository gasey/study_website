#!/usr/bin/env python3
"""
High-precision concept-level subtopic classifier for live MPSC questions across
Arithmetic, Verbal Reasoning, English Grammar, and English Vocabulary.

Only fills NULL/empty subtopic_id rows (never overwrites existing human-reviewed
subtopics). Supports --dry-run (default) with per-subtopic sample auditing and
--apply to commit updates cleanly in a single transaction.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict

import psycopg

# (subtopic_id, subtopic_label, compiled_regex) — ordered most-specific first
ARITHMETIC_RULES: list[tuple[str, str, re.Pattern[str]]] = [
    (
        "mathematics/arithmetic/hcf-and-lcm",
        "HCF & LCM",
        re.compile(r"\b(?:h\.?c\.?f\.?|l\.?c\.?m\.?|g\.?c\.?d\.?|highest\s+common\s+factor|least\s+common\s+multiple|greatest\s+common\s+divisor)\b", re.I),
    ),
    (
        "mathematics/arithmetic/simple-and-compound-interest",
        "Simple & Compound Interest",
        re.compile(r"\b(?:simple\s+interest|compound\s+interest|compounded\s+(?:annually|half[- ]?yearly|quarterly)|per\s+annum|p\.?\s*a\.?|principal\s+amount|rate\s+of\s+interest|interest\s+earned|doubles\s+itself\s+in\s+\d+\s+years|trebles\s+itself)\b", re.I),
    ),
    (
        "mathematics/arithmetic/time-and-work",
        "Time, Work & Pipes",
        re.compile(r"\b(?:pipe[s]?\s+(?:a|b|can|fill|empty)|cistern|tank\s+(?:in|can\s+be\s+filled)|tap[s]?\s+(?:can\s+fill|fill)|complete\s+(?:a|the)\s+(?:work|job|piece\s+of\s+work)|finish\s+(?:the|a)\s+(?:work|job)|working\s+together|can\s+do\s+(?:a|the)\s+(?:piece\s+of\s+)?work|men\s+(?:can\s+do|complete|finish|working)\b|\bdays\s+working\s+\d+\s+hours)\b", re.I),
    ),
    (
        "mathematics/arithmetic/time-speed-distance",
        "Time, Speed, Distance & Trains",
        re.compile(r"\b(?:km\s*/\s*h|km/hr|kmph|m/s|m/sec|train[s]?\s+(?:running|moving|crosses|passes|of\s+length|\d+\s*m)|platform\s+of\s+length|downstream|upstream|still\s+water|boat\s+(?:rows|goes|travels|speed)|speed\s+of\s+(?:the\s+)?(?:stream|current|boat|train|car|bus)|average\s+speed|covers?\s+(?:a\s+)?distance|relative\s+speed)\b", re.I),
    ),
    (
        "mathematics/arithmetic/averages",
        "Averages",
        re.compile(r"\b(?:average\s+age\s+of|average\s+(?:of|weight|height|score|marks|runs|salary|income|temperature|number)|mean\s+of\s+(?:the\s+)?(?:first|following|\d+)|batting\s+average)\b", re.I),
    ),
    (
        "mathematics/arithmetic/ages",
        "Problems on Ages",
        re.compile(r"\b(?:present\s+age|ratio\s+of\s+(?:their\s+)?ages|years?\s+(?:ago|hence|older|younger)|father(?:'s)?\s+age|mother(?:'s)?\s+age|son(?:'s)?\s+age|daughter(?:'s)?\s+age|sum\s+of\s+(?:the\s+)?ages|age\s+of\s+(?:the\s+)?(?:father|mother|son|boy|man|woman|teacher|wife))\b", re.I),
    ),
    (
        "mathematics/arithmetic/mixtures-and-alligation",
        "Mixtures & Alligation",
        re.compile(r"\b(?:alligation|mixture\s+of|milk\s+and\s+water|water\s+and\s+milk|alcohol\s+and\s+water|alloy\s+contains|litres?\s+of\s+(?:milk|water|mixture|acid)|mixed\s+in\s+the\s+ratio)\b", re.I),
    ),
    (
        "mathematics/arithmetic/partnership",
        "Partnership",
        re.compile(r"\b(?:partnership|started\s+a\s+business\s+(?:by\s+)?investing|invested\s+(?:rs\.?|₹|\d)|share\s+in\s+(?:the\s+)?(?:annual\s+)?profit|sleeping\s+partner|working\s+partner)\b", re.I),
    ),
    (
        "mathematics/arithmetic/discount",
        "Discount & Marked Price",
        re.compile(r"\b(?:marked\s+price|list\s+price|printed\s+price|successive\s+discounts?|single\s+discount|trade\s+discount|after\s+(?:a\s+)?discount\s+of|allowing\s+(?:a\s+)?discount)\b", re.I),
    ),
    (
        "mathematics/arithmetic/profit-and-loss",
        "Profit and Loss",
        re.compile(r"\b(?:cost\s+price|selling\s+price|profit\s+(?:percent|percentage|of|%)|loss\s+(?:percent|percentage|of|%)|gain\s+(?:percent|percentage|of|%)|dishonest\s+(?:dealer|shopkeeper)|false\s+weight|sells?\s+(?:an?\s+article|it)\s+(?:at|for)\s+(?:a\s+)?(?:profit|loss|gain)|bought\s+(?:for|at)\s+(?:rs\.?|₹))\b", re.I),
    ),
    (
        "mathematics/arithmetic/sequences-and-progressions",
        "Sequences & Progressions",
        re.compile(r"\b(?:arithmetic\s+progression|geometric\s+progression|\ba\.?p\.?\b|\bg\.?p\.?\b|nth\s+term|common\s+difference|common\s+ratio|sum\s+of\s+(?:the\s+)?first\s+\d+\s+(?:natural|odd|even|terms))\b", re.I),
    ),
    (
        "mathematics/arithmetic/ratio-and-proportion",
        "Ratio and Proportion",
        re.compile(r"\b(?:in\s+the\s+ratio|ratio\s+(?:of|between)|mean\s+proportional|third\s+proportional|fourth\s+proportional|directly\s+proportional|inversely\s+proportional|divided\s+among\s+.*ratio|a\s*:\s*b\s*=)\b", re.I),
    ),
    (
        "mathematics/arithmetic/percentages",
        "Percentages",
        re.compile(r"(?:\bpercentage\b|\bpercent\b|\bper\s+cent\b|\d+\s*%\s+of\b|increased\s+by\s+\d+\s*%|decreased\s+by\s+\d+\s*%|passed\s+in\s+.*%|population\s+of\s+a\s+(?:town|village|city).*%|votes?\s+polled)", re.I),
    ),
    (
        "mathematics/arithmetic/simplification",
        "Simplification (BODMAS)",
        re.compile(r"(?:\bsimplify\b|\bevaluate\b|\bvalue\s+of\s+[\(\[\d√]|\bfind\s+the\s+value\s+of\b.*\d+\s*[+\-×÷*/]|\bbodmas\b|^\s*[\d\(\[]+\s*[+\-×÷*/]\s*[\d\(\[]+)", re.I),
    ),
    (
        "mathematics/arithmetic/number-system",
        "Number System, Surds & Roots",
        re.compile(r"\b(?:prime\s+number|composite\s+number|coprime|co-prime|divisible\s+by|remainder\s+when|unit(?:'s)?\s+digit|square\s+root|cube\s+root|surd|rational\s+number|irrational\s+number|roman\s+numeral|place\s+value|face\s+value|natural\s+numbers?|whole\s+numbers?|consecutive\s+(?:even|odd|integers?|numbers?)|sum\s+of\s+(?:the\s+)?digits|two[- ]digit\s+number|three[- ]digit\s+number|fraction|decimal|smallest\s+number\s+which|largest\s+(?:\d+-digit\s+)?number)\b", re.I),
    ),
]

REASONING_RULES: list[tuple[str, str, re.Pattern[str]]] = [
    (
        "reasoning-and-aptitude/verbal-reasoning/coding-decoding",
        "Coding-Decoding",
        re.compile(r"\b(?:in\s+a\s+certain\s+code|code\s+language|coded\s+as|is\s+written\s+as\s+['\"]?[A-Z0-9]{2,}|decod(?:e|ing)|coding|stands\s+for\s+['\"]?[a-z]+['\"]?.*means)\b", re.I),
    ),
    (
        "reasoning-and-aptitude/verbal-reasoning/blood-relations",
        "Blood Relations",
        re.compile(r"\b(?:pointing\s+to\s+(?:a|the)\s+(?:man|woman|boy|girl|lady|photograph|person)|how\s+is\s+[A-Z]\s+related\s+to|related\s+to\s+(?:the\s+)?(?:man|woman|boy|girl|lady|[A-Z])|maternal\s+(?:uncle|aunt|grandfather)|paternal\s+(?:uncle|aunt)|brother[- ]in[- ]law|sister[- ]in[- ]law|father(?:'s)?\s+(?:only\s+)?(?:son|daughter|brother|sister)|mother(?:'s)?\s+(?:only\s+)?(?:son|daughter|brother|sister)|blood\s+relation)\b", re.I),
    ),
    (
        "reasoning-and-aptitude/verbal-reasoning/direction-sense",
        "Direction Sense",
        re.compile(r"\b(?:walks?\s+\d+\s*(?:m|km|metres?|meters?)\s+(?:towards\s+)?(?:north|south|east|west)|facing\s+(?:north|south|east|west)|turns?\s+(?:to\s+his\s+|to\s+her\s+)?(?:left|right)\s+and\s+(?:walks?|moves?|goes?)|north[- ]?east|north[- ]?west|south[- ]?east|south[- ]?west|starting\s+point|in\s+which\s+direction\s+is|shadow\s+(?:fell|falls)\s+to)\b", re.I),
    ),
    (
        "reasoning-and-aptitude/verbal-reasoning/calendar-and-clocks",
        "Calendar & Clocks",
        re.compile(r"\b(?:leap\s+year|day\s+of\s+the\s+week|what\s+day\s+(?:was|will\s+be|of\s+the\s+week)|today\s+is\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|hands?\s+of\s+a\s+clock|hour\s+hand|minute\s+hand|o['’]?clock|angle\s+between\s+the\s+(?:two\s+)?hands|clock\s+(?:gains|loses|shows)|calendar|was\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b", re.I),
    ),
    (
        "reasoning-and-aptitude/verbal-reasoning/dice-and-cubes",
        "Dice & Cubes",
        re.compile(r"\b(?:dice|die\s+is\s+thrown|opposite\s+(?:to\s+the\s+)?face|painted\s+cube|smaller\s+cubes|faces?\s+painted|unfolded\s+cube)\b", re.I),
    ),
    (
        "reasoning-and-aptitude/verbal-reasoning/syllogism-and-venn",
        "Syllogism & Venn Diagrams",
        re.compile(r"\b(?:venn\s+diagram|statements?\s*:.*conclusions?\s*:|only\s+conclusion\s+(?:i|ii|1|2)\s+follows|both\s+(?:conclusions?\s+)?(?:i|1)\s+and\s+(?:ii|2)\s+follow|neither\s+(?:i|1)\s+nor\s+(?:ii|2)\s+follows|all\s+\w+\s+are\s+\w+.*some\s+\w+\s+are|syllogism)\b", re.I | re.S),
    ),
    (
        "reasoning-and-aptitude/verbal-reasoning/ranking-and-seating",
        "Ranking & Seating Arrangement",
        re.compile(r"\b(?:sitting\s+(?:in\s+a\s+row|around\s+a\s+circular|facing\s+the\s+centre|next\s+to|to\s+the\s+(?:immediate\s+)?(?:left|right)\s+of)|seating\s+arrangement|rank(?:s|ed)?\s+\d+(?:st|nd|rd|th)\s+from\s+the\s+(?:top|bottom|left|right)|from\s+the\s+top\s+and\s+\d+(?:st|nd|rd|th)\s+from\s+the\s+bottom|taller\s+than\s+.*shorter\s+than|heavier\s+than\s+.*lighter\s+than|in\s+a\s+queue|in\s+a\s+row\s+of\s+(?:boys|girls|students|trees|persons))\b", re.I),
    ),
    (
        "reasoning-and-aptitude/verbal-reasoning/mathematical-operations",
        "Mathematical Operations",
        re.compile(r"(?:['\"‘’“”]?[+\-×÷*/]['\"‘’“”]?\s+(?:means|stands\s+for|denotes|represents)|\b(?:means|stands\s+for|denotes|represents)\s+['\"‘’“”]?[+\-×÷*/]|\binterchang(?:e|ing)\s+(?:the\s+)?(?:two\s+)?(?:signs?|numbers?)|\bmathematical\s+(?:signs?|operators?|operations?)\b)", re.I),
    ),
    (
        "reasoning-and-aptitude/verbal-reasoning/classification-odd-one-out",
        "Odd One Out (Classification)",
        re.compile(r"\b(?:odd\s+(?:one|man|word|number|letter|pair)\s+out|does\s+not\s+belong\s+to\s+the\s+group|different\s+from\s+the\s+(?:rest|other\s+three)|find\s+the\s+odd|pick\s+the\s+odd|choose\s+the\s+odd|which\s+one\s+(?:is\s+different|does\s+not\s+belong))\b", re.I),
    ),
    (
        "reasoning-and-aptitude/verbal-reasoning/analogy",
        "Analogy",
        re.compile(r"(?:\s::\s|\bis\s+related\s+to\b.*\bin\s+the\s+same\s+way\b|\banalogy\b|\bcomplete\s+the\s+analogy\b|\b[A-Za-z0-9]+\s*:\s*[A-Za-z0-9]+\s*::\s*[A-Za-z0-9]+\s*:\s*\?)", re.I),
    ),
]

ENGLISH_GRAMMAR_RULES: list[tuple[str, str, re.Pattern[str]]] = [
    (
        "english/grammar/voice",
        "Voice",
        re.compile(r"\b(?:passive\s+voice|active\s+voice|change\s+(?:the\s+)?voice|into\s+passive|into\s+active|passive\s+form\s+of)\b", re.I),
    ),
    (
        "english/grammar/reported-speech",
        "Reported Speech",
        re.compile(r"\b(?:indirect\s+speech|direct\s+speech|reported\s+speech|change\s+(?:the\s+)?narration|into\s+indirect|into\s+direct)\b", re.I),
    ),
    (
        "english/grammar/tenses",
        "Tenses",
        re.compile(r"\b(?:tense\b|present\s+perfect|past\s+perfect|future\s+perfect|present\s+continuous|past\s+continuous|simple\s+past|simple\s+present|correct\s+form\s+of\s+(?:the\s+)?verb|correct\s+verb\s+form)\b", re.I),
    ),
    (
        "english/grammar/articles",
        "Articles",
        re.compile(r"\b(?:appropriate\s+article|correct\s+article|definite\s+article|indefinite\s+article|insert\s+(?:an?\s+)?article|fill\s+.*with\s+(?:suitable\s+)?article)\b", re.I),
    ),
    (
        "english/grammar/prepositions",
        "Prepositions",
        re.compile(r"\b(?:preposition|prepositions)\b", re.I),
    ),
    (
        "english/grammar/conditionals",
        "Conditionals",
        re.compile(r"\b(?:conditional|if\s+i\s+were|had\s+he\s+\w+ed|would\s+have\s+\w+|unless\s+you)\b", re.I),
    ),
    (
        "english/grammar/modals",
        "Modal Verbs",
        re.compile(r"\b(?:modal\s+(?:verb|auxiliary)|modals)\b", re.I),
    ),
    (
        "english/grammar/conjunctions-and-connectors",
        "Conjunctions & Connectors",
        re.compile(r"\b(?:conjunction|conjunctions|connector|connectors|neither\s+.*\bnor\b|either\s+.*\bor\b|no\s+sooner\s+.*\bthan\b|hardly\s+.*\bwhen\b|scarcely\s+.*\bwhen\b|not\s+only\s+.*\bbut\s+also\b|although\s+.*\byet\b)\b", re.I),
    ),
    (
        "english/grammar/subject-verb-agreement",
        "Subject-Verb Agreement",
        re.compile(r"\b(?:subject[- ]verb\s+agreement|concord|agrees\s+with\s+the\s+subject)\b", re.I),
    ),
    (
        "english/grammar/parts-of-speech",
        "Parts of Speech",
        re.compile(r"\b(?:part\s+of\s+speech|parts\s+of\s+speech|underline(?:d)?\s+word\s+is\s+(?:a|an)\s+(?:noun|verb|adjective|adverb|pronoun)|identify\s+the\s+(?:noun|verb|adjective|adverb|pronoun|gerund|participle|infinitive)|comparative\s+degree|superlative\s+degree|plural\s+form\s+of|feminine\s+gender|masculine\s+gender|question\s+tag)\b", re.I),
    ),
]

ENGLISH_VOCAB_RULES: list[tuple[str, str, re.Pattern[str]]] = [
    (
        "english/vocabulary/idioms-and-phrases",
        "Idioms and Phrases",
        re.compile(r"\b(?:idiom|idioms|proverb|phrasal\s+verb|phrase\s+['\"]|meaning\s+of\s+the\s+(?:idiom|phrase|expression))\b", re.I),
    ),
    (
        "english/vocabulary/one-word-substitution",
        "One-Word Substitution",
        re.compile(r"\b(?:one[- ]word\s+substitut|substitute\s+for|single\s+word\s+for|a\s+person\s+who\s+|a\s+place\s+where\s+|one\s+who\s+|fear\s+of\s+|study\s+of\s+|killing\s+of\s+|murder\s+of\s+)\b", re.I),
    ),
    (
        "english/vocabulary/antonyms",
        "Antonyms",
        re.compile(r"\b(?:antonym|opposite\s+in\s+meaning|opposite\s+of\s+the\s+word|most\s+opposite)\b", re.I),
    ),
    (
        "english/vocabulary/synonyms",
        "Synonyms",
        re.compile(r"\b(?:synonym|similar\s+in\s+meaning|nearest\s+in\s+meaning|closest\s+in\s+meaning|same\s+meaning\s+as)\b", re.I),
    ),
]

# Secondary option-based English grammar cues (when options are purely articles, prepositions, or modals)
ARTICLES_SET = {"a", "an", "the", "no article", "none", "zero article", "x", "-"}
PREPOSITIONS_SET = {
    "in", "on", "at", "by", "for", "from", "to", "of", "with", "into", "onto",
    "upon", "over", "under", "between", "among", "through", "across", "against",
    "about", "after", "before", "since", "during", "beside", "besides", "off",
    "out", "up", "down", "without", "within", "towards", "toward", "behind", "around",
}
MODALS_SET = {"can", "could", "may", "might", "must", "shall", "should", "will", "would", "ought to", "need", "dare", "used to"}


def classify_row(topic_id: str, question: str, direction: str | None, options: list) -> tuple[str, str] | None:
    text = f"{direction or ''} {question or ''}".strip()
    opt_strs = [str(o or "").strip().lower() for o in (options or []) if o]

    if topic_id == "mathematics/arithmetic":
        for sid, label, rx in ARITHMETIC_RULES:
            if rx.search(text):
                return sid, label
        return None

    if topic_id == "reasoning-and-aptitude/verbal-reasoning":
        for sid, label, rx in REASONING_RULES:
            if rx.search(text):
                return sid, label
        return None

    if topic_id == "english/grammar":
        for sid, label, rx in ENGLISH_GRAMMAR_RULES:
            if rx.search(text):
                return sid, label
        if len(opt_strs) >= 3:
            if all(o in ARTICLES_SET for o in opt_strs):
                return "english/grammar/articles", "Articles"
            if all(o in PREPOSITIONS_SET for o in opt_strs):
                return "english/grammar/prepositions", "Prepositions"
            if all(o in MODALS_SET for o in opt_strs):
                return "english/grammar/modals", "Modal Verbs"
        return None

    if topic_id == "english/vocabulary":
        for sid, label, rx in ENGLISH_VOCAB_RULES:
            if rx.search(text):
                return sid, label
        return None

    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dsn", default="dbname=mpsc")
    ap.add_argument("--apply", action="store_true", help="Commit updates to Postgres")
    ap.add_argument("--samples", type=int, default=2, help="Print N sample stems per subtopic")
    args = ap.parse_args()

    target_topics = (
        "mathematics/arithmetic",
        "reasoning-and-aptitude/verbal-reasoning",
        "english/grammar",
        "english/vocabulary",
    )

    with psycopg.connect(args.dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """SELECT qc.question_id, qc.topic_id, q.question, q.direction, q.options
                     FROM question_classifications qc
                     JOIN canonical_questions q ON q.id = qc.question_id
                    WHERE qc.review_status = 'approved'
                      AND q.status IN ('live', 'held')
                      AND qc.topic_id = ANY(%s)
                      AND COALESCE(qc.subtopic_id, '') = ''""",
                (list(target_topics),),
            )
            rows = cur.fetchall()

        counts = Counter()
        by_topic = Counter()
        totals = Counter()
        samples: dict[str, list[str]] = defaultdict(list)
        updates: list[tuple[str, str, str]] = []

        for qid, topic_id, qtext, direction, opts in rows:
            totals[topic_id] += 1
            hit = classify_row(topic_id, qtext or "", direction, opts if isinstance(opts, list) else [])
            if hit:
                sid, label = hit
                counts[sid] += 1
                by_topic[topic_id] += 1
                updates.append((sid, label, qid))
                if len(samples[sid]) < args.samples:
                    samples[sid].append(f"[{qid}] {(qtext or '')[:110].replace(chr(10), ' ')}")

        print("=== Classification Summary ===")
        for t in target_topics:
            pct = (100.0 * by_topic[t] / totals[t]) if totals[t] else 0.0
            print(f"  {t}: matched {by_topic[t]} / {totals[t]} ({pct:.1f}%)")
        print(f"  TOTAL updates: {len(updates)}\n")

        for sid, cnt in sorted(counts.items()):
            print(f"  {sid}: {cnt}")
            for s in samples[sid]:
                print(f"      e.g. {s}")

        if args.apply and updates:
            with conn.cursor() as cur:
                cur.executemany(
                    "UPDATE question_classifications SET subtopic_id = %s, subtopic_label = %s WHERE question_id = %s AND review_status = 'approved'",
                    updates,
                )
            conn.commit()
            print(f"\nAPPLIED {len(updates)} subtopic classifications.")
        elif not args.apply:
            print("\nDRY RUN ONLY (pass --apply to commit).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

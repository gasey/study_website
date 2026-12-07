"""Read-only MCQ -> draft curated word card extractor (VOCABULARY-V2 §3).

Strict invariants:
- Reads canonical_questions / appearances / v_question_paths ONLY; zero writes to bank tables.
- Writes draft materials + vocab_extraction_ledger ONLY; never auto-publishes.
- Idempotent on canonical_id: re-running never duplicates drafts or overwrites editor edits.
"""
import hashlib
import html
import re
from psycopg.types.json import Jsonb
from .curated_vocabulary import word_key
from .vocabulary_dictionary import lookup_or_fetch

RULESET_VERSION = "vocab-extract-v2.1"

_BOLD_RE = re.compile(r"\*\*([^*]{2,80})\*\*|__([^_]{2,80})__")
_HTML_SPAN_RE = re.compile(r"<(u|b|strong|i|em)\b[^>]*>([^<]{2,80})</\1>", re.IGNORECASE)
_ANY_TAG_RE = re.compile(r"<[^>]+>")
_QUOTED_RE = re.compile(r"['\"“‘]([A-Za-z][A-Za-z\s'-]{1,65}[A-Za-z])['\"”’]")
_BLANK_RE = re.compile(r"_{3,}")
_STOPWORDS = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
    "have", "has", "had", "do", "does", "did", "will", "would", "shall",
    "should", "can", "could", "may", "might", "must", "to", "of", "in",
    "on", "at", "by", "for", "with", "from", "into", "onto", "upon",
}


def strip_markup_to_plain(raw: str | None) -> str:
    if not raw:
        return ""
    s = _BOLD_RE.sub(lambda x: x.group(1) or x.group(2) or "", raw)
    s = html.unescape(_ANY_TAG_RE.sub(" ", s))
    return " ".join(s.split()).strip()


def _clean_stem_headword(stem: str) -> str | None:
    """Extract bare headword/idiom from short non-sentence stems."""
    first_line = (stem or "").strip().splitlines()[0] if (stem or "").strip() else ""
    s = " ".join((stem or "").strip().split())
    # Strip common exam prefixes
    for pat in (
        r"^(?:choose|select|find|give|pick|identify)\s+(?:the\s+)?(?:correct\s+|most\s+)?(?:alternative\s+which\s+best\s+expresses\s+the\s+meaning\s+of\s+the\s+(?:idiom/phrase|idiom|phrase|word)|word\s+(?:which|that)\s+is\s+(?:most\s+(?:nearly\s+)?|nearly\s+)?(?:opposite|nearest|similar)\s+in\s+meaning\s+(?:to|of)|meaning|synonym|antonym|nearest\s+meaning|opposite|word|idiom|phrase)\s*(?:of|for|to)?\s*(?:the\s+word)?\s*[:\-]?\s*",
        r"^.*?\b(?:most\s+nearly\s+|nearly\s+)?(?:opposite|similar|nearest)\s+in\s+meaning\s+(?:to|of)\s*(?:the\s+word)?\s*[:\-]?\s*",
        r"^(?:the\s+)?(?:synonym|antonym|meaning|opposite)\s+(?:of|for|to)\s*[:\-]?\s*",
        r"^which\s+word\s+is\s+(?:opposite|nearest|similar)\s+in\s+meaning\s+(?:of|to)\s+(?:the\s+word)?\s*[:\-]?\s*",
    ):
        s = re.sub(pat, "", s, flags=re.IGNORECASE).strip()
        first_line = re.sub(pat, "", first_line, flags=re.IGNORECASE).strip()
    m = _QUOTED_RE.search(first_line) or (_QUOTED_RE.search(s) if len(s) <= 120 else None)
    if m:
        return m.group(1).strip(" .,:;?!\"'“”‘’")
    cand = first_line.strip(" .,:;?!\"'“”‘’")
    if 2 <= len(cand) <= 45 and len(cand.split()) <= 7 and not any(w in cand.lower().split() for w in ("sentence", "following", "below", "choose")):
        return cand
    s = s.strip(" .,:;?!\"'“”‘’")
    if 2 <= len(s) <= 45 and not s.endswith("?") and len(s.split()) <= 7:
        return s
    return None


def _extract_target_from_sentence(question: str, markup: str | None) -> tuple[str | None, str | None, str | None]:
    """§3.4 Target-span rule: HTML/Markdown bold/underline/italic markup, explicit blank, or multiline quoted stem."""
    if markup:
        hm = _HTML_SPAN_RE.search(markup)
        if hm:
            span = html.unescape(hm.group(2) or "").strip(" .,:;?!\"'“”‘’")
            if 2 <= len(span) <= 65:
                plain = strip_markup_to_plain(markup)
                cloze_raw = _HTML_SPAN_RE.sub(" {{word}} ", markup, count=1)
                cloze = strip_markup_to_plain(cloze_raw)
                cloze = re.sub(r"\s+\{\{word\}\}\s+([.,:;?!])", r" {{word}}\1", cloze)
                if cloze.count("{{word}}") == 1 and len(cloze.replace("{{word}}", "").strip()) >= 12:
                    return span, plain, cloze
        m = _BOLD_RE.search(markup)
        if m:
            span = html.unescape((m.group(1) or m.group(2) or "")).strip(" .,:;?!\"'“”‘’")
            if 2 <= len(span) <= 65:
                plain = strip_markup_to_plain(markup)
                cloze_raw = _BOLD_RE.sub(" {{word}} ", markup, count=1)
                cloze = strip_markup_to_plain(cloze_raw)
                cloze = re.sub(r"\s+\{\{word\}\}\s+([.,:;?!])", r" {{word}}\1", cloze)
                if cloze.count("{{word}}") == 1 and len(cloze.replace("{{word}}", "").strip()) >= 12:
                    return span, plain, cloze
    # Multiline stem: Line 1 quotes target word, Line 2 gives context sentence containing that word
    lines = [ln.strip() for ln in (question or "").splitlines() if ln.strip()]
    if len(lines) >= 2:
        qm = _QUOTED_RE.search(lines[0])
        if qm:
            span = qm.group(1).strip(" .,:;?!\"'“”‘’")
            ctx = " ".join(lines[1:])
            if 3 <= len(span) <= 50 and re.search(rf"\b{re.escape(span)}\b", ctx, re.IGNORECASE):
                cloze = re.sub(rf"\b{re.escape(span)}\b", "{{word}}", ctx, count=1, flags=re.IGNORECASE)
                if cloze.count("{{word}}") == 1 and len(cloze.replace("{{word}}", "").strip()) >= 12:
                    return span, ctx, cloze
    if _BLANK_RE.search(question or ""):
        q_clean = " ".join((question or "").split())
        cloze = _BLANK_RE.sub("{{word}}", q_clean, count=1)
        cloze = _BLANK_RE.sub("___", cloze)
        if cloze.count("{{word}}") == 1 and len(cloze.replace("{{word}}", "").strip()) >= 12:
            return "__BLANK__", None, cloze
    return None, None, None


def _distinct_options(options: list[str], must_include: str, limit: int = 4) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    target_k = word_key(must_include)
    if not target_k:
        return []
    out.append(must_include.strip())
    seen.add(target_k)
    for opt in options:
        c = " ".join((opt or "").strip().split())
        k = word_key(c)
        if k and k not in seen and len(c) <= 400:
            out.append(c)
            seen.add(k)
            if len(out) >= limit:
                break
    return out


async def extract_to_draft_material(
    cur,
    author_id: str,
    collection_id: str = "udc",
    subtopic_filter: str | None = None,
    limit: int = 45,
    enrich_dictionary: bool = True,
    title_override: str | None = None,
) -> dict:
    """Extract eligible english/vocabulary MCQs into a single reviewable draft material."""
    sub_clause = "AND vp.subtopic_id = %(subtopic)s" if subtopic_filter else ""
    await cur.execute(
        f"""SELECT DISTINCT ON (q.id)
                   q.id AS canonical_id,
                   q.question,
                   q.question_markup,
                   q.options,
                   q.answer_text,
                   q.answer_source,
                   q.explanation,
                   vp.subtopic_id,
                   a.id AS appearance_id,
                   p.exam_name,
                   p.year
              FROM canonical_questions q
              JOIN v_question_paths vp
                ON vp.question_id = q.id
               AND vp.subject_id = 'english'
               AND vp.topic_id = 'english/vocabulary'
              LEFT JOIN appearances a ON a.canonical_id = q.id AND a.is_primary
              LEFT JOIN papers p ON p.id = a.paper_id
             WHERE q.status = 'live'
               AND q.type = 'mcq'
               AND NOT q.key_disputed
               AND q.source_defect IS NULL
               AND q.passage IS NULL
               AND q.answer_source IN ('official', 'key', 'derived')
               AND q.answer_text IS NOT NULL
               AND (
                 vp.subtopic_id IS NULL
                 OR vp.subtopic_id IN (
                   'english/vocabulary/idioms-and-phrases',
                   'english/vocabulary/one-word-substitution',
                   'english/vocabulary/synonyms',
                   'english/vocabulary/antonyms'
                 )
               )
               {sub_clause}
               AND NOT EXISTS (
                 SELECT 1 FROM vocab_extraction_ledger l WHERE l.canonical_id = q.id
               )
             ORDER BY q.id, (q.answer_source IN ('official', 'key')) DESC, q.times_asked DESC
             LIMIT %(scan_limit)s""",
        {"subtopic": subtopic_filter, "scan_limit": max(limit * 4, 120)},
    )
    candidates = await cur.fetchall()

    # Sibling pools per subtopic for §3.6 distractor borrowing
    by_subtopic_words: dict[str, list[str]] = {}
    by_subtopic_meanings: dict[str, list[str]] = {}

    staged: list[dict] = []
    seen_words: set[str] = set()

    for row in candidates:
        if len(staged) >= limit:
            break
        sub = row["subtopic_id"] or "english/vocabulary/contextual"
        sub_short = sub.rsplit("/", 1)[-1]
        qtext = (row["question"] or "").strip()
        qmark = row["question_markup"]
        ans = (row["answer_text"] or "").strip()
        opts = [x for x in (row["options"] or []) if isinstance(x, str) and x.strip()]
        if not ans or len(opts) < 2:
            continue

        word = None
        meaning = ""
        usage = ""
        cloze_sentence = ""
        rec_opts: list[str] = []
        cloze_opts: list[str] = []
        recipe = ""
        needs_editor: list[str] = []

        if sub_short == "idioms-and-phrases":
            span, plain_u, cloze = _extract_target_from_sentence(qtext, qmark)
            if span and span != "__BLANK__" and cloze:
                recipe = "idiom-sentence"
                word = span
                meaning = ans
                usage = plain_u or strip_markup_to_plain(qmark or qtext)
                cloze_sentence = cloze
                rec_opts = _distinct_options(opts, meaning)
                needs_editor.extend(["cloze_options", "source_note"])
            elif span == "__BLANK__" and cloze and len(ans.split()) >= 2:
                recipe = "idiom-blank"
                word = ans
                usage = cloze.replace("{{word}}", ans)
                cloze_sentence = cloze
                cloze_opts = _distinct_options(opts, word)
                needs_editor.extend(["meaning", "recognition_options", "source_note"])
            else:
                bare = _clean_stem_headword(qtext)
                if not bare:
                    continue  # §3.4 hard reject: sentence without marked span
                recipe = "idiom-bare"
                word = bare
                meaning = ans
                rec_opts = _distinct_options(opts, meaning)
                needs_editor.extend(["usage", "cloze_sentence", "cloze_options", "source_note"])

        elif sub_short == "one-word-substitution":
            defn = re.sub(
                r"^(?:choose|select|give|find|pick)\s+(?:the\s+)?(?:correct\s+)?(?:one[- ]word\s+(?:for|substitution\s+for)|word\s+(?:which|that)\s+means)\s*[:\-]?\s*",
                "",
                qtext,
                flags=re.IGNORECASE,
            ).strip(" .,:;?\"'“”‘’")
            if not (8 <= len(defn) <= 300) or len(ans) > 45:
                continue
            recipe = "one-word-substitution"
            word = ans
            meaning = defn
            cloze_opts = _distinct_options(opts, word)
            needs_editor.extend(["usage", "cloze_sentence", "recognition_options", "source_note"])

        elif sub_short == "synonyms":
            span, plain_u, cloze = _extract_target_from_sentence(qtext, qmark)
            head = span if (span and span != "__BLANK__") else _clean_stem_headword(qtext)
            if not head:
                continue
            recipe = "synonyms"
            word = head
            meaning = ans  # §3.3D: gloss candidate refined via dictionary/editor
            if span and span != "__BLANK__" and cloze:
                usage = plain_u or strip_markup_to_plain(qmark or qtext)
                cloze_sentence = cloze
            rec_opts = _distinct_options(opts, meaning)
            needs_editor.extend(["meaning_confirm", "cloze_options", "source_note"])
            if not usage:
                needs_editor.extend(["usage", "cloze_sentence"])

        elif sub_short == "antonyms":
            # §3.3E: word + markup usage harvest only; never use antonym key as meaning
            span, plain_u, cloze = _extract_target_from_sentence(qtext, qmark)
            head = span if (span and span != "__BLANK__") else _clean_stem_headword(qtext)
            if not head:
                continue
            recipe = "antonyms-harvest"
            word = head
            if span and span != "__BLANK__" and cloze:
                usage = plain_u or strip_markup_to_plain(qmark or qtext)
                cloze_sentence = cloze
            needs_editor.extend(["meaning", "recognition_options", "cloze_options", "source_note"])
            if not usage:
                needs_editor.extend(["usage", "cloze_sentence"])

        else:
            # Contextual & confusable vocabulary (subtopic_id IS NULL under english/vocabulary)
            span, plain_u, cloze = _extract_target_from_sentence(qtext, qmark)
            if span == "__BLANK__" and cloze:
                cand_w = ans.strip(" .,:;?!\"'“”‘’")
                if not cand_w.isalpha() or len(cand_w) < 4 or cand_w.lower() in _STOPWORDS:
                    continue
                recipe = "contextual-cloze"
                word = cand_w
                usage = cloze.replace("{{word}}", cand_w)
                cloze_sentence = cloze
                cloze_opts = _distinct_options(opts, word)
                needs_editor.extend(["meaning", "recognition_options", "source_note"])
            elif span and span != "__BLANK__" and cloze:
                cand_w = span.strip(" .,:;?!\"'“”‘’")
                if len(cand_w) < 4 or cand_w.lower() in _STOPWORDS:
                    continue
                recipe = "contextual-span"
                word = cand_w
                meaning = ans
                usage = plain_u or strip_markup_to_plain(qmark or qtext)
                cloze_sentence = cloze
                rec_opts = _distinct_options(opts, meaning)
                needs_editor.extend(["meaning_confirm", "cloze_options", "source_note"])
            else:
                continue

        wkey = word_key(word or "")
        if not wkey or len(wkey) < 2 or wkey in seen_words:
            continue
        # Skip proper nouns (all words capitalized in bare form unless idiom with 'I')
        seen_words.add(wkey)

        lex = await lookup_or_fetch(cur, word, allow_network=enrich_dictionary) if enrich_dictionary else None
        if lex:
            # Enrich missing or synonym-only definitions from dictionary entry
            if (not meaning or recipe == "synonyms") and lex.get("definitions"):
                best_def = lex["definitions"][0]["definition"]
                if best_def and len(best_def) >= 8:
                    if recipe == "synonyms":
                        # Replace old gloss in rec_opts if needed
                        other_rec = [o for o in rec_opts if word_key(o) != word_key(meaning)]
                        meaning = best_def
                        rec_opts = _distinct_options([meaning, *other_rec], meaning)
                        if "meaning_confirm" in needs_editor:
                            needs_editor.remove("meaning_confirm")
                    else:
                        meaning = best_def
                        if "meaning" in needs_editor:
                            needs_editor.remove("meaning")
            if not usage and lex.get("examples"):
                ex = lex["examples"][0]
                if word.lower() in ex.lower():
                    usage = ex
                    pattern = re.compile(re.escape(word), re.IGNORECASE)
                    candidate_cloze = pattern.sub("{{word}}", ex, count=1)
                    if candidate_cloze.count("{{word}}") == 1:
                        cloze_sentence = candidate_cloze
                        for f in ("usage", "cloze_sentence"):
                            if f in needs_editor:
                                needs_editor.remove(f)

        if word:
            by_subtopic_words.setdefault(sub_short, []).append(word)
        if meaning:
            by_subtopic_meanings.setdefault(sub_short, []).append(meaning)

        exam_attr = " · ".join(
            x for x in [row.get("exam_name") or "MPSC Past Paper", str(row["year"]) if row.get("year") else None] if x
        )
        staged.append({
            "row": row,
            "sub_short": sub_short,
            "recipe": recipe,
            "word": word,
            "wkey": wkey,
            "meaning": meaning,
            "usage": usage,
            "cloze_sentence": cloze_sentence,
            "rec_opts": rec_opts,
            "cloze_opts": cloze_opts,
            "needs_editor": needs_editor,
            "exam_attr": exam_attr,
        })

    if not staged:
        return {"created": False, "extracted_count": 0, "material_id": None}

    # §3.6 Fill missing distractor lists from same-subtopic sibling cards
    for item in staged:
        sub_short = item["sub_short"]
        if len(item["cloze_opts"]) < 2 and item["word"]:
            siblings = [w for w in by_subtopic_words.get(sub_short, []) if word_key(w) != item["wkey"]]
            item["cloze_opts"] = _distinct_options([item["word"], *siblings], item["word"], limit=4)
            if len(item["cloze_opts"]) >= 2 and "cloze_options" in item["needs_editor"]:
                item["needs_editor"].remove("cloze_options")
        if len(item["rec_opts"]) < 2 and item["meaning"]:
            siblings = [m for m in by_subtopic_meanings.get(sub_short, []) if word_key(m) != word_key(item["meaning"])]
            item["rec_opts"] = _distinct_options([item["meaning"], *siblings], item["meaning"], limit=4)
            if len(item["rec_opts"]) >= 2 and "recognition_options" in item["needs_editor"]:
                item["needs_editor"].remove("recognition_options")

    # Build draft material payload (materials + material_revisions ONLY)
    seed_ids = ",".join(sorted(x["row"]["canonical_id"] for x in staged))
    mid = "mat_" + hashlib.sha256(f"vocab-v2:{collection_id}:{subtopic_filter or 'all'}:{seed_ids}".encode()).hexdigest()[:32]
    deck_title = title_override or f"Draft Vocabulary Deck · {collection_id.upper()} ({len(staged)} words)"
    blocks = []
    for idx, item in enumerate(staged):
        bid = f"vcard_{idx + 1}"
        blocks.append({
            "id": bid,
            "type": "vocabulary",
            "text": "",
            "items": [],
            "rows": [],
            "url": "",
            "alt": "",
            "question_id": None,
            "vocabulary": {
                "language": "english",
                "word": item["word"],
                "meaning": item["meaning"],
                "usage": item["usage"],
                "mizo_gloss": "",
                "recognition_options": item["rec_opts"][:4],
                "cloze_sentence": item["cloze_sentence"],
                "cloze_options": item["cloze_opts"][:4],
                "source_note": f"Editorial draft seeded from {item['exam_attr']} ({item['row']['canonical_id']}); verify before publication.",
            },
        })
        item["block_id"] = bid

    doc_payload = {
        "title": deck_title[:180],
        "summary": f"Draft English vocabulary cards seeded from past MPSC {collection_id.upper()} papers for editorial review.",
        "preview": "",
        "kind": "vocabulary-deck",
        "access": "free",
        "price_paise": 0,
        "tags": ["vocabulary", "english", collection_id][:8],
        "blocks": blocks[:80],
        "collection_id": collection_id,
        "subject_id": "english",
        "daily_new_target": 15,
    }

    await cur.execute(
        """INSERT INTO materials(id, author_id, title, tags, blocks)
           VALUES (%s, %s, %s, %s, %s)
           ON CONFLICT (id) DO NOTHING
           RETURNING id""",
        (mid, author_id, doc_payload["title"], doc_payload["tags"], Jsonb(doc_payload["blocks"])),
    )
    inserted = await cur.fetchone()
    if inserted:
        await cur.execute(
            """INSERT INTO material_revisions(material_id, revision, payload, created_by)
               VALUES (%s, 1, %s, %s)
               ON CONFLICT (material_id, revision) DO NOTHING""",
            (mid, Jsonb(doc_payload), author_id),
        )
        await cur.execute(
            """INSERT INTO material_events(material_id, actor_id, action, detail)
               VALUES (%s, %s, 'vocab_v2_draft_extracted', %s)""",
            (mid, author_id, Jsonb({"ruleset": RULESET_VERSION, "cards": len(blocks[:80])})),
        )

    for item in staged[:80]:
        r = item["row"]
        await cur.execute(
            """INSERT INTO vocab_extraction_ledger(
                 canonical_id, appearance_id, subtopic, recipe, answer_source,
                 ruleset_version, word_key, draft_material_id, block_id,
                 extracted_fields, needs_editor_fields
               ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (canonical_id) DO NOTHING""",
            (
                r["canonical_id"],
                r["appearance_id"],
                r["subtopic_id"] or "english/vocabulary/contextual",
                item["recipe"],
                r["answer_source"],
                RULESET_VERSION,
                item["wkey"],
                mid,
                item["block_id"],
                Jsonb({
                    "word": item["word"],
                    "has_meaning": bool(item["meaning"]),
                    "has_usage": bool(item["usage"]),
                    "has_cloze": bool(item["cloze_sentence"]),
                }),
                item["needs_editor"],
            ),
        )

    return {
        "created": bool(inserted),
        "material_id": mid,
        "title": doc_payload["title"],
        "extracted_count": len(blocks[:80]),
        "ruleset_version": RULESET_VERSION,
    }

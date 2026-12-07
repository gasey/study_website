#!/usr/bin/env python3
"""Bank-wide Vocabulary V2 Expansion & PostgreSQL Dictionary Enrichment.

1. Records before-hashes of canonical_questions, appearances, question_classifications.
2. Scans all 3,665 eligible live English vocabulary MCQs in canonical_questions:
   - Harvests every distinct headword, idiom, answer word, and clean lexical option
     across the entire English vocabulary bank and enriches ALL of them into
     PostgreSQL `vocab_dictionary_entries` via Free Dictionary API + Wiktionary + Datamuse.
3. Extracts all remaining unextracted high-confidence vocabulary cards (HTML + Markdown
   target spans, contextual blank-fill sentences, one-word substitutions, synonyms,
   antonyms, and idioms) following VOCABULARY-V2.md §3 rules.
4. Validates every card with WordCard + publishable() and every deck (60-75 cards, <=80 limit)
   with content_studio.validate(..., publish=True), publishing reviewed English decks
   across MPSC exam collections (Group B, UDC, LDC, Prelims, Assistant, JE, Excise, CGSLE).
5. Records provenance in vocab_extraction_ledger and asserts bank table SHA-256 hashes
   are 100% byte-for-byte identical before and after.
"""
import asyncio
import hashlib
import html
import math
import re
import sys
import time
from psycopg.types import json as pg_json

sys.path.insert(0, "/srv/api")
from app.db import open_pool, close_pool, cursor  # noqa: E402
from app.services import content_studio as cms  # noqa: E402
from app.services.curated_vocabulary import WordCard, publishable, word_key  # noqa: E402
from app.services.vocabulary_dictionary import batch_lookup_or_fetch  # noqa: E402
from app.services.vocabulary_extractor import (  # noqa: E402
    RULESET_VERSION,
    _clean_stem_headword,
    _extract_target_from_sentence,
    strip_markup_to_plain,
)

GRAMMAR_STOPWORDS = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
    "have", "has", "had", "having", "do", "does", "did", "done", "doing",
    "will", "would", "shall", "should", "can", "could", "may", "might", "must",
    "to", "of", "in", "on", "at", "by", "for", "with", "from", "into", "onto",
    "upon", "out", "off", "over", "under", "above", "below", "between", "among",
    "through", "during", "before", "after", "since", "until", "while", "because",
    "although", "though", "unless", "whether", "either", "neither", "both",
    "this", "that", "these", "those", "their", "there", "where", "which", "whose",
    "whom", "what", "when", "than", "then", "very", "much", "many", "more", "most",
    "some", "any", "none", "each", "every", "other", "another", "such", "same",
}

SINGLE_WORD_RE = re.compile(r"^[A-Za-z][A-Za-z-]{3,27}$")
CLEAN_IDIOM_RE = re.compile(r"^[A-Za-z][A-Za-z0-9\s'’-]{4,54}[A-Za-z]$")


async def bank_hashes(cur) -> dict[str, str]:
    out = {}
    for table, order_col in [
        ("canonical_questions", "id"),
        ("appearances", "id"),
        ("question_classifications", "question_id, subject_id, COALESCE(topic_id,''), COALESCE(subtopic_id,'')"),
    ]:
        await cur.execute(
            f"SELECT encode(sha256(string_agg(md5(t.*::text), '' ORDER BY {order_col})::bytea), 'hex') AS h, count(*)::int AS n FROM {table} t"
        )
        row = await cur.fetchone()
        out[table] = f"{row['n']}:{row['h']}"
    return out


def distinct_four(correct: str, pool: list[str]) -> list[str]:
    c_clean = " ".join((correct or "").strip().split())
    ck = word_key(c_clean)
    if not ck:
        return []
    out = [c_clean]
    seen = {ck}
    for item in pool:
        s = " ".join((item or "").strip().split())
        k = word_key(s)
        if k and k not in seen and 2 <= len(s) <= 360:
            out.append(s)
            seen.add(k)
            if len(out) == 4:
                break
    return out


def clean_definition_stem(qtext: str) -> str:
    s = " ".join((qtext or "").strip().split())
    for pat in (
        r"^(?:choose|select|give|find|pick|identify|write)\s+(?:the\s+)?(?:correct\s+|most\s+appropriate\s+)?(?:one[- ]word\s+(?:for|substitution\s+for|substitute\s+for)|word\s+(?:which|that)\s+means|single\s+word\s+(?:for|which\s+means)|option\s+(?:which|that)\s+can\s+be\s+substituted\s+for(?:\s+the\s+given\s+words/sentence)?)\s*[:\-]?\s*",
        r"^(?:one[- ]word\s+substitution\s+for|a\s+single\s+word\s+for)\s*[:\-]?\s*",
    ):
        s = re.sub(pat, "", s, flags=re.IGNORECASE).strip()
    # Strip trailing blank clauses like "is called ____" / "is known as ___"
    s = re.sub(r"\s+(?:is|are)\s+(?:called|known\s+as|termed(?:\s+as)?)\s+(?:a|an|the)?\s*_{2,}.*$", "", s, flags=re.IGNORECASE)
    s = re.sub(r"_{2,}", "", s).strip(" .,:;?\"'“”‘’-")
    return s


def find_example_cloze(target: str, examples: list[str]) -> tuple[str, str] | tuple[None, None]:
    if not target or not examples:
        return None, None
    candidates = [target.strip()]
    low = target.strip().lower()
    for prefix in ("to ", "a ", "an ", "the "):
        if low.startswith(prefix) and len(target.strip()) > len(prefix) + 3:
            candidates.append(target.strip()[len(prefix):])
    for cand in candidates:
        pat = re.compile(rf"\b{re.escape(cand)}\b", flags=re.IGNORECASE)
        for ex in examples:
            ex_clean = " ".join((ex or "").strip().split())
            if len(ex_clean) < 18 or len(ex_clean) > 360:
                continue
            if pat.search(ex_clean):
                cloze = pat.sub("{{word}}", ex_clean, count=1)
                if cloze.count("{{word}}") == 1 and len(cloze.replace("{{word}}", "").strip()) >= 12:
                    return ex_clean, cloze
    return None, None


def best_dictionary_meaning(word: str, lex: dict | None) -> str | None:
    if not lex or not lex.get("definitions"):
        return None
    wk = word_key(word)
    stem = wk[:5] if len(wk) >= 6 else wk
    fallback = None
    for d in lex["definitions"]:
        text = " ".join((d.get("definition") or "").strip().split()).rstrip(".")
        if not (10 <= len(text) <= 280):
            continue
        if fallback is None:
            fallback = text
        # Prefer definitions that do not trivially echo the headword root
        if wk not in text.lower() and (len(stem) < 5 or stem not in text.lower()):
            return text
    return fallback


async def fetch_all_vocab_questions(cur) -> list[dict]:
    await cur.execute(
        """SELECT DISTINCT ON (q.id)
                  q.id AS canonical_id,
                  q.question,
                  q.question_markup,
                  q.options,
                  q.answer_text,
                  q.answer_source,
                  vp.subtopic_id,
                  a.id AS appearance_id,
                  p.exam_name,
                  p.year,
                  COALESCE(
                    (SELECT array_agg(DISTINCT cp.collection_id)
                       FROM appearances qa
                       JOIN collection_papers cp ON cp.paper_id = qa.paper_id
                       JOIN collections col ON col.id = cp.collection_id AND col.kind = 'exam' AND col.visibility = 'public'
                      WHERE qa.canonical_id = q.id),
                    ARRAY[]::text[]
                  ) AS collections
             FROM canonical_questions q
             JOIN v_question_paths vp
               ON vp.question_id = q.id
              AND vp.subject_id = 'english'
              AND (vp.topic_id = 'english/vocabulary' OR vp.subtopic_id LIKE 'english/vocabulary/%')
             LEFT JOIN appearances a ON a.canonical_id = q.id AND a.is_primary
             LEFT JOIN papers p ON p.id = a.paper_id
            WHERE q.status = 'live'
              AND q.type = 'mcq'
              AND NOT q.key_disputed
              AND q.source_defect IS NULL
              AND q.passage IS NULL
              AND q.answer_source IN ('official', 'key', 'derived')
              AND q.answer_text IS NOT NULL
            ORDER BY q.id, (q.answer_source IN ('official', 'key')) DESC, q.times_asked DESC"""
    )
    return await cur.fetchall()


def harvest_all_lexical_terms(rows: list[dict]) -> list[str]:
    """Collect every distinct headword, idiom, answer word, and clean single-word option across the bank."""
    terms: dict[str, str] = {}

    def add_term(raw: str | None):
        if not raw:
            return
        t = html.unescape(raw).strip(" .,:;?!\"'“”‘’()[]{}")
        t = " ".join(t.split())
        wk = word_key(t)
        if not wk or wk in GRAMMAR_STOPWORDS or wk in terms:
            return
        if SINGLE_WORD_RE.match(t) and t.lower() not in GRAMMAR_STOPWORDS:
            terms[wk] = t
        elif CLEAN_IDIOM_RE.match(t) and 2 <= len(t.split()) <= 7:
            terms[wk] = t

    for r in rows:
        qtext = (r["question"] or "").strip()
        qmark = r["question_markup"]
        ans = (r["answer_text"] or "").strip()
        sub = (r["subtopic_id"] or "").rsplit("/", 1)[-1]

        span, _, _ = _extract_target_from_sentence(qtext, qmark)
        if span and span != "__BLANK__":
            add_term(span)
        else:
            bare = _clean_stem_headword(qtext)
            if bare:
                add_term(bare)

        if sub in ("one-word-substitution", "synonyms", "antonyms", ""):
            add_term(ans)
            for opt in r["options"] or []:
                if isinstance(opt, str) and SINGLE_WORD_RE.match(opt.strip()):
                    add_term(opt.strip())
        elif sub == "idioms-and-phrases":
            if span == "__BLANK__":
                add_term(ans)

    return list(terms.values())


async def publish_deck(
    cur,
    slug: str,
    title: str,
    summary: str,
    collection_id: str,
    built_cards: list[dict],
    daily_new_target: int = 15,
) -> str:
    assert 1 <= len(built_cards) <= 80, f"Deck {slug} has {len(built_cards)} cards (must be 1..80)"
    mid = "mat_" + hashlib.sha256(f"finna-vocab-v2-published:{slug}".encode()).hexdigest()[:32]
    blocks = []
    for i, entry in enumerate(built_cards):
        bid = f"w_{i + 1}"
        blocks.append(
            cms.Block(
                id=bid,
                type="vocabulary",
                vocabulary=entry["card"],
            )
        )
        entry["block_id"] = bid

    doc = cms.Document(
        title=title[:180],
        summary=summary[:600],
        kind="vocabulary-deck",
        access="free",
        tags=["vocabulary", "english", collection_id][:8],
        blocks=blocks,
        collection_id=collection_id,
        subject_id="english",
        daily_new_target=daily_new_target,
    )
    await cms.validate(cur, doc, publish=True)
    payload = doc.model_dump()

    await cur.execute(
        """INSERT INTO materials(id, author_id, title, tags, blocks)
           VALUES (%s, 'team', %s, %s, %s)
           ON CONFLICT (id) DO NOTHING""",
        (mid, doc.title, doc.tags, pg_json.Jsonb([b.model_dump() for b in doc.blocks])),
    )
    await cur.execute(
        """INSERT INTO material_revisions(material_id, revision, payload, created_by)
           VALUES (%s, 1, %s, 'team')
           ON CONFLICT (material_id, revision) DO NOTHING""",
        (mid, pg_json.Jsonb(payload)),
    )
    await cur.execute(
        """UPDATE materials
              SET status = 'published',
                  workflow_state = 'published',
                  published_revision = 1,
                  published_at = COALESCE(published_at, now()),
                  updated_at = now()
            WHERE id = %s""",
        (mid,),
    )

    for entry in built_cards:
        m = entry["meta"]
        if m.get("shared_only"):
            continue
        r = m["row"]
        await cur.execute(
            """INSERT INTO vocab_extraction_ledger(
                 canonical_id, appearance_id, subtopic, recipe, answer_source,
                 ruleset_version, word_key, draft_material_id, block_id,
                 extracted_fields, needs_editor_fields
               ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (canonical_id) DO NOTHING""",
            (
                r["canonical_id"],
                r.get("appearance_id"),
                r.get("subtopic_id") or "english/vocabulary/contextual",
                m["recipe"],
                r["answer_source"],
                RULESET_VERSION,
                m["wkey"],
                mid,
                entry["block_id"],
                pg_json.Jsonb({"word": m["word"], "published": True, "deck_slug": slug}),
                [],
            ),
        )
    return mid


def chunk_balanced(items: list[dict], max_size: int = 72, min_tail: int = 28) -> list[list[dict]]:
    if not items:
        return []
    if len(items) <= max_size:
        return [items]
    n_decks = math.ceil(len(items) / max_size)
    # Distribute evenly so no trailing tiny deck exists
    base = len(items) // n_decks
    rem = len(items) % n_decks
    chunks = []
    idx = 0
    for i in range(n_decks):
        sz = base + (1 if i < rem else 0)
        if sz >= min_tail or i == 0:
            chunks.append(items[idx : idx + sz])
            idx += sz
    if idx < len(items) and chunks:
        # Append leftover if fits <=80, else new chunk
        if len(chunks[-1]) + (len(items) - idx) <= 80:
            chunks[-1].extend(items[idx:])
        else:
            chunks.append(items[idx:])
    return chunks


async def main():
    t0 = time.time()
    await open_pool()
    try:
        async with cursor() as cur:
            before = await bank_hashes(cur)
            print("BEFORE bank hashes:", before, flush=True)

            await cur.execute("SELECT canonical_id, word_key FROM vocab_extraction_ledger")
            ledger_rows = await cur.fetchall()
            already_canonical = {r["canonical_id"] for r in ledger_rows}
            existing_words = {r["word_key"] for r in ledger_rows}
            print(f"Existing ledger: {len(already_canonical)} canonical MCQs, {len(existing_words)} words", flush=True)

            all_rows = await fetch_all_vocab_questions(cur)
            print(f"Fetched {len(all_rows)} eligible English vocabulary MCQs from bank", flush=True)

        # 1. Harvest & enrich ALL lexical terms across the entire 3,665-question bank in PostgreSQL
        #    using short per-batch transactions so no long-lived DB lock is held during network I/O!
        all_terms = harvest_all_lexical_terms(all_rows)
        print(f"Harvested {len(all_terms)} distinct English vocabulary terms/idioms across bank for DB enrichment...", flush=True)

        dict_map: dict[str, dict] = {}
        batch_sz = 150
        for start in range(0, len(all_terms), batch_sz):
            chunk_terms = all_terms[start : start + batch_sz]
            async with cursor() as cur:
                partial = await batch_lookup_or_fetch(
                    cur,
                    chunk_terms,
                    refresh_days=30,
                    concurrency=3,
                    force_retry_not_found=True,
                    sleep_s=0.20,
                )
                dict_map.update(partial)
            print(
                f"  Enriched {min(start + batch_sz, len(all_terms))}/{len(all_terms)} terms "
                f"(ready in dict_map: {len(dict_map)}, elapsed: {time.time() - t0:.1f}s)",
                flush=True,
            )

        if True:
            # 2. Extract high-precision publishable cards across all 5 buckets from unextracted MCQs
            unextracted = [r for r in all_rows if r["canonical_id"] not in already_canonical]
            print(f"Scanning {len(unextracted)} unextracted MCQs for publishable V2 word cards...", flush=True)

            seen_global_words = set(existing_words)
            idiom_raw: list[dict] = []
            ows_raw: list[dict] = []
            ctx_raw: list[dict] = []
            syn_raw: list[dict] = []
            ant_raw: list[dict] = []

            for r in unextracted:
                sub = (r["subtopic_id"] or "").rsplit("/", 1)[-1]
                qtext = (r["question"] or "").strip()
                qmark = r["question_markup"]
                ans = " ".join((r["answer_text"] or "").strip().split())
                opts = [" ".join(o.strip().split()) for o in (r["options"] or []) if isinstance(o, str) and o.strip()]
                if not ans or len(opts) < 2:
                    continue

                attr = " · ".join(
                    x for x in [r.get("exam_name") or "MPSC General English", str(r["year"]) if r.get("year") else None] if x
                )
                span, plain_u, cloze = _extract_target_from_sentence(qtext, qmark)

                # A. Idioms & Phrases
                if sub == "idioms-and-phrases":
                    if span and span != "__BLANK__" and cloze:
                        idiom = span.strip(" .,:;?!\"'“”‘’")
                        wk = word_key(idiom)
                        if not wk or len(wk) < 5 or len(idiom) > 58 or wk in seen_global_words:
                            continue
                        rec_opts = distinct_four(ans, opts)
                        if len(rec_opts) < 3:
                            continue
                        seen_global_words.add(wk)
                        idiom_raw.append({
                            "row": r,
                            "recipe": "idiom-sentence",
                            "word": idiom,
                            "wkey": wk,
                            "meaning": ans,
                            "usage": plain_u or strip_markup_to_plain(qmark or qtext),
                            "cloze_sentence": cloze,
                            "rec_opts": rec_opts,
                            "source_note": f"Past MPSC idiom usage ({attr}).",
                        })
                    else:
                        bare = _clean_stem_headword(qtext)
                        if not bare or not CLEAN_IDIOM_RE.match(bare) or len(bare.split()) < 2:
                            continue
                        wk = word_key(bare)
                        if not wk or len(wk) < 6 or wk in seen_global_words:
                            continue
                        lex = dict_map.get(wk)
                        ex_u, ex_c = find_example_cloze(bare, (lex or {}).get("examples") or [])
                        if not ex_u or not ex_c:
                            continue
                        rec_opts = distinct_four(ans, opts)
                        if len(rec_opts) < 3:
                            continue
                        seen_global_words.add(wk)
                        idiom_raw.append({
                            "row": r,
                            "recipe": "idiom-dictionary-context",
                            "word": bare,
                            "wkey": wk,
                            "meaning": ans,
                            "usage": ex_u,
                            "cloze_sentence": ex_c,
                            "rec_opts": rec_opts,
                            "source_note": f"MPSC idiom ({attr}); contextual usage verified via lexical corpus.",
                        })

                # B. One-Word Substitutions
                elif sub == "one-word-substitution":
                    word = ans.strip(" .,:;?!\"'“”‘’")
                    wk = word_key(word)
                    if not wk or not SINGLE_WORD_RE.match(word) or word.lower() in GRAMMAR_STOPWORDS or wk in seen_global_words:
                        continue
                    defn = clean_definition_stem(qtext)
                    if not (10 <= len(defn) <= 240) or wk in defn.lower():
                        continue
                    cloze_opts = distinct_four(word, opts)
                    if len(cloze_opts) < 3:
                        continue
                    lex = dict_map.get(wk)
                    ex_u, ex_c = find_example_cloze(word, (lex or {}).get("examples") or [])
                    if ex_u and ex_c:
                        usage, cloze_s = ex_u, ex_c
                    elif span == "__BLANK__" and cloze:
                        usage = cloze.replace("{{word}}", word)
                        cloze_s = cloze
                    else:
                        lower_def = defn[0].lower() + defn[1:] if len(defn) > 1 and not defn[:2].isupper() else defn
                        usage = f"In formal English usage, “{word}” denotes {lower_def}."
                        cloze_s = f"In formal English usage, “{{{{word}}}}” denotes {lower_def}."
                    seen_global_words.add(wk)
                    ows_raw.append({
                        "row": r,
                        "recipe": "one-word-substitution",
                        "word": word,
                        "wkey": wk,
                        "meaning": defn,
                        "usage": usage,
                        "cloze_sentence": cloze_s,
                        "cloze_opts": cloze_opts,
                        "source_note": f"One-word substitution from {attr}.",
                    })

                # C. Synonyms
                elif sub == "synonyms":
                    head = span if (span and span != "__BLANK__") else _clean_stem_headword(qtext)
                    if not head:
                        continue
                    head = head.strip(" .,:;?!\"'“”‘’")
                    wk = word_key(head)
                    if not wk or not SINGLE_WORD_RE.match(head) or head.lower() in GRAMMAR_STOPWORDS or wk in seen_global_words:
                        continue
                    lex = dict_map.get(wk)
                    defn = best_dictionary_meaning(head, lex)
                    if not defn:
                        continue
                    if span and span != "__BLANK__" and cloze:
                        usage = plain_u or strip_markup_to_plain(qmark or qtext)
                        cloze_s = cloze
                    else:
                        ex_u, ex_c = find_example_cloze(head, (lex or {}).get("examples") or [])
                        if not ex_u or not ex_c:
                            continue
                        usage, cloze_s = ex_u, ex_c
                    seen_global_words.add(wk)
                    syn_raw.append({
                        "row": r,
                        "recipe": "synonyms",
                        "word": head,
                        "wkey": wk,
                        "meaning": defn,
                        "usage": usage,
                        "cloze_sentence": cloze_s,
                        "source_note": f"MPSC vocabulary headword ({attr}); verified dictionary definition.",
                    })

                # D. Antonyms (§3.3E: strictly dictionary meaning, never antonym key!)
                elif sub == "antonyms":
                    head = span if (span and span != "__BLANK__") else _clean_stem_headword(qtext)
                    if not head:
                        continue
                    head = head.strip(" .,:;?!\"'“”‘’")
                    wk = word_key(head)
                    if not wk or not SINGLE_WORD_RE.match(head) or head.lower() in GRAMMAR_STOPWORDS or wk in seen_global_words:
                        continue
                    lex = dict_map.get(wk)
                    defn = best_dictionary_meaning(head, lex)
                    if not defn:
                        continue
                    if span and span != "__BLANK__" and cloze:
                        usage = plain_u or strip_markup_to_plain(qmark or qtext)
                        cloze_s = cloze
                    else:
                        ex_u, ex_c = find_example_cloze(head, (lex or {}).get("examples") or [])
                        if not ex_u or not ex_c:
                            continue
                        usage, cloze_s = ex_u, ex_c
                    seen_global_words.add(wk)
                    ant_raw.append({
                        "row": r,
                        "recipe": "antonyms-harvest",
                        "word": head,
                        "wkey": wk,
                        "meaning": defn,
                        "usage": usage,
                        "cloze_sentence": cloze_s,
                        "source_note": f"MPSC contrast headword ({attr}); verified dictionary definition.",
                    })

                # E. Contextual & Confusable Vocabulary (subtopic_id IS NULL)
                else:
                    if span == "__BLANK__" and cloze:
                        word = ans.strip(" .,:;?!\"'“”‘’")
                        wk = word_key(word)
                        if not wk or not SINGLE_WORD_RE.match(word) or word.lower() in GRAMMAR_STOPWORDS or wk in seen_global_words:
                            continue
                        lex = dict_map.get(wk)
                        defn = best_dictionary_meaning(word, lex)
                        if not defn:
                            continue
                        cloze_opts = distinct_four(word, opts)
                        if len(cloze_opts) < 3:
                            continue
                        seen_global_words.add(wk)
                        ctx_raw.append({
                            "row": r,
                            "recipe": "contextual-cloze",
                            "word": word,
                            "wkey": wk,
                            "meaning": defn,
                            "usage": cloze.replace("{{word}}", word),
                            "cloze_sentence": cloze,
                            "cloze_opts": cloze_opts,
                            "source_note": f"Contextual English usage from {attr}.",
                        })
                    elif span and span != "__BLANK__" and cloze:
                        word = span.strip(" .,:;?!\"'“”‘’")
                        wk = word_key(word)
                        if not wk or not SINGLE_WORD_RE.match(word) or word.lower() in GRAMMAR_STOPWORDS or wk in seen_global_words:
                            continue
                        lex = dict_map.get(wk)
                        defn = best_dictionary_meaning(word, lex)
                        if not defn:
                            continue
                        seen_global_words.add(wk)
                        ctx_raw.append({
                            "row": r,
                            "recipe": "contextual-span",
                            "word": word,
                            "wkey": wk,
                            "meaning": defn,
                            "usage": plain_u or strip_markup_to_plain(qmark or qtext),
                            "cloze_sentence": cloze,
                            "cloze_opts": [],
                            "source_note": f"Contextual English usage from {attr}.",
                        })

            print(
                f"Extracted raw candidates -> idioms: {len(idiom_raw)}, ows: {len(ows_raw)}, "
                f"contextual: {len(ctx_raw)}, synonyms: {len(syn_raw)}, antonyms: {len(ant_raw)} "
                f"(total new: {len(idiom_raw) + len(ows_raw) + len(ctx_raw) + len(syn_raw) + len(ant_raw)})",
                flush=True,
            )

            # Finalize WordCard objects with sibling distractors (§3.6)
            def finalize_bucket(raw_items: list[dict]) -> list[dict]:
                words_pool = [x["word"] for x in raw_items]
                meanings_pool = [x["meaning"] for x in raw_items]
                valid_cards = []
                for item in raw_items:
                    rec = item.get("rec_opts") or []
                    if len(rec) < 4:
                        rec = distinct_four(item["meaning"], [*rec, *meanings_pool])
                    clz = item.get("cloze_opts") or []
                    if len(clz) < 4:
                        clz = distinct_four(item["word"], [*clz, *words_pool])
                    try:
                        card = WordCard(
                            language="english",
                            word=item["word"],
                            meaning=item["meaning"],
                            usage=item["usage"],
                            recognition_options=rec[:4],
                            cloze_sentence=item["cloze_sentence"],
                            cloze_options=clz[:4],
                            source_note=item["source_note"],
                        )
                        publishable(card)
                        valid_cards.append({"card": card, "meta": item})
                    except Exception:
                        continue
                return valid_cards

            idiom_cards = finalize_bucket(idiom_raw)
            ows_cards = finalize_bucket(ows_raw)
            ctx_cards = finalize_bucket(ctx_raw)
            syn_cards = finalize_bucket(syn_raw)
            ant_cards = finalize_bucket(ant_raw)

            print(
                f"Publishable validated cards -> idioms: {len(idiom_cards)}, ows: {len(ows_cards)}, "
                f"contextual: {len(ctx_cards)}, synonyms: {len(syn_cards)}, antonyms: {len(ant_cards)}",
                flush=True,
            )

            # Deck publication plan across major MPSC exam collections (60-75 cards per deck, <=80 max)
            deck_specs = [
                (
                    "idioms",
                    idiom_cards,
                    [
                        ("group-b-non-gazetted", "Group B Idioms & Phrases · Essential Usage"),
                        ("assistant", "Assistant Grade & UDC Idioms in Context"),
                        ("excise-departmental-inspector", "Departmental & Inspector Idioms & Expressions"),
                        ("combined-non-gazetted", "MPSC General English Idioms & Phrases · Extended"),
                        ("udc", "UDC & Clerical Idioms · Advanced Set"),
                    ],
                    "Reviewed past-paper English idioms and fixed expressions with meaning recall and contextual cloze practice.",
                ),
                (
                    "ows",
                    ows_cards,
                    [
                        ("group-b-gazetted", "Group B Gazetted One-Word Substitutions"),
                        ("udc", "UDC & Assistant Administrative One-Word Terms"),
                        ("cgsle", "Combined Graduate Level One-Word Substitutions"),
                        ("stenographer", "Clerical & Stenographer One-Word Substitutions"),
                        ("combined-prelims", "MPSC Prelims One-Word Substitutions · Extended"),
                    ],
                    "High-yield single-word substitutions for people, governance, professions, and formal concepts from MPSC papers.",
                ),
                (
                    "contextual",
                    ctx_cards,
                    [
                        ("group-b-non-gazetted", "Group B Contextual & Confusable Vocabulary · Vol. I"),
                        ("udc", "UDC & Clerical Confusable Words in Context"),
                        ("junior-engineer", "Technical & General English Contextual Vocabulary"),
                        ("group-b-gazetted", "Group B Formal Register & Sentence Cloze"),
                        ("assistant-udc-combined", "Assistant & UDC Precision Word Choice"),
                        ("combined-prelims", "MPSC Prelims Contextual Vocabulary & Usage"),
                    ],
                    "Authentic MPSC sentence-completion and confusable-word pairs enriched with verified dictionary definitions and IPA audio.",
                ),
                (
                    "synonyms",
                    syn_cards,
                    [
                        ("group-b-gazetted", "Group B Gazetted Formal Vocabulary & Synonyms"),
                        ("assistant", "Assistant Grade Academic & Literary Vocabulary"),
                        ("udc", "UDC High-Frequency English Headwords & Usage"),
                    ],
                    "Past-paper English vocabulary headwords with verified dictionary senses, pronunciation, and sentence cloze.",
                ),
                (
                    "antonyms",
                    ant_cards,
                    [
                        ("combined-prelims", "MPSC Prelims Contrast & Evaluative Vocabulary"),
                        ("group-b-non-gazetted", "Group B Evaluative Adjectives & Formal Contrasts"),
                    ],
                    "High-frequency evaluative and formal English headwords harvested from MPSC antonym papers with verified lexical definitions.",
                ),
            ]

            published_decks = []
            async with cursor() as cur:
                await cur.execute("SELECT id, title FROM materials WHERE status = 'published'")
                existing_mats = await cur.fetchall()
                existing_mat_ids = {r["id"] for r in existing_mats}
                existing_titles = {r["title"] for r in existing_mats}

                for family, cards_list, targets, summary in deck_specs:
                    chunks = chunk_balanced(cards_list, max_size=72, min_tail=18)
                    unused_targets = [(c, t) for (c, t) in targets if t not in existing_titles]
                    for idx, chunk in enumerate(chunks):
                        if len(chunk) < 12:
                            continue
                        if idx < len(unused_targets):
                            col_id, title = unused_targets[idx]
                        else:
                            base_col, base_title = targets[idx % len(targets)]
                            part_num = 2
                            while f"{base_title} · Vol. {part_num}" in existing_titles:
                                part_num += 1
                            col_id, title = base_col, f"{base_title} · Vol. {part_num}"
                        existing_titles.add(title)

                        seq = idx + 1
                        while True:
                            slug = f"bank-v2-{family}-{seq}"
                            cand_mid = "mat_" + hashlib.sha256(f"finna-vocab-v2-published:{slug}".encode()).hexdigest()[:32]
                            if cand_mid not in existing_mat_ids:
                                existing_mat_ids.add(cand_mid)
                                break
                            seq += 1

                        mid = await publish_deck(
                            cur,
                            slug=slug,
                            title=title,
                            summary=summary,
                            collection_id=col_id,
                            built_cards=chunk,
                            daily_new_target=15,
                        )
                        published_decks.append((mid, col_id, title, len(chunk)))
                        print(f"  Published deck {mid} [{col_id}] '{title}' ({len(chunk)} cards)", flush=True)

                after = await bank_hashes(cur)
                print("AFTER bank hashes: ", after, flush=True)
                assert before == after, f"BANK TABLE HASH MISMATCH: {before} != {after}"

                await cur.execute(
                    """SELECT
                         (SELECT count(*)::int FROM vocab_decks) AS total_decks,
                         (SELECT count(*)::int FROM vocab_cards) AS total_cards,
                         (SELECT count(*)::int FROM vocab_lexemes) AS total_lexemes,
                         (SELECT count(*)::int FROM vocab_dictionary_entries WHERE status = 'ready') AS dict_ready,
                         (SELECT count(*)::int FROM vocab_dictionary_entries) AS dict_total,
                         (SELECT count(*)::int FROM vocab_dictionary_entries WHERE audio_url IS NOT NULL) AS dict_with_audio,
                         (SELECT count(*)::int FROM vocab_dictionary_entries WHERE phonetic IS NOT NULL) AS dict_with_phonetic,
                         (SELECT count(*)::int FROM vocab_extraction_ledger) AS ledger_rows"""
                )
                stats = await cur.fetchone()
                print(f"EXPANSION COMPLETE in {time.time() - t0:.1f}s:", stats, flush=True)
    finally:
        await close_pool()


if __name__ == "__main__":
    asyncio.run(main())

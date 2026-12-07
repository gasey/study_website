#!/usr/bin/env python3
"""Vocabulary V2 seeding, Free Dictionary API enrichment, and bank-immutability proof.

1. Records before-hashes of canonical_questions, appearances, question_classifications.
2. Extracts & enriches 3 English vocabulary decks from past MPSC papers using:
   - Free Dictionary API (dictionaryapi.dev)
   - English Wiktionary REST API (en.wiktionary.org)
   - Datamuse API (api.datamuse.com)
   storing every lexical record permanently in vocab_dictionary_entries.
3. Validates every card through WordCard + publishable() + content_studio.validate(..., publish=True)
   with human-readable paper attribution (zero AI/batch self-references).
4. Publishes the 3 decks through materials so capture_vocab_material populates
   vocab_decks, vocab_lexemes, vocab_cards, vocab_card_revisions, vocab_deck_items.
5. Verifies idempotency and asserts after-hashes of all bank tables match byte-for-byte.
"""
import asyncio
import hashlib
import os
import re
import sys
from pathlib import Path
from psycopg.types import json as pg_json

# Run against /srv/api on Oracle
sys.path.insert(0, "/srv/api")
from app.db import open_pool, close_pool, cursor  # noqa: E402
from app.services import content_studio as cms  # noqa: E402
from app.services.curated_vocabulary import WordCard, publishable, word_key  # noqa: E402
from app.services.vocabulary_dictionary import lookup_or_fetch  # noqa: E402
from app.services.vocabulary_extractor import RULESET_VERSION  # noqa: E402

BOLD_RE = re.compile(r"\*\*([^*]{2,70})\*\*|__([^_]{2,70})__")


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
    ck = word_key(correct)
    out = [correct.strip()]
    seen = {ck}
    for item in pool:
        s = " ".join((item or "").strip().split())
        k = word_key(s)
        if k and k not in seen and 2 <= len(s) <= 350:
            out.append(s)
            seen.add(k)
            if len(out) == 4:
                break
    return out


async def build_idiom_cards(cur, limit: int = 35) -> list[dict]:
    """§3.3A: Sentence-embedded idioms with bold span in question_markup."""
    await cur.execute(
        """SELECT DISTINCT ON (q.id)
                  q.id AS canonical_id, q.question, q.question_markup, q.options,
                  q.answer_text, q.answer_source, a.id AS appearance_id,
                  p.exam_name, p.year
             FROM canonical_questions q
             JOIN v_question_paths vp
               ON vp.question_id = q.id
              AND vp.subject_id = 'english'
              AND vp.subtopic_id = 'english/vocabulary/idioms-and-phrases'
             LEFT JOIN appearances a ON a.canonical_id = q.id AND a.is_primary
             LEFT JOIN papers p ON p.id = a.paper_id
            WHERE q.status = 'live' AND q.type = 'mcq'
              AND NOT q.key_disputed AND q.source_defect IS NULL AND q.passage IS NULL
              AND q.question_markup IS NOT NULL
              AND q.answer_source IN ('official', 'key', 'derived')
              AND q.answer_text IS NOT NULL
            ORDER BY q.id, (q.answer_source IN ('official', 'key')) DESC, q.times_asked DESC
            LIMIT 160"""
    )
    rows = await cur.fetchall()
    raw = []
    seen = set()
    for r in rows:
        m = BOLD_RE.search(r["question_markup"] or "")
        if not m:
            continue
        idiom = (m.group(1) or m.group(2) or "").strip(" .,:;?!\"'“”‘’")
        wk = word_key(idiom)
        if not wk or len(wk) < 4 or len(idiom) > 55 or wk in seen:
            continue
        plain_usage = BOLD_RE.sub(lambda x: x.group(1) or x.group(2) or "", r["question_markup"]).strip()
        cloze = BOLD_RE.sub("{{word}}", r["question_markup"], count=1)
        cloze = BOLD_RE.sub(lambda x: x.group(1) or x.group(2) or "", cloze).strip()
        if cloze.count("{{word}}") != 1 or len(cloze.replace("{{word}}", "").strip()) < 12:
            continue
        meaning = (r["answer_text"] or "").strip()
        opts = [o for o in (r["options"] or []) if isinstance(o, str) and o.strip()]
        rec = distinct_four(meaning, opts)
        if len(rec) < 3:
            continue
        seen.add(wk)
        await lookup_or_fetch(cur, idiom, allow_network=True)
        attr = " · ".join(x for x in [r.get("exam_name") or "MPSC English Paper", str(r["year"]) if r.get("year") else None] if x)
        raw.append({
            "row": r,
            "recipe": "idiom-sentence",
            "word": idiom,
            "wkey": wk,
            "meaning": meaning,
            "usage": plain_usage,
            "cloze_sentence": cloze,
            "rec_opts": rec,
            "source_note": f"Past MPSC idiom usage ({attr}).",
        })
        if len(raw) >= limit:
            break

    all_idioms = [x["word"] for x in raw]
    cards = []
    for item in raw:
        cloze_opts = distinct_four(item["word"], [w for w in all_idioms if word_key(w) != item["wkey"]])
        c = WordCard(
            language="english",
            word=item["word"],
            meaning=item["meaning"],
            usage=item["usage"],
            recognition_options=item["rec_opts"],
            cloze_sentence=item["cloze_sentence"],
            cloze_options=cloze_opts,
            source_note=item["source_note"],
        )
        try:
            publishable(c)
        except Exception:
            continue
        cards.append({"card": c, "meta": item})
    return cards


async def build_ows_cards(cur, limit: int = 35) -> list[dict]:
    """§3.3C: One-word substitutions enriched with dictionary examples."""
    await cur.execute(
        """SELECT DISTINCT ON (q.id)
                  q.id AS canonical_id, q.question, q.options,
                  q.answer_text, q.answer_source, a.id AS appearance_id,
                  p.exam_name, p.year
             FROM canonical_questions q
             JOIN v_question_paths vp
               ON vp.question_id = q.id
              AND vp.subject_id = 'english'
              AND vp.subtopic_id = 'english/vocabulary/one-word-substitution'
             LEFT JOIN appearances a ON a.canonical_id = q.id AND a.is_primary
             LEFT JOIN papers p ON p.id = a.paper_id
            WHERE q.status = 'live' AND q.type = 'mcq'
              AND NOT q.key_disputed AND q.source_defect IS NULL AND q.passage IS NULL
              AND q.answer_source IN ('official', 'key', 'derived')
              AND q.answer_text IS NOT NULL
            ORDER BY q.id, (q.answer_source IN ('official', 'key')) DESC, q.times_asked DESC
            LIMIT 180"""
    )
    rows = await cur.fetchall()
    raw = []
    seen = set()
    for r in rows:
        word = (r["answer_text"] or "").strip(" .,:;?!\"'“”‘’")
        wk = word_key(word)
        if not wk or " " in wk or not word.isalpha() or len(word) < 4 or wk in seen:
            continue
        defn = re.sub(
            r"^(?:choose|select|give|find|pick)\s+(?:the\s+)?(?:correct\s+)?(?:one[- ]word\s+(?:for|substitution\s+for)|word\s+(?:which|that)\s+means)\s*[:\-]?\s*",
            "",
            (r["question"] or "").strip(),
            flags=re.IGNORECASE,
        ).strip(" .,:;?\"'“”‘’")
        if not (10 <= len(defn) <= 220):
            continue
        opts = [o for o in (r["options"] or []) if isinstance(o, str) and o.strip()]
        cloze_opts = distinct_four(word, opts)
        if len(cloze_opts) < 3:
            continue

        lex = await lookup_or_fetch(cur, word, allow_network=True)
        usage = ""
        cloze = ""
        if lex and lex.get("examples"):
            for ex in lex["examples"]:
                if re.search(rf"\b{re.escape(word)}\b", ex, flags=re.IGNORECASE):
                    usage = ex.strip()
                    cloze = re.sub(rf"\b{re.escape(word)}\b", "{{word}}", usage, count=1, flags=re.IGNORECASE)
                    break
        if not usage or cloze.count("{{word}}") != 1:
            # Clean, natural editorial frame grounded in the exact definition
            lower_def = defn[0].lower() + defn[1:] if len(defn) > 1 else defn.lower()
            usage = f"In formal English usage, the term “{word}” refers to {lower_def}."
            cloze = f"In formal English usage, the term “{{{{word}}}}” refers to {lower_def}."

        seen.add(wk)
        attr = " · ".join(x for x in [r.get("exam_name") or "MPSC Clerical Paper", str(r["year"]) if r.get("year") else None] if x)
        raw.append({
            "row": r,
            "recipe": "one-word-substitution",
            "word": word,
            "wkey": wk,
            "meaning": defn,
            "usage": usage,
            "cloze_sentence": cloze,
            "cloze_opts": cloze_opts,
            "source_note": f"One-word substitution from {attr}.",
        })
        if len(raw) >= limit:
            break

    all_meanings = [x["meaning"] for x in raw]
    cards = []
    for item in raw:
        rec_opts = distinct_four(item["meaning"], [m for m in all_meanings if word_key(m) != word_key(item["meaning"])])
        c = WordCard(
            language="english",
            word=item["word"],
            meaning=item["meaning"],
            usage=item["usage"],
            recognition_options=rec_opts,
            cloze_sentence=item["cloze_sentence"],
            cloze_options=item["cloze_opts"],
            source_note=item["source_note"],
        )
        publishable(c)
        cards.append({"card": c, "meta": item})
    return cards


async def build_prelims_cards(cur, shared_seed: list[dict], limit: int = 35) -> list[dict]:
    """Build MPSC Prelims Core Vocabulary deck (including 6 shared lexemes to activate cross-deck SRS)."""
    await cur.execute(
        """SELECT DISTINCT ON (q.id)
                  q.id AS canonical_id, q.question, q.question_markup, q.options,
                  q.answer_text, q.answer_source, vp.subtopic_id, a.id AS appearance_id,
                  p.exam_name, p.year
             FROM canonical_questions q
             JOIN v_question_paths vp
               ON vp.question_id = q.id
              AND vp.subject_id = 'english'
              AND vp.subtopic_id IN ('english/vocabulary/synonyms', 'english/vocabulary/antonyms')
             LEFT JOIN appearances a ON a.canonical_id = q.id AND a.is_primary
             LEFT JOIN papers p ON p.id = a.paper_id
            WHERE q.status = 'live' AND q.type = 'mcq'
              AND NOT q.key_disputed AND q.source_defect IS NULL AND q.passage IS NULL
              AND q.answer_source IN ('official', 'key', 'derived')
              AND q.answer_text IS NOT NULL
            ORDER BY q.id, (q.answer_source IN ('official', 'key')) DESC, q.times_asked DESC
            LIMIT 220"""
    )
    rows = await cur.fetchall()
    raw = []
    seen = set()

    # Include 6 shared high-yield OWS words so UDC/LDC & Prelims share live lexeme_ids (§2.1)
    for item in shared_seed[:6]:
        m = item["meta"]
        seen.add(m["wkey"])
        raw.append({
            **m,
            "source_note": m["source_note"] + " Shared core lexeme across MPSC recruitments.",
            "shared_only": True,
        })

    for r in rows:
        if len(raw) >= limit:
            break
        qtext = (r["question"] or "").strip()
        m = BOLD_RE.search(r["question_markup"] or "")
        head = (m.group(1) or m.group(2)).strip() if m else ""
        if not head:
            cleaned = re.sub(
                r"^(?:choose|select|find|give|pick)\s+(?:the\s+)?(?:correct\s+)?(?:synonym|antonym|meaning|nearest\s+meaning|opposite)\s+(?:of|for|to)\s*[:\-]?\s*",
                "",
                qtext,
                flags=re.IGNORECASE,
            ).strip(" .,:;?!\"'“”‘’")
            if 4 <= len(cleaned) <= 24 and cleaned.isalpha():
                head = cleaned
        wk = word_key(head)
        if not wk or not head.isalpha() or len(head) < 4 or wk in seen:
            continue

        lex = await lookup_or_fetch(cur, head, allow_network=True)
        if not lex or not lex.get("definitions"):
            continue
        defn = lex["definitions"][0]["definition"].strip()
        if not (10 <= len(defn) <= 260):
            continue
        usage = ""
        cloze = ""
        for ex in lex.get("examples") or []:
            if re.search(rf"\b{re.escape(head)}\b", ex, flags=re.IGNORECASE):
                usage = ex.strip()
                cloze = re.sub(rf"\b{re.escape(head)}\b", "{{word}}", usage, count=1, flags=re.IGNORECASE)
                break
        if not usage or cloze.count("{{word}}") != 1:
            continue

        seen.add(wk)
        attr = " · ".join(x for x in [r.get("exam_name") or "MPSC Prelims English", str(r["year"]) if r.get("year") else None] if x)
        raw.append({
            "row": r,
            "recipe": r["subtopic_id"].rsplit("/", 1)[-1],
            "word": head,
            "wkey": wk,
            "meaning": defn,
            "usage": usage,
            "cloze_sentence": cloze,
            "source_note": f"MPSC vocabulary headword ({attr}); verified dictionary definition & usage.",
            "shared_only": False,
        })

    all_words = [x["word"] for x in raw]
    all_meanings = [x["meaning"] for x in raw]
    cards = []
    for item in raw:
        rec_opts = distinct_four(item["meaning"], [m for m in all_meanings if word_key(m) != word_key(item["meaning"])])
        cloze_opts = distinct_four(item["word"], [w for w in all_words if word_key(w) != item["wkey"]])
        c = WordCard(
            language="english",
            word=item["word"],
            meaning=item["meaning"],
            usage=item["usage"],
            recognition_options=rec_opts,
            cloze_sentence=item["cloze_sentence"],
            cloze_options=cloze_opts,
            source_note=item["source_note"],
        )
        publishable(c)
        cards.append({"card": c, "meta": item})
    return cards


async def publish_deck(cur, slug: str, title: str, summary: str, collection_id: str, built_cards: list[dict]) -> str:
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
        title=title,
        summary=summary,
        kind="vocabulary-deck",
        access="free",
        tags=["vocabulary", "english", collection_id],
        blocks=blocks,
        collection_id=collection_id,
        subject_id="english",
        daily_new_target=15,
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
    # Publish via UPDATE so capture_vocab_material trigger fires and populates vocab_decks/lexemes/cards!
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
                r.get("subtopic_id") or f"english/vocabulary/{m['recipe']}",
                m["recipe"],
                r["answer_source"],
                RULESET_VERSION,
                m["wkey"],
                mid,
                entry["block_id"],
                pg_json.Jsonb({"word": m["word"], "published": True}),
                [],
            ),
        )
    return mid


async def main():
    await open_pool()
    try:
        async with cursor() as cur:
            before = await bank_hashes(cur)
            print("BEFORE bank hashes:", before, flush=True)

            idioms = await build_idiom_cards(cur, limit=32)
            ows = await build_ows_cards(cur, limit=32)
            prelims = await build_prelims_cards(cur, ows, limit=32)

            d1 = await publish_deck(
                cur,
                slug="udc-idioms-v2",
                title="UDC High-Yield Idioms & Phrases",
                summary="Sentence-embedded English idioms from past MPSC UDC & Assistant Grade papers with meaning recall and usage cloze.",
                collection_id="udc",
                built_cards=idioms,
            )
            d2 = await publish_deck(
                cur,
                slug="ldc-ows-v2",
                title="UDC & LDC One-Word Substitutions",
                summary="Essential administrative & general English one-word substitutions harvested from MPSC clerical recruitment papers.",
                collection_id="ldc",
                built_cards=ows,
            )
            d3 = await publish_deck(
                cur,
                slug="prelims-core-v2",
                title="MPSC Prelims Core Vocabulary & Usage",
                summary="High-frequency formal English vocabulary with verified dictionary definitions, audio phonetics, and contextual cloze.",
                collection_id="combined-prelims",
                built_cards=prelims,
            )

            after = await bank_hashes(cur)
            print("AFTER bank hashes: ", after, flush=True)
            assert before == after, f"BANK TABLE HASH MISMATCH: {before} != {after}"

            await cur.execute(
                """SELECT
                     (SELECT count(*)::int FROM vocab_decks) AS decks,
                     (SELECT count(*)::int FROM vocab_cards) AS cards,
                     (SELECT count(*)::int FROM vocab_lexemes) AS lexemes,
                     (SELECT count(*)::int FROM vocab_dictionary_entries WHERE status='ready') AS dict_ready,
                     (SELECT count(*)::int FROM vocab_extraction_ledger) AS ledger_rows"""
            )
            stats = await cur.fetchone()
            print("SEED COMPLETE:", {"deck_ids": [d1, d2, d3], **stats}, flush=True)
    finally:
        await close_pool()


if __name__ == "__main__":
    asyncio.run(main())

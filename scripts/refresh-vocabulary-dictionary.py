#!/usr/bin/env python3
"""Periodic background updater for vocab_dictionary_entries.

Fetches definitions, IPA phonetics, audio pronunciation URLs, examples,
synonyms, and antonyms from keyless free APIs (dictionaryapi.dev, Wiktionary,
Datamuse) for any un-cached or stale (>30d) curated vocabulary words and stores
them permanently in PostgreSQL.
"""
import asyncio
import sys

sys.path.insert(0, "/srv/api")
from app.db import open_pool, close_pool, cursor  # noqa: E402
from app.services.vocabulary_dictionary import lookup_or_fetch  # noqa: E402


async def main():
    await open_pool()
    try:
        async with cursor() as cur:
            await cur.execute(
                """SELECT DISTINCT vcr.payload->>'word' AS word
                     FROM vocab_cards c
                     JOIN vocab_card_revisions vcr ON vcr.card_id = c.id
                     LEFT JOIN vocab_dictionary_entries d
                       ON d.word_key = lower(normalize(regexp_replace(btrim(COALESCE(vcr.payload->>'word','')), '\\s+', ' ', 'g'), NFKC))
                    WHERE COALESCE(vcr.payload->>'language', 'english') = 'english'
                      AND COALESCE(vcr.payload->>'word', '') <> ''
                      AND (d.word_key IS NULL OR d.fetched_at < now() - interval '30 days')
                    LIMIT 60"""
            )
            words = [r["word"] for r in await cur.fetchall() if r.get("word")]
            ready = 0
            for w in words:
                entry = await lookup_or_fetch(cur, w, refresh_days=30, allow_network=True)
                if entry:
                    ready += 1
            print({"checked": len(words), "enriched": ready})
    finally:
        await close_pool()


if __name__ == "__main__":
    asyncio.run(main())

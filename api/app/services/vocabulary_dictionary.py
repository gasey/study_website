"""Persistent PostgreSQL dictionary enrichment backed by keyless free APIs:
1. Free Dictionary API (dictionaryapi.dev) — phonetics, audio MP3, definitions, examples
2. English Wiktionary REST API (en.wiktionary.org) — idioms, phrases & extra senses
3. Datamuse API (api.datamuse.com) — synonyms, antonyms & semantic neighbors
"""
import html
import json
import re
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from psycopg.types.json import Jsonb
from starlette.concurrency import run_in_threadpool
from .curated_vocabulary import word_key

USER_AGENT = "FinnaStudyDictionary/1.0 (+https://study.hawayu.in)"
_TAG_RE = re.compile(r"<[^>]+>")


def _clean_html(raw: str) -> str:
    if not raw:
        return ""
    text = html.unescape(_TAG_RE.sub(" ", raw))
    return " ".join(text.split()).strip()


def _http_json(url: str, timeout: float = 5.0):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status != 200:
            return None
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def fetch_external_lexical(raw_word: str) -> dict:
    """Query free keyless lexical APIs and normalize into a clean DB record."""
    headword = " ".join((raw_word or "").strip().split())
    wkey = word_key(headword)
    phonetic = None
    audio_url = None
    part_of_speech = None
    definitions: list[dict] = []
    examples: list[str] = []
    synonyms: list[str] = []
    antonyms: list[str] = []
    related: list[str] = []
    sources: list[str] = []

    def add_unique(target: list[str], candidate: str, limit: int = 10):
        c = candidate.strip()
        if not c or len(c) > 120 or word_key(c) == wkey:
            return
        existing = {word_key(x) for x in target}
        if word_key(c) not in existing and len(target) < limit:
            target.append(c)

    # 1. Free Dictionary API (dictionaryapi.dev)
    try:
        encoded = urllib.parse.quote(wkey)
        payload = _http_json(f"https://api.dictionaryapi.dev/api/v2/entries/en/{encoded}")
        if isinstance(payload, list) and payload:
            sources.append("dictionaryapi.dev")
            for entry in payload[:2]:
                if not phonetic and isinstance(entry.get("phonetic"), str) and entry["phonetic"].strip():
                    phonetic = entry["phonetic"].strip()
                for ph in entry.get("phonetics") or []:
                    if not phonetic and isinstance(ph.get("text"), str) and ph["text"].strip():
                        phonetic = ph["text"].strip()
                    aud = (ph.get("audio") or "").strip()
                    if not audio_url and aud.startswith("https://"):
                        audio_url = aud
                for m in entry.get("meanings") or []:
                    pos = (m.get("partOfSpeech") or "").strip()
                    if pos and not part_of_speech:
                        part_of_speech = pos
                    for s in m.get("synonyms") or []:
                        if isinstance(s, str):
                            add_unique(synonyms, s)
                    for a in m.get("antonyms") or []:
                        if isinstance(a, str):
                            add_unique(antonyms, a)
                    for d in (m.get("definitions") or [])[:3]:
                        defn = (d.get("definition") or "").strip()
                        ex = (d.get("example") or "").strip()
                        if defn and len(definitions) < 6:
                            definitions.append({
                                "part_of_speech": pos or "term",
                                "definition": defn[:600],
                                "example": ex[:400] if ex else None,
                            })
                        if ex and len(examples) < 5 and ex not in examples:
                            examples.append(ex[:400])
                        for s in d.get("synonyms") or []:
                            if isinstance(s, str):
                                add_unique(synonyms, s)
                        for a in d.get("antonyms") or []:
                            if isinstance(a, str):
                                add_unique(antonyms, a)
    except (urllib.error.URLError, TimeoutError, ValueError, OSError):
        pass

    # 2. Wiktionary REST API fallback / supplement (especially strong on idioms & phrases)
    if len(definitions) < 2 or not examples:
        try:
            wiki_title = urllib.parse.quote(headword.replace(" ", "_"))
            wdata = _http_json(f"https://en.wiktionary.org/api/rest_v1/page/definition/{wiki_title}")
            if isinstance(wdata, dict) and isinstance(wdata.get("en"), list):
                added_wiki = False
                for section in wdata["en"][:3]:
                    pos = (section.get("partOfSpeech") or "").strip().lower()
                    if pos and not part_of_speech:
                        part_of_speech = pos
                    for d in (section.get("definitions") or [])[:3]:
                        defn = _clean_html(d.get("definition") or "")
                        parsed_examples = [
                            _clean_html(ex)
                            for ex in (d.get("examples") or [])
                            if isinstance(ex, str) and _clean_html(ex)
                        ]
                        ex0 = parsed_examples[0] if parsed_examples else None
                        if defn and len(definitions) < 6 and all(word_key(x["definition"]) != word_key(defn) for x in definitions):
                            definitions.append({
                                "part_of_speech": pos or "phrase",
                                "definition": defn[:600],
                                "example": ex0[:400] if ex0 else None,
                            })
                            added_wiki = True
                        for pex in parsed_examples[:2]:
                            if len(examples) < 5 and pex not in examples:
                                examples.append(pex[:400])
                                added_wiki = True
                if added_wiki:
                    sources.append("wiktionary.org")
        except (urllib.error.URLError, TimeoutError, ValueError, OSError):
            pass

    # 3. Datamuse API for synonyms, antonyms & semantic neighbors
    try:
        q = urllib.parse.quote(wkey)
        ml = _http_json(f"https://api.datamuse.com/words?ml={q}&max=10")
        if isinstance(ml, list) and ml:
            sources.append("datamuse.com")
            for item in ml:
                w = item.get("word")
                tags = item.get("tags") or []
                if isinstance(w, str):
                    if "syn" in tags:
                        add_unique(synonyms, w)
                    add_unique(related, w, limit=12)
        if len(antonyms) < 4 and " " not in wkey:
            ant = _http_json(f"https://api.datamuse.com/words?rel_ant={q}&max=6")
            if isinstance(ant, list):
                for item in ant:
                    if isinstance(item.get("word"), str):
                        add_unique(antonyms, item["word"])
    except (urllib.error.URLError, TimeoutError, ValueError, OSError):
        pass

    status = "ready" if (definitions or synonyms or related) else "not_found"
    return {
        "word_key": wkey,
        "headword": headword or wkey,
        "phonetic": phonetic,
        "audio_url": audio_url,
        "part_of_speech": part_of_speech,
        "definitions": definitions,
        "examples": examples,
        "synonyms": synonyms,
        "antonyms": antonyms,
        "related_words": related,
        "source_apis": sources,
        "status": status,
    }


def _serialize_entry(row: dict | None) -> dict | None:
    if not row or row.get("status") != "ready":
        return None
    return {
        "word_key": row["word_key"],
        "headword": row["headword"],
        "phonetic": row.get("phonetic"),
        "audio_url": row.get("audio_url"),
        "part_of_speech": row.get("part_of_speech"),
        "definitions": row.get("definitions") or [],
        "examples": row.get("examples") or [],
        "synonyms": row.get("synonyms") or [],
        "antonyms": row.get("antonyms") or [],
        "related_words": row.get("related_words") or [],
        "source_apis": row.get("source_apis") or [],
    }


async def upsert_dictionary_entry(cur, entry: dict) -> dict | None:
    await cur.execute(
        """INSERT INTO vocab_dictionary_entries(
             word_key, headword, phonetic, audio_url, part_of_speech,
             definitions, examples, synonyms, antonyms, related_words,
             source_apis, status, fetched_at, updated_at
           ) VALUES (
             %s, %s, %s, %s, %s,
             %s, %s, %s, %s, %s,
             %s, %s, now(), now()
           )
           ON CONFLICT (word_key) DO UPDATE SET
             headword = EXCLUDED.headword,
             phonetic = COALESCE(EXCLUDED.phonetic, vocab_dictionary_entries.phonetic),
             audio_url = COALESCE(EXCLUDED.audio_url, vocab_dictionary_entries.audio_url),
             part_of_speech = COALESCE(EXCLUDED.part_of_speech, vocab_dictionary_entries.part_of_speech),
             definitions = CASE WHEN jsonb_array_length(EXCLUDED.definitions) > 0 THEN EXCLUDED.definitions ELSE vocab_dictionary_entries.definitions END,
             examples = CASE WHEN jsonb_array_length(EXCLUDED.examples) > 0 THEN EXCLUDED.examples ELSE vocab_dictionary_entries.examples END,
             synonyms = CASE WHEN jsonb_array_length(EXCLUDED.synonyms) > 0 THEN EXCLUDED.synonyms ELSE vocab_dictionary_entries.synonyms END,
             antonyms = CASE WHEN jsonb_array_length(EXCLUDED.antonyms) > 0 THEN EXCLUDED.antonyms ELSE vocab_dictionary_entries.antonyms END,
             related_words = CASE WHEN jsonb_array_length(EXCLUDED.related_words) > 0 THEN EXCLUDED.related_words ELSE vocab_dictionary_entries.related_words END,
             source_apis = EXCLUDED.source_apis,
             status = EXCLUDED.status,
             fetched_at = now(),
             updated_at = now()
           RETURNING *""",
        (
            entry["word_key"],
            entry["headword"],
            entry["phonetic"],
            entry["audio_url"],
            entry["part_of_speech"],
            Jsonb(entry["definitions"]),
            Jsonb(entry["examples"]),
            Jsonb(entry["synonyms"]),
            Jsonb(entry["antonyms"]),
            Jsonb(entry["related_words"]),
            entry["source_apis"],
            entry["status"],
        ),
    )
    return _serialize_entry(await cur.fetchone())


async def lookup_or_fetch(cur, raw_word: str, refresh_days: int = 30, allow_network: bool = True) -> dict | None:
    wkey = word_key(raw_word or "")
    if not wkey or len(wkey) > 120:
        return None
    await cur.execute("SELECT * FROM vocab_dictionary_entries WHERE word_key = %s", (wkey,))
    cached = await cur.fetchone()
    if cached:
        age = datetime.now(timezone.utc) - cached["fetched_at"]
        ttl = timedelta(days=refresh_days if cached["status"] == "ready" else 7)
        if age < ttl or not allow_network:
            return _serialize_entry(cached)
    if not allow_network:
        return None
    fetched = await run_in_threadpool(fetch_external_lexical, raw_word)
    return await upsert_dictionary_entry(cur, fetched)


async def batch_lookup_cached(cur, words: list[str]) -> dict[str, dict]:
    keys = list({word_key(w) for w in words if word_key(w)})
    if not keys:
        return {}
    await cur.execute(
        "SELECT * FROM vocab_dictionary_entries WHERE word_key = ANY(%s) AND status = 'ready'",
        (keys,),
    )
    out = {}
    for row in await cur.fetchall():
        ser = _serialize_entry(row)
        if ser:
            out[row["word_key"]] = ser
    return out

"""Persistent PostgreSQL dictionary enrichment backed by keyless free APIs:
1. Free Dictionary API (dictionaryapi.dev) — phonetics, audio MP3, definitions, examples
2. English Wiktionary REST API (en.wiktionary.org) — idioms, phrases & extra senses
3. Datamuse API (api.datamuse.com) — WordNet definitions, IPA phonetics, synonyms & antonyms
"""
import asyncio
import html
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from psycopg.types.json import Jsonb
from starlette.concurrency import run_in_threadpool
from .curated_vocabulary import word_key

USER_AGENT = "FinnaStudyDictionary/1.0 (+https://study.hawayu.in)"
_TAG_RE = re.compile(r"<[^>]+>")
_POS_MAP = {
    "n": "noun",
    "v": "verb",
    "adj": "adjective",
    "adv": "adverb",
    "u": "term",
}


def _clean_html(raw: str) -> str:
    if not raw:
        return ""
    text = html.unescape(_TAG_RE.sub(" ", raw))
    return " ".join(text.split()).strip()


def _normalize_lookup_phrase(raw: str) -> str:
    s = (raw or "").replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    return " ".join(s.strip().split())


def _wiktionary_candidates(headword: str, wkey: str) -> list[str]:
    norm_key = _normalize_lookup_phrase(wkey)
    norm_head = _normalize_lookup_phrase(headword)
    candidates: list[str] = []

    def push(val: str):
        v = val.strip(" .,:;?!\"'")
        if v and v not in candidates:
            candidates.append(v)

    push(norm_key)
    if norm_key.startswith("to ") and len(norm_key) > 5:
        push(norm_key[3:])
    if norm_key.startswith("a ") and len(norm_key) > 4:
        push(norm_key[2:])
    if norm_key.startswith("the ") and len(norm_key) > 6:
        push(norm_key[4:])
    if "someone's" in norm_key:
        push(norm_key.replace("someone's", "one's"))
        if norm_key.startswith("to "):
            push(norm_key[3:].replace("someone's", "one's"))
    elif "one's" in norm_key:
        push(norm_key.replace("one's", "someone's"))
        if norm_key.startswith("to "):
            push(norm_key[3:].replace("one's", "someone's"))
    push(norm_head)
    return candidates[:4]


_dict_api_cooldown_until = 0.0
_datamuse_cooldown_until = 0.0


def _http_json(url: str, timeout: float = 5.0):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if resp.status != 200:
            return None
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def fetch_external_lexical(raw_word: str) -> dict:
    """Query free keyless lexical APIs and normalize into a clean DB record."""
    global _dict_api_cooldown_until, _datamuse_cooldown_until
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

    # 1. Free Dictionary API (dictionaryapi.dev) — backs off politely for 30s on HTTP 429
    if time.monotonic() >= _dict_api_cooldown_until:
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
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                _dict_api_cooldown_until = time.monotonic() + 30.0
        except (urllib.error.URLError, TimeoutError, ValueError, OSError):
            pass

    # 2. Wiktionary REST API fallback / supplement (especially strong on idioms & phrases)
    if len(definitions) < 2 or not examples:
        added_wiki = False
        for candidate_title in _wiktionary_candidates(headword, wkey):
            try:
                wiki_title = urllib.parse.quote(candidate_title.replace(" ", "_"))
                wdata = _http_json(f"https://en.wiktionary.org/api/rest_v1/page/definition/{wiki_title}")
                if isinstance(wdata, dict) and isinstance(wdata.get("en"), list):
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
                            for pex_obj in d.get("parsedExamples") or []:
                                if isinstance(pex_obj, dict) and isinstance(pex_obj.get("example"), str):
                                    cleaned_pex = _clean_html(pex_obj["example"])
                                    if cleaned_pex and cleaned_pex not in parsed_examples:
                                        parsed_examples.append(cleaned_pex)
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
                        break
            except (urllib.error.URLError, TimeoutError, ValueError, OSError):
                continue
        if added_wiki and "wiktionary.org" not in sources:
            sources.append("wiktionary.org")

    # 3. Datamuse API for WordNet definitions, IPA phonetics, synonyms, antonyms & semantic neighbors
    if time.monotonic() >= _datamuse_cooldown_until:
        try:
            norm_q = _normalize_lookup_phrase(wkey)
            q = urllib.parse.quote(norm_q)
            added_dm = False
            if not definitions or not phonetic:
                sp = _http_json(f"https://api.datamuse.com/words?sp={q}&md=dpr&ipa=1&max=1")
                if isinstance(sp, list) and sp and word_key(sp[0].get("word") or "") == word_key(norm_q):
                    item0 = sp[0]
                    for tag in item0.get("tags") or []:
                        if isinstance(tag, str):
                            if tag in _POS_MAP and not part_of_speech:
                                part_of_speech = _POS_MAP[tag]
                            elif tag.startswith("ipa_pron:") and not phonetic:
                                ipa = tag.split(":", 1)[1].strip()
                                if ipa:
                                    phonetic = f"/{ipa}/"
                                    added_dm = True
                    for raw_def in (item0.get("defs") or [])[:4]:
                        if not isinstance(raw_def, str):
                            continue
                        if "\t" in raw_def:
                            raw_pos, def_body = raw_def.split("\t", 1)
                            pos_label = _POS_MAP.get(raw_pos.strip(), raw_pos.strip() or "term")
                        else:
                            pos_label, def_body = part_of_speech or "term", raw_def
                        def_body = " ".join(def_body.strip().split())
                        if def_body and len(definitions) < 6 and all(word_key(x["definition"]) != word_key(def_body) for x in definitions):
                            if not part_of_speech and pos_label != "term":
                                part_of_speech = pos_label
                            definitions.append({
                                "part_of_speech": pos_label,
                                "definition": def_body[:600],
                                "example": None,
                            })
                            added_dm = True

            ml = _http_json(f"https://api.datamuse.com/words?ml={q}&max=10")
            if isinstance(ml, list) and ml:
                added_dm = True
                for item in ml:
                    w = item.get("word")
                    tags = item.get("tags") or []
                    if isinstance(w, str):
                        if "syn" in tags:
                            add_unique(synonyms, w)
                        add_unique(related, w, limit=12)
            if len(antonyms) < 4 and " " not in norm_q:
                ant = _http_json(f"https://api.datamuse.com/words?rel_ant={q}&max=6")
                if isinstance(ant, list) and ant:
                    added_dm = True
                    for item in ant:
                        if isinstance(item.get("word"), str):
                            add_unique(antonyms, item["word"])
            if added_dm and "datamuse.com" not in sources:
                sources.append("datamuse.com")
        except urllib.error.HTTPError as exc:
            if exc.code in (403, 429):
                _datamuse_cooldown_until = time.monotonic() + 60.0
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


async def batch_lookup_or_fetch(
    cur,
    words: list[str],
    refresh_days: int = 30,
    concurrency: int = 8,
    force_retry_not_found: bool = False,
    sleep_s: float = 0.0,
) -> dict[str, dict]:
    """Batch DB check + concurrent external enrichment + PostgreSQL upsert."""
    by_key: dict[str, str] = {}
    for raw in words:
        wk = word_key(raw or "")
        if wk and len(wk) <= 120 and wk not in by_key:
            by_key[wk] = raw
    if not by_key:
        return {}

    await cur.execute(
        "SELECT * FROM vocab_dictionary_entries WHERE word_key = ANY(%s)",
        (list(by_key.keys()),),
    )
    now = datetime.now(timezone.utc)
    out: dict[str, dict] = {}
    to_fetch: list[str] = []
    seen_cached: set[str] = set()
    for row in await cur.fetchall():
        wk = row["word_key"]
        seen_cached.add(wk)
        if force_retry_not_found and row["status"] != "ready":
            to_fetch.append(by_key[wk])
            continue
        age = now - row["fetched_at"]
        ttl = timedelta(days=refresh_days if row["status"] == "ready" else 7)
        if age < ttl:
            ser = _serialize_entry(row)
            if ser:
                out[wk] = ser
        else:
            to_fetch.append(by_key[wk])

    for wk, raw in by_key.items():
        if wk not in seen_cached:
            to_fetch.append(raw)

    if to_fetch:
        sem = asyncio.Semaphore(max(1, min(16, concurrency)))

        async def _worker(raw_w: str) -> dict:
            async with sem:
                res = await run_in_threadpool(fetch_external_lexical, raw_w)
                if sleep_s > 0:
                    await asyncio.sleep(sleep_s)
                return res

        fetched_entries = await asyncio.gather(*(_worker(w) for w in to_fetch))
        for entry in fetched_entries:
            saved = await upsert_dictionary_entry(cur, entry)
            if saved:
                out[entry["word_key"]] = saved

    return out

#!/usr/bin/env python3
"""Batch-classify remaining untopic'd `mizo` questions into the 5 official MPSC Mizo
syllabus topics — and cleanly evict any remaining non-Mizo stragglers to their real
active `review_taxonomy` subject/topic.

Uses the server's configured free-tier providers (Groq Free / Gemini Free) in compact
20-question batches (~28 calls total for ~560 rows, 0 chat tokens).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT = SCRIPT_DIR.parent
API_DIR = ROOT / 'api'
for p in (SCRIPT_DIR, API_DIR, ROOT):
    if p.exists() and str(p) not in sys.path:
        sys.path.insert(0, str(p))

import psycopg
from psycopg.rows import dict_row
import requests

from app.services.current_affairs_providers import gemini_settings, groq_settings
from app.services.youtube_current_affairs import _extract_json_object

SYSTEM_PROMPT = '''Classify each MPSC exam question currently tagged under `mizo` (with no topic) into the exact right official syllabus taxonomy path.

PRIMARY MIZO TOPICS (use these for ALL genuine Mizo language/literature AND static Mizoram knowledge, even when written in English):
1. subject_id="mizo", topic_id="mizo/society-and-culture"
   -> Traditional Mizo society, Zawlbuk, Tlawmngaihna, Thangchhuah, Bawi, Lal/Upa/Val Upa, Sadawt/Puithiam, Chhiah, marriage & customary law (Man, Palai, Sawn, Falak, Lawichal), festivals (Chapchar/Mim/Pawl Kut), dances (Cheraw, Khuallam, Chheihlam, Chai, Solakia), Puan/attire, musical instruments (Tumphit, Khuang, Dar), folktales/myths (Chhura, Liandova, Lasi, Khuavang, Tualvungi), Vangchhia megaliths, traditional games/weapons/cuisine/taboos.
2. subject_id="mizo", topic_id="mizo/history"
   -> History of Mizoram: origins & Thlang tlak migration (Chhinlung, Selesih), inter-clan wars (Chhak leh Thlang Indo), Lushai Chiefs (Vanhnuailiana, Ropuiliani, Suakpuilala, Bengkhuaia, Khuangchera, Taitesena), British expeditions & Lushai Hills administration, Christian missionaries (Lorrain/Pu Buanga, Savidge/Sap Upa, D.E. Jones, Fraser), Mautam/Thingtam famines, Mizo Union, MNF, Laldenga, insurgency, UT 1972, Peace Accord 1986, Statehood 1987, first CMs/Governors/MPs, abolition of chieftainship.
3. subject_id="mizo", topic_id="mizo/geography-and-economy"
   -> Mizoram geography, districts, boundaries, peaks (Phawngpui, Lengteng), rivers (Tlawng, Chhimtuipui, Tuirial, Tuivawl), lakes/waterfalls (Palak, Tam Dil, Vantawng), Dampa/Murlen parks, Tropic of Cancer, NHs/Lengpui/Bairabi-Sairang, Census demography/literacy/population, jhum/agriculture/sericulture/horticulture/forests/hydel/economy, Article 371G, Mizoram Legislative Assembly, Autonomous District Councils (LADC, MADC, CADC), state symbols.
4. subject_id="mizo", topic_id="mizo/literature"
   -> Mizo authors, poets, books, essays, novels, Padma Shri in Literature, newspapers (Mizo leh Vai Chanchinbu), Mizo Academy of Letters, folk & traditional songs (Dar Hla, Puma Zai, Lengzem, Chawngchen Zai, Bawh Hla, Hlado).
5. subject_id="mizo", topic_id="mizo/grammar"
   -> Mizo language, Mizo Tawng Ziak Dan, Mizo grammar/spelling/parts of speech, Mizo idioms (Tawng Upa), Mizo proverbs (Thufing), Mizo vocabulary, Mizo-English / English-Mizo translation, Mizo comprehension/composition.

EVICTION RULE (ONLY if the question has NOTHING to do with Mizo language/literature OR Mizoram):
- Mizoram state departmental acts/rules, Police Manual, Excise & Narcotics Act, Land Revenue Act, Village Council Act, JERC -> subject_id="mizoram-administration-and-law", topic_id="mizoram-administration-and-law/state-acts-and-rules" (or "mizoram-administration-and-law/land-and-revenue" or "mizoram-administration-and-law/village-and-district-councils").
- Dated Mizoram current affairs (specific recent news/awards/appointments/sports matches) -> subject_id="general-studies", topic_id="general-studies/current-affairs".
- Non-Mizo technical/general subjects (only when clearly NOT about Mizo/Mizoram):
  - Library Science -> subject_id="library-science", topic_id=null
  - Service Rules / CCS Conduct/Pension/Leave -> subject_id="service-rules-and-office-procedure", topic_id=null
  - Financial Rules / Accounts / GFR / Treasury -> subject_id="financial-rules-and-accounts", topic_id=null
  - English grammar/vocab/writing -> subject_id="english", topic_id="english/grammar" | "english/vocabulary" | "english/writing"
  - General Studies (Indian History/Polity/Geography/Economy/Environment) -> subject_id="general-studies", topic_id="general-studies/indian-history" | "general-studies/indian-polity" | "general-studies/geography" | "general-studies/indian-economy" | "general-studies/environment"
  - General Knowledge -> subject_id="general-knowledge", topic_id="general-knowledge/static-gk" | "general-knowledge/art-and-culture" | "general-knowledge/sports"
  - General Science -> subject_id="science", topic_id="science/physics" | "science/chemistry" | "science/biology"
  - Other active technical subjects: "mathematics", "reasoning-and-aptitude", "computer-science", "commerce", "economics", "statistics", "agriculture", "forestry", "education", "law", "sociology", "psychology", "architecture", "civil-engineering", "electrical-engineering", "mechanical-engineering", "geology", "mining", "physics", "chemistry", "biology", "medicine", "nursing", "veterinary" (use topic_id=null if unsure of sub-topic).

NEVER output `general-studies/mizoram` (retired).
Return ONLY JSON: {"items": [{"id": "...", "subject_id": "...", "topic_id": "..." or null}]}'''


def call_provider(items: list[dict], provider: str = 'groq') -> list[dict]:
    payload = json.dumps({'questions': items}, ensure_ascii=False)
    order = ['groq', 'gemini'] if provider == 'groq' else ['gemini', 'groq']
    last_err = None
    for attempt in range(3):
        for prov in order:
            try:
                if prov == 'groq':
                    key, model = groq_settings()
                    r = requests.post(
                        'https://api.groq.com/openai/v1/chat/completions',
                        headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'},
                        json={
                            'model': model,
                            'temperature': 0.0,
                            'max_tokens': 4096,
                            'response_format': {'type': 'json_object'},
                            'messages': [
                                {'role': 'system', 'content': SYSTEM_PROMPT},
                                {'role': 'user', 'content': payload},
                            ],
                        },
                        timeout=(10, 90),
                        allow_redirects=False,
                    )
                    if r.status_code == 429:
                        last_err = RuntimeError('Groq HTTP 429')
                        continue
                    if r.status_code != 200:
                        raise RuntimeError(f'Groq HTTP {r.status_code}')
                    text = (r.json().get('choices', [{}])[0].get('message', {}).get('content') or '').strip()
                else:
                    key, model = gemini_settings()
                    r = requests.post(
                        'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
                        headers={'x-goog-api-key': key},
                        json={
                            'system_instruction': {'parts': [{'text': SYSTEM_PROMPT}]},
                            'contents': [{'role': 'user', 'parts': [{'text': payload}]}],
                            'generationConfig': {
                                'temperature': 0.0,
                                'maxOutputTokens': 6000,
                                'responseMimeType': 'application/json',
                                'thinkingConfig': {'thinkingLevel': 'LOW'},
                            },
                        },
                        timeout=(10, 120),
                        allow_redirects=False,
                    )
                    if r.status_code == 429:
                        last_err = RuntimeError('Gemini HTTP 429')
                        continue
                    if r.status_code != 200:
                        raise RuntimeError(f'Gemini HTTP {r.status_code}')
                    text = ''.join(
                        p.get('text', '')
                        for p in r.json().get('candidates', [{}])[0].get('content', {}).get('parts', [])
                        if not p.get('thought')
                    ).strip()
                data = _extract_json_object(text)
                rows = data.get('items')
                if isinstance(rows, list) and rows:
                    return rows
                raise ValueError('Missing items list in JSON response')
            except Exception as err:
                last_err = err
                continue
        time.sleep(15.0 * (attempt + 1))
    raise RuntimeError(f'All providers failed: {last_err}')


def main() -> int:
    parser = argparse.ArgumentParser(description='Classify remaining untopicd mizo rows via free-tier LLM.')
    parser.add_argument('--batch-size', type=int, default=20)
    parser.add_argument('--limit', type=int, default=700)
    parser.add_argument('--provider', choices=['groq', 'gemini'], default='groq')
    parser.add_argument('--delay', type=float, default=1.0)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()

    dsn = os.environ.get('DATABASE_URL') or ''
    if not dsn and not os.environ.get('PGDATABASE'):
        print('ERROR: Set DATABASE_URL or PGHOST/PGUSER/PGPASSWORD/PGDATABASE.', file=sys.stderr)
        return 2

    with psycopg.connect(dsn, row_factory=dict_row, autocommit=False) as conn:
        tax_rows = conn.execute(
            'SELECT id, label, parent_id, level FROM review_taxonomy WHERE active = true'
        ).fetchall()
        subjects = {r['id']: r['label'] for r in tax_rows if r['level'] == 'subject'}
        topics = {r['id']: (r['parent_id'], r['label']) for r in tax_rows if r['level'] == 'topic'}

        pending = conn.execute(
            """SELECT q.id, q.type, q.question, q.options::text AS options_text,
                      (SELECT p2.exam_name
                         FROM appearances a2 JOIN papers p2 ON p2.id = a2.paper_id
                        WHERE a2.canonical_id = q.id
                        ORDER BY p2.year DESC NULLS LAST LIMIT 1) AS exam_name
                 FROM canonical_questions q
                 JOIN question_classifications qc
                   ON qc.question_id = q.id AND qc.review_status = 'approved'
                WHERE qc.subject_id = 'mizo'
                  AND qc.topic_id IS NULL
                  AND q.status <> 'merged'
                ORDER BY q.id
                LIMIT %s""",
            (args.limit,),
        ).fetchall()

        print(f'Remaining untopicd mizo rows: {len(pending)}')
        if args.dry_run or not pending:
            return 0

        updated = 0
        evicted = 0
        invalid = 0
        step = max(1, min(args.batch_size, 30))

        for i in range(0, len(pending), step):
            chunk = pending[i : i + step]
            compact = [
                {
                    'id': r['id'],
                    'exam': (r.get('exam_name') or '')[:120],
                    'question': (r['question'] or '')[:450],
                    'options': (r.get('options_text') or '')[:220],
                }
                for r in chunk
            ]
            valid_ids = {r['id'] for r in chunk}
            print(f'Batch {i // step + 1}/{(len(pending) + step - 1) // step} ({len(chunk)} rows)…', flush=True)
            try:
                decisions = call_provider(compact, provider=args.provider)
            except Exception as err:
                print(f'  ! batch error: {err}', file=sys.stderr, flush=True)
                time.sleep(3.0)
                continue

            for d in decisions:
                qid = d.get('id')
                sid = d.get('subject_id')
                tid = d.get('topic_id') or None
                if qid not in valid_ids or sid not in subjects:
                    invalid += 1
                    continue
                if tid is not None:
                    if tid not in topics or topics[tid][0] != sid:
                        # Reject mismatched topic, fall back to subject-only if non-mizo, or skip if mizo
                        if sid == 'mizo':
                            invalid += 1
                            continue
                        tid = None
                if sid == 'mizo' and tid is None:
                    invalid += 1
                    continue
                slabel = subjects[sid]
                tlabel = topics[tid][1] if tid else None
                conn.execute(
                    """UPDATE question_classifications
                          SET subject_id = %s,
                              subject_label = %s,
                              topic_id = %s,
                              topic_label = %s,
                              subtopic_id = NULL,
                              subtopic_label = NULL,
                              taxonomy_version = '2.4-mizo-syllabus',
                              updated_at = now()
                        WHERE question_id = %s
                          AND subject_id = 'mizo'
                          AND topic_id IS NULL""",
                    (sid, slabel, tid, tlabel, qid),
                )
                updated += 1
                if sid != 'mizo':
                    evicted += 1
            conn.commit()
            print(f'  ✓ updated={updated} (evicted_non_mizo={evicted}, invalid={invalid})', flush=True)
            if args.delay > 0:
                time.sleep(args.delay)

        summary = conn.execute(
            """SELECT COALESCE(qc.topic_id, '(null)') AS topic_id,
                      COALESCE(qc.topic_label, '(unclassified)') AS label,
                      count(*)::int AS total
                 FROM canonical_questions q
                 JOIN question_classifications qc ON qc.question_id = q.id AND qc.review_status = 'approved'
                WHERE qc.subject_id = 'mizo' AND q.status <> 'merged'
                GROUP BY 1, 2
                ORDER BY total DESC"""
        ).fetchall()
        print('\nFinal Mizo taxonomy distribution:')
        for row in summary:
            print(f"  {row['topic_id']:<28} {row['label']:<38} {row['total']}")
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

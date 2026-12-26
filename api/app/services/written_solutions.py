"""Review-gated worked solutions for written/descriptive questions.

Enforces `docs/HUMAN-VOICE-GUARDRAIL.md` and `CLAUDE.md`:
- Every learner-facing field (`final_answer`, `worked_steps`, `key_note`) must pass
  `check_ai_leak()` before saving or publishing.
- Internal model/provider provenance is stored privately for audit and never
  exposed in public learner responses.
- Batch solving supports free-tier Gemini / Groq providers with automatic failover
  and strict skip-on-missing-context rules (no invented figures or missing passages).
"""
from __future__ import annotations

import hashlib
import json
import os
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
import requests

from .current_affairs_providers import gemini_settings, groq_settings
from .explanation_voice import (
    HUMAN_VOICE_PROMPT_RULES,
    check_ai_leak,
    check_explanation_voice,
    guardrail_check,
)
from .youtube_current_affairs import (
    ConfigurationError,
    PipelineError,
    ProviderDeferred,
    _extract_json_object,
)

PROMPT_VERSION = 'ws-obj-1'

STEM_SUBJECTS = frozenset({
    'mathematics', 'physics', 'chemistry', 'biology', 'science',
    'computer-science', 'electrical-engineering', 'civil-engineering',
    'mechanical-engineering', 'electronics', 'statistics', 'accounting',
    'commerce', 'economics', 'engineering', 'agriculture', 'forestry',
    'environmental-science', 'geology', 'medicine', 'veterinary',
})

LANGUAGE_SUBJECTS = frozenset({'english', 'mizo', 'hindi'})

STEM_RE = re.compile(
    r'\b(calculate|compute|evaluate|simplify|solve|derive|prove that|find the value|'
    r'determine the|resistance|voltage|current|biot-?savart|integral|derivative|'
    r'matrix|equation|probability|variance|standard deviation|balance sheet|'
    r'depreciation|journal entry|compound interest|simple interest|load|torque|'
    r'velocity|acceleration|wavelength|molarity|ph value|ohm|watt|joule|newton)\b',
    re.I,
)

LANGUAGE_RE = re.compile(
    r'\b(change the voice|active voice|passive voice|indirect speech|direct speech|'
    r'antonym|synonym|idiom|one word substitution|fill in the blank|correct the following|'
    r'rewrite the following|punctuate|preposition|correct tense|plural|gender|'
    r'make sentence|use the following in sentence|translate|abbreviation|full form)\b',
    re.I,
)

MISSING_PASSAGE_RE = re.compile(
    r'\b(in the above passage|from the above passage|from the passage|in the passage|'
    r'given passage|following passage|read the passage)\b',
    re.I,
)

CROSS_BATCH_REF_RE = re.compile(
    r'\b(same as previous|previous entry|see previous|as in the previous|identical to previous|'
    r'same as the previous|previous question)\b',
    re.I,
)


def missing_context_reason(question: str, passage: str | None = None) -> str | None:
    """Detect prompts that depend on an unattached passage before burning model tokens."""
    q = (question or '').strip()
    p = (passage or '').strip()
    if MISSING_PASSAGE_RE.search(q) and len(p) < 40:
        return 'Requires a reading passage that is not attached to this record.'
    return None


def question_sha256(question: str, direction: str | None = None, passage: str | None = None) -> str:
    """Stable digest binding a worked solution to the exact source question text."""
    payload = '\n---\n'.join([
        (direction or '').strip(),
        (passage or '').strip(),
        (question or '').strip(),
    ])
    return hashlib.sha256(payload.encode('utf-8')).hexdigest()


def classify_objective_bucket(subject_id: str | None, question_text: str) -> Literal['language', 'stem', 'general']:
    sid = (subject_id or '').strip().lower()
    if sid in LANGUAGE_SUBJECTS:
        return 'language'
    if sid in STEM_SUBJECTS:
        return 'stem'
    if STEM_RE.search(question_text or ''):
        return 'stem'
    if LANGUAGE_RE.search(question_text or ''):
        return 'language'
    return 'general'


def validate_solution_fields(
    final_answer: str,
    worked_steps: str,
    key_note: str | None = None,
) -> dict:
    """Hard-block AI/model/prompt leaks and compute human-voice score."""
    fa = (final_answer or '').strip()
    ws = (worked_steps or '').strip()
    kn = (key_note or '').strip() or None
    if len(fa) < 1 or len(fa) > 2000:
        raise ValueError('Final answer must be between 1 and 2,000 characters')
    if len(ws) < 15 or len(ws) > 8000:
        raise ValueError('Worked steps must be between 15 and 8,000 characters')
    if kn and len(kn) > 1000:
        raise ValueError('Key note must be at most 1,000 characters')

    combined = '\n\n'.join(x for x in (fa, ws, kn) if x)
    cross_ref = CROSS_BATCH_REF_RE.search(combined)
    if cross_ref:
        raise ValueError(f"Solution must be standalone (remove cross-reference: {cross_ref.group(0)})")
    check = guardrail_check(combined)
    if not check['ok']:
        first = check['hard_violations'][0]
        raise ValueError(f"Learner solution cannot reference AI/models/prompts ({first['match']})")
    return {
        'final_answer': fa,
        'worked_steps': ws,
        'key_note': kn,
        'voice_score': check['score'],
        'voice_warnings': check['voice_warnings'],
    }


def public_solution_payload(row: dict, *, watermark_fn=None) -> dict:
    """Return ONLY learner-safe fields. Never expose provider/model/prompt provenance."""
    steps = row['worked_steps']
    note = row.get('key_note')
    if watermark_fn is not None:
        steps = watermark_fn(steps) or steps
        if note:
            note = watermark_fn(note) or note
    return {
        'canonical_id': row['canonical_id'],
        'final_answer': row['final_answer'],
        'worked_steps': steps,
        'key_note': note,
        'solution_kind': row.get('solution_kind') or 'objective',
        'verified': row.get('verification_status') == 'owner_verified',
        'updated_at': row['updated_at'].isoformat() if hasattr(row.get('updated_at'), 'isoformat') else row.get('updated_at'),
    }


class SolvedItem(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    canonical_id: str = Field(min_length=1, max_length=120)
    skip: bool = False
    skip_reason: str | None = Field(default=None, max_length=400)
    final_answer: str | None = Field(default=None, max_length=2000)
    worked_steps: str | None = Field(default=None, max_length=8000)
    key_note: str | None = Field(default=None, max_length=1000)

    @model_validator(mode='after')
    def check_fields(self):
        if self.skip:
            if not self.skip_reason:
                self.skip_reason = 'Insufficient printed context or missing figure'
            return self
        if not self.final_answer or not self.worked_steps:
            raise ValueError(f'Item {self.canonical_id}: non-skipped item requires final_answer and worked_steps')
        validate_solution_fields(self.final_answer, self.worked_steps, self.key_note)
        return self


class BatchSolutionResponse(BaseModel):
    model_config = ConfigDict(extra='forbid')
    solutions: list[SolvedItem] = Field(min_length=1, max_length=30)


BASE_SOLVER_INSTRUCTIONS = (
    'You are preparing concise, accurate worked solutions for past Indian competitive examination '
    '(MPSC / Mizoram state / UPSC / technical) written questions.\n'
    'Return ONLY a JSON object with shape:\n'
    '{"solutions": [{"canonical_id": "...", "skip": false, "final_answer": "...", '
    '"worked_steps": "...", "key_note": "..."}]}\n'
    'Rules:\n'
    '1. If a question is truncated, depends on an unseen figure/diagram/table/passage, or is genuinely '
    'unanswerable without guessing, set "skip": true and give a short "skip_reason" (leave final_answer/worked_steps null). '
    'Never fabricate missing numbers, options, or passages.\n'
    '2. If a question contains multiple numbered sub-parts (e.g. (a), (b), (c)), answer every sub-part cleanly in order.\n'
    '3. Keep "final_answer" crisp and direct (the exact corrected sentence(s), word(s), full form(s), or final numeric result with units).\n'
    '4. Keep "worked_steps" clear, compact, and textbook-style — use plain line breaks, never bloated essays or redundant conclusions.\n'
    '5. Every item MUST be 100% standalone. Never write "same as previous entry" or refer to another question in the batch.\n'
    '6. Optional "key_note": at most one crisp sentence with the governing rule, formula, or common exam pitfall (or null).\n'
    '7. ' + HUMAN_VOICE_PROMPT_RULES
)

SYSTEM_PROMPT_LANGUAGE = (
    BASE_SOLVER_INSTRUCTIONS + '\n'
    'Domain focus (English / Mizo / Grammar & Vocabulary): '
    'Give the exact corrected form, transformation (voice, narration, tense, preposition, idiom, synonym/antonym, '
    'one-word substitution, or full form) in "final_answer", and state the exact grammatical rule or usage cleanly in "worked_steps". '
    'Double-check tense and aspect strictly (e.g., present continuous passive uses "is/are being + past participle", never "will be"). '
    'For Mizo prompts, keep Mizo terms accurate and natural; skip if the Mizo prompt is garbled or uncertain.'
)

SYSTEM_PROMPT_STEM = (
    BASE_SOLVER_INSTRUCTIONS + '\n'
    'Domain focus (Mathematics / Physics / Chemistry / Engineering / Accounting / Economics): '
    'Double-check every sign, unit conversion, formula, and arithmetic step before writing "final_answer". '
    'Show each formula and substituted step cleanly in "worked_steps", include exact SI or standard units, '
    'and round sensibly (stating exact fractions/radicals alongside decimal values when helpful).'
)


def _system_prompt_for(bucket: str) -> str:
    return SYSTEM_PROMPT_STEM if bucket == 'stem' else SYSTEM_PROMPT_LANGUAGE


def _parse_and_validate_batch(raw_text: str, expected_ids: set[str]) -> list[SolvedItem]:
    data = _extract_json_object(raw_text)
    if 'solutions' not in data or not isinstance(data['solutions'], list):
        raise ValueError('JSON must contain a "solutions" list')
    cleaned = []
    for item in data['solutions']:
        if not isinstance(item, dict):
            continue
        cleaned.append({
            k: item[k]
            for k in ('canonical_id', 'skip', 'skip_reason', 'final_answer', 'worked_steps', 'key_note')
            if k in item
        })
    parsed = BatchSolutionResponse.model_validate({'solutions': cleaned})
    seen: set[str] = set()
    valid: list[SolvedItem] = []
    for item in parsed.solutions:
        if item.canonical_id not in expected_ids or item.canonical_id in seen:
            continue
        seen.add(item.canonical_id)
        valid.append(item)
    if not valid:
        raise ValueError('No matching canonical_id returned in solutions')
    return valid


def _batch_voice_repair_issue(items: list[SolvedItem]) -> str | None:
    for item in items:
        if item.skip:
            continue
        combined = '\n'.join(x for x in (item.final_answer, item.worked_steps, item.key_note) if x)
        leaks = check_ai_leak(combined)
        if leaks:
            return f"Item {item.canonical_id} leaked AI/model wording ({leaks[0]['match']}). Rewrite cleanly in natural human textbook prose."
        warns = check_explanation_voice(combined)
        if len(warns) >= 2:
            codes = ', '.join(w['code'] for w in warns[:3])
            return f"Item {item.canonical_id} sounded robotic ({codes}). Start directly with the fact/formula and remove chatbot fillers."
    return None


def _call_gemini(system_prompt: str, user_payload: str, *, thinking_level: str) -> tuple[str, str]:
    key, model = gemini_settings()
    body = {
        'system_instruction': {'parts': [{'text': system_prompt}]},
        'contents': [{'role': 'user', 'parts': [{'text': user_payload}]}],
        'generationConfig': {
            'temperature': 0.15,
            'maxOutputTokens': 12000,
            'responseMimeType': 'application/json',
            'thinkingConfig': {'thinkingLevel': thinking_level},
        },
    }
    try:
        response = requests.post(
            'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
            headers={'x-goog-api-key': key},
            json=body,
            timeout=(10, 180),
            allow_redirects=False,
        )
    except requests.RequestException as err:
        raise PipelineError(f'Gemini request failed: {err.__class__.__name__}') from None
    if response.status_code in {429, 500, 502, 503, 504}:
        raise ProviderDeferred(f'Gemini returned HTTP {response.status_code}')
    if response.status_code != 200:
        raise PipelineError(f'Gemini returned HTTP {response.status_code}')
    data = response.json()
    text = ''.join(
        p.get('text', '')
        for p in data.get('candidates', [{}])[0].get('content', {}).get('parts', [])
        if not p.get('thought')
    ).strip()
    return text, model


def _call_groq(system_prompt: str, user_payload: str) -> tuple[str, str]:
    key, model = groq_settings()
    body = {
        'model': model,
        'temperature': 0.15,
        'max_tokens': 8192,
        'response_format': {'type': 'json_object'},
        'messages': [
            {'role': 'system', 'content': system_prompt},
            {'role': 'user', 'content': user_payload},
        ],
    }
    try:
        response = requests.post(
            'https://api.groq.com/openai/v1/chat/completions',
            headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'},
            json=body,
            timeout=(10, 120),
            allow_redirects=False,
        )
    except requests.RequestException as err:
        raise PipelineError(f'Groq request failed: {err.__class__.__name__}') from None
    if response.status_code in {429, 500, 502, 503, 504}:
        raise ProviderDeferred(f'Groq returned HTTP {response.status_code}')
    if response.status_code != 200:
        raise PipelineError(f'Groq returned HTTP {response.status_code}')
    data = response.json()
    text = (data.get('choices', [{}])[0].get('message', {}).get('content') or '').strip()
    return text, model


def solve_batch(
    items: list[dict],
    *,
    bucket: Literal['language', 'stem', 'general'],
    provider: Literal['auto', 'gemini', 'groq'] = 'auto',
) -> tuple[list[SolvedItem], str, str]:
    """Solve a compact batch of objective written questions using free-tier providers.

    Returns `(solved_items, provider_name, model_name)`.
    """
    if not items:
        return [], provider, ''
    expected_ids = {it['canonical_id'] for it in items}
    system_prompt = _system_prompt_for(bucket)
    compact_input = [
        {
            'canonical_id': it['canonical_id'],
            'subject': it.get('subject') or '',
            'exam': it.get('exam') or '',
            'year': it.get('year'),
            'direction': (it.get('direction') or '')[:400],
            'passage': (it.get('passage') or '')[:1500],
            'question': (it.get('question') or '')[:3000],
        }
        for it in items
    ]
    base_payload = json.dumps({'questions': compact_input}, ensure_ascii=False)
    thinking_level = 'MEDIUM' if bucket == 'stem' else 'LOW'

    if provider == 'auto':
        # Prefer Gemini Free first (supports explicit LOW/MEDIUM thinking levels), fail over to Groq Free.
        order = ['gemini', 'groq']
    else:
        order = [provider]

    last_err: Exception | None = None
    for prov in order:
        repair_note = ''
        for attempt in range(2):
            payload = base_payload + (f'\nPrevious validation errors to fix: {repair_note}' if repair_note else '')
            try:
                if prov == 'gemini':
                    raw_text, model_name = _call_gemini(system_prompt, payload, thinking_level=thinking_level)
                elif prov == 'groq':
                    raw_text, model_name = _call_groq(system_prompt, payload)
                else:
                    raise ConfigurationError(f'Unsupported provider: {prov}')
                solved = _parse_and_validate_batch(raw_text, expected_ids)
                if attempt == 0:
                    issue = _batch_voice_repair_issue(solved)
                    if issue:
                        repair_note = issue
                        continue
                return solved, prov, model_name
            except (ConfigurationError, ProviderDeferred) as err:
                last_err = err
                break  # Try failover provider
            except (ValueError, KeyError, IndexError) as err:
                repair_note = str(err)[:800]
                last_err = err
            except PipelineError as err:
                last_err = err
                break
    raise PipelineError(f'Batch solving failed across providers {order}: {last_err}')

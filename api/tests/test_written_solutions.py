"""Tests for review-gated written model solutions (0173 + public reveal + admin review)."""
from __future__ import annotations

import json
from uuid import uuid4

import pytest

from app.config import settings
from app.services.account_identity import csrf_token
from app.services.written_solutions import (
    PROMPT_VERSION,
    classify_objective_bucket,
    missing_context_reason,
    public_solution_payload,
    question_sha256,
    solve_batch,
    validate_solution_fields,
)

ORIGIN = {'Origin': settings.public_origin}


def _register_owner(client, conn):
    email = f'ws-owner-{uuid4().hex[:8]}@example.test'
    r = client.post(
        '/api/auth/register',
        json={'email': email, 'password': 'CorrectHorseBattery99!'},
        headers=ORIGIN,
    )
    assert r.status_code in (200, 201), r.text
    uid = conn.execute('SELECT id FROM users WHERE email = %s', (email,)).fetchone()[0]
    token = client.cookies.get('ism_session', '')
    with conn.transaction():
        conn.execute("UPDATE users SET email_verified_at = now() WHERE id = %s", (uid,))
        conn.execute(
            """INSERT INTO review_grants(user_id, role, subject_id, granted_by, reason)
               VALUES (%s, 'owner', NULL, %s, 'Synthetic owner grant for written solutions test')""",
            (uid, uid),
        )
        conn.execute('UPDATE auth_sessions SET mfa_verified_at = now() WHERE user_id = %s', (uid,))
    return uid, {**ORIGIN, 'X-Review-CSRF': csrf_token(token)}


def _seed_written_question(conn, *, question='Change the voice: "The committee approved the proposal."'):
    paper_id = 'ws-paper-' + uuid4().hex[:8]
    qid = 'ws-q-' + uuid4().hex[:8]
    aid = 'ws-a-' + uuid4().hex[:8]
    with conn.transaction():
        conn.execute(
            "INSERT INTO papers(id, exam_type, exam_name, year) VALUES (%s, 'Direct', 'MPSC English Mains 2025', 2025)",
            (paper_id,),
        )
        conn.execute(
            """INSERT INTO canonical_questions
                 (id, type, question, options, answer_source, status, written_kind, times_asked, first_year, last_year)
               VALUES (%s, 'descriptive', %s, '[]'::jsonb, 'none', 'live', 'objective', 1, 2025, 2025)""",
            (qid, question),
        )
        conn.execute(
            """INSERT INTO appearances(id, canonical_id, paper_id, qnum, type, question)
               VALUES (%s, %s, %s, '1', 'descriptive', %s)""",
            (aid, qid, paper_id, question),
        )
    return qid


def test_bucket_classification_and_guardrail():
    assert classify_objective_bucket('english', 'Change the voice of the sentence.') == 'language'
    assert classify_objective_bucket('physics', 'Derive Biot-Savart law for a circular loop.') == 'stem'
    assert classify_objective_bucket(None, 'Calculate the resistance of a 220V, 100W bulb.') == 'stem'

    ok = validate_solution_fields(
        'The proposal was approved by the committee.',
        'Move the object ("the proposal") to subject position and convert the simple past verb "approved" to "was approved".',
        'Simple past passive takes was/were + past participle.',
    )
    assert ok['voice_score'] == 0

    with pytest.raises(ValueError, match='AI/models/prompts'):
        validate_solution_fields(
            'The proposal was approved by the committee.',
            'This AI-generated solution converts the active verb into passive voice.',
        )

    with pytest.raises(ValueError, match='standalone'):
        validate_solution_fields(
            'Grabbed - seized',
            'Same as previous entry; the passage is identical.',
        )

    assert missing_context_reason('Find synonyms of the words in the above passage.', None) is not None
    assert missing_context_reason('Find synonyms of the words in the above passage.', 'A long reading passage ' * 5) is None


def test_solve_batch_repairs_ai_leak_and_handles_skip(monkeypatch):
    calls = {'n': 0}

    def fake_gemini(system_prompt, user_payload, *, thinking_level):
        calls['n'] += 1
        assert thinking_level == 'LOW'
        if calls['n'] == 1:
            return json.dumps({
                'solutions': [
                    {
                        'canonical_id': 'q1',
                        'skip': False,
                        'final_answer': 'The proposal was approved by the committee.',
                        'worked_steps': 'This AI-generated step moves the object to the subject position.',
                        'key_note': None,
                    },
                    {
                        'canonical_id': 'q2',
                        'skip': True,
                        'skip_reason': 'Refers to an unprinted figure.',
                    },
                ]
            }), 'gemini-3.8-flash'
        return json.dumps({
            'solutions': [
                {
                    'canonical_id': 'q1',
                    'skip': False,
                    'final_answer': 'The proposal was approved by the committee.',
                    'worked_steps': 'Move the object ("the proposal") to subject position and change simple past "approved" to "was approved".',
                    'key_note': 'Simple past passive uses was/were + past participle.',
                },
                {
                    'canonical_id': 'q2',
                    'skip': True,
                    'skip_reason': 'Refers to an unprinted figure.',
                },
            ]
        }), 'gemini-3.8-flash'

    monkeypatch.setattr('app.services.written_solutions._call_gemini', fake_gemini)
    items = [
        {'canonical_id': 'q1', 'question': 'Change voice: The committee approved the proposal.'},
        {'canonical_id': 'q2', 'question': 'Find angle x from the diagram below.'},
    ]
    solved, prov, model = solve_batch(items, bucket='language', provider='gemini')
    assert calls['n'] == 2
    assert prov == 'gemini'
    assert model == 'gemini-3.8-flash'
    assert len(solved) == 2
    assert solved[0].skip is False
    assert solved[1].skip is True


def test_written_solution_staged_gate_public_reveal_and_admin_workflow(client, database):
    conn = database[1]
    _, headers = _register_owner(client, conn)
    q_text = 'Change the voice: "The committee approved the proposal."'
    qid = _seed_written_question(conn, question=q_text)
    sha = question_sha256(q_text)

    # Seed staged solution (must NOT be visible to learners)
    with conn.transaction():
        conn.execute(
            """INSERT INTO written_model_solutions
                 (canonical_id, final_answer, worked_steps, key_note, solution_kind, bucket,
                  status, verification_status, voice_score, source_question_sha256,
                  provider_name, model_name, prompt_version)
               VALUES (%s, %s, %s, %s, 'objective', 'language',
                       'staged', 'unverified', 0, %s,
                       'gemini', 'gemini-3.8-flash', %s)""",
            (
                qid,
                'The proposal was approved by the committee.',
                'Move the object ("the proposal") to subject position and shift simple past "approved" to "was approved".',
                'Simple past passive takes was/were + past participle.',
                sha,
                PROMPT_VERSION,
            ),
        )

    # Staged rows stay invisible on public endpoints
    detail_before = client.get(f'/api/questions/{qid}')
    assert detail_before.status_code == 200
    assert detail_before.json()['has_written_solution'] is False

    reveal_before = client.get(f'/api/questions/{qid}/written-solution')
    assert reveal_before.status_code == 404

    # Admin list sees staged item + counts
    adm_list = client.get('/api/admin/written-solutions', headers=headers, params={'status': 'staged'})
    assert adm_list.status_code == 200, adm_list.text
    assert adm_list.json()['counts']['staged'] >= 1
    row = next(it for it in adm_list.json()['items'] if it['canonical_id'] == qid)
    assert row['stale'] is False
    assert row['provider_name'] == 'gemini'

    # Admin patch rejects AI-leaking edit
    bad_patch = client.patch(
        f'/api/admin/written-solutions/{qid}',
        headers=headers,
        json={'worked_steps': 'This AI-generated working converts active voice to passive voice.'},
    )
    assert bad_patch.status_code == 422

    # Bulk publish clean staged rows
    pub = client.post(
        '/api/admin/written-solutions/bulk-publish',
        headers=headers,
        json={'publish_all_clean': True, 'bucket': 'language'},
    )
    assert pub.status_code == 200, pub.text
    assert pub.json()['published_count'] >= 1

    # Now learner detail + reveal work and expose ZERO internal provenance
    detail_after = client.get(f'/api/questions/{qid}')
    assert detail_after.status_code == 200
    assert detail_after.json()['has_written_solution'] is True

    reveal_after = client.get(f'/api/questions/{qid}/written-solution')
    assert reveal_after.status_code == 200, reveal_after.text
    body = reveal_after.json()
    assert body['final_answer'] == 'The proposal was approved by the committee.'
    assert body['verified'] is True
    assert 'provider_name' not in body
    assert 'model_name' not in body
    assert 'prompt_version' not in body

    # Helper double-check
    sanitized = public_solution_payload({'canonical_id': qid, 'final_answer': 'A', 'worked_steps': 'Steps here for check.', 'provider_name': 'gemini'})
    assert 'provider_name' not in sanitized

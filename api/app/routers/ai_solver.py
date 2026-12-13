"""Fast AI Solver & ChatGPT/Gemini Batch Workflow for Finna Admin Control Centre.

Supports two complementary owner workflows for rapidly solving & correcting
thousands of bank MCQs without bypassing Finna's audited publication pipeline:

  1. ChatGPT / Gemini Chat Copy-Paste Batch (works out of the box, $0 API cost):
     `POST /api/admin/cc/solver/pack` exports 1..50 filtered or selected MCQs
     with their stable canonical IDs and a strict-JSON prompt ready to paste
     into ChatGPT or Gemini chat.

  2. Built-in 1-Click Direct AI Solve (when SOLVER_GEMINI_API_KEY /
     GEMINI_API_KEY or SOLVER_OPENAI_API_KEY / OPENAI_API_KEY is configured):
     `POST /api/admin/cc/solver/direct` solves 1..25 MCQs directly inside Finna.

Both modes feed the same side-by-side owner review table and publish through
`POST /api/admin/cc/solver/apply` → `admin_answer_decisions` +
`bank_contributions` + `bank_publication.queue()` + `question_revisions`.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
from typing import Annotated, Literal
from uuid import uuid4

import requests
from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

from ..db import cursor
from ..services import bank_publication, bank_review as service, mfa
from ..services.review_identity import Actor, identity, require_role
from ..services.review_policy import Proposal, digest
from .admin_answers import baseline as answer_baseline
from .exam_inventory import no_store

router = APIRouter(
    prefix="/api/admin/cc/solver",
    tags=["control-centre-ai-solver"],
    dependencies=[Depends(no_store)],
)

Staff = Annotated[Actor, Depends(identity)]
LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


def _solver_provider() -> tuple[str | None, str | None, str | None, str | None]:
    """Return (provider, api_key, model, base_url) from server environment."""
    gemini_key = (
        os.environ.get("SOLVER_GEMINI_API_KEY")
        or os.environ.get("GEMINI_API_KEY")
        or os.environ.get("CA_GEMINI_API_KEY")
        or ""
    ).strip()
    if gemini_key:
        model = (os.environ.get("SOLVER_GEMINI_MODEL") or "gemini-2.5-flash").strip()
        return ("gemini", gemini_key, model, "https://generativelanguage.googleapis.com/v1beta")

    openai_key = (
        os.environ.get("SOLVER_OPENAI_API_KEY")
        or os.environ.get("OPENAI_API_KEY")
        or ""
    ).strip()
    if openai_key:
        model = (os.environ.get("SOLVER_OPENAI_MODEL") or "gpt-4o-mini").strip()
        base = (os.environ.get("SOLVER_OPENAI_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
        return ("openai", openai_key, model, base)

    return (None, None, None, None)


def _format_chat_prompt(items: list[dict], custom_instruction: str = "") -> str:
    """Build a crisp, strict-JSON prompt for pasting into ChatGPT or Gemini chat."""
    lines = [
        "You are an expert Indian competitive exam (MPSC / UPSC / SSC) faculty solver.",
        "Solve each multiple-choice question below carefully and return ONLY a single valid JSON array inside a ```json``` block.",
        "",
        "For EACH question, return an object with EXACTLY these keys:",
        '  - "id": the exact question ID given (do NOT alter it)',
        '  - "answer": single uppercase option letter ("A", "B", "C", "D", or "E") — or null ONLY if the question/options are genuinely defective/unsolvable',
        '  - "explanation": concise, accurate, learner-friendly worked explanation (at least 1-2 clear sentences, >= 30 characters; show math steps or key factual reason)',
        '  - "confidence": "high", "medium", or "low"',
        '  - "issue": null if clean, or a short note if there is a typo, missing diagram, duplicate option, or factual ambiguity',
    ]
    if custom_instruction.strip():
        lines.append("")
        lines.append(f"Additional owner instruction: {custom_instruction.strip()}")
    lines.append("")
    lines.append("Questions:")
    lines.append("")
    for idx, q in enumerate(items, start=1):
        meta_bits = [bit for bit in [q.get("paper_title"), str(q["year"]) if q.get("year") else None, q.get("subject_label")] if bit]
        header = f"{idx}. [{q['id']}]" + (f" ({' · '.join(meta_bits)})" if meta_bits else "")
        lines.append(header)
        if q.get("direction"):
            lines.append(f"Direction: {q['direction']}")
        if q.get("passage"):
            passage_snip = q["passage"][:1200]
            lines.append(f"Passage: {passage_snip}")
        lines.append(q["question"])
        for opt_idx, opt in enumerate(q.get("options") or []):
            letter = LETTERS[opt_idx] if opt_idx < len(LETTERS) else str(opt_idx + 1)
            lines.append(f"   {letter}) {opt or ''}")
        lines.append("")
    return "\n".join(lines).strip()


def _extract_json_array(raw_text: str) -> list[dict]:
    """Robustly extract a JSON array/object from LLM output (handles code fences)."""
    text = (raw_text or "").strip()
    if not text:
        return []
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fence:
        text = fence.group(1).strip()
    try:
        parsed = json.loads(text)
    except ValueError:
        start = text.find("[")
        end = text.rfind("]")
        if start >= 0 and end > start:
            parsed = json.loads(text[start : end + 1])
        else:
            raise
    if isinstance(parsed, dict):
        if isinstance(parsed.get("items"), list):
            return parsed["items"]
        if isinstance(parsed.get("answers"), list):
            return parsed["answers"]
        if isinstance(parsed.get("results"), list):
            return parsed["results"]
        return [parsed]
    if isinstance(parsed, list):
        return [x for x in parsed if isinstance(x, dict)]
    return []


def _normalize_ai_items(raw_items: list[dict], question_map: dict[str, dict]) -> list[dict]:
    out: list[dict] = []
    for entry in raw_items:
        qid = str(entry.get("id") or entry.get("question_id") or "").strip()
        if not qid or qid not in question_map:
            continue
        q = question_map[qid]
        opts = q.get("options") or []
        ans_raw = entry.get("answer")
        if ans_raw is None and entry.get("answer_letter") is not None:
            ans_raw = entry.get("answer_letter")
        ans_idx: int | None = None
        if isinstance(entry.get("answer_index"), int) and 0 <= entry["answer_index"] < len(opts):
            ans_idx = entry["answer_index"]
        elif isinstance(ans_raw, str):
            m = re.search(r"\b([A-H])\b", ans_raw.strip().upper())
            if not m and len(ans_raw.strip()) == 1 and ans_raw.strip().upper() in LETTERS:
                letter = ans_raw.strip().upper()
            elif m:
                letter = m.group(1)
            else:
                letter = ""
            if letter in LETTERS:
                idx = LETTERS.index(letter)
                if idx < len(opts):
                    ans_idx = idx
        conf = str(entry.get("confidence") or "medium").strip().lower()
        if conf not in {"high", "medium", "low"}:
            conf = "medium"
        explanation = str(entry.get("explanation") or "").strip()
        issue = entry.get("issue")
        issue_str = str(issue).strip() if issue not in (None, "", False) else None
        out.append(
            {
                "id": qid,
                "answer_index": ans_idx,
                "answer_letter": LETTERS[ans_idx] if ans_idx is not None else None,
                "explanation": explanation,
                "confidence": conf,
                "issue": issue_str,
            }
        )
    return out


def _call_direct_llm(provider: str, api_key: str, model: str, base_url: str, prompt: str) -> str:
    if provider == "gemini":
        url = f"{base_url}/models/{model}:generateContent"
        resp = requests.post(
            url,
            headers={"x-goog-api-key": api_key, "content-type": "application/json"},
            json={
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {
                    "temperature": 0.15,
                    "responseMimeType": "application/json",
                },
            },
            timeout=(8, 90),
        )
        if resp.status_code == 429:
            raise HTTPException(429, "Gemini API rate limit reached. Wait a moment or use Chat Copy-Paste mode.")
        if resp.status_code != 200:
            raise HTTPException(502, f"Gemini API returned HTTP {resp.status_code}")
        data = resp.json()
        candidates = data.get("candidates") or []
        parts = ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
        return "".join(str(p.get("text") or "") for p in parts)

    # OpenAI-compatible chat completions
    url = f"{base_url}/chat/completions"
    resp = requests.post(
        url,
        headers={"authorization": f"Bearer {api_key}", "content-type": "application/json"},
        json={
            "model": model,
            "temperature": 0.15,
            "messages": [
                {
                    "role": "system",
                    "content": 'Return strictly a JSON object {"items": [...]} containing the solved MCQ array.',
                },
                {"role": "user", "content": prompt},
            ],
            "response_format": {"type": "json_object"},
        },
        timeout=(8, 90),
    )
    if resp.status_code == 429:
        raise HTTPException(429, "AI provider rate limit reached. Wait a moment or use Chat Copy-Paste mode.")
    if resp.status_code != 200:
        raise HTTPException(502, f"AI provider returned HTTP {resp.status_code}")
    data = resp.json()
    choices = data.get("choices") or []
    return str(((choices[0].get("message") or {}).get("content")) or "") if choices else ""


async def _fetch_pack_rows(cur, actor: Actor, req: PackRequest) -> list[dict]:
    if req.question_ids:
        await cur.execute(
            """SELECT q.id, q.type, q.question, q.direction, q.passage, q.options,
                      q.answer_text, q.answer_source, q.explanation, q.status,
                      q.key_disputed, q.source_defect,
                      bs.answer_status,
                      qc.subject_id, qc.subject_label, qc.topic_label,
                      a.id AS appearance_id, a.paper_id, a.qnum, a.page,
                      a.has_diagram, a.figure_image,
                      p.exam_name AS paper_title, p.year,
                      EXISTS(
                        SELECT 1 FROM bank_contributions bc
                         WHERE bc.canonical_id = q.id AND bc.state IN ('accepted', 'publishing')
                      ) AS has_pending_pub
                 FROM canonical_questions q
                 JOIN bank_answer_status_cache bs ON bs.id = q.id
                 LEFT JOIN question_classifications qc
                   ON qc.question_id = q.id AND qc.review_status = 'approved'
                 LEFT JOIN LATERAL (
                   SELECT id, paper_id, qnum, page, has_diagram, figure_image
                     FROM appearances
                    WHERE canonical_id = q.id
                    ORDER BY is_primary DESC, id
                    LIMIT 1
                 ) a ON true
                 LEFT JOIN papers p ON p.id = a.paper_id
                WHERE q.id = ANY(%s)
                  AND q.type = 'mcq'
                  AND q.status IN ('live', 'held')
                  AND EXISTS(
                    SELECT 1 FROM review_grants g
                     WHERE g.user_id = %s AND g.revoked_at IS NULL
                       AND g.role IN ('owner', 'publisher')
                       AND (g.subject_id IS NULL OR g.subject_id = qc.subject_id)
                  )
                ORDER BY array_position(%s::text[], q.id)""",
            (req.question_ids, actor.id, req.question_ids),
        )
        return await cur.fetchall()

    issue_sql = {
        "all": "TRUE",
        "missing": "q.type='mcq' AND q.answer_text IS NULL",
        "disputed": "q.key_disputed",
        "missing-explanation": "q.type='mcq' AND NULLIF(btrim(q.explanation),'') IS NULL",
        "defect": "q.source_defect IS NOT NULL",
        "held": "q.status='held'",
        "unverified": "q.type='mcq' AND q.answer_text IS NOT NULL AND q.answer_source NOT IN ('official','key')",
    }.get(req.issue, "TRUE")

    q_term = req.q.strip()
    await cur.execute(
        f"""SELECT q.id, q.type, q.question, q.direction, q.passage, q.options,
                   q.answer_text, q.answer_source, q.explanation, q.status,
                   q.key_disputed, q.source_defect,
                   bs.answer_status,
                   qc.subject_id, qc.subject_label, qc.topic_label,
                   a.id AS appearance_id, a.paper_id, a.qnum, a.page,
                   a.has_diagram, a.figure_image,
                   p.exam_name AS paper_title, p.year,
                   EXISTS(
                     SELECT 1 FROM bank_contributions bc
                      WHERE bc.canonical_id = q.id AND bc.state IN ('accepted', 'publishing')
                   ) AS has_pending_pub
              FROM canonical_questions q
              JOIN bank_answer_status_cache bs ON bs.id = q.id
              LEFT JOIN question_classifications qc
                ON qc.question_id = q.id AND qc.review_status = 'approved'
              LEFT JOIN LATERAL (
                SELECT id, paper_id, qnum, page, has_diagram, figure_image
                  FROM appearances
                 WHERE canonical_id = q.id
                 ORDER BY is_primary DESC, id
                 LIMIT 1
              ) a ON true
              LEFT JOIN papers p ON p.id = a.paper_id
             WHERE q.type = 'mcq'
               AND q.status IN ('live', 'held')
               AND EXISTS(
                 SELECT 1 FROM review_grants g
                  WHERE g.user_id = %s AND g.revoked_at IS NULL
                    AND g.role IN ('owner', 'publisher')
                    AND (g.subject_id IS NULL OR g.subject_id = qc.subject_id)
               )
               AND (%s = '' OR q.search @@ plainto_tsquery('english', %s) OR q.id = %s)
               AND (%s::text IS NULL OR qc.subject_id = %s OR (%s = 'gk-gs' AND qc.subject_id IN ('general-knowledge','general-studies')))
               AND (%s::text IS NULL OR bs.answer_status = %s)
               AND (%s::text IS NULL OR a.paper_id = %s)
               AND (%s::int IS NULL OR p.year = %s)
               AND (%s::text IS NULL OR EXISTS(SELECT 1 FROM bank_exam_papers ep WHERE ep.paper_id = a.paper_id AND ep.exam_id = %s))
               AND (%s::text IS NULL OR EXISTS(SELECT 1 FROM v_question_paths tp WHERE tp.question_id = q.id AND tp.topic_id = %s))
               AND ({issue_sql})
             ORDER BY q.id
             LIMIT %s OFFSET %s""",
        (
            actor.id,
            q_term,
            q_term,
            q_term,
            req.subject_id,
            req.subject_id,
            req.subject_id,
            req.answer_status,
            req.answer_status,
            req.paper_id,
            req.paper_id,
            req.year,
            req.year,
            req.exam_id,
            req.exam_id,
            req.topic_id,
            req.topic_id,
            req.limit,
            req.offset,
        ),
    )
    return await cur.fetchall()


def _serialize_pack_row(row: dict) -> dict:
    opts = list(row.get("options") or [])
    cur_idx: int | None = None
    if row.get("answer_text") is not None:
        for i, opt in enumerate(opts):
            if opt == row["answer_text"]:
                cur_idx = i
                break
    blockers: list[str] = []
    if not row.get("subject_id"):
        blockers.append("missing_subject")
    if row.get("status") == "held":
        blockers.append("held")
    if row.get("has_pending_pub"):
        blockers.append("pending_publication")
    if row.get("key_disputed"):
        blockers.append("key_disputed")
    if row.get("source_defect") in ("duplicate-options", "unresolved-source"):
        blockers.append("source_defect")
    if row.get("has_diagram") and not (row.get("figure_image") or "").strip():
        blockers.append("missing_figure")
    return {
        "id": row["id"],
        "appearance_id": row["appearance_id"],
        "question": row["question"],
        "direction": row.get("direction"),
        "passage": row.get("passage"),
        "options": opts,
        "current_answer_index": cur_idx,
        "current_answer_letter": LETTERS[cur_idx] if cur_idx is not None and cur_idx < len(LETTERS) else None,
        "answer_source": row.get("answer_source") or "none",
        "answer_status": row.get("answer_status"),
        "explanation": row.get("explanation") or "",
        "status": row["status"],
        "subject_id": row.get("subject_id"),
        "subject_label": row.get("subject_label"),
        "topic_label": row.get("topic_label"),
        "paper_title": row.get("paper_title"),
        "year": row.get("year"),
        "qnum": row.get("qnum"),
        "page": row.get("page"),
        "is_official_key": (row.get("answer_source") or "") in ("official", "key"),
        "blockers": blockers,
    }


class PackRequest(StrictModel):
    question_ids: list[str] = Field(default_factory=list, max_length=50)
    q: str = Field(default="", max_length=200)
    issue: Literal["all", "missing", "disputed", "missing-explanation", "defect", "held", "unverified"] = "all"
    answer_status: Literal["official", "verified", "needs-review", "unsolved", "written"] | None = None
    subject_id: str | None = Field(default=None, max_length=120)
    topic_id: str | None = Field(default=None, max_length=180)
    exam_id: str | None = Field(default=None, max_length=180)
    paper_id: str | None = Field(default=None, max_length=200)
    year: int | None = Field(default=None, ge=1900, le=2100)
    offset: int = Field(default=0, ge=0, le=1000000)
    limit: int = Field(default=25, ge=1, le=50)
    custom_instruction: str = Field(default="", max_length=600)


class DirectSolveRequest(StrictModel):
    question_ids: list[str] = Field(min_length=1, max_length=25)
    custom_instruction: str = Field(default="", max_length=600)


class ApplyItem(StrictModel):
    question_id: str = Field(min_length=1, max_length=120)
    appearance_id: str | None = Field(default=None, max_length=200)
    answer_index: int = Field(ge=0, le=7)
    explanation: str = Field(min_length=20, max_length=12000)
    preserve_official_key: bool = False
    release_hold: bool = False
    reason: str = Field(default="Owner-reviewed AI-assisted solution verified in Control Centre batch solver", min_length=20, max_length=2000)


class ApplyRequest(StrictModel):
    items: list[ApplyItem] = Field(min_length=1, max_length=50)


@router.get("/status")
async def solver_status(actor: Staff) -> dict:
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher", "senior", "reviewer"), lock=False)
    provider, _, model, _ = _solver_provider()
    return {
        "direct_configured": provider is not None,
        "provider": provider,
        "model": model,
        "chat_batch_ready": True,
        "max_pack": 50,
        "max_direct": 25,
    }


@router.post("/pack")
async def pack_questions(body: PackRequest, actor: Staff) -> dict:
    """Pack 1..50 MCQs with exact IDs, options, blockers, and a copy-ready ChatGPT/Gemini prompt."""
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher"), lock=False)
        rows = await _fetch_pack_rows(cur, actor, body)
    items = [_serialize_pack_row(r) for r in rows]
    prompt = _format_chat_prompt(items, body.custom_instruction) if items else ""
    return {
        "count": len(items),
        "items": items,
        "prompt": prompt,
    }


@router.post("/direct")
async def direct_solve(body: DirectSolveRequest, actor: Staff) -> dict:
    """Solve 1..25 MCQs directly on the server using the configured Gemini or OpenAI-compatible API."""
    provider, api_key, model, base_url = _solver_provider()
    if not provider or not api_key or not model or not base_url:
        raise HTTPException(
            503,
            "Built-in AI API key is not configured yet. Use ChatGPT / Gemini Copy-Paste mode now, or add SOLVER_GEMINI_API_KEY (or SOLVER_OPENAI_API_KEY) to /etc/mpsc/db.env.",
        )

    async with cursor() as cur:
        await require_role(cur, actor.id, roles=("owner", "publisher"), lock=False)
        if mfa.staff_required(actor.id) and not actor.mfa_verified:
            raise HTTPException(403, "Verify your authenticator in Account security before running direct AI solve.")
        pack_req = PackRequest(question_ids=body.question_ids, limit=len(body.question_ids))
        rows = await _fetch_pack_rows(cur, actor, pack_req)

    items = [_serialize_pack_row(r) for r in rows]
    if not items:
        raise HTTPException(404, "No eligible MCQ questions found in your review scope")

    prompt = _format_chat_prompt(items, body.custom_instruction)
    raw_text = await asyncio.to_thread(_call_direct_llm, provider, api_key, model, base_url, prompt)
    try:
        raw_parsed = _extract_json_array(raw_text)
    except Exception as exc:
        raise HTTPException(502, f"AI returned unparseable JSON response: {exc}") from None

    q_map = {item["id"]: item for item in items}
    normalized = _normalize_ai_items(raw_parsed, q_map)
    return {
        "provider": provider,
        "model": model,
        "requested": len(items),
        "solved": len(normalized),
        "items": normalized,
    }


@router.post("/apply")
async def apply_batch(body: ApplyRequest, actor: Staff) -> dict:
    """Apply 1..50 owner-reviewed solutions through Finna's audited publication pipeline."""
    if mfa.staff_required(actor.id) and not actor.mfa_verified:
        raise HTTPException(
            403,
            "Verify your authenticator in Account security before publishing reviewed solutions.",
        )

    results: list[dict] = []
    applied = 0
    errors = 0

    for item in body.items:
        qid = item.question_id
        try:
            async with cursor() as cur:
                await cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", ("bank-question:" + qid,))
                q, snap, _ = await answer_baseline(cur, actor, qid, item.appearance_id, True)
                if q["type"] != "mcq" or q["status"] not in ("live", "held"):
                    raise HTTPException(409, "Question is not an available MCQ")

                if q["status"] == "held":
                    if not item.release_hold:
                        raise HTTPException(409, "Question is currently held — enable Auto-release holds or inspect individually")
                    await cur.execute(
                        "UPDATE review_holds SET released_at=now(), released_by=%s WHERE canonical_id=%s AND released_at IS NULL",
                        (actor.id, qid),
                    )
                    await cur.execute(
                        "UPDATE canonical_questions SET status='live', held_reason=NULL WHERE id=%s",
                        (qid,),
                    )
                    await service.event(
                        cur,
                        None,
                        actor.id,
                        "release_hold",
                        {"question": qid, "reason": "Released via owner batch solver: " + item.reason},
                    )
                    q, snap, _ = await answer_baseline(cur, actor, qid, item.appearance_id, True)

                if not q["subject_id"]:
                    raise HTTPException(409, "Add an approved subject tag before assigning the answer")

                await cur.execute(
                    "SELECT id FROM bank_contributions WHERE canonical_id=%s AND state IN ('accepted','publishing') LIMIT 1",
                    (qid,),
                )
                if await cur.fetchone():
                    raise HTTPException(409, "Already has a queued publication in progress")

                if not q["question"].strip() or (snap["record"].get("hasDiagram") and not snap["record"].get("figureImage")):
                    raise HTTPException(409, "Missing question text or required diagram figure")
                if q["key_disputed"] or q["source_defect"] in ("duplicate-options", "unresolved-source"):
                    raise HTTPException(409, "Resolve disputed key or source defect first")

                await cur.execute("SELECT valid_scoring_options(%s::jsonb) AS valid", (Jsonb(snap["record"]["options"]),))
                if not (await cur.fetchone())["valid"]:
                    raise HTTPException(409, "Repair duplicate/empty options before verifying answer")

                if item.answer_index >= len(snap["record"]["options"]):
                    raise HTTPException(422, "Answer option index out of range")
                if snap["record"]["question"] != q["question"] or snap["record"]["options"] != q["options"]:
                    raise HTTPException(409, "Primary source mismatch — inspect question individually")

                has_official = snap["record"].get("answerSource") in ("official", "key") and snap["record"].get("answerIndex") is not None
                separate = bool(item.preserve_official_key or has_official)

                explanation_clean = item.explanation.strip()
                evidence = [{"kind": "reasoning", "note": item.reason}]
                patch: dict = {
                    "answerIndex": item.answer_index,
                    "answerSource": "derived",
                    "answerKeyRef": None,
                    "explanation": explanation_clean,
                }
                selected = snap["record"]["options"][item.answer_index]
                original = snap["record"]["options"][snap["record"]["answerIndex"]] if has_official else None
                if separate and has_official:
                    evidence = [{"kind": "reasoning", "answer_text": selected, "note": item.reason}]
                    patch = {
                        "explanation": (
                            f"Reviewed solution (unofficial): {selected}. {explanation_clean} "
                            f"Official key retained: {original}. "
                            + (
                                "The answers differ; this question is held from scoring."
                                if selected != original
                                else "The independently reviewed solution agrees with the examiner key."
                            )
                        )
                    }

                req_key = "cc-solver-" + uuid4().hex[:24]
                decision_id = "adm_" + uuid4().hex
                appearance_id = snap["record"]["id"]
                p = Proposal(
                    kind="explanation" if (separate and has_official) else "answer",
                    canonical_id=qid,
                    appearance_id=appearance_id,
                    subject_id=q["subject_id"],
                    title="Admin answer decision: verified",
                    patch=patch,
                    rationale=item.reason,
                    evidence=evidence,
                )
                c = await service.create(cur, actor.id, p, "admin:" + req_key, admin_attestation=True)
                r = await service.revision(cur, c)
                req_hash = digest({"question_id": qid, "appearance_id": appearance_id, "answer_index": item.answer_index, "explanation": explanation_clean})
                await cur.execute(
                    """INSERT INTO admin_answer_decisions
                         (id, canonical_id, appearance_id, actor_id, mode, contribution_id, revision,
                          baseline_hash, payload_hash, reason, request_key, request_hash)
                       VALUES (%s,%s,%s,%s,'verified',%s,%s,%s,%s,%s,%s,%s)""",
                    (
                        decision_id,
                        qid,
                        appearance_id,
                        actor.id,
                        c["id"],
                        c["revision"],
                        r["baseline_hash"],
                        digest(r["payload"]),
                        item.reason,
                        req_key,
                        req_hash,
                    ),
                )
                c = await service.update_state(cur, c, actor.id, "accepted", {"admin_decision": decision_id, "mode": "verified"})
                decision = {"id": decision_id, "actor_id": actor.id, "mode": "verified", "reason": item.reason}
                key_conflict = False
                if separate and has_official:
                    decision["solution_answer_text"] = selected
                    decision["preserve_official_key"] = True
                    if selected != original:
                        key_conflict = True
                        hold_reason = "Reviewed solution differs from the preserved official key. " + item.reason
                        await cur.execute(
                            "INSERT INTO review_holds(canonical_id,reason,placed_by,previous_status) VALUES(%s,%s,%s,%s) ON CONFLICT DO NOTHING",
                            (qid, hold_reason, actor.id, q["status"]),
                        )
                        await cur.execute(
                            "UPDATE canonical_questions SET status='held', held_reason=%s WHERE id=%s",
                            (hold_reason, qid),
                        )
                        await service.event(
                            cur,
                            c["id"],
                            actor.id,
                            "admin_solution_key_conflict",
                            {
                                "decision": decision_id,
                                "question": qid,
                                "official_answer": original,
                                "reviewed_answer": selected,
                            },
                        )
                pub = await bank_publication.queue(cur, c, actor.id, {"admin_decision": decision})

                # Record immutable Control Centre revision snapshot
                await cur.execute(
                    "SELECT COALESCE(MAX(revision_no), 0)::int + 1 AS next_no FROM question_revisions WHERE canonical_id=%s",
                    (qid,),
                )
                next_no = (await cur.fetchone())["next_no"]
                await cur.execute(
                    """INSERT INTO question_revisions
                         (canonical_id, revision_no, stem, options, answer_index, explanation, basis, reason, actor_id)
                       VALUES (%s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s)""",
                    (
                        qid,
                        next_no,
                        snap["record"]["question"],
                        json.dumps(snap["record"]["options"]),
                        item.answer_index,
                        explanation_clean,
                        "provisional-over-official" if key_conflict else "verified",
                        item.reason,
                        actor.id,
                    ),
                )

            applied += 1
            results.append(
                {
                    "question_id": qid,
                    "status": "queued",
                    "contribution_id": c["id"],
                    "publication_id": pub.get("id"),
                    "preserved_official_key": bool(separate and has_official),
                    "official_key_conflict": key_conflict,
                    "message": (
                        "Provisional solution queued alongside retained official key (question held from scoring)"
                        if key_conflict
                        else "Queued for guarded publication"
                    ),
                }
            )
        except HTTPException as exc:
            errors += 1
            results.append(
                {
                    "question_id": qid,
                    "status": "error",
                    "message": str(exc.detail),
                }
            )
        except Exception as exc:
            errors += 1
            results.append(
                {
                    "question_id": qid,
                    "status": "error",
                    "message": str(exc),
                }
            )

    return {
        "applied": applied,
        "errors": errors,
        "total": len(body.items),
        "results": results,
    }

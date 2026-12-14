"""User blocking and per-user content hiding endpoints (Google Play UGC compliance)."""
from __future__ import annotations

from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ..db import cursor
from ..deps import require_account

router = APIRouter(prefix='/api/me', tags=['user-blocks'])


class BlockUserBody(BaseModel):
    blocked_user_id: str = Field(min_length=1, max_length=120)
    reason: str | None = Field(default=None, max_length=300)


class HideContentBody(BaseModel):
    target_type: str = Field(min_length=1, max_length=40)
    target_id: str = Field(min_length=1, max_length=160)


@router.get('/blocks')
async def list_blocks(account: Annotated[object, Depends(require_account)]):
    uid = account.id
    async with cursor() as cur:
        await cur.execute(
            """
            SELECT b.blocked_user_id,
                   COALESCE(u.display_name, u.email, b.blocked_user_id) AS display_name,
                   b.reason,
                   b.created_at
            FROM user_blocks b
            LEFT JOIN users u ON u.id = b.blocked_user_id
            WHERE b.blocker_id = %s
            ORDER BY b.created_at DESC
            """,
            (uid,),
        )
        blocked_rows = await cur.fetchall()

        await cur.execute(
            """
            SELECT target_type, target_id, created_at
            FROM user_hidden_content
            WHERE user_id = %s
            ORDER BY created_at DESC
            """,
            (uid,),
        )
        hidden_rows = await cur.fetchall()

    return {
        'blocked_user_ids': [r['blocked_user_id'] for r in blocked_rows],
        'blocked_users': [
            {
                'user_id': r['blocked_user_id'],
                'display_name': r['display_name'],
                'reason': r['reason'],
                'created_at': r['created_at'].isoformat() if r['created_at'] else None,
            }
            for r in blocked_rows
        ],
        'hidden_content': [
            {
                'target_type': r['target_type'],
                'target_id': r['target_id'],
                'created_at': r['created_at'].isoformat() if r['created_at'] else None,
            }
            for r in hidden_rows
        ],
    }


@router.post('/blocks')
async def block_user(body: BlockUserBody, account: Annotated[object, Depends(require_account)]):
    uid = account.id
    target = body.blocked_user_id.strip()
    if not target or target == uid:
        raise HTTPException(status_code=400, detail='You cannot block yourself.')
    async with cursor() as cur:
        await cur.execute(
            """
            INSERT INTO user_blocks (blocker_id, blocked_user_id, reason)
            VALUES (%s, %s, %s)
            ON CONFLICT (blocker_id, blocked_user_id) DO UPDATE
            SET reason = COALESCE(EXCLUDED.reason, user_blocks.reason)
            """,
            (uid, target, body.reason),
        )
    return {'blocked': True, 'blocked_user_id': target}


@router.delete('/blocks/{blocked_user_id}')
async def unblock_user(blocked_user_id: str, account: Annotated[object, Depends(require_account)]):
    uid = account.id
    async with cursor() as cur:
        await cur.execute(
            'DELETE FROM user_blocks WHERE blocker_id = %s AND blocked_user_id = %s',
            (uid, blocked_user_id),
        )
    return {'blocked': False, 'blocked_user_id': blocked_user_id}


@router.post('/hidden-content')
async def hide_content(body: HideContentBody, account: Annotated[object, Depends(require_account)]):
    uid = account.id
    async with cursor() as cur:
        await cur.execute(
            """
            INSERT INTO user_hidden_content (user_id, target_type, target_id)
            VALUES (%s, %s, %s)
            ON CONFLICT (user_id, target_type, target_id) DO NOTHING
            """,
            (uid, body.target_type.strip(), body.target_id.strip()),
        )
    return {'hidden': True, 'target_type': body.target_type, 'target_id': body.target_id}


@router.delete('/hidden-content/{target_type}/{target_id}')
async def unhide_content(target_type: str, target_id: str, account: Annotated[object, Depends(require_account)]):
    uid = account.id
    async with cursor() as cur:
        await cur.execute(
            'DELETE FROM user_hidden_content WHERE user_id = %s AND target_type = %s AND target_id = %s',
            (uid, target_type, target_id),
        )
    return {'hidden': False, 'target_type': target_type, 'target_id': target_id}

"""Owner-only operational reads. No worker control or account mutation."""
from pathlib import Path
from typing import Annotated
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse
from ..db import cursor, pool_status
from ..services.review_identity import Actor, identity, require_role
from ..services import ops
from .learning import private

router = APIRouter(prefix='/api/admin/ops', tags=['operations'], dependencies=[Depends(private)])
_RUNBOOK_PATH = Path(__file__).resolve().parent.parent / 'data' / 'ops-runbook.html'


@router.get('')
async def overview(actor: Annotated[Actor, Depends(identity)]):
    async with cursor() as cur:
        await cur.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
        await cur.execute("SET LOCAL statement_timeout='5s'")
        await require_role(cur, actor.id, roles=('owner',), lock=False)
        return await ops.snapshot(cur, pool_status())


@router.get('/runbook', response_class=HTMLResponse)
async def runbook(actor: Annotated[Actor, Depends(identity)]):
    """Owner-only operations investigation runbook (moved out of public web root)."""
    async with cursor() as cur:
        await require_role(cur, actor.id, roles=('owner',), lock=False)
    if not _RUNBOOK_PATH.is_file():
        raise HTTPException(404, 'Operations runbook not found')
    return HTMLResponse(
        _RUNBOOK_PATH.read_text(encoding='utf-8'),
        headers={
            'Cache-Control': 'private, no-store',
            'X-Robots-Tag': 'noindex, nofollow, noarchive',
            'X-Frame-Options': 'DENY',
        },
    )

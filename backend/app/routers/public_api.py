"""The read-only /v1 API for a Lately Pro user's own saves (#54), authenticated with a
personal API key (`Authorization: Bearer lately_…`, services/api_keys.py).

This router has GET routes only, so a key can never change or delete anything, even by
mistake: any other method is 405. Every query is scoped to the key's own user. The shapes
are the app's (`Save`, `SaveDetail`, `Stack`, `StackDetail`), wrapped in an object so fields
can be added later. The same functions back the MCP server (routers/mcp.py).
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated, Any, Literal

import asyncpg
from fastapi import APIRouter, Depends, Query

from ..deps import get_embedder, pool
from ..models import StackDetailOut, StackOut, api_error
from ..search.embed import Embedder
from ..services.api_keys import KeyAuth, take_search_token
from ..services.saves_view import (
    EFFECTIVE_CATEGORY,
    SAVE_COLUMNS,
    SAVE_FROM,
    SaveDetailOut,
    fetch_save_detail,
    to_save,
)
from .search import SearchHitOut, search_hits
from .stacks import list_stacks_of, stack_detail

router = APIRouter(prefix="/v1", tags=["v1"])

Status = Literal["pending", "enriched", "partial", "waiting"]

_LIST_SQL = f"""
select {SAVE_COLUMNS} {SAVE_FROM}
where r.auth_user_id = $1
  and ($2::timestamptz is null or r.created_at < $2)
  and ($3::text is null or {EFFECTIVE_CATEGORY} = $3)
  and ($4::uuid is null or exists (
        select 1 from public.stack_saves ss
        join public.stacks s on s.id = ss.stack_id
        where ss.reel_id = r.id and s.id = $4 and s.auth_user_id = $1))
  and ($5::text is null or r.status = $5)
  and ($6::timestamptz is null or r.created_at >= $6)
order by r.created_at desc, r.id desc
limit $7
"""


async def list_saves_page(db: asyncpg.Pool, user_id: uuid.UUID, *, limit: int = 25,
                          before: datetime | None = None, category: str | None = None,
                          stack: uuid.UUID | None = None, status: str | None = None,
                          since: datetime | None = None) -> dict[str, Any]:
    """Saves newest first, filtered; `next_before` continues the list (null at the end)."""
    limit = max(1, min(limit, 100))
    rows = await db.fetch(_LIST_SQL, user_id, before, category, stack, status, since, limit)
    saves = [to_save(r) for r in rows]
    return {"saves": saves,
            "next_before": saves[-1].created_at if len(saves) == limit else None}


@router.get("/saves")
async def v1_list_saves(
    key: KeyAuth,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    before: datetime | None = None,
    category: Annotated[str | None, Query(max_length=100)] = None,
    stack: uuid.UUID | None = None,
    status: Status | None = None,
    since: datetime | None = None,
) -> dict[str, Any]:
    """Your saves, newest first. Filters: category, stack (a stack id), status, since (saved
    at or after). Page with `before` = the previous page's `next_before`."""
    return await list_saves_page(pool(), key.user_id, limit=limit, before=before,
                                 category=category, stack=stack, status=status, since=since)


@router.get("/saves/{save_id}", response_model=SaveDetailOut)
async def v1_get_save(save_id: uuid.UUID, key: KeyAuth) -> SaveDetailOut:
    """One save's full card: title, summary, steps, places, tags, your note, the source link."""
    detail = await fetch_save_detail(pool(), key.user_id, save_id)
    if detail is None:
        raise api_error(404, "NOT_FOUND", "Save not found.")
    return detail


@router.get("/search")
async def v1_search(
    key: KeyAuth,
    embedder: Annotated[Embedder | None, Depends(get_embedder)],
    q: Annotated[str, Query(min_length=1, max_length=200)],
    limit: Annotated[int, Query(ge=1, le=20)] = 10,
) -> dict[str, list[SearchHitOut]]:
    """The app's search over your saves (keyword, fuzzy and meaning), best first."""
    take_search_token(key.key_id)
    hits, _ = await search_hits(pool(), key.user_id, q, embedder, now=datetime.now(UTC),
                                limit=limit)
    return {"results": hits}


@router.get("/stacks")
async def v1_list_stacks(key: KeyAuth) -> dict[str, list[StackOut]]:
    """Your stacks (yours and the ones Lately made), most recently changed first."""
    return {"stacks": await list_stacks_of(pool(), key.user_id)}


@router.get("/stacks/{stack_id}", response_model=StackDetailOut)
async def v1_get_stack(stack_id: uuid.UUID, key: KeyAuth) -> StackDetailOut:
    """One stack and its saves."""
    detail = await stack_detail(pool(), key.user_id, stack_id)
    if detail is None:
        raise api_error(404, "NOT_FOUND", "Stack not found.")
    return detail


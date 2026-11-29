"""Stacks router — user-made collections of saves (contract Stack / StackDetail).

A stack's `category` is the most common category among its saves (the user's own
correction where they made one) (ties go to
the alphabetically first; null when none has one), `cover_urls` are up to four
thumbnails of the most recently added saves, and `updated_at` is the last
membership change (bumped by a trigger, migration 0006).
"""

from __future__ import annotations

import uuid

import asyncpg
from fastapi import APIRouter, HTTPException, Response

from ..deps import CurrentUser, pool
from ..models import StackAdd, StackCreate, StackDetailOut, StackOut, api_error
from ..services.saves_view import (
    CATEGORIES,
    EFFECTIVE_CATEGORY,
    TRUSTED_CARD,
    fetch_saves,
    thumbnail_url,
)

router = APIRouter(prefix="/stacks", tags=["stacks"])

_STACKS_SQL = f"""
select s.id, s.name, s.updated_at, s.kind,
  (select count(*) from public.stack_saves ss where ss.stack_id = s.id) as save_count,
  (select {EFFECTIVE_CATEGORY}
     from public.stack_saves ss
     join public.reels r on r.id = ss.reel_id
     left join public.reel_content rc on rc.shortcode = r.shortcode_key and {TRUSTED_CARD}
    where ss.stack_id = s.id and {EFFECTIVE_CATEGORY} = any($2::text[])
    group by 1
    order by count(*) desc, 1
    limit 1) as category,
  array(select coalesce(rc.thumbnail_path, r.thumbnail_path)
          from public.stack_saves ss
          join public.reels r on r.id = ss.reel_id
          left join public.reel_content rc on rc.shortcode = r.shortcode_key and {TRUSTED_CARD}
         where ss.stack_id = s.id
           and coalesce(rc.thumbnail_path, r.thumbnail_path) is not null
         order by ss.added_at desc, r.created_at desc
         limit 4) as covers
from public.stacks s
where s.auth_user_id = $1 and ($3::uuid is null or s.id = $3)
order by s.updated_at desc, s.created_at desc
"""


def _not_found(what: str = "Stack") -> HTTPException:
    return api_error(404, "NOT_FOUND", f"{what} not found.")


def _to_stack(row: asyncpg.Record) -> StackOut:
    return StackOut(
        id=row["id"], name=row["name"], category=row["category"], kind=row["kind"],
        save_count=row["save_count"], updated_at=row["updated_at"],
        cover_urls=[u for u in (thumbnail_url(p) for p in row["covers"]) if u])


async def _stacks(db: asyncpg.Pool | asyncpg.Connection, user_id: uuid.UUID,
                  stack_id: uuid.UUID | None = None) -> list[StackOut]:
    rows = await db.fetch(_STACKS_SQL, user_id, list(CATEGORIES), stack_id)
    return [_to_stack(r) for r in rows]


async def _own_stack(db: asyncpg.Pool | asyncpg.Connection, user_id: uuid.UUID,
                     stack_id: uuid.UUID) -> None:
    if not await db.fetchval(
            "select exists (select 1 from public.stacks where id = $1 and auth_user_id = $2)",
            stack_id, user_id):
        raise _not_found()


@router.get("", response_model=list[StackOut])
async def list_stacks(user: CurrentUser) -> list[StackOut]:
    return await _stacks(pool(), uuid.UUID(user.id))


@router.post("", response_model=StackOut, status_code=201)
async def create_stack(body: StackCreate, user: CurrentUser) -> StackOut:
    uid = uuid.UUID(user.id)
    db = pool()
    try:
        sid = await db.fetchval(
            "insert into public.stacks (auth_user_id, name) values ($1, $2) returning id",
            uid, body.name)
    except asyncpg.ForeignKeyViolationError as exc:  # the account was deleted
        raise api_error(404, "NOT_FOUND", "Account not found.") from exc
    (stack,) = await _stacks(db, uid, sid)
    return stack


@router.patch("/{stack_id}", response_model=StackOut)
async def rename_stack(stack_id: uuid.UUID, body: StackCreate, user: CurrentUser) -> StackOut:
    """Rename (same name rules as creating one). Not a membership change, so
    `updated_at` stays."""
    uid = uuid.UUID(user.id)
    db = pool()
    renamed = await db.fetchval(
        "update public.stacks set name = $3 where id = $1 and auth_user_id = $2 returning id",
        stack_id, uid, body.name)
    if renamed is None:
        raise _not_found()
    (stack,) = await _stacks(db, uid, stack_id)
    return stack


async def list_stacks_of(db: asyncpg.Pool | asyncpg.Connection,
                         user_id: uuid.UUID) -> list[StackOut]:
    """The user's stacks, most recently changed first (also the /v1 API and MCP, #54)."""
    return await _stacks(db, user_id)


async def stack_detail(db: asyncpg.Pool | asyncpg.Connection, user_id: uuid.UUID,
                       stack_id: uuid.UUID) -> StackDetailOut | None:
    """One of the user's stacks with its saves, newest added first; None if not theirs."""
    found = await _stacks(db, user_id, stack_id)
    if not found:
        return None
    ids = [r["reel_id"] for r in await db.fetch(
        """select ss.reel_id from public.stack_saves ss
           join public.reels r on r.id = ss.reel_id
           where ss.stack_id = $1
           order by ss.added_at desc, r.created_at desc""", stack_id)]
    return StackDetailOut(**found[0].model_dump(), saves=await fetch_saves(db, user_id, ids))


@router.get("/{stack_id}", response_model=StackDetailOut)
async def get_stack(stack_id: uuid.UUID, user: CurrentUser) -> StackDetailOut:
    detail = await stack_detail(pool(), uuid.UUID(user.id), stack_id)
    if detail is None:
        raise _not_found()
    return detail


@router.post("/{stack_id}/saves", status_code=204)
async def add_to_stack(stack_id: uuid.UUID, body: StackAdd, user: CurrentUser) -> Response:
    """Add one save, or several at once (`save_ids`, the stack's "Add saves" picker).
    Idempotent: a save that is already in the stack changes nothing. All or nothing:
    if any of them is not the user's save, none is added (404)."""
    uid = uuid.UUID(user.id)
    ids = body.ids
    async with pool().acquire() as con, con.transaction():
        await _own_stack(con, uid, stack_id)
        owned = await con.fetchval(
            "select count(*) from public.reels where id = any($1::uuid[]) and auth_user_id = $2",
            ids, uid)
        if owned != len(ids):
            raise _not_found("Save")
        # Added in the order given, the first one newest (the stack lists newest first).
        await con.execute(
            """insert into public.stack_saves (stack_id, reel_id, added_at)
               select $1, x.id, now() - (x.n * interval '1 millisecond')
               from unnest($2::uuid[]) with ordinality as x(id, n)
               on conflict do nothing""", stack_id, ids)
    return Response(status_code=204)


@router.delete("/{stack_id}/saves/{save_id}", status_code=204)
async def remove_from_stack(stack_id: uuid.UUID, save_id: uuid.UUID,
                            user: CurrentUser) -> Response:
    """Idempotent: removing a save that is not in the stack is still a 204. Removed
    from an auto stack (#58), the save is never added back to it."""
    uid = uuid.UUID(user.id)
    async with pool().acquire() as con, con.transaction():
        await _own_stack(con, uid, stack_id)
        removed = await con.fetchval(
            "delete from public.stack_saves where stack_id = $1 and reel_id = $2 returning 1",
            stack_id, save_id)
        if removed:
            await con.execute(
                """insert into public.auto_stack_blocks (auth_user_id, auto_key, reel_id)
                   select $2, s.auto_key, $3 from public.stacks s
                   where s.id = $1 and s.kind = 'auto'
                   on conflict do nothing""", stack_id, uid, save_id)
    return Response(status_code=204)


@router.delete("/{stack_id}", status_code=204)
async def delete_stack(stack_id: uuid.UUID, user: CurrentUser) -> Response:
    """Deletes the stack only; its saves stay in the library. An auto stack's theme
    (#58), also of one that was kept, is never created again."""
    uid = uuid.UUID(user.id)
    async with pool().acquire() as con, con.transaction():
        key = await con.fetchrow(
            "delete from public.stacks where id = $1 and auth_user_id = $2 returning auto_key",
            stack_id, uid)
        if key is None:
            raise _not_found()
        if key["auto_key"] is not None:
            await con.execute(
                "insert into public.auto_stack_blocks (auth_user_id, auto_key) values ($1, $2) "
                "on conflict do nothing", uid, key["auto_key"])
    return Response(status_code=204)


@router.post("/{stack_id}/keep", response_model=StackOut)
async def keep_stack(stack_id: uuid.UUID, user: CurrentUser) -> StackOut:
    """Turn an auto stack (#58) into a normal one: it keeps its saves and name and stops
    filling by itself. A stack that is already normal is returned as it is."""
    uid = uuid.UUID(user.id)
    db = pool()
    if await db.fetchval(
            "update public.stacks set kind = 'manual' where id = $1 and auth_user_id = $2 "
            "returning id", stack_id, uid) is None:
        raise _not_found()
    (stack,) = await _stacks(db, uid, stack_id)
    return stack

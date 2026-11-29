"""The app's side of personal API keys (#54): list, create and revoke them, signed in with
the usual Supabase JWT. Creating a key needs Lately Pro (the key itself also stops working
while Pro is off: services/api_keys.py). The key is returned once, at creation; afterwards
only its prefix, name and times. Revoked keys stay listed, so every create and revoke shows.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from fastapi import APIRouter, Response
from pydantic import BaseModel, Field, field_validator

from ..deps import CurrentUser, pool
from ..models import api_error
from ..services.api_keys import MAX_ACTIVE_KEYS, hash_key, new_key, shown_prefix
from ..services.text import clean_text

router = APIRouter(prefix="/me/api-keys", tags=["api keys"])


class ApiKeyOut(BaseModel):
    """Contract `ApiKey`."""

    id: uuid.UUID
    name: str
    prefix: str
    created_at: datetime
    last_used_at: datetime | None
    revoked_at: datetime | None


class ApiKeyCreated(BaseModel):
    """The new key and its secret, which is never shown again."""

    key: ApiKeyOut
    secret: str


class ApiKeyCreate(BaseModel):
    name: str = Field(max_length=60)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = clean_text(v).strip()
        if not v:
            raise ValueError("name is required")
        return v


_COLUMNS = "id, name, prefix, created_at, last_used_at, revoked_at"


@router.get("", response_model=list[ApiKeyOut])
async def list_keys(user: CurrentUser) -> list[ApiKeyOut]:
    """Every key the user made, newest first, revoked ones included."""
    rows = await pool().fetch(
        f"select {_COLUMNS} from public.api_keys where auth_user_id = $1 "
        "order by created_at desc", uuid.UUID(user.id))
    return [ApiKeyOut(**dict(r)) for r in rows]


@router.post("", response_model=ApiKeyCreated, status_code=201)
async def create_key(body: ApiKeyCreate, user: CurrentUser) -> ApiKeyCreated:
    uid = uuid.UUID(user.id)
    async with pool().acquire() as con, con.transaction():
        # The profile lock keeps two creates at once from passing the limit together.
        paid = await con.fetchval(
            "select public.has_paid_plan(p.plan, p.plan_expires_at) from public.profiles p "
            "where p.id = $1 for update", uid)
        if not paid:
            raise api_error(403, "PRO_REQUIRED", "API keys are part of Lately Pro.")
        active = await con.fetchval(
            "select count(*) from public.api_keys where auth_user_id = $1 "
            "and revoked_at is null", uid)
        if active >= MAX_ACTIVE_KEYS:
            raise api_error(409, "KEY_LIMIT",
                            f"You can have {MAX_ACTIVE_KEYS} keys at a time. Revoke one first.")
        secret = new_key()
        row = await con.fetchrow(
            f"insert into public.api_keys (auth_user_id, name, prefix, key_hash) "
            f"values ($1, $2, $3, $4) returning {_COLUMNS}",
            uid, body.name, shown_prefix(secret), hash_key(secret))
    return ApiKeyCreated(key=ApiKeyOut(**dict(row)), secret=secret)


@router.delete("/{key_id}", status_code=204)
async def revoke_key(key_id: uuid.UUID, user: CurrentUser) -> Response:
    """Revoke: the key stops working at once. Revoking again is a no-op (still 204)."""
    found = await pool().fetchval(
        "update public.api_keys set revoked_at = coalesce(revoked_at, now()) "
        "where id = $1 and auth_user_id = $2 returning id", key_id, uuid.UUID(user.id))
    if found is None:
        raise api_error(404, "NOT_FOUND", "Key not found.")
    return Response(status_code=204)

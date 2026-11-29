"""Personal API keys for Lately Pro (#54, migration 0022): read-only access to one's own
saves for agents and tools, through the /v1 API and the /mcp server.

A key is "lately_" + 32 random URL-safe characters. Only its SHA-256 is stored (the key is
random and long, so a plain hash is enough; nothing to slow down). A request presents it as
`Authorization: Bearer lately_…`; it is accepted while the key is not revoked and the
account holds a paid plan. Keys are never logged.
"""

from __future__ import annotations

import hashlib
import secrets
import time
import uuid
from collections import deque
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException, Request

from ..deps import pool

KEY_PREFIX = "lately_"
KEY_RANDOM_CHARS = 32
SHOWN_PREFIX_CHARS = 12   # "lately_ab12c": what the app shows once the key is made
MAX_ACTIVE_KEYS = 5

# Per key, per rolling minute. A search also calls the embeddings API, so it has its own,
# tighter limit on top of the overall one.
LIMIT_PER_MINUTE = 60
SEARCH_LIMIT_PER_MINUTE = 10


def new_key() -> str:
    # token_urlsafe(24) is 32 characters of [A-Za-z0-9_-].
    return KEY_PREFIX + secrets.token_urlsafe(24)[:KEY_RANDOM_CHARS]


def hash_key(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def shown_prefix(key: str) -> str:
    return key[:SHOWN_PREFIX_CHARS]


class RateLimiter:
    """Requests per key in a rolling window, kept in this process's memory (the API runs as
    one process today; a restart forgets the counts)."""

    def __init__(self) -> None:
        self._hits: dict[tuple[str, str], deque[float]] = {}

    def take(self, key_id: str, bucket: str, limit: int, window: float = 60.0) -> int:
        """0 when allowed (and counted); else the seconds until a request may be made."""
        now = time.monotonic()
        hits = self._hits.setdefault((key_id, bucket), deque())
        while hits and now - hits[0] >= window:
            hits.popleft()
        if len(hits) >= limit:
            return max(1, int(window - (now - hits[0])) + 1)
        hits.append(now)
        if len(self._hits) > 50_000:  # forget idle keys
            for k in [k for k, v in self._hits.items() if not v or now - v[-1] >= window]:
                del self._hits[k]
        return 0

    def clear(self) -> None:
        self._hits.clear()


LIMITER = RateLimiter()


def _error(status: int, code: str, message: str, headers: dict[str, str] | None = None
           ) -> HTTPException:
    return HTTPException(status, {"error": {"code": code, "message": message}}, headers=headers)


def rate_limited(retry_after: int) -> HTTPException:
    return _error(429, "RATE_LIMITED", "Too many requests for this API key. Try again shortly.",
                  {"Retry-After": str(retry_after)})


def take_search_token(key_id: str) -> None:
    """The tighter search limit (raises 429)."""
    if wait := LIMITER.take(key_id, "search", SEARCH_LIMIT_PER_MINUTE):
        raise rate_limited(wait)


@dataclass(frozen=True)
class KeyUser:
    key_id: str
    user_id: uuid.UUID


_LOOKUP_SQL = """
select k.id, k.auth_user_id, k.revoked_at,
       coalesce(public.has_paid_plan(p.plan, p.plan_expires_at), false) as paid
from public.api_keys k
left join public.profiles p on p.id = k.auth_user_id
where k.key_hash = $1
"""


async def key_user(request: Request) -> KeyUser:
    """The account a `Bearer lately_…` key belongs to. 401 for a missing, unknown or revoked
    key; 403 PRO_REQUIRED while the account has no paid plan (the key works again when Pro is
    back); 429 past the key's rate limit."""
    token = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    unauthorized = _error(401, "UNAUTHORIZED",
                          "Send a Lately API key as 'Authorization: Bearer lately_…'. Create one "
                          "in the app: Account and settings, then API keys.",
                          {"WWW-Authenticate": "Bearer"})
    if not token.startswith(KEY_PREFIX) or len(token) > 200:
        raise unauthorized
    db = pool()
    row = await db.fetchrow(_LOOKUP_SQL, hash_key(token))
    if row is None or row["revoked_at"] is not None:
        raise _error(401, "UNAUTHORIZED", "This API key isn't valid or was revoked.",
                     {"WWW-Authenticate": "Bearer"})
    if not row["paid"]:
        raise _error(403, "PRO_REQUIRED",
                     "API keys need Lately Pro, and this account's Pro plan has ended. The key "
                     "works again as soon as Pro is back.")
    key_id = str(row["id"])
    if wait := LIMITER.take(key_id, "all", LIMIT_PER_MINUTE):
        raise rate_limited(wait)
    # When it was last used, at most once a minute (one write, not one per call).
    await db.execute(
        "update public.api_keys set last_used_at = now() where id = $1 "
        "and (last_used_at is null or last_used_at < now() - interval '1 minute')", row["id"])
    return KeyUser(key_id=key_id, user_id=row["auth_user_id"])


KeyAuth = Annotated[KeyUser, Depends(key_user)]

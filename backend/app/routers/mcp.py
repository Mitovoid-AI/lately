"""A remote MCP server for a Lately Pro user's saves (#54): POST /mcp, authenticated with a
personal API key (`Authorization: Bearer lately_…`).

It speaks the Model Context Protocol's Streamable HTTP transport in its simplest form: each
POST carries one JSON-RPC message (or a batch) and gets a plain JSON reply; there is no
server-to-client stream, so GET (and DELETE) are 405. Methods: initialize, ping, tools/list,
tools/call (notifications get 202 and no body). The five tools are read-only and call the
same code as the /v1 API, scoped to the key's own user.
"""

from __future__ import annotations

import json
import logging
import uuid
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import TypeAdapter, ValidationError

from ..deps import get_embedder, pool
from ..search.embed import Embedder
from ..services.api_keys import KeyAuth, KeyUser, take_search_token
from ..services.saves_view import CATEGORIES, fetch_save_detail
from .public_api import list_saves_page
from .search import search_hits
from .stacks import list_stacks_of, stack_detail

log = logging.getLogger(__name__)

router = APIRouter(tags=["mcp"])

PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
SERVER_INFO = {"name": "lately", "title": "Lately saved reels", "version": "1.0.0"}
INSTRUCTIONS = (
    "Lately is the user's library of saved Instagram reels, each turned into a card (title, "
    "summary, steps, places, tags, category) plus the user's own note on why they saved it. "
    "Use search_saves for any question about things the user saved (trips, places, recipes, "
    "workouts, products, ideas), then get_save to read the cards you need. Read-only.")

_READ_ONLY = {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "search_saves",
        "title": "Search saved reels",
        "description": (
            "Search the user's saved Instagram reels (their Lately library) by meaning and "
            "keywords. Use it first whenever the user asks about something they saved: a trip "
            "('Goa'), places to eat, recipes, workouts, products, tips. Returns the best "
            "matches with title, category, the user's note and why each matched; call "
            "get_save for a full card."),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "What to look for, in plain words."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 10},
            },
            "required": ["query"],
        },
        "annotations": _READ_ONLY,
    },
    {
        "name": "list_saves",
        "title": "List saved reels",
        "description": (
            "List the user's saves, newest first, optionally only one category, one stack, "
            "one status, or saved since a date. Use it to browse, or when the user names a "
            "category or stack. Page with `before` = the previous answer's next_before."),
        "inputSchema": {
            "type": "object",
            "properties": {
                "category": {"type": "string", "enum": list(CATEGORIES)},
                "stack_id": {"type": "string", "description": "A stack id from list_stacks."},
                "status": {"type": "string",
                           "enum": ["pending", "enriched", "partial", "waiting"]},
                "since": {"type": "string", "format": "date-time"},
                "before": {"type": "string", "format": "date-time"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 20},
            },
        },
        "annotations": _READ_ONLY,
    },
    {
        "name": "get_save",
        "title": "Read one saved reel",
        "description": (
            "Get one save's full card: title, summary, steps, places (with map links), tags, "
            "category, the user's own note and the Instagram link. Use after search_saves or "
            "list_saves."),
        "inputSchema": {
            "type": "object",
            "properties": {"id": {"type": "string", "description": "The save's id."}},
            "required": ["id"],
        },
        "annotations": _READ_ONLY,
    },
    {
        "name": "list_stacks",
        "title": "List stacks",
        "description": ("List the user's stacks: collections of saves they made, and ones "
                        "Lately made from shared themes (kind 'auto')."),
        "inputSchema": {"type": "object", "properties": {}},
        "annotations": _READ_ONLY,
    },
    {
        "name": "get_stack",
        "title": "Read one stack",
        "description": "Get one stack and the saves in it.",
        "inputSchema": {
            "type": "object",
            "properties": {"id": {"type": "string", "description": "The stack's id."}},
            "required": ["id"],
        },
        "annotations": _READ_ONLY,
    },
]


class ToolError(Exception):
    """A tool call that can't be answered: reported to the agent as a tool error."""


def _uuid(value: Any, what: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError) as exc:
        raise ToolError(f"{what} is not a valid id.") from exc


def _when(value: Any, what: str) -> datetime | None:
    if value in (None, ""):
        return None
    try:
        return TypeAdapter(datetime).validate_python(value)
    except ValidationError as exc:
        raise ToolError(f"{what} is not a date-time.") from exc


def _int(value: Any, default: int, low: int, high: int) -> int:
    try:
        return max(low, min(high, int(value)))
    except (TypeError, ValueError):
        return default


def _dump(value: Any) -> Any:
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    if isinstance(value, dict):
        return {k: _dump(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_dump(v) for v in value]
    if isinstance(value, datetime):
        return value.isoformat()
    return value


async def call_tool(name: str, args: dict[str, Any], key: KeyUser,
                    embedder: Embedder | None) -> Any:
    db = pool()
    uid = key.user_id
    if name == "search_saves":
        query = str(args.get("query") or "").strip()[:200]
        if not query:
            raise ToolError("query is required.")
        try:
            take_search_token(key.key_id)
        except HTTPException as exc:
            raise ToolError("Too many searches with this key in the last minute. "
                            "Try again shortly.") from exc
        hits, _ = await search_hits(db, uid, query, embedder, now=datetime.now(UTC),
                                    limit=_int(args.get("limit"), 10, 1, 20))
        return {"results": hits}
    if name == "list_saves":
        category = args.get("category")
        if category is not None and category not in CATEGORIES:
            raise ToolError(f"category must be one of: {', '.join(CATEGORIES)}.")
        status = args.get("status")
        if status is not None and status not in ("pending", "enriched", "partial", "waiting"):
            raise ToolError("status must be pending, enriched, partial or waiting.")
        stack = args.get("stack_id")
        return await list_saves_page(
            db, uid, limit=_int(args.get("limit"), 20, 1, 50),
            before=_when(args.get("before"), "before"), category=category,
            stack=_uuid(stack, "stack_id") if stack else None, status=status,
            since=_when(args.get("since"), "since"))
    if name == "get_save":
        detail = await fetch_save_detail(db, uid, _uuid(args.get("id"), "id"))
        if detail is None:
            raise ToolError("No save with that id in this library.")
        return detail
    if name == "list_stacks":
        return {"stacks": await list_stacks_of(db, uid)}
    if name == "get_stack":
        stack_out = await stack_detail(db, uid, _uuid(args.get("id"), "id"))
        if stack_out is None:
            raise ToolError("No stack with that id in this library.")
        return stack_out
    raise ToolError(f"Unknown tool: {name}.")


def _result(msg_id: Any, result: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": msg_id, "result": result}


def _rpc_error(msg_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}}


async def _handle(msg: Any, key: KeyUser, embedder: Embedder | None) -> dict[str, Any] | None:
    """One JSON-RPC message → its response, or None for a notification."""
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or "method" not in msg:
        return _rpc_error(msg.get("id") if isinstance(msg, dict) else None, -32600,
                          "Invalid request")
    method, msg_id = msg["method"], msg.get("id")
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
    if "id" not in msg:  # a notification (initialized, cancelled, …): nothing to answer
        return None
    if method == "initialize":
        asked = params.get("protocolVersion")
        version = asked if asked in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0]
        return _result(msg_id, {"protocolVersion": version,
                                "capabilities": {"tools": {"listChanged": False}},
                                "serverInfo": SERVER_INFO, "instructions": INSTRUCTIONS})
    if method == "ping":
        return _result(msg_id, {})
    if method == "tools/list":
        return _result(msg_id, {"tools": TOOLS})
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        if not isinstance(name, str):
            return _rpc_error(msg_id, -32602, "Invalid params: name is required")
        try:
            value = await call_tool(name, args, key, embedder)
        except ToolError as exc:
            return _result(msg_id, {"content": [{"type": "text", "text": str(exc)}],
                                    "isError": True})
        except Exception:  # never leak internals to the agent
            log.exception("mcp tool %s failed", name)
            return _result(msg_id, {"content": [{"type": "text",
                                                 "text": "Lately couldn't answer that just now."}],
                                    "isError": True})
        return _result(msg_id, {"content": [{"type": "text",
                                             "text": json.dumps(_dump(value), ensure_ascii=False)}],
                                "isError": False})
    return _rpc_error(msg_id, -32601, f"Method not found: {method}")


@router.post("/mcp")
async def mcp(request: Request, key: KeyAuth,
              embedder: Annotated[Embedder | None, Depends(get_embedder)]) -> Response:
    try:
        body = json.loads(await request.body())
    except ValueError:
        return JSONResponse(_rpc_error(None, -32700, "Parse error"), status_code=400)
    if isinstance(body, list):
        replies = [r for r in [await _handle(m, key, embedder) for m in body] if r is not None]
        return JSONResponse(replies) if replies else Response(status_code=202)
    reply = await _handle(body, key, embedder)
    return JSONResponse(reply) if reply is not None else Response(status_code=202)


@router.api_route("/mcp", methods=["GET", "DELETE"], include_in_schema=False)
async def mcp_no_stream() -> Response:
    """No server-to-client stream and no sessions to end (plain JSON replies only)."""
    return Response(status_code=405, headers={"Allow": "POST"})

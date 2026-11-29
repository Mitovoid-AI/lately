"""Personal API keys and the MCP protocol layer (#54), without a database."""

import hashlib
import re
import uuid

from app.routers import mcp
from app.services.api_keys import KeyUser, RateLimiter, hash_key, new_key, shown_prefix


def test_a_key_is_lately_plus_32_random_url_safe_characters():
    keys = {new_key() for _ in range(200)}
    assert len(keys) == 200
    for key in keys:
        assert re.fullmatch(r"lately_[A-Za-z0-9_-]{32}", key)
    key = keys.pop()
    assert hash_key(key) == hashlib.sha256(key.encode()).hexdigest()
    assert shown_prefix(key) == key[:12] and len(shown_prefix(key)) == 12


def test_the_rate_limiter_counts_per_key_and_bucket():
    limiter = RateLimiter()
    for _ in range(3):
        assert limiter.take("k1", "all", 3) == 0
    assert limiter.take("k1", "all", 3) > 0      # the 4th in the minute waits
    assert limiter.take("k1", "search", 3) == 0  # another bucket
    assert limiter.take("k2", "all", 3) == 0     # another key
    assert limiter.take("k1", "all", 3, window=0.0) == 0  # an empty window lets it through


KEY = KeyUser(key_id="k", user_id=uuid.uuid4())


async def test_mcp_initialize_agrees_a_protocol_version():
    reply = await mcp._handle({"jsonrpc": "2.0", "id": 1, "method": "initialize",
                               "params": {"protocolVersion": "2025-03-26"}}, KEY, None)
    assert reply["result"]["protocolVersion"] == "2025-03-26"
    assert reply["result"]["capabilities"] == {"tools": {"listChanged": False}}
    assert reply["result"]["serverInfo"]["name"] == "lately"
    unknown = await mcp._handle({"jsonrpc": "2.0", "id": 2, "method": "initialize",
                                 "params": {"protocolVersion": "1999-01-01"}}, KEY, None)
    assert unknown["result"]["protocolVersion"] == mcp.PROTOCOL_VERSIONS[0]


async def test_mcp_lists_five_read_only_tools():
    reply = await mcp._handle({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, KEY, None)
    tools = reply["result"]["tools"]
    assert [t["name"] for t in tools] == [
        "search_saves", "list_saves", "get_save", "list_stacks", "get_stack"]
    assert all(t["annotations"]["readOnlyHint"] is True for t in tools)
    assert all(t["inputSchema"]["type"] == "object" for t in tools)


async def test_mcp_ping_notifications_and_errors():
    assert (await mcp._handle({"jsonrpc": "2.0", "id": 7, "method": "ping"}, KEY, None)
            ) == {"jsonrpc": "2.0", "id": 7, "result": {}}
    assert await mcp._handle({"jsonrpc": "2.0", "method": "notifications/initialized"},
                             KEY, None) is None
    missing = await mcp._handle({"jsonrpc": "2.0", "id": 3, "method": "resources/list"},
                                KEY, None)
    assert missing["error"]["code"] == -32601
    bad = await mcp._handle({"id": 4, "method": "ping"}, KEY, None)
    assert bad["error"]["code"] == -32600
    unknown_tool = await mcp._handle({"jsonrpc": "2.0", "id": 5, "method": "tools/call",
                                      "params": {"name": "delete_everything"}}, KEY, None)
    assert unknown_tool["result"]["isError"] is True

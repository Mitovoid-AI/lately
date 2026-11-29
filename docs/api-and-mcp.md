# Lately API and MCP server (Lately Pro)

Read-only access to your own saved reels for agents and tools: Claude Desktop, Claude Code,
scripts, n8n or Zapier. A key can read your saves and stacks; it can never change or delete
anything.

## 1. Make a key

In the app: **Account and settings → API keys → Create key**, give it a name (e.g. "Claude").
The key (`lately_…`) is shown **once**: copy it then. Afterwards the app shows only its first
characters, its name, when it was made and when it was last used.

- Needs an active Lately Pro plan. If Pro ends, every key answers `403 PRO_REQUIRED` until Pro
  is back; nothing has to be made again.
- At most 5 keys at a time. Keys don't expire; revoke one any time (it stops working at once).
- Lately stores only a SHA-256 hash of each key, never the key itself.

## 2. The API

Base URL: `https://lately-api-6ixg.onrender.com` (the free server sleeps when idle, so the
first call after a while can take about a minute).

Every call sends `Authorization: Bearer lately_…`. Only `GET` exists under `/v1`; anything else
is `405`.

| Call | What it returns |
|---|---|
| `GET /v1/saves` | your saves, newest first: `{"saves": [...], "next_before": "<iso date or null>"}`. Filters: `category`, `stack` (a stack id), `status` (`pending`, `enriched`, `partial`, `waiting`), `since` (ISO date-time), `limit` (1–100, default 25), `before` (the previous page's `next_before`) |
| `GET /v1/saves/{id}` | one full card: title, summary, steps, places (with map links), tags, category, your note, the Instagram link |
| `GET /v1/search?q=` | the app's search (keyword, typo-tolerant and by meaning): `{"results": [{"save": ..., "why": [...]}]}`, `limit` 1–20 |
| `GET /v1/stacks` | your stacks (`kind` `manual` or `auto`) |
| `GET /v1/stacks/{id}` | one stack and its saves |

```bash
curl -H "Authorization: Bearer lately_YOURKEY" https://lately-api-6ixg.onrender.com/v1/saves
curl -H "Authorization: Bearer lately_YOURKEY" "https://lately-api-6ixg.onrender.com/v1/search?q=goa%20trip"
```

Limits per key: 60 requests a minute, of which at most 10 searches (each search calls the
embeddings API). Past a limit: `429` with `Retry-After`. Errors look like
`{"error": {"code": "...", "message": "..."}}`: `UNAUTHORIZED` (missing, unknown or revoked
key), `PRO_REQUIRED`, `RATE_LIMITED`, `NOT_FOUND`.

## 3. MCP server for agents

`https://lately-api-6ixg.onrender.com/mcp`, the same key as a bearer token (MCP "Streamable
HTTP", plain JSON replies). Tools, all read-only: `search_saves(query)`, `list_saves(filters)`,
`get_save(id)`, `list_stacks()`, `get_stack(id)`.

**Claude Code** (one command):

```bash
claude mcp add --transport http lately https://lately-api-6ixg.onrender.com/mcp --header "Authorization: Bearer lately_YOURKEY"
```

**Claude Desktop** (Settings → Developer → Edit Config, then restart Claude Desktop). It
reaches the server through the `mcp-remote` bridge, which needs Node.js:

```json
{
  "mcpServers": {
    "lately": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://lately-api-6ixg.onrender.com/mcp",
               "--header", "Authorization:${LATELY_AUTH}"],
      "env": { "LATELY_AUTH": "Bearer lately_YOURKEY" }
    }
  }
}
```

Then ask, for example: *"Plan my Goa trip from my saved reels."* Claude calls `search_saves`
and `get_save` and answers from your cards.

## Notes for the backend

- Code: `backend/app/services/api_keys.py` (keys, auth, limits), `routers/developer.py`
  (`/me/api-keys` for the app), `routers/public_api.py` (`/v1`), `routers/mcp.py` (`/mcp`);
  migration `0022_api_keys.sql`.
- Rate limits are counted in the API process's memory: right for one process (Render today);
  with several processes each would count separately.
- Keys are never logged; uvicorn's access log has no headers.

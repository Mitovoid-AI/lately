"""Pro personal API keys, the read-only /v1 API and the /mcp server (#54, migration 0022)."""

import hashlib
import json
import uuid

import pytest

from app.deps import get_embedder
from app.main import app
from app.search.seed import seed_card
from app.services.api_keys import LIMIT_PER_MINUTE, LIMITER, SEARCH_LIMIT_PER_MINUTE
from tests.fixtures import CARDS

pytestmark = pytest.mark.db


def auth(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(autouse=True)
def _fresh_limits():
    LIMITER.clear()
    app.dependency_overrides[get_embedder] = lambda: None  # no paid embeddings in tests
    yield
    app.dependency_overrides.pop(get_embedder, None)
    LIMITER.clear()


async def _plan(db, uid, plan):
    await db.execute("insert into public.profiles (id, plan) values ($1, $2) "
                     "on conflict (id) do update set plan = excluded.plan, plan_expires_at = null",
                     uid, plan)


async def _pro_with_key(client, db, make_user, jwt_for, name="Claude"):
    uid = await make_user()
    await _plan(db, uid, "pro")
    r = await client.post("/me/api-keys", json={"name": name}, headers=auth(jwt_for(uid)))
    assert r.status_code == 201, r.text
    return uid, r.json()["secret"], r.json()["key"]


async def test_a_key_needs_pro_is_shown_once_and_only_its_hash_is_kept(client, db, make_user,
                                                                       jwt_for):
    free = await make_user()
    r = await client.post("/me/api-keys", json={"name": "Claude"}, headers=auth(jwt_for(free)))
    assert r.status_code == 403 and r.json()["error"]["code"] == "PRO_REQUIRED"

    uid, secret, key = await _pro_with_key(client, db, make_user, jwt_for)
    assert secret.startswith("lately_") and len(secret) == 39
    assert key["prefix"] == secret[:12] and key["name"] == "Claude"
    row = await db.fetchrow("select * from public.api_keys where id = $1", uuid.UUID(key["id"]))
    assert row["key_hash"] == hashlib.sha256(secret.encode()).hexdigest()
    assert secret not in json.dumps({k: str(v) for k, v in dict(row).items()})
    listed = (await client.get("/me/api-keys", headers=auth(jwt_for(uid)))).json()
    assert [k["id"] for k in listed] == [key["id"]]
    assert "secret" not in listed[0] and listed[0]["revoked_at"] is None


async def test_the_key_reads_its_own_saves_and_nothing_else(client, db, make_user, jwt_for):
    uid, secret, _ = await _pro_with_key(client, db, make_user, jwt_for)
    mine = await seed_card(db, uid, CARDS["GOA1"], None)
    other = await make_user()
    theirs = await seed_card(db, other, CARDS["MANALI1"], None)
    h = auth(secret)

    r = await client.get("/v1/saves", headers=h)
    assert r.status_code == 200
    assert [s["id"] for s in r.json()["saves"]] == [str(mine)] and r.json()["next_before"] is None
    card = (await client.get(f"/v1/saves/{mine}", headers=h)).json()
    assert card["title"] == CARDS["GOA1"]["title"] and card["tags"] == CARDS["GOA1"]["tags"]
    assert card["source_url"].endswith("/GOA1/")
    # Another user's save is not there for this key.
    assert (await client.get(f"/v1/saves/{theirs}", headers=h)).status_code == 404
    # Read only: any other method is refused, whatever the path.
    for method, path in (("POST", "/v1/saves"), ("DELETE", f"/v1/saves/{mine}"),
                         ("PATCH", f"/v1/saves/{mine}"), ("PUT", "/v1/stacks")):
        assert (await client.request(method, path, headers=h, json={})).status_code == 405
    assert await db.fetchval("select count(*) from public.reels where id = $1", mine) == 1
    # No key, a made-up key, or the app's sign-in token: 401.
    assert (await client.get("/v1/saves")).status_code == 401
    assert (await client.get("/v1/saves", headers=auth("lately_" + "x" * 32))).status_code == 401
    assert (await client.get("/v1/saves", headers=auth(jwt_for(uid)))).status_code == 401
    assert await db.fetchval("select last_used_at is not null from public.api_keys "
                             "where auth_user_id = $1", uid)


async def test_filters_paging_search_and_stacks(client, db, make_user, jwt_for):
    uid, secret, _ = await _pro_with_key(client, db, make_user, jwt_for)
    h, hj = auth(secret), auth(jwt_for(uid))
    goa = await seed_card(db, uid, CARDS["GOA1"], None)
    code = await seed_card(db, uid, CARDS["GITHUB1"], None)
    await seed_card(db, uid, CARDS["MOMO1"], None)
    page = (await client.get("/v1/saves", params={"limit": 2}, headers=h)).json()
    assert len(page["saves"]) == 2 and page["next_before"]
    rest = (await client.get("/v1/saves", params={"before": page["next_before"]}, headers=h)
            ).json()
    assert len(rest["saves"]) == 1
    dev = (await client.get("/v1/saves", params={"category": "Dev & Tools"}, headers=h)).json()
    assert [s["id"] for s in dev["saves"]] == [str(code)]
    st = (await client.post("/stacks", json={"name": "Trips"}, headers=hj)).json()
    await client.post(f"/stacks/{st['id']}/saves", json={"save_id": str(goa)}, headers=hj)
    in_stack = (await client.get("/v1/saves", params={"stack": st["id"]}, headers=h)).json()
    assert [s["id"] for s in in_stack["saves"]] == [str(goa)]
    assert [s["name"] for s in (await client.get("/v1/stacks", headers=h)).json()["stacks"]] \
        == ["Trips"]
    detail = (await client.get(f"/v1/stacks/{st['id']}", headers=h)).json()
    assert [s["id"] for s in detail["saves"]] == [str(goa)]
    hits = (await client.get("/v1/search", params={"q": "palolem beach"}, headers=h)).json()
    assert hits["results"][0]["save"]["id"] == str(goa)


async def test_revoking_or_losing_pro_stops_the_key(client, db, make_user, jwt_for):
    uid, secret, key = await _pro_with_key(client, db, make_user, jwt_for)
    h = auth(secret)
    assert (await client.get("/v1/saves", headers=h)).status_code == 200
    await _plan(db, uid, "free")  # Pro ended
    r = await client.get("/v1/saves", headers=h)
    assert r.status_code == 403 and r.json()["error"]["code"] == "PRO_REQUIRED"
    assert "Pro" in r.json()["error"]["message"]
    await _plan(db, uid, "pro")  # and came back
    assert (await client.get("/v1/saves", headers=h)).status_code == 200
    other = await make_user()
    assert (await client.delete(f"/me/api-keys/{key['id']}", headers=auth(jwt_for(other)))
            ).status_code == 404
    assert (await client.delete(f"/me/api-keys/{key['id']}", headers=auth(jwt_for(uid)))
            ).status_code == 204
    r = await client.get("/v1/saves", headers=h)
    assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHORIZED"
    listed = (await client.get("/me/api-keys", headers=auth(jwt_for(uid)))).json()
    assert listed[0]["revoked_at"] is not None  # still listed: the revoke shows in the app


async def test_at_most_five_active_keys(client, db, make_user, jwt_for):
    uid, _, first = await _pro_with_key(client, db, make_user, jwt_for, "k0")
    h = auth(jwt_for(uid))
    for i in range(1, 5):
        assert (await client.post("/me/api-keys", json={"name": f"k{i}"}, headers=h)
                ).status_code == 201
    r = await client.post("/me/api-keys", json={"name": "k5"}, headers=h)
    assert r.status_code == 409 and r.json()["error"]["code"] == "KEY_LIMIT"
    await client.delete(f"/me/api-keys/{first['id']}", headers=h)
    assert (await client.post("/me/api-keys", json={"name": "k5"}, headers=h)).status_code == 201
    assert (await client.post("/me/api-keys", json={"name": "  "}, headers=h)).status_code == 422


async def test_per_key_rate_limits(client, db, make_user, jwt_for):
    _, secret, _ = await _pro_with_key(client, db, make_user, jwt_for)
    h = auth(secret)
    for _ in range(SEARCH_LIMIT_PER_MINUTE):
        assert (await client.get("/v1/search", params={"q": "goa"}, headers=h)).status_code == 200
    r = await client.get("/v1/search", params={"q": "goa"}, headers=h)
    assert r.status_code == 429 and r.headers["Retry-After"]
    for _ in range(LIMIT_PER_MINUTE - SEARCH_LIMIT_PER_MINUTE - 1):
        assert (await client.get("/v1/stacks", headers=h)).status_code == 200
    r = await client.get("/v1/stacks", headers=h)
    assert r.status_code == 429 and r.json()["error"]["code"] == "RATE_LIMITED"
    # Another key has its own budget.
    _, other, _ = await _pro_with_key(client, db, make_user, jwt_for)
    assert (await client.get("/v1/stacks", headers=auth(other))).status_code == 200


async def _rpc(client, secret, method, params=None, msg_id=1):
    body = {"jsonrpc": "2.0", "id": msg_id, "method": method}
    if params is not None:
        body["params"] = params
    return await client.post("/mcp", json=body, headers=auth(secret))


async def test_the_mcp_server_answers_an_agent_with_the_users_saves(client, db, make_user,
                                                                    jwt_for):
    uid, secret, _ = await _pro_with_key(client, db, make_user, jwt_for)
    goa = await seed_card(db, uid, CARDS["GOA1"], None)
    theirs = await seed_card(db, await make_user(), CARDS["MANALI1"], None)

    init = (await _rpc(client, secret, "initialize", {"protocolVersion": "2025-06-18",
                                                      "capabilities": {},
                                                      "clientInfo": {"name": "test"}})).json()
    assert init["result"]["protocolVersion"] == "2025-06-18"
    ack = await client.post("/mcp", json={"jsonrpc": "2.0", "method": "notifications/initialized"},
                            headers=auth(secret))
    assert ack.status_code == 202
    tools = (await _rpc(client, secret, "tools/list")).json()["result"]["tools"]
    assert {t["name"] for t in tools} == {"search_saves", "list_saves", "get_save",
                                          "list_stacks", "get_stack"}

    found = (await _rpc(client, secret, "tools/call",
                        {"name": "search_saves", "arguments": {"query": "goa beach"}})).json()
    assert found["result"]["isError"] is False
    results = json.loads(found["result"]["content"][0]["text"])["results"]
    assert results[0]["save"]["id"] == str(goa)
    card = (await _rpc(client, secret, "tools/call",
                       {"name": "get_save", "arguments": {"id": str(goa)}})).json()
    assert json.loads(card["result"]["content"][0]["text"])["title"] == CARDS["GOA1"]["title"]
    # Another user's save, or a bad id: a tool error, not their data.
    for bad in (str(theirs), "not-an-id"):
        r = (await _rpc(client, secret, "tools/call",
                        {"name": "get_save", "arguments": {"id": bad}})).json()
        assert r["result"]["isError"] is True
    listed = (await _rpc(client, secret, "tools/call",
                         {"name": "list_saves", "arguments": {"category": "Food & Places"}})).json()
    assert [s["id"] for s in json.loads(listed["result"]["content"][0]["text"])["saves"]] \
        == [str(goa)]

    assert (await client.get("/mcp", headers=auth(secret))).status_code == 405
    assert (await client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"})
            ).status_code == 401
    bad_json = await client.post("/mcp", content=b"{nope", headers=auth(secret))
    assert bad_json.status_code == 400 and bad_json.json()["error"]["code"] == -32700

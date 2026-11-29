"""/stacks — contract Stack / StackDetail, scoped to the signed-in user."""

import uuid

import pytest

from app.search.seed import seed_card
from tests.fixtures import CARDS

pytestmark = pytest.mark.db

STACK_KEYS = {"id", "name", "category", "kind", "save_count", "updated_at", "cover_urls"}


def auth(token):
    return {"Authorization": f"Bearer {token}"}


async def _stack(client, headers, name="Trips"):
    r = await client.post("/stacks", json={"name": name}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


async def test_create_and_list_stacks(client, make_user, jwt_for):
    h = auth(jwt_for(await make_user()))
    created = await _stack(client, h, "  Trips  ")
    assert set(created) == STACK_KEYS
    assert created["name"] == "Trips" and created["save_count"] == 0
    assert created["category"] is None and created["cover_urls"] == []
    second = await _stack(client, h, "Code")
    r = await client.get("/stacks", headers=h)
    assert r.status_code == 200
    assert [s["id"] for s in r.json()] == [second["id"], created["id"]]  # newest change first


async def test_create_stack_rejects_blank_name(client, make_user, jwt_for):
    r = await client.post("/stacks", json={"name": "   "}, headers=auth(jwt_for(await make_user())))
    assert r.status_code == 422


async def test_add_saves_is_idempotent_and_shapes_the_stack(client, db, make_user, jwt_for):
    a = await make_user()
    h = auth(jwt_for(a))
    st = await _stack(client, h)
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    g = await seed_card(db, a, CARDS["GOA1"], None)
    code = await seed_card(db, a, CARDS["GITHUB1"], None)
    for sid in (m, g, code, g):  # g twice: no duplicate
        r = await client.post(f"/stacks/{st['id']}/saves", json={"save_id": str(sid)}, headers=h)
        assert r.status_code == 204
    r = await client.get(f"/stacks/{st['id']}", headers=h)
    assert r.status_code == 200
    d = r.json()
    assert set(d) == STACK_KEYS | {"saves"}
    assert d["save_count"] == 3
    assert d["category"] == "Food & Places"  # 2 of 3
    assert [s["id"] for s in d["saves"]] == [str(code), str(g), str(m)]  # newest added first
    assert len(d["cover_urls"]) == 3 and d["cover_urls"][0].endswith("GITHUB1.jpg")
    assert d["updated_at"] > st["updated_at"]


async def test_cover_urls_cap_at_four(client, db, make_user, jwt_for):
    a = await make_user()
    h = auth(jwt_for(a))
    st = await _stack(client, h)
    for code in ("MANALI1", "MOMO1", "GITHUB1", "JOBS1", "PASTA1"):
        sid = await seed_card(db, a, CARDS[code], None)
        await client.post(f"/stacks/{st['id']}/saves", json={"save_id": str(sid)}, headers=h)
    (listed,) = (await client.get("/stacks", headers=h)).json()
    assert listed["save_count"] == 5 and len(listed["cover_urls"]) == 4


async def test_remove_save_and_delete_stack(client, db, make_user, jwt_for):
    a = await make_user()
    h = auth(jwt_for(a))
    st = await _stack(client, h)
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    await client.post(f"/stacks/{st['id']}/saves", json={"save_id": str(m)}, headers=h)
    r = await client.delete(f"/stacks/{st['id']}/saves/{m}", headers=h)
    assert r.status_code == 204
    assert (await client.get(f"/stacks/{st['id']}", headers=h)).json()["save_count"] == 0
    assert (await client.delete(f"/stacks/{st['id']}", headers=h)).status_code == 204
    assert (await client.get(f"/stacks/{st['id']}", headers=h)).status_code == 404
    assert await db.fetchval("select count(*) from public.reels where id = $1", m) == 1


async def test_deleted_save_leaves_the_stack(client, db, make_user, jwt_for):
    a = await make_user()
    h = auth(jwt_for(a))
    st = await _stack(client, h)
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    await client.post(f"/stacks/{st['id']}/saves", json={"save_id": str(m)}, headers=h)
    await client.delete(f"/saves/{m}", headers=h)
    assert (await client.get(f"/stacks/{st['id']}", headers=h)).json()["saves"] == []


async def test_stacks_are_private(client, db, make_user, jwt_for):
    a, b = await make_user(), await make_user()
    ha, hb = auth(jwt_for(a)), auth(jwt_for(b))
    st = await _stack(client, ha)
    mine = await seed_card(db, a, CARDS["MANALI1"], None)
    theirs = await seed_card(db, b, CARDS["GOA1"], None)
    assert (await client.get("/stacks", headers=hb)).json() == []
    sid = st["id"]
    for method, path, body in (
        ("GET", f"/stacks/{sid}", None),
        ("POST", f"/stacks/{sid}/saves", {"save_id": str(theirs)}),
        ("DELETE", f"/stacks/{sid}/saves/{theirs}", None),
        ("DELETE", f"/stacks/{sid}", None),
        ("GET", f"/stacks/{uuid.uuid4()}", None),
    ):
        r = await client.request(method, path, json=body, headers=hb)
        assert r.status_code == 404, (method, path)
        assert r.json()["error"]["code"] == "NOT_FOUND"
    # a's own stack cannot take b's save
    r = await client.post(f"/stacks/{sid}/saves", json={"save_id": str(theirs)}, headers=ha)
    assert r.status_code == 404
    assert (await client.post(f"/stacks/{sid}/saves", json={"save_id": str(mine)},
                              headers=ha)).status_code == 204


async def test_stacks_401_without_token(client):
    sid, save = uuid.uuid4(), uuid.uuid4()
    for method, path, body in (
        ("GET", "/stacks", None),
        ("POST", "/stacks", {"name": "x"}),
        ("GET", f"/stacks/{sid}", None),
        ("POST", f"/stacks/{sid}/saves", {"save_id": str(save)}),
        ("DELETE", f"/stacks/{sid}/saves/{save}", None),
        ("DELETE", f"/stacks/{sid}", None),
    ):
        assert (await client.request(method, path, json=body)).status_code == 401, path


# ---------------------------------------------------------- rename (GitHub #35)

async def test_rename_stack_returns_the_stack(client, db, make_user, jwt_for):
    a = await make_user()
    h = auth(jwt_for(a))
    st = await _stack(client, h, "Trips")
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    await client.post(f"/stacks/{st['id']}/saves", json={"save_id": str(m)}, headers=h)
    r = await client.patch(f"/stacks/{st['id']}", json={"name": "  Hill trips "}, headers=h)
    assert r.status_code == 200
    body = r.json()
    assert set(body) == STACK_KEYS
    assert body["id"] == st["id"] and body["name"] == "Hill trips"
    assert body["save_count"] == 1 and body["category"] == "Food & Places"
    assert (await client.get("/stacks", headers=h)).json()[0]["name"] == "Hill trips"


async def test_rename_stack_validates_like_create(client, make_user, jwt_for):
    h = auth(jwt_for(await make_user()))
    st = await _stack(client, h)
    for bad in ({"name": "   "}, {"name": "x" * 81}, {}):
        r = await client.patch(f"/stacks/{st['id']}", json=bad, headers=h)
        assert r.status_code == 422 and r.json()["error"]["code"] == "BAD_REQUEST"
    # Same name as another stack is allowed, as on create.
    await _stack(client, h, "Code")
    assert (await client.patch(f"/stacks/{st['id']}", json={"name": "Code"},
                               headers=h)).status_code == 200


async def test_rename_someone_elses_stack_is_404(client, make_user, jwt_for):
    ha, hb = auth(jwt_for(await make_user())), auth(jwt_for(await make_user()))
    st = await _stack(client, ha)
    for sid in (st["id"], str(uuid.uuid4())):
        r = await client.patch(f"/stacks/{sid}", json={"name": "mine"}, headers=hb)
        assert r.status_code == 404 and r.json()["error"]["code"] == "NOT_FOUND"
    assert (await client.get("/stacks", headers=ha)).json()[0]["name"] == "Trips"
    assert (await client.patch(f"/stacks/{st['id']}", json={"name": "x"})).status_code == 401


# ----------------------------------------------- several saves at once (#51)

async def test_add_several_saves_at_once(client, db, make_user, jwt_for):
    a = await make_user()
    h = auth(jwt_for(a))
    st = await _stack(client, h)
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    g = await seed_card(db, a, CARDS["GOA1"], None)
    code = await seed_card(db, a, CARDS["GITHUB1"], None)
    await client.post(f"/stacks/{st['id']}/saves", json={"save_id": str(m)}, headers=h)
    # m is already in: no duplicate; a repeat in the list counts once.
    r = await client.post(f"/stacks/{st['id']}/saves",
                          json={"save_ids": [str(g), str(code), str(m), str(g)]}, headers=h)
    assert r.status_code == 204
    d = (await client.get(f"/stacks/{st['id']}", headers=h)).json()
    assert d["save_count"] == 3
    # Picked first = newest in the stack, all above the one added before.
    assert [s["id"] for s in d["saves"]] == [str(g), str(code), str(m)]


async def test_adding_several_is_all_or_nothing(client, db, make_user, jwt_for):
    a, b = await make_user(), await make_user()
    h = auth(jwt_for(a))
    st = await _stack(client, h)
    mine = await seed_card(db, a, CARDS["MANALI1"], None)
    theirs = await seed_card(db, b, CARDS["GOA1"], None)
    for ids in ([str(mine), str(theirs)], [str(mine), str(uuid.uuid4())]):
        r = await client.post(f"/stacks/{st['id']}/saves", json={"save_ids": ids}, headers=h)
        assert r.status_code == 404 and r.json()["error"]["code"] == "NOT_FOUND"
    assert (await client.get(f"/stacks/{st['id']}", headers=h)).json()["save_count"] == 0
    for body in ({}, {"save_ids": []}, {"save_id": str(mine), "save_ids": [str(mine)]},
                 {"save_ids": [str(uuid.uuid4()) for _ in range(101)]}):
        r = await client.post(f"/stacks/{st['id']}/saves", json=body, headers=h)
        assert r.status_code == 422, body


async def test_which_stacks_hold_a_save(client, db, make_user, jwt_for):
    a, b = await make_user(), await make_user()
    h = auth(jwt_for(a))
    trips, food, empty = [await _stack(client, h, n) for n in ("Trips", "Food", "Empty")]
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    other = await seed_card(db, a, CARDS["GOA1"], None)
    for st in (trips, food):
        await client.post(f"/stacks/{st['id']}/saves", json={"save_id": str(m)}, headers=h)
    r = await client.get(f"/saves/{m}/stacks", headers=h)
    assert r.status_code == 200 and sorted(r.json()) == sorted([trips["id"], food["id"]])
    assert (await client.get(f"/saves/{other}/stacks", headers=h)).json() == []
    assert empty["id"] not in r.json()
    # Someone else's save, or none: 404; no token: 401.
    r = await client.get(f"/saves/{m}/stacks", headers=auth(jwt_for(b)))
    assert r.status_code == 404 and r.json()["error"]["code"] == "NOT_FOUND"
    assert (await client.get(f"/saves/{uuid.uuid4()}/stacks", headers=h)).status_code == 404
    assert (await client.get(f"/saves/{m}/stacks")).status_code == 401

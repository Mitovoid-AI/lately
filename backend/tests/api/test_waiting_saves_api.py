"""Waiting saves (#56, migration 0020): past the free plan's monthly limit a save is
kept as `waiting` (no job, no cost, not counted), listed apart, starred to go first,
found by its caption, and made into cards at the start of the month (oldest first,
starred before them, up to the limit) or all at once on Pro."""

import uuid

import pytest

from app.deps import get_embedder
from app.main import app
from app.search.seed import seed_card
from tests.fixtures import CARDS

pytestmark = pytest.mark.db


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def reel(code):
    return f"https://www.instagram.com/reel/{code}/"


async def _free_user(db, make_user, limit):
    uid = await make_user()
    await db.execute("insert into public.profiles (id, saves_free_limit) values ($1, $2) "
                     "on conflict (id) do update set saves_free_limit = excluded.saves_free_limit",
                     uid, limit)
    return uid


async def _save(client, h, code):
    r = await client.post("/saves", json={"text": reel(code)}, headers=h)
    assert r.status_code in (200, 201), r.text
    return r.json()


async def _jobs(db, reel_id):
    return await db.fetchval("select count(*) from public.jobs where payload->>'reel_id' = $1",
                             str(reel_id))


async def _new_month(db, uid):
    """As if the calendar month turned: this month's saves move to last month."""
    await db.execute("update public.save_events set created_at = now() - interval '40 days' "
                     "where auth_user_id = $1", uid)


async def test_the_save_after_the_limit_waits_and_costs_nothing(client, db, make_user, jwt_for):
    uid = await _free_user(db, make_user, 2)
    h = auth(jwt_for(uid))
    assert (await _save(client, h, "B1"))["status"] == "pending"
    assert (await _save(client, h, "B2"))["status"] == "pending"   # the 2nd of 2: still a card
    waiting = await _save(client, h, "B3")
    assert waiting["status"] == "waiting" and waiting["deduped"] is False
    assert await _jobs(db, waiting["reel_id"]) == 0                  # no fetch, AI or embedding
    me = (await client.get("/me", headers=h)).json()
    assert me["saves_this_month"] == 2 and me["waiting_count"] == 1  # not counted
    assert me["waiting_limit"] == 100
    # The same reel again: still that one waiting save.
    again = await _save(client, h, "B3")
    assert again == {"reel_id": waiting["reel_id"], "deduped": True, "status": "waiting"}


async def test_waiting_saves_are_listed_apart_in_the_order_they_will_be_made(
        client, db, make_user, jwt_for):
    uid = await _free_user(db, make_user, 1)
    h = auth(jwt_for(uid))
    card = await _save(client, h, "L0")
    ids = [(await _save(client, h, f"L{i}"))["reel_id"] for i in range(1, 4)]
    # Home's list holds cards only.
    assert [s["id"] for s in (await client.get("/saves", headers=h)).json()] == [card["reel_id"]]
    listed = (await client.get("/saves", params={"status": "waiting"}, headers=h)).json()
    assert [s["id"] for s in listed] == ids  # oldest first
    assert all(s["status"] == "waiting" and s["starred"] is False for s in listed)
    # Starring the newest moves it to the front.
    r = await client.patch(f"/saves/{ids[2]}", json={"starred": True}, headers=h)
    assert r.status_code == 200 and r.json()["starred"] is True
    listed = (await client.get("/saves", params={"status": "waiting"}, headers=h)).json()
    assert [s["id"] for s in listed] == [ids[2], ids[0], ids[1]]
    assert (await client.patch(f"/saves/{ids[2]}", json={"starred": None}, headers=h)
            ).status_code == 422
    # Deleting one takes it off the list.
    assert (await client.delete(f"/saves/{ids[0]}", headers=h)).status_code == 204
    listed = (await client.get("/saves", params={"status": "waiting"}, headers=h)).json()
    assert [s["id"] for s in listed] == [ids[2], ids[1]]


async def test_a_waiting_save_cannot_be_retried_into_a_card(client, db, make_user, jwt_for):
    uid = await _free_user(db, make_user, 0)
    h = auth(jwt_for(uid))
    waiting = await _save(client, h, "NR1")
    r = await client.post(f"/retries/{waiting['reel_id']}", headers=h)
    assert r.status_code == 404
    assert await _jobs(db, waiting["reel_id"]) == 0


async def test_the_month_start_makes_the_oldest_into_cards_starred_first(
        client, db, make_user, jwt_for):
    uid = await _free_user(db, make_user, 2)
    h = auth(jwt_for(uid))
    for code in ("M0", "M1"):
        await _save(client, h, code)
    w = [(await _save(client, h, f"W{i}"))["reel_id"] for i in range(4)]
    await client.patch(f"/saves/{w[3]}", json={"starred": True}, headers=h)
    # Mid-month nothing moves: the limit is used up.
    assert await db.fetchval("select public.promote_all_waiting()") == 0
    await _new_month(db, uid)
    assert await db.fetchval("select public.promote_all_waiting()") == 2
    status = {r["id"]: r["status"] for r in await db.fetch(
        "select id, status from public.reels where auth_user_id = $1", uid)}
    assert [status[uuid.UUID(i)] for i in w] == ["pending", "waiting", "waiting", "pending"]
    assert await _jobs(db, w[3]) == 1 and await _jobs(db, w[0]) == 1
    # Each counts toward the new month's limit, so nothing more moves until the next one.
    me = (await client.get("/me", headers=h)).json()
    assert me["saves_this_month"] == 2 and me["waiting_count"] == 2
    assert await db.fetchval("select public.promote_all_waiting()") == 0
    # A new save this month waits too.
    assert (await _save(client, h, "M2"))["status"] == "waiting"


async def test_going_pro_makes_every_waiting_save_a_card(client, db, make_user, jwt_for):
    uid = await _free_user(db, make_user, 1)
    h = auth(jwt_for(uid))
    await _save(client, h, "P0")
    w = [(await _save(client, h, f"PW{i}"))["reel_id"] for i in range(3)]
    await db.execute("update public.profiles set plan = 'pro', plan_expires_at = null "
                     "where id = $1", uid)
    assert await db.fetchval("select public.promote_waiting_saves($1)", uid) == 3
    for rid in w:
        assert await db.fetchval("select status from public.reels where id = $1",
                                 uuid.UUID(rid)) == "pending"
        assert await _jobs(db, rid) == 1
    assert (await client.get("/me", headers=h)).json()["waiting_count"] == 0


async def test_promotion_is_per_user_and_skips_users_without_room(client, db, make_user, jwt_for):
    a = await _free_user(db, make_user, 1)
    b = await _free_user(db, make_user, 1)
    ha, hb = auth(jwt_for(a)), auth(jwt_for(b))
    for h, code in ((ha, "A0"), (ha, "A1"), (hb, "B0"), (hb, "B1")):
        await _save(client, h, code)
    await _new_month(db, a)  # only a's month turned
    assert await db.fetchval("select public.promote_all_waiting()") == 1
    assert await db.fetchval("select count(*) from public.reels where auth_user_id = $1 "
                             "and status = 'waiting'", a) == 0
    assert await db.fetchval("select count(*) from public.reels where auth_user_id = $1 "
                             "and status = 'waiting'", b) == 1


async def test_search_finds_waiting_saves_by_their_caption(client, db, make_user, jwt_for):
    uid = await _free_user(db, make_user, 0)
    other = await _free_user(db, make_user, 0)
    h = auth(jwt_for(uid))
    rid = await db.fetchval(
        "select reel_id from public.save_reel($1, $2, 'meta_dm', $2, 30, $3)",
        uid, reel("CAPS1"), "Tiny ramen counter in Shibuya, cash only")
    await db.execute("select public.save_reel($1, $2, 'meta_dm', $2, 30, $3)",
                     other, reel("CAPS2"), "Tiny ramen counter in Shibuya, cash only")
    await seed_card(db, await make_user(), CARDS["MOMO1"], None)  # someone else's card
    app.dependency_overrides[get_embedder] = lambda: None
    try:
        hits = (await client.get("/search", params={"q": "ramen shibuya"}, headers=h)).json()
        assert [x["save"]["id"] for x in hits] == [str(rid)]
        assert hits[0]["save"]["status"] == "waiting"
        assert hits[0]["matched_by"] == ["caption"] and hits[0]["why"] == ["in its caption"]
        # Every word must be in the caption (plain text, no AI).
        assert (await client.get("/search", params={"q": "ramen tokyo"}, headers=h)
                ).json() == []
    finally:
        app.dependency_overrides.pop(get_embedder, None)


async def test_waiting_saves_stay_out_of_curated(client, db, make_user, jwt_for):
    uid = await _free_user(db, make_user, 0)
    h = auth(jwt_for(uid))
    waiting = await _save(client, h, "CUR1")
    feed = (await client.get("/curated", headers=h)).json()
    shown = {s["id"] for sec in feed["sections"] for s in sec["saves"]} | set(
        feed["hero"]["save_ids"])
    assert waiting["reel_id"] not in shown

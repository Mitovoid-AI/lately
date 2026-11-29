"""Auto stacks (#58, migration 0021): the worker groups a user's cards by theme into
stacks, files new cards into them, and keeps every undo the user made."""

import uuid

import pytest

from app.search.seed import seed_card
from app.worker import stages
from tests.fixtures import CARDS

pytestmark = pytest.mark.db


def auth(token):
    return {"Authorization": f"Bearer {token}"}


async def _card(db, uid, code, tags, category="Food & Places"):
    return await seed_card(db, uid, {**CARDS["PASTA1"], "shortcode": code, "tags": tags,
                                     "category": category, "entity_names": []}, None)


async def _run(db, uid):
    await db.execute("delete from public.jobs")  # nothing user-facing waiting
    await stages.auto_stacks(db, {"payload": {"user_id": str(uid)}})


async def _auto(db, uid):
    rows = await db.fetch(
        """select s.id, s.name, s.kind, s.auto_key,
                  array(select ss.reel_id from public.stack_saves ss
                        where ss.stack_id = s.id order by ss.added_at desc) as saves
           from public.stacks s where s.auth_user_id = $1 order by s.name""", uid)
    return {r["auto_key"]: r for r in rows}


async def test_three_cards_on_a_theme_make_a_stack_two_do_not(db, make_user):
    uid = await make_user()
    pasta = [await _card(db, uid, f"PA{i}", ["pasta", f"p{i}"]) for i in range(3)]
    await _card(db, uid, "CO0", ["coffee"], "Watch Later")
    await _card(db, uid, "CO1", ["coffee"], "Fitness")
    await _run(db, uid)
    stacks = await _auto(db, uid)
    # The category has exactly the pasta cards, so it would be the same stack twice.
    assert set(stacks) == {"tag:pasta"}
    st = stacks["tag:pasta"]
    assert (st["name"], st["kind"]) == ("Pasta", "auto")
    assert set(st["saves"]) == set(pasta)
    assert "tag:coffee" not in stacks  # only two
    assert await db.fetchval("select auto_stacks_at is not null from public.profiles "
                             "where id = $1", uid)


async def test_a_new_card_lands_in_its_stack(db, make_user):
    uid = await make_user()
    for i in range(3):
        await _card(db, uid, f"GO{i}", ["goa"], "Watch Later")
    await _run(db, uid)
    new = await _card(db, uid, "GO9", ["goa"], "Watch Later")
    await _run(db, uid)
    st = (await _auto(db, uid))["tag:goa"]
    assert st["saves"][0] == new and len(st["saves"]) == 4


async def test_rename_remove_delete_and_keep_all_stick(client, db, make_user, jwt_for):
    uid = await make_user()
    h = auth(jwt_for(uid))
    goa = [await _card(db, uid, f"GA{i}", ["goa"], "Watch Later") for i in range(4)]
    for i in range(3):
        await _card(db, uid, f"RA{i}", ["ramen"], "Fitness")
    for i in range(3):
        await _card(db, uid, f"CF{i}", ["coffee"], "Career & Jobs")
    await _run(db, uid)
    stacks = await _auto(db, uid)
    goa_id, ramen_id, coffee_id = (stacks[k]["id"] for k in ("tag:goa", "tag:ramen", "tag:coffee"))

    listed = {s["id"]: s for s in (await client.get("/stacks", headers=h)).json()}
    assert listed[str(goa_id)]["kind"] == "auto"
    # Rename: the name sticks.
    assert (await client.patch(f"/stacks/{goa_id}", json={"name": "Goa trip"}, headers=h)
            ).status_code == 200
    # Remove a save: never added back.
    assert (await client.delete(f"/stacks/{goa_id}/saves/{goa[0]}", headers=h)
            ).status_code == 204
    # Delete: the theme is not created again.
    assert (await client.delete(f"/stacks/{ramen_id}", headers=h)).status_code == 204
    # Keep: a normal stack now, and it stops filling.
    kept = await client.post(f"/stacks/{coffee_id}/keep", headers=h)
    assert kept.status_code == 200 and kept.json()["kind"] == "manual"
    await _card(db, uid, "CF9", ["coffee"], "Career & Jobs")
    await _card(db, uid, "RA9", ["ramen"], "Fitness")

    await _run(db, uid)
    stacks = await _auto(db, uid)
    assert stacks["tag:goa"]["name"] == "Goa trip"
    assert goa[0] not in stacks["tag:goa"]["saves"] and len(stacks["tag:goa"]["saves"]) == 3
    assert "tag:ramen" not in stacks
    assert stacks["tag:coffee"]["kind"] == "manual" and len(stacks["tag:coffee"]["saves"]) == 3
    # Removing a save from a kept stack is a plain removal: no undo is recorded.
    member = stacks["tag:coffee"]["saves"][0]
    assert (await client.delete(f"/stacks/{coffee_id}/saves/{member}", headers=h)
            ).status_code == 204
    assert await db.fetchval("select count(*) from public.auto_stack_blocks "
                             "where auth_user_id = $1 and auto_key = 'tag:coffee'", uid) == 0
    # Keep on another user's stack, or none: 404.
    other = auth(jwt_for(await make_user()))
    assert (await client.post(f"/stacks/{goa_id}/keep", headers=other)).status_code == 404
    assert (await client.post(f"/stacks/{uuid.uuid4()}/keep", headers=h)).status_code == 404


async def test_at_most_twelve_auto_stacks(db, make_user):
    uid = await make_user()
    # 42 cards: more than a month's free saves.
    await db.execute("insert into public.profiles (id, plan) values ($1, 'lifetime') "
                     "on conflict (id) do update set plan = 'lifetime'", uid)
    for t in range(14):
        for i in range(3):
            await _card(db, uid, f"T{t}N{i}", [f"theme{t:02d}"], "Watch Later")
    await _run(db, uid)
    auto = [s for s in (await _auto(db, uid)).values() if s["kind"] == "auto"]
    assert len(auto) == 12


async def test_the_off_switch_stops_new_ones(client, db, make_user, jwt_for):
    uid = await make_user()
    h = auth(jwt_for(uid))
    r = await client.patch("/me/preferences", json={"auto_stacks": False}, headers=h)
    assert r.status_code == 200 and r.json()["auto_stacks"] is False
    ids = [await _card(db, uid, f"OF{i}", ["pasta"]) for i in range(3)]
    await _run(db, uid)
    assert await _auto(db, uid) == {}
    # And a finished card queues no run while it is off.
    await db.execute(stages.ENQUEUE_AUTO_STACKS, str(ids[0]))
    assert await db.fetchval("select count(*) from public.jobs where kind = 'auto_stacks'") == 0


async def test_a_finished_card_queues_one_run_for_its_user(db, make_user):
    uid = await make_user()
    a = await _card(db, uid, "EQ0", ["pasta"])
    b = await _card(db, uid, "EQ1", ["pasta"])
    await db.execute("delete from public.jobs")
    for rid in (a, b):
        await db.execute(stages.ENQUEUE_AUTO_STACKS, str(rid))
    job = await db.fetchrow("select payload, run_at > now() as later from public.jobs "
                            "where kind = 'auto_stacks'")
    assert job["later"] and str(uid) in job["payload"]
    assert await db.fetchval("select count(*) from public.jobs where kind = 'auto_stacks'") == 1


async def test_it_waits_while_a_save_is_being_made(db, make_user):
    uid = await make_user()
    await db.execute("delete from public.jobs")
    await db.execute("insert into public.jobs (kind, payload, stage) values "
                     "('enrich', '{}'::jsonb, 'resolve')")
    with pytest.raises(stages.Reschedule):
        await stages.auto_stacks(db, {"payload": {"user_id": str(uid)}})


async def test_the_sweep_starts_a_first_run_for_users_with_cards(db, make_user):
    from datetime import timedelta

    from app.worker import loop

    ready, few, off = await make_user(), await make_user(), await make_user()
    for i in range(3):
        await _card(db, ready, f"SR{i}", ["pasta"])
        await _card(db, off, f"SO{i}", ["pasta"])
    await _card(db, few, "SF0", ["pasta"])
    await db.execute("insert into public.preferences (auth_user_id, auto_stacks) values ($1, false)",
                     off)
    await db.execute("delete from public.jobs")
    await loop._sweep(db, timedelta(minutes=10))
    users = [r["u"] for r in await db.fetch(
        "select payload->>'user_id' as u from public.jobs where kind = 'auto_stacks'")]
    assert users == [str(ready)]
    await loop._sweep(db, timedelta(minutes=10))  # already queued: not twice
    assert await db.fetchval("select count(*) from public.jobs where kind = 'auto_stacks'") == 1

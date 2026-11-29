"""The user's own title and category for a card (#50, migration 0018).

PATCH /saves/{id} {title, category} stores a per-user correction on the save; the
shared card (reel_content) and every other saver's view of it stay as they were.
Every read path (saves, detail, categories, search, stacks) uses the correction.
"""

import uuid

import pytest

from app.deps import get_embedder
from app.main import app
from app.search.seed import seed_card
from tests.fixtures import CARDS

pytestmark = pytest.mark.db


def auth(token):
    return {"Authorization": f"Bearer {token}"}


async def _embed_jobs(db, reel_id):
    return await db.fetch("select 1 from public.jobs where kind = 'embed' "
                          "and payload->>'reel_id' = $1", str(reel_id))


async def _clear_embed_jobs(db):
    await db.execute("delete from public.jobs where kind = 'embed'")


@pytest.fixture
def no_embedder():
    app.dependency_overrides[get_embedder] = lambda: None
    yield
    app.dependency_overrides.pop(get_embedder, None)


async def test_title_and_category_are_the_users_own(client, db, make_user, jwt_for):
    a, b = await make_user(), await make_user()
    mine = await seed_card(db, a, CARDS["MANALI1"], None)
    theirs = await seed_card(db, b, CARDS["MANALI1"], None)  # same reel, another saver
    r = await client.patch(f"/saves/{mine}", json={"title": "  Hampta with the gang ",
                                                   "category": "Watch Later"},
                           headers=auth(jwt_for(a)))
    assert r.status_code == 200
    assert r.json()["title"] == "Hampta with the gang" and r.json()["category"] == "Watch Later"
    assert r.json()["note"] == "do this with college friends"  # not sent, so unchanged

    detail = (await client.get(f"/saves/{mine}", headers=auth(jwt_for(a)))).json()
    assert detail["title"] == "Hampta with the gang" and detail["category"] == "Watch Later"
    # The shared card and the other saver keep the AI's title and category.
    other = (await client.get(f"/saves/{theirs}", headers=auth(jwt_for(b)))).json()
    assert other["title"].startswith("Hampta Pass") and other["category"] == "Food & Places"
    card = await db.fetchrow("select title, category from public.reel_content "
                             "where shortcode = 'MANALI1'")
    assert card["title"].startswith("Hampta Pass") and card["category"] == "Food & Places"


async def test_blank_title_and_null_category_bring_back_the_cards_own(client, db, make_user,
                                                                      jwt_for):
    a = await make_user()
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    h = auth(jwt_for(a))
    await client.patch(f"/saves/{m}", json={"title": "Mine", "category": "Fitness"}, headers=h)
    r = await client.patch(f"/saves/{m}", json={"title": "   ", "category": None}, headers=h)
    assert r.status_code == 200
    assert r.json()["title"].startswith("Hampta Pass") and r.json()["category"] == "Food & Places"
    row = await db.fetchrow("select title_override, category_override from public.reels "
                            "where id = $1", m)
    assert row["title_override"] is None and row["category_override"] is None


async def test_only_the_fields_sent_change(client, db, make_user, jwt_for):
    a = await make_user()
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    h = auth(jwt_for(a))
    await client.patch(f"/saves/{m}", json={"title": "Mine", "category": "Fitness"}, headers=h)
    r = await client.patch(f"/saves/{m}", json={"note": "june"}, headers=h)
    assert (r.json()["note"], r.json()["title"], r.json()["category"]) == ("june", "Mine", "Fitness")
    r = await client.patch(f"/saves/{m}", json={"category": "Dev & Tools"}, headers=h)
    assert (r.json()["note"], r.json()["title"], r.json()["category"]) == (
        "june", "Mine", "Dev & Tools")


async def test_bad_edits_are_refused(client, db, make_user, jwt_for):
    a, b = await make_user(), await make_user()
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    h = auth(jwt_for(a))
    for body in ({}, {"category": "Misc"}, {"title": "x" * 201}, {"unknown": 1}):
        r = await client.patch(f"/saves/{m}", json=body, headers=h)
        assert r.status_code == 422, body
    # Another user's save, or one that doesn't exist: 404, nothing written.
    for sid in (m, uuid.uuid4()):
        r = await client.patch(f"/saves/{sid}", json={"title": "taken"},
                               headers=auth(jwt_for(b)))
        assert r.status_code == 404 and r.json()["error"]["code"] == "NOT_FOUND"
    assert await db.fetchval("select title_override from public.reels where id = $1", m) is None
    assert (await client.patch(f"/saves/{m}", json={"title": "x"})).status_code == 401


async def test_a_new_title_re_embeds_the_save_a_new_category_does_not(client, db, make_user,
                                                                      jwt_for):
    a = await make_user()
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    h = auth(jwt_for(a))
    await _clear_embed_jobs(db)
    await client.patch(f"/saves/{m}", json={"category": "Fitness"}, headers=h)
    assert await _embed_jobs(db, m) == []
    await client.patch(f"/saves/{m}", json={"title": "Snow trek"}, headers=h)
    assert len(await _embed_jobs(db, m)) == 1


async def test_the_embed_stage_uses_the_users_title(db, make_user, monkeypatch):
    from app.search.embed import card_embedding_text
    from app.worker import stages

    a = await make_user()
    m = await seed_card(db, a, CARDS["MANALI1"], None)
    await db.execute("update public.reels set title_override = 'Snow trek with the gang', "
                     "embedding = null where id = $1", m)
    seen = []

    def spy(card, note):
        seen.append(card["title"])
        return card_embedding_text(card, note)

    monkeypatch.setattr(stages, "card_embedding_text", spy)
    await stages.embed(db, {"payload": {"reel_id": str(m)}})
    assert seen == ["Snow trek with the gang"]
    assert await db.fetchval("select embedding is not null from public.reels where id = $1", m)


async def test_lists_counts_and_stacks_use_the_users_category(client, db, make_user, jwt_for):
    a = await make_user()
    manali = await seed_card(db, a, CARDS["MANALI1"], None)
    await seed_card(db, a, CARDS["GITHUB1"], None)
    h = auth(jwt_for(a))
    await client.patch(f"/saves/{manali}", json={"category": "Fitness"}, headers=h)

    fit = (await client.get("/saves", params={"category": "Fitness"}, headers=h)).json()
    assert [s["id"] for s in fit] == [str(manali)]
    assert (await client.get("/saves", params={"category": "Food & Places"}, headers=h)
            ).json() == []
    assert sorted((c["category"], c["count"]) for c in
                  (await client.get("/saves/categories", headers=h)).json()) == [
        ("Dev & Tools", 1), ("Fitness", 1)]

    stack = (await client.post("/stacks", json={"name": "legs"}, headers=h)).json()
    await client.post(f"/stacks/{stack['id']}/saves", json={"save_id": str(manali)}, headers=h)
    assert (await client.get(f"/stacks/{stack['id']}", headers=h)).json()["category"] == "Fitness"


async def test_a_save_without_a_card_can_be_named(client, db, make_user, jwt_for):
    a = await make_user()
    rid = await db.fetchval(
        "insert into public.reels (auth_user_id, source_url, shortcode, shortcode_key, status) "
        "values ($1, 'https://www.instagram.com/reel/NOCARD1/', 'NOCARD1', 'NOCARD1', 'partial') "
        "returning id", a)
    r = await client.patch(f"/saves/{rid}", json={"title": "Grandma's dal",
                                                  "category": "Food & Places"},
                           headers=auth(jwt_for(a)))
    assert r.status_code == 200
    assert (r.json()["title"], r.json()["category"]) == ("Grandma's dal", "Food & Places")
    assert (await client.get("/saves/categories", headers=auth(jwt_for(a)))).json() == [
        {"category": "Food & Places", "count": 1}]


async def test_search_finds_the_users_title_and_filters_on_their_category(
        client, db, make_user, jwt_for, no_embedder):
    a, b = await make_user(), await make_user()
    mine = await seed_card(db, a, CARDS["MANALI1"], None)
    await seed_card(db, b, CARDS["MANALI1"], None)
    h = auth(jwt_for(a))
    await client.patch(f"/saves/{mine}", json={"title": "Zanzibar honeymoon ideas",
                                               "category": "Style & Vibes"}, headers=h)

    hits = (await client.get("/search", params={"q": "zanzibar"}, headers=h)).json()
    assert [x["save"]["id"] for x in hits] == [str(mine)]
    assert hits[0]["save"]["title"] == "Zanzibar honeymoon ideas"
    # Typos reach it through the fuzzy leg too.
    hits = (await client.get("/search", params={"q": "zanzibr honeymoon"}, headers=h)).json()
    assert [x["save"]["id"] for x in hits] == [str(mine)]
    # The category chip follows the correction.
    q = {"q": "hampta"}
    assert [x["save"]["id"] for x in (await client.get(
        "/search", params=q | {"category": "Style & Vibes"}, headers=h)).json()] == [str(mine)]
    assert (await client.get("/search", params=q | {"category": "Food & Places"},
                             headers=h)).json() == []
    # The other saver's search knows nothing of it.
    assert (await client.get("/search", params={"q": "zanzibar"},
                             headers=auth(jwt_for(b)))).json() == []

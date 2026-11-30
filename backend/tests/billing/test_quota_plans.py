"""has_paid_plan(), monthly_save_limit() and the save quota (save_reel() and the reels
insert trigger): 20 free, 500 Pro, 2,000 Pro Max a month (0023, #60)."""

import asyncpg
import pytest

from tests.billing.helpers import days, reel_url

pytestmark = pytest.mark.db


async def save(db, uid, code):
    url = reel_url(code)
    return await db.fetchrow("select * from public.save_reel($1, $2, 'app_share', $3)",
                             uid, url, url)


async def insert_reel(db, uid, code):
    """The trigger path: a reel inserted directly, not through save_reel()."""
    await db.execute(
        "insert into public.reels (auth_user_id, source_url, shortcode_key, status) "
        "values ($1, $2, $3, 'pending')", uid, reel_url(code), code)


@pytest.mark.parametrize("plan, expires, paid", [
    ("free", None, False),
    ("free", days(30), False),
    ("pro", None, True),
    ("pro", days(30), True),
    ("pro", days(-0.5), True),  # one day of slack for a late renewal webhook
    ("pro", days(-2), False),
    ("max", None, True),
    ("max", days(-2), False),
    ("lifetime", None, False),  # no longer a plan (0023)
    (None, None, False),
])
async def test_has_paid_plan(db, plan, expires, paid):
    assert await db.fetchval("select public.has_paid_plan($1, $2)", plan, expires) is paid


@pytest.mark.parametrize("plan, expires, limit", [
    ("free", None, 20),
    ("pro", None, 500),
    ("pro", days(30), 500),
    ("pro", days(-2), 20),  # lapsed beyond the slack: the free limit again
    ("max", None, 2000),
    ("max", days(-2), 20),
])
async def test_monthly_save_limit(db, plan, expires, limit):
    assert await db.fetchval("select public.monthly_save_limit($1, $2, 20)",
                             plan, expires) == limit


async def fill_month(db, uid, n):
    """n saves already counted this month, as save_reel() counts them (save_events). Made
    two hours ago, so they don't count toward the hourly rate limit too (only in a month's
    first hour, when this month has no "two hours ago", do they)."""
    await db.execute("insert into public.save_events (auth_user_id, created_at) "
                     "select $1::uuid, greatest(date_trunc('month', now()), now() - interval '2 hours') "
                     "from generate_series(1, $2::int)", uid, n)


async def test_pro_gets_500_saves_a_month_whatever_the_free_limit(db, make_user, set_plan):
    for expires in (None, days(30)):
        uid = await make_user()
        await set_plan(uid, "pro", expires, limit=1)
        for code in ("P1", "P2", "P3"):
            assert (await save(db, uid, code))["status"] == "pending"
        await fill_month(db, uid, 497)  # 500 used
        assert (await save(db, uid, "P4"))["status"] == "waiting"  # past it: it waits (#56)


async def test_an_expired_pro_is_capped_again_by_save_reel(db, make_user, set_plan):
    uid = await make_user()
    await set_plan(uid, "pro", days(-2), limit=1)  # lapsed beyond the slack
    assert (await save(db, uid, "E1"))["status"] == "pending"
    assert (await save(db, uid, "E2"))["status"] == "waiting"  # past the cap: it waits (#56)


async def test_an_expired_pro_is_capped_again_by_the_insert_trigger(db, make_user, set_plan):
    uid = await make_user()
    await set_plan(uid, "pro", days(-2), limit=1)
    await insert_reel(db, uid, "T1")
    with pytest.raises(asyncpg.RaiseError, match="QUOTA_EXCEEDED"):
        await insert_reel(db, uid, "T2")


async def test_a_pro_within_the_slack_is_not_capped(db, make_user, set_plan):
    uid = await make_user()
    await set_plan(uid, "pro", days(-0.5), limit=1)
    for code in ("S1", "S2"):
        await save(db, uid, code)
        await insert_reel(db, uid, code + "x")


async def test_renewing_lifts_the_cap_again(db, make_user, set_plan):
    uid = await make_user()
    await set_plan(uid, "pro", days(-2), limit=1)
    await save(db, uid, "R1")
    assert (await save(db, uid, "R2"))["status"] == "waiting"
    await set_plan(uid, "pro", days(30), limit=1)  # a renewal arrives
    assert (await save(db, uid, "R3"))["status"] == "pending"
    # The one that waited is made into a card by the next promotion (sweep or billing).
    assert await db.fetchval("select public.promote_waiting_saves($1)", uid) == 1
    assert await db.fetchval(
        "select status from public.reels where auth_user_id = $1 and shortcode_key = 'R2'",
        uid) == "pending"


async def test_pro_max_gets_2000_saves_a_month(db, make_user, set_plan):
    uid = await make_user()
    await set_plan(uid, "max", None, limit=1)
    await fill_month(db, uid, 1999)
    assert (await save(db, uid, "M1"))["status"] == "pending"
    assert (await save(db, uid, "M2"))["status"] == "waiting"


async def test_the_insert_trigger_caps_pro_at_500_too(db, make_user, set_plan):
    uid = await make_user()
    await set_plan(uid, "pro", days(30), limit=1)
    await fill_month(db, uid, 499)
    await insert_reel(db, uid, "TP1")
    with pytest.raises(asyncpg.RaiseError, match="QUOTA_EXCEEDED"):
        await insert_reel(db, uid, "TP2")


async def test_going_pro_promotes_waiting_saves_only_up_to_500(db, make_user, set_plan):
    uid = await make_user()
    await set_plan(uid, "free", None, limit=1)
    await save(db, uid, "W0")
    for code in ("W1", "W2", "W3"):
        assert (await save(db, uid, code))["status"] == "waiting"
    await fill_month(db, uid, 497)  # 498 used: room for two more on Pro
    await set_plan(uid, "pro", days(30), limit=1)
    assert await db.fetchval("select public.promote_waiting_saves($1)", uid) == 2
    assert await db.fetchval("select count(*) from public.reels where auth_user_id = $1 "
                             "and status = 'waiting'", uid) == 1


async def test_lifetime_is_no_longer_a_plan(make_user, set_plan):
    uid = await make_user()
    with pytest.raises(asyncpg.CheckViolationError):
        await set_plan(uid, "lifetime")


async def test_billing_events_are_closed_to_client_roles(db):
    privileges = await db.fetchrow(
        "select has_table_privilege('anon', 'public.billing_events', 'select') as anon,"
        " has_table_privilege('authenticated', 'public.billing_events', 'select') as auth,"
        " has_table_privilege('authenticated', 'public.billing_events', 'insert') as write,"
        " (select relrowsecurity from pg_class where oid = 'public.billing_events'::regclass)"
        " as rls")
    assert dict(privileges) == {"anon": False, "auth": False, "write": False, "rls": True}
    assert await db.fetchval(
        "select has_function_privilege('authenticated',"
        " 'public.has_paid_plan(text, timestamptz)', 'execute')") is False
    assert await db.fetchval(
        "select has_function_privilege('authenticated',"
        " 'public.monthly_save_limit(text, timestamptz, int)', 'execute')") is False


async def test_a_billing_event_id_is_unique(db):
    sql = ("insert into public.billing_events (id, type, payload) values ('dup', 'TEST', '{}')")
    await db.execute(sql)
    with pytest.raises(asyncpg.UniqueViolationError):
        await db.execute(sql)

"""services/grouping.themes(): the themes auto stacks (#58) are built from. No database."""

import uuid
from datetime import UTC, datetime, timedelta

from app.services.grouping import themes
from app.services.saves_view import PlaceOut, SaveDetailOut

T0 = datetime(2026, 11, 1, tzinfo=UTC)


def card(n, *, tags=(), places=(), category=None):
    """A ready card saved `n` hours after T0 (bigger n = newer)."""
    return SaveDetailOut(
        id=uuid.uuid4(), source_url="https://www.instagram.com/reel/X/", shortcode="X",
        status="enriched", note=None, created_at=T0 + timedelta(hours=n), title=f"card {n}",
        caption=None, category=category, thumbnail_url=None, creator=None, channel="app_share",
        summary=None, steps=None, tags=list(tags),
        places=[PlaceOut(name=p, address="") for p in places], media_status="ready")


def newest_first(cards):
    return sorted(cards, key=lambda c: c.created_at, reverse=True)


def test_a_theme_needs_three_cards():
    saves = newest_first([card(1, tags=["pasta"]), card(2, tags=["Pasta "]),
                          card(3, tags=["coffee"]), card(4, tags=["coffee"])])
    assert themes(saves) == []
    saves.insert(0, card(5, tags=["pasta"]))
    (pasta,) = themes(saves)
    assert (pasta.kind, pasta.key, pasta.label) == ("tag", "tag:pasta", "Pasta")
    assert [c.title for c in pasta.members] == ["card 5", "card 2", "card 1"]  # newest first


def test_names_come_from_the_card():
    saves = newest_first(
        [card(i, tags=["home workouts"], places=["South Goa"]) for i in range(3)])
    found = themes(saves)
    assert [(t.key, t.label) for t in found] == [("place:south goa", "South Goa")]
    # The tag has exactly the same cards as the place: it would be the same stack twice.
    assert all(t.key != "tag:home workouts" for t in found)


def test_a_place_wins_over_a_tag_of_the_same_name():
    saves = newest_first([card(i, tags=["goa"], places=["Goa"]) for i in range(3)]
                         + [card(10, tags=["goa"])])
    keys = [t.key for t in themes(saves)]
    assert "place:goa" in keys and "tag:goa" not in keys


def test_sharp_themes_come_before_categories_bigger_first():
    saves = newest_first(
        [card(i, tags=["pasta"], category="Food & Places") for i in range(3)]
        + [card(10 + i, tags=["ramen"], category="Food & Places") for i in range(4)]
        + [card(20 + i, category="Fitness") for i in range(3)])
    assert [t.key for t in themes(saves)] == [
        "tag:ramen", "tag:pasta", "category:Food & Places", "category:Fitness"]


def test_equal_size_themes_go_newest_first():
    saves = newest_first([card(i, tags=["old"]) for i in range(3)]
                         + [card(10 + i, tags=["new"]) for i in range(3)])
    assert [t.key for t in themes(saves)] == ["tag:new", "tag:old"]

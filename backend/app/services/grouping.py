"""Themes in a user's saves, from what the AI already put on each card: tags, places
and category. Plain Python, no LLM and no embeddings.

Curated's hero (routers/curated.py) picks the biggest theme; auto stacks (#58,
worker auto_stacks stage) turn every theme shared by 3+ cards into a stack. Both
use these helpers, so a theme means the same thing in both places.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Literal

from .saves_view import SaveDetailOut, SaveOut


def _norm(text: str) -> str:
    return " ".join(text.split()).lower()


def by_tag[S: SaveOut](items: Iterable[tuple[S, Sequence[str]]]) -> dict[str, list[S]]:
    """Saves per tag (trimmed, lower case; a tag counts once per save), in the
    order given (callers pass saves newest first)."""
    groups: dict[str, list[S]] = {}
    for save, tags in items:
        for tag in dict.fromkeys(_norm(t) for t in tags if t and t.strip()):
            groups.setdefault(tag, []).append(save)
    return groups


def by_category[S: SaveOut](saves: Iterable[S]) -> dict[str, list[S]]:
    groups: dict[str, list[S]] = {}
    for save in saves:
        if save.category:
            groups.setdefault(save.category, []).append(save)
    return groups


def by_place(saves: Iterable[SaveDetailOut]) -> tuple[dict[str, list[SaveDetailOut]], dict[str, str]]:
    """Saves per place name (lower case), and each key's name as the card first wrote it."""
    groups: dict[str, list[SaveDetailOut]] = {}
    names: dict[str, str] = {}
    for save in saves:
        for place in dict.fromkeys(_norm(p.name) for p in save.places if p.name.strip()):
            groups.setdefault(place, []).append(save)
        for p in save.places:
            names.setdefault(_norm(p.name), " ".join(p.name.split()))
    return groups, names


def ranked[S: SaveOut](groups: dict[str, list[S]], min_size: int) -> list[tuple[str, list[S]]]:
    """Groups with at least `min_size` saves, biggest first; ties go to the group whose
    newest save is newer (saves are newest first), then alphabetically."""
    return sorted(((k, v) for k, v in groups.items() if len(v) >= min_size),
                  key=lambda kv: (-len(kv[1]), -kv[1][0].created_at.timestamp(), kv[0]))


def biggest[S: SaveOut](groups: dict[str, list[S]], min_size: int) -> tuple[str, list[S]] | None:
    top = ranked(groups, min_size)
    return top[0] if top else None


@dataclass(frozen=True)
class Theme:
    kind: Literal["place", "tag", "category"]
    key: str           # stacks.auto_key: "place:goa", "tag:pasta", "category:Fitness"
    label: str         # the stack's name: "Goa", "Pasta", "Fitness"
    members: list[SaveDetailOut]  # newest first


def _label(tag: str) -> str:
    return tag[:1].upper() + tag[1:]


def themes(saves: Sequence[SaveDetailOut], min_size: int = 3) -> list[Theme]:
    """Every theme shared by `min_size`+ saves, sharpest first: places and tags (a place
    wins over a tag of the same name), then categories. A theme with exactly the same
    saves as a sharper one is left out. `saves` newest first."""
    places, names = by_place(saves)
    sharp: list[Theme] = [Theme("place", f"place:{k}", names.get(k, k), v)
                          for k, v in ranked(places, min_size)]
    seen_names = {k for k in places}
    sharp += [Theme("tag", f"tag:{k}", _label(k), v)
              for k, v in ranked(by_tag((s, s.tags or []) for s in saves), min_size)
              if k not in seen_names]
    # Sharpest first across places and tags: bigger, then newer, then by name.
    sharp.sort(key=lambda t: (-len(t.members), -t.members[0].created_at.timestamp(), t.key))
    broad = [Theme("category", f"category:{k}", k, v)
             for k, v in ranked(by_category(saves), min_size)]
    out: list[Theme] = []
    member_sets: set[frozenset[object]] = set()
    for theme in [*sharp, *broad]:
        ids = frozenset(s.id for s in theme.members)
        if ids in member_sets:
            continue
        member_sets.add(ids)
        out.append(theme)
    return out

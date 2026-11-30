"""Pydantic request/response models for the API surface (frontend/src/api/contract.ts)."""

from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

from .services.saves_view import CATEGORIES, SaveOut
from .services.text import clean_text


def api_error(status: int, code: str, message: str) -> HTTPException:
    """An HTTPException carrying the spec's error body (codes: contract ApiErrorCode)."""
    return HTTPException(status, {"error": {"code": code, "message": message}})


class SaveRequest(BaseModel):
    """Door 1 (Android share sheet) sends the raw shared text."""

    text: str = Field(min_length=1, max_length=4096)
    channel: str = Field(default="app_share", pattern="^(app_share|web|meta_dm)$")

    @field_validator("text")
    @classmethod
    def _clean(cls, v: str) -> str:
        return clean_text(v)


class SaveResponse(BaseModel):
    reel_id: UUID
    deduped: bool
    status: str = "pending"


class CategoryCountOut(BaseModel):
    """GET /saves/categories item — contract `CategoryCount`."""

    category: str
    count: int


class ReelOut(BaseModel):
    id: UUID
    auth_user_id: UUID | None = None
    source_url: str
    shortcode: str | None = None
    shortcode_key: str | None = None
    status: str
    note: str | None = None
    created_at: datetime


class SaveEditRequest(BaseModel):
    """PATCH /saves/{id}: the follow-up "why?" note (PIPELINE.md §3 step 6), and the
    user's own title and category for the card (#50). Send any of them; a field
    left out is unchanged. A blank note or title, or a null category, clears it."""

    note: str | None = Field(default=None, max_length=500)
    title: str | None = Field(default=None, max_length=200)
    category: str | None = None
    # Star a waiting save to have it made into a card first (#56).
    starred: StrictBool | None = None

    @field_validator("note", "title")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        return None if v is None else clean_text(v).strip()

    @field_validator("category")
    @classmethod
    def _known_category(cls, v: str | None) -> str | None:
        if v is not None and v not in CATEGORIES:
            raise ValueError("unknown category")
        return v

    @model_validator(mode="after")
    def _something(self) -> "SaveEditRequest":
        if not self.model_fields_set & {"note", "title", "category", "starred"}:
            raise ValueError("send a note, a title, a category or starred")
        if "starred" in self.model_fields_set and self.starred is None:
            raise ValueError("starred is true or false")
        return self


class DeviceHintRequest(BaseModel):
    """POST /saves/{id}/hint — what the phone read from Instagram's public embed
    page (PIPELINE.md §5 FETCH, §8 trust rule). Bad values are a 422; media URLs
    that are not https on an Instagram/Facebook CDN host are dropped instead
    (app/enrich/device.py)."""

    model_config = ConfigDict(extra="ignore")

    caption: str | None = Field(default=None, max_length=5000)
    creator_handle: str | None = Field(default=None, pattern=r"^[A-Za-z0-9._]{1,30}$")
    thumbnail_url: str | None = Field(default=None, max_length=4096)
    video_url: str | None = Field(default=None, max_length=4096)
    duration_s: float | None = Field(default=None, ge=0, le=3600)
    shortcode: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{1,64}$")


class ConnectedAccount(BaseModel):
    """A sign-in method linked to the account (Supabase Auth identity)."""

    provider: str
    label: str
    status: str


class MeOut(BaseModel):
    """GET /me — the app's `Me` contract (frontend/src/api/contract.ts)."""

    id: UUID
    email: str
    name: str
    handle: str
    avatar_url: str | None = None
    plan: str  # effective: an expired pro reads as "free"
    plan_expires_at: datetime | None = None  # end of the paid period; pro plans only
    saves_this_month: int
    saves_limit: int  # this month's limit on the effective plan (#60): 20 / 500 / 2,000
    resets_on: date
    # Saves kept past the free monthly limit, not cards yet (#56), and how many may wait.
    waiting_count: int = 0
    waiting_limit: int = 100
    total_saves: int
    stacks_count: int
    member_since: date
    connected_accounts: list[ConnectedAccount]


class PlanOut(BaseModel):
    """POST /billing/sync — the plan after syncing with RevenueCat (effective, like /me)."""

    plan: Literal["free", "pro", "max"]
    plan_expires_at: datetime | None = None


class InstagramLinkOut(BaseModel):
    """GET /me/instagram and POST /me/instagram/code — contract `InstagramLink`.
    With the feature off: enabled false and everything else empty."""

    enabled: bool
    handle: str | None = None
    linked: bool = False
    linked_at: datetime | None = None
    code: str | None = None  # only while unexpired
    code_expires_at: datetime | None = None


ReadingFont = Literal["newsreader", "inter", "lora"]
TextSize = Literal[14, 16, 18, 20]
Theme = Literal["light", "dark", "system"]


class PreferencesOut(BaseModel):
    """Contract `Preferences`; defaults = DEFAULT_PREFERENCES."""

    reading_font: ReadingFont = "newsreader"
    text_size: TextSize = 16
    theme: Theme = "light"
    push_digests: bool = True
    offline_reading: bool = True
    auto_stacks: bool = True  # Lately builds stacks from the cards' themes (#58)


class PreferencesPatch(BaseModel):
    """PATCH /me/preferences — any subset; values must be exactly the contract's."""

    model_config = ConfigDict(strict=True, extra="forbid")

    reading_font: ReadingFont | None = None
    text_size: TextSize | None = None
    theme: Theme | None = None
    push_digests: StrictBool | None = None
    offline_reading: StrictBool | None = None
    auto_stacks: StrictBool | None = None

    @model_validator(mode="before")
    @classmethod
    def _no_nulls(cls, data: Any) -> Any:
        if isinstance(data, dict) and any(v is None for v in data.values()):
            raise ValueError("preference values cannot be null")
        return data


class StackCreate(BaseModel):
    name: str = Field(max_length=80)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = clean_text(v).strip()
        if not v:
            raise ValueError("name is required")
        return v


class StackAdd(BaseModel):
    """POST /stacks/{id}/saves: one save (`save_id`) or several at once (`save_ids`, #51)."""

    save_id: UUID | None = None
    save_ids: list[UUID] | None = Field(default=None, min_length=1, max_length=100)

    @model_validator(mode="after")
    def _one_way(self) -> "StackAdd":
        if (self.save_id is None) == (self.save_ids is None):
            raise ValueError("send save_id or save_ids")
        return self

    @property
    def ids(self) -> list[UUID]:
        """The saves to add, in order, without repeats."""
        return list(dict.fromkeys(self.save_ids or [self.save_id]))  # type: ignore[list-item]


class StackOut(BaseModel):
    """Contract `Stack`."""

    id: UUID
    name: str
    category: str | None
    # auto: built and filled by Lately from the cards' themes (#58); manual: made by the user
    kind: Literal["manual", "auto"] = "manual"
    save_count: int
    updated_at: datetime
    cover_urls: list[str]


class StackDetailOut(StackOut):
    """Contract `StackDetail`."""

    saves: list[SaveOut]


class CuratedHero(BaseModel):
    label: str
    title: str
    subtitle: str
    image_url: str | None
    save_ids: list[UUID]
    query: str


class CuratedSection(BaseModel):
    kind: Literal["row", "list"]
    title: str
    subtitle: str | None
    saves: list[SaveOut]


class CuratedFeed(BaseModel):
    """Contract `CuratedFeed`."""

    date_label: str
    hero: CuratedHero
    sections: list[CuratedSection]


class ErrorResponse(BaseModel):
    error: dict[str, str]

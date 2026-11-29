# Lately — Reel Processing Pipeline (canonical architecture)

> **Source of truth:** the architecture diagram supplied by the founder
> (reproduced in §10). This doc is the implementation contract for how thousands
> of shared reels become structured cards. `INFRASTRUCTURE.md` covers platform
> scaling; `BACKEND.md` covers the Python implementation.

---

## 1. Goal

Shared Instagram reel → searchable card, including the user's "why" note.

Stack assumptions: Supabase Postgres (`jobs` table, pgvector, tsvector), FastAPI
API routes, stateless worker process(es).

## 2. Doors

| Door | When | Notes |
|---|---|---|
| **1. Android share sheet** | **build first** | receives URL text only |
| **2. IG DM bot** | built (2026-11-24), off until configured | Creator account + Meta webhook + one-time link code; payloads trusted only after `X-Hub-Signature-256` verification. `backend/app/routers/instagram.py`, migration 0016; switch-on steps in `docs/instagram-dm-setup.md` |
| Clipboard, iOS share ext, Telegram, WhatsApp, bulk import | later | |

**All doors converge on one function:** `saveReel(userId, text, channel)`.

## 3. CATCH (sync, ~100ms, never touches Instagram or AI)

1. Extract URL from text, strip tracking params
2. Shortcode from URL if present (else null — `/share/` shortlinks resolve later)
3. Check quota + rate limit (Postgres count). Past the free plan's monthly limit the
   save is kept as `waiting` (no job, not counted; #56, migration 0020) while the user
   has fewer than 100 waiting; past that it is refused (QUOTA_EXCEEDED). The worker's
   sweep makes waiting saves pending when the month (or a paid plan) allows: starred
   first, then oldest
4. INSERT `reels` row, `status=pending`; `unique(user_id, shortcode)` → double
   share is a no-op
5. Enqueue job `{kind: enrich, reel_id, stage: resolve}`
6. Return ok → UI shows "Saved" + optional "why?" note, sent as a follow-up
   PATCH (skippable)

Offline (app door): queue locally in the app, retry when online.

## 4. QUEUE — Postgres `jobs` table

- Columns: `id, payload, stage, attempts, run_at, locked_at`
- Claim = `UPDATE … FOR UPDATE SKIP LOCKED` (atomic)
- **Plain FIFO + per-user in-flight cap.** Fair round-robin is DEFERRED until
  real load (see §9).

## 5. WORKER — stateless, resumable, progress saved per stage

| Stage | What happens |
|---|---|
| **1 RESOLVE** | URL → shortcode (follow `/share/` redirect). If `reel_content.media_status == 'ready'` → jump straight to FINALIZE (cache hit). |
| **2 FETCH** | Provider chain: (later) on-device data → scraper API by URL → oEmbed / caption-only → give up: `media_status=partial` |
| | Built: this save's device hint (`DeviceHintProvider`, see §8 trust rule) → embed page → yt-dlp → scraper API → give up |
| **3 TRANSCRIBE** | audio only (**costly**). Skip if partial OR caption strong |
| **4 VISION** | 2–3 keyframes → on-screen text (**costly**). Only if no speech AND caption weak |
| **5 STRUCTURE** | ONE LLM call → validated JSON: `title, summary, category, tags, entities, steps, search_text, likely_queries` (5–8 user questions) |
| **6 FINALIZE** | write shared `reel_content` (key = shortcode); batch-mark all `reels` rows with this shortcode `enriched`; per-user embedding = card + user's note; enqueue deliver job (bot reply, if any): built for the IG DM door (#48), a `deliver` job sends "Your card is ready: <title>" once per save (`reels.ready_reply_at`, migration 0019) inside Instagram's 24 h reply window |

### Background jobs besides enrich

- `embed`: the per-user embedding (card + own title + note).
- `deliver`: the "Your card is ready" DM (#48).
- `auto_stacks` (#58, migration 0021): per user, queued 30 s after a card's embedding
  (and once by the sweep for users who had cards before), runs only while no `enrich`,
  `embed`, `deliver` or `export` job is due or running. Themes from the cards
  (`services/grouping.py`, shared with Curated's hero): a place, a tag, then a category
  shared by 3+ cards becomes a stack named after it (at most 12 auto stacks); new matching
  cards are added. No AI call. Renames stick, removed saves and deleted themes stay
  undone (`auto_stack_blocks`), a kept stack stops filling, `preferences.auto_stacks` off
  stops it. Embedding-based grouping (the issue's optional idea) is not built.

## 6. SEARCH

Query → Postgres full-text (tsvector on `search_text`) **+** pgvector similarity
(title + summary + likely_queries + user note) → hybrid rank → filter
category/tags → cards.

Full search design — indexed fields and weights, query pipeline, fuzzy /
Hinglish handling, reranking, thumbnails, golden-set evaluation: `SEARCH.md`.

## 7. Failure handling

- Stage error → retry with backoff `run_at = now() + 2^attempts minutes`, max 3
- After 3 → move to `jobs_dead` (+ `last_error`); admin re-drive
  (`GET /admin/jobs/dead`, `POST /admin/jobs/dead/{id}/redrive`, `X-Admin-Key`)
- A save that ends `partial` carries `reels.fail_reason` (`fetch_blocked`,
  `unavailable`, `ai_unavailable`, `timed_out`; migration 0014) so the app can say
  why; the API clears it whenever it re-enqueues the save
- Cron every 1 min: `locked_at < now() - 10min` → unlock, resume from stage
- Every stage has a deadline (`WORKER_STAGE_TIMEOUT_SECONDS`, 240 s) and every
  database call a timeout (`DB_COMMAND_TIMEOUT_SECONDS`, 30 s); an overrun is a
  stage error (back-off), and the heartbeat stops renewing the lease past it
- A provider whose rate budget is spent is skipped; a save waits for budget at
  most `WORKER_BUDGET_WAIT_MAX_MINUTES` (30) and then ends `partial`
- Stopping the worker (SIGTERM, Ctrl+C / Ctrl+Break) stops claiming, gives running
  stages `WORKER_SHUTDOWN_GRACE_SECONDS` (20), then hands its jobs back unlocked
  with the interrupted attempt refunded; `scripts/dev.py` stops its children the
  same way before killing them
- The sweep also re-queues `embed` jobs for enriched saves left without an
  embedding (at most 50 per sweep, 1 h after a dead embed job)
- **Fetch fail ≠ card fail:** card becomes `partial` (caption-only), UI asks
  for a note, retry button re-enqueues from FETCH
- User never loses a save (catch is independent of enrich)

## 8. Data model

- **`reel_content`** (shared, PK `shortcode`): `source_url, caption, transcript,
  title, summary, steps, category, tags, entities, search_text, likely_queries,
  thumbnail_path, media_status(pending|partial|ready|failed), parser_version,
  fetched_at`
- **`reels`** (per user): `id, user_id, shortcode_key → reel_content, channel,
  note, embedding, status(pending|enriched|partial|waiting), created_at`, `starred`
  and `caption_hint` for a waiting save (0020), plus the user's
  own `title_override` / `category_override` for the card (migration 0018, #50:
  every read uses coalesce(override, card); the shared card is never changed)
- **`jobs` / `jobs_dead`**: as above + `stage` column
- **`metrics`**: `door, stage, duration_ms, outcome, cost`

### Trust rule
Do **not** write client-supplied caption/transcript into shared `reel_content`
unless validated; prefer server-fetched data. Meta webhook payloads are trusted
only after `X-Hub-Signature-256` verification.

**Device hints** (FETCH provider 0, migration 0009). After a save the app reads
`instagram.com/p/{sc}/embed/captioned/` from the phone (residential IP; the cloud
worker's IP is often blocked) and sends `POST /saves/{id}/hint`
`{caption, creator_handle, thumbnail_url, video_url, duration_s, shortcode}`:
- Owner only (404 otherwise), 202. Caption ≤ 5000 chars, handle
  `^[A-Za-z0-9._]{1,30}$`, duration 0..3600 (else 422); media URLs must be https
  on `*.cdninstagram.com` / `*.fbcdn.net` (default port, no credentials) or they
  are dropped. Stored on that user's save only (`reels.device_hint`); the API
  writes nothing shared. The worker re-validates it when it reads it.
- FETCH tries the save's own hint first, then the server chain. It skips the hint
  when the shared row already holds server-fetched data, and the upsert refuses
  to let device data replace server data. Content from a hint is written with
  `fetch_source = 'device'` and `device_user_id` = the supplying user.
- The thumbnail from a hint is kept only after the server downloads a real image
  from that CDN URL itself (no redirects); otherwise it is dropped.
- RESOLVE's cache hit reuses a `device` card only for the supplying user's saves.
  Anyone else's save runs FETCH: their own hint, or the server chain (a successful
  server fetch overwrites the device data and clears `device_user_id`).
- FINALIZE marks a save `enriched` only if the card is ready and trusted for that
  save's user (server-fetched, or device-sourced by that same user); otherwise
  `partial`, which the user can retry.
- A hint that arrives after FETCH: a `partial` save is re-enqueued from FETCH
  (by the hint API when no job is queued, or by FINALIZE when the hint is newer
  than the one its FETCH saw).
- `reel_content` is shared per shortcode, so a device card written for user B is
  stored where another saver's save points. Every read path (`services/saves_view.py`
  `TRUSTED_CARD`, search, curated, stacks, export) hides such a card from anyone but
  the user who supplied it, so the other saver sees no card until a server fetch
  replaces it; their save is marked `partial` (retryable), not `enriched`. A server
  fetch that replaces a device row overwrites its caption, handle and thumbnail and
  clears the transcript.

## 9. Deferred until real load

Fair round-robin claim, Redis rate limit, circuit breaker, pgmq, Supabase
Realtime, worker autoscaling.

## 10. Success criteria

- share → card < 30s
- vague query finds the reel (golden set of ~30)
- partial cards recoverable
- track: time-to-card, partial rate, cost/card

---

## 11. Build parts

- **Part 1 (this repo, `backend/`):** CATCH route + jobs queue + migration
  0003 (`reel_content`, `reels` rework, `jobs`/`jobs_dead`/`metrics`, RLS,
  `save_reel()`/`claim_job()` RPCs) + worker skeleton with RESOLVE stage.
- **Part 2:** FETCH + TRANSCRIBE + STRUCTURE stages (provider chain, Groq,
  Gemini, pydantic validation, golden-set tests).
- **Part 3:** VISION stage + hybrid search (pgvector) + deliver jobs.
- **Part 4:** Door 2 (IG DM bot via Meta webhook), more doors.

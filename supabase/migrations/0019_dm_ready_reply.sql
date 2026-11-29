-- 0019 — "Your card is ready" DM (#48, PIPELINE.md §5 FINALIZE "enqueue deliver job").
--
-- A save that came in by Instagram DM gets a second reply once its card is ready.
-- FINALIZE queues a `deliver` job for it; the worker's deliver stage sets
-- ready_reply_at before it sends, so the reply goes out at most once per save
-- even if FINALIZE runs again (a retry, a crash between marking and finishing).
-- NULL: no ready reply sent (yet).

alter table public.reels
  add column if not exists ready_reply_at timestamptz;

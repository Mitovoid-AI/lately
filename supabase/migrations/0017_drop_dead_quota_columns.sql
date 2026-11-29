-- 0017 — Drop the two profile columns nothing uses.
--
-- profiles.saves_this_month and profiles.quota_reset_at date from the first schema
-- (0001, 0003). Nothing has written them since the monthly quota started counting
-- rows instead: save_reel() counts this month's reels, the enforce_save_quota
-- trigger counts this month's save_events, and GET /me reports the save_events
-- count as saves_this_month. Left in place they read 0 / NULL for every user, which
-- looked in the dashboard as if nobody had saved anything. No function, view or
-- policy refers to them. The per-user limit stays in profiles.saves_free_limit.

alter table public.profiles
  drop column if exists saves_this_month,
  drop column if exists quota_reset_at;

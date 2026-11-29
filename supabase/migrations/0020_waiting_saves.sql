-- 0020 — Waiting saves (#56): past the free plan's monthly limit a reel is kept, not lost.
--
-- 1. reels.status 'waiting': the link (and the caption the door had) is stored and nothing
--    runs: no enrich job, so no fetch, AI or embedding cost; not counted toward the monthly
--    limit; not a card (no search embedding).
-- 2. reels.starred: the user's "do this one first" for a waiting save. reels.caption_hint:
--    the caption the door delivered (the Instagram DM payload's title), so a waiting save is
--    recognisable and findable by plain text. Untrusted: shown and searched for its own user
--    only, never copied into the shared card (PIPELINE.md §8 trust rule).
-- 3. save_reel() counts this month's saves from save_events, as the quota trigger does
--    (deleting a save never refunds one). Over the limit it keeps the save as `waiting` while
--    the user has fewer than 100 waiting; past that it still raises QUOTA_EXCEEDED, which now
--    means the waiting list is full. It also returns the save's status, and takes the door's
--    caption. The return type changed, so the function is dropped and created again (and
--    locked down again: 0010's revoke does not survive a drop).
-- 4. enforce_save_quota() lets a waiting row through without checking or counting it.
-- 5. promote_waiting_saves(user) turns waiting saves into pending ones, starred first, then
--    oldest first, as many as this month's limit has room for (all of them on a paid plan):
--    each is counted in save_events and gets its enrich job. promote_all_waiting() does that
--    for every user with waiting saves; the worker's sweep calls it every minute, so the 1st
--    of the month, and an upgrade to Pro, both take effect within a minute.
--
-- Additive for existing rows: no row is waiting until a save is past the limit.

alter table public.reels drop constraint if exists reels_status_check;
alter table public.reels
  add constraint reels_status_check
    check (status in ('pending', 'enriched', 'partial', 'waiting'));

alter table public.reels
  add column if not exists starred boolean not null default false;

alter table public.reels
  add column if not exists caption_hint text
    check (caption_hint is null or char_length(caption_hint) <= 2200);

create index if not exists reels_waiting_idx
  on public.reels (auth_user_id, starred desc, created_at)
  where status = 'waiting';

-- --------------------------------------------------------------------- save_reel --
drop function if exists public.save_reel(uuid, text, text, text, int);

create or replace function public.save_reel(
  p_user_id uuid,
  p_text text,
  p_channel text default 'app_share',
  p_source_url text default null,   -- pre-extracted URL; null → derive from text
  p_rate_per_hour int default 30,
  p_caption text default null       -- the caption the door had (Instagram DM), if any
)
returns table (reel_id uuid, deduped boolean, status text)
language plpgsql
as $$
declare
  v_url text;
  v_shortcode text;
  v_id uuid;
  v_status text;
  v_quota int;
  v_waiting boolean := false;
  -- How many waiting saves a user may have (the app and the DM reply say "full" past it).
  v_waiting_cap constant int := 100;
  -- Keep in step with SAVEABLE_URL in backend/app/urls.py (same pattern text).
  v_saveable constant text :=
    '^https?://(?:www\.)?instagram\.com/'
    '(?:(?:reel|reels|p|tv|(?!share/)[A-Za-z0-9._]{1,30}/(?:reel|p|tv))'
    '/(?!audio(?:[^A-Za-z0-9_-]|$))([A-Za-z0-9_-]+)'
    '|share/[A-Za-z0-9_-]+)';
begin
  -- 1. URL extraction + tracking-param strip is done in the API (Python),
  --    but the RPC re-validates the invariant: a reel, post or share link.
  v_url := coalesce(p_source_url, p_text);
  if v_url is null or v_url !~* v_saveable then
    raise exception 'BAD_URL';
  end if;

  -- 2. shortcode if the URL carries one (null for /share/ links; RESOLVE fills it)
  v_shortcode := (regexp_match(v_url, v_saveable, 'i'))[1];

  -- 3. one save at a time per user: the profile row lock serialises this user's
  --    concurrent calls, so the duplicate check below sees the other's insert
  insert into public.profiles (id) values (p_user_id) on conflict (id) do nothing;
  perform 1 from public.profiles p where p.id = p_user_id for update;

  -- 4. dedup: second share of the same reel returns the existing save (and its status)
  if v_shortcode is not null then
    select r.id, r.status into v_id, v_status from public.reels r
    where r.auth_user_id = p_user_id and r.shortcode_key = v_shortcode;
    if v_id is not null then
      return query select v_id, true, v_status;
      return;
    end if;
  end if;

  -- 5. quota: saves counted this calendar month (save_events, like the trigger), unless the
  --    user holds a paid plan. Over it, the save waits; with the waiting list full, refuse.
  select case when not public.has_paid_plan(p.plan, p.plan_expires_at)
              then p.saves_free_limit end into v_quota
  from public.profiles p where p.id = p_user_id;
  if v_quota is not null and (
       select count(*) from public.save_events e
       where e.auth_user_id = p_user_id
         and e.created_at >= date_trunc('month', now())) >= v_quota then
    if (select count(*) from public.reels r
        where r.auth_user_id = p_user_id and r.status = 'waiting') >= v_waiting_cap then
      raise exception 'QUOTA_EXCEEDED';
    end if;
    v_waiting := true;
  end if;

  -- 6. rate: saves made in the last hour (append-only log: deletes don't refund)
  if (select count(*) from public.save_events e
      where e.auth_user_id = p_user_id
        and e.created_at >= now() - interval '1 hour') >= p_rate_per_hour then
    raise exception 'RATE_LIMITED';
  end if;

  -- 7. insert the save: pending with its enrich job (stage: resolve), or waiting with none
  v_status := case when v_waiting then 'waiting' else 'pending' end;
  insert into public.reels
    (auth_user_id, user_id, source_url, shortcode, shortcode_key, status, source_channel,
     caption_hint)
  values
    (p_user_id, p_user_id, v_url, v_shortcode, v_shortcode, v_status,
     case p_channel
       when 'app_share' then 'app'
       when 'meta_dm'   then 'telegram'   -- legacy check tolerates channel
       else 'web'
     end,
     left(nullif(btrim(p_caption), ''), 2200))
  on conflict (auth_user_id, shortcode_key) where shortcode_key is not null do nothing
  returning id into v_id;

  if v_id is null then           -- lost a race to a concurrent duplicate
    select r.id, r.status into v_id, v_status from public.reels r
    where r.auth_user_id = p_user_id and r.shortcode_key = v_shortcode;
    return query select v_id, true, v_status;
    return;
  end if;

  if not v_waiting then
    insert into public.jobs (kind, payload, stage)
    values ('enrich', jsonb_build_object('reel_id', v_id, 'user_id', p_user_id), 'resolve');
  end if;

  return query select v_id, false, v_status;
end;
$$;

-- Same lockdown as every function in public (0010): the service role only.
revoke execute on function public.save_reel(uuid, text, text, text, int, text)
  from public, anon, authenticated;

-- ------------------------------------------------------------ enforce_save_quota --
-- Body as in 0013, plus: a waiting save is neither checked nor counted (it costs nothing
-- until promote_waiting_saves() counts it).
create or replace function public.enforce_save_quota()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_quota int;
begin
  if new.auth_user_id is null or new.status = 'waiting' then
    return new;
  end if;
  select case when not public.has_paid_plan(p.plan, p.plan_expires_at)
              then p.saves_free_limit end into v_quota
  from public.profiles p where p.id = new.auth_user_id;
  if v_quota is not null and (
       select count(*) from public.save_events e
       where e.auth_user_id = new.auth_user_id
         and e.created_at >= date_trunc('month', now())) >= v_quota then
    raise exception 'QUOTA_EXCEEDED';
  end if;
  insert into public.save_events (auth_user_id) values (new.auth_user_id);
  return new;
end;
$$;

-- --------------------------------------------------------- promote_waiting_saves --
create or replace function public.promote_waiting_saves(p_user_id uuid)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_quota int;
  v_room int;            -- null: no limit (paid plan)
  v_n int := 0;
  r record;
begin
  -- The same per-user lock save_reel() takes, so a save and a promotion never overlap.
  perform 1 from public.profiles p where p.id = p_user_id for update;
  if not found then
    return 0;
  end if;
  select case when not public.has_paid_plan(p.plan, p.plan_expires_at)
              then p.saves_free_limit end into v_quota
  from public.profiles p where p.id = p_user_id;
  if v_quota is not null then
    v_room := greatest(v_quota - (
      select count(*) from public.save_events e
      where e.auth_user_id = p_user_id
        and e.created_at >= date_trunc('month', now()))::int, 0);
    if v_room = 0 then
      return 0;
    end if;
  end if;
  for r in
    select w.id from public.reels w
    where w.auth_user_id = p_user_id and w.status = 'waiting'
    order by w.starred desc, w.created_at, w.id
    limit v_room
    for update
  loop
    update public.reels set status = 'pending' where id = r.id;
    insert into public.save_events (auth_user_id) values (p_user_id);
    insert into public.jobs (kind, payload, stage)
    values ('enrich', jsonb_build_object('reel_id', r.id, 'user_id', p_user_id), 'resolve');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

create or replace function public.promote_all_waiting()
returns int
language plpgsql
set search_path = ''
as $$
declare
  v_user uuid;
  v_total int := 0;
begin
  for v_user in
    select distinct w.auth_user_id from public.reels w
    where w.status = 'waiting' and w.auth_user_id is not null
  loop
    v_total := v_total + public.promote_waiting_saves(v_user);
  end loop;
  return v_total;
end;
$$;

revoke execute on function public.promote_waiting_saves(uuid) from public, anon, authenticated;
revoke execute on function public.promote_all_waiting() from public, anon, authenticated;

-- 0023 — Plans with real monthly caps (#60): Free 20, Pro 500, Pro Max 2,000 saves a month.
--
-- Until now a paid plan had no cap ("unlimited"), and there was a one-time `lifetime` plan.
-- Both are gone: every save costs an AI call, so every plan has a limit, and past it a save
-- waits (0020) instead of being lost.
--
-- 1. profiles.plan is 'free', 'pro' or 'max' (Pro Max, sold later with Ask Lately, #59).
--    A `lifetime` row becomes 'pro' (none existed when this was written).
-- 2. has_paid_plan(): 'pro' or 'max', with the day of slack after expiry (as in 0013).
-- 3. monthly_save_limit(plan, expires, free limit): the one place the limits live. Free, or a
--    paid plan that has expired → profiles.saves_free_limit (20, raisable per user); pro → 500;
--    max → 2,000.
-- 4. save_reel(), enforce_save_quota() and promote_waiting_saves(): bodies as in 0020, with
--    the limit read from monthly_save_limit() (so it is never "none" any more). Same
--    signatures, so `create or replace` keeps their grants (0010, 0020).

update public.profiles set plan = 'pro' where plan = 'lifetime';

alter table public.profiles drop constraint if exists profiles_plan_check;
alter table public.profiles
  add constraint profiles_plan_check check (plan in ('free', 'pro', 'max'));

create or replace function public.has_paid_plan(p_plan text, p_expires timestamptz)
returns boolean
language sql
stable
as $$
  select coalesce(
    p_plan in ('pro', 'max') and (p_expires is null or p_expires > now() - interval '1 day'),
    false);
$$;

create or replace function public.monthly_save_limit(p_plan text, p_expires timestamptz,
                                                     p_free_limit int)
returns int
language sql
stable
set search_path = ''
as $$
  select case
    when not public.has_paid_plan(p_plan, p_expires) then p_free_limit
    when p_plan = 'max' then 2000
    else 500
  end;
$$;

-- Same lockdown as every function in public (0010): the service role only.
revoke execute on function public.monthly_save_limit(text, timestamptz, int)
  from public, anon, authenticated;

-- --------------------------------------------------------------------- save_reel --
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

  -- 5. quota: saves counted this calendar month (save_events, like the trigger) against the
  --    plan's limit (monthly_save_limit). Over it, the save waits; with the waiting list
  --    full, refuse.
  select public.monthly_save_limit(p.plan, p.plan_expires_at, p.saves_free_limit) into v_quota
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

-- ------------------------------------------------------------ enforce_save_quota --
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
  select public.monthly_save_limit(p.plan, p.plan_expires_at, p.saves_free_limit) into v_quota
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
  v_room int;
  v_n int := 0;
  r record;
begin
  -- The same per-user lock save_reel() takes, so a save and a promotion never overlap.
  perform 1 from public.profiles p where p.id = p_user_id for update;
  if not found then
    return 0;
  end if;
  select public.monthly_save_limit(p.plan, p.plan_expires_at, p.saves_free_limit) into v_quota
  from public.profiles p where p.id = p_user_id;
  v_room := greatest(v_quota - (
    select count(*) from public.save_events e
    where e.auth_user_id = p_user_id
      and e.created_at >= date_trunc('month', now()))::int, 0);
  if v_room = 0 then
    return 0;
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

-- 0021 — Auto stacks (#58): stacks Lately builds from what the AI already put on the cards.
--
-- 1. stacks.kind 'manual' | 'auto', and stacks.auto_key: the theme an auto stack stands for
--    ("tag:goa", "place:goa", "category:Food & Places"). The worker's auto_stacks job creates
--    one auto stack per theme shared by 3+ of a user's cards (at most 12 auto stacks) and adds
--    new matching cards to it. It never renames a stack, so a rename sticks. "Keep" turns an
--    auto stack into a manual one (kind 'manual') that stops filling; its auto_key stays, so
--    the same theme is not created again. One stack per theme per user.
-- 2. auto_stack_blocks: what the user undid. (key, reel) = a save they removed from that
--    theme's stack, never added back; (key, null) = a theme whose stack they deleted, never
--    created again.
-- 3. preferences.auto_stacks: the setting; off stops new auto stacks and filling.
-- 4. profiles.auto_stacks_at: when the job last ran for the user (the sweep starts the first
--    run for users who have cards already).

alter table public.stacks
  add column if not exists kind text not null default 'manual'
    check (kind in ('manual', 'auto'));

alter table public.stacks
  add column if not exists auto_key text
    check (auto_key is null or char_length(auto_key) between 1 and 200);

create unique index if not exists stacks_auto_key_idx
  on public.stacks (auth_user_id, auto_key) where auto_key is not null;

create table if not exists public.auto_stack_blocks (
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  auto_key     text not null,
  reel_id      uuid references public.reels(id) on delete cascade,
  created_at   timestamptz not null default now()
);
-- One row per (user, theme, save), and one per (user, theme) for a deleted theme.
create unique index if not exists auto_stack_blocks_uniq
  on public.auto_stack_blocks (auth_user_id, auto_key,
                               coalesce(reel_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.auto_stack_blocks enable row level security;
revoke all on public.auto_stack_blocks from anon, authenticated;

alter table public.preferences
  add column if not exists auto_stacks boolean not null default true;

alter table public.profiles
  add column if not exists auto_stacks_at timestamptz;

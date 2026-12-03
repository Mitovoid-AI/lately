# Lately: summary of the feature round, new plans and roadmap chat (2026-11-29 to 2026-12-03)

A compact replacement for the 2.6 MB chat export, to continue the work in another Claude account. Every code
reference links to the repo on GitHub. To resume: in a clone of the repo run `git pull` (once pushed, this file
is `handoff/Lately-Chat-Summary.md`), start Claude Code there and say "Read handoff/Lately-Chat-Summary.md and
continue from Open tasks". Without the repo copy, attach this file instead.

- Repo: https://github.com/Mitovoid-AI/lately (public, branch `main`, 181 commits, head `8eb75e1`)
- Live: website https://latelysave.vercel.app; newest test APK [apk-29](https://github.com/Mitovoid-AI/lately/releases/tag/apk-29) (54 MB, built from `8eb75e1`)
- Full reference: [BACKEND.md](https://github.com/Mitovoid-AI/lately/blob/main/BACKEND.md), [SEARCH.md](https://github.com/Mitovoid-AI/lately/blob/main/SEARCH.md), [docs/billing-setup.md](https://github.com/Mitovoid-AI/lately/blob/main/docs/billing-setup.md)

## 1. The goal

Lately turns the Instagram reels you save into cards you can search by typing what you remember. The chat
started as "build the open issues one by one, then release a test APK" (#50, #52, #51, #48, #56, #58, #57,
#54). It then grew into: fixing posts shared by DM, opening agent access to Pro users on the website, deciding
real pricing with monthly limits (#60, shipped live), and raising roadmap issues (#59, #62–#65).

Stack: Expo SDK 57 / React Native app in `frontend/` (Expo Router, NativeWind, a demo API for offline use),
FastAPI API and worker in `backend/` (one container on Render's free plan, deploys from `main`), Supabase
Postgres (`supabase/migrations/`, live database at **0023**), Google Play billing through RevenueCat, the
public website generated into `docs/site/` and served by Vercel.

## 2. Timeline (each commit links to its diff)

| Commit | What it did |
|---|---|
| [`5caa191`](https://github.com/Mitovoid-AI/lately/commit/5caa191) | #50: the user can correct a card's title and category (0018); search and stacks use the correction |
| [`daa8aa3`](https://github.com/Mitovoid-AI/lately/commit/daa8aa3) | #52 (code part): sign-in says the email couldn't be sent instead of blaming the connection |
| [`3305949`](https://github.com/Mitovoid-AI/lately/commit/3305949) | #51: add several saves to a stack from inside it; check marks in Add to stack |
| [`42ca4c9`](https://github.com/Mitovoid-AI/lately/commit/42ca4c9) | #48: `reels.ready_reply_at` for the "card is ready" DM (0019) |
| [`66e415f`](https://github.com/Mitovoid-AI/lately/commit/66e415f) | #48: the bot replies "Your card is ready: <title>" once the DM save's card is made |
| [`5e1f666`](https://github.com/Mitovoid-AI/lately/commit/5e1f666) | #56: saves past the monthly limit are kept as waiting saves instead of refused (0020) |
| [`15eb48b`](https://github.com/Mitovoid-AI/lately/commit/15eb48b) | #56: tests for waiting saves and the function lockdown list |
| [`8edb211`](https://github.com/Mitovoid-AI/lately/commit/8edb211) | #56: the worker's sweep turns waiting saves into cards when the month allows |
| [`53eae02`](https://github.com/Mitovoid-AI/lately/commit/53eae02) | #56: app side: Home banner, Waiting list, star to go first, save-sheet wording, a reminder on the 1st |
| [`8c93e6b`](https://github.com/Mitovoid-AI/lately/commit/8c93e6b) | #58: auto stacks built from the cards' themes (0021) |
| [`bab1b81`](https://github.com/Mitovoid-AI/lately/commit/bab1b81) | #58: tests (end-to-end job list, the 12-stack cap) |
| [`ebc996e`](https://github.com/Mitovoid-AI/lately/commit/ebc996e) | #58: Auto badge, Keep, an on/off setting; a first run for existing users |
| [`d35ad05`](https://github.com/Mitovoid-AI/lately/commit/d35ad05) | Test fix: the embed-requeue sweep test counts embed jobs only |
| [`97b7e69`](https://github.com/Mitovoid-AI/lately/commit/97b7e69) | #57: Watch tab: your saves full screen in Instagram's own player |
| [`70d51b9`](https://github.com/Mitovoid-AI/lately/commit/70d51b9) | #54: Pro read-only API keys, a `/v1` API and an MCP server for agents (0022) |
| [`9a59bca`](https://github.com/Mitovoid-AI/lately/commit/9a59bca) | #54: API keys screen (create once, copy, revoke); test APK **apk-26** released from here |
| [`9613b7c`](https://github.com/Mitovoid-AI/lately/commit/9613b7c) | Website: the agents section says agent access is live in Lately Pro, with set-up steps |
| [`c44bbc3`](https://github.com/Mitovoid-AI/lately/commit/c44bbc3) | DM fix: a post shared to the bot is saved by decoding Instagram's media id into its link |
| [`32bb2f2`](https://github.com/Mitovoid-AI/lately/commit/32bb2f2) | #60: plans with real monthly limits (Free 20, Pro 500, Pro Max 2,000), no lifetime (0023); app, website, Terms, docs |
| [`bb18672`](https://github.com/Mitovoid-AI/lately/commit/bb18672) | #60 test fix: filler saves stamped two hours ago, so they don't trip the hourly rate limit |
| [`8eb75e1`](https://github.com/Mitovoid-AI/lately/commit/8eb75e1) | Last old-price and lifetime wording in tests and design notes; deployed the backend and released **apk-29** |

Releases: [apk-26](https://github.com/Mitovoid-AI/lately/releases/tag/apk-26) (after #54), [apk-29](https://github.com/Mitovoid-AI/lately/releases/tag/apk-29) (after #60).

## 3. What was built, by area

### Cards and stacks

- **Correct a card (#50):** title and category overrides in [0018_card_overrides.sql](https://github.com/Mitovoid-AI/lately/blob/main/supabase/migrations/0018_card_overrides.sql); served by [routers/saves.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/routers/saves.py) and [services/saves_view.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/services/saves_view.py); search uses the user's title too ([search/retrieve.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/search/retrieve.py)).
- **Add several saves to a stack (#51):** [AddSavesSheet.tsx](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/components/AddSavesSheet.tsx), backed by [routers/stacks.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/routers/stacks.py).
- **Auto stacks (#58):** grouping by the themes the AI already found, in [services/grouping.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/services/grouping.py) and the worker's [stages.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/worker/stages.py) (schema [0021_auto_stacks.sql](https://github.com/Mitovoid-AI/lately/blob/main/supabase/migrations/0021_auto_stacks.sql)); at most 12 per user; [AutoBadge.tsx](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/components/AutoBadge.tsx) in the app, with Keep and an off switch in Account. The first live run built 23 auto stacks.
- **Watch tab (#57):** [WatchScreen.tsx](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/screens/WatchScreen.tsx) and [WatchItem.tsx](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/components/watch/WatchItem.tsx): your saves, full screen, in Instagram's own embed player (new dependency `react-native-webview`).

### Saving and limits

- **Waiting saves (#56):** past the month's limit a save is kept (status `waiting`, no card yet) instead of lost; the waiting list holds 100. Schema [0020_waiting_saves.sql](https://github.com/Mitovoid-AI/lately/blob/main/supabase/migrations/0020_waiting_saves.sql); the worker's sweep turns them into cards when the month allows ([worker/loop.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/worker/loop.py)); app: [WaitingScreen.tsx](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/screens/WaitingScreen.tsx), wording in [lib/waiting.ts](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/lib/waiting.ts), a phone-scheduled reminder on the 1st in [lib/waitingReminder.ts](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/lib/waitingReminder.ts) (new dependency `expo-notifications`; no push server).
- **Plans with monthly limits (#60):** [0023_plan_limits.sql](https://github.com/Mitovoid-AI/lately/blob/main/supabase/migrations/0023_plan_limits.sql) adds `monthly_save_limit(plan, expires, free_limit)`, the one place the limits live (20 free, 500 `pro`, 2,000 `max`; an expired paid plan falls back to the free limit). `save_reel()`, the insert trigger and `promote_waiting_saves()` read it, so paid plans get waiting saves too and upgrading promotes waiting saves up to the new limit. `profiles.plan` is now `free`, `pro` or `max`.
  - Backend: `/me` returns the plan's real `saves_limit` ([routers/me.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/routers/me.py)); billing never changes a `max` grant ([services/billing.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/services/billing.py)).
  - App: Pro screen "Save 500 reels a month" ([PaywallScreen.tsx](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/screens/PaywallScreen.tsx)); Account shows the month's usage on every plan ([PlanSection.tsx](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/components/settings/PlanSection.tsx)); stand-in prices and the limits in [billing/plans.ts](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/billing/plans.ts); paid users are never offered Pro in waiting-save wording.
  - Website: three plan cards with US and Indian prices ([build-public-site.js](https://github.com/Mitovoid-AI/lately/blob/main/frontend/scripts/build-public-site.js)); Terms say 20 free / 500 Pro ([legal/terms.md](https://github.com/Mitovoid-AI/lately/blob/main/frontend/legal/terms.md)).

### Instagram DM bot

- **"Card is ready" reply (#48):** a second DM once the card is made, only within 23 hours of the save (Instagram's reply window); schema [0019_dm_ready_reply.sql](https://github.com/Mitovoid-AI/lately/blob/main/supabase/migrations/0019_dm_ready_reply.sql), deliver stage in [worker/stages.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/worker/stages.py).
- **Shared posts (c44bbc3):** a shared post arrives with only a media id, and Meta refuses to look up other accounts' posts (code 100, subcode 33). [services/instagram.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/services/instagram.py) `shortcode_from_media_id()` decodes Instagram's own 19-digit id into the `/p/<code>/` link (base 64, alphabet `A-Za-z0-9-_`). A 17-digit Graph id can't be decoded and still falls back to asking for the link. **Not yet proven with a real post.**
- **Plan-aware replies (#60):** past the limit on a paid plan the reply names the plan's limit and offers nothing; the waiting-list-full reply no longer says "unlimited". All replies are listed in [docs/instagram-dm-setup.md](https://github.com/Mitovoid-AI/lately/blob/main/docs/instagram-dm-setup.md).

### Agents (#54)

- Pro users create read-only API keys (no expiry, at most 5 active, shown once): [services/api_keys.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/services/api_keys.py), [routers/developer.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/routers/developer.py), schema [0022_api_keys.sql](https://github.com/Mitovoid-AI/lately/blob/main/supabase/migrations/0022_api_keys.sql); app screen [ApiKeysScreen.tsx](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/screens/ApiKeysScreen.tsx) (Account and settings → Developer → API keys).
- With a key, an agent uses the `/v1` API ([routers/public_api.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/routers/public_api.py)) or the MCP server ([routers/mcp.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/routers/mcp.py)): search saves, read a save, list stacks. The website's agents section explains the set-up.

### Sign-in (#52, code part)

- When Supabase can't send the sign-in email, the app says so instead of blaming the connection ([auth/messages.ts](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/auth/messages.ts)). The cause (Gmail SMTP in the Supabase dashboard) is the founder's to fix, so #52 stays open.

## 4. Decisions the user made

- **Plans (#60):** Free 20 saves a month, Pro 500, Pro Max 2,000. No plan is unlimited and there is no lifetime plan, because every save costs AI calls.
- **Prices:** Pro $4.99/month or $39.99/year (₹149 / ₹999 in India, cheaper on purpose); Pro Max $9.99 / $79.99 (₹399 / ₹2,999). Indian prices are set by hand in Play Console, or Play converts the US price far higher.
- **Pro Max is sold later, together with Ask Lately (#59)**; until then `plan = 'max'` is only granted by hand, and billing never changes it. The website already shows all three plans, Pro Max marked "Coming with Ask Lately".
- **Ask Lately (#59) is Pro only**, with every idea from the discussion in the issue (search like the search bar, plans built from saved reels, answers about the app and settings).
- **The DM post fix shipped together with #60** ("both").
- **#54 defaults:** keys never expire, at most 5 active, answers in text plus a public thumbnail URL.
- **Test APKs are released only when the user wants one** (`[release]` in the last commit message of a push that touches `frontend/`).
- **Roadmap issues were raised to decide later**, not built: #62, #63, #64, #65.

## 5. How to deploy (the order that worked)

1. Render deploys `backend/` on every push to `main`, before CI finishes. For code that needs a new
   migration, put `[skip render]` in each commit message of that push.
2. Wait for backend CI (about 7 minutes). Runner flakes (Supabase CLI "rate limit exceeded", "port 54322 already
   in use") need `gh run rerun <id> --failed`, not code changes.
3. Apply the migration to the live database in one transaction from `backend/.env`'s `DATABASE_URL` (never
   print it), then check it read-only. Ask the user before any live database write.
4. Deploy with a push that touches `backend/` without `[skip render]` (there is no deploy hook). If the same push
   touches `frontend/` and its last commit says `[release]`, it also publishes the next `apk-<run>`
   ([android-apk.yml](https://github.com/Mitovoid-AI/lately/blob/main/.github/workflows/android-apk.yml)).
5. The website rebuilds with `LATELY_SUPPORT_EMAIL=<support email> node scripts/build-public-site.js` from
   `frontend/` (leave the deletion days and release tag unset to match the committed copy); Vercel serves `docs/site/`.

## 6. Roadmap issues raised (open, nothing built)

- [#59](https://github.com/Mitovoid-AI/lately/issues/59) **Ask Lately:** an in-app AI for Pro that searches, plans and answers from your saves; placement, model and usage cap still open.
- [#60](https://github.com/Mitovoid-AI/lately/issues/60) **Plans:** the "now" part is shipped; left open for the India prices in Play and Pro Max.
- [#62](https://github.com/Mitovoid-AI/lately/issues/62) **Background APK update:** Update now closes the dialog, the download runs while you use the app, Install pops up when it's done ([UpdatePrompt.tsx](https://github.com/Mitovoid-AI/lately/blob/main/frontend/src/updates/UpdatePrompt.tsx) is the full-screen dialog today).
- [#63](https://github.com/Mitovoid-AI/lately/issues/63) **Measure before any Rust rewrite:** time per save step, memory, CPU and cold start on Python first (building on `public.metrics` and [admin.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/routers/admin.py)); switch piece by piece only if numbers say so, with a published Python-vs-Rust scorecard. Expected: most time is spent waiting on Instagram and AI services, and yt-dlp has no Rust equivalent.
- [#64](https://github.com/Mitovoid-AI/lately/issues/64) **Public search scores:** build a real golden set first ([data/golden-set.csv](https://github.com/Mitovoid-AI/lately/blob/main/data/golden-set.csv) has only example rows), score it with [search/eval.py](https://github.com/Mitovoid-AI/lately/blob/main/backend/app/search/eval.py), publish hit rate, recall@1, MRR, speed and no-results rate on the website.
- [#65](https://github.com/Mitovoid-AI/lately/issues/65) **Import saved reels:** from Instagram's "Download your information" export (Saved only, JSON), read on the phone so only links are sent; four cost options, 1 + 2 suggested (an Imported list drained by the monthly limit, plus a welcome batch).

## 7. Open tasks (not started)

1. **India prices in Play Console:** set ₹149 (monthly) and ₹999 (yearly) by hand. Only the user can ([docs/billing-setup.md](https://github.com/Mitovoid-AI/lately/blob/main/docs/billing-setup.md) Part 4).
2. **Prove the DM post fix:** share someone else's photo post to the bot. If it saves, it works. If the bot asks for the link, Render's log line "instagram shared post: media id of N digits" shows 17 digits (Meta's Graph id, which can't be decoded).
3. **#52:** set up Gmail SMTP for Supabase sign-in emails (the user's dashboard work).
4. **Decide the open questions** in #62, #63, #64 and #65 before building any of them.
5. **Phones still on apk-26** show "Unlimited saves" until they update to apk-29.
6. **Local-only changes, not in the repo:** `PLAN.md` (gitignored) now describes the new plans; the `chat-handoff` skill on the original machine gained the "put the hand-off in GitHub" step.

## 8. Warnings and working rules

- **GitHub account:** use `ashutoshroy02` only. Another account is logged in on the original PC; never use it.
- **Branch:** work on and push to `main` only. `qa` is an old copy.
- **Release keyword:** never write `[release]` in a commit message unless the user wants a test APK (it publishes one).
- **Secrets:** the live database URL and every API key are in `backend/.env` on the original machine. Ask the user; never print them.
- **Tests:** database tests can't run locally on the original machine (no Docker, no pgvector); CI runs them. Unit tests: `.venv/Scripts/python.exe -m pytest tests -q -m "not db" -p no:cacheprovider`, then `.venv/Scripts/ruff.exe check .`. Frontend: `npx tsc --noEmit`, `npx expo lint`, `npx jest`.
- **Test gotcha:** tests that fill a month with `save_events` must stamp them more than an hour ago, or `save_reel()`'s hourly rate limit (30) trips first.
- **Files:** frontend files are CRLF in the working copy; edit with CRLF-safe tools. `npx expo install` fails under npm 12 with the user's `allow-scripts` setting; run it with `npm_config_userconfig=<an empty npmrc>`.
- **User's rules:** write a TODO list first; never build a feature without an explicit yes, even a needed one; while discussing, change no files; ask before commits, pushes, live database writes and anything destructive; no filler in replies.

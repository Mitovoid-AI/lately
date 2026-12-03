# Lately: hand-off note

Written 2026-12-03, to pick this work up in another Claude account or session. The full chat is in
`transcript.jsonl` in the zip on the original machine (never in the repo); the detailed version is
`Lately-Chat-Summary.md`.

To resume: in a clone of the repo run `git pull` (once pushed, this note is `handoff/HANDOFF-Lately.md`),
start Claude Code there and say: "Read handoff/HANDOFF-Lately.md and continue from Open tasks." Without the
repo copy, attach this file instead.

## What the project is

Lately turns the Instagram reels you save into searchable cards (title, summary, steps, places, tags), so you
find them later by typing what you remember. Expo / React Native app in `frontend/`, FastAPI API + worker in
`backend/` (Render free plan, deploys from `main`), Supabase Postgres (migrations in `supabase/migrations/`,
live database now at **0023**), payments through Google Play + RevenueCat.

- Repo: https://github.com/Mitovoid-AI/lately (public, branch `main`, last commit `8eb75e1`)
- Live: website https://latelysave.vercel.app, test APK [apk-29](https://github.com/Mitovoid-AI/lately/releases/tag/apk-29)
- Detailed reference: [BACKEND.md](https://github.com/Mitovoid-AI/lately/blob/main/BACKEND.md), [docs/billing-setup.md](https://github.com/Mitovoid-AI/lately/blob/main/docs/billing-setup.md)

## What is done (this chat)

- Issues built and closed: #50 card title/category edit, #51 add several saves to a stack, #48 DM "card is
  ready" reply, #56 waiting saves, #58 auto stacks, #57 Watch tab, #54 API keys + /v1 API + MCP server.
  #52 code part done (SMTP setup is the founder's).
- New plans (#60), live: Free 20 saves a month, Pro 500, Pro Max 2,000 (not sold yet), no lifetime plan.
  Pro $4.99/month or $39.99/year, ₹149 or ₹999 in India. App, website, Terms and docs updated.
- DM fix: a post (not only a reel) shared to the bot is saved by decoding Instagram's media id. Live, not
  yet proven with a real post.
- Roadmap issues raised, nothing built: #59 Ask Lately, #62 background APK update, #63 measure before any
  Rust rewrite, #64 public search scores, #65 import saved reels from Instagram's data export.

## Open tasks (none started)

1. **India prices in Play Console:** set ₹149 / ₹999 by hand (only the user can; docs/billing-setup.md Part 4).
2. **Prove the DM post fix:** share someone else's photo post to the bot; Render's log line
   "instagram shared post: media id of N digits" says 19 (works) or 17 (can't be decoded).
3. **#52:** Gmail SMTP for Supabase sign-in emails (the user's dashboard work).
4. **Decide the open questions** listed in #62, #63, #64 and #65 before building any of them.
5. **Pro Max:** sold together with Ask Lately (#59), later.

## How to deploy a migration (summary)

1. Commit schema + code with `[skip render]` in the message (Render deploys `backend/` on every push).
2. Wait for backend CI; rerun flakes with `gh run rerun <id> --failed`.
3. Apply the migration to the live database (one transaction, ask the user first), verify.
4. Push a commit that touches `backend/` without `[skip render]` to deploy. Add `[release]` only when the user
   wants a test APK.

## Things to know before touching anything

- GitHub: use the `ashutoshroy02` account only; push to `main` only (never `qa`).
- The live database URL and every key live in `backend/.env` on the original machine: ask the user.
- Local database tests can't run here; CI runs them. Unit tests: `.venv/Scripts/python.exe -m pytest tests -q -m "not db"`.
- Frontend files are CRLF in the working copy.
- User's rules: TODO list first; never build a feature without an explicit yes; discussion means no file
  edits; ask before commits, pushes, live database writes and anything destructive.

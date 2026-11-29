-- 0018 — The user's own title and category for a card (#50).
--
-- The AI's title and category live on the shared card (reel_content), which every
-- saver of that reel reads. A correction belongs to the one user who made it, so
-- it is stored on their save (reels) and read with coalesce(override, card) by
-- every read path (services/saves_view.py SAVE_COLUMNS, search, stacks, export).
-- NULL means "use the card's own value"; PATCH /saves/{id} with a blank title or
-- a null category clears it again.
--
-- override_tsv makes the corrected title and category findable by keyword search
-- (search/retrieve.py adds it to the document next to note_tsv); the corrected
-- title also goes into the save's embedding (worker embed stage).

alter table public.reels
  add column if not exists title_override text
    check (title_override is null or char_length(title_override) between 1 and 200);

alter table public.reels
  add column if not exists category_override text
    check (category_override is null or category_override in (
      'Dev & Tools', 'Food & Places', 'Career & Jobs', 'Fitness', 'Style & Vibes',
      'Watch Later'));

alter table public.reels
  add column if not exists override_tsv tsvector
    generated always as (
      setweight(to_tsvector('english', coalesce(title_override, '')), 'A')
      || setweight(to_tsvector('english', coalesce(category_override, '')), 'B')) stored;

// The Watch tab (#57): a full-screen feed of the person's own saves, played in Instagram's own
// embed player. Lately never downloads or stores the videos, and nothing about watching reaches
// the server: where the person stopped is kept on this phone only.
import type { Category, Save } from "../api/contract";
import { readJson, writeJson, type KeyValueStore } from "./storage";

export type WatchMode =
  | { kind: "newest" }
  | { kind: "shuffle" }
  | { kind: "category"; category: Category }
  | { kind: "stack"; id: string; name: string };

export const NEWEST: WatchMode = { kind: "newest" };

export function modeLabel(mode: WatchMode): string {
  switch (mode.kind) {
    case "newest":
      return "Newest";
    case "shuffle":
      return "Shuffle";
    case "category":
      return mode.category;
    case "stack":
      return mode.name;
  }
}

/** Key for the remembered position: one per order (shuffle has none, its order changes). */
export function modeKey(mode: WatchMode): string | null {
  switch (mode.kind) {
    case "newest":
      return "newest";
    case "shuffle":
      return null;
    case "category":
      return `category:${mode.category}`;
    case "stack":
      return `stack:${mode.id}`;
  }
}

/**
 * Instagram's embed page for a save, or null when the reel can't play here: no shortcode yet,
 * not a card yet (waiting), or the reel is private or deleted (the card says so).
 */
export function embedUrl(save: Pick<Save, "shortcode" | "status" | "fail_reason">): string | null {
  if (!save.shortcode || save.status === "waiting") return null;
  if (save.status === "partial" && save.fail_reason === "unavailable") return null;
  // /p/ works for reels and posts alike (the phone's own embed read uses it too).
  return `https://www.instagram.com/p/${encodeURIComponent(save.shortcode)}/embed/`;
}

/** A small stable hash, so a shuffle keeps its order for the session. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Saves in a shuffled order that stays the same for one `seed` (one visit to the tab). */
export function shuffled<T extends Pick<Save, "id">>(saves: readonly T[], seed: number): T[] {
  return [...saves].sort((a, b) => hash(`${seed}:${a.id}`) - hash(`${seed}:${b.id}`) || a.id.localeCompare(b.id));
}

const RESUME_KEY = "lately.watch.resume";

/** The save the person was on for this order, on this phone (null when none). */
export async function readResume(store: KeyValueStore, mode: WatchMode): Promise<string | null> {
  const key = modeKey(mode);
  if (!key) return null;
  const all = await readJson<Record<string, string>>(store, RESUME_KEY, {});
  return typeof all[key] === "string" ? all[key] : null;
}

export async function writeResume(store: KeyValueStore, mode: WatchMode, saveId: string): Promise<void> {
  const key = modeKey(mode);
  if (!key) return;
  const all = await readJson<Record<string, string>>(store, RESUME_KEY, {});
  await writeJson(store, RESUME_KEY, { ...all, [key]: saveId });
}

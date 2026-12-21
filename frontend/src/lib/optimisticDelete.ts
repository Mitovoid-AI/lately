import type { QueryClient, QueryKey } from "@tanstack/react-query";

/** The cached views a save shows up in as a list item (detail and account counts are left alone). */
const LIST_KEYS: QueryKey[] = [["saves"], ["stack"], ["curated"], ["search"]];

type Item = { id?: unknown; save?: { id?: unknown } };

/** A copy of `data` with every list entry for `id` taken out: a save, or a search hit holding it. */
export function withoutSave<T>(data: T, id: string): T {
  if (Array.isArray(data)) {
    let changed = false;
    const out = [];
    for (const entry of data) {
      const e = entry as Item | null;
      if (e && typeof e === "object" && (e.id === id || e.save?.id === id)) {
        changed = true;
        continue;
      }
      const next = withoutSave(entry, id);
      if (next !== entry) changed = true;
      out.push(next);
    }
    return (changed ? out : data) as T;
  }
  if (data && typeof data === "object") {
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data)) {
      const next = withoutSave(v, id);
      if (next !== v) changed = true;
      out[k] = next;
    }
    return (changed ? out : data) as T;
  }
  return data;
}

/**
 * Optimistic delete (UX-11): takes a save out of every cached list at once (Home, categories,
 * waiting, stacks, curated, search), so the app answers the tap straight away instead of after
 * the network. Returns `restore`, which puts every list back as it was if the delete fails.
 */
export function removeSaveFromCaches(client: QueryClient, id: string): () => void {
  const before = LIST_KEYS.flatMap((queryKey) => client.getQueriesData({ queryKey }));
  for (const [key, data] of before) {
    const next = withoutSave(data, id);
    if (next !== data) client.setQueryData(key, next);
  }
  return () => {
    for (const [key, data] of before) client.setQueryData(key, data);
  };
}

// Demo implementation of the API contract: in-memory, seeded with the Stitch content.
// Mutations last until reload; preferences persist on the device.
import { MONTHLY_SAVES } from "../billing/plans";
import { curatedDate } from "../lib/dates";
import { readInstagramLink } from "../lib/instagram";
import { matchSaves } from "../lib/search";
import { deviceStore, readJson, writeJson, type KeyValueStore } from "../lib/storage";
import {
  ApiError,
  CATEGORIES,
  DEFAULT_PREFERENCES,
  type ApiKey,
  type CuratedFeed,
  type InstagramLink,
  type LatelyApi,
  type Me,
  type Preferences,
  type Save,
  type SaveDetail,
  type SaveStage,
  type Stack,
  type StackDetail,
} from "./contract";
import { buildDemoSeed, EXTRA_CONTENT, IMAGES, type DemoSave, type DemoStack } from "./demo-data";

/** How long a newly saved demo reel stays "processing": about as long as a real card takes. */
export const PENDING_MS = 20_000;

/**
 * Where in the processing time (0 to 1) each stage of the real enrich job begins, so a demo
 * save walks resolve → fetch → transcribe → vision → structure → finalize like the server's.
 */
const STAGE_STARTS: readonly (readonly [SaveStage, number])[] = [
  ["resolve", 0],
  ["fetch", 0.1],
  ["transcribe", 0.3],
  ["vision", 0.55],
  ["structure", 0.75],
  ["finalize", 0.93],
];

/** How long a demo export takes to "build". */
export const EXPORT_MS = 1500;

/** How long a demo Instagram link code stays valid, like the server's. */
export const INSTAGRAM_CODE_MS = 15 * 60_000;
/** The demo's Lately account on Instagram: where the person sends their code. */
const INSTAGRAM_HANDLE = "lately.app";
// No 0/O or 1/I: the person types the code into an Instagram message.
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** The demo API plus what the demo store (billing/demo.ts) needs to "buy" Pro in it. */
export interface DemoApi extends LatelyApi {
  /** The plan demo GET /me reports; resets with the page like the rest of the demo state. */
  currentPlan(): Me["plan"];
  setPlan(plan: Me["plan"], expiresAt?: string | null): void;
}

export const DEMO_USER = {
  id: "demo-user",
  name: "Sam Carter",
  email: "sam.carter@example.com",
  handle: "samcarter",
};

const PREFS_KEY = "lately.prefs";
const DAY = 24 * 60 * 60 * 1000;

function toSave(d: SaveDetail): Save {
  return {
    id: d.id,
    source_url: d.source_url,
    shortcode: d.shortcode,
    status: d.status,
    note: d.note,
    created_at: d.created_at,
    title: d.title,
    caption: d.caption,
    category: d.category,
    thumbnail_url: d.thumbnail_url,
    creator: d.creator,
    channel: d.channel,
    stage: d.stage ?? null,
    fail_reason: d.status === "partial" ? (d.fail_reason ?? null) : null,
    starred: d.starred ?? false,
  };
}

/** Stack names are trimmed, like the server does. */
const stackName = (name: string) => name.trim();

export function createDemoApi(opts: { now?: () => number; storage?: KeyValueStore } = {}): DemoApi {
  const now = opts.now ?? Date.now;
  const store = opts.storage ?? deviceStore;
  const latency = opts.now ? 0 : 150; // visible loading states in the browser, instant in tests
  const seed = buildDemoSeed(now());
  let saves: DemoSave[] = seed.saves;
  let stacks: DemoStack[] = seed.stacks;
  let created = 0;
  // When a retried save restarted its processing (a fresh save starts at its created_at).
  const startedAt = new Map<string, number>();
  let exportRequestedAt: number | null = null;
  let plan: Me["plan"] = "free";
  let planExpiresAt: string | null = null;
  let instagram: InstagramLink = unlinked();
  // Personal API keys (Lately Pro): the demo keeps them in memory like everything else.
  let apiKeys: ApiKey[] = [];
  // Reads of GET /me/instagram since the last code: the second one finds it "sent".
  let instagramReads = 0;

  function unlinked(): InstagramLink {
    return { enabled: true, handle: INSTAGRAM_HANDLE, linked: false, linked_at: null, code: null, code_expires_at: null };
  }

  const wait = () => (latency ? new Promise((r) => setTimeout(r, latency)) : Promise.resolve());

  /** The stage a pending demo save is in, from how far through its processing time it is. */
  function stageOf(s: DemoSave): SaveStage {
    const start = startedAt.get(s.id) ?? Date.parse(s.created_at);
    const end = s.ready_at ?? start;
    const done = end > start ? Math.min(Math.max((now() - start) / (end - start), 0), 1) : 0;
    let stage = STAGE_STARTS[0][0];
    for (const [name, from] of STAGE_STARTS) if (done >= from) stage = name;
    return stage;
  }

  /** What a save looks like right now: pending ones hide their content until ready. */
  function present(s: DemoSave): SaveDetail {
    if (s.status === "pending" && s.ready_at !== undefined && now() >= s.ready_at) {
      // Processing finished: promote in the store so it stays done.
      if (s.shortcode === "PARTIAL") {
        Object.assign(s, {
          status: "partial",
          media_status: "partial",
          fail_reason: "fetch_blocked",
          title: null,
          thumbnail_url: null,
          summary: null,
          steps: null,
        });
      } else {
        Object.assign(s, { status: "enriched", media_status: "ready" });
      }
    }
    const detail: SaveDetail = {
      ...toSave(s),
      // The person's own title and category win over the card's, as on the server.
      title: s.title_override ?? s.title,
      category: s.category_override ?? s.category,
      summary: s.summary,
      steps: s.steps,
      tags: s.tags,
      places: s.places,
      media_status: s.media_status,
    };
    if (s.status === "waiting") {
      // Kept past the free monthly limit: no card yet, only the caption the door had (if any).
      return { ...detail, stage: null, title: s.title_override ?? null, caption: s.caption_hint ?? null, category: s.category_override ?? null, thumbnail_url: null, creator: null, summary: null, steps: null, tags: null, places: [] };
    }
    if (s.status !== "pending") return { ...detail, stage: null };
    return {
      ...detail,
      stage: stageOf(s),
      title: null,
      caption: null,
      category: null,
      thumbnail_url: null,
      creator: null,
      summary: null,
      steps: null,
      tags: null,
      places: [],
    };
  }

  function find(id: string): DemoSave {
    const s = saves.find((x) => x.id === id);
    if (!s) throw new ApiError("NOT_FOUND", 404, "Save not found.");
    return s;
  }

  function sorted(): DemoSave[] {
    return [...saves].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  function stackView(st: DemoStack): Stack {
    const members = st.save_ids.map((id) => saves.find((s) => s.id === id)).filter(Boolean) as DemoSave[];
    return {
      id: st.id,
      name: st.name,
      category: st.category,
      kind: st.kind ?? "manual",
      save_count: members.length,
      updated_at: st.updated_at,
      cover_urls: members
        .map((m) => present(m).thumbnail_url)
        .filter((u): u is string => !!u)
        .slice(0, 4),
    };
  }

  function findStack(id: string): DemoStack {
    const st = stacks.find((x) => x.id === id);
    if (!st) throw new ApiError("NOT_FOUND", 404, "Stack not found.");
    return st;
  }

  return {
    currentPlan: () => plan,
    setPlan(next, expiresAt = null) {
      plan = next;
      planExpiresAt = next === "pro" ? expiresAt : null;
      // Going Pro makes every waiting save a card at once, as on the server.
      if (next !== "free") {
        for (const s of saves.filter((x) => x.status === "waiting")) {
          Object.assign(s, { status: "pending", media_status: "pending", ready_at: now() + PENDING_MS });
          startedAt.set(s.id, now());
        }
      }
    },

    async createSave(text) {
      await wait();
      const read = readInstagramLink(text);
      if (!read) throw new ApiError("BAD_URL", 422, "No Instagram link found.");
      if (read.kind === "not_reel") throw new ApiError("BAD_URL", 422, "That link isn't a reel or post.");
      // A /share/ link has no shortcode until the server resolves it; demo keys it by its id.
      const link = { url: read.url, shortcode: read.shortcode ?? read.url.split("/share/")[1] };
      // A paid plan's demo month is nowhere near its limit. On the free plan the QUOTA sample link
      // is past this month's limit, so it waits (no card yet), and WAITFULL finds the list full.
      if (link.shortcode === "WAITFULL" && plan === "free") {
        throw new ApiError("QUOTA_EXCEEDED", 429, "Monthly save limit reached and the waiting list is full.");
      }
      if (link.shortcode === "RATE") throw new ApiError("RATE_LIMITED", 429, "Too many saves right now.");
      if (link.shortcode === "NETWORK") throw new ApiError("NETWORK", 0, "Network request failed.");

      const existing = saves.find((s) => s.shortcode === link.shortcode);
      if (existing) return { reel_id: existing.id, deduped: true, status: present(existing).status };

      const content = EXTRA_CONTENT[created % EXTRA_CONTENT.length];
      created += 1;
      const save: DemoSave = {
        ...content,
        id: `s-new-${created}`,
        source_url: link.url,
        shortcode: link.shortcode,
        status: "pending",
        media_status: "pending",
        note: null,
        created_at: new Date(now()).toISOString(),
        channel: "app_share",
        ready_at: now() + PENDING_MS,
      };
      if (link.shortcode === "QUOTA" && plan === "free") {
        Object.assign(save, { status: "waiting", ready_at: undefined });
        saves = [save, ...saves];
        return { reel_id: save.id, deduped: false, status: "waiting" };
      }
      startedAt.set(save.id, now());
      saves = [save, ...saves];
      return { reel_id: save.id, deduped: false, status: "pending" };
    },

    async listSaves(p = {}) {
      await wait();
      const limit = Math.max(1, Math.min(p.limit ?? 25, 100));
      const before = p.before ? Date.parse(p.before) : Infinity;
      return sorted()
        .filter((s) => Date.parse(s.created_at) < before && s.status !== "waiting")
        .map((s) => toSave(present(s)))
        .filter((s) => !p.category || s.category === p.category)
        .slice(0, limit);
    },

    async listCategories() {
      await wait();
      // A pending save has no category yet, as on the server.
      const all = saves.map((s) => present(s).category);
      return CATEGORIES.map((category) => ({ category, count: all.filter((c) => c === category).length })).filter(
        (c) => c.count > 0,
      );
    },

    async getSave(id) {
      await wait();
      const s = find(id);
      const detail = present(s);
      // The detail screen uses the larger hero image when one exists.
      return s.hero_url && detail.status === "enriched" ? { ...detail, thumbnail_url: s.hero_url } : detail;
    },

    async setNote(id, note) {
      await wait();
      const s = find(id);
      s.note = note;
      return toSave(present(s));
    },

    async listWaiting() {
      await wait();
      return saves
        .filter((s) => s.status === "waiting")
        .sort((a, b) => Number(!!b.starred) - Number(!!a.starred) || Date.parse(a.created_at) - Date.parse(b.created_at))
        .map((s) => toSave(present(s)));
    },

    async setStarred(id, starred) {
      await wait();
      const s = find(id);
      s.starred = starred;
      return toSave(present(s));
    },

    async editCard(id, edit) {
      await wait();
      const s = find(id);
      if (edit.category !== undefined && edit.category !== null && !CATEGORIES.includes(edit.category)) {
        throw new ApiError("BAD_REQUEST", 422, "Unknown category.");
      }
      if (edit.title !== undefined) s.title_override = edit.title.trim() || null;
      if (edit.category !== undefined) s.category_override = edit.category;
      return toSave(present(s));
    },

    async deleteSave(id) {
      await wait();
      find(id);
      saves = saves.filter((s) => s.id !== id);
      for (const st of stacks) st.save_ids = st.save_ids.filter((x) => x !== id);
    },

    async getMe(): Promise<Me> {
      await wait();
      const d = new Date(now());
      const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
      const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      return {
        ...DEMO_USER,
        avatar_url: IMAGES.avatar,
        plan,
        plan_expires_at: planExpiresAt,
        saves_this_month: saves.filter((s) => Date.parse(s.created_at) >= monthStart && s.status !== "waiting").length,
        waiting_count: saves.filter((s) => s.status === "waiting").length,
        waiting_limit: 100,
        saves_limit: MONTHLY_SAVES[plan],
        resets_on: next.toISOString().slice(0, 10),
        total_saves: saves.length,
        stacks_count: stacks.length,
        // A month ago: the demo account is new, so it never claims a history it does not have.
        member_since: new Date(now() - 30 * DAY).toISOString().slice(0, 10),
        // Lately never connects an Instagram account (saves come from the share sheet), so the
        // demo shows only how this person signs in.
        connected_accounts: [{ provider: "google", label: DEMO_USER.email, status: "secured" }],
      };
    },

    async getPreferences() {
      const stored = await readJson<Partial<Preferences>>(store, PREFS_KEY, {});
      return { ...DEFAULT_PREFERENCES, ...stored };
    },

    async updatePreferences(p) {
      const current = await readJson<Partial<Preferences>>(store, PREFS_KEY, {});
      const next = { ...DEFAULT_PREFERENCES, ...current, ...p };
      await writeJson(store, PREFS_KEY, next);
      return next;
    },

    async search(q) {
      await wait();
      return matchSaves(sorted().map(present), q).map((h) => ({ ...h, save: toSave(h.save as SaveDetail) }));
    },

    async listStacks() {
      await wait();
      return stacks.map(stackView);
    },

    async createStack(name) {
      await wait();
      const st: DemoStack = {
        id: `st-${stacks.length + 1}-${Math.floor(now()) % 100000}`,
        name: stackName(name),
        category: null,
        save_ids: [],
        updated_at: new Date(now()).toISOString(),
      };
      stacks.push(st);
      return stackView(st);
    },

    async renameStack(id, name) {
      await wait();
      const st = findStack(id);
      st.name = stackName(name);
      st.updated_at = new Date(now()).toISOString();
      return stackView(st);
    },

    async getStack(id): Promise<StackDetail> {
      await wait();
      const st = findStack(id);
      const members = st.save_ids
        .map((sid) => saves.find((s) => s.id === sid))
        .filter(Boolean)
        .map((s) => toSave(present(s as DemoSave)));
      return { ...stackView(st), saves: members };
    },

    async addToStack(stackId, saveId) {
      await wait();
      const st = findStack(stackId);
      find(saveId);
      if (!st.save_ids.includes(saveId)) st.save_ids = [saveId, ...st.save_ids];
      st.updated_at = new Date(now()).toISOString();
    },

    async addManyToStack(stackId, saveIds) {
      await wait();
      const st = findStack(stackId);
      // All or nothing, like the server: an unknown save adds none of them.
      saveIds.forEach(find);
      const fresh = [...new Set(saveIds)].filter((id) => !st.save_ids.includes(id));
      st.save_ids = [...fresh, ...st.save_ids];
      st.updated_at = new Date(now()).toISOString();
    },

    async stacksWithSave(saveId) {
      await wait();
      find(saveId);
      return stacks.filter((st) => st.save_ids.includes(saveId)).map((st) => st.id);
    },

    async removeFromStack(stackId, saveId) {
      await wait();
      const st = findStack(stackId);
      st.save_ids = st.save_ids.filter((x) => x !== saveId);
      st.updated_at = new Date(now()).toISOString();
    },

    async keepStack(id) {
      await wait();
      const st = findStack(id);
      st.kind = "manual";
      return stackView(st);
    },

    async deleteStack(id) {
      await wait();
      findStack(id);
      stacks = stacks.filter((st) => st.id !== id);
    },

    async retryEnrichment(reelId) {
      await wait();
      const s = find(reelId);
      // A waiting save becomes a card when the month's free saves allow, never by retry.
      if (s.status === "waiting") throw new ApiError("NOT_FOUND", 404, "Nothing to retry for this save.");
      // A retried card goes back to processing; this time the demo "fetch" finds the reel.
      const recovered = s.status === "partial" && !s.title;
      Object.assign(s, {
        status: "pending",
        media_status: "pending",
        shortcode: s.shortcode === "PARTIAL" ? "PARTIAL-retried" : s.shortcode,
        ready_at: now() + PENDING_MS,
      });
      startedAt.set(s.id, now());
      if (recovered) {
        Object.assign(s, {
          title: s.caption?.split("\n")[0]?.replace(/…$/, "") ?? "Recovered reel",
          thumbnail_url: IMAGES.yoga,
          summary: "A short follow-along routine from the reel's caption and audio.",
        });
      }
      return { status: "queued" };
    },

    async deleteAccount() {
      await wait();
      saves = [];
      stacks = [];
      plan = "free";
      planExpiresAt = null;
      instagram = unlinked();
      apiKeys = [];
      await writeJson(store, PREFS_KEY, {});
    },

    // Demo saves have their content already; the device never reads Instagram in demo mode.
    async sendHint(saveId) {
      find(saveId);
    },

    async syncPlan() {
      await wait();
      return { plan, plan_expires_at: planExpiresAt };
    },

    async getInstagramLink() {
      await wait();
      // The second look after a code was made finds it sent: the account is linked.
      if (instagram.code && !instagram.linked && ++instagramReads >= 2) {
        instagram = { ...instagram, linked: true, linked_at: new Date(now()).toISOString(), code: null, code_expires_at: null };
      }
      return { ...instagram };
    },

    async createInstagramCode() {
      await wait();
      let code = "";
      for (let i = 0; i < 6; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      instagram = { ...instagram, code: `LATELY-${code}`, code_expires_at: new Date(now() + INSTAGRAM_CODE_MS).toISOString() };
      instagramReads = 0;
      return { ...instagram };
    },

    async unlinkInstagram() {
      await wait();
      instagram = unlinked();
      instagramReads = 0;
    },

    async listApiKeys() {
      await wait();
      return apiKeys.map((k) => ({ ...k }));
    },

    async createApiKey(name) {
      await wait();
      if (plan === "free") throw new ApiError("PRO_REQUIRED", 403, "API keys are part of Lately Pro.");
      if (apiKeys.filter((k) => !k.revoked_at).length >= 5) {
        throw new ApiError("KEY_LIMIT", 409, "You can have 5 keys at a time. Revoke one first.");
      }
      let secret = "lately_";
      for (let i = 0; i < 32; i++) secret += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)].toLowerCase();
      const key: ApiKey = {
        id: `key-${apiKeys.length + 1}`,
        name: name.trim(),
        prefix: secret.slice(0, 12),
        created_at: new Date(now()).toISOString(),
        last_used_at: null,
        revoked_at: null,
      };
      apiKeys = [key, ...apiKeys];
      return { key: { ...key }, secret };
    },

    async revokeApiKey(id) {
      await wait();
      const key = apiKeys.find((k) => k.id === id);
      if (!key) throw new ApiError("NOT_FOUND", 404, "Key not found.");
      key.revoked_at = key.revoked_at ?? new Date(now()).toISOString();
    },

    async getCurated(): Promise<CuratedFeed> {
      await wait();
      const all = sorted()
        .filter((s) => s.status !== "waiting")
        .map(present);
      // The same shapes the real feed sends (backend/app/routers/curated.py): a hero labelled THIS
      // WEEK, REVISIT or JUST SAVED whose title names a tag and its saves, then rows and lists
      // titled "Revisit · <category>" or "From over a month ago". The real feed picks its hero
      // from the biggest tag or category; the demo pins the cafe tag so the screenshots and the
      // tests always get the same hero.
      const isCafe = (s: SaveDetail) =>
        s.category === "Food & Places" && (!!s.note?.includes("cafe") || !!s.tags?.includes("cafe"));
      const cafes = all.filter(isCafe);
      const inCategory = (c: SaveDetail["category"]) => all.filter((s) => s.category === c);
      const old = all.filter((s) => now() - Date.parse(s.created_at) > 30 * DAY);

      let hero: CuratedFeed["hero"];
      if (all.length === 0) {
        hero = {
          label: "START HERE",
          title: "Your saves will show up here",
          subtitle: "Share a reel to Lately from Instagram to begin",
          image_url: null,
          save_ids: [],
          query: "",
        };
      } else if (cafes.length >= 2) {
        const fresh = now() - Date.parse(cafes[0].created_at) < 7 * DAY;
        hero = {
          label: fresh ? "THIS WEEK" : "REVISIT",
          title: `${cafes.length} saves about cafe`,
          subtitle: "Food & Places · saved over the last month",
          image_url: cafes.find((s) => s.thumbnail_url)?.thumbnail_url ?? null,
          save_ids: cafes.map((s) => s.id),
          query: "cafe",
        };
      } else {
        const recent = all.slice(0, 20);
        hero = {
          label: "JUST SAVED",
          title: `${recent.length} new ${recent.length === 1 ? "save" : "saves"}`,
          subtitle: "Cards fill in as each reel is read",
          image_url: recent.find((s) => s.thumbnail_url)?.thumbnail_url ?? null,
          save_ids: recent.map((s) => s.id),
          query: "",
        };
      }

      const section = (kind: "row" | "list", title: string, subtitle: string | null, saves: SaveDetail[]) => ({
        kind,
        title,
        subtitle,
        saves: saves.slice(0, 10).map(toSave),
      });
      return {
        date_label: curatedDate(now()),
        hero,
        sections: [
          section("row", "Revisit · Food & Places", null, inCategory("Food & Places")),
          section("row", "Revisit · Dev & Tools", null, inCategory("Dev & Tools")),
          section("list", "From over a month ago", null, old),
        ].filter((x) => x.saves.length > 0),
      };
    },

    async requestExport() {
      await wait();
      exportRequestedAt = now();
      return { status: "queued" };
    },

    async downloadExport() {
      await wait();
      if (exportRequestedAt === null) throw new ApiError("NOT_FOUND", 404, "No export yet. Request one first.");
      if (now() < exportRequestedAt + EXPORT_MS) return { status: "queued" };
      const day = new Date(exportRequestedAt).toISOString().slice(0, 10).replace(/-/g, "");
      const data = {
        exported_at: new Date(now()).toISOString(),
        account: { email: DEMO_USER.email, name: DEMO_USER.name },
        saves: sorted().map(present),
        stacks: stacks.map((st) => ({ ...stackView(st), save_ids: st.save_ids })),
        preferences: { ...DEFAULT_PREFERENCES, ...(await readJson<Partial<Preferences>>(store, PREFS_KEY, {})) },
      };
      return { status: "ready", filename: `lately-export-${day}.json`, json: JSON.stringify(data, null, 2) };
    },
  };
}

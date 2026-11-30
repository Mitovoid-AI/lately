// The Lately API contract: every call the app makes, and the shapes it expects.
// The backend implements these paths (field names are snake_case to match FastAPI).
// Which calls are live today is decided in ./index.ts (LIVE_ENDPOINTS).

/**
 * waiting: past the free plan's monthly limit; the link (and caption, from Instagram DMs) is kept
 * but no card is made until the month's saves allow it, starred first (or now with Pro, from free).
 */
export type ReelStatus = "pending" | "enriched" | "partial" | "waiting";

export type Category =
  | "Dev & Tools"
  | "Food & Places"
  | "Career & Jobs"
  | "Fitness"
  | "Style & Vibes"
  | "Watch Later";

/** The six categories the app knows; anything else from the API is treated as none. */
export const CATEGORIES: readonly Category[] = [
  "Dev & Tools",
  "Food & Places",
  "Career & Jobs",
  "Fitness",
  "Style & Vibes",
  "Watch Later",
];

/**
 * Where a pending save's enrich job is right now, in the order a save goes through them. It is
 * the server's real stage (never an estimate) and is only set while `status` is "pending".
 */
export type SaveStage = "resolve" | "fetch" | "transcribe" | "vision" | "structure" | "finalize";

export const SAVE_STAGES: readonly SaveStage[] = ["resolve", "fetch", "transcribe", "vision", "structure", "finalize"];

export type Channel = "app_share" | "web" | "meta_dm";

export type FailReason = "fetch_blocked" | "unavailable" | "ai_unavailable" | "timed_out";

export interface Save {
  id: string;
  source_url: string;
  shortcode: string | null;
  status: ReelStatus;
  note: string | null;
  created_at: string;
  title: string | null;
  caption: string | null;
  category: Category | null;
  thumbnail_url: string | null;
  creator: string | null;
  channel: Channel;
  /** The enrich job's current stage while the save is pending; null otherwise (or from an older server). */
  stage?: SaveStage | null;
  /** Why a partial card could not be completed; absent from older servers. */
  fail_reason?: FailReason | null;
  /** A waiting save the person wants made into a card first; absent from older servers. */
  starred?: boolean;
}

/** GET /saves/categories: how many of the person's saves are in a category. */
export interface CategoryCount {
  category: Category;
  count: number;
}

export interface Place {
  name: string;
  address: string;
  maps_url: string | null;
}

export interface SaveDetail extends Save {
  summary: string | null;
  steps: string[] | null;
  tags: string[] | null;
  places: Place[];
  media_status: "pending" | "partial" | "ready" | "failed";
}

/**
 * PATCH /saves/{id} {title, category}: the person's own title and category for a card. Only
 * this person sees them (the card stays as it is for anyone else who saved the reel), and search
 * uses them. A field left out is unchanged; an empty title or a null category brings back the
 * card's own.
 */
export interface CardEdit {
  title?: string;
  category?: Category | null;
}

export interface SaveResult {
  reel_id: string;
  deduped: boolean;
  status: ReelStatus;
}

/** What the phone read from the reel's public embed page (POST /saves/{id}/hint). The server
 *  validates every field again and drops media URLs that are not on Instagram's CDN. */
export interface DeviceHint {
  caption?: string;
  creator_handle?: string;
  thumbnail_url?: string;
  video_url?: string;
  duration_s?: number;
  shortcode?: string;
}

export interface ConnectedAccount {
  provider: "instagram" | "google" | "email";
  label: string;
  status: "active" | "secured";
}

export interface Me {
  id: string;
  email: string;
  name: string;
  handle: string;
  avatar_url: string | null;
  /** "max" is Lately Pro Max (#60): granted by hand until it is sold with Ask Lately (#59). */
  plan: "free" | "pro" | "max";
  /** When a paid plan lapses unless it renews; null = no expiry. Absent from older servers. */
  plan_expires_at?: string | null;
  saves_this_month: number;
  /** This month's limit on the person's plan: 20 free, 500 Pro, 2,000 Pro Max (#60). */
  saves_limit: number;
  resets_on: string;
  /** Saves kept past the plan's monthly limit, not cards yet; absent from older servers. */
  waiting_count?: number;
  /** How many saves may wait (past it a save is refused with QUOTA_EXCEEDED). */
  waiting_limit?: number;
  total_saves: number;
  stacks_count: number;
  member_since: string;
  connected_accounts: ConnectedAccount[];
}

export interface Preferences {
  reading_font: "newsreader" | "inter" | "lora";
  text_size: 14 | 16 | 18 | 20;
  theme: "light" | "dark" | "system";
  push_digests: boolean;
  offline_reading: boolean;
  /** Lately builds stacks from the themes on the person's cards and files new cards into them. */
  auto_stacks: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  reading_font: "newsreader",
  text_size: 16,
  theme: "light",
  push_digests: true,
  offline_reading: true,
  auto_stacks: true,
};

export interface Stack {
  id: string;
  name: string;
  category: Category | null;
  /** auto: Lately made it from a theme on the cards and adds new matching cards; absent from older servers. */
  kind?: "manual" | "auto";
  save_count: number;
  updated_at: string;
  cover_urls: string[];
}

export interface StackDetail extends Stack {
  saves: Save[];
}

export interface SearchHit {
  save: Save;
  why: string[];
  /** Which search legs found it ("keyword", "fuzzy", "meaning"); absent in local/demo search. */
  matched_by?: string[];
}

export interface CuratedSection {
  kind: "row" | "list";
  title: string;
  subtitle: string | null;
  saves: Save[];
}

export interface CuratedFeed {
  date_label: string;
  hero: {
    label: string;
    title: string;
    subtitle: string;
    image_url: string | null;
    save_ids: string[];
    /** Search query that lists every save in the hero ("See all"). */
    query: string;
  };
  sections: CuratedSection[];
}

/** A personal API key (Lately Pro): lets an agent or tool read the person's saves, never change them. */
export interface ApiKey {
  id: string;
  name: string;
  /** The key's first characters ("lately_ab12c"); the whole key is shown only when it is made. */
  prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

/** POST /me/api-keys: the new key, and the secret itself, shown this once. */
export interface ApiKeyCreated {
  key: ApiKey;
  secret: string;
}

/** POST /billing/sync: the plan the server now holds for the signed-in user. */
export interface PlanSync {
  plan: Me["plan"];
  plan_expires_at: string | null;
}

/** GET /me/export: the archive file once it is built, or still queued. */
export type ExportDownload = { status: "queued" } | { status: "ready"; filename: string; json: string };

/**
 * GET /me/instagram: the person's Instagram account linked to Lately. They link it by sending
 * `code` to `handle` on Instagram; once the server has seen it, `linked` is true and `code` null.
 */
export interface InstagramLink {
  enabled: boolean;
  handle: string | null;
  linked: boolean;
  linked_at: string | null;
  code: string | null;
  code_expires_at: string | null;
}

export type ApiErrorCode =
  | "BAD_URL"
  | "QUOTA_EXCEEDED"
  | "RATE_LIMITED"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "BILLING_UNAVAILABLE"
  /** The server refused what was sent (422 validation, or any other 4xx with no code of its own). */
  | "BAD_REQUEST"
  /** 413: what was sent is too big. */
  | "TOO_LARGE"
  /** 500 from GET /me/export: the archive could not be built. */
  | "EXPORT_FAILED"
  /** 403: this needs Lately Pro (API keys). */
  | "PRO_REQUIRED"
  /** 409 from POST /me/api-keys: the 5 active keys are all in use. */
  | "KEY_LIMIT"
  | "NETWORK"
  | "SERVER";

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    readonly status: number,
    message?: string,
    /** True when the call was given up for taking too long (the code is NETWORK); it is never retried automatically. */
    readonly timeout = false,
  ) {
    super(message ?? code);
    this.name = "ApiError";
  }
}

export interface LatelyApi {
  /** POST /saves {text, channel: "app_share"} → 201, or 200 when deduped */
  createSave(text: string): Promise<SaveResult>;
  /** GET /saves?before=<created_at>&limit=<n>&category=<name> — newest first */
  listSaves(p?: { before?: string; limit?: number; category?: Category }): Promise<Save[]>;
  /** GET /saves/categories — one entry per category that has saves */
  listCategories(): Promise<CategoryCount[]>;
  /** GET /saves/{id} */
  getSave(id: string): Promise<SaveDetail>;
  /** PATCH /saves/{id} {note} */
  setNote(id: string, note: string): Promise<Save>;
  /** PATCH /saves/{id} {title, category}: the person's own title and category for the card */
  editCard(id: string, edit: CardEdit): Promise<Save>;
  /** GET /saves?status=waiting: every waiting save, in the order they become cards (starred, then oldest) */
  listWaiting(): Promise<Save[]>;
  /** PATCH /saves/{id} {starred}: a starred waiting save becomes a card first */
  setStarred(id: string, starred: boolean): Promise<Save>;
  /** DELETE /saves/{id} → 204 */
  deleteSave(id: string): Promise<void>;
  /** GET /me */
  getMe(): Promise<Me>;
  /** GET /me/preferences */
  getPreferences(): Promise<Preferences>;
  /** PATCH /me/preferences */
  updatePreferences(p: Partial<Preferences>): Promise<Preferences>;
  /** GET /search?q= */
  search(q: string): Promise<SearchHit[]>;
  /** GET /stacks */
  listStacks(): Promise<Stack[]>;
  /** POST /stacks {name} */
  createStack(name: string): Promise<Stack>;
  /** PATCH /stacks/{id} {name} */
  renameStack(id: string, name: string): Promise<Stack>;
  /** GET /stacks/{id} */
  getStack(id: string): Promise<StackDetail>;
  /** POST /stacks/{id}/saves {save_id} */
  addToStack(stackId: string, saveId: string): Promise<void>;
  /** POST /stacks/{id}/saves {save_ids} → 204: several saves at once, the first picked newest */
  addManyToStack(stackId: string, saveIds: string[]): Promise<void>;
  /** GET /saves/{id}/stacks: the ids of the stacks that already hold this save */
  stacksWithSave(saveId: string): Promise<string[]>;
  /** DELETE /stacks/{id}/saves/{save_id} → 204 (the save itself stays) */
  removeFromStack(stackId: string, saveId: string): Promise<void>;
  /** DELETE /stacks/{id} → 204 (its saves stay saved) */
  deleteStack(id: string): Promise<void>;
  /** POST /stacks/{id}/keep: an auto stack becomes a normal one that stops filling by itself */
  keepStack(id: string): Promise<Stack>;
  /** GET /curated */
  getCurated(): Promise<CuratedFeed>;
  /** POST /me/export → 202: start building a JSON export of the account */
  requestExport(): Promise<{ status: "queued" }>;
  /**
   * GET /me/export → 200 with the JSON file (Content-Disposition names it), 202 while it is
   * still being built; NOT_FOUND when no export was ever requested, EXPORT_FAILED (500) when
   * the archive could not be built.
   */
  downloadExport(): Promise<ExportDownload>;
  /**
   * POST /retries/{reel_id} → 202: re-run enrichment for a partial card (it goes back to pending).
   * "running" means a worker is on it right now; an older server's empty answer reads as "queued".
   */
  retryEnrichment(reelId: string): Promise<{ status: "queued" | "running" }>;
  /** DELETE /me → 204: deletes the account and everything saved in it */
  deleteAccount(): Promise<void>;
  /** POST /saves/{id}/hint → 202: the device's own read of the reel (fire-and-forget after a save) */
  sendHint(saveId: string, hint: DeviceHint): Promise<void>;
  /**
   * POST /billing/sync → 200: asks the server to re-read the person's Lately Pro status from
   * RevenueCat (right after a purchase or restore) and returns the plan it now holds.
   * BILLING_UNAVAILABLE (502) when RevenueCat can't be reached.
   */
  syncPlan(): Promise<PlanSync>;
  /** GET /me/instagram */
  getInstagramLink(): Promise<InstagramLink>;
  /** POST /me/instagram/code: a fresh code to send to Lately's Instagram account */
  createInstagramCode(): Promise<InstagramLink>;
  /** DELETE /me/instagram → 204 */
  unlinkInstagram(): Promise<void>;
  /** GET /me/api-keys: every key made, newest first, revoked ones included */
  listApiKeys(): Promise<ApiKey[]>;
  /** POST /me/api-keys {name} → 201: PRO_REQUIRED without Pro, KEY_LIMIT past 5 active keys */
  createApiKey(name: string): Promise<ApiKeyCreated>;
  /** DELETE /me/api-keys/{id} → 204: the key stops working at once */
  revokeApiKey(id: string): Promise<void>;
}

export type Endpoint = keyof LatelyApi;

// A Record over Endpoint so adding a method to LatelyApi without listing it here fails to compile.
const ENDPOINT_SET: Record<Endpoint, true> = {
  createSave: true,
  listSaves: true,
  listCategories: true,
  getSave: true,
  setNote: true,
  editCard: true,
  listWaiting: true,
  setStarred: true,
  deleteSave: true,
  getMe: true,
  getPreferences: true,
  updatePreferences: true,
  search: true,
  listStacks: true,
  createStack: true,
  renameStack: true,
  getStack: true,
  addToStack: true,
  addManyToStack: true,
  stacksWithSave: true,
  removeFromStack: true,
  deleteStack: true,
  keepStack: true,
  getCurated: true,
  requestExport: true,
  downloadExport: true,
  retryEnrichment: true,
  deleteAccount: true,
  sendHint: true,
  syncPlan: true,
  getInstagramLink: true,
  createInstagramCode: true,
  unlinkInstagram: true,
  listApiKeys: true,
  createApiKey: true,
  revokeApiKey: true,
};

/** Every call in the contract. */
export const ENDPOINTS = Object.keys(ENDPOINT_SET) as Endpoint[];

import { NOW } from "../../test/fixtures";
import { createMemoryStore } from "../../test/memoryStore";
import { ApiError, CATEGORIES } from "../contract";
import { createDemoApi, EXPORT_MS, INSTAGRAM_CODE_MS, PENDING_MS } from "../demo";

const MOMO = "Hole-in-the-wall momo spot in Jackson Heights";
const STACK_NAMES = [
  "Food and coffee",
  "Job hunt",
  "Pacific Northwest trip",
  "Mobility routine",
  "Dev tools",
  "Outfit ideas",
];

function setup() {
  let now = NOW;
  const api = createDemoApi({ now: () => now, storage: createMemoryStore() });
  return { api, advance: (ms: number) => (now += ms) };
}

async function rejection(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error("expected a rejection");
}

test("lists saves newest first with limit and before", async () => {
  const { api } = setup();
  const all = await api.listSaves();
  const times = all.map((s) => Date.parse(s.created_at));
  expect([...times].sort((a, b) => b - a)).toEqual(times);
  expect(await api.listSaves({ limit: 2 })).toHaveLength(2);
  const next = await api.listSaves({ before: all[1].created_at });
  expect(next[0].id).toBe(all[2].id);
});

test("a new save starts pending, lists first, then enriches", async () => {
  const { api, advance } = setup();
  const res = await api.createSave("https://www.instagram.com/reel/NEW123/");
  expect(res).toMatchObject({ deduped: false, status: "pending" });
  expect((await api.listSaves())[0].id).toBe(res.reel_id);
  advance(PENDING_MS);
  const card = await api.getSave(res.reel_id);
  expect(card.status).toBe("enriched");
  expect(card.title).not.toBeNull();
  expect(card.thumbnail_url).not.toBeNull();
});

test("a pending save walks through the server's stages in order, then has none", async () => {
  const { api, advance } = setup();
  const { reel_id } = await api.createSave("https://www.instagram.com/reel/NEW123/");
  const seen: (string | null | undefined)[] = [];
  for (let t = 0; t < PENDING_MS; t += 1000) {
    const card = await api.getSave(reel_id);
    expect(card.status).toBe("pending");
    // The list agrees with the detail.
    expect((await api.listSaves())[0].stage).toBe(card.stage);
    if (seen[seen.length - 1] !== card.stage) seen.push(card.stage);
    advance(1000);
  }
  expect(seen).toEqual(["resolve", "fetch", "transcribe", "vision", "structure", "finalize"]);
  const done = await api.getSave(reel_id);
  expect([done.status, done.stage]).toEqual(["enriched", null]);
  expect((await api.listSaves())[0].stage).toBeNull();
});

test("a retried save starts its stages over from the retry", async () => {
  const { api, advance } = setup();
  const partial = (await api.listSaves()).find((s) => s.status === "partial")!;
  advance(5 * 60_000);
  await api.retryEnrichment(partial.id);
  expect((await api.getSave(partial.id)).stage).toBe("resolve");
  advance(PENDING_MS * 0.6);
  expect((await api.getSave(partial.id)).stage).toBe("vision");
});

test("saving the same reel twice is deduped", async () => {
  const { api } = setup();
  const first = await api.createSave("https://www.instagram.com/reel/NEW123/");
  const again = await api.createSave("look https://instagram.com/reel/NEW123/?igsh=x");
  expect(again).toEqual({ reel_id: first.reel_id, deduped: true, status: "pending" });
});

test("text without a reel link is BAD_URL", async () => {
  const { api } = setup();
  const e = await rejection(api.createSave("hello"));
  expect(e).toBeInstanceOf(ApiError);
  expect([e.code, e.status]).toEqual(["BAD_URL", 422]);
});

test("special demo links trigger each error", async () => {
  const { api } = setup();
  // Past the limit a save waits (#56); WAITFULL finds the waiting list full.
  expect(await api.createSave("https://www.instagram.com/reel/QUOTA/")).toMatchObject({ deduped: false, status: "waiting" });
  const q = await rejection(api.createSave("https://www.instagram.com/reel/WAITFULL/"));
  expect([q.code, q.status]).toEqual(["QUOTA_EXCEEDED", 429]);
  const r = await rejection(api.createSave("https://www.instagram.com/reel/RATE/"));
  expect([r.code, r.status]).toEqual(["RATE_LIMITED", 429]);
  const n = await rejection(api.createSave("https://www.instagram.com/reel/NETWORK/"));
  expect([n.code, n.status]).toEqual(["NETWORK", 0]);
});

test("a PARTIAL demo link ends up partial", async () => {
  const { api, advance } = setup();
  const res = await api.createSave("https://www.instagram.com/reel/PARTIAL/");
  advance(PENDING_MS);
  const card = await api.getSave(res.reel_id);
  expect([card.status, card.fail_reason]).toEqual(["partial", "fetch_blocked"]);
});

test("notes can be set and saves deleted", async () => {
  const { api } = setup();
  const momo = (await api.listSaves()).find((s) => s.title === MOMO)!;
  expect((await api.setNote(momo.id, "for a date")).note).toBe("for a date");
  await api.deleteSave(momo.id);
  const e = await rejection(api.getSave(momo.id));
  expect([e.code, e.status]).toEqual(["NOT_FOUND", 404]);
});

test("a card's title and category can be the person's own, and emptying them brings the card's back", async () => {
  const { api } = setup();
  const momo = (await api.listSaves()).find((s) => s.title === MOMO)!;
  const edited = await api.editCard(momo.id, { title: "Date night momos", category: "Watch Later" });
  expect([edited.title, edited.category]).toEqual(["Date night momos", "Watch Later"]);
  expect((await api.getSave(momo.id)).title).toBe("Date night momos");
  // Lists, categories and search use them.
  expect((await api.listSaves({ category: "Watch Later" })).map((s) => s.id)).toContain(momo.id);
  expect((await api.search("date night")).map((h) => h.save.id)).toContain(momo.id);
  // Only what was sent changes; an empty title and a null category bring back the card's own.
  expect((await api.editCard(momo.id, { title: "  " })).category).toBe("Watch Later");
  const back = await api.editCard(momo.id, { category: null });
  expect([back.title, back.category]).toEqual([MOMO, momo.category]);
});

test("getMe reports limit, reset date and totals", async () => {
  const { api } = setup();
  const me = await api.getMe();
  expect(me.saves_limit).toBe(20);
  expect(me.resets_on).toBe("2026-11-01");
  expect(me.total_saves).toBe((await api.listSaves({ limit: 100 })).length);
  expect(me.name).toBe("Sam Carter");
  expect([me.email, me.handle]).toEqual(["sam.carter@example.com", "samcarter"]);
});

test("getMe lists only the Google sign-in: Lately never connects an Instagram account", async () => {
  const { api } = setup();
  const me = await api.getMe();
  expect(me.connected_accounts).toEqual([{ provider: "google", label: "sam.carter@example.com", status: "secured" }]);
});

test("stacks: seeded, created, and added to", async () => {
  const { api } = setup();
  expect((await api.listStacks()).map((s) => s.name)).toEqual(STACK_NAMES);
  const trip = await api.createStack("Trip");
  expect(trip.save_count).toBe(0);
  expect((await api.listStacks()).map((s) => s.name)).toContain("Trip");
  const momo = (await api.listSaves()).find((s) => s.title === MOMO)!;
  await api.addToStack(trip.id, momo.id);
  const detail = await api.getStack(trip.id);
  expect(detail.saves.map((s) => s.id)).toContain(momo.id);
  expect(detail.save_count).toBe(1);
});

test("stacks: several saves at once, all or nothing, and which stacks hold a save", async () => {
  const { api } = setup();
  const trip = await api.createStack("Trip");
  const [a, b, c] = await api.listSaves({ limit: 3 });
  await api.addToStack(trip.id, c.id);
  await api.addManyToStack(trip.id, [a.id, b.id, c.id, a.id]);
  expect((await api.getStack(trip.id)).saves.map((s) => s.id)).toEqual([a.id, b.id, c.id]);
  const e = await rejection(api.addManyToStack(trip.id, [a.id, "nope"]));
  expect(e.code).toBe("NOT_FOUND");
  expect((await api.getStack(trip.id)).save_count).toBe(3);
  expect(await api.stacksWithSave(a.id)).toContain(trip.id);
  expect(await api.stacksWithSave("s-github")).toEqual(expect.arrayContaining(["st-jobs", "st-dev"]));
});

test("search ranks the momo card first for 'momo'", async () => {
  const { api } = setup();
  const momo = (await api.listSaves()).find((s) => s.title === MOMO)!;
  expect((await api.search("momo"))[0].save.id).toBe(momo.id);
});

test("preferences persist in storage", async () => {
  const store = createMemoryStore();
  const api = createDemoApi({ now: () => NOW, storage: store });
  await api.updatePreferences({ reading_font: "lora" });
  const again = createDemoApi({ now: () => NOW, storage: store });
  expect((await again.getPreferences()).reading_font).toBe("lora");
});

test("curated feed has a hero and sections", async () => {
  const { api } = setup();
  const feed = await api.getCurated();
  expect(feed.date_label).toBe("Sunday, Oct 4");
  expect(feed.hero.save_ids.length).toBeGreaterThanOrEqual(2);
  expect(feed.hero.query).toBe("cafe");
  expect(feed.sections.length).toBeGreaterThanOrEqual(2);
});

test("the demo curated feed uses the real feed's labels and shapes, and claims nothing it cannot know", async () => {
  const { api } = setup();
  const feed = await api.getCurated();
  // Labels the server can send; the demo's cafes were last saved 12 days ago, so REVISIT, not THIS WEEK.
  expect(["THIS WEEK", "REVISIT", "JUST SAVED", "START HERE"]).toContain(feed.hero.label);
  expect(feed.hero.label).toBe("REVISIT");
  expect(feed.hero.title).toBe(`${feed.hero.save_ids.length} saves about cafe`);
  expect(feed.hero.subtitle).toBe("Food & Places · saved over the last month");
  const everything = JSON.stringify(feed);
  expect(everything).not.toMatch(/never visited|THIS WEEKEND|From your note|Forgotten gems/);
  const titles = feed.sections.map((x) => x.title);
  expect(titles).toContain("Revisit · Dev & Tools");
  expect(titles).toContain("From over a month ago");
  // Every section title is one the server writes: "Revisit · <category>" or the month-ago list.
  for (const t of titles) expect(t).toMatch(/^(Revisit · .+|From over a month ago|Recently saved|No note yet)$/);
  const monthAgo = feed.sections.find((x) => x.title === "From over a month ago")!;
  expect(monthAgo.kind).toBe("list");
  expect(monthAgo.subtitle).toBeNull();
});

test("an empty demo account gets the real feed's START HERE hero and no sections", async () => {
  const { api } = setup();
  await api.deleteAccount();
  const feed = await api.getCurated();
  expect(feed.hero).toMatchObject({ label: "START HERE", save_ids: [], query: "", image_url: null });
  expect(feed.sections).toEqual([]);
});

test("the demo member joined a month ago, not years back", async () => {
  const { api } = setup();
  const me = await api.getMe();
  expect(me.member_since).toBe("2026-09-04");
});

test("demo creators are plainly samples, never names that could be real accounts", async () => {
  const { api } = setup();
  const saves = await api.listSaves({ limit: 100 });
  const creators = saves.map((s) => s.creator).filter((c): c is string => !!c);
  expect(creators.length).toBeGreaterThan(0);
  for (const c of creators) expect(c).toMatch(/^sample\./);
});

test("listSaves can filter by category", async () => {
  const { api } = setup();
  const fitness = await api.listSaves({ category: "Fitness", limit: 100 });
  expect(fitness.length).toBeGreaterThan(0);
  expect(fitness.every((s) => s.category === "Fitness")).toBe(true);
});

test("a partial card can be retried and becomes pending again", async () => {
  const { api, advance } = setup();
  const before = (await api.listSaves({ limit: 100 })).find((s) => s.status === "partial");
  expect(before).toBeDefined();
  // The seeded "Preview unavailable" card says why it could not be completed.
  expect(before!.fail_reason).toBe("fetch_blocked");
  expect(await api.retryEnrichment(before!.id)).toEqual({ status: "queued" });
  const retried = await api.getSave(before!.id);
  expect([retried.status, retried.fail_reason]).toEqual(["pending", null]);
  advance(PENDING_MS + 1);
  expect((await api.getSave(before!.id)).status).toBe("enriched");
});

test("sendHint is a no-op for a known save and NOT_FOUND otherwise", async () => {
  const { api } = setup();
  const [first] = await api.listSaves();
  const before = await api.getSave(first.id);
  await api.sendHint(first.id, { caption: "from the device" });
  expect(await api.getSave(first.id)).toEqual(before);
  expect((await rejection(api.sendHint("nope", {}))).code).toBe("NOT_FOUND");
});

test("retrying an unknown save is NOT_FOUND", async () => {
  const { api } = setup();
  expect((await rejection(api.retryEnrichment("nope"))).code).toBe("NOT_FOUND");
});

test("stacks: a save can be removed and a stack deleted", async () => {
  const { api } = setup();
  const [first] = await api.listStacks();
  const detail = await api.getStack(first.id);
  const saveId = detail.saves[0].id;
  await api.removeFromStack(first.id, saveId);
  const after = await api.getStack(first.id);
  expect(after.saves.map((s) => s.id)).not.toContain(saveId);
  expect(after.save_count).toBe(detail.save_count - 1);
  await api.deleteStack(first.id);
  expect((await api.listStacks()).map((s) => s.id)).not.toContain(first.id);
  expect((await rejection(api.getStack(first.id))).code).toBe("NOT_FOUND");
  // Deleting a stack keeps its saves.
  expect((await api.getSave(saveId)).id).toBe(saveId);
});

test("deleting the account empties the library", async () => {
  const { api } = setup();
  await api.deleteAccount();
  expect(await api.listSaves()).toEqual([]);
  expect(await api.listStacks()).toEqual([]);
});

test("an export is NOT_FOUND until requested, queued briefly, then a JSON file", async () => {
  const { api, advance } = setup();
  expect((await rejection(api.downloadExport())).code).toBe("NOT_FOUND");
  await api.requestExport();
  expect(await api.downloadExport()).toEqual({ status: "queued" });
  advance(EXPORT_MS);
  const out = await api.downloadExport();
  if (out.status !== "ready") throw new Error("expected a ready export");
  expect(out.filename).toMatch(/^lately-export-\d{8}\.json$/);
  const data = JSON.parse(out.json);
  expect(data.saves.length).toBeGreaterThan(0);
  expect(data.saves[0]).toHaveProperty("source_url");
  expect(Array.isArray(data.stacks)).toBe(true);
});

describe("plan", () => {
  test("starts on the free plan with a monthly limit and no expiry", async () => {
    const { api } = setup();
    expect(await api.getMe()).toMatchObject({ plan: "free", plan_expires_at: null, saves_limit: 20 });
    expect(await api.syncPlan()).toEqual({ plan: "free", plan_expires_at: null });
  });

  test("setPlan changes what GET /me and syncPlan report", async () => {
    const { api } = setup();
    api.setPlan("pro", "2027-01-01T00:00:00.000Z");
    expect(api.currentPlan()).toBe("pro");
    expect(await api.getMe()).toMatchObject({ plan: "pro", plan_expires_at: "2027-01-01T00:00:00.000Z", saves_limit: 500 });
    expect(await api.syncPlan()).toEqual({ plan: "pro", plan_expires_at: "2027-01-01T00:00:00.000Z" });
    api.setPlan("max", "2027-01-01T00:00:00.000Z");
    expect(await api.getMe()).toMatchObject({ plan: "max", plan_expires_at: null, saves_limit: 2000 });
    api.setPlan("free");
    expect(await api.syncPlan()).toEqual({ plan: "free", plan_expires_at: null });
  });

  test("the sample over-limit links only trip the limit on the free plan", async () => {
    const { api } = setup();
    expect(await api.createSave("https://www.instagram.com/reel/QUOTA/")).toMatchObject({ status: "waiting" });
    expect((await rejection(api.createSave("https://www.instagram.com/reel/WAITFULL/"))).code).toBe("QUOTA_EXCEEDED");
    api.setPlan("pro");
    expect(await api.createSave("https://www.instagram.com/reel/WAITFULL/")).toMatchObject({ deduped: false, status: "pending" });
  });

  test("waiting saves: listed apart, starred first, not counted, never retried, and Pro makes them cards (#56)", async () => {
    const { api, advance } = setup();
    const before = await api.getMe();
    const first = await api.createSave("https://www.instagram.com/reel/QUOTA/");
    const second = await api.createSave("https://www.instagram.com/p/QUOTA/?x=2");
    expect(first.status).toBe("waiting");
    // Home's list has no waiting saves; the Waiting list has them, oldest first until one is starred.
    expect((await api.listSaves()).map((s) => s.id)).not.toContain(first.reel_id);
    const me = await api.getMe();
    expect(me.waiting_count).toBe(1);
    expect(me.saves_this_month).toBe(before.saves_this_month);
    expect(second.deduped).toBe(true);
    const listed = await api.listWaiting();
    expect(listed.map((s) => [s.id, s.status, s.title])).toEqual([[first.reel_id, "waiting", null]]);
    expect((await api.setStarred(first.reel_id, true)).starred).toBe(true);
    expect((await rejection(api.retryEnrichment(first.reel_id))).code).toBe("NOT_FOUND");
    api.setPlan("pro");
    expect(await api.listWaiting()).toEqual([]);
    expect((await api.getSave(first.reel_id)).status).toBe("pending");
    advance(PENDING_MS);
    expect((await api.getSave(first.reel_id)).status).toBe("enriched");
  });

  test("deleting the account drops back to the free plan", async () => {
    const { api } = setup();
    api.setPlan("pro");
    await api.deleteAccount();
    expect(api.currentPlan()).toBe("free");
  });
});

test("listCategories counts the finished saves in each category, in the app's order", async () => {
  const { api } = setup();
  const counts = await api.listCategories();
  const all = await api.listSaves({ limit: 100 });
  expect(counts.length).toBeGreaterThan(0);
  expect(counts.map((c) => c.category)).toEqual(CATEGORIES.filter((c) => counts.some((x) => x.category === c)));
  for (const { category, count } of counts) {
    expect(count).toBe(all.filter((s) => s.category === category).length);
    expect(count).toBeGreaterThan(0);
  }
  // A new save has no category while it is pending.
  const total = counts.reduce((n, c) => n + c.count, 0);
  await api.createSave("https://www.instagram.com/reel/NEW123/");
  expect((await api.listCategories()).reduce((n, c) => n + c.count, 0)).toBe(total);
  await api.deleteAccount();
  expect(await api.listCategories()).toEqual([]);
});

test("renameStack renames a stack (trimmed) and keeps its saves", async () => {
  const { api } = setup();
  const [first] = await api.listStacks();
  const renamed = await api.renameStack(first.id, "  Weekend eats ");
  expect([renamed.id, renamed.name, renamed.save_count]).toEqual([first.id, "Weekend eats", first.save_count]);
  expect((await api.getStack(first.id)).name).toBe("Weekend eats");
  expect((await rejection(api.renameStack("nope", "x"))).code).toBe("NOT_FOUND");
});

describe("Instagram link", () => {
  test("starts unlinked, links on the second look after a code is made, and unlinks", async () => {
    const { api } = setup();
    const off = { enabled: true, handle: "lately.app", linked: false, linked_at: null, code: null, code_expires_at: null };
    expect(await api.getInstagramLink()).toEqual(off);
    expect(await api.getInstagramLink()).toEqual(off);

    const made = await api.createInstagramCode();
    expect(made.code).toMatch(/^LATELY-[2-9A-HJ-NP-Z]{6}$/);
    expect(Date.parse(made.code_expires_at!) - NOW).toBe(INSTAGRAM_CODE_MS);
    expect(made.linked).toBe(false);

    // First look: still waiting for the message. Second look: the person sent it.
    expect(await api.getInstagramLink()).toMatchObject({ linked: false, code: made.code });
    const linked = await api.getInstagramLink();
    expect(linked).toMatchObject({ linked: true, code: null, code_expires_at: null, handle: "lately.app" });
    expect(linked.linked_at).not.toBeNull();

    await api.unlinkInstagram();
    expect(await api.getInstagramLink()).toEqual(off);
  });
});

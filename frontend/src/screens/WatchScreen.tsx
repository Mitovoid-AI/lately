import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, FlatList, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Save } from "../api/contract";
import { useApi } from "../api/index";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { StackPicker } from "../components/detail/StackPicker";
import { Icon } from "../components/Icon";
import { Collapse, useLeaving } from "../components/motion/Collapse";
import { PressableScale } from "../components/motion/PressableScale";
import { Sheet } from "../components/Sheet";
import { useToast } from "../components/Toast";
import { WatchItem, type WatchActions } from "../components/watch/WatchItem";
import { useCategoryCounts, useSaves } from "../hooks/useSaves";
import { haptic } from "../lib/haptics";
import { displayLink } from "../lib/instagram";
import { removeSaveFromCaches } from "../lib/optimisticDelete";
import { refreshSaveViews } from "../lib/queryClient";
import { shareOrCopy } from "../lib/share";
import { deviceStore, type KeyValueStore } from "../lib/storage";
import { modeLabel, NEWEST, readResume, shuffled, writeResume, type WatchMode } from "../lib/watch";
import { useTheme } from "../theme/ThemeProvider";

/** A different shuffle every time the app starts (taken once, outside any render). */
const SESSION_SEED = Math.floor(Math.random() * 1e9);

/** True while the app is in front: a player in the background is paused (unmounted). */
function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setActive(s === "active"));
    return () => sub?.remove();
  }, []);
  return active;
}

/** The saves for an order: the Home list (newest, shuffled), one category, or one stack. */
function useWatchSaves(mode: WatchMode, seed: number) {
  const api = useApi();
  const all = useSaves(mode.kind === "category" ? mode.category : undefined);
  const stack = useQuery({
    queryKey: ["stack", mode.kind === "stack" ? mode.id : ""],
    queryFn: () => api.getStack(mode.kind === "stack" ? mode.id : ""),
    enabled: mode.kind === "stack",
  });
  const saves = useMemo(() => {
    const list = mode.kind === "stack" ? (stack.data?.saves ?? []) : all.saves;
    // Not cards yet: nothing to watch or read.
    const watchable = list.filter((s) => s.status !== "waiting");
    return mode.kind === "shuffle" ? shuffled(watchable, seed) : watchable;
  }, [mode.kind, stack.data, all.saves, seed]);
  const loading = mode.kind === "stack" ? stack.isLoading : all.isLoading;
  return { saves, loading, more: mode.kind === "stack" ? () => {} : all.fetchNextPage };
}

/**
 * Watch: the person's own saves, full screen, one under the other; swipe up for the next. The
 * page on screen plays in Instagram's embed player (a tap starts it); there is only ever one
 * player, and it goes away when the page scrolls off, the tab loses focus or the app goes to the
 * background. Orders: newest (default), shuffle, a category or a stack. Where the person stopped
 * is kept on this phone only; the server never hears what was watched.
 */
export function WatchScreen({ store = deviceStore }: { store?: KeyValueStore }) {
  const { colors } = useTheme();
  const router = useRouter();
  const api = useApi();
  const queryClient = useQueryClient();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const appActive = useAppActive();
  const [mode, setMode] = useState<WatchMode>(NEWEST);
  const [seed, setSeed] = useState(SESSION_SEED);
  const { saves, loading, more } = useWatchSaves(mode, seed);
  const [height, setHeight] = useState(0);
  // The page the person swiped to, for the order it was in (another order starts afresh).
  const [swiped, setSwiped] = useState<{ mode: string; index: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [stackFor, setStackFor] = useState<Save | null>(null);
  const [deleting, setDeleting] = useState<Save | null>(null);
  const fold = useLeaving();
  const listRef = useRef<FlatList<Save>>(null);
  const categories = useCategoryCounts().data ?? [];
  const stacks = useQuery({ queryKey: ["stacks"], queryFn: () => api.listStacks(), enabled: picking });

  // Where the person stopped in this order (this phone only): the pager opens on that page.
  const modeId = JSON.stringify(mode);
  const [resume, setResume] = useState<{ mode: string; id: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    void readResume(store, mode).then((id) => {
      if (live) setResume({ mode: modeId, id });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modeId, store]);
  const resumeReady = resume?.mode === modeId || mode.kind === "shuffle";
  const startAt = useMemo(() => {
    if (!resumeReady || !resume?.id) return 0;
    return Math.max(0, saves.findIndex((s) => s.id === resume.id));
  }, [resumeReady, resume, saves]);
  const active = swiped?.mode === modeId ? swiped.index : startAt;

  const current = saves[active];
  useEffect(() => {
    if (current) void writeResume(store, mode, current.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, modeId, store]);

  const onSettle = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!height) return;
      const next = Math.max(0, Math.min(saves.length - 1, Math.round(e.nativeEvent.contentOffset.y / height)));
      setSwiped({ mode: modeId, index: next });
    },
    [height, saves.length, modeId],
  );

  const actions: WatchActions = useMemo(
    () => ({
      onOpenCard: (s) => router.push(`/reel/${s.id}`),
      onAddToStack: (s) => setStackFor(s),
      onShare: async (s) => {
        const how = await shareOrCopy({ title: s.title ?? displayLink(s.source_url), url: s.source_url });
        if (how === "copied") toast.show("Link copied");
      },
      onDelete: (s) => setDeleting(s),
    }),
    [router, toast],
  );

  // Optimistic (UX-11): the page shrinks away as soon as the delete is confirmed and the next
  // one takes its place; if the request fails the save comes back and a toast says so.
  async function remove() {
    if (!deleting) return;
    const save = deleting;
    setDeleting(null);
    haptic.medium();
    const request = api.deleteSave(save.id);
    await fold.leave(save.id);
    const restore = removeSaveFromCaches(queryClient, save.id);
    try {
      await request;
      void refreshSaveViews(queryClient);
      toast.show("Deleted");
    } catch {
      restore();
      haptic.error();
      toast.show("Couldn't delete. Try again.");
    }
  }

  function choose(next: WatchMode) {
    // Each Shuffle is a new order.
    if (next.kind === "shuffle") setSeed((s) => s + 1);
    setMode(next);
    setPicking(false);
  }

  const option = (key: string, label: string, next: WatchMode, selected: boolean) => (
    <PressableScale
      key={key}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => choose(next)}
      scaleTo={1}
      highlightColor={colors.raised}
      className="-mx-2 min-h-12 flex-row items-center rounded-xl px-2 py-2"
    >
      <Text className="flex-1 font-sans-medium text-body text-ink">{label}</Text>
      {selected ? <Icon name="check" size={20} color={colors.accentText} /> : null}
    </PressableScale>
  );

  return (
    <View
      testID="watch-screen"
      className="flex-1"
      style={{ backgroundColor: "#000" }}
      onLayout={(e) => setHeight(Math.round(e.nativeEvent.layout.height))}
    >
      {height > 0 && saves.length > 0 && resumeReady ? (
        <FlatList
          // A new order is a new pager, opened where the person last stopped in it.
          key={mode.kind === "shuffle" ? `shuffle:${seed}` : modeId}
          ref={listRef}
          testID="watch-pager"
          initialScrollIndex={startAt}
          data={saves}
          keyExtractor={(s) => s.id}
          pagingEnabled
          showsVerticalScrollIndicator={false}
          getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
          windowSize={3}
          initialNumToRender={2}
          maxToRenderPerBatch={2}
          removeClippedSubviews
          onMomentumScrollEnd={onSettle}
          onEndReached={more}
          onEndReachedThreshold={2}
          extraData={`${active}:${focused}:${appActive}:${[...fold.leaving].join()}`}
          renderItem={({ item, index }) => (
            <Collapse mode="shrink" leaving={fold.leaving.has(item.id)} onGone={() => fold.gone(item.id)}>
              <WatchItem save={item} height={height} live={focused && appActive && index === active} near={Math.abs(index - active) <= 1} actions={actions} />
            </Collapse>
          )}
        />
      ) : (
        <View className="flex-1 items-center justify-center px-8">
          <Icon name="smart-display" size={40} color={colors.onMedia} />
          <Text className="mt-3 text-center font-sans text-body text-on-media">
            {loading ? "Loading your reels" : "Nothing to watch yet. Reels you save show up here."}
          </Text>
        </View>
      )}

      <View pointerEvents="box-none" className="absolute left-0 right-0 flex-row items-center px-4" style={{ top: insets.top + 8 }}>
        <Text accessibilityRole="header" className="flex-1 font-sans-semibold text-body text-on-media">
          Watch
        </Text>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`Order: ${modeLabel(mode)}. Change it`}
          onPress={() => setPicking(true)}
          scaleTo={0.95}
          className="min-h-10 flex-row items-center rounded-full px-3"
          style={{ backgroundColor: colors.scrim }}
        >
          <Icon name="tune" size={18} color={colors.onMedia} />
          <Text className="ml-1.5 font-sans-semibold text-meta text-on-media">{modeLabel(mode)}</Text>
        </PressableScale>
      </View>

      <Sheet visible={picking} onClose={() => setPicking(false)}>
        <Text accessibilityRole="header" className="font-display text-display-md text-ink">
          Watch in this order
        </Text>
        <View className="mt-3">
          {option("newest", "Newest", NEWEST, mode.kind === "newest")}
          {option("shuffle", "Shuffle", { kind: "shuffle" }, mode.kind === "shuffle")}
          {categories.length ? <Text className="mt-3 font-sans-semibold text-meta text-ink-2">By category</Text> : null}
          {categories.map((c) =>
            option(`c:${c.category}`, c.category, { kind: "category", category: c.category }, mode.kind === "category" && mode.category === c.category),
          )}
          {stacks.data?.length ? <Text className="mt-3 font-sans-semibold text-meta text-ink-2">By stack</Text> : null}
          {(stacks.data ?? []).map((st) =>
            option(`s:${st.id}`, st.name, { kind: "stack", id: st.id, name: st.name }, mode.kind === "stack" && mode.id === st.id),
          )}
        </View>
      </Sheet>

      <StackPicker visible={!!stackFor} saveId={stackFor?.id ?? ""} onClose={() => setStackFor(null)} />

      <ConfirmDialog
        visible={!!deleting}
        title="Delete this save?"
        message="Its card and note leave your saves and stacks. The reel stays on Instagram."
        confirmLabel="Delete"
        onConfirm={remove}
        onCancel={() => setDeleting(null)}
      />
    </View>
  );
}

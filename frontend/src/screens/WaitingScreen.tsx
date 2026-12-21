import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";

import type { Save } from "../api/contract";
import { useApi } from "../api/index";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { IconButton } from "../components/motion/IconButton";
import { Collapse, useLeaving } from "../components/motion/Collapse";
import { PressableScale } from "../components/motion/PressableScale";
import { SwipeRow } from "../components/motion/SwipeRow";
import { cardTitle } from "../components/ReelCard";
import { SubScreen } from "../components/settings/SubScreen";
import { Skeleton, SkeletonGroup } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { useNow } from "../hooks/useNow";
import { useMe } from "../hooks/useSaves";
import { relativeShort } from "../lib/dates";
import { haptic } from "../lib/haptics";
import { removeSaveFromCaches } from "../lib/optimisticDelete";
import { refreshSaveViews } from "../lib/queryClient";
import { readyWhen } from "../lib/waiting";
import { useTheme } from "../theme/ThemeProvider";
import { TABULAR } from "../theme/typography";

/** Under ["saves"], so everything that refreshes the saves (a save, a delete) refreshes this too. */
export const WAITING_KEY = ["saves", "waiting"] as const;

/** The order they become cards: starred first, then oldest first (the server's order). */
const byTurn = (a: Save, b: Save) =>
  Number(!!b.starred) - Number(!!a.starred) || Date.parse(a.created_at) - Date.parse(b.created_at);

/**
 * Reels kept past the month's saves (#56): none of them is a card yet. Each shows its caption
 * (from an Instagram message) or its link, with a lock; a star moves it to the front of the queue,
 * and it can be deleted. They become cards on the 1st, starred first, or (from free) now with Pro.
 */
export function WaitingScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const api = useApi();
  const queryClient = useQueryClient();
  const toast = useToast();
  const now = useNow();
  const me = useMe().data;
  const waiting = useQuery({ queryKey: WAITING_KEY, queryFn: () => api.listWaiting() });
  const [removing, setRemoving] = useState<Save | null>(null);
  const { leaving, leave, gone } = useLeaving();
  const saves = waiting.data ?? [];
  const paid = !!me && me.plan !== "free";

  async function star(save: Save) {
    const next = !save.starred;
    haptic.selection();
    const before = queryClient.getQueryData<Save[]>(WAITING_KEY);
    // The star and the new order show at once; a failure puts both back.
    queryClient.setQueryData<Save[]>(WAITING_KEY, (old) =>
      old?.map((s) => (s.id === save.id ? { ...s, starred: next } : s)).sort(byTurn),
    );
    try {
      await api.setStarred(save.id, next);
    } catch {
      queryClient.setQueryData(WAITING_KEY, before);
      haptic.error();
      toast.show("Couldn't change that. Try again.");
    }
  }

  // Optimistic (UX-11): the row folds away the moment the delete is confirmed while the
  // request runs; if it fails the row comes back and a toast says so.
  async function remove() {
    if (!removing) return;
    const save = removing;
    setRemoving(null);
    haptic.medium();
    const request = api.deleteSave(save.id);
    await leave(save.id);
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

  let list;
  if (waiting.isLoading) {
    list = (
      <SkeletonGroup label="Loading waiting reels" style={{ marginTop: 16, gap: 8 }}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} style={{ height: 64, borderRadius: 20 }} />
        ))}
      </SkeletonGroup>
    );
  } else if (waiting.isError && !waiting.data) {
    list = (
      <View className="mt-6 items-center">
        <Text accessibilityLiveRegion="polite" className="text-center font-sans-semibold text-body text-ink">
          Couldn&apos;t load your waiting reels
        </Text>
        <Button title="Try again" variant="secondary" onPress={() => waiting.refetch()} loading={waiting.isRefetching} className="mt-4 w-full" />
      </View>
    );
  } else if (saves.length === 0) {
    list = (
      <Text className="mt-6 font-sans text-body text-ink-2">
        Nothing is waiting. Reels you save after this month&apos;s free saves are used up wait here until they can
        become cards.
      </Text>
    );
  } else {
    list = (
      <View className="mt-4 gap-2">
        {saves.map((s) => {
          const title = cardTitle(s);
          return (
            <Collapse key={s.id} leaving={leaving.has(s.id)} onGone={() => gone(s.id)}>
              <SwipeRow
                testID={`swipe-${s.id}`}
                radius={20}
                actions={[
                  {
                    key: "star",
                    label: s.starred ? "Unstar" : "Star",
                    icon: s.starred ? "star-border" : "star",
                    color: colors.accentText,
                    background: colors.warm,
                    onPress: () => star(s),
                  },
                  { key: "delete", label: "Delete", icon: "delete-outline", color: colors.danger, background: colors.dangerSoft, onPress: () => setRemoving(s) },
                ]}
              >
                <View className="flex-row items-center rounded-[20px] border border-hairline bg-card pr-1">
                  <PressableScale
                    accessibilityRole="button"
                    accessibilityLabel={`${title}, waiting${s.starred ? ", starred" : ""}, saved ${relativeShort(s.created_at, now)}`}
                    onPress={() => router.push(`/reel/${s.id}`)}
                    scaleTo={0.98}
                    highlightColor={colors.raised}
                    containerClassName="flex-1"
                    // Concentric: the 20 corner is the lock tile's 8 plus the 12 of padding around it.
                    className="min-h-16 flex-row items-center rounded-[20px] py-2 pl-3 pr-2"
                  >
                    <View className="h-11 w-11 items-center justify-center rounded-lg bg-raised">
                      <Icon name="lock-outline" size={20} color={colors.ink2} />
                    </View>
                    <View className="ml-3 flex-1">
                      <Text numberOfLines={2} className="font-sans-medium text-body text-ink">
                        {title}
                      </Text>
                      <Text className="font-sans text-meta text-ink-2">{relativeShort(s.created_at, now)}</Text>
                    </View>
                  </PressableScale>
                  <IconButton
                    icon={s.starred ? "star" : "star-border"}
                    size={22}
                    color={s.starred ? colors.accentText : colors.ink2}
                    label={s.starred ? `Unstar ${title}` : `Star ${title}: make it a card first`}
                    onPress={() => star(s)}
                  />
                  <IconButton icon="delete-outline" size={22} color={colors.ink2} label={`Delete ${title}`} onPress={() => setRemoving(s)} />
                </View>
              </SwipeRow>
            </Collapse>
          );
        })}
      </View>
    );
  }

  return (
    <SubScreen title="Waiting" backTo="/">
      <Text accessibilityRole="header" className="font-display text-display-lg text-ink">
        Waiting reels
      </Text>
      <Text className="mt-2 font-sans text-body text-ink-2">
        {paid
          ? `Past this month's saves on your plan, so they're not cards yet. They become cards ${readyWhen(me?.resets_on)}, starred ones first.`
          : `Past this month's free saves, so they're not cards yet. They become cards ${readyWhen(me?.resets_on)}, starred ones first.`}
      </Text>
      {me && saves.length > 0 ? (
        <Text className="mt-1 font-sans text-meta text-ink-2" style={TABULAR}>{`${saves.length} of ${me.waiting_limit ?? 100} can wait`}</Text>
      ) : null}
      {!paid && saves.length > 0 ? (
        <Button title="Make them all cards now with Pro" onPress={() => router.push("/pro")} className="mt-4" />
      ) : null}
      {list}
      <ConfirmDialog
        visible={!!removing}
        title="Delete this waiting reel?"
        message="It won't become a card. The reel stays on Instagram."
        confirmLabel="Delete"
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
      />
    </SubScreen>
  );
}

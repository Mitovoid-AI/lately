import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { RefreshControl, Text, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, useAnimatedScrollHandler, useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ApiError, type Save, type StackDetail } from "../api/contract";
import { useApi } from "../api/index";
import { AddSavesSheet } from "../components/AddSavesSheet";
import { AutoBadge } from "../components/AutoBadge";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ErrorState } from "../components/ErrorState";
import { HEADER_HEIGHT, ScrollHairline } from "../components/Header";
import { Icon } from "../components/Icon";
import { Collapse, useLeaving } from "../components/motion/Collapse";
import { IconButton } from "../components/motion/IconButton";
import { PressableScale } from "../components/motion/PressableScale";
import { Reveal, useEntranceWindow } from "../components/motion/Reveal";
import { RollingText } from "../components/motion/RollingText";
import { NewStackForm } from "../components/NewStackForm";
import { cardTitle, ReelCard } from "../components/ReelCard";
import { Sheet } from "../components/Sheet";
import { Skeleton, SkeletonGrid } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { useNow } from "../hooks/useNow";
import { pollWhilePending } from "../hooks/useSaves";
import { GRID_GAP, GRID_MAX_WIDTH, GRID_SIDE, gridLayout } from "../lib/grid";
import { haptic } from "../lib/haptics";
import { goBack } from "../lib/navigation";
import { DURATION } from "../theme/motion";
import { useTheme } from "../theme/ThemeProvider";
import { savesCount } from "./StacksScreen";

/** Under an auto stack's name (#58): what Lately does with it and how to stop it. */
export const AUTO_NOTE = "Lately made this from your cards and adds new ones that fit. Keep it to stop that.";

// The menu turning into the rename form: the form dissolves in while the sheet eases to fit.
const MODE_IN = FadeIn.duration(DURATION.state);

export function StackDetailScreen() {
  const { colors } = useTheme();
  const { id = "" } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const api = useApi();
  const queryClient = useQueryClient();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const now = useNow();
  const stack = useQuery({
    queryKey: ["stack", id],
    queryFn: () => api.getStack(id),
    refetchInterval: (q) => pollWhilePending(q.state.data?.saves),
  });
  const [editing, setEditing] = useState(false);
  // "Add saves": several of the person's saves into this stack at once.
  const [adding, setAdding] = useState(false);
  // More: Rename (the menu turns into the name form) and Delete stack.
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { columns, itemWidth } = gridLayout(width);
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler({ onScroll: (e) => scrollY.set(e.contentOffset.y) });
  const entrance = useEntranceWindow(id, !stack.isLoading);

  // Tiles being removed from the stack, shrinking away before the grid closes up.
  const { leaving, leave, gone: folded } = useLeaving();
  const remove = useCallback(
    async (save: Save) => {
      // The card shrinks away at once (the request runs meanwhile), then the grid closes up;
      // a failure brings it back.
      haptic.light();
      const request = api.removeFromStack(id, save.id);
      await leave(save.id);
      const key = ["stack", id];
      const before = queryClient.getQueryData<StackDetail>(key);
      queryClient.setQueryData<StackDetail>(key, (old) =>
        old
          ? { ...old, saves: old.saves.filter((s) => s.id !== save.id), save_count: Math.max(0, old.save_count - 1) }
          : old,
      );
      try {
        await request;
        queryClient.invalidateQueries({ queryKey: ["stacks"] });
      } catch {
        queryClient.setQueryData(key, before);
        haptic.error();
        toast.show("Couldn't remove it. Try again.");
      }
    },
    [api, id, queryClient, toast, leave],
  );

  async function keepStack() {
    try {
      const kept = await api.keepStack(id);
      haptic.success();
      queryClient.setQueryData<StackDetail>(["stack", id], (old) => (old ? { ...old, kind: kept.kind } : old));
      queryClient.invalidateQueries({ queryKey: ["stacks"] });
      setMenuOpen(false);
      toast.show("Kept. Lately won't add to it anymore.");
    } catch {
      haptic.error();
      toast.show("Couldn't keep it. Try again.");
    }
  }

  async function deleteStack() {
    if (deleting) return;
    setDeleting(true);
    try {
      await api.deleteStack(id);
      haptic.medium();
      setConfirmOpen(false);
      queryClient.removeQueries({ queryKey: ["stack", id], exact: true });
      queryClient.invalidateQueries({ queryKey: ["stacks"] });
      queryClient.invalidateQueries({ queryKey: ["me"] });
      toast.show("Stack deleted");
      // Back to the Stacks tab already underneath, not a second copy of the tabs on top.
      router.dismissTo("/stacks");
    } catch {
      haptic.error();
      toast.show("Couldn't delete the stack. Try again.");
    } finally {
      setDeleting(false);
    }
  }

  const renderItem = useCallback(
    ({ item, index }: { item: Save; index: number }) => (
      <Reveal index={index} enabled={entrance} style={{ width: itemWidth }}>
        <Collapse mode="shrink" leaving={leaving.has(item.id)} onGone={() => folded(item.id)}>
          <ReelCard save={item} now={now} href={`/reel/${item.id}`} />
          {editing ? (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`Remove ${cardTitle(item)} from this stack`}
              onPress={() => remove(item)}
              scaleTo={0.9}
              // Top-left: the card's category badge sits top-right.
              containerStyle={{ position: "absolute", top: 8, left: 8 }}
              className="h-9 w-9 items-center justify-center rounded-full border border-hairline bg-card"
            >
              <Icon name="remove-circle-outline" size={20} color={colors.danger} />
            </PressableScale>
          ) : null}
        </Collapse>
      </Reveal>
    ),
    [entrance, itemWidth, now, editing, remove, colors, leaving, folded],
  );

  const gone = stack.error instanceof ApiError && stack.error.code === "NOT_FOUND";
  const data = stack.data;

  return (
    <View className="flex-1 bg-canvas" style={{ paddingTop: insets.top }}>
      <View className="flex-row items-center px-1" style={{ height: HEADER_HEIGHT }}>
        <IconButton icon="arrow-back" size={24} color={colors.ink} label="Back" onPress={() => goBack(router, "/stacks")} />
        <Text numberOfLines={1} maxFontSizeMultiplier={1.3} className="flex-1 font-sans-semibold text-body text-ink">
          Stacks
        </Text>
        {data ? (
          <>
            <IconButton icon="add" size={24} color={colors.ink} label="Add saves" onPress={() => setAdding(true)} />
            {data.saves.length > 0 ? (
              <PressableScale
                accessibilityRole="button"
                onPress={() => setEditing((e) => !e)}
                scaleTo={0.95}
                highlightColor={colors.raised}
                className="h-10 justify-center rounded-full px-3"
              >
                <Text className="font-sans-semibold text-body text-ink">{editing ? "Done" : "Edit"}</Text>
              </PressableScale>
            ) : null}
            <IconButton
              icon="more-vert"
              label="More"
              onPress={() => {
                setRenaming(false);
                setMenuOpen(true);
              }}
            />
          </>
        ) : null}
        <ScrollHairline scrollY={scrollY} />
      </View>
      {stack.isLoading ? (
        <View>
          <View className="w-full self-center px-4 pb-5 pt-5" style={{ maxWidth: GRID_MAX_WIDTH }}>
            <Skeleton style={{ height: 30, width: "60%", borderRadius: 8 }} />
            <Skeleton style={{ marginTop: 10, height: 12, width: 64, borderRadius: 6 }} />
          </View>
          <SkeletonGrid columns={columns} itemWidth={itemWidth} />
        </View>
      ) : !data ? (
        gone ? (
          <ErrorState icon="search-off" title="This stack isn't here anymore" body="It may have been deleted." />
        ) : (
          <ErrorState title="Couldn't load this stack" onRetry={() => stack.refetch()} retrying={stack.isRefetching} />
        )
      ) : (
        <Animated.FlatList
          key={`stack-${columns}`}
          data={data.saves}
          keyExtractor={(s: Save) => s.id}
          numColumns={columns}
          columnWrapperStyle={{ gap: GRID_GAP, paddingHorizontal: GRID_SIDE, alignSelf: "center", width: "100%", maxWidth: GRID_MAX_WIDTH }}
          contentContainerStyle={{ paddingBottom: insets.bottom + 32, gap: GRID_GAP }}
          onScroll={onScroll}
          scrollEventThrottle={16}
          ListHeaderComponent={
            <Reveal style={{ width: "100%", maxWidth: GRID_MAX_WIDTH, alignSelf: "center" }}>
              <View className="px-4 pt-5">
                {data.kind === "auto" ? <AutoBadge className="mb-2" /> : null}
                <Text accessibilityRole="header" className="font-display text-display-lg text-ink">
                  {data.name}
                </Text>
                <View className="mt-1">
                  <RollingText className="font-sans text-meta text-ink-2" text={savesCount(data.save_count)} />
                </View>
                {data.kind === "auto" ? (
                  <Text className="mt-2 font-sans text-meta text-ink-2">{AUTO_NOTE}</Text>
                ) : null}
              </View>
            </Reveal>
          }
          ListEmptyComponent={
            <Reveal index={1}>
              <View className="items-center px-6 pt-10">
                <Text className="text-center font-sans text-body text-ink-2">
                  {"No saves here yet. Add some from your saves, or open a card and tap Add to stack."}
                </Text>
                <Button title="Add saves" icon="add" onPress={() => setAdding(true)} className="mt-5 w-full max-w-[320px]" />
              </View>
            </Reveal>
          }
          renderItem={renderItem}
          extraData={leaving}
          refreshControl={
            <RefreshControl
              refreshing={stack.isRefetching}
              onRefresh={() => {
                haptic.light();
                stack.refetch();
              }}
              tintColor={colors.accentText}
              colors={[colors.accentText]}
              progressBackgroundColor={colors.card}
            />
          }
        />
      )}

      <Sheet visible={menuOpen} fluid onClose={() => setMenuOpen(false)}>
        {renaming && data ? (
          <Animated.View key="rename" entering={MODE_IN}>
            <NewStackForm
              stack={data}
              onCreated={() => {
                haptic.success();
                setMenuOpen(false);
                toast.show("Stack renamed");
              }}
            />
          </Animated.View>
        ) : (
          <View className="pb-2">
            {data?.kind === "auto" ? (
              <PressableScale
                accessibilityRole="button"
                onPress={keepStack}
                scaleTo={1}
                highlightColor={colors.raised}
                className="-mx-2 min-h-12 flex-row items-center rounded-xl px-2 py-2"
              >
                <Icon name="check-circle-outline" size={22} color={colors.ink} />
                <Text className="ml-3 font-sans-medium text-body text-ink">Keep as a normal stack</Text>
              </PressableScale>
            ) : null}
            <PressableScale
              accessibilityRole="button"
              onPress={() => setRenaming(true)}
              scaleTo={1}
              highlightColor={colors.raised}
              className="-mx-2 min-h-12 flex-row items-center rounded-xl px-2 py-2"
            >
              <Icon name="edit" size={22} color={colors.ink} />
              <Text className="ml-3 font-sans-medium text-body text-ink">Rename</Text>
            </PressableScale>
            <PressableScale
              accessibilityRole="button"
              onPress={() => {
                setMenuOpen(false);
                setConfirmOpen(true);
              }}
              scaleTo={1}
              highlightColor={colors.dangerSoft}
              className="-mx-2 min-h-12 flex-row items-center rounded-xl px-2 py-2"
            >
              <Icon name="delete-outline" size={22} color={colors.danger} />
              <Text className="ml-3 font-sans-medium text-body text-danger">Delete stack</Text>
            </PressableScale>
          </View>
        )}
      </Sheet>

      {data ? (
        <AddSavesSheet
          visible={adding}
          stackId={id}
          stackName={data.name}
          inStack={data.saves.map((s) => s.id)}
          onClose={() => setAdding(false)}
        />
      ) : null}

      <ConfirmDialog
        visible={confirmOpen}
        title={`Delete “${data?.name ?? "this stack"}”?`}
        message={
          data?.kind === "auto"
            ? "The stack goes away and Lately won't make it again; the saves in it stay."
            : "The stack goes away; the saves in it stay."
        }
        confirmLabel="Delete"
        busy={deleting}
        onConfirm={deleteStack}
        onCancel={() => setConfirmOpen(false)}
      />
    </View>
  );
}

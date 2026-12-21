import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { FlatList, Text, useWindowDimensions, View } from "react-native";

import type { Save } from "../api/contract";
import { useApi } from "../api/index";
import { useSaves } from "../hooks/useSaves";
import { countOf } from "../lib/counts";
import { haptic } from "../lib/haptics";
import { useTheme } from "../theme/ThemeProvider";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { PressableScale } from "./motion/PressableScale";
import { cardTitle } from "./ReelCard";
import { Sheet } from "./Sheet";
import { Skeleton, SkeletonGroup } from "./Skeleton";
import { Thumb } from "./Thumb";
import { useToast } from "./Toast";

/**
 * "Add saves" on a stack: the person's saves that are not in the stack yet, newest first, with a
 * check circle each. Tap any number, then "Add N saves" puts them in the stack in one call (the
 * first picked lands on top). The list pages in as it scrolls, like Home.
 */
export function AddSavesSheet({
  visible,
  stackId,
  stackName,
  inStack,
  onClose,
}: {
  visible: boolean;
  stackId: string;
  stackName: string;
  /** Ids already in the stack: left out of the list. */
  inStack: readonly string[];
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const api = useApi();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { height } = useWindowDimensions();
  const all = useSaves();
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  // Closing forgets the picks, so every opening starts with nothing picked.
  function close() {
    setPicked([]);
    onClose();
  }

  const candidates = useMemo(() => {
    const skip = new Set(inStack);
    return all.saves.filter((s) => !skip.has(s.id));
  }, [all.saves, inStack]);

  function toggle(id: string) {
    haptic.selection();
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  }

  async function add() {
    if (inFlight.current || picked.length === 0) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await api.addManyToStack(stackId, picked);
      haptic.success();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["stack", stackId] }),
        queryClient.invalidateQueries({ queryKey: ["stacks"] }),
      ]);
      toast.show(`Added ${countOf(picked.length, "save")} to ${stackName}`);
      close();
    } catch {
      haptic.error();
      toast.show("Couldn't add them. Try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const renderItem = ({ item }: { item: Save }) => {
    const on = picked.includes(item.id);
    const title = cardTitle(item);
    return (
      <PressableScale
        accessibilityRole="checkbox"
        accessibilityLabel={title}
        accessibilityState={{ checked: on }}
        onPress={() => toggle(item.id)}
        scaleTo={1}
        highlightColor={colors.raised}
        // Concentric: the 16 corner is the thumbnail's 8 plus the 8 of padding around it.
        className="-mx-2 min-h-16 flex-row items-center rounded-2xl px-2 py-2"
      >
        <View style={{ width: 44 }}>
          <Thumb uri={item.thumbnail_url} aspect={1} radius={8} />
        </View>
        <Text numberOfLines={2} className="ml-3 flex-1 font-sans-medium text-body text-ink">
          {title}
        </Text>
        <View className="ml-2">
          <Icon
            name={on ? "check-circle" : "radio-button-unchecked"}
            size={24}
            color={on ? colors.accentText : colors.ink3}
          />
        </View>
      </PressableScale>
    );
  };

  return (
    <Sheet visible={visible} onClose={close}>
      <Text accessibilityRole="header" className="font-display text-display-md text-ink">
        Add saves
      </Text>
      <Text className="mt-1 font-sans text-meta text-ink-2">{`To ${stackName}`}</Text>
      {all.isLoading ? (
        <SkeletonGroup label="Loading your saves" style={{ marginTop: 12, gap: 8 }}>
          {[0, 1, 2].map((i) => (
            <View key={i} className="h-16 flex-row items-center">
              <Skeleton style={{ width: 44, height: 44, borderRadius: 8 }} />
              <Skeleton style={{ marginLeft: 12, height: 14, width: "55%", borderRadius: 7 }} />
            </View>
          ))}
        </SkeletonGroup>
      ) : all.isError ? (
        <View className="mt-3 items-center py-2">
          <Text accessibilityLiveRegion="polite" className="text-center font-sans-semibold text-body text-ink">
            Couldn&apos;t load your saves
          </Text>
          <Button
            title="Try again"
            variant="secondary"
            onPress={() => all.refetch()}
            loading={all.isRefetching}
            className="mt-4 w-full"
          />
        </View>
      ) : candidates.length === 0 ? (
        <Text className="mt-4 font-sans text-body text-ink-2">
          {all.saves.length === 0 ? "You haven't saved any reels yet." : "Every save is already in this stack."}
        </Text>
      ) : (
        <FlatList
          data={candidates}
          keyExtractor={(s) => s.id}
          renderItem={renderItem}
          extraData={picked}
          onEndReached={all.fetchNextPage}
          onEndReachedThreshold={0.5}
          style={{ maxHeight: Math.max(240, height * 0.55), marginTop: 12 }}
          keyboardShouldPersistTaps="handled"
        />
      )}
      <Button
        title={picked.length ? `Add ${countOf(picked.length, "save")}` : "Add saves"}
        rollingTitle
        onPress={add}
        disabled={picked.length === 0}
        loading={busy}
        className="mt-4"
      />
    </Sheet>
  );
}

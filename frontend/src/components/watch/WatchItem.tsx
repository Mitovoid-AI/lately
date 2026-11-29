import { useQuery } from "@tanstack/react-query";
import { memo, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";

import type { Save } from "../../api/contract";
import { useApi } from "../../api/index";
import { embedUrl } from "../../lib/watch";
import { useTheme } from "../../theme/ThemeProvider";
import { Button } from "../Button";
import { Icon, type IconName } from "../Icon";
import { PressableScale } from "../motion/PressableScale";
import { cardTitle, WAITING_LABEL } from "../ReelCard";
import { Thumb } from "../Thumb";

/** Said over a reel that can't play here (private, deleted, not a card yet, or the player failed). */
export const CANT_PLAY = "This reel can't play here";

export interface WatchActions {
  onOpenCard: (save: Save) => void;
  onAddToStack: (save: Save) => void;
  onShare: (save: Save) => void;
  onDelete: (save: Save) => void;
}

function Action({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      scaleTo={0.9}
      className="h-12 w-12 items-center justify-center rounded-full"
      style={{ backgroundColor: colors.scrim }}
    >
      <Icon name={icon} size={22} color={colors.onMedia} />
    </PressableScale>
  );
}

/**
 * One page of the Watch feed, as tall as the screen. While it is the page on screen (`live`:
 * the tab is focused, the app is in front and this is the active page) it shows Instagram's own
 * embed player; otherwise only the thumbnail, so there is never more than one player and a page
 * that scrolls away stops at once. A reel that can't embed, or whose player fails, shows its card
 * with "Watch on Instagram". Over it: the card's title, one-line summary, tags and the person's
 * note, and the actions. Nothing here is sent anywhere: the server never hears what was watched.
 */
export const WatchItem = memo(function WatchItem({
  save: listed,
  height,
  live,
  near,
  actions,
}: {
  save: Save;
  height: number;
  live: boolean;
  /** This page or the one either side of it: its card (summary, tags) is loaded. */
  near: boolean;
  actions: WatchActions;
}) {
  const { colors } = useTheme();
  const api = useApi();
  // The list has no summary or tags; the card has (the same query the card screen uses).
  const detail = useQuery({ queryKey: ["save", listed.id], queryFn: () => api.getSave(listed.id), enabled: near });
  const save = { ...listed, summary: detail.data?.summary ?? null, tags: detail.data?.tags ?? null };
  const [failed, setFailed] = useState(false);
  const url = embedUrl(save);
  const playable = !!url && !failed;
  const title = cardTitle(save);
  const openInstagram = () => Linking.openURL(save.source_url);

  return (
    // Video sits on black in both themes, like any player.
    <View style={{ height, backgroundColor: "#000" }}>
      {live && playable ? (
        <WebView
          testID="watch-player"
          source={{ uri: url }}
          style={styles.fill}
          // Instagram's player asks for a tap; once tapped it plays in the page, sound on.
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          onError={() => setFailed(true)}
          onHttpError={() => setFailed(true)}
        />
      ) : (
        <View style={styles.fill}>
          <Thumb uri={save.status === "enriched" ? save.thumbnail_url : null} radius={0} style={styles.page}>
            {playable ? (
              <View className="absolute inset-0 items-center justify-center">
                <Icon name="play-circle-outline" size={56} color={colors.onMedia} />
              </View>
            ) : null}
          </Thumb>
          {!playable ? (
            <View className="absolute inset-0 items-center justify-center px-8" style={{ backgroundColor: colors.scrim }}>
              <Icon name={save.status === "waiting" ? "lock-outline" : "smart-display"} size={40} color={colors.onMedia} />
              <Text className="mt-3 text-center font-sans-semibold text-body text-on-media">
                {save.status === "waiting" ? WAITING_LABEL : CANT_PLAY}
              </Text>
              <Button title="Watch on Instagram" icon="open-in-new" onPress={openInstagram} className="mt-4" />
            </View>
          ) : null}
        </View>
      )}

      <View pointerEvents="box-none" className="absolute bottom-0 left-0 right-0 flex-row items-end px-4 pb-4">
        <View className="mr-3 flex-1 rounded-2xl px-3 py-2" style={{ backgroundColor: colors.scrim }}>
          <Text numberOfLines={2} className="font-display text-display-sm text-on-media">
            {title}
          </Text>
          {save.summary ? (
            <Text numberOfLines={1} className="mt-1 font-sans text-meta text-on-media-muted">
              {save.summary}
            </Text>
          ) : null}
          {save.tags?.length ? (
            <Text numberOfLines={1} className="mt-1 font-sans text-caption text-on-media-muted">
              {save.tags.slice(0, 3).map((t) => `#${t}`).join("  ")}
            </Text>
          ) : null}
          {save.note ? (
            <Text numberOfLines={2} className="mt-1 font-sans-italic text-meta text-on-media">{`“${save.note}”`}</Text>
          ) : null}
        </View>
        <View className="gap-2">
          <Action icon="description" label={`Open the card for ${title}`} onPress={() => actions.onOpenCard(save)} />
          <Action icon="folder-special" label="Add to stack" onPress={() => actions.onAddToStack(save)} />
          <Action icon="open-in-new" label="Open in Instagram" onPress={openInstagram} />
          <Action icon="share" label="Share" onPress={() => actions.onShare(save)} />
          <Action icon="delete-outline" label="Delete" onPress={() => actions.onDelete(save)} />
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // The whole page, not Thumb's own aspect ratio.
  page: { flex: 1, aspectRatio: undefined },
});

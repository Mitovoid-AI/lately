import { useQuery } from "@tanstack/react-query";
import { Platform, StyleSheet, Text, View, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";

import type { CuratedFeed } from "../../api/contract";
import { useApi } from "../../api/index";
import { useTheme } from "../../theme/ThemeProvider";
import { scrims } from "../../theme/tokens";
import { EdgeFades } from "../EdgeFades";
import { PressableScale } from "../motion/PressableScale";
import { DepthItem, useRailScroll } from "../motion/RailDepth";
import { Reveal } from "../motion/Reveal";
import { Skeleton, SkeletonGroup } from "../Skeleton";
import { Thumb } from "../Thumb";

/**
 * A memory tile is a small 3:4 poster (120 x 160 on a phone): a row of them shows the next one
 * peeking in. Home passes a wider `tileWidth` on a tablet (see `memoryTileWidth`).
 */
const TILE_W = 120;
const TILE_ASPECT = 3 / 4;
const GAP = 12;
/** Side padding of the row. */
const ROW_PAD = 16;
/** Space above the section (Home's top block to this row). */
const SECTION_GAP = 16;
/** Most tiles in the row, and the fewest that make it worth showing at all. */
const MAX_TILES = 6;
const MIN_TILES = 3;
/**
 * Sections of the curated feed that only repeat the grid below (everything, newest first, or
 * a to-do list), so they are not memories.
 */
const NOT_MEMORIES = new Set(["Recently saved", "No note yet"]);

export interface Memory {
  key: string;
  uri: string;
  title: string;
  kicker: string;
  href: string;
}

/** "THIS WEEK" → "This week": the feed's labels are shouted, a tile's (and Curated's hero) should not be. */
export const sentence = (label: string) => (label ? label.charAt(0) + label.slice(1).toLowerCase() : label);

/**
 * The tiles for Back for you: the hero pick first, then saves from the feed's sections, with
 * pictures only (media leads), each save once, at most six. Fewer than three is no row.
 */
export function memoriesFrom(feed: CuratedFeed | undefined): Memory[] {
  if (!feed) return [];
  const out: Memory[] = [];
  const seen = new Set<string>();
  const { hero } = feed;
  if (hero.image_url && hero.save_ids.length > 0) {
    hero.save_ids.forEach((id) => seen.add(id));
    out.push({
      key: "hero",
      uri: hero.image_url,
      title: hero.title,
      kicker: sentence(hero.label),
      // One save opens its card; a group opens the search that lists it.
      href:
        hero.save_ids.length === 1
          ? `/reel/${hero.save_ids[0]}`
          : hero.query
            ? `/search?q=${encodeURIComponent(hero.query)}`
            : "/curated",
    });
  }
  for (const section of feed.sections) {
    if (NOT_MEMORIES.has(section.title)) continue;
    for (const save of section.saves) {
      if (out.length >= MAX_TILES) break;
      if (seen.has(save.id) || save.status !== "enriched" || !save.thumbnail_url) continue;
      seen.add(save.id);
      out.push({
        key: save.id,
        uri: save.thumbnail_url,
        title: save.title ?? "Saved reel",
        kicker: section.title,
        href: `/reel/${save.id}`,
      });
    }
  }
  return out.length >= MIN_TILES ? out.slice(0, MAX_TILES) : [];
}

/** The darkening under a tile's text (the same functional scrim as a Home card). */
const SCRIM: ViewStyle = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  pointerEvents: "none",
  ...(Platform.OS === "web" ? { backgroundImage: scrims.tile.light } : { experimental_backgroundImage: scrims.tile.light }),
} as ViewStyle;

function Tile({ memory, width, onOpen }: { memory: Memory; width: number; onOpen: (href: string) => void }) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${memory.title}, ${memory.kicker}`}
      onPress={() => onOpen(memory.href)}
      containerStyle={{ width }}
    >
      <Thumb uri={memory.uri} aspect={TILE_ASPECT} radius={12}>
        <View style={SCRIM} />
        <View style={styles.text}>
          {/* Full white, not the muted tone: this 11 pt line sits over a photo and has to stay readable. */}
          <Text numberOfLines={1} className="font-sans text-caption text-on-media" style={styles.kicker}>
            {memory.kicker}
          </Text>
          <Text numberOfLines={2} className="font-display text-on-media" style={styles.title}>
            {memory.title}
          </Text>
        </View>
      </Thumb>
    </PressableScale>
  );
}

/**
 * While the feed loads: a bar where the title will be and three tile shapes, so the grid below
 * does not jump when the row arrives. (If the feed turns out empty the block then goes away.)
 */
function LoadingRow({ tileWidth }: { tileWidth: number }) {
  return (
    <SkeletonGroup style={{ marginTop: SECTION_GAP }}>
      <View className="h-10 justify-center px-4">
        <Skeleton style={{ height: 16, width: 110, borderRadius: 8 }} />
      </View>
      <View style={[styles.row, { marginTop: 4 }]}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} style={{ width: tileWidth, aspectRatio: TILE_ASPECT, borderRadius: 12 }} />
        ))}
      </View>
    </SkeletonGroup>
  );
}

/**
 * "Back for you": a row of saves the curated feed wants to bring back, as picture tiles with the
 * reason on them. It never shows an error or an empty box: when the feed fails, is empty or has
 * too little to say, the whole block is simply not there. See all opens the Curated screen.
 */
export function BackForYou({
  onOpen,
  onSeeAll,
  tileWidth = TILE_W,
}: {
  onOpen: (href: string) => void;
  onSeeAll: () => void;
  /** Tile width in pt (Home scales it with its grid on tablets). */
  tileWidth?: number;
}) {
  const api = useApi();
  const { colors } = useTheme();
  const rail = useRailScroll();
  // The same key as the Curated screen, so the two share one request.
  const feed = useQuery({ queryKey: ["curated"], queryFn: () => api.getCurated() });
  // By design a failed feed is not an error here: Home is complete without this row, and the
  // Curated screen (See all) is where a failed load says so and offers Try again.
  if (feed.isError && !feed.data) return null;
  if (feed.isLoading) return <LoadingRow tileWidth={tileWidth} />;
  const tiles = memoriesFrom(feed.data);
  if (tiles.length === 0) return null;
  return (
    <Reveal style={{ marginTop: SECTION_GAP }}>
      <View className="h-10 flex-row items-center justify-between pl-4 pr-2">
        <Text accessibilityRole="header" className="font-display text-display-sm text-ink">
          Back for you
        </Text>
        <PressableScale accessibilityRole="button" onPress={onSeeAll} scaleTo={0.96} className="h-10 justify-center px-2">
          <Text className="font-sans-semibold text-body text-ink">See all</Text>
        </PressableScale>
      </View>
      <View className="mt-1">
        <Animated.ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          decelerationRate="fast"
          snapToInterval={tileWidth + GAP}
          snapToAlignment="start"
          contentContainerStyle={styles.row}
          onScroll={rail.onScroll}
          scrollEventThrottle={16}
          onLayout={rail.onLayout}
        >
          {tiles.map((m, i) => (
            <DepthItem key={m.key} index={i} width={tileWidth} gap={GAP} pad={ROW_PAD} rail={rail}>
              <Tile memory={m} width={tileWidth} onOpen={onOpen} />
            </DepthItem>
          ))}
        </Animated.ScrollView>
        <EdgeFades color={colors.canvas} />
      </View>
    </Reveal>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: GAP, paddingHorizontal: ROW_PAD },
  text: { position: "absolute", left: 10, right: 10, bottom: 10 },
  kicker: { marginBottom: 2 },
  // Android: no font padding, so the title sits on its 18 pt lines over the photo (two at most).
  title: { fontSize: 14, lineHeight: 18, letterSpacing: -0.1, includeFontPadding: false },
});

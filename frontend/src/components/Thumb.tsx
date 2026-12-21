import { Image } from "expo-image";
import type { ComponentProps, ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";

import { useTheme } from "../theme/ThemeProvider";

/** Images dissolve in over 250 ms once decoded (off the JS thread), so nothing pops. */
export const IMAGE_FADE = { duration: 250, effect: "cross-dissolve", timing: "ease-out" } as const;

/**
 * A hairline drawn on top of a photo, not around it: the translucent hairline takes on the
 * photo's own edge, so a white photo doesn't bleed into a white page and a dark one doesn't sink
 * into espresso. Place it last inside a frame with the same radius.
 */
export function MediaOutline({ radius }: { radius: number }) {
  const { colors } = useTheme();
  return <View style={[StyleSheet.absoluteFill, styles.outline, { borderRadius: radius, borderColor: colors.hairline }]} />;
}

/**
 * Rounded media frame; the image fades in when it loads. One radius per role: 12 for tiles and
 * thumbnails (the default), 16 for a hero or a best match (pass `radius={16}`).
 */
export function Thumb({
  uri,
  aspect = 4 / 5,
  radius = 12,
  children,
  style,
  mediaStyle,
  outline = false,
  className = "",
}: {
  uri: string | null;
  aspect?: number;
  radius?: number;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** An animated style for the image layer (parallax). */
  mediaStyle?: ComponentProps<typeof Animated.View>["style"];
  /** A hairline over the photo's edge (MediaOutline). */
  outline?: boolean;
  className?: string;
}) {
  return (
    <View
      className={`w-full overflow-hidden bg-raised ${className}`}
      style={[{ aspectRatio: aspect, borderRadius: radius }, style]}
    >
      {uri ? (
        mediaStyle ? (
          <Animated.View style={[StyleSheet.absoluteFill, mediaStyle]}>
            <Image source={{ uri }} contentFit="cover" transition={IMAGE_FADE} style={styles.fill} />
          </Animated.View>
        ) : (
          <Image source={{ uri }} recyclingKey={uri} contentFit="cover" transition={IMAGE_FADE} style={styles.fill} />
        )
      ) : null}
      {children}
      {outline ? <MediaOutline radius={radius} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { width: "100%", height: "100%" },
  outline: { borderWidth: 1, pointerEvents: "none" },
});

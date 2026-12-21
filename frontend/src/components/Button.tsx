import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import Animated, { FadeIn, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";

import type { HapticKind } from "../lib/haptics";
import type { Palette } from "../theme/tokens";
import { useTheme } from "../theme/ThemeProvider";
import { Icon, type IconName } from "./Icon";
import { PressableScale } from "./motion/PressableScale";
import { PopIn } from "./motion/Reveal";
import { RollingText } from "./motion/RollingText";
import { DURATION, EASE_OUT } from "../theme/motion";

type Variant = "primary" | "secondary" | "ghost" | "danger";

// Primary is marigold with a near-black label (7.9:1); secondary is outlined in `control`, the
// 3:1 outline tone, because a hairline would vanish against white.
const BOX: Record<Variant, string> = {
  primary: "bg-accent",
  secondary: "bg-card border border-control",
  ghost: "bg-transparent",
  danger: "bg-danger-soft",
};
const LABEL: Record<Variant, string> = {
  primary: "text-on-accent",
  secondary: "text-ink",
  ghost: "text-ink-2",
  danger: "text-danger",
};
const ICON_COLOR: Record<Variant, keyof Palette> = {
  primary: "onAccent",
  secondary: "ink",
  ghost: "ink2",
  danger: "danger",
};
/** The tone each variant deepens to while pressed. */
const PRESSED: Record<Variant, keyof Palette> = {
  primary: "accentPressed",
  secondary: "raised",
  ghost: "raised",
  danger: "dangerPressed",
};

/** The label may grow with the system text size up to here; past it the button wraps rather than balloons. */
const LABEL_MAX_SCALE = 1.5;

/**
 * A faint light line along the top edge of a filled marigold control, so it reads as a raised
 * key rather than a flat swatch. The press tone covers it, as if the key went down.
 */
export const TOP_HIGHLIGHT = { boxShadow: "inset 0px 1px 0px rgba(255,255,255,0.25)" } as const;

// Label ↔ spinner swap: a quick dissolve instead of a hard cut.
const SWAP_IN = FadeIn.duration(150);

/** How long a morphing button holds its check before the screen moves on (0 under Reduce Motion). */
export const MORPH_SUCCESS_MS = 650;
/** Height of each size, so the morph knows the circle it narrows to. */
const HEIGHT = { md: 48, lg: 56 } as const;

export function Button({
  title,
  onPress,
  variant = "primary",
  icon,
  disabled = false,
  loading = false,
  size = "md",
  haptic,
  rollingTitle = false,
  morph = false,
  success = false,
  className = "",
}: {
  title: string;
  /**
   * UX-06 (primary buttons): while loading the button itself narrows into a round spinner, with
   * `success` it shows a check, and it widens back to its label when both are off.
   */
  morph?: boolean;
  /** With `morph`: the action worked; the circle shows a check. */
  success?: boolean;
  /** Numbers in the title roll when they change ("Add 3 saves" → "Add 4 saves"). */
  rollingTitle?: boolean;
  onPress?: () => void;
  variant?: Variant;
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  size?: "md" | "lg";
  haptic?: HapticKind;
  /** Layout classes (margins, width, flex). */
  className?: string;
}) {
  const { colors } = useTheme();
  const inactive = disabled || loading;
  // Dissolve only when loading flips, never on the button's first appearance.
  const [prevLoading, setPrevLoading] = useState(loading);
  const [swapped, setSwapped] = useState(false);
  if (prevLoading !== loading) {
    setPrevLoading(loading);
    setSwapped(true);
  }
  const entering = swapped ? SWAP_IN : undefined;
  if (morph) {
    return (
      <MorphButton
        title={title}
        onPress={onPress}
        disabled={disabled}
        loading={loading}
        success={success}
        size={size}
        haptic={haptic}
        className={className}
      />
    );
  }
  return (
    <PressableScale
      accessibilityRole="button"
      // The spinner replaces the label while loading; the button keeps its name for a screen reader.
      accessibilityLabel={title}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      haptic={haptic}
      dimmed={disabled && !loading}
      highlightColor={colors[PRESSED[variant]]}
      containerClassName={className}
      style={variant === "primary" ? TOP_HIGHLIGHT : undefined}
      // min-h, not h: a label that wraps (big text, a long name) grows the button instead of being clipped.
      className={`${size === "lg" ? "min-h-14 py-4" : "min-h-12 py-3"} flex-row items-center justify-center rounded-ctl px-4 ${BOX[variant]}`}
    >
      {loading ? (
        <Animated.View key="busy" entering={entering}>
          <ActivityIndicator color={colors[ICON_COLOR[variant]]} />
        </Animated.View>
      ) : (
        <Animated.View key="label" entering={entering} style={{ flexShrink: 1 }}>
          <View className="flex-row items-center justify-center">
            {icon ? (
              <View className="mr-2">
                <Icon name={icon} size={20} color={colors[ICON_COLOR[variant]]} />
              </View>
            ) : null}
            {rollingTitle ? (
              <View className="shrink">
                <RollingText
                  maxFontSizeMultiplier={LABEL_MAX_SCALE}
                  className={`text-center font-sans-semibold text-body ${LABEL[variant]}`}
                  text={title}
                />
              </View>
            ) : (
              <Text
                maxFontSizeMultiplier={LABEL_MAX_SCALE}
                className={`shrink text-center font-sans-semibold text-body ${LABEL[variant]}`}
              >
                {title}
              </Text>
            )}
          </View>
        </Animated.View>
      )}
    </PressableScale>
  );
}

/**
 * The morphing primary button (UX-06). Its marigold body is an animated box: full width with the
 * label, then the box narrows to a circle around the spinner, shows a check that pops in when
 * the action worked, and widens back to the label. Width and corner radius move together on
 * the UI thread; with Reduce Motion on they change at once.
 */
function MorphButton({
  title,
  onPress,
  disabled,
  loading,
  success,
  size,
  haptic,
  className,
}: {
  title: string;
  onPress?: () => void;
  disabled: boolean;
  loading: boolean;
  success: boolean;
  size: "md" | "lg";
  haptic?: HapticKind;
  className: string;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const round = loading || success;
  const h = HEIGHT[size];
  const full = useSharedValue(0);
  const m = useSharedValue(round ? 1 : 0);

  useEffect(() => {
    const to = round ? 1 : 0;
    m.set(reduced ? to : withTiming(to, { duration: DURATION.enter, easing: EASE_OUT }));
  }, [round, reduced, m]);

  const bodyStyle = useAnimatedStyle(() => {
    const w = full.get();
    const v = m.get();
    return {
      width: w > 0 ? w - (w - h) * v : "100%",
      borderRadius: 12 + (h / 2 - 12) * v,
    };
  });

  return (
    <View className={className} style={{ alignItems: "center" }} onLayout={(e) => full.set(e.nativeEvent.layout.width)}>
      <Animated.View style={[{ height: h, overflow: "hidden", backgroundColor: colors.accent }, TOP_HIGHLIGHT, bodyStyle]}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityState={{ disabled: disabled || round, busy: loading && !success }}
          disabled={disabled || round}
          onPress={onPress}
          haptic={haptic}
          dimmed={disabled && !round}
          highlightColor={colors.accentPressed}
          containerClassName="flex-1"
          className="flex-1 flex-row items-center justify-center"
        >
          {success ? (
            <PopIn delay={0} key="done">
              <View testID="button-success">
                <Icon name="check" size={24} color={colors.onAccent} />
              </View>
            </PopIn>
          ) : loading ? (
            <ActivityIndicator key="busy" color={colors.onAccent} />
          ) : (
            <Text
              key="label"
              numberOfLines={1}
              maxFontSizeMultiplier={LABEL_MAX_SCALE}
              className="px-4 text-center font-sans-semibold text-body text-on-accent"
            >
              {title}
            </Text>
          )}
        </PressableScale>
      </Animated.View>
    </View>
  );
}

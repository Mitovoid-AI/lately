import { Text, View } from "react-native";

/**
 * "Auto" on a stack Lately made from a theme on the cards (#58), so it never passes for one the
 * person made. A plain label: not tappable, so fill only, no border.
 */
export function AutoBadge({ className = "" }: { className?: string }) {
  return (
    <View className={`self-start rounded-full bg-raised px-2 py-0.5 ${className}`}>
      <Text maxFontSizeMultiplier={1.3} className="font-sans-semibold text-caption text-ink-2">
        Auto
      </Text>
    </View>
  );
}

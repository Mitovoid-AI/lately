import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Linking, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { InstagramLink } from "../api/contract";
import { useApi } from "../api/index";
import { useAuth } from "../auth/AuthProvider";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ErrorState } from "../components/ErrorState";
import { DrawnCheck } from "../components/motion/DrawnCheck";
import { longDate } from "../components/settings/longDate";
import { SubScreen } from "../components/settings/SubScreen";
import { codeIsLive, INSTAGRAM_KEY, useInstagramLink } from "../components/settings/useInstagramLink";
import { Skeleton, SkeletonGroup } from "../components/Skeleton";
import { useToast } from "../components/Toast";
import { useNow } from "../hooks/useNow";
import { forgetDeviceData } from "../lib/deviceData";
import { haptic } from "../lib/haptics";
import { useTheme } from "../theme/ThemeProvider";
import { TABULAR } from "../theme/typography";

/** How often the screen asks whether the code has arrived, while it is shown. */
export const LINK_POLL_MS = 3000;

const LINKED_TEXT = "Instagram connected";

/**
 * Required flow (a new account's first screen): how long "Connected" stays up before Home opens,
 * so the flow ends on the win (UX-18) instead of cutting away the moment it happens.
 */
export const CONNECTED_MOMENT_MS = 1000;

/**
 * "Expires in 15 minutes" / "Expires in 1 minute", to the nearest minute (the clock it is read
 * against ticks every 10 s, so a fresh code never reads 16) and never 0.
 */
function expiresIn(expiresAt: number, now: number): string {
  const minutes = Math.max(1, Math.round((expiresAt - now) / 60_000));
  return `Expires in ${minutes === 1 ? "1 minute" : `${minutes} minutes`}`;
}

/**
 * Account > Connected accounts > Save from Instagram DMs. Linking: Lately shows a one-time code,
 * the person sends it to Lately's Instagram account, and this screen asks every 3 s (while the
 * code is shown and the screen is in front) until the server has seen it. Once linked, any reel
 * they send there is saved to their library.
 *
 * `required`: the same flow as a new account's first screen (/connect-instagram). No back
 * button and no skip; Home opens as soon as the account is connected, and Sign out is the only
 * other way out.
 */
export function InstagramScreen({ required = false }: { required?: boolean } = {}) {
  const { colors } = useTheme();
  const router = useRouter();
  const auth = useAuth();
  const insets = useSafeAreaInsets();
  const api = useApi();
  const client = useQueryClient();
  const toast = useToast();
  const now = useNow(10_000);
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  // Asks again only while a live code is on screen: not once linked, expired, or behind another screen.
  const query = useInstagramLink({ everyMs: LINK_POLL_MS, while: (l) => focused && codeIsLive(l, Date.now()) });
  const link = query.data;
  const codeLive = codeIsLive(link, now);
  const expired = !!link && !link.linked && !!link.code && !codeLive;

  // Required: connected (or the feature is off, so there's nothing to connect) means Home.
  const done = !!link && (link.linked || !link.enabled || !link.handle);

  const [signingOut, setSigningOut] = useState(false);
  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await forgetDeviceData(auth.user?.id);
      await auth.signOut();
    } catch {
      toast.show("Couldn't sign out. Try again.");
      setSigningOut(false);
    }
  }

  // The code arrived while it was on screen: say so, with the success haptic.
  const sawCode = useRef(false);
  const justLinked = useRef(false);
  useEffect(() => {
    if (link?.linked && sawCode.current) {
      haptic.success();
      AccessibilityInfo.announceForAccessibility(LINKED_TEXT);
      justLinked.current = true;
    }
    sawCode.current = codeLive;
  }, [link?.linked, codeLive]);

  // Required: Home opens once connected. Connected just now (the code arrived on this screen):
  // "Connected" holds for a moment first. Already connected, or nothing to connect: at once.
  useEffect(() => {
    if (!required || !done) return;
    if (!justLinked.current) {
      router.replace("/");
      return;
    }
    const t = setTimeout(() => router.replace("/"), CONNECTED_MOMENT_MS);
    return () => clearTimeout(t);
  }, [required, done, router]);

  const connect = useMutation({
    mutationFn: () => api.createInstagramCode(),
    onSuccess: (fresh) => client.setQueryData(INSTAGRAM_KEY, fresh),
    onError: () => {
      haptic.error();
      toast.show("Couldn't get a code. Try again.");
    },
  });

  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const disconnect = useMutation({
    mutationFn: () => api.unlinkInstagram(),
    onSuccess: () => {
      client.setQueryData<InstagramLink>(INSTAGRAM_KEY, (old) =>
        old ? { ...old, linked: false, linked_at: null, code: null, code_expires_at: null } : old,
      );
      setConfirmDisconnect(false);
      haptic.medium();
      toast.show("Instagram disconnected");
    },
    onError: () => {
      setConfirmDisconnect(false);
      haptic.error();
      toast.show("Couldn't disconnect. Try again.");
    },
  });

  async function copy(code: string) {
    try {
      await Clipboard.setStringAsync(code);
      toast.show("Code copied");
    } catch {
      toast.show("Couldn't copy the code. Select it and copy it instead.");
    }
  }

  // Instagram has no way to pre-type a DM, so the code goes on the clipboard on the way there:
  // in the chat it's paste (or the keyboard's clipboard suggestion) and Send.
  async function openChat(handle: string, code?: string) {
    if (code) {
      try {
        await Clipboard.setStringAsync(code);
        toast.show("Code copied. Paste it in the chat and tap Send.");
      } catch {
        // Opening Instagram still helps; the code stays on screen to copy by hand.
      }
    }
    try {
      await Linking.openURL(`https://ig.me/m/${handle}`);
    } catch {
      toast.show("Couldn't open Instagram. Try again.");
    }
  }

  let content;
  if (query.isPending) {
    content = (
      <SkeletonGroup style={{ gap: 12 }}>
        <Skeleton style={{ height: 32, width: "70%", borderRadius: 10 }} />
        <Skeleton style={{ height: 48, borderRadius: 10 }} />
        <Skeleton style={{ height: 48, borderRadius: 12 }} />
      </SkeletonGroup>
    );
  } else if (query.isError || !link) {
    content = (
      <ErrorState
        title="Couldn't load your Instagram connection"
        onRetry={() => void query.refetch()}
        retrying={query.isRefetching}
      />
    );
  } else if (!link.enabled || !link.handle) {
    content = (
      <ErrorState icon="info-outline" title="Not available yet" body="Saving reels from Instagram messages isn't available right now." />
    );
  } else if (link.linked) {
    const since = link.linked_at ? longDate(link.linked_at) : null;
    content = (
      <>
        <View className="flex-row items-center">
          {/* The check and the word together: the state never rests on colour alone. */}
          <View className="h-11 w-11 items-center justify-center rounded-xl bg-raised">
            <DrawnCheck size={24} color={colors.success} stroke={2.2} />
          </View>
          <View className="ml-3 flex-1">
            <Text accessibilityRole="header" className="font-display text-display-sm text-ink">
              Connected
            </Text>
            {since ? <Text className="font-sans text-meta text-ink-2">{`Since ${since}`}</Text> : null}
          </View>
        </View>
        <Text className="mt-6 font-sans-semibold text-body text-ink">To save a reel</Text>
        <Text className="mt-1 font-sans text-body text-ink-2">{`In Instagram, tap Share on a reel, then send it to @${link.handle}.`}</Text>
        {/* Required: this is the moment before Home opens, not a settings page. */}
        {required ? null : (
          <Button title="Disconnect" variant="secondary" icon="link-off" onPress={() => setConfirmDisconnect(true)} className="mt-8" />
        )}
      </>
    );
  } else if (link.code && codeLive) {
    const { code, handle } = link;
    const expiresAt = Date.parse(link.code_expires_at!);
    content = (
      <>
        <Text className="font-sans text-body text-ink-2">
          {`Send this code to @${handle} as a message. Open Instagram copies it for you: paste it in the chat and tap Send.`}
        </Text>
        {/* Concentric: the 24 corner is the Copy button's 12 plus the 12 of padding around it. */}
        <View className="mt-4 flex-row items-center rounded-3xl border border-hairline bg-card p-3 pl-4">
          <View className="flex-1">
            <Text selectable accessibilityLabel={`Your code: ${code.split("").join(" ")}`} className="font-display text-display-md text-ink" style={TABULAR}>
              {code}
            </Text>
            <Text className="mt-1 font-sans text-meta text-ink-2" style={TABULAR}>{expiresIn(expiresAt, now)}</Text>
          </View>
          <Button title="Copy" variant="secondary" onPress={() => void copy(code)} className="ml-3" />
        </View>
        <Button title="Open Instagram" icon="open-in-new" onPress={() => void openChat(handle, code)} className="mt-4" />
        <View className="mt-6 flex-row items-center justify-center" accessibilityLiveRegion="polite">
          <ActivityIndicator color={colors.ink2} />
          <Text className="ml-2 font-sans text-meta text-ink-2">Waiting for your message…</Text>
        </View>
      </>
    );
  } else {
    content = (
      <>
        {expired ? (
          <>
            <Text accessibilityRole="header" accessibilityLiveRegion="polite" className="font-display text-display-sm text-ink">
              That code expired
            </Text>
            <Text className="mt-1 font-sans text-body text-ink-2">Codes last 15 minutes. Get a new one and send that instead.</Text>
          </>
        ) : (
          <Text className="font-sans text-body text-ink-2">
            {`Send any reel to @${link.handle} on Instagram and it's saved to your Lately library. First, connect your account once.`}
          </Text>
        )}
        <Button
          title={expired ? "Get a new code" : "Connect Instagram"}
          icon={expired ? "refresh" : "instagram"}
          loading={connect.isPending}
          onPress={() => connect.mutate()}
          className="mt-6"
        />
      </>
    );
  }

  if (required) {
    return (
      <View className="flex-1 bg-canvas" style={{ paddingTop: insets.top }}>
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}>
          <View className="w-full max-w-[560px] self-center px-4 pt-10">
            <Text accessibilityRole="header" className="mb-4 font-display text-display-lg text-ink">
              Connect your Instagram
            </Text>
            {content}
            <Button
              title="Sign out"
              variant="secondary"
              icon="logout"
              loading={signingOut}
              onPress={() => void signOut()}
              className="mt-10"
            />
          </View>
        </ScrollView>
      </View>
    );
  }

  return (
    <SubScreen title="Instagram">
      <Text accessibilityRole="header" className="mb-4 font-display text-display-lg text-ink">
        Save from Instagram DMs
      </Text>
      {content}
      <ConfirmDialog
        visible={confirmDisconnect}
        title="Disconnect Instagram?"
        message={`Reels you send to @${link?.handle ?? ""} won't be saved anymore. Everything you've saved stays.`}
        confirmLabel="Disconnect"
        busy={disconnect.isPending}
        onConfirm={() => disconnect.mutate()}
        onCancel={() => setConfirmDisconnect(false)}
      />
    </SubScreen>
  );
}

import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { PlanSync } from "../api/contract";
import { useBilling } from "../billing/BillingProvider";
import { openManageSubscription } from "../billing/manage";
import { ctaLabel, disclosure, MONTHLY_SAVES, perDay, planName, PRO_CONFIRMING, priceLine, priceSummary, savingsPercent, trialLabel } from "../billing/plans";
import { BillingError, ENTITLEMENT_PENDING, UNAVAILABLE_MESSAGE, type PlanId, type PlanOffer } from "../billing/types";
import { Button, MORPH_SUCCESS_MS } from "../components/Button";
import { HEADER_HEIGHT } from "../components/Header";
import { Icon } from "../components/Icon";
import { IconButton } from "../components/motion/IconButton";
import { DrawnCheck } from "../components/motion/DrawnCheck";
import { useShake } from "../components/motion/feedback";
import { PressableScale } from "../components/motion/PressableScale";
import { PopIn, Reveal } from "../components/motion/Reveal";
import { ScrambleText } from "../components/motion/ScrambleText";
import { Skeleton, SkeletonGroup } from "../components/Skeleton";
import { useMe } from "../hooks/useSaves";
import { countOf, groupDigits } from "../lib/counts";
import { haptic } from "../lib/haptics";
import { goBack } from "../lib/navigation";
import { useTheme } from "../theme/ThemeProvider";

const MAX_WIDTH = 560;
/** Bricolage at hero size: the paywall's one loud line. */
const HERO = { fontSize: 30, lineHeight: 34, letterSpacing: -0.8 } as const;

/** The one loud line sells what Pro gets you, not a number (PAY-2). The numbers are in the line under it. */
export const PAYWALL_HEADLINE = "Keep every reel you mean to try";

/**
 * The doubts people have before paying, answered plainly (PAY-8). No reminder is promised before
 * a trial ends: the app can't send one yet (#49). The trial answer only shows when there is a trial.
 */
export function paywallFaq(freeLimit: number, trialDays: number | null): { q: string; a: string }[] {
  const pro = groupDigits(MONTHLY_SAVES.pro);
  const faq = [
    {
      q: "Is Pro worth it?",
      a: `If you save more than ${freeLimit} reels a month, yes. Free stops at ${freeLimit}; Pro keeps going to ${pro}. If you save fewer, Free is all you need.`,
    },
    {
      q: "Can I get a refund?",
      a: "Google Play takes the payment, so refunds go through Google Play. Ask for one from your Google Play order history.",
    },
    {
      q: "How do I cancel?",
      a: "In the Play Store, tap your profile picture, then Payments & subscriptions > Subscriptions. Pick Lately and tap Cancel subscription.",
    },
  ];
  if (trialDays) {
    faq.push({ q: "What if I cancel during the free trial?", a: `You pay nothing. Cancel before the ${countOf(trialDays, "day")} ${trialDays === 1 ? "is" : "are"} up and you won't be charged.` });
  }
  return faq;
}

const PENDING_TEXT = "Your payment is pending. Pro turns on when Google Play confirms it.";
const GENERIC_ERROR = "Something went wrong. Try again.";

type Notice = { tone: "error" | "info"; text: string; retry?: "buy" | "restore" };

const messageOf = (e: unknown) => (e instanceof BillingError ? e.message : GENERIC_ERROR);

const NOT_YET_TEXT = "Not on yet. Try again in a minute.";

/** The server answered and has Pro on (null: it couldn't be reached). */
const serverHasPro = (synced: PlanSync | null) => synced !== null && synced.plan !== "free";

/** Screen readers don't read a notice just because it appeared: say it when it does. */
function useAnnounce(text: string | null | undefined) {
  useEffect(() => {
    if (text) AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
}

function TopBar({ onClose, onRestore, restoring }: { onClose: () => void; onRestore?: () => void; restoring?: boolean }) {
  const { colors } = useTheme();
  return (
    <View className="flex-row items-center justify-between px-1" style={{ height: HEADER_HEIGHT }}>
      <IconButton icon="close" size={24} color={colors.ink} label="Close" onPress={onClose} />
      {onRestore ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityState={{ disabled: restoring, busy: restoring }}
          disabled={restoring}
          onPress={onRestore}
          scaleTo={0.94}
          highlightColor={colors.raised}
          containerClassName="mr-3"
          className="h-11 min-w-[72px] items-center justify-center rounded-full px-3"
        >
          {restoring ? (
            <ActivityIndicator color={colors.ink2} accessibilityLabel="Restoring" />
          ) : (
            <Text className="font-sans-semibold text-body text-ink">Restore</Text>
          )}
        </PressableScale>
      ) : null}
    </View>
  );
}

function Radio({ checked }: { checked: boolean }) {
  return (
    <View className={`h-6 w-6 items-center justify-center rounded-full border-2 ${checked ? "border-accent-text" : "border-ink-2"}`}>
      {checked ? <View className="h-3 w-3 rounded-full bg-accent" /> : null}
    </View>
  );
}

/**
 * One plan. The yearly one is the one that looks different (UX-15): a warm marigold-tinted fill
 * and a "Best value" tab on its top edge, so it is noticed first without hiding the monthly one.
 */
function PlanCard({ plan, checked, savePercent, onPress }: { plan: PlanOffer; checked: boolean; savePercent: number | null; onPress: () => void }) {
  const yearly = plan.id === "yearly";
  return (
    <PressableScale
      accessibilityRole="radio"
      accessibilityState={{ checked }}
      onPress={onPress}
      haptic="selection"
      scaleTo={0.98}
      containerClassName={yearly ? "mt-2.5" : undefined}
      className={`flex-row items-center rounded-2xl border-[1.5px] p-4 ${yearly ? "bg-warm" : "bg-card"} ${checked ? "border-accent-text" : "border-control"}`}
    >
      <Radio checked={checked} />
      <View className="ml-3 flex-1">
        <View className="flex-row flex-wrap items-center">
          <Text className="font-sans-semibold text-body text-ink">{planName(plan)}</Text>
          {yearly && savePercent ? (
            <View className="ml-2 rounded-full bg-card px-2 py-0.5">
              <Text className="font-sans-semibold text-caption text-accent-text">{`Save ${savePercent}%`}</Text>
            </View>
          ) : null}
        </View>
        <Text className="mt-0.5 font-sans text-meta text-ink-2">
          {yearly && plan.perMonth ? `${priceLine(plan)} · ${plan.perMonth}/month` : priceLine(plan)}
        </Text>
        {plan.trialDays ? (
          <Text className={`mt-0.5 font-sans-medium text-meta ${checked ? "text-accent-text" : "text-ink-2"}`}>{trialLabel(plan.trialDays)}</Text>
        ) : null}
      </View>
      {yearly ? (
        <View className="absolute -top-2.5 right-4 rounded-full bg-accent px-2.5 py-0.5">
          <Text className="font-sans-semibold text-caption text-on-accent">Best value</Text>
        </View>
      ) : null}
    </PressableScale>
  );
}

function LegalLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="link" onPress={onPress} hitSlop={6} className="px-3 py-2.5">
      <Text className="font-sans-medium text-meta text-ink-2 underline">{label}</Text>
    </Pressable>
  );
}

/**
 * The "You're on Pro" sheet: right after subscribing, and whenever Pro is already on. While
 * the store says Pro but the server doesn't yet (it enforces the limit), it says Pro is
 * turning on instead, with a way to ask the server again.
 */
function ProState({
  plan,
  problem,
  confirming,
  onManage,
  onSave,
  onDone,
}: {
  /** "max" is a Pro Max grant (#60): not a store subscription, so nothing to manage. */
  plan: "pro" | "max";
  /** Why Manage subscription didn't open, when it didn't. */
  problem: string | null;
  /** Set while the server hasn't caught up with the store. */
  confirming?: { checking: boolean; notYet: boolean; onCheck: () => void };
  onManage?: () => void;
  /** Saves the reel that was waiting on Pro (the save sheet sent it along). */
  onSave?: () => void;
  onDone: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  useAnnounce(problem ?? (confirming?.notYet ? NOT_YET_TEXT : null));
  return (
    <View className="flex-1 bg-canvas" style={{ paddingTop: insets.top }}>
      <TopBar onClose={onDone} />
      <View className="flex-1 items-center justify-center px-4">
        {confirming ? (
          <PopIn>
            {/* The clock for "turning on" is quiet. */}
            <View className="h-20 w-20 items-center justify-center rounded-full bg-warm">
              <Icon name="schedule" size={38} color={colors.ink2} />
            </View>
          </PopIn>
        ) : (
          // The done check keeps the marigold ink, and draws itself (TR-08).
          <DrawnCheck size={80} color={colors.accentText} fill={colors.warm} stroke={1.6} />
        )}
        <Reveal index={1}>
          <Text className="mt-6 text-center font-display-heavy text-ink" style={HERO} textBreakStrategy="balanced">
            {confirming ? "Turning Pro on" : plan === "max" ? "You're on Pro Max" : "You're on Pro"}
          </Text>
          <Text className="mt-2 text-center font-sans text-body text-ink-2">
            {confirming ? PRO_CONFIRMING : `You can save ${groupDigits(MONTHLY_SAVES[plan])} reels a month.`}
          </Text>
          {confirming?.notYet ? <Text className="mt-4 text-center font-sans text-meta text-ink-2">{NOT_YET_TEXT}</Text> : null}
          {problem ? (
            <Text accessibilityRole="alert" className="mt-4 text-center font-sans text-meta text-danger">
              {problem}
            </Text>
          ) : null}
        </Reveal>
      </View>
      <View className="w-full self-center px-4" style={{ maxWidth: MAX_WIDTH, paddingBottom: Math.max(insets.bottom, 12) + 4 }}>
        {onManage ? <Button title="Manage subscription" variant="secondary" onPress={onManage} className="mb-3" /> : null}
        {confirming ? (
          <>
            <Button title="Check again" size="lg" onPress={confirming.onCheck} loading={confirming.checking} />
            <Button title="Done" variant="ghost" onPress={onDone} className="mt-1" />
          </>
        ) : onSave ? (
          <>
            <Button title="Save that reel" size="lg" onPress={onSave} />
            <Button title="Done" variant="ghost" onPress={onDone} className="mt-1" />
          </>
        ) : (
          <Button title="Done" size="lg" onPress={onDone} />
        )}
      </View>
    </View>
  );
}

export function PaywallScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { text: textParam, from } = useLocalSearchParams<{ text?: string; from?: string }>();
  // The reel that hit the free limit, when the save sheet sent us here: Pro is bought to save it.
  const reelText = typeof textParam === "string" && textParam ? textParam : undefined;
  const { client, proActive, syncPlan } = useBilling();
  const meQuery = useMe();
  const me = meQuery.data;
  const plansQuery = useQuery({ queryKey: ["billing-plans", client.kind], queryFn: () => client.getPlans(), staleTime: 60_000 });

  const [picked, setPicked] = useState<PlanId>("yearly");
  const [busy, setBusy] = useState<"buy" | "restore" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [pending, setPending] = useState(false);
  const [justSubscribed, setJustSubscribed] = useState(false);
  // The server (which enforces the limit) said Pro is on; /me may lag behind this answer.
  const [syncedPro, setSyncedPro] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [notYet, setNotYet] = useState(false);
  const [manageProblem, setManageProblem] = useState<string | null>(null);
  const working = useRef(false);
  const recheckLatch = useRef(false);
  const noticeShake = useShake();
  const [ctaDone, setCtaDone] = useState(false);
  const reduced = useReducedMotion();

  const close = useCallback(() => goBack(router), [router]);

  // The store says Pro but the server still says free (a purchase made on this phone a moment
  // ago, or in another session): tell the server once. The screen says Pro is turning on, not
  // that it is on, until the server agrees.
  const healed = useRef(false);
  useEffect(() => {
    if (proActive && me?.plan === "free" && !healed.current) {
      healed.current = true;
      void syncPlan();
    }
  }, [proActive, me?.plan, syncPlan]);

  const plans = plansQuery.data ?? [];
  const selected = plans.find((p) => p.id === picked) ?? plans[0];
  const yearly = plans.find((p) => p.id === "yearly");
  const monthly = plans.find((p) => p.id === "monthly");
  const savePercent = yearly && monthly ? savingsPercent(yearly, monthly) : null;
  const unavailable = client.kind === "unavailable";
  const limit = me?.saves_limit ?? 20;

  async function run(kind: "buy" | "restore", step: () => Promise<boolean>) {
    if (working.current) return;
    working.current = true;
    setBusy(kind);
    setNotice(null);
    try {
      if (await step()) {
        // Bought: the button (narrowed to its spinner) shows a check before the screen moves on (UX-06).
        if (kind === "buy" && !reduced) {
          setCtaDone(true);
          await new Promise((r) => setTimeout(r, MORPH_SUCCESS_MS));
        }
        const agreed = serverHasPro(await syncPlan());
        if (agreed) haptic.success();
        setSyncedPro(agreed);
        setJustSubscribed(true);
      }
    } catch (e) {
      if (e instanceof BillingError && e.code === ENTITLEMENT_PENDING) {
        // Google Play took the payment and Pro just isn't on yet: not a failure, and not a
        // reason to buy a second time. Restore picks it up; so does the server's own sync.
        setNotice({ tone: "info", text: e.message, retry: "restore" });
        void syncPlan();
      } else {
        // The notice shakes in as it appears (UX-03), with the error buzz.
        noticeShake.shake();
        setNotice({ tone: "error", text: messageOf(e), retry: kind });
      }
    } finally {
      working.current = false;
      setBusy(null);
      setCtaDone(false);
    }
  }

  const subscribe = () =>
    selected &&
    run("buy", async () => {
      const result = await client.purchase(selected.id);
      if (result === "pending") setPending(true);
      return result === "purchased";
    });

  const restore = () =>
    run("restore", async () => {
      const found = await client.restore();
      if (!found) setNotice({ tone: "info", text: "We couldn't find a Pro subscription to restore." });
      return found;
    });

  async function checkAgain() {
    if (recheckLatch.current) return;
    recheckLatch.current = true;
    setRechecking(true);
    setNotYet(false);
    const agreed = serverHasPro(await syncPlan());
    if (agreed) haptic.success();
    setSyncedPro(agreed);
    setNotYet(!agreed);
    recheckLatch.current = false;
    setRechecking(false);
  }

  async function manage() {
    setManageProblem(null);
    try {
      await openManageSubscription(client);
    } catch {
      setManageProblem("Couldn't open Google Play. Open it and go to Subscriptions.");
    }
  }

  useAnnounce(notice?.text ?? (pending ? PENDING_TEXT : null));

  // Pro is on, or turning on: no picker. (The store can report Pro a beat before a purchase
  // finishes; Manage subscription waits for it, so it doesn't flash up and vanish.)
  const max = me?.plan === "max";
  // While the button shows its check, the picker stays: the Pro screen follows it.
  if (!ctaDone && (me?.plan === "pro" || max || syncedPro)) {
    // `from` keeps a shared reel's "back to the app it came from" once it is saved.
    const saveReel = reelText
      ? () => router.replace({ pathname: "/save-sheet", params: from ? { text: reelText, from } : { text: reelText } })
      : undefined;
    return (
      <ProState
        plan={max ? "max" : "pro"}
        problem={manageProblem}
        onManage={justSubscribed || max || busy ? undefined : manage}
        onSave={saveReel}
        onDone={close}
      />
    );
  }
  // The store says Pro and the server doesn't yet. A purchase still in progress stays on the picker.
  if (!ctaDone && (proActive || justSubscribed) && !busy && !meQuery.isPending) {
    return (
      <ProState
        plan="pro"
        problem={null}
        confirming={{ checking: rechecking, notYet, onCheck: checkAgain }}
        onDone={close}
      />
    );
  }

  const checking = meQuery.isPending;
  const loading = checking || plansQuery.isPending;
  const showCta = !pending && !unavailable && !loading && !plansQuery.isError;

  return (
    <View className="flex-1 bg-canvas" style={{ paddingTop: insets.top }}>
      <TopBar onClose={close} onRestore={unavailable ? undefined : restore} restoring={busy === "restore"} />

      <ScrollView contentContainerStyle={{ paddingBottom: 16 }} showsVerticalScrollIndicator={false}>
        <View className="w-full self-center px-4" style={{ maxWidth: MAX_WIDTH }}>
          <Reveal index={0}>
            <ScrambleText
              text={PAYWALL_HEADLINE}
              accessibilityRole="header"
              containerClassName="mt-2"
              className="font-display-heavy text-ink"
              style={HERO}
              textBreakStrategy="balanced"
            />
            {/* The one benefit, said once. Cancelling is in the disclosure under the plans. */}
            <Text className="mt-2 font-sans text-body text-ink-2">{`Free covers ${limit} saves a month. Pro gives you ${groupDigits(MONTHLY_SAVES.pro)}.`}</Text>
          </Reveal>

          <Reveal index={1}>
            <View className="mt-6">
              {loading ? (
                <SkeletonGroup style={{ gap: 12 }}>
                  <Skeleton style={{ height: 92, borderRadius: 16 }} />
                  <Skeleton style={{ height: 68, borderRadius: 16 }} />
                </SkeletonGroup>
              ) : plansQuery.isError ? (
                <View className="rounded-2xl border border-hairline bg-card p-4">
                  <Text className="font-sans-semibold text-body text-ink">{"Couldn't load the plans"}</Text>
                  <Text className="mt-0.5 font-sans text-meta text-ink-2">
                    {plansQuery.error instanceof BillingError ? plansQuery.error.message : "Check your connection and try again."}
                  </Text>
                  <Button title="Try again" variant="secondary" onPress={() => plansQuery.refetch()} loading={plansQuery.isRefetching} className="mt-3" />
                </View>
              ) : (
                <>
                  <View accessibilityRole="radiogroup" className="gap-3">
                    {plans.map((p) => (
                      <PlanCard key={p.id} plan={p} checked={selected?.id === p.id} savePercent={savePercent} onPress={() => setPicked(p.id)} />
                    ))}
                  </View>
                  {/* The yearly price a day, from the store's own price and currency (PAY-4). */}
                  {yearly && perDay(yearly) ? (
                    <Text className="mt-3 font-sans text-meta text-ink-2">{`Yearly is about ${perDay(yearly)} a day, less than a coffee.`}</Text>
                  ) : null}
                </>
              )}
            </View>
          </Reveal>

          {/* The full terms sit right under the plans, in the scroll, so the pinned footer stays small. */}
          <Reveal index={2}>
            {!unavailable && selected && !loading ? (
              <Text className="mt-4 font-sans text-meta text-ink-2">{disclosure(selected)}</Text>
            ) : null}
            <View className="-ml-3 mt-1 flex-row items-center">
              <LegalLink label="Terms" onPress={() => router.push("/legal/terms")} />
              <Text className="font-sans text-meta text-ink-3">·</Text>
              <LegalLink label="Privacy" onPress={() => router.push("/legal/privacy")} />
            </View>
          </Reveal>

          <Reveal index={3}>
            <View className="mt-6">
              <Text accessibilityRole="header" className="font-display text-display-sm text-ink">
                Questions
              </Text>
              {paywallFaq(limit, plans.find((p) => p.trialDays)?.trialDays ?? null).map(({ q, a }) => (
                <View key={q} className="mt-4">
                  <Text className="font-sans-semibold text-body text-ink">{q}</Text>
                  <Text className="mt-1 font-sans text-body text-ink-2">{a}</Text>
                </View>
              ))}
            </View>
            {/* The main button again, so it's right there once the questions are answered (PAY-10). The pinned one shows the progress. */}
            {showCta && selected ? (
              <Button title={ctaLabel(selected)} size="lg" onPress={subscribe} disabled={busy !== null} className="mt-6" />
            ) : null}
          </Reveal>
        </View>
      </ScrollView>

      <View className="border-t border-hairline bg-canvas" style={{ paddingBottom: Math.max(insets.bottom, 12) + 4 }}>
        <View className="w-full self-center px-4 pt-3" style={{ maxWidth: MAX_WIDTH }}>
          {notice ? (
            <Animated.View style={noticeShake.style}>
              <View className={`mb-3 rounded-xl px-3 py-2.5 ${notice.tone === "error" ? "bg-danger-soft" : "bg-raised"}`}>
                <Text accessibilityRole="alert" className={`font-sans text-meta ${notice.tone === "error" ? "text-danger" : "text-ink-2"}`}>
                  {notice.text}
                </Text>
                {notice.retry ? (
                  <Button title="Try again" variant="ghost" onPress={notice.retry === "buy" ? subscribe : restore} className="mt-1 self-start" />
                ) : null}
              </View>
            </Animated.View>
          ) : null}
          {pending ? (
            <>
              <View className="mb-3 rounded-xl bg-raised px-3 py-2.5">
                <Text accessibilityRole="alert" className="font-sans text-meta text-ink-2">
                  {PENDING_TEXT}
                </Text>
              </View>
              <Button title="Done" size="lg" onPress={close} />
            </>
          ) : (
            <>
              {/* One line above the button: the trial and the price. Reserved while the plans load, so the button doesn't jump. */}
              <View style={{ minHeight: 24 }}>
                {unavailable ? (
                  <Text className="mb-2 text-center font-sans text-meta text-ink-2">{UNAVAILABLE_MESSAGE}</Text>
                ) : selected && !loading ? (
                  <Text className="mb-2 text-center font-sans-medium text-meta text-ink">{priceSummary(selected)}</Text>
                ) : null}
              </View>
              <Button
                title={selected && !loading ? ctaLabel(selected) : "Continue"}
                size="lg"
                morph
                success={ctaDone}
                onPress={subscribe}
                loading={busy === "buy"}
                disabled={loading || !selected || unavailable || busy === "restore"}
              />
            </>
          )}
        </View>
      </View>
    </View>
  );
}

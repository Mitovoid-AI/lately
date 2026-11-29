import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";

import { ApiError, type ApiKey } from "../api/contract";
import { useApi } from "../api/index";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { SubScreen } from "../components/settings/SubScreen";
import { Skeleton, SkeletonGroup } from "../components/Skeleton";
import { TextField } from "../components/TextField";
import { useToast } from "../components/Toast";
import { config } from "../config";
import { useMe } from "../hooks/useSaves";
import { savedAgo } from "../lib/dates";
import { haptic } from "../lib/haptics";

const KEYS = ["api-keys"] as const;

/** What a key row says under its name. */
export function keyStatus(k: ApiKey, now = Date.now()): string {
  if (k.revoked_at) return `Revoked ${savedAgo(k.revoked_at, now).replace(/^Saved /, "")}`;
  const made = `Made ${savedAgo(k.created_at, now).replace(/^Saved /, "")}`;
  return `${made} · ${k.last_used_at ? `last used ${savedAgo(k.last_used_at, now).replace(/^Saved /, "")}` : "never used"}`;
}

/**
 * Account → API keys (Lately Pro, #54): read-only keys that let an agent or tool (Claude, a
 * script) read the person's saves through the API or the MCP server. A new key is shown once,
 * with a Copy button; afterwards only its first characters. Revoking stops it at once; revoked
 * keys stay listed so every change shows. Without Pro the screen says what it is and offers Pro.
 */
export function ApiKeysScreen() {
  const router = useRouter();
  const api = useApi();
  const queryClient = useQueryClient();
  const toast = useToast();
  const me = useMe().data;
  const pro = !!me && me.plan !== "free";
  const keys = useQuery({ queryKey: KEYS, queryFn: () => api.listApiKeys(), enabled: !!me });
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [busy, setBusy] = useState(false);
  const mcpUrl = `${config.apiUrl.replace(/\/$/, "")}/mcp`;

  async function create() {
    if (creating || !name.trim()) return;
    setCreating(true);
    setFailed(null);
    try {
      const made = await api.createApiKey(name.trim());
      haptic.success();
      setSecret(made.secret);
      setName("");
      await queryClient.invalidateQueries({ queryKey: KEYS });
    } catch (e) {
      haptic.error();
      setFailed(
        e instanceof ApiError && e.code === "KEY_LIMIT"
          ? "You can have 5 keys at a time. Revoke one first."
          : e instanceof ApiError && e.code === "PRO_REQUIRED"
            ? "API keys are part of Lately Pro."
            : "Couldn't make a key. Try again.",
      );
    } finally {
      setCreating(false);
    }
  }

  async function copy(text: string, what: string) {
    await Clipboard.setStringAsync(text);
    haptic.light();
    toast.show(`${what} copied`);
  }

  async function revoke() {
    if (!revoking || busy) return;
    setBusy(true);
    try {
      await api.revokeApiKey(revoking.id);
      haptic.medium();
      setRevoking(null);
      await queryClient.invalidateQueries({ queryKey: KEYS });
      toast.show("Key revoked");
    } catch {
      haptic.error();
      toast.show("Couldn't revoke it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SubScreen title="API keys">
      <Text accessibilityRole="header" className="font-display text-display-lg text-ink">
        API keys
      </Text>
      <Text className="mt-2 font-sans text-body text-ink-2">
        Let Claude or your own tools read your saves, for example &ldquo;plan my Goa trip from my saved reels&rdquo;. A key
        can only read; it can never change or delete anything.
      </Text>

      {!me ? (
        <SkeletonGroup label="Loading" style={{ marginTop: 16 }}>
          <Skeleton style={{ height: 48, borderRadius: 12 }} />
        </SkeletonGroup>
      ) : !pro ? (
        <View className="mt-5 rounded-2xl border border-hairline bg-card p-4">
          <Text className="font-sans-semibold text-body text-ink">Part of Lately Pro</Text>
          <Text className="mt-1 font-sans text-meta text-ink-2">
            Keys work while Pro is on. If Pro ends they pause, and work again when it&apos;s back.
          </Text>
          <Button title="Get Lately Pro" onPress={() => router.push("/pro")} className="mt-4" />
        </View>
      ) : (
        <>
          {secret ? (
            <View className="mt-5 rounded-2xl border border-hairline bg-card p-4">
              <Text accessibilityRole="header" className="font-sans-semibold text-body text-ink">
                Your new key
              </Text>
              <Text selectable className="mt-2 rounded-xl bg-raised px-3 py-2 font-sans text-meta text-ink">
                {secret}
              </Text>
              <Text className="mt-2 font-sans text-meta text-ink-2">
                Copy it now: Lately keeps only a fingerprint of it and won&apos;t show it again.
              </Text>
              <Button title="Copy key" icon="link" onPress={() => copy(secret, "Key")} className="mt-3" />
              <Button title="Done" variant="ghost" onPress={() => setSecret(null)} className="mt-1" />
            </View>
          ) : (
            <View className="mt-5">
              <TextField
                value={name}
                onChangeText={(t) => {
                  setName(t);
                  if (failed) setFailed(null);
                }}
                placeholder="Key name, e.g. Claude"
                accessibilityLabel="Key name"
                maxLength={60}
                onSubmitEditing={create}
              />
              {failed ? (
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className="mt-2 font-sans text-meta text-danger">
                  {failed}
                </Text>
              ) : null}
              <Button title="Create key" onPress={create} disabled={!name.trim()} loading={creating} className="mt-3" />
            </View>
          )}

          <Text className="mt-6 font-sans-semibold text-body text-ink">Your keys</Text>
          {keys.isLoading ? (
            <SkeletonGroup label="Loading your keys" style={{ marginTop: 8 }}>
              <Skeleton style={{ height: 56, borderRadius: 12 }} />
            </SkeletonGroup>
          ) : (keys.data ?? []).length === 0 ? (
            <Text className="mt-2 font-sans text-meta text-ink-2">No keys yet.</Text>
          ) : (
            <View className="mt-2 gap-2">
              {(keys.data ?? []).map((k) => (
                <View key={k.id} className="flex-row items-center rounded-2xl border border-hairline bg-card py-2 pl-4 pr-2">
                  <View className="mr-2 flex-1">
                    <Text className={`font-sans-semibold text-body ${k.revoked_at ? "text-ink-2" : "text-ink"}`}>{k.name}</Text>
                    <Text className="font-sans text-meta text-ink-2">{`${k.prefix}…`}</Text>
                    <Text className="font-sans text-caption text-ink-2">{keyStatus(k)}</Text>
                  </View>
                  {k.revoked_at ? null : (
                    <Button title="Revoke" variant="ghost" onPress={() => setRevoking(k)} />
                  )}
                </View>
              ))}
            </View>
          )}

          <View className="mt-6 rounded-2xl border border-hairline bg-card p-4">
            <Text className="font-sans-semibold text-body text-ink">Use it with Claude</Text>
            <Text className="mt-1 font-sans text-meta text-ink-2">
              Add Lately as an MCP server at this address, with your key as a bearer token:
            </Text>
            <Text selectable className="mt-2 rounded-xl bg-raised px-3 py-2 font-sans text-meta text-ink">
              {mcpUrl}
            </Text>
            <Button title="Copy address" variant="secondary" onPress={() => copy(mcpUrl, "Address")} className="mt-3" />
          </View>
        </>
      )}

      <ConfirmDialog
        visible={!!revoking}
        title={`Revoke “${revoking?.name ?? "this key"}”?`}
        message="Anything using it stops working at once. This can't be undone; you can make a new key."
        confirmLabel="Revoke"
        busy={busy}
        onConfirm={revoke}
        onCancel={() => setRevoking(null)}
      />
    </SubScreen>
  );
}

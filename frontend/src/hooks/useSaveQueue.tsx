import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";

import { useApi } from "../api/index";
import { useAuth } from "../auth/AuthProvider";
import { useToast } from "../components/Toast";
import { config } from "../config";
import { sendDeviceHint } from "../lib/deviceFetch";
import { refreshSaveViews } from "../lib/queryClient";
import { dequeueSave, enqueueSave, flushQueue, queueKey, readQueue, type QueuedSave } from "../lib/saveQueue";
import { deviceStore, type KeyValueStore } from "../lib/storage";

/** How often a non-empty queue is retried while the app is open (catches reconnects). */
export const QUEUE_RETRY_MS = 30_000;

interface SaveQueueValue {
  queued: QueuedSave[];
  /** Keep a save for later (createSave failed with NETWORK). */
  enqueue(text: string): Promise<void>;
  /** Take a text off the queue (it was saved another way). */
  dequeue(text: string): Promise<void>;
  /** Try sending everything queued now. */
  flush(): Promise<void>;
  flushing: boolean;
}

const SaveQueueContext = createContext<SaveQueueValue>({
  queued: [],
  enqueue: async () => {},
  dequeue: async () => {},
  flush: async () => {},
  flushing: false,
});

export function useSaveQueue() {
  return useContext(SaveQueueContext);
}

const reels = (n: number) => (n === 1 ? "1 reel" : `${n} reels`);
const shares = (n: number) => (n === 1 ? "1 share" : `${n} shares`);

/**
 * Why shares waiting on the queue were refused for good, one sentence per reason, so the toast
 * says what went wrong and what to do about it instead of a bare "couldn't save".
 */
export function droppedMessage(codes: readonly string[]): string {
  const count = (code: string) => codes.filter((c) => c === code).length;
  const quota = count("QUOTA_EXCEEDED");
  const noLink = count("BAD_URL");
  const tooLong = count("TOO_LARGE");
  // Anything else the server refused (BAD_REQUEST, NOT_FOUND): nothing the person can fix.
  const other = codes.length - quota - noLink - tooLong;
  const parts: string[] = [];
  if (quota) parts.push(`${reels(quota)} you shared offline didn't save: your waiting list is full.`);
  if (noLink) parts.push(`${noLink === 1 ? "1 share had" : `${noLink} shares had`} no reel link, so nothing was saved.`);
  if (tooLong) parts.push(`${shares(tooLong)} ${tooLong === 1 ? "was" : "were"} too long to save.`);
  if (other) parts.push(`Lately couldn't save ${reels(other)} you shared offline.`);
  return parts.join(" ");
}

/**
 * What the toast says after queued shares went through: past the month's free saves a reel is kept
 * as waiting (#56), not lost, and the toast says which.
 */
export function savedMessage(made: number, waiting: number): string {
  if (waiting === 0) return `Saved ${reels(made)} you shared offline`;
  const wait = `${waiting === 1 ? "1 waits" : `${waiting} wait`} for next month's free saves.`;
  return made === 0
    ? `Kept ${reels(waiting)} you shared offline. ${waiting === 1 ? "It waits" : "They wait"} for next month's free saves.`
    : `Saved ${reels(made + waiting)} you shared offline. ${wait}`;
}

/**
 * The offline save queue for the signed-in account: retried when the app comes to the
 * foreground, on sign-in, and every 30 s while anything is waiting.
 */
export function SaveQueueProvider({
  children,
  store = deviceStore,
  retryMs = QUEUE_RETRY_MS,
}: {
  children: ReactNode;
  store?: KeyValueStore;
  retryMs?: number;
}) {
  const api = useApi();
  const { status, user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const key = status === "signed-in" && user ? queueKey(user.id) : null;
  const [queued, setQueued] = useState<QueuedSave[]>([]);
  const [flushing, setFlushing] = useState(false);
  const running = useRef(false);

  const flush = useCallback(async () => {
    if (!key || running.current) return;
    running.current = true;
    setFlushing(true);
    try {
      const pending = await readQueue(store, key);
      if (pending.length === 0) {
        setQueued([]);
        return;
      }
      const r = await flushQueue(store, key, api);
      setQueued(r.remaining);
      if (r.saved.length) {
        refreshSaveViews(queryClient);
        const waiting = r.saved.filter((s) => s.result.status === "waiting").length;
        toast.show(savedMessage(r.saved.length - waiting, waiting));
        // The phone's own read of each reel, as the save sheet sends after a live save. One at a
        // time, in the background: never awaited, never fails the flush (sendDeviceHint never rejects).
        void (async () => {
          for (const { item, result } of r.saved) {
            await sendDeviceHint({ api, mode: config.apiMode, platform: Platform.OS, text: item.text, result });
          }
        })();
      }
      if (r.dropped.length) toast.show(droppedMessage(r.dropped.map((d) => d.code)));
    } finally {
      running.current = false;
      setFlushing(false);
    }
  }, [key, store, api, queryClient, toast]);

  const enqueue = useCallback(
    async (text: string) => {
      if (!key) return;
      setQueued(await enqueueSave(store, key, text));
    },
    [key, store],
  );

  const dequeue = useCallback(
    async (text: string) => {
      if (!key) return;
      setQueued(await dequeueSave(store, key, text));
    },
    [key, store],
  );

  // On sign-in (or a new account): load and try the queue.
  useEffect(() => {
    if (!key) return;
    let active = true;
    readQueue(store, key).then((items) => {
      if (!active) return;
      setQueued(items);
      if (items.length) flush();
    });
    return () => {
      active = false;
    };
  }, [key, store, flush]);

  // Back in the foreground: the connection may be back.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") flush();
    });
    return () => sub?.remove();
  }, [flush]);

  // While something waits, keep trying.
  const waiting = queued.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => flush(), retryMs);
    return () => clearInterval(id);
  }, [waiting, retryMs, flush]);

  const value = useMemo(
    () => ({ queued: key ? queued : [], enqueue, dequeue, flush, flushing }),
    [key, queued, enqueue, dequeue, flush, flushing],
  );
  return <SaveQueueContext.Provider value={value}>{children}</SaveQueueContext.Provider>;
}

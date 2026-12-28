import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { largeHistoryRows } from "./historyStorage.js";
import { trackHistory } from "./workspace.js";
import { openHistoryStore } from "./workspaceBackup.js";
import type { FeedResult, Observation } from "./types";

type Options = {
  paused: boolean;
  restored: RefObject<boolean>;
  extension: string | null;
  notify: (message: string) => void;
  focus: () => { selectedId?: string; watchIds: string[] };
};

// One archive spans both maps. The latest in-memory reports are also available
// to workspace exports while an earlier batch is being encoded in a worker.
export function useObservationHistory(
  flights: FeedResult | undefined,
  station: FeedResult | undefined,
  { paused, restored, extension, notify, focus }: Options,
) {
  const [historyStore] = useState(() => openHistoryStore());
  const [trackSamples, setTrackSamples] = useState<Observation[]>(() => historyStore.load());
  const dirtyHistory = useRef(false);
  const historyBuffer = useRef(trackSamples);
  // Clear must also survive switching maps, pausing and unrelated feed updates.
  const accepted = useRef<Partial<Record<"flights" | "station", Observation[]>>>({});
  const cleared = useRef(new Map<string, number>());
  const historyFocus = useEffectEvent(focus);
  const historySaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const parts = useRef<MessageChannel | null>(null);
  const historyWorker = useRef<Worker | null>(null);
  const historyWarning = useRef("");
  const cancelHistorySave = useCallback(() => {
    parts.current?.port1.close();
    parts.current?.port2.close();
    parts.current = null;
    historyWorker.current?.terminate();
    historyWorker.current = null;
    if (historySaveTimer.current) {
      clearTimeout(historySaveTimer.current);
      historySaveTimer.current = null;
    }
  }, []);
  const flushHistory = useCallback((event?: Event, prepared?: string) => {
    if (restored.current) return;
    const explicit = event?.type === "tw-history-flush";
    if (!dirtyHistory.current && !explicit && event?.type !== "storage") return;
    cancelHistorySave();
    const check = historyStore.check();
    const status = dirtyHistory.current && check === "current"
      ? historyStore.flush(historyBuffer.current, prepared) : check;
    if (status === "current") return;
    if (status === "saved") {
      dirtyHistory.current = false;
      historyWarning.current = "";
    } else if (explicit || status !== historyWarning.current) {
      historyWarning.current = status;
      notify(status === "damaged"
        ? "Stored history could not be read. Export new reports from Observed history before clearing or restoring."
        : status === "changed"
          ? "Stored history changed outside this tab. Export this tab’s reports before reloading."
          : "New history is only in memory. Download a workspace backup to keep it.");
    }
  }, [cancelHistorySave, historyStore, notify, restored]);
  const saveHistory = useCallback(() => {
    if (historyWorker.current) return;
    cancelHistorySave();
    const batch = historyBuffer.current;
    if (!dirtyHistory.current || restored.current) return;
    if (batch.length < largeHistoryRows || document.hidden ||
        !navigator.onLine || historyStore.check() !== "current") {
      flushHistory();
      return;
    }
    try {
      const worker = new Worker(new URL("./historySave.worker.ts", import.meta.url), {
        type: "module", name: "TurboWorld history",
      });
      historyWorker.current = worker;
      const finish = (value?: string) => {
        if (historyWorker.current !== worker) return;
        cancelHistorySave();
        // Never commit an obsolete snapshot after new arrivals, Clear or Restore.
        if (historyBuffer.current === batch) flushHistory(undefined, value);
        else if (dirtyHistory.current) historySaveTimer.current = setTimeout(saveHistory, 1000);
      };
      worker.onmessage = event => finish(event.data);
      worker.onerror = () => finish();
      worker.onmessageerror = () => finish();
      // Timers in a busy WebKit tab can be throttled for hundreds of
      // milliseconds per chunk. Keep yielding before each part without
      // chaining clamped timers. The watchdog detects five seconds without
      // progress, not five seconds from the beginning of a healthy upload.
      const channel = new MessageChannel();
      parts.current = channel;
      // A single structured clone of 5,000 nested reports stalls pan and
      // pinch on the sending thread, even with compression in a worker.
      // Yield to input between small writes. Only a complete, current batch
      // may replace the last good archive.
      const post = (offset: number) => {
        if (historyWorker.current !== worker) return;
        if (historyBuffer.current !== batch) return finish();
        if (historySaveTimer.current) clearTimeout(historySaveTimer.current);
        historySaveTimer.current = setTimeout(() => finish(), 5000);
        const end = Math.min(offset + 100, batch.length);
        try {
          worker.postMessage({
            json: JSON.stringify(batch.slice(offset, end)), total: batch.length, last: end === batch.length,
          });
          if (end < batch.length) channel.port2.postMessage(end);
        } catch { finish(); }
      };
      channel.port1.onmessage = event => post(event.data);
      post(0);
    } catch { flushHistory(); }
  }, [cancelHistorySave, flushHistory, historyStore, restored]);

  // The user can export or leave as soon as a new report becomes visible.
  // Publish to the in-memory buffer before paint, then update charts after
  // paint. Compression and storage stay outside the layout phase.
  useLayoutEffect(() => {
    if (paused || restored.current) return;
    const fresh = (key: "flights" | "station", feed?: FeedResult) => {
      if (!feed || feed.status !== "live" || feed.stale || accepted.current[key] === feed.items)
        return [];
      accepted.current[key] = feed.items;
      return feed.items;
    };
    const live = fresh("flights", flights).concat(fresh("station", station))
      .filter((o) => {
        if ((o.kind !== "flights" && o.kind !== "iss") || o.details?.modelBased || o.details?.imported) return false;
        if (!cleared.current.size) return true;
        const key = o.kind + ":" + o.id;
        const last = cleared.current.get(key);
        if (last === undefined) return true;
        if (reportTime(o) <= last) return false;
        cleared.current.delete(key);
        return true;
      });
    if (live.length) {
      const next = trackHistory(historyBuffer.current, live, Date.now(), historyFocus());
      if (next === historyBuffer.current) return;
      historyBuffer.current = next;
      dirtyHistory.current = true;
      if (!historySaveTimer.current)
        historySaveTimer.current = setTimeout(saveHistory, 20000);
    }
  }, [flights, station, saveHistory, paused, restored]);
  useEffect(() => {
    if (trackSamples !== historyBuffer.current) setTrackSamples(historyBuffer.current);
  }, [flights, station, paused, trackSamples]);
  useLayoutEffect(() => {
    const saveWhenHidden = () => { if (document.hidden) flushHistory(); };
    const checkOtherTab = (event: StorageEvent) => {
      if (event.key === "turboworld.history" || event.key === null) flushHistory(event);
    };
    window.addEventListener("storage", checkOtherTab);
    document.addEventListener("visibilitychange", saveWhenHidden);
    window.addEventListener("pagehide", flushHistory);
    window.addEventListener("tw-history-flush", flushHistory);
    return () => {
      document.removeEventListener("visibilitychange", saveWhenHidden);
      window.removeEventListener("storage", checkOtherTab);
      window.removeEventListener("pagehide", flushHistory);
      window.removeEventListener("tw-history-flush", flushHistory);
      flushHistory();
    };
  }, [flushHistory]);
  useEffect(() => {
    if (extension) saveHistory();
  }, [extension, saveHistory]);

  function clearHistory() {
    historyStore.clear();
    // A browser reconnect can redeliver the same cached source response.
    // Remember only the timestamps of the current batch, in memory, until
    // each source advances. Do not keep a second copy of deleted history.
    cleared.current.clear();
    for (const feed of [accepted.current.flights, accepted.current.station]) {
      for (const o of feed ?? []) {
        const time = reportTime(o);
        if (Number.isFinite(time)) cleared.current.set(o.kind + ":" + o.id, time);
      }
    }
    historyWarning.current = "";
    cancelHistorySave();
    historyBuffer.current = [];
    dirtyHistory.current = false;
    setTrackSamples(historyBuffer.current);
  }
  return { trackSamples, history: () => historyBuffer.current, clearHistory, cancelHistorySave };
}

function reportTime(o: Observation) {
  return typeof o.time === "number" ? o.time : Date.parse(o.time ?? "");
}

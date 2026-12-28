import { useCallback, useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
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
  // A selection change alone must not insert reports after Clear.
  const historyFocus = useEffectEvent(focus);
  const historySaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextPart = useRef<number | undefined>(undefined);
  const historyWorker = useRef<Worker | null>(null);
  const historyWarning = useRef("");
  const cancelHistorySave = useCallback(() => {
    window.clearTimeout(nextPart.current);
    nextPart.current = undefined;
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
      historySaveTimer.current = setTimeout(() => finish(), 5000);
      // A single structured clone of 5,000 nested reports stalls pan and
      // pinch on the sending thread, even with compression in a worker.
      // Yield to input between small writes. Only a complete, current batch
      // may replace the last good archive.
      const post = (offset: number) => {
        if (historyWorker.current !== worker) return;
        if (historyBuffer.current !== batch) return finish();
        const end = Math.min(offset + 100, batch.length);
        try {
          worker.postMessage({
            json: JSON.stringify(batch.slice(offset, end)), total: batch.length, last: end === batch.length,
          });
          if (end < batch.length) nextPart.current = window.setTimeout(() => post(end), 0);
        } catch { finish(); }
      };
      post(0);
    } catch { flushHistory(); }
  }, [cancelHistorySave, flushHistory, historyStore, restored]);

  useEffect(() => {
    if (paused || restored.current) return;
    const live = [flights, station]
      .flatMap((f) => (f?.status === "live" && !f.stale ? f.items : []))
      .filter((o) => ["flights", "iss"].includes(o.kind) && !o.details?.modelBased && !o.details?.imported);
    if (live.length) {
      const next = trackHistory(historyBuffer.current, live, Date.now(), historyFocus());
      if (next === historyBuffer.current) return;
      historyBuffer.current = next;
      dirtyHistory.current = true;
      setTrackSamples(next);
      if (!historySaveTimer.current)
        historySaveTimer.current = setTimeout(saveHistory, 20000);
    }
  }, [flights, station, saveHistory, paused, restored]);
  useEffect(() => {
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
    historyWarning.current = "";
    cancelHistorySave();
    historyBuffer.current = [];
    dirtyHistory.current = false;
    setTrackSamples([]);
  }
  return { trackSamples, history: () => historyBuffer.current, clearHistory, cancelHistorySave };
}

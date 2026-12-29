import { useCallback, useEffect, useRef, useState } from "react";
import type { FeedResult } from "./types";
import { requestFeed } from "./feedRequest.js";
import { missedRefresh, olderSnapshot, retryDelayMs } from "./feed-state.js";
import { isOnline, useOnline, useResumeVersion } from "./useOnline";

export type Report<T = FeedResult> = {
  data?: T;
  loading: boolean;
  error?: string;
  retryAt?: number;
  refresh: () => void;
};
type State<T> = Omit<Report<T>, "refresh"> & { address: string };
const waiting = "Waiting for a recent report.";

/** An address owns its last good result. Switching locations hides it even
 * before effects run. Retry timers start after completion, never in parallel. */
export function useReport<T = FeedResult>(
  address: string | undefined,
  { paused = false, interval = 300_000 }: { paused?: boolean; interval?: number } = {},
): Report<T> {
  const [state, setState] = useState<State<T>>();
  const online = useOnline();
  // Re-evaluate missedRefresh even while automatic updates are paused.
  useResumeVersion();
  const lastGood = useRef<{ key: string; result: T } | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const cooldowns = useRef(new Map<string, number>());
  const refresh = useCallback(() => {
    if (!address || !isOnline() || (cooldowns.current.get(address) || 0) > Date.now()) return;
    setAttempt(count => count + 1);
  }, [address]);
  const pausedRef = useRef(paused);
  const resumeRef = useRef<(() => void) | undefined>(undefined);
  // Pause only automatic work. Loading a new selection or pressing Refresh
  // remains intentional even when scheduled live updates have been paused.
  useEffect(() => {
    pausedRef.current = paused;
    if (!paused) resumeRef.current?.();
  }, [paused]);
  useEffect(() => {
    if (lastGood.current?.key !== address) lastGood.current = undefined;
    if (!address) {
      setState(undefined);
      return;
    }
    const key = address;
    let timer: number | undefined;
    let release: number | undefined;
    function releaseLimit(at: number) {
      clearTimeout(release);
      release = window.setTimeout(() => {
        setState(old => old?.address === key && old.retryAt === at ? { ...old, retryAt: undefined } : old);
      }, Math.max(0, at - Date.now()));
    }
    let active: AbortController | undefined;
    let disposed = false;
    for (const [url, until] of cooldowns.current) {
      if (until <= Date.now()) cooldowns.current.delete(url);
    }
    let due = cooldowns.current.get(key) ?? 0;
    let failures = 0;
    let initial = true;
    async function load() {
      if (disposed || active || document.hidden || !isOnline() || (!initial && pausedRef.current)) return;
      if (Date.now() < due) {
        clearTimeout(timer);
        timer = window.setTimeout(load, Math.max(1, due - Date.now()));
        return;
      }
      initial = false;
      clearTimeout(timer);
      const request = new AbortController();
      active = request;
      setState((old) => ({
        ...(old?.address === key ? old : {}), address: key, retryAt: undefined, loading: true,
      }));
      let delay = interval;
      let retryAfter = 0;
      try {
        const { result, response } = await requestFeed(key, { signal: request.signal });
        if (disposed || request.signal.aborted) return;
        if (!response.ok || result.status === "unavailable" || result.stale ||
            (Array.isArray(result.items) && !result.items.length)) {
          retryAfter = retryDelayMs(response.headers.get("Retry-After"));
          if (retryAfter) {
            const until = Date.now() + retryAfter;
            cooldowns.current.set(key, until);
            releaseLimit(until);
          }
          throw new Error(result.error || (result.stale ? "The provider returned a stale report." : "No report is available."));
        }
        if (olderSnapshot(lastGood.current?.result, result))
          throw new Error("The provider returned an older report. Waiting for a newer update.");
        lastGood.current = { key, result };
        failures = 0;
        cooldowns.current.delete(key);
        const overdue = missedRefresh(result, interval, Date.now());
        if (result.partial || result.warnings?.length || overdue)
          delay = Math.min(interval, 60_000);
        setState({ address: key, loading: false, data: result, error: overdue ? waiting : undefined });
      } catch (error) {
        if (disposed || request.signal.aborted) return;
        delay = Math.max(Math.min(interval, 15_000 * 2 ** Math.min(failures++, 5)),
          retryAfter);
        setState((old) => ({
          address: key, data: old?.address === key ? old.data : undefined, loading: false,
          error: error instanceof Error ? error.message : "Source unavailable.",
          retryAt: cooldowns.current.get(key),
        }));
      } finally {
        if (active !== request) return;
        active = undefined;
        if (!disposed) {
          due = Date.now() + delay;
          timer = window.setTimeout(load, delay);
        }
      }
    }
    function resume() {
      clearTimeout(timer);
      if (document.hidden || !isOnline()) {
        if (active) {
          active.abort();
          active = undefined;
        }
        setState(old => old?.address === key ? {
          ...old, loading: false, error: isOnline() ? old.error : "Offline. Waiting for a connection.",
        } : old);
        return;
      }
      void load();
    }
    function reconnect() {
      due = cooldowns.current.get(key) ?? 0;
      resume();
    }
    resumeRef.current = resume;
    if (due > Date.now()) {
      releaseLimit(due);
      setState({ address: key, loading: false, error: "Provider rate limit.", retryAt: due });
      timer = window.setTimeout(load, due - Date.now());
    } else queueMicrotask(() => { if (!disposed) void load(); });
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("offline", resume);
    window.addEventListener("online", reconnect);
    window.addEventListener("pageshow", resume);
    return () => {
      disposed = true;
      resumeRef.current = undefined;
      active?.abort();
      clearTimeout(timer);
      clearTimeout(release);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("offline", resume);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("pageshow", resume);
    };
  }, [address, attempt, interval]);
  if (address && !online) return {
    loading: false, refresh, data: state?.address === address ? state.data : undefined,
    error: "Offline. Waiting for a connection.",
  };
  if (!state || state.address !== address) return { loading: !!address, refresh };
  // An old cached response can still be HTTP 200 after a long sleep.
  // Compare the API fetch timestamp, not model hours or publication years.
  // Keep the readings visible and held throughout the replacement request.
  const error = state.retryAt
    ? `${state.error} Retry available at ${new Date(state.retryAt).toLocaleTimeString()}.`
    : state.error ?? (missedRefresh(state.data, interval, Date.now()) ? waiting : undefined);
  return { ...state, error, refresh };
}

export function localReportUrl(kind: "weather" | "airQuality", target?: { lat: number; lon: number }) {
  if (!target || !Number.isFinite(target.lat) || !Number.isFinite(target.lon) ||
      Math.abs(target.lat) > 90 || Math.abs(target.lon) > 180) return;
  return `/api/feed?kind=${kind}&lat=${+target.lat.toFixed(3)}&lon=${+target.lon.toFixed(3)}`;
}

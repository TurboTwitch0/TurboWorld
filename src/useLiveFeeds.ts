import { useCallback, useEffect, useRef, useState } from "react";
import type { FeedResult } from "./types";
import { requestFeed } from "./feedRequest.js";
import { mergeFeedResult } from "./feed-state.js";
type Center = { lat: number; lon: number };
type Task = { key: string; kind: string; region?: string };
const FLIGHTS: Task = { key: "flights", kind: "flights" };
const FAST: Task[] = [FLIGHTS, { key: "iss", kind: "iss" }];
const MINUTE: Task[] = [
  { key: "earthquakes", kind: "earthquakes" },
  { key: "news", kind: "news" },
  { key: "quotes", kind: "quotes" },
];
const CAMERA_CATALOGS: Task[] = [
  { key: "cameraLondon", kind: "cameras", region: "london" },
  { key: "cameraCalifornia", kind: "cameras", region: "california" },
];
const CATALOG: Task[] = [{ key: "events", kind: "events" }, ...CAMERA_CATALOGS];
/** Independent cadences, one active request per feed, stale response protection and last-good retention. */
export function useLiveFeeds(
  center: Center,
  paused: boolean,
  atlasVisible = true,
) {
  const [feeds, setFeeds] = useState<Record<string, FeedResult>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const manualRefreshCount = useRef(0);
  const latest = useRef({ center, paused });
  latest.current = { center, paused };
  const requests = useRef(
    new Map<
      string,
      { signature: string; controller: AbortController; promise: Promise<void> }
    >(),
  );
  const cooldowns = useRef(new Map<string, number>());
  const failures = useRef(new Map<string, number>());
  const pending = useRef<Record<string, FeedResult>>({});
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  const publish = useCallback((key: string, value: FeedResult) => {
    failures.current.set(
      key,
      value.status === "unavailable" ? (failures.current.get(key) || 0) + 1 : 0,
    );
    pending.current[key] = value;
    if (flushTimer.current) return;
    flushTimer.current = setTimeout(() => {
      flushTimer.current = null;
      if (!mounted.current) return;
      const values = pending.current;
      pending.current = {};
      setFeeds((previous) => {
        const next = { ...previous };
        for (const [name, incoming] of Object.entries(values)) {
          next[name] = mergeFeedResult(previous[name], incoming);
        }
        return next;
      });
      setLoading(false);
    }, 24);
  }, []);
  const pull = useCallback(
    async (task: Task, area: Center) => {
      const params = new URLSearchParams({ kind: task.kind });
      if (task.kind === "flights") {
        params.set("lat", String(area.lat));
        params.set("lon", String(area.lon));
      }
      if (task.region) params.set("region", task.region);
      const address =
        task.kind === "quotes" ? "/api/markets" : `/api/feed?${params}`;
      if ((cooldowns.current.get(address) || 0) > Date.now()) return;
      const existing = requests.current.get(task.key);
      if (existing?.signature === address) return existing.promise;
      existing?.controller.abort();
      const controller = new AbortController();
      const job = {
        signature: address,
        controller,
        promise: Promise.resolve(),
      };
      job.promise = (async () => {
        try {
          const { response, result } = await requestFeed(address, {
            signal: controller.signal,
            cache:
              task.kind === "flights" || task.kind === "iss"
                ? "no-store"
                : "default",
          });
          const retryAfter = response.headers.get("Retry-After");
          if (
            retryAfter &&
            (response.status === 429 || response.status === 503)
          ) {
            const seconds = Number(retryAfter);
            const delay = Number.isFinite(seconds)
              ? seconds * 1000
              : Date.parse(retryAfter) - Date.now();
            if (delay > 0)
              cooldowns.current.set(
                address,
                Date.now() + Math.min(delay, 3600000),
              );
          } else if (response.ok) cooldowns.current.delete(address);
          if (controller.signal.aborted || !mounted.current) return;
          publish(
            task.key,
            task.kind === "flights"
              ? { ...result, center: result.center || area }
              : result,
          );
        } catch (error) {
          if (controller.signal.aborted || !mounted.current) return;
          publish(task.key, {
            items: [],
            source: task.key,
            updatedAt: new Date().toISOString(),
            status: "unavailable",
            error:
              error instanceof Error ? error.message : "Source unavailable",
            ...(task.kind === "flights" ? { center: area } : {}),
          });
        } finally {
          if (requests.current.get(task.key) === job)
            requests.current.delete(task.key);
        }
      })();
      requests.current.set(task.key, job);
      return job.promise;
    },
    [publish],
  );
  const run = useCallback(
    (tasks: Task[], area = latest.current.center) =>
      Promise.all(tasks.map((task) => pull(task, area))),
    [pull],
  );
  const refresh = useCallback(
    async (all = true, override?: Center) => {
      if (manualRefreshCount.current++ === 0) setRefreshing(true);
      try {
        await run(
          all ? [...FAST, ...MINUTE, ...CATALOG] : [FLIGHTS],
          override || latest.current.center,
        );
      } finally {
        if (--manualRefreshCount.current === 0 && mounted.current)
          setRefreshing(false);
      }
    },
    [run],
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const job of requests.current.values()) job.controller.abort();
      requests.current.clear();
      if (flushTimer.current) {
        clearTimeout(flushTimer.current);
        flushTimer.current = null;
      }
    };
  }, []);
  useEffect(() => {
    if (paused) {
      for (const job of requests.current.values()) job.controller.abort();
      return;
    }
    if (!atlasVisible) {
      for (const [key, job] of requests.current) {
        if (key === "flights") continue;
        requests.current.delete(key);
        job.controller.abort();
      }
    }
    let stopped = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const schedule = (tasks: Task[], interval: number) => {
      const cycle = async () => {
        if (stopped) return;
        const startedAt = performance.now();
        if (document.visibilityState !== "hidden") await run(tasks);
        if (!stopped) {
          // Keep a target start-to-start cadence without overlapping requests.
          // A slow provider must not add another full interval after it replies.
          const failedAttempts = Math.max(
            ...tasks.map((task) => failures.current.get(task.key) || 0),
          );
          const cadence = failedAttempts
            ? Math.min(interval, 10000 * 2 ** Math.min(failedAttempts - 1, 4))
            : interval;
          const delay = Math.max(
            1000,
            cadence - (performance.now() - startedAt),
          );
          const t = setTimeout(() => {
            timers.delete(t);
            void cycle();
          }, delay);
          timers.add(t);
        }
      };
      void cycle();
    };
    const fast = atlasVisible ? FAST : [FLIGHTS];
    for (const task of fast) schedule([task], 8000);
    if (atlasVisible) {
      for (const task of MINUTE) schedule([task], 60000);
      for (const task of CATALOG) schedule([task], 300000);
    }
    const recover = () => {
      if (document.visibilityState !== "hidden" && !stopped)
        void run([
          ...fast,
          ...(atlasVisible ? [...MINUTE, ...CATALOG] : []).filter(
            (task) => (failures.current.get(task.key) || 0) > 0,
          ),
        ]);
    };
    const visible = () => {
      if (document.visibilityState === "visible") recover();
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", recover);
    return () => {
      stopped = true;
      for (const timer of timers) clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", recover);
    };
  }, [atlasVisible, paused, run]);
  // On a region change replace only telemetry; camera catalogues and world events keep their own cadence.
  const previousArea = useRef(`${center.lat},${center.lon}`);
  useEffect(() => {
    const key = `${center.lat},${center.lon}`;
    if (previousArea.current === key) return;
    previousArea.current = key;
    if (!paused && document.visibilityState !== "hidden")
      void run([FLIGHTS], center);
  }, [center.lat, center.lon, paused, run]);
  const loadCameraCatalogs = useCallback(() => run(CAMERA_CATALOGS), [run]);
  return {
    feeds,
    loading,
    refreshing,
    refresh,
    updateFeed: publish,
    loadCameraCatalogs,
  };
}

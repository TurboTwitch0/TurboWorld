import { pollInterval } from "../lib/feedTiming.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FeedResult } from "./types";
import { requestFeed } from "./feedRequest.js";
import { mergeFeedResult, nextFeedAttempt, sameFeedCenter, retryDelayMs, missedRefresh } from "./feed-state.js";
type Center = { lat: number; lon: number };
type Task = { key: string; kind: string; region?: string };
const FLIGHTS: Task = { key: "flights", kind: "flights" };
const SHIPS: Task = { key: "ships", kind: "ships" };
const FAST: Task[] = [FLIGHTS, { key: "iss", kind: "iss" }];
const REGIONAL_AND_WORLD: Task[] = [
  { key: "earthquakes", kind: "earthquakes" },
  { key: "news", kind: "news" },
  { key: "quotes", kind: "quotes" },
];
const CAMERA_CATALOGS: Task[] = [
  { key: "cameraLondon", kind: "cameras", region: "london" },
  { key: "cameraCalifornia", kind: "cameras", region: "california" },
];
const CATALOG: Task[] = [{ key: "events", kind: "events" }, ...CAMERA_CATALOGS];
const ALL = [...FAST, ...REGIONAL_AND_WORLD, ...CATALOG];
const GLOBE = [FLIGHTS];
const GLOBE_CAMERAS = [FLIGHTS, ...CAMERA_CATALOGS];
const WITH_MARINE = [...ALL, SHIPS];
function interval(task: Task) {
  return pollInterval(task.kind);
}
function addressFor(task: Task, area: Center) {
  const params = new URLSearchParams({kind:task.kind});
  if (task.kind === "flights") {
    params.set("lat", String(Math.round(area.lat * 1_000) / 1_000));
    params.set("lon", String(Math.round(area.lon * 1_000) / 1_000));
  }
  if (task.region) params.set("region", task.region);
  return task.kind === "quotes" ? "/api/markets" : `/api/feed?${params}`;
}
/** Independent cadences, one active request per feed, stale response protection and last-good retention. */
export function useLiveFeeds(
  center: Center,
  paused: boolean,
  atlasVisible = true,
  showVessels = false,
  globeCameras = false,
) {
  const enabledTasks = showVessels && atlasVisible ? WITH_MARINE : ALL;
  const scheduledTasks = atlasVisible ? enabledTasks : globeCameras ? GLOBE_CAMERAS : GLOBE;
  const [received, setFeeds] = useState<Record<string, FeedResult>>({});
  const [resumed, setResumed] = useState(0);
  // Filter before the next effect or network response can run. All consumers
  // (including the desk, source counters and alerts) see the same region.
  const feeds = useMemo(() => {
    const hideRegion = received.flights && !sameFeedCenter(received.flights.center, center);
    const hideShips = received.ships && !enabledTasks.includes(SHIPS);
    let scoped = received;
    if (hideRegion || hideShips) {
      scoped = { ...received };
      if (hideRegion) delete scoped.flights;
      if (hideShips) delete scoped.ships;
    }
    if (!paused) {
      const now = Date.now();
      for (const task of enabledTasks) {
        const feed = scoped[task.key];
        if (feed && missedRefresh(feed, interval(task), now)) {
          if (scoped === received) scoped = { ...received };
          scoped[task.key] = { ...feed, stale: true };
        }
      }
    }
    return scoped;
  }, [received, center.lat, center.lon, enabledTasks, atlasVisible, paused, resumed]);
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
  const schedule = useRef(new Map<string, {address: string; failures: number; due: number}>());
  const pending = useRef<Record<string, FeedResult>>({});
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  const publish = useCallback((key: string, value: FeedResult) => {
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
      const address = addressFor(task, area);
      const existing = requests.current.get(task.key);
      if (existing?.signature === address && !existing.controller.signal.aborted) return existing.promise;
      existing?.controller.abort();
      const started = Date.now();
      for (const [key, until] of cooldowns.current) {
        if (until <= started) cooldowns.current.delete(key);
      }
      const until = cooldowns.current.get(address);
      if (until) {
        if (task === FLIGHTS && !sameFeedCenter(latest.current.center, area)) {
          publish(task.key, {items:[], source:"Aircraft", updatedAt:new Date().toISOString(),
            center:area, status:"unavailable", error:"The flight source is rate limited. Waiting to retry."});
        }
        return;
      }
      function finish(value: FeedResult) {
        const previous = schedule.current.get(task.key);
        const failures = value.status === "unavailable"
          ? (previous?.address === address ? previous.failures : 0) + 1 : 0;
        const period = value.partial ? Math.min(60_000, interval(task)) : interval(task);
        const due = nextFeedAttempt({started, finished:Date.now(), interval:period, failures,
          retryAfter:cooldowns.current.get(address)});
        schedule.current.set(task.key, {address, failures, due});
        publish(task.key, value);
      }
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
            const delay = retryDelayMs(retryAfter);
            if (delay > 0) cooldowns.current.set(address, Date.now() + delay);
          } else if (response.ok) cooldowns.current.delete(address);
          if (controller.signal.aborted || !mounted.current) return;
          finish(
            task.kind === "flights"
              ? { ...result, center: result.center || area }
              : result,
          );
        } catch (error) {
          if (controller.signal.aborted || !mounted.current) return;
          finish({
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
  const manual = useCallback(
    async (tasks: Task[], override?: Center) => {
      if (manualRefreshCount.current++ === 0) setRefreshing(true);
      try {
        await run(tasks, override || latest.current.center);
      } finally {
        if (--manualRefreshCount.current === 0 && mounted.current)
          setRefreshing(false);
      }
    },
    [run],
  );
  const refresh = useCallback(
    (all = true, override?: Center) => manual(all ? enabledTasks : [FLIGHTS], override),
    [manual, enabledTasks],
  );
  const refreshSources = useCallback(
    (keys: string[]) => manual(enabledTasks.filter(task => keys.includes(task.key))),
    [manual, enabledTasks],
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
    for (const [key, job] of requests.current) {
      if (!paused && scheduledTasks.some(task => task.key === key)) continue;
      requests.current.delete(key);
      job.controller.abort();
    }
  }, [paused, scheduledTasks]);

  useEffect(() => {
    if (paused) return;
    const tasks = scheduledTasks;
    let stopped = false;
    const timers = new Map<string, number>();
    // Only one timer per feed. A manual refresh, view change or tab restore
    // reuses the active promise and the next due date of the same request.
    async function cycle(task: Task) {
      clearTimeout(timers.get(task.key));
      timers.delete(task.key);
      if (stopped || document.hidden) return;
      const area = latest.current.center;
      const address = addressFor(task, area);
      const previous = schedule.current.get(task.key);
      const due = Math.max(previous?.address === address ? previous.due : 0,
        cooldowns.current.get(address) ?? 0);
      if (Date.now() >= due) await pull(task, area);
      if (stopped || document.hidden) return;
      const current = addressFor(task, latest.current.center);
      if (current !== address) return;
      const next = schedule.current.get(task.key);
      const delay = Math.max(1_000, (next?.address === current ? next.due : 0) - Date.now(),
        (cooldowns.current.get(current) ?? 0) - Date.now());
      clearTimeout(timers.get(task.key));
      timers.set(task.key, window.setTimeout(() => void cycle(task), delay));
    }
    function resume(event?: Event) {
      if (event && !document.hidden) setResumed(value => value + 1);
      for (const task of tasks) void cycle(task);
    }
    function online() {
      for (const task of tasks) {
        const state = schedule.current.get(task.key);
        if (state?.failures) state.due = 0;
      }
      resume();
    }
    resume();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", online);
    return () => {
      stopped = true;
      for (const timer of timers.values()) clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", online);
    };
  }, [scheduledTasks, paused, pull, center.lat, center.lon]);
  const loadCameraCatalogs = useCallback(() => run(CAMERA_CATALOGS), [run]);
  return {
    feeds,
    loading,
    refreshing,
    refresh,
    refreshSources,
    loadCameraCatalogs,
  };
}

import { pollInterval } from "../lib/feedTiming.js";
import { isOnline, useOnline, useResumeVersion } from "./useOnline";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FeedResult } from "./types";
import type { CameraLayer } from "./cameras";
import { requestFeed } from "./feedRequest.js";
import { stationResult } from "./satellitePosition.js";
import { confirmsFollowScan, followScan } from "./automaticFlightScan.js";
import { mergeFeedResult, nextFeedAttempt, sameFeedCenter, retryDelayMs, missedRefresh } from "./feed-state.js";
type Center = { lat: number; lon: number };
type View = {
  atlasVisible: boolean;
  showVessels: boolean;
  globeCameras: CameraLayer;
  globeStation: boolean;
  followedId: () => string | null | undefined;
  moveScan: (area: Center & { name:string }) => void;
};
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
function cameraTasks(layer: CameraLayer) {
  return layer === "both" ? CAMERA_CATALOGS : CAMERA_CATALOGS.filter(task => task.key === layer);
}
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
  { atlasVisible, showVessels, globeCameras, globeStation, followedId, moveScan }: View,
) {
  const online = useOnline();
  const enabledTasks = showVessels && atlasVisible ? WITH_MARINE : ALL;
  const scheduledTasks = useMemo(() => {
    if (atlasVisible) return enabledTasks;
    const common = globeStation ? FAST : GLOBE;
    const traffic = cameraTasks(globeCameras);
    return traffic.length ? [...common, ...traffic] : common;
  }, [atlasVisible, enabledTasks, globeStation, globeCameras]);
  const [received, setFeeds] = useState<Record<string, FeedResult>>({});
  const resumed = useResumeVersion();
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
    if (!paused || !online) {
      const now = Date.now();
      for (const task of enabledTasks) {
        const feed = scoped[task.key];
        if (feed && !feed.stale && (!online || missedRefresh(feed, interval(task), now))) {
          if (scoped === received) scoped = { ...received };
          scoped[task.key] = { ...feed, stale: true };
        }
      }
    }
    return scoped;
  }, [received, center.lat, center.lon, enabledTasks, atlasVisible, paused, resumed, online]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const manualRefreshCount = useRef(0);
  const latest = useRef({ center, paused, followedId, moveScan, flights:feeds.flights });
  latest.current = { center, paused, followedId, moveScan, flights:feeds.flights };
  const requests = useRef(
    new Map<
      string,
      { signature: string; controller: AbortController; promise: Promise<void> }
    >(),
  );
  // Deadlines use elapsed time so civil clock corrections can neither
  // stall a feed nor shorten the provider's Retry-After.
  const cooldowns = useRef(new Map<string, number>());
  const schedule = useRef(new Map<string, {
    address: string; failures: number; due: number; wakeAt?: number;
  }>());
  const lastStart = useRef(new Map<string, {address: string; at: number}>());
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
          const checked = name === "iss" ? stationResult(previous[name], incoming) : incoming;
          const merged = mergeFeedResult(previous[name], checked);
          next[name] = isOnline() ? merged : { ...merged, stale: true };
        }
        return next;
      });
      setLoading(false);
    }, 24);
  }, []);
  const pull = useCallback(
    async (task: Task, area: Center, target?: ReturnType<typeof followScan>) => {
      if (!isOnline() || document.hidden) return;
      const requested = target?.area ?? area;
      const address = addressFor(task, requested);
      const signature = target ? address + "|" + target.id : address;
      const existing = requests.current.get(task.key);
      if (existing?.signature === signature && !existing.controller.signal.aborted) return existing.promise;
      existing?.controller.abort();
      const started = performance.now();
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
      // An interrupted fetch has no result and never reaches finish(). Keep
      // one monotonic timestamp per feed. The guard must expire even if
      // the system clock stalls or moves back while the device reconnects.
      lastStart.current.set(task.key, { address: addressFor(task, area), at: started });
      function finish(value: FeedResult) {
        // A scheduled Follow scan replaces a regular poll. Do not clear the
        // old region while it loads or move the map after the user leaves.
        let activeAddress = address;
        if (target) {
          const current = latest.current;
          if (!sameFeedCenter(current.center, area) || current.paused) return;
          if (current.followedId() !== target.id) {
            schedule.current.set(task.key, { address:addressFor(task, area), failures:0,
              due:nextFeedAttempt({started, finished:performance.now(), interval:interval(task), failures:0}) });
            return;
          }
          if (confirmsFollowScan(target, value)) {
            // Commit the feed and coverage together. Avoid a transient empty
            // layer or delayed batch from the former region.
            delete pending.current.flights;
            current.moveScan(target.area);
            setFeeds(previous => ({ ...previous, flights:value }));
          } else {
            activeAddress = addressFor(task, area);
            value = { source:"Aircraft", status:"unavailable", items:[], center:area,
              updatedAt:new Date().toISOString(),
              error:value.error || "The next area could not confirm this aircraft. Keeping the previous scan." };
          }
        }
        const previous = schedule.current.get(task.key);
        const failures = value.status === "unavailable"
          ? (previous?.address === activeAddress ? previous.failures : 0) + 1 : 0;
        const period = value.partial ? Math.min(60_000, interval(task)) : interval(task);
        const finished = performance.now();
        const due = nextFeedAttempt({started, finished, interval:period, failures,
          retryAfter:cooldowns.current.get(address)});
        // Some engines pause the monotonic clock in device sleep. On wake
        // allow a successful catalogue to expire by its wall time as well.
        const wakeAt = failures ? undefined : Date.now() + (due - finished);
        schedule.current.set(task.key, {address:activeAddress, failures, due, wakeAt});
        if (!target || activeAddress !== address) publish(task.key, value);
      }
      const controller = new AbortController();
      const job = {
        signature,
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
          if (controller.signal.aborted || !mounted.current) return;
          const retryAfter = response.headers.get("Retry-After");
          if (
            retryAfter &&
            (response.status === 429 || response.status === 503)
          ) {
            const delay = retryDelayMs(retryAfter);
            if (delay > 0) cooldowns.current.set(address, performance.now() + delay);
          } else if (response.ok) cooldowns.current.delete(address);
          finish(
            task.kind === "flights"
              ? { ...result, center: result.center || requested }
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
      if (online && !paused && scheduledTasks.some(task => task.key === key)) continue;
      requests.current.delete(key);
      job.controller.abort();
    }
  }, [paused, scheduledTasks, online]);

  useEffect(() => {
    if (online) return;
    // Returning to the network is not proof of a successful refresh. Keep
    // the last known data held until its own source confirms a new result.
    setFeeds(old => Object.fromEntries(Object.entries(old).map(([key, feed]) =>
      [key, feed.stale ? feed : { ...feed, stale: true }])));
    // Preserve provider Retry-After, including across a brief connection flap.
    for (const entry of schedule.current.values()) entry.due = 0;
  }, [online]);

  useEffect(() => {
    if (paused || !online) return;
    const tasks = scheduledTasks;
    let stopped = false;
    const timers = new Map<string, number>();
    // Only one timer per feed. A manual refresh, view change or tab restore
    // reuses the active promise and the next due date of the same request.
    async function cycle(task: Task) {
      clearTimeout(timers.get(task.key));
      timers.delete(task.key);
      if (stopped || document.hidden || !isOnline()) return;
      const area = latest.current.center;
      const address = addressFor(task, area);
      const previous = schedule.current.get(task.key);
      const last = lastStart.current.get(task.key);
      const due = Math.max(previous?.address === address ? previous.due : 0,
        cooldowns.current.get(address) ?? 0);
      const now = performance.now();
      const paced = last?.address !== address || now - last.at >= 1_000;
      if (paced && now >= due) {
        const target = task === FLIGHTS
          ? followScan(area, latest.current.flights, latest.current.followedId()) : undefined;
        const waiting = target && (cooldowns.current.get(addressFor(task, target.area)) ?? 0) > now;
        await pull(task, area, waiting ? undefined : target);
      }
      if (stopped || document.hidden || !isOnline()) return;
      const current = addressFor(task, latest.current.center);
      if (current !== address) return;
      const next = schedule.current.get(task.key);
      const deadline = Math.max(next?.address === current ? next.due : 0, cooldowns.current.get(current) ?? 0);
      const delay = Math.max(1_000, Math.ceil(deadline - performance.now()));
      clearTimeout(timers.get(task.key));
      timers.set(task.key, window.setTimeout(() => void cycle(task), delay));
    }
    function resume() {
      if (document.hidden || !isOnline()) {
        for (const timer of timers.values()) clearTimeout(timer);
        timers.clear();
        for (const request of requests.current.values()) request.controller.abort();
        return;
      }
      const wallNow = Date.now();
      for (const task of tasks) {
        const previous = schedule.current.get(task.key);
        if (previous?.wakeAt !== undefined && previous.wakeAt <= wallNow) previous.due = 0;
        void cycle(task);
      }
    }
    // Defer the first request until the effect survives setup. Short-lived
    // mounts (including Strict Mode's cleanup pass) never contact a provider.
    queueMicrotask(() => { if (!stopped) resume(); });
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      stopped = true;
      for (const timer of timers.values()) clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [scheduledTasks, paused, pull, center.lat, center.lon, online]);
  const loadCameraCatalogs = useCallback((layer: CameraLayer = "both") => run(cameraTasks(layer)), [run]);
  return {
    online,
    feeds,
    loading,
    refreshing,
    refresh,
    refreshSources,
    loadCameraCatalogs,
  };
}

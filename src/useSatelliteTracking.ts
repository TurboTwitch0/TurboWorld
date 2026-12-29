import { useEffect, useRef, useState } from "react";
import { isOnline, useOnline } from "./useOnline";
import { nextFeedAttempt, retryDelayMs } from "./feed-state.js";
import { requestFeed } from "./feedRequest.js";
import {
  satelliteItem,
  orbitUpdate,
  orbitFreshnessMs,
  readSatelliteOrbit,
  satelliteFreshnessMs,
  satelliteOrbitIsFresh,
  satellitePositionState,
  satellitePositionTime,
  type OrbitPoint,
  type OrbitReport,
} from "./satellitePosition.js";
import type { FeedResult, Observation } from "./types";

const refreshOrbitEveryMs = 60_000;
type TrackingState =
  | ReturnType<typeof satellitePositionState>
  | "idle"
  | "paused";

export type SatelliteTracking = {
  position?: Observation;
  sourceUrl?: string;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  state: TrackingState;
  refreshing: boolean;
  refresh: () => void;
  orbitEnabled: boolean;
  setOrbitEnabled: (enabled: boolean) => void;
  orbitPath?: OrbitPoint[];
  orbitEpoch?: number;
  orbitSourceUrl?: string;
  orbitSourceName?: string;
  orbitSupplemental?: boolean;
  orbitRefreshFailed?: boolean;
  orbitState:
    | "idle"
    | "paused"
    | "loading"
    | "current"
    | "held"
    | "unavailable";
};

// Only the orbital forecast is exclusive to the globe. Keep its model
// points separate from the shared station observations and their history.
function useOrbitFeed(active: boolean) {
  const [record, setRecord] = useState<OrbitReport>();
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  const retryAfter = useRef(0);

  const online = useOnline();
  const previous = useRef<OrbitReport | undefined>(undefined);
  useEffect(() => {
    if (!active || !online) return;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    let due = 0;
    let failures = 0;
    function schedule() {
      clearTimeout(timer);
      if (document.hidden || !isOnline()) {
        controller?.abort();
        controller = undefined;
        return;
      }
      if (controller) return;
      const delay = Math.max(due, retryAfter.current) - Date.now();
      if (delay > 0) timer = window.setTimeout(schedule, delay);
      else void load();
    }
    async function load() {
      const started = Date.now();
      const pending = new AbortController();
      controller = pending;
      try {
        const { response, result } = await requestFeed(
          "/api/feed?kind=issOrbit",
          { signal: pending.signal, timeoutMs: 10000, cache: "no-store" },
        );
        if (pending.signal.aborted) return;
        if (response.status === 429 || response.status === 503)
          retryAfter.current = Date.now() + retryDelayMs(response.headers.get("Retry-After"));
        const report = response.ok && !result.stale && result.status !== "unavailable"
          ? readSatelliteOrbit(result as FeedResult) : undefined;
        if (!report) throw new Error("No current orbital forecast.");
        const change = orbitUpdate(previous.current, report);
        if (change === "rejected") throw new Error("Older orbital forecast.");
        if (change === "new") {
          previous.current = report;
          setRecord(report);
        }
        failures = 0;
        setFailed(false);
      } catch {
        if (!pending.signal.aborted) {
          failures++;
          setFailed(true);
        }
      } finally {
        if (!pending.signal.aborted) {
          controller = undefined;
          const finished = Date.now();
          setNow(finished);
          due = nextFeedAttempt({ started, finished, interval: refreshOrbitEveryMs, failures, retryAfter: retryAfter.current });
          schedule();
        }
      }
    }
    function resume() {
      if (!document.hidden) setNow(Date.now());
      schedule();
    }
    let stopped = false;
    queueMicrotask(() => { if (!stopped) resume(); });
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      stopped = true;
      controller?.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [active, online]);

  return {
    record,
    failed: failed || !online,
    now,
  };
}

export function useSatelliteTracking(
  available: boolean,
  paused: boolean,
  station: FeedResult | undefined,
  refreshStation: () => Promise<unknown>,
): SatelliteTracking {
  const [enabled, setEnabled] = useState(true);
  const [orbitEnabled, setOrbitEnabled] = useState(false);
  const [expiryTime, setExpiryTime] = useState(0);
  const showPosition = available && enabled;
  const showOrbit = showPosition && orbitEnabled;
  const online = useOnline();
  const [refreshing, setRefreshing] = useState(false);
  const position = satelliteItem(station);
  const failed = !online || !!station && (station.stale || station.status !== "live" || !position);
  const orbit = useOrbitFeed(showOrbit && !paused);
  const timestamp = satellitePositionTime(position);
  const orbitStart = orbit.record?.start;
  const orbitExpiry =
    showOrbit && orbitStart !== undefined
      ? orbitStart + orbitFreshnessMs
      : undefined;

  useEffect(() => {
    if (!showPosition) return;
    const current = Date.now();
    setExpiryTime(current);
    const expires = [
      timestamp + satelliteFreshnessMs,
      orbitExpiry ?? NaN,
    ].filter((deadline) => deadline >= current);
    const timers = expires.map((deadline) =>
      window.setTimeout(
        () => setExpiryTime(Date.now()),
        deadline - current + 1,
      ),
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [orbitExpiry, showPosition, timestamp]);

  const now = Math.max(Date.now(), orbit.now, expiryTime);
  const orbitCurrent = showOrbit && satelliteOrbitIsFresh(orbit.record, now);
  const orbitState = !showOrbit
    ? "idle"
    : paused
      ? "paused"
      : orbitCurrent
        ? orbit.failed
          ? "held"
          : "current"
        : orbit.failed || orbit.record
          ? "unavailable"
          : "loading";

  return {
    position: showPosition ? position : undefined,
    sourceUrl: station?.sourceUrl,
    enabled,
    setEnabled,
    state:
      !available || !enabled
        ? "idle"
        : paused
          ? "paused"
          : satellitePositionState(position, failed, now),
    refreshing: showPosition && !paused && online && (refreshing || !station),
    refresh: async () => {
      if (!showPosition || paused || !online || refreshing) return;
      setRefreshing(true);
      try { await refreshStation(); } finally { setRefreshing(false); }
    },
    orbitEnabled,
    setOrbitEnabled,
    orbitPath: orbitCurrent ? orbit.record?.path : undefined,
    orbitEpoch: orbitCurrent ? orbit.record?.epoch : undefined,
    orbitSourceUrl: orbitCurrent ? orbit.record?.sourceUrl : undefined,
    orbitSourceName: orbitCurrent ? orbit.record?.sourceName : undefined,
    orbitSupplemental: orbitCurrent && orbit.record?.supplemental,
    orbitRefreshFailed: orbitCurrent && orbit.record?.elementsRefreshFailed,
    orbitState,
  };
}

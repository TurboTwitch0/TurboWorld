import { useEffect, useRef, useState } from "react";
import { requestFeed } from "./feedRequest.js";
import {
  acceptsSatellitePosition,
  orbitFreshnessMs,
  readSatelliteOrbit,
  readSatellitePosition,
  satelliteFreshnessMs,
  satelliteOrbitIsFresh,
  satellitePositionState,
  satellitePositionTime,
  type OrbitPoint,
} from "./satellitePosition.js";
import type { FeedResult, Observation } from "./types";

const refreshEveryMs = 8000;
const refreshOrbitEveryMs = 60_000;
type PositionReport = { position: Observation; sourceUrl?: string };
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
  orbitState:
    | "idle"
    | "paused"
    | "loading"
    | "current"
    | "held"
    | "unavailable";
};

function readPositionReport(result: FeedResult): PositionReport | undefined {
  const position = readSatellitePosition(result);
  return position && { position, sourceUrl: result.sourceUrl };
}

const acceptsPositionReport = (
  prior: PositionReport | undefined,
  report: PositionReport,
) => acceptsSatellitePosition(prior?.position, report.position);

function useSpaceFeed<T>(
  active: boolean,
  kind: "iss" | "issOrbit",
  intervalMs: number,
  read: (result: FeedResult) => T | undefined,
  accept?: (prior: T | undefined, report: T) => boolean,
) {
  const [record, setRecord] = useState<T>();
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(Date.now);
  const retry = useRef<() => void>(() => {});
  const retryAfter = useRef(0);

  useEffect(() => {
    if (!active) return;
    let controller: AbortController | undefined;
    async function load() {
      if (controller || document.hidden || Date.now() < retryAfter.current)
        return;
      const pending = new AbortController();
      controller = pending;
      setRefreshing(true);
      try {
        const { response, result } = await requestFeed(
          `/api/feed?kind=${kind}`,
          {
            signal: pending.signal,
            timeoutMs: 10000,
            cache: "no-store",
          },
        );
        if (pending.signal.aborted) return;
        const retryHeader = response.headers.get("Retry-After");
        if (
          retryHeader &&
          (response.status === 429 || response.status === 503)
        ) {
          const seconds = Number(retryHeader);
          const target = Number.isFinite(seconds)
            ? Date.now() + seconds * 1000
            : Date.parse(retryHeader);
          if (Number.isFinite(target))
            retryAfter.current = Math.min(target, Date.now() + 3_600_000);
        }
        const report = read(result as FeedResult);
        if (!report) {
          setFailed(true);
          return;
        }
        setRecord((prior) =>
          !accept || accept(prior, report) ? report : prior,
        );
        setFailed(false);
      } catch {
        if (!pending.signal.aborted) setFailed(true);
      } finally {
        controller = undefined;
        if (!pending.signal.aborted) {
          setNow(Date.now());
          setRefreshing(false);
        }
      }
    }

    function refresh() {
      void load();
    }
    retry.current = refresh;
    refresh();
    const interval = window.setInterval(refresh, intervalMs);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      controller?.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
      retry.current = () => {};
    };
  }, [accept, active, intervalMs, kind, read]);

  return {
    record,
    failed,
    now,
    refreshing: active && refreshing,
    refresh: () => retry.current(),
  };
}

export function useSatelliteTracking(
  available: boolean,
  paused: boolean,
): SatelliteTracking {
  const [enabled, setEnabled] = useState(true);
  const [orbitEnabled, setOrbitEnabled] = useState(false);
  const [expiryTime, setExpiryTime] = useState(0);
  const showPosition = available && enabled;
  const showOrbit = showPosition && orbitEnabled;
  const active = showPosition && !paused;
  const position = useSpaceFeed(
    active,
    "iss",
    refreshEveryMs,
    readPositionReport,
    acceptsPositionReport,
  );
  const orbit = useSpaceFeed(
    showOrbit && !paused,
    "issOrbit",
    refreshOrbitEveryMs,
    readSatelliteOrbit,
  );
  const timestamp = satellitePositionTime(position.record?.position);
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

  const now = Math.max(position.now, orbit.now, expiryTime);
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
    position: showPosition ? position.record?.position : undefined,
    sourceUrl: position.record?.sourceUrl,
    enabled,
    setEnabled,
    state:
      !available || !enabled
        ? "idle"
        : paused
          ? "paused"
          : satellitePositionState(
              position.record?.position,
              position.failed,
              now,
            ),
    refreshing: position.refreshing,
    refresh: position.refresh,
    orbitEnabled,
    setOrbitEnabled,
    orbitPath: orbitCurrent ? orbit.record?.path : undefined,
    orbitEpoch: orbitCurrent ? orbit.record?.epoch : undefined,
    orbitSourceUrl: orbitCurrent ? orbit.record?.sourceUrl : undefined,
    orbitState,
  };
}

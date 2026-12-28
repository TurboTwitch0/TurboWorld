import { useVisibleTime } from "./useVisibleTime";
import { memo, useEffect, useState } from "react";
import { Plane, Pause } from "lucide-react";
import { nearestFlight } from "./explorer.js";
import type { Observation } from "./types";
import type { MotionStatus as MapMotion } from "./WorldMap";
export type MotionStatus = MapMotion & {
  diagnostics?: {
    renderCount: number;
    motionUpdates: number;
    staticUpdates?: number;
    catalogLoaded: boolean;
    lastMotionAt: number;
  };
};

/** Only mount on a settled, empty flight map. Never pan without a user action. */
export function NearestFlight({ reports, center, filter, onPick }: {
  reports: Observation[];
  center: { lat: number; lon: number };
  filter: string;
  onPick: (flight: Observation) => void;
}) {
  const [settled, setSettled] = useState(false);
  const now = useVisibleTime(settled);
  useEffect(() => {
    setSettled(false);
    const timer = window.setTimeout(() => setSettled(true), 500);
    return () => window.clearTimeout(timer);
  }, [center.lat, center.lon, filter]);
  if (!settled) return null;
  const nearest = nearestFlight(reports, center, filter, now);
  if (!nearest) return null;
  const { item, km } = nearest;
  const distance = km < 1.852 ? "<1" : Math.round(km / 1.852);
  return (
    <button className="nearest-flight" type="button"
      data-aircraft-id={item.id}
      aria-label={`Show nearest flight, ${item.title}, ${typeof distance === "number" ? distance : "under one"} nautical miles from map centre`}
      title={`No matching flights in view. ${item.title} is the nearest recent flight in this scan.`}
      onClick={() => {
        // A focused button can outlive a freshness boundary or an active drag.
        if (nearestFlight(reports, center, filter)?.item === item) onPick(item);
      }}>
      <Plane size={17} aria-hidden="true" />
      Show nearest flight
      <span>{distance} nm</span>
    </button>
  );
}
export const UtcClock = memo(function UtcClock() {
  const time = new Date(useVisibleTime());
  return (
    <span className="utc-clock">
      {time.toISOString().slice(11, 19)}
      <small>UTC</small>
    </span>
  );
});
export const MotionReadout = memo(function MotionReadout({
  paused,
}: {
  paused: boolean;
}) {
  const [status, setStatus] = useState<MotionStatus>({
    estimated: 0,
    stale: 0,
    tracked: 0,
    hasVisibleAircraft: false,
  });
  useEffect(() => {
    const update = (event: Event) =>
      setStatus((event as CustomEvent<MotionStatus>).detail);
    window.addEventListener("tw-motion-status", update);
    return () => window.removeEventListener("tw-motion-status", update);
  }, []);
  return (
    <div
      className={`motion-readout ${paused ? "paused" : ""}`}
      data-motion-updates={status.diagnostics?.motionUpdates || 0}
      data-static-updates={status.diagnostics?.staticUpdates || 0}
      data-render-count={status.diagnostics?.renderCount || 0}
      data-estimated={status.estimated}
      data-tracked={status.tracked}
      data-stale={status.stale}
      data-catalog-loaded={String(!!status.diagnostics?.catalogLoaded)}
      title="Refresh targets 8-second intervals; slow sources can take longer. Display motion uses source speed and heading for up to 15 seconds after a report. Older aircraft freeze; saved history contains only received positions."
    >
      {paused ? <Pause size={12} /> : <Plane size={12} />}
      <span>
        {paused
          ? "MOTION PAUSED"
          : `${status.tracked.toLocaleString()} AIRCRAFT · ~8s REFRESH`}
      </span>
      <i />
      <small>
        {paused
          ? ""
          : status.estimated
            ? `${status.estimated} estimated between reports`
            : status.stale
              ? `${status.stale} stale · held in place`
              : status.tracked
                ? "Interpolating source reports"
                : "Waiting for fresh source reports"}
      </small>
    </div>
  );
});

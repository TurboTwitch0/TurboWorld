import { memo, useEffect, useState } from "react";
import { Plane, Pause, Radio } from "lucide-react";
export type MotionStatus = {
  estimated: number;
  stale: number;
  tracked: number;
  diagnostics?: {
    renderCount: number;
    motionUpdates: number;
    staticUpdates?: number;
    catalogLoaded: boolean;
    lastMotionAt: number;
  };
};
export const UtcClock = memo(function UtcClock() {
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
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

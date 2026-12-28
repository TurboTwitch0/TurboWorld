import { subscribeVisibleTime } from "./useVisibleTime";
import { useOnline } from "./useOnline";
import { useEffect, useMemo, useState } from "react";
import {
  FLIGHT_REPORT_FRESH_MS,
  FLIGHT_REPORT_FUTURE_MS,
  flightSourceState,
  newestFlightReport,
} from "./flightSourceState.js";
import type { FeedResult } from "./types";

const labels = {
  paused: "Flights paused",
  connecting: "Connecting to ADS-B",
  retained: "Last received positions",
  unavailable: "Flight source unavailable",
  empty: "No aircraft reported",
  live: "Receiving ADS-B",
  waiting: "Waiting for fresh reports",
};

export default function FlightSourceStatus({
  feed,
  paused,
  visible = true,
  variant,
}: {
  feed?: FeedResult;
  paused: boolean;
  visible?: boolean;
  variant: "panel" | "header" | "footer";
}) {
  const [now, setNow] = useState(Date.now);
  const online = useOnline();
  const newest = useMemo(() => newestFlightReport(feed?.items), [feed?.items]);
  const mayBeLive = !paused && feed?.status === "live" && !feed.stale;

  useEffect(() => {
    if (!visible || !newest) return;
    const current = Date.now();
    setNow(current);
    if (variant === "panel") {
      return subscribeVisibleTime(setNow);
    }
    if (!mayBeLive || newest - current > FLIGHT_REPORT_FUTURE_MS) return;
    const untilHeld = newest + FLIGHT_REPORT_FRESH_MS + 1 - current;
    if (untilHeld <= 0) return;
    const timer = window.setTimeout(() => setNow(Date.now()), untilHeld);
    return () => window.clearTimeout(timer);
  }, [mayBeLive, newest, variant, visible]);

  const age = newest ? now - newest : Infinity;
  const status = flightSourceState(feed, paused, age);
  const liveClass = status === "live" && online ? " is-live" : "";
  const content = (
    <>
      <i aria-hidden="true" />
      {online || paused ? labels[status] : feed?.items.length ? "Offline · last known" : "Offline"}
    </>
  );

  if (variant === "panel") {
    return (
      <div className={`cinema-flight-source${liveClass}`}>
        <span role="status">{content}</span>
        {Number.isFinite(age) && age >= -FLIGHT_REPORT_FUTURE_MS && (
          <small>Newest report {Math.max(0, Math.floor(age / 1000))}s ago</small>
        )}
      </div>
    );
  }

  const className = variant === "header"
    ? "cinema-header-state"
    : "cinema-footer-flight-status";
  return <span className={`${className}${liveClass}`}>{content}</span>;
}

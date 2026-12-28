import { subscribeVisibleTime } from "./useVisibleTime";
import { useOnline } from "./useOnline";
import { useEffect, useMemo, useState } from "react";
import {
  FLIGHT_REPORT_FRESH_MS,
  FLIGHT_REPORT_FUTURE_MS,
  flightSourceState,
  formatReportAge,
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
  const [tick, setTick] = useState(Date.now);
  const online = useOnline();
  const newest = useMemo(() => newestFlightReport(feed?.items), [feed?.items]);
  const mayBeLive = !paused && feed?.status === "live" && !feed.stale;
  // The header can go a whole poll without ticking. Comparing a new sample
  // against the last poll's clock briefly marks it as a future report.
  const now = useMemo(Date.now, [newest, tick, visible, mayBeLive]);

  useEffect(() => {
    if (!visible || !newest) return;
    if (variant === "panel") return subscribeVisibleTime(setTick);
  }, [newest, variant, visible]);

  useEffect(() => {
    if (!visible || !newest || variant === "panel" || !mayBeLive) return;
    // One timer at the next state change, including a small clock correction.
    const validFrom = newest - FLIGHT_REPORT_FUTURE_MS;
    const due = now < validFrom ? validFrom : newest + FLIGHT_REPORT_FRESH_MS + 1;
    if (due <= now || due - now > 2147483647) return;
    const timer = window.setTimeout(() => setTick(Date.now()), Math.max(1, due - Date.now()));
    return () => window.clearTimeout(timer);
  }, [mayBeLive, newest, now, variant, visible]);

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
          <small><span>Newest report </span>{formatReportAge(Math.max(0, Math.floor(age / 1000)))}</small>
        )}
      </div>
    );
  }

  const className = variant === "header"
    ? "cinema-header-state"
    : "cinema-footer-flight-status";
  return <span className={`${className}${liveClass}`}>{content}</span>;
}

export const FLIGHT_REPORT_FRESH_MS = 15_000;
export const FLIGHT_REPORT_FUTURE_MS = 5_000;

/** @param {number} seconds Age of an actual source report in whole seconds. */
export function formatReportAge(seconds) {
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s ago`;
  if (seconds < 86400)
    return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

/** @param {ReadonlyArray<{time?:string|number}>} [items] */
export function newestFlightReport(items = []) {
  let newest = 0;
  for (const { time } of items) {
    const timestamp = typeof time === "number"
      ? new Date(time).getTime()
      : Date.parse(time || "");
    if (Number.isFinite(timestamp)) newest = Math.max(newest, timestamp);
  }
  return newest;
}

/**
 * Report freshness comes from received position timestamps, independently of
 * request completion time and any display estimates.
 * @param {{items:readonly unknown[],status:string,stale?:boolean}|undefined} feed
 * @param {boolean} paused
 * @param {number} reportAgeMs
 */
export function flightSourceState(feed, paused, reportAgeMs) {
  if (paused) return "paused";
  if (!feed) return "connecting";
  if (feed.stale && feed.items.length) return "retained";
  if (feed.status === "unavailable") return "unavailable";
  if (!feed.items.length) return "empty";
  if (
    feed.status === "live" &&
    reportAgeMs <= FLIGHT_REPORT_FRESH_MS &&
    reportAgeMs >= -FLIGHT_REPORT_FUTURE_MS
  ) return "live";
  return "waiting";
}

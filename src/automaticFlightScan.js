import { haversineKm } from "./workspace.js";
import { sameFeedCenter } from "./feed-state.js";
import { sourceReportTime } from "./flightReportHistory.js";

/** Match the start-to-start cadence of the existing flight feed. */
export const automaticScanIntervalMs = 8000;
const maximumCameraHeight = 2000000;
const minimumMoveKm = 200;
export const followGraceMs = 60_000;

/** @typedef {{ lat: number; lon: number }} Coordinates */

/** @param {Coordinates | undefined} point */
function validPoint(point) {
  return (
    point &&
    Number.isFinite(point.lat) &&
    Math.abs(point.lat) <= 90 &&
    Number.isFinite(point.lon) &&
    Math.abs(point.lon) <= 180
  );
}

/** @typedef {import("./types").FeedResult} Feed */
/** @typedef {import("./types").Observation} Observation */
/**
 * Keep the user's Follow choice through a missed regional poll. A gap is
 * measured from the report itself. A failed retry cannot extend it. Neither
 * stale nor out-of-order coordinates can be used to move the map.
 * @param {Observation} last
 * @param {Observation | undefined} next Only pass a successful, live report.
 */
export function followContinuity(last, next, now = Date.now()) {
  const previous = sourceReportTime(last.time);
  if (!previous || now - previous > followGraceMs || previous > now + 5000) return "release";
  if (!next) return "wait";
  const time = sourceReportTime(next.time);
  if (!time || time < previous || time > now + 5000) return "wait";
  if (next.kind !== "flights" || next.id !== last.id || !validPoint(next) ||
      (next.positionStatus && next.positionStatus !== "observed") ||
      next.details?.modelBased || next.details?.imported) return "release";
  const before = String(last.details?.callsign || "").trim().toUpperCase();
  const after = String(next.details?.callsign || "").trim().toUpperCase();
  if ((before && after && before !== after) ||
      haversineKm(last.lat, last.lon, next.lat, next.lon) > 100) return "release";
  return "track";
}

/** @param {Feed | undefined} feed @param {string} id @param {number} now */
function confirmedAircraft(feed, id, now) {
  if (feed?.status !== "live" || feed.stale) return;
  const row = feed.items.find(item => item.kind === "flights" && item.id === id);
  if (!row || !validPoint(row) || row.details?.modelBased || row.details?.imported ||
      (row.positionStatus && row.positionStatus !== "observed")) return;
  const time = sourceReportTime(row.time);
  if (!time || now - time > 30_000 || time - now > 5_000) return;
  return { row, time, callsign:String(row.details?.callsign || row.title).trim().toUpperCase() };
}

/** An explicit Follow can cross the 250 nm search boundary. Use an actual
 * recent report for the next regional request, never the animated marker.
 * @param {Coordinates} area @param {Feed | undefined} feed @param {string | null | undefined} id */
export function followScan(area, feed, id, now = Date.now()) {
  if (!id || !validPoint(area) || !sameFeedCenter(area, feed?.center)) return;
  const point = confirmedAircraft(feed, id, now);
  if (!point) return;
  const { row, time, callsign } = point;
  if (typeof row.details?.altitude !== "number" || !(row.details.altitude > 0)) return;
  const distance = haversineKm(area.lat, area.lon, row.lat, row.lon);
  if (distance < 400 || distance > 250 * 1.852 + 2) return;
  const lat = Math.round(row.lat * 10) / 10;
  const lon = Math.round(row.lon * 10) / 10;
  return { id, callsign, time, area:{ lat, lon:lon === 180 ? -180 : lon, name:`${row.title} area` } };
}

/** @param {NonNullable<ReturnType<typeof followScan>>} target @param {Feed} result */
export function confirmsFollowScan(target, result, now = Date.now()) {
  const point = confirmedAircraft(result, target.id, now);
  return !!point && sameFeedCenter(result.center, target.area) &&
    point.time >= target.time && point.callsign === target.callsign &&
    haversineKm(target.area.lat, target.area.lon, point.row.lat, point.row.lon) < 100;
}

/**
 * Suggest a reusable regional center only when the view moved a meaningful
 * distance. At world scale, the 250 nm window is too small for auto-scanning.
 * @param {Coordinates} current
 * @param {Coordinates | undefined} center
 * @param {number} viewHeight Camera height above the ellipsoid in meters.
 * @returns {import('./LiveFlightPanel').FlightArea | undefined}
 */
export function suggestAutomaticScan(current, center, viewHeight) {
  if (
    !Number.isFinite(viewHeight) ||
    viewHeight < 0 ||
    viewHeight > maximumCameraHeight ||
    !validPoint(current) ||
    !center ||
    !validPoint(center)
  )
    return undefined;

  const lat = Math.round(center.lat * 10) / 10 || 0;
  const roundedLon = Math.round(center.lon * 10) / 10 || 0;
  const lon = roundedLon === 180 ? -180 : roundedLon;
  if (haversineKm(current.lat, current.lon, lat, lon) < minimumMoveKm)
    return undefined;

  return { lat, lon, name: "Map center" };
}

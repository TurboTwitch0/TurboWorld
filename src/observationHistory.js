import { receivedTime, toCSV } from "./workspace.js";
import { sourceReportTime } from "./flightReportHistory.js";

/** @typedef {import("./types").Observation} Observation */

/** Use provider time to order an aircraft's reports. The local receipt time
 * stays separately labelled and is the clock used for retention and filters. */
export function positionTime(report) {
  const time = typeof report.time === "number" ? report.time : Date.parse(report.time ?? "");
  return Number.isFinite(time) ? time : receivedTime(report);
}

export function historyClock(time) {
  const date = new Date(time);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(11, 19) : "—";
}

/** @param {Observation} report */
export function stationReadings(report) {
  if (report.kind !== "iss") return "";
  const format = (n, unit) => Number.isFinite(n) ? `${Math.round(n).toLocaleString()} ${unit}` : "";
  return [format(report.details?.altitude, "km"), format(report.details?.velocity, "km/h")]
    .filter(Boolean).join(" · ");
}

/** @param {Observation[]} records */
export function historyRows(records, query = "", kind = "", hours = 24, now = Date.now()) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const start = now - Math.min(hours, 24) * 3_600_000;
  const rows = records.filter(r => {
    const time = receivedTime(r);
    if (!(time >= start && time <= now) || (kind && r.kind !== kind)) return false;
    if (!terms.length) return true;
    const d = r.details;
    const text = [r.title, r.id, r.kind, r.source, d?.callsign, d?.hex, d?.aircraftType, d?.registration]
      .filter(v => typeof v === "string").join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
  return rows.sort((a, b) => receivedTime(b) - receivedTime(a) || positionTime(b) - positionTime(a));
}

const callsign = row => String(row.details?.callsign || row.title).trim().toUpperCase();
const sameRun = (a, b) => a.kind === b.kind && a.id === b.id &&
  (a.kind === "iss" || (callsign(a) === callsign(b) &&
    Math.abs(positionTime(b) - positionTime(a)) <= 20 * 60_000));

/** Freeze the actual series when opening the map. A later flight with the
 * same transponder must not silently extend or replace the selected one.
 * @param {Observation[]} rows
 * @param {Observation} target
 */
export function reviewPositions(rows, target) {
  const ordered = rows.filter(row => row.kind === target.kind && row.id === target.id)
    .sort((a, b) => positionTime(a) - positionTime(b));
  const index = ordered.indexOf(target);
  if (index < 0) return { reports: [target], index: 0 };
  let start = index, end = index;
  while (start && sameRun(ordered[start - 1], ordered[start])) start--;
  while (end + 1 < ordered.length && sameRun(ordered[end], ordered[end + 1])) end++;
  return { reports: ordered.slice(start, end + 1), index: index - start };
}

/** Link the details panel only to a report the archive actually contains.
 * @param {Observation[]} rows
 * @param {Observation} flight
 */
export function flightReview(rows, flight) {
  const time = sourceReportTime(flight.time);
  if (flight.kind !== "flights" || !time) return;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row.id === flight.id && sourceReportTime(row.time) === time && sameRun(row, flight))
      return reviewPositions(rows, row);
  }
}

/** Only offer a return if the regional feed still covers this flight.
 * @param {import("./types").PositionReview} review
 * @param {import("./types").FeedResult | undefined} feed
 */
export function aircraftInScan(review, feed) {
  const last = review.reports.at(-1);
  if (!last || last.kind !== "flights" || !sourceReportTime(last.time) ||
      feed?.status !== "live" || feed.stale) return;
  return feed.items.find(row => sameRun(last, row) && (sourceReportTime(row.time) ?? 0) >= positionTime(last));
}

/** @param {Observation[]} rows */
export function historyCSV(rows) {
  return toCSV(rows.map(row => ({
    id: row.id, title: row.title, kind: row.kind,
    receivedUTC: new Date(receivedTime(row)).toISOString(),
    reportUTC: row.time == null ? "" : new Date(row.time).toISOString(),
    lat: row.lat, lon: row.lon, source: row.source,
    altitudeFt: row.kind === "flights" ? row.details?.altitude : "",
    speedKt: row.kind === "flights" ? row.details?.speed : "",
    trackDegrees: row.kind === "flights" ? row.details?.track : "",
    altitudeKm: row.kind === "iss" ? row.details?.altitude : "",
    speedKmh: row.kind === "iss" ? row.details?.velocity : "",
    aircraftType: row.kind === "flights" ? row.details?.aircraftType : "",
    headingDegrees: row.kind === "flights" && row.details?.headingSource === "true" ? row.details.heading : "",
    bankDegrees: row.kind === "flights" ? row.details?.roll : "",
    indicatedAirspeedKt: row.kind === "flights" ? row.details?.indicatedAirspeed : "",
    trueAirspeedKt: row.kind === "flights" ? row.details?.trueAirspeed : "",
    mach: row.kind === "flights" ? row.details?.mach : "",
  })), ["id", "title", "kind", "receivedUTC", "reportUTC", "lat", "lon", "altitudeFt",
    "speedKt", "trackDegrees", "source", "altitudeKm", "speedKmh", "aircraftType", "headingDegrees",
    "bankDegrees", "indicatedAirspeedKt", "trueAirspeedKt", "mach"]);
}

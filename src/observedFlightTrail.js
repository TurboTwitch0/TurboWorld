import { haversineKm } from "./workspace.js";

const MAX_TRAIL_AGE_MS = 20 * 60 * 1000;
const MAX_GAP_MS = 60 * 1000;

/**
 * Group received reports into continuous airborne segments. The line never
 * receives estimated display positions or connects different callsigns.
 * @param {import('./types').Observation[]} observations
 * @param {string} flightId
 * @param {number} now
 */
export function observedFlightSegments(
  observations,
  flightId,
  now = Date.now(),
) {
  const ordered = observations
    .filter((item) => item?.id === flightId && item.kind === "flights")
    .map((item) => ({
      item,
      time:
        typeof item.time === "number" ? item.time : Date.parse(item.time ?? ""),
      altitude: item.details?.altitude,
      callsign: String(item.details?.callsign ?? item.title)
        .trim()
        .toUpperCase(),
    }))
    .filter(({ time }) => time >= now - MAX_TRAIL_AGE_MS && time <= now + 5000)
    .sort((a, b) => a.time - b.time)
    .slice(-240);
  /** @type {import('./types').Observation[][]} */
  const segments = [];
  let segment = [];
  let previous;
  for (const report of ordered) {
    const { item, time, altitude, callsign } = report;
    if (previous?.time === time) continue;
    if (
      typeof altitude !== "number" ||
      !Number.isFinite(altitude) ||
      altitude <= 0 ||
      !Number.isFinite(item.lat) ||
      !Number.isFinite(item.lon) ||
      Math.abs(item.lat) > 90 ||
      Math.abs(item.lon) > 180
    ) {
      segment = [];
      previous = undefined;
      continue;
    }
    if (
      !previous ||
      previous.callsign !== callsign ||
      time - previous.time > MAX_GAP_MS ||
      haversineKm(previous.item.lat, previous.item.lon, item.lat, item.lon) > 95
    ) {
      segment = [item];
    } else if (
      previous.item.lat !== item.lat ||
      previous.item.lon !== item.lon ||
      previous.altitude !== altitude
    ) {
      segment.push(item);
      if (segment.length === 2) segments.push(segment);
    }
    previous = report;
  }
  return segments;
}

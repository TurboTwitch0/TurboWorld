import { reportBearing } from "./motion.js";

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** ADS-B emitter category A7 explicitly denotes rotorcraft. Never infer
 * an airframe from its speed, altitude, registration or callsign.
 * @param {import("./types").Observation|undefined} item
 */
export function isRotorcraft(item) {
  return item?.kind === "flights" && item.details?.category === "A7";
}

/** Heading or ground track are both true-north bearings. Never substitute
 * a magnetic heading, or turn a missing heading into a northbound plane.
 * @param {import("./types").Observation} item
 */
export function flightDirection(item) {
  const d = item.details || {};
  const heading = reportBearing(d.heading);
  const bearing = heading ?? reportBearing(d.track);
  const bearingLabel = heading === null || d.headingSource === "track" ? "Ground track"
    : d.headingSource === "true" ? "True heading" : "Heading";
  const angle = bearing === null ? "" : (Math.round(bearing) % 360) + "°";
  return { bearing, bearingLabel, angle };
}

/** @param {import("./types").Observation} item */
export function flightReadings(item) {
  const d = item.details || {};
  const altitude = d.altitude === "ground" ? "On ground"
    : Number.isFinite(d.altitude) ? whole.format(Number(d.altitude)) + " ft" : "";
  const speed = Number.isFinite(d.speed) && Number(d.speed) >= 0 ? whole.format(Number(d.speed)) + " kt" : "";
  const climb = d.altitude !== "ground" && Number.isFinite(d.verticalRate) ? Math.round(Number(d.verticalRate)) : null;
  const verticalRate = climb === null ? "" : (climb > 0 ? "+" : "") + whole.format(climb) + " ft/min";
  const identity = [d.aircraftType, d.registration !== item.title && d.registration]
    .filter(value => typeof value === "string" && value.trim()).join(" · ") || (isRotorcraft(item) ? "Rotorcraft" : "");
  return { ...flightDirection(item), altitude, speed, climb, verticalRate, identity };
}

/** Labels and units for the expanded aircraft report. Keep unavailable
 * values distinct from measured zeros. */
export function flightField(key, value) {
  if (key === "category" && value === "A7") return { label: "Category", value: "Rotorcraft (A7)" };
  const labels = {
    hex: "ICAO address", track: "Ground track", speed: "Ground speed",
    seenSeconds: "Position age at scan", headingSource: "Direction source",
  };
  if (key === "headingSource")
    return { label: labels[key], value: value === "true" ? "True heading" : value === "track" ? "Ground track" : value };
  const units = {
    altitude: " ft", speed: " kt", verticalRate: " ft/min", heading: "°",
    track: "°", magneticHeading: "°", seenSeconds: " s",
  };
  return {
    label: labels[key] || key.replace(/([a-z])([A-Z])/g, "$1 $2"),
    value: typeof value === "boolean" ? (value ? "Yes" : "No")
      : String(value) + (Number.isFinite(value) ? units[key] || "" : ""),
  };
}

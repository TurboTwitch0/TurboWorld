import { airlineCallsign } from "../lib/flightRoute.js";
import { greatCircleArc } from "./greatCircle.js";
import { reportBearing } from "./motion.js";
import { haversineKm } from "./workspace.js";

/** @typedef {import('./types').Observation} Observation */
/** @typedef {{icao:string, code:string, name:string, lat:number, lon:number}} RouteAirport */
/** @typedef {{callsign:string, origin:RouteAirport, destination:RouteAirport,
 * distanceKm:number, arc:import('./greatCircle.js').Coordinate[]}} FlightRoute */

/** Query an airline-style, source-supplied callsign only. A title can also
 * be a registration or a transponder address. Neither identifies a route.
 * @param {Observation | undefined | null} report
 */
export function routeCallsign(report) {
  if (report?.kind !== "flights" || report.details?.military) return;
  const code = airlineCallsign(report.details?.callsign);
  if (code && code !== String(report.details?.registration ?? "").trim().toUpperCase()) return code;
}

function validPosition(point) {
  return Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90 &&
    Number.isFinite(point?.lon) && Math.abs(point.lon) <= 180;
}

function validAirport(point) {
  return validPosition(point) && typeof point.icao === "string" && /^[A-Z0-9]{4}$/.test(point.icao) &&
    typeof point.code === "string" && (point.code === point.icao || /^[A-Z]{3}$/.test(point.code)) &&
    typeof point.name === "string" && point.name.length <= 120;
}

/** VRS standing data is a reference, not a flight plan. Reject ambiguous
 * multiple legs, partial records and a provider response for another flight.
 * @param {string} callsign
 * @param {any} data
 * @returns {FlightRoute | undefined}
 */
export function parseFlightRoute(callsign, data) {
  if (!callsign || data?.callsign !== callsign) return;
  const { origin, destination } = data;
  if (!validAirport(origin) || !validAirport(destination) || origin.icao === destination.icao) return;
  const distanceKm = haversineKm(origin.lat, origin.lon, destination.lat, destination.lon);
  if (distanceKm < 1) return;
  const arc = greatCircleArc([origin.lon, origin.lat], [destination.lon, destination.lat]);
  if (arc.length < 2) return;
  return { callsign, origin, destination, distanceKm, arc };
}

/** Compare the reported course to the initial great-circle bearing from
 * the measured position. A turn, a holding pattern or a reassigned callsign
 * can all point away from a listed airport. Never change a reported route
 * or infer a new one from this comparison.
 * @param {FlightRoute} route
 * @param {Observation} report
 */
export function referenceDirection(route, report) {
  const d = report.details;
  const course = reportBearing(d?.track);
  const to = route.destination;
  if (!validPosition(report) || course === null || d?.altitude === "ground" ||
      typeof d?.speed !== "number" || !Number.isFinite(d.speed) || d.speed <= 40 ||
      Math.abs(report.lat) === 90 || haversineKm(report.lat, report.lon, to.lat, to.lon) < 1) return;
  const radians = Math.PI / 180;
  const a = report.lat * radians, b = to.lat * radians;
  const longitude = (to.lon - report.lon) * radians;
  const east = Math.cos(b) * Math.sin(longitude);
  const north = Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(longitude);
  if (Math.hypot(east, north) < 1e-8) return;
  const bearing = Math.atan2(east, north);
  return {
    track: Math.round(course) % 360,
    bearing: (Math.round(bearing / radians) + 360) % 360,
    // Leave cross-track legs and small deviations unflagged.
    away: Math.cos(course * radians - bearing) < -0.5,
  };
}

/** Callsigns are reused. Suppress geographically unrelated pairs, including
 * points beyond either airport. This filter cannot confirm today's itinerary.
 * @param {FlightRoute} route
 * @param {Observation} report
 */
export function routeNearReport(route, report) {
  if (routeCallsign(report) !== route.callsign || !validPosition(report)) return false;
  const tolerance = Math.min(450, Math.max(75, route.distanceKm * 0.15));
  return route.arc.some(([lon, lat]) => haversineKm(lat, lon, report.lat, report.lon) <= tolerance);
}

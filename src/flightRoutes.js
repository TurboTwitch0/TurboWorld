import { airlineCallsign } from "../lib/flightRoute.js";
import { greatCircleArc } from "./greatCircle.js";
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

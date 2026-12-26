import { haversineKm } from "./workspace.js";

/** @typedef {[number, number]} Coordinate Longitude, latitude in degrees. */
const rad = Math.PI / 180;

/** @param {Coordinate} point */
function unit([lon, lat]) {
  const radius = Math.cos(lat * rad);
  return [radius * Math.cos(lon * rad), radius * Math.sin(lon * rad), Math.sin(lat * rad)];
}

/** Interpolate drawing vertices on the shorter spherical arc. Never turn
 * these vertices into position reports. Antipodes have no unique short arc.
 * @param {Coordinate} a
 * @param {Coordinate} b
 * @returns {Coordinate[]}
 */
export function greatCircleArc(a, b) {
  const km = haversineKm(a[1], a[0], b[1], b[0]);
  const steps = Math.ceil(km / 30);
  if (steps <= 1) return [a, b];
  const u = unit(a);
  const v = unit(b);
  const dot = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  if (dot < -1 + 1e-10) return [];
  const angle = Math.acos(Math.min(1, dot));
  /** @type {Coordinate[]} */
  const path = [a];
  for (let i = 1; i < steps; i++) {
    const t = angle * i / steps;
    // The common 1/sin(angle) factor cancels when converting to lon/lat.
    const p = Math.sin(angle - t);
    const q = Math.sin(t);
    const x = p * u[0] + q * v[0];
    const y = p * u[1] + q * v[1];
    const z = p * u[2] + q * v[2];
    path.push([Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad]);
  }
  path.push(b);
  return path;
}

/** Cut the geometry at the date line so neither renderer draws a chord
 * across the rest of the world. Preserve the original reports and endpoints.
 * @param {Coordinate[]} coordinates
 * @returns {Coordinate[][]}
 */
export function splitAtDateline(coordinates) {
  if (coordinates.length < 2) return [];
  let path = [coordinates[0]];
  const paths = [path];
  for (let i = 1; i < coordinates.length; i++) {
    const [previousLon, previousLat] = coordinates[i - 1];
    const [lon, lat] = coordinates[i];
    const delta = lon - previousLon;
    if (Math.abs(delta) > 180) {
      const edge = previousLon > 0 ? 180 : -180;
      const wrapped = delta + 2 * edge;
      const latitude = wrapped
        ? previousLat + ((edge - previousLon) / wrapped) * (lat - previousLat)
        : previousLat;
      path.push([edge, latitude]);
      path = [[-edge, latitude]];
      paths.push(path);
    }
    path.push(coordinates[i]);
  }
  return paths;
}

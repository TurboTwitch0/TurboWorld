import { haversineKm } from "./workspace.js";

/** Match the start-to-start cadence of the existing flight feed. */
export const automaticScanIntervalMs = 8000;
const maximumCameraHeight = 2000000;
const minimumMoveKm = 200;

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

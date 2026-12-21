import { haversineKm } from "./workspace.js";

const mercatorLimit = 85.051129;
const circumferenceMetres = 40075016.686;
// The two renderers have different projections. This matches the local scale
// of a top-down view near the shared center, within each renderer's limits.
const metresToHeight = circumferenceMetres / (512 * 2 * Math.tan(Math.PI / 6));
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** @typedef {{lat: number, lon: number, zoom: number, pitch?: number, bearing?:number}} AtlasView */
/** @typedef {import('./ImmersiveGlobe').GlobeView} GlobeView */

/** @param {AtlasView} view @param {number} pixels */
export function globeOverAtlas(view, pixels) {
  const lat = clamp(view.lat, -mercatorLimit, mercatorLimit);
  const height =
    (metresToHeight * pixels * Math.cos((lat * Math.PI) / 180)) /
    2 ** view.zoom;
  return {
    lon: view.lon,
    lat,
    height: clamp(height, 30, 50_000_000),
    heading: 0,
    pitch: -90,
  };
}

/** @param {GlobeView} camera @param {{lat: number, lon: number}} center @param {number} pixels */
export function atlasUnderGlobe(camera, center, pixels) {
  const lat = clamp(center.lat, -mercatorLimit, mercatorLimit);
  const lateralDistance =
    1000 * haversineKm(camera.lat, camera.lon, center.lat, center.lon);
  const altitude = Math.max(30, Math.hypot(camera.height, lateralDistance));
  const zoom = Math.log2(
    (metresToHeight * pixels * Math.cos((lat * Math.PI) / 180)) / altitude,
  );
  return { lon: center.lon, lat, zoom: clamp(zoom, -1, 20) };
}

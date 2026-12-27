import { haversineKm } from "./workspace.js";

/** @typedef {import("./types").Camera} Camera */

// Both the initial choices and replacements must come from the current
// operator catalogue. Never probe a saved or custom URL to find an alternative.
/** @param {Camera} camera */
export function isPreviewRoad(camera) {
  const d = camera.details;
  const district = /^caltrans-([347])-\d+$/.exec(camera.id)?.[1];
  const streamDistrict = /^https:\/\/wzmedia\.dot\.ca\.gov\/D([347])\/[\w.%-]+\.stream\/playlist\.m3u8$/
    .exec(d?.streamUrl || "")?.[1];
  return camera.kind === "cameras" && camera.source === "Caltrans" &&
    !!district && district === streamDistrict && d?.region === "california" && d.status === "available" &&
    d.mediaType === "hls" &&
    (!d.snapshotUrl || /^https:\/\/cwwp2\.dot\.ca\.gov\/data\/d[347]\/cctv\/image\//.test(String(d.snapshotUrl))) &&
    Number.isFinite(camera.lat) && Math.abs(camera.lat) <= 90 &&
    Number.isFinite(camera.lon) && Math.abs(camera.lon) <= 180;
}

/**
 * Search once per failed tile, without fetching or decoding hidden streams.
 * Exclude other pages and cameras already tried in this preview, including
 * operator aliases for the same playlist.
 * @param {Camera} current
 * @param {Camera[]} catalogue
 * @param {Camera[]} used
 */
export function nearestPreviewRoad(current, catalogue, used) {
  if (!isPreviewRoad(current)) return null;
  const ids = new Set(used.map(camera => camera.id));
  const urls = new Set(used.map(camera => camera.details?.streamUrl));
  let nearest = null;
  for (const camera of catalogue) {
    if (!isPreviewRoad(camera) || ids.has(camera.id) || urls.has(camera.details?.streamUrl)) continue;
    const km = haversineKm(current.lat, current.lon, camera.lat, camera.lon);
    if (!nearest || km < nearest.km) nearest = { camera, km };
  }
  return nearest;
}

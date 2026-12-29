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
    (!d.snapshotUrl || String(d.snapshotUrl).startsWith(`https://cwwp2.dot.ca.gov/data/d${district}/cctv/image/`)) &&
    Number.isFinite(camera.lat) && Math.abs(camera.lat) <= 90 &&
    Number.isFinite(camera.lon) && Math.abs(camera.lon) <= 180;
}

/** A failed district list says nothing about a playing feed. This check
 * only applies to an existing wall tile, never a new preview or search.
 * @param {Camera} prior
 * @param {import("./types").FeedResult | undefined} current
 */
export function missingRoadDistrict(prior, current) {
  if (!current?.partial || prior.source !== "Caltrans" || prior.kind !== "cameras" ||
      prior.details?.region !== "california" || prior.details.status !== "available") return false;
  const district = /^caltrans-([347])-\d+$/.exec(prior.id)?.[1];
  if (!district) return false;
  const url = `https://cwwp2.dot.ca.gov/data/d${district}/cctv/cctvStatusD0${district}.json`;
  return prior.details.metadataUrl === url &&
    !!current.sourceStatuses?.some(row => row.url === url && row.status === "unavailable");
}

// Known locations first. If a district fails or drops a camera, use widely
// separated choices from the returned lists. Keep alternatives for a manual
// change. Selection is metadata-only and never probes an extra playlist.
const preferred = ["3-1", "7-1", "3-209", "7-268", "4-410", "3-72",
  "4-204", "7-619", "3-128", "7-416", "3-232", "3-192"];

/** @param {Camera[]} catalogue
 * @param {number} slots
 * @returns {Camera[]}
 */
export function previewRoads(catalogue, slots) {
  const picks = [];
  if (slots <= 0) return picks;
  const roads = new Map(catalogue.filter(isPreviewRoad).map(camera => [camera.id, camera]));
  // A small district response can have exactly as many distinct streams
  // as open slots. Keep a real alternative even when all are preferred.
  const available = new Set(Array.from(roads.values(), camera => camera.details.streamUrl)).size;
  const limit = Math.min(slots, Math.max(1, available - 1));
  const urls = new Set();
  for (const id of preferred) {
    const road = roads.get("caltrans-" + id);
    if (!road || urls.has(road.details.streamUrl)) continue;
    urls.add(road.details.streamUrl);
    picks.push(road);
    if (picks.length >= limit) return picks;
  }
  const candidates = new Map();
  for (const camera of roads.values()) {
    const url = camera.details.streamUrl;
    if (!urls.has(url)) candidates.set(url, {camera, distance:Infinity});
  }
  let compared = 0;
  while (picks.length < limit && candidates.size) {
    let best;
    for (const row of candidates.values()) {
      const c = row.camera;
      for (let i = compared; i < picks.length; i++) {
        const p = picks[i];
        row.distance = Math.min(row.distance, haversineKm(c.lat, c.lon, p.lat, p.lon));
      }
      if (!best || row.distance > best.distance) best = row;
    }
    compared = picks.length;
    picks.push(best.camera);
    candidates.delete(best.camera.details.streamUrl);
  }
  return picks;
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

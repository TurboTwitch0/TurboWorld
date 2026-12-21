const frameSource = "https://api.rainviewer.com/public/weather-maps.json";
const tileOrigin = "https://tilecache.rainviewer.com";
const pathPattern = /^\/v2\/radar\/[a-zA-Z0-9_-]+$/;
export const radarTileMaxZoom = 7;
export const radarRefreshMs = 5 * 60_000;

/** @typedef {{time: number, path: string, url: string}} RadarFrame */

/** Accept observed frames from RainViewer's tile host in chronological order. */
export function parseRadarFrames(payload, latestAllowedTime = 8_640_000_000_000) {
  if (payload?.host !== tileOrigin || !Array.isArray(payload.radar?.past))
    throw new Error("RainViewer returned an unreadable radar listing.");

  const byTime = new Map();
  for (const frame of payload.radar.past) {
    const time = frame?.time;
    const path = frame?.path;
    if (!Number.isSafeInteger(time) || time <= 0 || time > latestAllowedTime)
      continue;
    if (typeof path !== "string" || !pathPattern.test(path)) continue;
    byTime.set(time, {
      time,
      path,
      url: `${tileOrigin}${path}/256/{z}/{x}/{y}/2/1_1.png`,
    });
  }
  const frames = [...byTime.values()]
    .sort((a, b) => a.time - b.time)
    .slice(-24);
  if (!frames.length) throw new Error("RainViewer returned no radar frames.");
  return /** @type {RadarFrame[]} */ (frames);
}

/** @param {AbortSignal} signal @returns {Promise<RadarFrame[]>} */
export async function fetchRadarFrames(signal) {
  const response = await fetch(frameSource, { signal });
  if (!response.ok)
    throw new Error(`RainViewer returned HTTP ${response.status}.`);
  // Permit minor clock skew while rejecting future "past" scans.
  return parseRadarFrames(await response.json(), Math.floor(Date.now()/1000) + 120);
}

/** An old scan can still be useful, with its day and observation time visible.
 * @param {number} seconds */
export function radarScanLabel(seconds, now = Date.now()) {
  const iso = radarFrameTime(seconds);
  const sameDay = iso.slice(0,10) === new Date(now).toISOString().slice(0,10);
  return (sameDay ? "" : iso.slice(5,10) + " ") + iso.slice(11,16) + " UTC";
}

/** @param {number} time */
export function radarFrameTime(time) {
  return new Date(time * 1000).toISOString();
}

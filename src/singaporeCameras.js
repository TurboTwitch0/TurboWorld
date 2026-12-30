import { readCameraListing } from "../lib/cameraListing.js";
import { retryDelayMs } from "./feed-state.js";

export const ltaIndex = "https://api.data.gov.sg/v1/transport/traffic-images";
export const ltaCameras = new Map();
for (const [code, lat, lon, name] of [
  ["2701", 1.447023728, 103.7716543, "Woodlands Causeway"],
  ["2702", 1.445554109, 103.7683397, "Woodlands checkpoint"],
  ["2704", 1.429588536, 103.769311, "Woodlands"],
  ["4703", 1.348697862, 103.6350413, "Tuas Second Link"],
  ["4712", 1.341244001, 103.6439134, "Tuas"],
  ["4713", 1.347645829, 103.6366955, "Tuas checkpoint"],
  ["4798", 1.259999997, 103.82361111, "Sentosa Gateway"],
  ["4799", 1.260277774, 103.82388889, "Sentosa Gateway"],
]) {
  ltaCameras.set("lta-" + code, { code, lat, lon, name, listing: ltaIndex + "#" + code });
}

const minute = 60_000;
const period = 5 * minute;
const maxAge = 25 * minute;
const photo = /^https:\/\/images\.data\.gov\.sg\/api\/traffic-images\/\d{4}\/(?:0[1-9]|1[012])\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$/;

function singaporeTime(stamp) {
  if (typeof stamp !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(stamp)) return NaN;
  const at = Date.parse(stamp);
  return Number.isFinite(at) && localTime(at) === stamp ? at : NaN;
}

function localTime(ms) {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 19) + "+08:00";
}

function extract(item, station, requested, now) {
  const published = singaporeTime(item?.timestamp);
  if (!(published <= requested + minute && published >= requested - 5 * minute) ||
      !Array.isArray(item.cameras) || item.cameras.length > 250)
    throw new Error("No recent Singapore traffic listing");
  const matching = item.cameras.filter(row => row?.camera_id === station.code);
  if (!matching.length) return;
  const [row] = matching;
  const { latitude, longitude } = row.location ?? {};
  const at = singaporeTime(row.timestamp);
  if (matching.length !== 1 || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude - station.lat) > 0.00001 || Math.abs(longitude - station.lon) > 0.00001 ||
      typeof row.image !== "string" || !photo.test(row.image) ||
      !(at >= now - maxAge && at <= Math.min(now + minute, published + minute)))
    throw new Error("Invalid Singapore traffic photo");
  return { time:new Date(at).toISOString(), url:row.image };
}

// One shared listing per time slot for the whole wall. The camera API
// rotates the returned IDs and rarely includes all eight in a response.
// Never fetch the bytes of another camera, even to try to fill a gap.
export function singaporeReader(request = fetch, clock = Date.now) {
  const cache = new Map();
  let retryAt = 0;
  async function read(url, signal) {
    const response = await request(url, { credentials:"omit", redirect:"error", signal });
    if (!response.ok) {
      if (response.status === 429 || response.status === 503) {
        const delay = retryDelayMs(response.headers.get("Retry-After"), clock()) || 60_000;
        retryAt = Math.max(retryAt, performance.now() + delay);
      }
      void response.body?.cancel().catch(() => {});
      return { response };
    }
    const value = JSON.parse(await readCameraListing(response, 100_000, "application/json"));
    if (value.api_info?.status !== "healthy" || !Array.isArray(value.items) || value.items.length !== 1)
      throw new Error("Singapore traffic listing unavailable");
    return { response, item:value.items[0] };
  }

  async function listing(url, signal) {
    signal.throwIfAborted();
    const now = performance.now();
    if (now < retryAt) throw new Error("Waiting for Singapore traffic data");
    for (const [key, data] of cache) if (data.expires <= now) cache.delete(key);
    let data = cache.get(url);
    if (!data) {
      // One recent index, four previous slots and one slot crossing the
      // five-minute boundary. Never evict a request another tile is using.
      if (cache.size >= 6) {
        const oldest = Array.from(cache).find(([, slot]) => slot.done);
        if (!oldest) throw new Error("Traffic image requests in progress");
        cache.delete(oldest[0]);
      }
      const controller = new AbortController();
      const entry = { controller, users:0, done:false, expires:Infinity };
      entry.pending = read(url, controller.signal).then(result => {
        entry.expires = result.item && url !== ltaIndex ? now + maxAge : now + 30_000;
        return result;
      }).catch(error => {
        if (cache.get(url) === entry) cache.delete(url);
        throw error;
      }).finally(() => { entry.done = true; });
      cache.set(url, entry);
      data = entry;
    }
    data.users++;
    return new Promise((resolve, reject) => {
      let finished = false;
      function release() {
        if (finished) return;
        finished = true;
        signal.removeEventListener("abort", cancel);
        if (--data.users === 0 && !data.done) {
          if (cache.get(url) === data) cache.delete(url);
          data.controller.abort();
        }
      }
      function cancel() {
        release();
        reject(signal.reason);
      }
      signal.addEventListener("abort", cancel, {once:true});
      data.pending.then(resolve,reject).finally(release);
    });
  }

  return async (id, source, signal) => {
    const station = ltaCameras.get(id);
    if (!station || station.listing !== source) throw new Error("Unknown Singapore camera");
    const now = clock();
    // At most four previous five-minute slots. Publish only the exact
    // station's operator timestamp, never the time of the enclosing list.
    for (let depth = 0; depth < 5; depth++) {
      const at = depth ? Math.floor(now / period) * period - minute - (depth - 1) * period : now;
      const url = depth ? ltaIndex + "?date_time=" + encodeURIComponent(localTime(at)) : ltaIndex;
      const { response, item } = await listing(url, signal);
      signal.throwIfAborted();
      if (!response.ok) return { response };
      const frame = extract(item, station, at, now);
      if (frame && Date.parse(frame.time) >= clock() - maxAge) return { response, frame };
    }
    // A healthy index can omit this station. Wait for the next scheduled
    // refresh instead of immediately repeating the same five requests.
    const missing = new Error("No recent photo from this camera");
    missing.name = "MissingStationPhoto";
    throw missing;
  };
}

export const requestSingaporeFrame = singaporeReader();

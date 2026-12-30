import { firstKeelungFrame } from "../lib/keelungFrame.js";
import { stationMedia } from "../lib/keelungStations.js";

/** Load one frame, even if the camera would send an indefinite stream.
 * WebKit rejects this provider's nonstandard multipart boundaries after
 * reporting HTTP 200. Use our bounded reader directly for those browsers.
 * @param {string} id
 * @param {string} url
 * @param {AbortSignal} signal
 */
export async function fetchStationImage(id, url, signal, agent = navigator.userAgent, request = fetch) {
  if (!url || stationMedia(id) !== url) throw new Error("Unrecognized station");
  signal.throwIfAborted();
  const webkit = /AppleWebKit\//.test(agent) && !/Chrome\/|Chromium\/|Android/.test(agent);
  const options = { credentials: "omit", redirect: "error", signal };
  if (!webkit) {
    const response = await request(url, { ...options, cache: "no-store" });
    if (!response.ok) return response;
    try {
      const frame = await firstKeelungFrame(response);
      return new Response(frame, { headers: { "Content-Type": "image/jpeg" } });
    } catch (error) {
      // Only retry a successful but unreadable stream. Do not retry an
      // HTTP error, an invalid JPEG or a cancelled request via the server.
      if (signal.aborted || !(error instanceof TypeError)) throw error;
    }
  }
  return request("/api/keelung?station=" + id, options);
}

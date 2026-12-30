import { japanFrame, japanStations } from "../lib/japanImages.js";
import { antarcticFrame, antarcticStations } from "../lib/antarcticStations.js";
import { requestSlopeFrame } from "./geonetArchive.js";

/** @param {string} id @param {string} listing @param {AbortSignal} signal */
export async function requestStationFrame(id, listing, signal, request = fetch) {
  if (id.startsWith("geoslope-")) return requestSlopeFrame(id, listing, signal, request);
  const usap = antarcticStations.get(id);
  const japan = japanStations.get(id);
  if (!listing || (usap?.listing ?? japan?.page) !== listing) throw new Error("Unrecognized camera");
  signal.throwIfAborted();
  const endpoint = usap ? "/api/usap" : "/api/japan";
  const response = await request(endpoint + "?station=" + id, {
    signal, credentials: "omit", redirect: "error",
  });
  signal.throwIfAborted();
  if (!response.ok) return { response };
  if (!response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    void response.body?.cancel().catch(() => {});
    throw new Error("Missing camera index");
  }
  const data = await response.json();
  signal.throwIfAborted();
  if (data?.station !== id) throw new Error("Station changed");
  // Both the folder and the host come from the local operator directory.
  // Even a damaged API response cannot direct the browser to another URL.
  const frame = usap ? antarcticFrame(usap, data) : japanFrame(japan, data.stamp);
  return { response, frame };
}

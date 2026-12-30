import { japanFrame, japanStations } from "../lib/japanImages.js";
import { antarcticFrame, antarcticStations } from "../lib/antarcticStations.js";
import { requestSlopeFrame } from "./geonetArchive.js";
import { ingvFrame, ingvStations } from "../lib/ingvImages.js";

function lookup(id) {
  const usap = antarcticStations.get(id);
  if (usap) return { endpoint: "/api/usap", listing: usap.listing, decode: data => antarcticFrame(usap, data) };
  const ingv = ingvStations.get(id);
  if (ingv) return { endpoint: "/api/ingv", listing: ingv.listing, decode: data => ingvFrame(ingv, data) };
  const japan = japanStations.get(id);
  if (japan) return { endpoint: "/api/japan", listing: japan.page, decode: data => japanFrame(japan, data.stamp) };
}

/** @param {string} id @param {string} listing @param {AbortSignal} signal */
export async function requestStationFrame(id, listing, signal, request = fetch) {
  if (id.startsWith("geoslope-")) return requestSlopeFrame(id, listing, signal, request);
  const source = lookup(id);
  if (!listing || source?.listing !== listing) throw new Error("Unrecognized camera");
  signal.throwIfAborted();
  const response = await request(source.endpoint + "?station=" + id, {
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
  return { response, frame: source.decode(data) };
}

import { readCameraListing, missingCameraFunction } from "../lib/cameraListing.js";
import { parkObservation, parkStation } from "../lib/parkAir.js";
import { japanFrame, japanStations } from "../lib/japanImages.js";
import { antarcticFrame, antarcticStations } from "../lib/antarcticStations.js";
import { requestSingaporeFrame } from "./singaporeCameras.js";
import { requestSlopeFrame } from "./geonetArchive.js";
import { arsoFrame, arsoStations } from "../lib/arsoImages.js";
import { ingvFrame, ingvStations } from "../lib/ingvImages.js";

function lookup(id, image) {
  const park = parkStation(id);
  if (park && (image === park.photo || image === park.preview)) {
    return {
      endpoint: "/api/nps", listing: image,
      decode: data => ({ url: image, time: parkObservation(park, data.stamp) }),
    };
  }
  const usap = antarcticStations.get(id);
  if (usap) return { endpoint: "/api/usap", listing: usap.listing, decode: data => antarcticFrame(usap, data) };
  const arso = arsoStations.get(id);
  if (arso) return { endpoint: "/api/arso", listing: arso.listing, decode: data => arsoFrame(arso, data.stamp) };
  const ingv = ingvStations.get(id);
  if (ingv) return { endpoint: "/api/ingv", listing: ingv.listing, decode: data => ingvFrame(ingv, data) };
  const japan = japanStations.get(id);
  if (japan) return { endpoint: "/api/japan", listing: japan.page, decode: data => japanFrame(japan, data.stamp) };
}

/** @param {string} id @param {string} listing @param {AbortSignal} signal */
export async function requestStationFrame(id, listing, signal, request = fetch) {
  if (id.startsWith("lta-")) return requestSingaporeFrame(id, listing, signal);
  if (id.startsWith("geoslope-")) return requestSlopeFrame(id, listing, signal, request);
  const source = lookup(id, listing);
  if (!listing || source?.listing !== listing) throw new Error("Unrecognized camera");
  signal.throwIfAborted();
  const response = await request(source.endpoint + "?station=" + id, {
    signal, credentials: "omit", redirect: "error",
  });
  signal.throwIfAborted();
  if (source.endpoint === "/api/nps" && missingCameraFunction(response)) {
    void response.body?.cancel().catch(() => {});
    return { response, frame: { url: listing, time: null } };
  }
  if (!response.ok) return { response };
  const data = JSON.parse(await readCameraListing(response, 8_192, "application/json"));
  signal.throwIfAborted();
  if (data?.station !== id) throw new Error("Station changed");
  // Both the folder and the host come from the local operator directory.
  // Even a damaged API response cannot direct the browser to another URL.
  return { response, frame: source.decode(data) };
}

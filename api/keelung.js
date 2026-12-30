import { cameraEndpoint } from "../lib/cameraEndpoint.js";
import { firstKeelungFrame } from "../lib/keelungFrame.js";
import { stationMedia } from "../lib/keelungStations.js";

// Some WebKit ports reject the operator's multipart boundaries. Return only
// the first complete JPEG from the listed station, never the ongoing feed.
function resolve(id) {
  const url = stationMedia(id);
  return url && {
    url, lifetimeMs: 120_000, contentType: "image/jpeg",
    decode: async response => Buffer.from(await firstKeelungFrame(response)),
  };
}

export const createHandler = (request, now) => cameraEndpoint(resolve, request, now);
export default createHandler();

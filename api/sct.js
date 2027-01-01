import { cameraEndpoint } from "../lib/cameraEndpoint.js";
import { sctStation } from "../lib/sctStations.js";
import { sctPhoto } from "../lib/sctPhoto.js";

function resolve(id) {
  const station = sctStation(id);
  return station && {
    ...station, lifetimeMs: 300_000, contentType: "image/gif", decode: sctPhoto,
  };
}

export const createHandler = (request, now) => cameraEndpoint(resolve, request, now);
export default createHandler();

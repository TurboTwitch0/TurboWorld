import { cameraEndpoint, readCameraListing } from "../lib/cameraEndpoint.js";
import { parkObservation, parkStation } from "../lib/parkAir.js";

function resolve(id) {
  const station = parkStation(id);
  if (!station) return;
  return {
    url: station.listing, lifetimeMs: 300_000, contentType: "application/json",
    async decode(response, now) {
      const data = JSON.parse(await readCameraListing(response, 16_384, "text/plain"));
      if (data?.imagefile !== station.code + ".jpg" || data.imagefilelarge !== station.code + "large.jpg")
        throw new Error("Park camera changed");
      parkObservation(station, data.imagedate, now());
      return JSON.stringify({ station: id, stamp: data.imagedate });
    },
  };
}

export const createHandler = (request, now) => cameraEndpoint(resolve, request, now);
export default createHandler();

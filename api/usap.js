import { cameraEndpoint, readCameraListing, SatelliteWait } from "../lib/cameraEndpoint.js";
import { antarcticStations, antarcticImage, antarcticFrame } from "../lib/antarcticStations.js";

function resolve(id) {
  const station = antarcticStations.get(id);
  if (!station) return;
  return {
    url: station.listing, lifetimeMs: 60_000, contentType: "application/json",
    async decode(response, now, head) {
      const fields = (await readCameraListing(response, 1024)).trim().split(",");
      if (fields.length === 3 && fields[1] === "Live" && fields[2] === "Waiting for Satellite Visibility") {
        // Expose only a known status for this station. Never send arbitrary operator text.
        antarcticImage(station, fields[0]);
        throw new SatelliteWait();
      }
      if (fields.length !== 3 || fields[1] !== "Live" || fields[2] !== "Live")
        throw new Error("Camera offline");
      const name = fields[0];
      const image = await head(antarcticImage(station, name));
      if (image.status !== 200 || !/^image\/jpeg(?:\s*;|$)/i.test(image.headers.get("content-type") || "") ||
          Number(image.headers.get("content-length")) > 4_000_000)
        throw new Error("Missing JPEG");
      const time = new Date(Date.parse(image.headers.get("last-modified"))).toISOString();
      antarcticFrame(station, { name, time }, now());
      return JSON.stringify({ station: id, name, time });
    },
  };
}

export const createHandler = (request, now) => cameraEndpoint(resolve, request, now);
export default createHandler();

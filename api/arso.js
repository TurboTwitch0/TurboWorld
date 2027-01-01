import { cameraEndpoint, readCameraListing } from "../lib/cameraEndpoint.js";
import { arsoFrame, arsoStations } from "../lib/arsoImages.js";

function resolve(id) {
  const station = arsoStations.get(id);
  if (!station) return;
  return {
    // The operator posts frames on a ten-minute cadence. The edge and
    // function caches share that lifetime even with multiple walls open.
    url: station.listing, lifetimeMs: 600_000, contentType: "application/json",
    async decode(response, now) {
      const data = JSON.parse(await readCameraListing(response, 64 * 1024, "application/json"));
      if (!Array.isArray(data) || !data.length) throw new Error("No published images");
      // Order can change during a refresh. Use the newest observation only
      // if its time, folder, camera and compass direction all agree.
      let latest;
      for (const record of data) {
        if (record?.mode === "ANL" && typeof record.date === "string" &&
            (!latest || record.date > latest.date)) latest = record;
      }
      const frame = arsoFrame(station, latest?.date, now());
      if (frame.time !== latest.valid || new URL(frame.url).pathname !== latest.path)
        throw new Error("Station or angle changed");
      return JSON.stringify({ station: id, stamp: latest.date });
    },
  };
}

export const createHandler = (request, now) => cameraEndpoint(resolve, request, now);
export default createHandler();

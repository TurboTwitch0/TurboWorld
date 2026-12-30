import { cameraEndpoint, readCameraListing } from "../lib/cameraEndpoint.js";
import { ingvFile, ingvFrame, ingvStations } from "../lib/ingvImages.js";

function resolve(id) {
  const station = ingvStations.get(id);
  if (!station) return;
  return {
    url: station.listing, lifetimeMs: 180_000, contentType: "application/json",
    async decode(response, now, head) {
      const page = await readCameraListing(response, 8_192);
      const images = page.match(/<img\s[^>]*>/gi) || [];
      const src = images.length === 1 && /\ssrc=(["'])([^"']+)\1/i.exec(images[0])?.[2];
      const path = src && /^\.\.\/\.\.\/dati\/webcams\/[A-Za-z]+\/(\d{8})\/(\d{2})00\/[A-Za-z]+(\d{4})\.jpg$/.exec(src);
      if (!path) throw new Error("Station offline");
      const key = path.slice(1).join("");
      const { url } = ingvFile(station, key, now());
      if ("../.." + new URL(url).pathname !== src) throw new Error("Station mismatch");
      const { headers } = await head(url);
      if (headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "image/jpeg" ||
          Number(headers.get("content-length")) > 1_000_000)
        throw new Error("Unexpected INGV picture");
      const time = new Date(headers.get("last-modified") || "").toISOString();
      const result = { station: id, key, time };
      ingvFrame(station, result, now());
      return JSON.stringify(result);
    },
  };
}

export const createHandler = (request, now) => cameraEndpoint(resolve, request, now);
export default createHandler();

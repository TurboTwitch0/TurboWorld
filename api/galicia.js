import { cameraEndpoint } from "../lib/cameraEndpoint.js";
import { readCameraBytes, StaleCameraFile } from "../lib/cameraListing.js";
import { galiciaPhoto } from "../lib/galiciaPhotos.js";

// Some browser image requests receive an HTML 500. Deliver one unchanged
// JPEG with its own modification date. Never use the catalogue's timestamp.
function resolve(id) {
  const url = galiciaPhoto(id);
  if (!url) return;
  const limit = id.endsWith("-wall") ? 256_000 : 4_000_000;
  return {
    url, lifetimeMs: 300_000, contentType: "image/jpeg",
    async decode(response) {
      const data = await readCameraBytes(response, limit, "image/jpeg");
      if (data.length < 512 || data[0] !== 0xff || data[1] !== 0xd8 ||
          data[2] !== 0xff || data.at(-2) !== 0xff || data.at(-1) !== 0xd9)
        throw new Error("Incomplete MeteoGalicia photo");
      return Buffer.from(data);
    },
    fileDate(response, now) {
      const at = Date.parse(response.headers.get("last-modified") ?? "");
      if (!Number.isFinite(at) || at > now + 120_000) throw new Error("Missing weather camera time");
      if (now - at >= 45 * 60_000) throw new StaleCameraFile(at);
      return new Date(at).toUTCString();
    },
  };
}

export const createHandler = (request, now) => cameraEndpoint(resolve, request, now);
export default createHandler();

import catalogue from "../src/camera-data/galicia.json" with { type: "json" };
import { missingCameraFunction } from "./cameraListing.js";

export { catalogue as galicia };
const paths = new Map(catalogue.rows.map(([id, , , , , folder]) => ["galicia-" + id, folder]));

// The directory has two different sizes. A client can request a listed
// station and a size only. Never use a path or URL supplied by a caller.
export function galiciaPhoto(key) {
  const small = key.endsWith("-wall");
  const folder = paths.get(small ? key.slice(0, -5) : key);
  if (!folder || !/^[A-Za-z0-9]{2,40}$/.test(folder)) return;
  return "https://www.meteogalicia.gal/datosred/camaras/MeteoGalicia/" + folder +
    (small ? "/miniUltima.jpg" : "/ultima.jpg");
}

export async function requestGaliciaPhoto(id, image, signal, request = fetch) {
  const key = image === galiciaPhoto(id) ? id : id + "-wall";
  if (!paths.has(id) || !image || image !== galiciaPhoto(key)) throw new Error("Unknown weather camera");
  signal.throwIfAborted();
  const response = await request("/api/galicia?station=" + key, {
    credentials: "omit", redirect: "error", signal,
  });
  signal.throwIfAborted();
  if (missingCameraFunction(response)) {
    void response.body?.cancel().catch(() => {});
    return { response, frame: { url: image, time: null } };
  }
  return { response, frame: undefined };
}

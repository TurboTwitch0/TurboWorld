import type { Camera } from "./types";
import { featuredCameras } from "./featuredCameras";
import { isVerifiedLiveCamera } from "./cameras";
import { haversineKm } from "./workspace.js";
import { previewRoads } from "./previewRoads.js";
import { iowaReserves } from "./iowaCameras.js";

const featured = featuredCameras.filter(
  camera => camera.details?.mediaType === "hls" && isVerifiedLiveCamera(camera),
);

export function nearbyDirect(camera: Camera, occupied?: ReadonlySet<string>) {
  const regions = new Set();
  return featured
    .filter(other => other.id !== camera.id && !occupied?.has(other.id))
    .map(other => ({
      camera: other,
      distance: haversineKm(camera.lat, camera.lon, other.lat, other.lon),
    }))
    .sort((a, b) => a.distance - b.distance)
    .filter(({ camera: other }) => {
      const region = other.details?.region ?? other.id;
      if (regions.has(region)) return false;
      regions.add(region);
      return true;
    })
    .slice(0, 3);
}

// Preserve room for the regional catalogue. A missing or partial list
// should still leave a full set of built-in choices. No extra probes.
export function directCameras(catalogue: Camera[]) {
  const primary = featured.filter(camera => !iowaReserves.has(camera.id));
  const reserves = featured.filter(camera => iowaReserves.has(camera.id));
  return [...primary, ...previewRoads(catalogue, 16 - primary.length), ...reserves].slice(0, 16);
}

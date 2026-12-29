import type { Camera } from "./types";
import { featuredCameras } from "./featuredCameras";
import { isVerifiedLiveCamera } from "./cameras";
import { haversineKm } from "./workspace.js";
import { previewRoads } from "./previewRoads.js";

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

// Only include operator streams from the built-in catalogue and current
// Caltrans entries. A saved custom URL must never start in this preview.
export function directCameras(catalogue: Camera[]) {
  return [...featured.slice(0, 16), ...previewRoads(catalogue, 16 - featured.length)];
}

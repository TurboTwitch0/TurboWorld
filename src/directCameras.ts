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

// Prefer the verified built-in sources across operators, then fill any
// remaining slots from Caltrans. Never start a saved custom URL here.
export function directCameras(catalogue: Camera[]) {
  return [...featured.slice(0, 16), ...previewRoads(catalogue, 16 - featured.length)];
}

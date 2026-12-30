import type { Camera } from "./types";
import { featuredCameras } from "./featuredCameras";
import { isVerifiedLiveCamera } from "./cameras";
import { haversineKm } from "./workspace.js";
import { previewRoads } from "./previewRoads.js";
import { iowaReserves } from "./iowaCameras.js";
import { publishedNetwork } from "./publishedStreams.js";

const featured = featuredCameras.filter(
  camera => camera.details?.mediaType === "hls" && isVerifiedLiveCamera(camera),
);

export function nearbyDirect(camera: Camera, occupied?: ReadonlySet<string>, regional: readonly Camera[] = []) {
  const verified = regional.filter(other => publishedNetwork(other) && isVerifiedLiveCamera(other));
  const regions = new Set();
  return [...featured, ...verified]
    .filter(other => other.id !== camera.id && !occupied?.has(other.id) &&
      other.details?.streamUrl !== camera.details?.streamUrl &&
      (other.lat !== camera.lat || other.lon !== camera.lon))
    .map(other => ({
      camera: other,
      distance: haversineKm(camera.lat, camera.lon, other.lat, other.lon),
    }))
    .filter(({ distance }) => Number.isFinite(distance))
    .sort((a, b) => a.distance - b.distance)
    .filter(({ camera: other }) => {
      const region = other.details?.region ?? other.id;
      if (regions.has(region)) return false;
      regions.add(region);
      return true;
    })
    .slice(0, 3);
}

// Start with playback-verified cameras. When the viewer chooses the
// California mix, fill the last slots from the current operator list.
// Unused built-ins stay available as explicit alternatives.
export function directCameras(catalogue: Camera[]) {
  const primary = featured.filter(camera => !iowaReserves.has(camera.id));
  const reserves = featured.filter(camera => iowaReserves.has(camera.id));
  return [...primary, ...previewRoads(catalogue, 16 - primary.length), ...reserves].slice(0, 16);
}

import type { Camera } from "./types";
import { featuredCameras } from "./featuredCameras";
import { isVerifiedLiveCamera } from "./cameras";
import { haversineKm } from "./workspace.js";

const featured = featuredCameras.filter(
  camera => camera.details?.mediaType === "hls" && isVerifiedLiveCamera(camera),
);

export function nearbyDirect(camera: Camera) {
  const regions = new Set();
  return featured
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
  const roads = new Map(catalogue.filter(camera =>
    camera.source === "Caltrans" && camera.details?.region === "california" &&
    camera.details?.mediaType === "hls" && camera.details?.status === "available" &&
    String(camera.details.streamUrl).startsWith("https://wzmedia.dot.ca.gov/"),
  ).map(camera => [camera.id, camera]));
  // Include different districts and viewing areas, with alternates if a
  // camera is absent from the current feed. Never substitute an old URL.
  const picks = ["3-1", "7-1", "3-209", "7-268", "4-410", "3-72",
    "4-204", "7-619", "3-128", "7-416", "3-232", "3-192"];
  const streams = [...featured];
  for (const pick of picks) {
    const road = roads.get("caltrans-" + pick);
    if (road && !streams.some(c => c.details?.streamUrl === road.details?.streamUrl))
      streams.push(road);
    if (streams.length >= 16) break;
  }
  return streams.slice(0, 16);
}

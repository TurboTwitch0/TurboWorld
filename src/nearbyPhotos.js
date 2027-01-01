import { cameraSubject } from "./cameraFilters.js";
import { haversineKm } from "./workspace.js";

// Only offer already loaded public photos, never imported camera URLs. An
// alternative is a different observation, even if it overlooks the same base.
/**
 * @param {import("./types").Camera} camera
 * @param {readonly import("./types").Camera[]} photos
 * @param {ReadonlySet<string>} [occupied]
 */
export function nearbyPhotos(camera, photos, occupied) {
  const subject = cameraSubject(camera.id);
  if (!subject || camera.details?.mediaType !== "snapshot" || !camera.details.streamUrl ||
      !photos.some(c => c.id === camera.id && c.details === camera.details)) return [];

  const radius = subject === "roads" ? 50 : 3000;
  const candidates = [];
  for (const other of photos) {
    if (other.id === camera.id || occupied?.has(other.id) ||
        other.details?.mediaType !== "snapshot" || !other.details.streamUrl ||
        other.details.streamUrl === camera.details.streamUrl ||
        Math.abs(camera.lat - other.lat) > radius / 110 ||
        cameraSubject(other.id) !== subject) continue;
    const distance = haversineKm(camera.lat, camera.lon, other.lat, other.lon);
    // Station directories can group independently updated lenses under
    // one point. Matching coordinates alone could just be a duplicate.
    const secondAngle = distance === 0 && subject === "nature" && camera.details.site &&
      camera.details.site === other.details.site && camera.details.network === other.details.network &&
      camera.details.code && other.details.code && camera.details.code !== other.details.code;
    if (secondAngle || (distance > 0 && distance <= radius)) candidates.push({ camera: other, distance });
  }

  // Keep each pin once. Avoid suggesting distant sites next to local ones.
  candidates.sort((a, b) => a.distance - b.distance);
  const found = [];
  const pins = new Set();
  for (const option of candidates) {
    if (option.distance > Math.max(25, candidates[0].distance * 3)) break;
    const pin = option.camera.lat + "," + option.camera.lon;
    if (pins.has(pin)) continue;
    pins.add(pin);
    found.push(option);
    if (found.length === 3) break;
  }
  return found;
}

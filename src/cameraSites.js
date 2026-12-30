/** @typedef {import("./types").Camera} Camera */

// Keep every source in the directory and wall. Multiple angles at a single
// pole otherwise form a cluster that cannot separate at any zoom level.
/** @param {Camera[]} cameras @param {string} [selectedId] */
export function cameraMarkers(cameras, selectedId) {
  const indices = new Map();
  const markers = [];
  for (const camera of cameras) {
    if (!Number.isFinite(camera.lat) || !Number.isFinite(camera.lon) ||
        Math.abs(camera.lat) > 90 || Math.abs(camera.lon) > 180) continue;
    const site = camera.details?.site;
    if (!site) {
      markers.push(camera);
      continue;
    }
    const index = indices.get(site);
    if (index === undefined) {
      indices.set(site, markers.length);
      markers.push(camera);
    } else if (camera.id === selectedId) {
      markers[index] = camera;
    }
  }
  return markers;
}

/** @param {Camera[]} cameras @param {Camera | undefined} selected */
export function viewsAtSite(cameras, selected) {
  const site = selected?.details?.site;
  if (!site) return [];
  const choices = cameras.filter(c => c.details?.site === site &&
    c.lat === selected.lat && c.lon === selected.lon);
  return choices.length > 1 && choices.some(c => c.id === selected.id) ? choices : [];
}

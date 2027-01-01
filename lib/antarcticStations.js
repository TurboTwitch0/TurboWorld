import { StaleCameraFile, stationFileSeconds } from "./cameraListing.js";

// Public station selectors from the US Antarctic Program's station pages.
// Markers describe the observation areas. A pair of views at the same
// base shares its pin, including both telescopes and station at the Pole.
const usap = "https://www.usap.gov";
export const antarcticStations = new Map();
for (const [place, page, lat, lon, cameras] of [
  ["Palmer", "pal", -64.767, -64.067, [
    ["torgersen", "penguin", "Penguin", "Torgersen Island · Penguin colony"],
  ]],
  ["Palmer", "pal", -64.767, -64.05, [
    ["palmer", "palmer", "Pal", "Palmer Station · Harbor"],
  ]],
  ["McMurdo", "mcm", -77.85, 166.667, [
    ["obhill", "boreSite", "boresight", "McMurdo · Observation Hill"],
    ["pier", "mobileCam", "MobileWebCam", "McMurdo · Pier"],
  ]],
  ["South Pole", "sp", -90, 0, [
    ["aro", "aro", "spole", "South Pole · Elevated station from ARO"],
    ["darksector", "darksector", "darksector", "South Pole · Radio telescopes"],
  ]],
]) {
  for (const [code, camera, prefix, title] of cameras) {
    const query = new URLSearchParams({ method: "outputCurrentCamImage", cameraLocation: place, camera });
    antarcticStations.set("usap-" + code, {
      code, lat, lon, title, prefix,
      page: usap + "/videoclipsandmaps/" + page + "webcam.cfm",
      listing: usap + "/components/webcams.cfc?" + query,
    });
  }
}

/** Accept only the selected camera's rotating JPEG and numeric cache key.
 * @param {object} station
 * @param {unknown} name
 */
export function antarcticImage(station, name) {
  if (typeof name !== "string" || !name.startsWith(station.prefix) ||
      !/^\d{5}\.jpg\?=\d{1,12}(?:\.\d{1,10})?$/.test(name.slice(station.prefix.length)))
    throw new Error("Unexpected operator filename");
  return usap + "/videoClipsAndMaps/SouthPoleWebcam/" + name;
}

/** @param {object} station @param {object} data @param {number} [now] */
export function antarcticFrame(station, data, now = Date.now()) {
  const url = antarcticImage(station, data.name);
  // The file date comes from this exact slot on the operator's server.
  // A healthy listing alone does not guarantee that a file is still fresh.
  const stamp = Date.parse(data.time);
  if (typeof data.time !== "string" || !Number.isFinite(stamp) || new Date(stamp).toISOString() !== data.time ||
      stamp > now + 120_000) throw new Error("Invalid camera file time");
  if (now - stamp > stationFileSeconds.usap * 1000) throw new StaleCameraFile(stamp);
  return { url, time: data.time };
}

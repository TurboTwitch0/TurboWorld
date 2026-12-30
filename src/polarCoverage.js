// Web Mercator stops at atan(sinh(pi)). Select the continuous ellipsoid
// before a local view crosses the last row of elevation tiles. The extra
// half degree on exit prevents provider churn near a tile boundary.
export const mercatorLimit = Math.atan(Math.sinh(Math.PI));
const degree = Math.PI / 180;

/** @param {number} latitude Latitude in degrees. */
export function beyondAtlas(latitude) {
  return Math.abs(latitude) * degree > mercatorLimit;
}

/** A single static, geographic Blue Marble strip. The Arctic uses the
 * relief product because the plain mosaic has no detail over the ocean.
 * @param {"north" | "south"} pole
 */
export function polarImage(pole) {
  const north = pole === "north";
  const query = new URLSearchParams({
    service: "WMS", version: "1.1.1", request: "GetMap",
    layers: north ? "BlueMarble_ShadedRelief_Bathymetry" : "BlueMarble_NextGeneration",
    styles: "", format: "image/jpeg", transparent: "false", srs: "EPSG:4326",
    bbox: [-180, north ? mercatorLimit / degree : -90, 180, north ? 90 : -mercatorLimit / degree].join(","),
    width: "2048", height: "512",
  });
  return "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?" + query;
}

/** @param {number} latitude Camera latitude in radians.
 * @param {number} height Height in metres. @param {boolean} active */
export function needsPolarSurface(latitude, height, active) {
  if (!Number.isFinite(latitude) || !Number.isFinite(height)) return active;
  // Only change the provider for polar views. A horizon in the distance
  // during a normal continental zoom should not evict the terrain cache.
  const margin = Math.min(15, Math.max(0.25, height / 110_000));
  return Math.abs(latitude) >= mercatorLimit - (margin + (active ? 0.5 : 0)) * degree;
}

/** @param {number} latitude Station latitude in degrees. */
export function cameraViewHeight(latitude) {
  // Beyond satellite coverage, frame the ice sheet and nearby coastline
  // instead of magnifying a single pixel from the overview.
  return beyondAtlas(latitude) ? 3_500_000 : 8_000;
}

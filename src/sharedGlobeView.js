/** @typedef {import('./ImmersiveGlobe').GlobeView} GlobeView */
/** @typedef {import('./LiveFlightPanel').FlightArea} FlightArea */

const limits = /** @type {const} */ ({
  lon: [-180, 180],
  lat: [-90, 90],
  height: [20, 50000000],
  heading: [0, 360],
  pitch: [-90, 90],
  scanLat: [-90, 90],
  scanLon: [-180, 180],
});

/** Read only complete, bounded views. Invalid links leave normal startup intact. @param {string} search */
export function readSharedGlobeView(search) {
  const params = new URLSearchParams(search);
  if (params.get("view") !== "3d") return undefined;
  const values = {};
  for (const [name, [min, max]] of Object.entries(limits)) {
    const raw = params.get(name);
    if (!raw?.trim()) return undefined;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min || value > max) return undefined;
    values[name] = value;
  }
  return {
    view: {
      lon: values.lon,
      lat: values.lat,
      height: values.height,
      heading: values.heading,
      pitch: values.pitch,
    },
    area: {
      lat: values.scanLat,
      lon: values.scanLon,
      name: "Shared scan area",
    },
  };
}

/** Share a view and its scan area without copying unrelated query parameters. @param {string} origin @param {GlobeView} view @param {FlightArea} area */
export function sharedGlobeViewUrl(origin, view, area) {
  const url = new URL("/", origin);
  url.search = new URLSearchParams({
    view: "3d",
    lon: view.lon.toFixed(5),
    lat: view.lat.toFixed(5),
    height: view.height.toFixed(0),
    heading: view.heading.toFixed(2),
    pitch: view.pitch.toFixed(2),
    scanLat: area.lat.toFixed(4),
    scanLon: area.lon.toFixed(4),
  }).toString();
  return url.href;
}

/** These links need the local index before a lookup can be declared missing.
 * @param {string | undefined | null} id
 */
export function needsRegionalDirectory(id) {
  return /^(dgac|drivebc|hktd|lta|fintraffic|sdot|qld|irca|vegvesen|iowa|nps|klcg|eso|ismar|ingv|mdsha|jma|moej|jcg|dwd|npolar|usap|geoslope|arso|dgt|cita|lyon|sct)-/.test(id || "");
}

/** A camera link identifies an existing catalogue entry and carries no media URL. @param {string} search */
export function readSharedCameraId(search) {
  const id = new URLSearchParams(search).get("camera");
  return id && /^[A-Za-z0-9._-]{1,128}$/.test(id) ? id : undefined;
}

/** @param {string} origin @param {string} id */
export function sharedCameraUrl(origin, id) {
  const url = new URL("/", origin);
  url.searchParams.set("camera", id);
  return url.href;
}

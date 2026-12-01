export const SATELLITE_START_DATE = "2000-02-24";
export const SATELLITE_ATTRIBUTION =
  "NASA GIBS · MODIS Terra corrected reflectance";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Allow a full UTC day for the daily satellite product to be published. */
export function latestSatelliteDate(now = Date.now()) {
  return new Date(now - DAY_MS).toISOString().slice(0, 10);
}

export function validSatelliteDate(date: string, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return (
    Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString().slice(0, 10) === date &&
    date >= SATELLITE_START_DATE &&
    date <= latestSatelliteDate(now)
  );
}

export function shiftSatelliteDate(
  date: string,
  days: number,
  now = Date.now(),
) {
  const latest = latestSatelliteDate(now);
  const current = validSatelliteDate(date, now) ? date : latest;
  const shifted = new Date(Date.parse(`${current}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
  return shifted < SATELLITE_START_DATE
    ? SATELLITE_START_DATE
    : shifted > latest
      ? latest
      : shifted;
}

/** Move the start earlier near the end of the archive so playback has seven distinct days. */
export function satellitePlaybackWindow(date: string, now = Date.now()) {
  const latest = latestSatelliteDate(now);
  const lastStart = shiftSatelliteDate(latest, -6, now);
  const day = validSatelliteDate(date, now) ? date : latest;
  const start = day < lastStart ? day : lastStart;
  return { start, end: shiftSatelliteDate(start, 6, now) };
}

/** NASA's GoogleMapsCompatible matrix matches Cesium's WebMercatorTilingScheme. */
export function imageryForDate(date: string) {
  if (!validSatelliteDate(date)) return null;
  return {
    url: `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
    tileWidth: 256,
    tileHeight: 256,
    maximumLevel: 9,
    tilingScheme: "webMercator" as const,
    attribution: SATELLITE_ATTRIBUTION,
  };
}

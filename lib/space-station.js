import {
  degreesLat,
  degreesLong,
  eciToGeodetic,
  gstime,
  json2satrec,
  propagate,
} from "satellite.js";

const maxReportAgeMs = 30_000;
const maxClockSkewMs = 5_000;
const maxElementsAgeMs = 24 * 60 * 60_000;
const elementsRefreshMs = 2 * 60 * 60_000;
const elementsByRequest = new WeakMap();
const pendingElements = new WeakMap();
const requestOptions = { timeoutMs: 3000, attempts: 1, redirect: "error" };

const primary = {
  id: "wheretheissat",
  name: "Where the ISS at?",
  url: "https://wheretheiss.at/",
  address: "https://api.wheretheiss.at/v1/satellites/25544",
};
const orbitSource = {
  id: "celestrak",
  name: "CelesTrak · estimated orbit",
  url: "https://celestrak.org/NORAD/documentation/gp-data-formats.php",
  address:
    "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=JSON",
};
const orbitalFields = [
  "MEAN_MOTION",
  "ECCENTRICITY",
  "INCLINATION",
  "RA_OF_ASC_NODE",
  "ARG_OF_PERICENTER",
  "MEAN_ANOMALY",
  "BSTAR",
  "MEAN_MOTION_DOT",
  "MEAN_MOTION_DDOT",
];

function validPoint(lat, lon) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180
  );
}

async function readTracker(request, now) {
  const data = await request(primary.address, "json", requestOptions);
  const lat = data?.latitude;
  const lon = data?.longitude;
  const reportedAt = data?.timestamp * 1000;
  const age = now() - reportedAt;
  if (!validPoint(lat, lon))
    throw new Error("The ISS tracker returned invalid coordinates.");
  if (
    !Number.isFinite(age) ||
    reportedAt <= 0 ||
    age < -maxClockSkewMs ||
    age > maxReportAgeMs
  )
    throw new Error("The ISS tracker returned an old or invalid timestamp.");
  return {
    lat,
    lon,
    positionAt: reportedAt,
    reportedAt,
    provider: primary,
    data,
    fallbackUsed: false,
  };
}

async function readElements(request, now) {
  const cached = elementsByRequest.get(request);
  if (cached && cached.expiresAt > now()) return cached;
  const pending = pendingElements.get(request);
  if (pending) return pending;
  const current = fetchElements(request, now);
  pendingElements.set(request, current);
  try {
    return await current;
  } finally {
    pendingElements.delete(request);
  }
}

async function fetchElements(request, now) {
  const data = await request(orbitSource.address, "json", requestOptions);
  const elements =
    Array.isArray(data) && data.find((item) => item?.NORAD_CAT_ID === 25544);
  const epoch =
    typeof elements?.EPOCH === "string"
      ? Date.parse(
          elements.EPOCH.endsWith("Z") ? elements.EPOCH : `${elements.EPOCH}Z`,
        )
      : NaN;
  const timestamp = now();
  if (
    !Number.isFinite(epoch) ||
    timestamp - epoch > maxElementsAgeMs ||
    epoch - timestamp > maxClockSkewMs
  )
    throw new Error("CelesTrak returned old or invalid ISS orbital elements.");
  if (
    !orbitalFields.every((name) => Number.isFinite(elements[name])) ||
    elements.MEAN_MOTION <= 0 ||
    elements.ECCENTRICITY < 0 ||
    elements.ECCENTRICITY >= 1
  )
    throw new Error("CelesTrak returned incomplete ISS orbital elements.");
  const entry = {
    record: json2satrec(elements),
    epoch,
    expiresAt: Math.min(
      timestamp + elementsRefreshMs,
      epoch + maxElementsAgeMs,
    ),
  };
  elementsByRequest.set(request, entry);
  return entry;
}

function propagatePosition(record, timestamp) {
  const date = new Date(timestamp);
  const state = propagate(record, date);
  if (!state?.position || !state.velocity)
    throw new Error("The ISS orbit could not be calculated.");
  const point = eciToGeodetic(state.position, gstime(date));
  const lat = degreesLat(point.latitude);
  const lon = degreesLong(point.longitude);
  const velocity =
    Math.hypot(state.velocity.x, state.velocity.y, state.velocity.z) * 3600;
  if (
    !validPoint(lat, lon) ||
    !Number.isFinite(point.height) ||
    point.height < 0 ||
    !Number.isFinite(velocity)
  )
    throw new Error("The ISS orbit returned an invalid position.");
  return { lat, lon, altitude: point.height, velocity };
}

async function estimatePosition(request, now) {
  const { record, epoch } = await readElements(request, now);
  const positionAt = now();
  const { lat, lon, altitude, velocity } = propagatePosition(
    record,
    positionAt,
  );
  return {
    lat,
    lon,
    positionAt,
    reportedAt: epoch,
    provider: orbitSource,
    data: { altitude, velocity },
    fallbackUsed: true,
  };
}

/** Predict the next 45 minutes from the published epoch in one-minute steps. */
export async function predictSpaceStationOrbit({ request, now }) {
  const { record, epoch } = await readElements(request, now);
  const start = now();
  const orbitPath = [];
  for (let minute = 0; minute <= 45; minute++) {
    const time = start + minute * 60_000;
    const { lat, lon } = propagatePosition(record, time);
    orbitPath.push({ lat, lon, time: new Date(time).toISOString() });
  }
  return { orbitPath, epoch, provider: orbitSource };
}

export async function loadSpaceStation({ request, now }) {
  try {
    return await readTracker(request, now);
  } catch {
    return estimatePosition(request, now);
  }
}

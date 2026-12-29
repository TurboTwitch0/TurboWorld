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
const segmentDurationMs = 6 * 60 * 60_000;
const elementsRefreshMs = 2 * 60 * 60_000;
const elementsByRequest = new WeakMap();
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
    "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=CSV",
};
const supplementalSource = {
  id: "celestrak-supgp",
  name: "CelesTrak · supplemental ISS prediction",
  url: "https://celestrak.org/NORAD/documentation/sup-gp-queries.php",
  address:
    "https://celestrak.org/NORAD/elements/supplemental/sup-gp.php?CATNR=25544&FORMAT=CSV",
  dataSource: "ISS-E",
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

function parseElements(csv, source) {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const names = header.split(",");
  const required = ["NORAD_CAT_ID", "EPOCH", ...orbitalFields];
  if (source.dataSource) required.push("DATA_SOURCE");
  if (!required.every((name) => names.includes(name))) return [];

  const records = [];
  for (const line of lines) {
    // These fixed CelesTrak ISS feeds use unquoted fields without commas.
    const values = line.split(",");
    if (values.length !== names.length) continue;
    const elements = Object.fromEntries(names.map((name, index) => [name, values[index]]));
    if (elements.NORAD_CAT_ID !== "25544") continue;
    if (source.dataSource && elements.DATA_SOURCE !== source.dataSource) continue;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/.test(elements.EPOCH)) continue;
    if (!orbitalFields.every((name) => /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(elements[name]))) continue;

    if (!elements.EPOCH.endsWith("Z")) elements.EPOCH += "Z";
    const epoch = Date.parse(elements.EPOCH);
    for (const name of orbitalFields) elements[name] = Number(elements[name]);
    if (!Number.isFinite(epoch) || !orbitalFields.every((name) => Number.isFinite(elements[name]))) continue;
    if (elements.MEAN_MOTION <= 0 || elements.ECCENTRICITY < 0 || elements.ECCENTRICITY >= 1) continue;
    records.push({ epoch, record: json2satrec(elements) });
  }
  return records.sort((left, right) => right.epoch - left.epoch);
}

async function readElements(source, request, now) {
  let state = elementsByRequest.get(request);
  if (!state) {
    state = { entries: new Map(), retryAt: 0, error: null };
    elementsByRequest.set(request, state);
  }
  const cached = state.entries.get(source);
  if (cached && cached.refreshAt > now()) return cached.result;
  // Keep only the last successful download, never a chain of past promises.
  // Propagation checks the epoch of each record again for the requested time.
  const previous = cached?.download;
  const retained = () => {
    if (!previous || now() - previous.receivedAt >= maxElementsAgeMs) return;
    return { records: previous.records, refreshFailed: true };
  };
  if (state.retryAt > now()) {
    const saved = retained();
    if (saved) return saved;
    throw state.error;
  }

  const entry = { refreshAt: Infinity, download: previous };
  entry.result = (async () => {
    try {
      const csv = await request(source.address, "csv", requestOptions);
      const records = parseElements(csv, source);
      if (records.length === 0) return retained() ?? { records, refreshFailed: false };
      entry.download = { records, receivedAt: now() };
      return { records, refreshFailed: false };
    } catch (error) {
      // Both feeds share a host. A transport or HTTP failure pauses both queries.
      state.retryAt = now() + elementsRefreshMs;
      state.error = error;
      const saved = retained();
      if (saved) return saved;
      throw error;
    } finally {
      entry.refreshAt = now() + elementsRefreshMs;
    }
  })();
  state.entries.set(source, entry);
  return entry.result;
}

function freshPrimaryElements(elements, timestamp) {
  return elements.find(({ epoch }) =>
    timestamp - epoch <= maxElementsAgeMs && epoch <= timestamp,
  );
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
  const { records, refreshFailed } = await readElements(orbitSource, request, now);
  const positionAt = now();
  const entry = freshPrimaryElements(records, positionAt);
  if (!entry) throw new Error("CelesTrak returned old or invalid ISS orbital elements.");
  const { record, epoch } = entry;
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
    refreshFailed,
  };
}

function buildTrack(start, selectElements, provider, refreshFailed) {
  const orbitPath = [];
  let epoch;
  for (let minute = 0; minute <= 45; minute++) {
    const time = start + minute * 60_000;
    const entry = selectElements(time);
    if (!entry) throw new Error("CelesTrak supplemental elements do not cover the full ISS prediction.");
    epoch ??= entry.epoch;
    const { lat, lon } = propagatePosition(entry.record, time);
    orbitPath.push({ lat, lon, time: new Date(time).toISOString() });
  }
  return { orbitPath, epoch, provider, refreshFailed, fallbackUsed: provider === supplementalSource };
}

/** Predict the next 45 minutes from published elements in one-minute steps. */
export async function predictSpaceStationOrbit({ request, now }) {
  const elements = await readElements(orbitSource, request, now);
  const start = now();
  const fresh = freshPrimaryElements(elements.records, start);
  if (fresh) return buildTrack(start, () => fresh, orbitSource, elements.refreshFailed);

  const segments = await readElements(supplementalSource, request, now);
  return buildTrack(now(), time => segments.records.find(({ epoch }) =>
    time >= epoch && time - epoch < segmentDurationMs,
  ), supplementalSource, segments.refreshFailed);
}

export async function loadSpaceStation({ request, now }) {
  try {
    return await readTracker(request, now);
  } catch {
    return estimatePosition(request, now);
  }
}

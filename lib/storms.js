import { fetch, EnvHttpProxyAgent } from "undici";

const STATUS_URL = "https://www.nhc.noaa.gov/CurrentStorms.json";
const NOAA_GIS =
  "https://mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather_summary/MapServer";
const ARCHIVE_GIS =
  "https://services6.arcgis.com/sROlVM0rATIYgC6a/arcgis/rest/services/Dataset_Melissa_Hurricane_gdb/FeatureServer";
const ARCHIVE_ITEM =
  "https://www.arcgis.com/home/item.html?id=e79717f1ea7f48ffa0d72ad32947c98a";
const SOURCE = "NOAA National Hurricane Center";
const hasProxy =
  process.env.HTTPS_PROXY ||
  process.env.HTTP_PROXY ||
  process.env.https_proxy ||
  process.env.http_proxy;
const dispatcher = hasProxy ? new EnvHttpProxyAgent() : undefined;
const storage = new Map();
const pending = new Map();
const HOUR = 3_600_000;

async function requestJSON(url) {
  const response = await fetch(url, {
    dispatcher,
    signal: AbortSignal.timeout(7000),
    headers: {
      Accept: "application/geo+json,application/json",
      "User-Agent": "TurboWorld/1.0 (public weather context)",
    },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Weather provider returned HTTP ${response.status}`);
  }
  const text = await response.text();
  if (text.length > 3_000_000)
    throw new Error("Weather data exceeds the supported size");
  return JSON.parse(text);
}

function sourceTime(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
function point(value) {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    Number.isFinite(value[0]) &&
    Math.abs(value[0]) <= 180 &&
    Number.isFinite(value[1]) &&
    Math.abs(value[1]) <= 90
  );
}
function safeName(value) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f<>]/g, "").slice(0, 80)
    : "";
}
function boundedGeometry(geometry) {
  const levels = {
    Point: 0,
    LineString: 1,
    MultiLineString: 2,
    Polygon: 2,
    MultiPolygon: 3,
  };
  if (!geometry || !Object.hasOwn(levels, geometry.type)) return null;
  let count = 0;
  function valid(value, depth) {
    if (depth === 0) return point(value) && ++count <= 30_000;
    return (
      Array.isArray(value) &&
      value.length > 0 &&
      value.length <= 10_000 &&
      value.every((part) => valid(part, depth - 1))
    );
  }
  return valid(geometry.coordinates, levels[geometry.type]) ? geometry : null;
}
function feature(geometry, properties) {
  const valid = boundedGeometry(geometry);
  return valid ? { type: "Feature", geometry: valid, properties } : null;
}
function featureBounds(features) {
  let west = 180,
    south = 90,
    east = -180,
    north = -90;
  function visit(coordinates) {
    if (point(coordinates)) {
      west = Math.min(west, coordinates[0]);
      south = Math.min(south, coordinates[1]);
      east = Math.max(east, coordinates[0]);
      north = Math.max(north, coordinates[1]);
    } else if (Array.isArray(coordinates)) coordinates.forEach(visit);
  }
  features.forEach((item) => visit(item.geometry.coordinates));
  return west <= east ? [west, south, east, north] : null;
}
function collection(payload) {
  if (
    payload?.type !== "FeatureCollection" ||
    !Array.isArray(payload.features) ||
    payload.features.length > 2048 ||
    payload.exceededTransferLimit
  ) {
    throw new Error("Weather geometry is unreadable");
  }
  return payload.features;
}
function query(base, layer, where = "1=1") {
  const params = new URLSearchParams({
    where,
    outFields: "*",
    outSR: "4326",
    geometryPrecision: "4",
    resultRecordCount: "2048",
    f: "geojson",
  });
  return `${base}/${layer}/query?${params}`;
}

/** Current NHC positions remain usable only while their advisory is current. */
export function normalizeActiveStorms(payload, timestamp = Date.now()) {
  if (
    !Array.isArray(payload?.activeStorms) ||
    payload.activeStorms.length > 32
  ) {
    throw new Error("Active weather advisory response is unreadable");
  }
  return payload.activeStorms
    .map((raw) => {
      const advisoryAt = sourceTime(raw.forecastAdvisory?.issuance);
      const observedAt = sourceTime(raw.lastUpdate);
      const center = [raw.longitudeNumeric, raw.latitudeNumeric];
      if (
        !/^(al|ep|cp)\d{6}$/i.test(raw.id || "") ||
        !point(center) ||
        !advisoryAt ||
        !observedAt ||
        !safeName(raw.name)
      ) {
        throw new Error("Active weather advisory is incomplete");
      }
      const age = timestamp - Date.parse(advisoryAt);
      if (age > 12 * HOUR || age < -90 * 60_000) return null;
      return {
        id: raw.id.toLowerCase(),
        name: safeName(raw.name),
        basin: raw.id.slice(0, 2).toUpperCase(),
        classification: safeName(raw.classification),
        advisoryAt,
        observedAt,
        advisoryNumber: String(raw.forecastAdvisory.advNum)
          .replace(/^0+(?=\d)/, "")
          .toUpperCase(),
        center,
        windKnots: Number.isFinite(raw.intensity) ? raw.intensity : null,
        archived: false,
        geometryAvailable: false,
      };
    })
    .filter(Boolean);
}

function normalizedCurrentGeometry(payload, role, storms) {
  return collection(payload)
    .map((raw) => {
      const properties = raw.properties || {};
      const match = String(properties.idp_source || "").match(
        /^((?:al|ep|cp)\d{6})-(\d{1,3}[a-z]?)_5day_(?:pts|lin|pgn)$/i,
      );
      if (!match) return null;
      const advisoryNumber = match[2].replace(/^0+(?=\d)/, "").toUpperCase();
      if (
        String(properties.advisnum)
          .replace(/^0+(?=\d)/, "")
          .toUpperCase() !== advisoryNumber
      )
        return null;
      const storm = storms.find(
        (item) =>
          item.id === match[1].toLowerCase() &&
          item.advisoryNumber === advisoryNumber,
      );
      if (!storm) return null;
      const tau = Number(properties.tau);
      const time =
        role === "forecast" && Number.isFinite(tau) && tau >= 0 && tau <= 168
          ? new Date(Date.parse(storm.advisoryAt) + tau * HOUR).toISOString()
          : storm.advisoryAt;
      return feature(raw.geometry, {
        stormId: storm.id,
        name: storm.name,
        role,
        time,
        advisoryAt: storm.advisoryAt,
        archived: false,
        advisoryNumber,
        windKnots: Number.isFinite(properties.maxwind)
          ? properties.maxwind
          : null,
      });
    })
    .filter(Boolean);
}

async function active(request, timestamp) {
  const raw = await request(STATUS_URL);
  const storms = normalizeActiveStorms(raw, timestamp);
  if (raw.activeStorms.length && !storms.length)
    throw new Error("NHC advisories are older than the current source window");
  const features = storms.map((storm) =>
    feature(
      { type: "Point", coordinates: storm.center },
      {
        stormId: storm.id,
        name: storm.name,
        role: "center",
        time: storm.observedAt,
        advisoryAt: storm.advisoryAt,
        archived: false,
        windKnots: storm.windKnots,
      },
    ),
  );
  if (storms.length) {
    const specifications = [
      { layer: 5, role: "forecast" },
      { layer: 6, role: "forecast" },
      { layer: 7, role: "cone" },
    ];
    const results = await Promise.allSettled(
      specifications.map(async (spec) =>
        normalizedCurrentGeometry(
          await request(query(NOAA_GIS, spec.layer)),
          spec.role,
          storms,
        ),
      ),
    );
    for (const result of results)
      if (result.status === "fulfilled") features.push(...result.value);
  }
  for (const storm of storms) {
    const own = features.filter((item) => item.properties.stormId === storm.id);
    storm.geometryAvailable = own.some(
      (item) => item.properties.role === "cone",
    );
    storm.bounds = featureBounds(own);
  }
  return {
    status: "live",
    archived: false,
    source: SOURCE,
    sourceUrl: "https://www.nhc.noaa.gov/",
    updatedAt: new Date(timestamp).toISOString(),
    observedAt: storms.length
      ? storms
          .map((storm) => storm.observedAt)
          .sort()
          .at(-1)
      : null,
    coverage: "Atlantic and eastern/central North Pacific",
    note: storms.length
      ? "Forecast cones describe possible center tracks. Storm effects can extend beyond the cone."
      : "No current NHC tropical cyclone advisories in this coverage area.",
    storms,
    geojson: { type: "FeatureCollection", features },
  };
}

function archiveAdvisoryTime(value) {
  const match =
    /^(\d{1,2})(\d{2}) (AM|PM) EDT \w{3} (\w{3}) (\d{1,2}) (\d{4})$/.exec(
      String(value),
    );
  if (!match) throw new Error("Archived advisory time is unreadable");
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const month = months.indexOf(match[4]);
  const hour = (Number(match[1]) % 12) + (match[3] === "PM" ? 12 : 0) + 4;
  if (month < 0) throw new Error("Archived advisory month is unreadable");
  return new Date(
    Date.UTC(Number(match[6]), month, Number(match[5]), hour, Number(match[2])),
  ).toISOString();
}
function archiveObservedTime(value) {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})$/.exec(String(value));
  if (!match) return null;
  return new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
    ),
  ).toISOString();
}
function archiveForecastTime(value, advisoryAt) {
  const match = /^(\d{2})\/(\d{2})(\d{2})$/.exec(String(value));
  if (!match) return null;
  const reference = new Date(advisoryAt);
  const candidates = [-1, 0, 1].map((offset) =>
    Date.UTC(
      reference.getUTCFullYear(),
      reference.getUTCMonth() + offset,
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
    ),
  );
  const closest = candidates.sort(
    (a, b) =>
      Math.abs(a - reference.getTime()) - Math.abs(b - reference.getTime()),
  )[0];
  return new Date(closest).toISOString();
}

async function archived(request, timestamp) {
  const [conePayload, observedPayload, forecastPayload] = await Promise.all(
    [6, 7, 8].map((layer) => request(query(ARCHIVE_GIS, layer))),
  );
  const coneFeatures = collection(conePayload);
  const observed = collection(observedPayload);
  const forecast = collection(forecastPayload);
  const initial = forecast.find((item) => Number(item.properties?.TAU) === 0);
  if (!initial || !point(initial.geometry?.coordinates))
    throw new Error("Archived forecast position is missing");
  const advisoryAt = archiveAdvisoryTime(initial.properties.ADVDATE);
  const observedAt = archiveForecastTime(
    initial.properties.VALIDTIME,
    advisoryAt,
  );
  const common = {
    stormId: "al132025",
    name: "Melissa",
    advisoryAt,
    archived: true,
    advisoryNumber: "36A",
  };
  const features = [];
  for (const raw of coneFeatures) {
    if (
      String(raw.properties?.ADVISNUM).toUpperCase() !== common.advisoryNumber
    )
      continue;
    const normalized = feature(raw.geometry, {
      ...common,
      role: "cone",
      time: advisoryAt,
    });
    if (normalized) features.push(normalized);
  }
  const orderedObserved = observed
    .map((raw) => ({ raw, time: archiveObservedTime(raw.properties?.DTG) }))
    .filter((item) => item.time && point(item.raw.geometry?.coordinates))
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  for (const { raw, time } of orderedObserved) {
    features.push(
      feature(raw.geometry, {
        ...common,
        role: "track",
        time,
        windKnots: raw.properties.INTENSITY,
      }),
    );
  }
  if (orderedObserved.length >= 2) {
    features.push(
      feature(
        {
          type: "LineString",
          coordinates: orderedObserved.map(
            (item) => item.raw.geometry.coordinates,
          ),
        },
        { ...common, role: "track", time: orderedObserved.at(-1).time },
      ),
    );
  }
  const orderedForecast = forecast
    .filter((raw) => point(raw.geometry?.coordinates))
    .sort((a, b) => Number(a.properties.TAU) - Number(b.properties.TAU));
  for (const raw of orderedForecast) {
    features.push(
      feature(raw.geometry, {
        ...common,
        role: "forecast",
        time: archiveForecastTime(raw.properties.VALIDTIME, advisoryAt),
        windKnots: raw.properties.MAXWIND,
      }),
    );
  }
  if (orderedForecast.length >= 2) {
    features.push(
      feature(
        {
          type: "LineString",
          coordinates: orderedForecast.map((raw) => raw.geometry.coordinates),
        },
        { ...common, role: "forecast", time: advisoryAt },
      ),
    );
  }
  const center = initial.geometry.coordinates;
  features.push(
    feature(
      { type: "Point", coordinates: center },
      { ...common, role: "center", time: observedAt },
    ),
  );
  if (!features.some((item) => item?.properties.role === "cone"))
    throw new Error("Archived forecast cone is missing");
  return {
    status: "available",
    archived: true,
    source: "NOAA NHC · IDB Hurricane Melissa GIS Data © 2025",
    sourceUrl: ARCHIVE_ITEM,
    updatedAt: new Date(timestamp).toISOString(),
    observedAt,
    coverage: "Archived Atlantic hurricane advisory",
    note: "Archived Melissa advisory 36A issued 30 October 2025. Compiled from NOAA NHC and open data sources by IDB for disaster assessment.",
    storms: [
      {
        id: "al132025",
        name: "Melissa",
        basin: "AL",
        classification: "Hurricane",
        advisoryAt,
        observedAt,
        advisoryNumber: "36A",
        archived: true,
        center,
        bounds: featureBounds(features),
        geometryAvailable: true,
        windKnots: Number(initial.properties.MAXWIND),
      },
    ],
    geojson: { type: "FeatureCollection", features: features.filter(Boolean) },
  };
}

/** Only the two supported modes choose a fixed official or attributed source. */
export async function loadStorms(
  mode = "active",
  { request = requestJSON, now = Date.now, cache = storage } = {},
) {
  if (!["active", "archive"].includes(mode))
    throw new RangeError("Storm mode must be active or archive");
  const timestamp = now();
  const cached = cache.get(mode);
  if (cached && cached.expires > timestamp) return cached.value;
  if (cache === storage && pending.has(mode)) return pending.get(mode);
  const operation = (
    mode === "archive"
      ? archived(request, timestamp)
      : active(request, timestamp)
  )
    .then((value) => {
      cache.set(mode, {
        value,
        expires: timestamp + (mode === "archive" ? HOUR : 300_000),
      });
      return value;
    })
    .finally(() => {
      if (cache === storage) pending.delete(mode);
    });
  if (cache === storage) pending.set(mode, operation);
  return operation;
}

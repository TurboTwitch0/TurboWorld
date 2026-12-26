/**
 * Display-only aircraft motion derived from actual source reports.
 * Tracks contain observed samples only. Derived positions must never be saved
 * as observation history, written back into a feed, or described as measured.
 */
const EARTH_RADIUS_KM = 6371.0088;
const DEG = Math.PI / 180;
const FUTURE_TOLERANCE_MS = 5000;
const DEFAULT_HORIZON_MS = 15000;
// A permissive sanity bound above the recorded speeds of crewed aircraft.
const MAX_SPEED_KNOTS = 5000;

/** @typedef {{lon:number,lat:number,heading:number|null,course:number|null,speedKnots:number|null,sourceTimeMs:number|null,receivedAtMs:number}} MotionSample */
/** @typedef {{id:string,previous:MotionSample|null,current:MotionSample}} MotionTrack */
/** @typedef {{lon:number,lat:number,heading:number|null,mode:'observed'|'interpolated'|'estimated'|'stale',ageMs:number|null}} AircraftPosition */

function validPoint(lon, lat) {
  return (
    typeof lon === "number" &&
    Number.isFinite(lon) &&
    lon >= -180 &&
    lon <= 180 &&
    typeof lat === "number" &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90
  );
}
function validNow(nowMs) {
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs))
    throw new TypeError("Motion sampling time must be a finite timestamp.");
}
function wrapLongitude(lon) {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}
function wrapHeading(heading) {
  return ((heading % 360) + 360) % 360;
}
function angleDelta(from, to) {
  return ((((to - from + 180) % 360) + 360) % 360) - 180;
}
function sourceTime(value, nowMs) {
  const ms =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Date.parse(value)
        : NaN;
  return Number.isFinite(ms) &&
    !Number.isNaN(new Date(ms).getTime()) &&
    ms <= nowMs + FUTURE_TOLERANCE_MS
    ? ms
    : null;
}
export function reportBearing(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 360
    ? value % 360
    : null;
}
function speed(value) {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_SPEED_KNOTS
    ? value
    : null;
}

// A true nose heading can differ from the ground track in a crosswind.
// Legacy reports without an explicit track or heading source stored the
// ground track as "heading". Never use a known true heading as a course.
function course(details) {
  return reportBearing(Object.hasOwn(details ?? {}, "track") || details?.headingSource === "true"
    ? details?.track : details?.heading);
}

export function supportsEstimate(details) {
  return Boolean(speed(details?.speed)) && course(details) !== null;
}

/**
 * Keep only aircraft present in the current input. Invalid or out-of-order
 * reports cannot replace an existing valid sample. Duplicate timestamps retain
 * their first accepted position and velocity; input objects are never mutated.
 * @param {Map<string,MotionTrack>|null|undefined} previousMap
 * @param {Array<{id:string,lon:number,lat:number,time?:string|number,details?:Record<string,unknown>}>} items
 * @param {number} [nowMs]
 * @returns {Map<string,MotionTrack>}
 */
export function createMotionTracks(previousMap, items, nowMs = Date.now()) {
  validNow(nowMs);
  const priorTracks = previousMap instanceof Map ? previousMap : new Map();
  const next = new Map();
  for (const item of items || []) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) continue;
    const prior = next.get(item.id) || priorTracks.get(item.id);
    if (!validPoint(item.lon, item.lat)) {
      if (prior) next.set(item.id, prior);
      continue;
    }
    const stamp = sourceTime(item.time, nowMs);
    if (
      prior?.current.sourceTimeMs !== null &&
      prior?.current.sourceTimeMs !== undefined &&
      (stamp === null || stamp <= prior.current.sourceTimeMs)
    ) {
      next.set(item.id, prior);
      continue;
    }
    const current = Object.freeze({
      lon: item.lon,
      lat: item.lat,
      heading: reportBearing(item.details?.heading) ?? reportBearing(item.details?.track),
      course: course(item.details),
      speedKnots: speed(item.details?.speed),
      sourceTimeMs: stamp,
      receivedAtMs: nowMs,
    });
    const previous =
      prior && prior.current.sourceTimeMs !== null && stamp !== null
        ? prior.current
        : null;
    next.set(item.id, Object.freeze({ id: item.id, previous, current }));
  }
  return next;
}

function destination(sample, durationMs) {
  if (
    !durationMs ||
    sample.speedKnots === null ||
    sample.speedKnots === 0 ||
    sample.course === null
  )
    return { lon: sample.lon, lat: sample.lat };
  const distanceKm = sample.speedKnots * (durationMs / 3600000) * 1.852;
  const delta = distanceKm / EARTH_RADIUS_KM;
  const phi = sample.lat * DEG,
    lambda = sample.lon * DEG,
    bearing = sample.course * DEG;
  const sinPhi = Math.sin(phi),
    cosPhi = Math.cos(phi),
    sinDelta = Math.sin(delta),
    cosDelta = Math.cos(delta);
  const phi2 = Math.asin(
    Math.max(
      -1,
      Math.min(1, sinPhi * cosDelta + cosPhi * sinDelta * Math.cos(bearing)),
    ),
  );
  const lambda2 =
    lambda +
    Math.atan2(
      Math.sin(bearing) * sinDelta * cosPhi,
      cosDelta - sinPhi * Math.sin(phi2),
    );
  return {
    lon: wrapLongitude(lambda2 / DEG),
    lat: Math.max(-90, Math.min(90, phi2 / DEG)),
  };
}
function boundedOption(value, fallback, upper) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.min(value, upper)
    : fallback;
}

/**
 * Sample a display position. ageMs is the age of the latest accepted source
 * timestamp, not the age of this rendered frame; null means source time unknown.
 * Interpolation is labelled separately from observed positions. Extrapolation
 * uses the source's groundspeed in knots and initial track, only until the
 * source-age horizon (never receipt time). Old reports freeze at that bound.
 * A custom horizon may shorten but cannot extend the 15-second safety bound.
 * Missing time, speed or heading never causes dead reckoning.
 * @param {MotionTrack} track
 * @param {number} [nowMs]
 * @param {{maxEstimateMs?:number,interpolationDelayMs?:number,policy?:"held"|"reported"|"moving"}} [options]
 * @returns {AircraftPosition}
 */
export function sampleAircraft(track, nowMs = Date.now(), options = {}) {
  validNow(nowMs);
  if (!track?.current || !validPoint(track.current.lon, track.current.lat))
    throw new TypeError("An observed aircraft track is required.");
  const current = track.current;
  const horizonMs = boundedOption(
    options.maxEstimateMs,
    DEFAULT_HORIZON_MS,
    DEFAULT_HORIZON_MS,
  );
  const delayMs = boundedOption(options.interpolationDelayMs, 1500, 60000);
  const ageMs =
    current.sourceTimeMs === null
      ? null
      : Math.max(0, nowMs - current.sourceTimeMs);
  const base = {
    lon: current.lon,
    lat: current.lat,
    heading: current.heading,
    ageMs,
  };
  // A known outage and a paused feed show the last measured point. With
  // reduced motion, reports still age and refresh without extrapolation.
  if (options.policy === "held") return { ...base, mode: "stale" };
  if (ageMs === null) return { ...base, mode: "observed" };
  const stale = ageMs >= horizonMs && ageMs > 0;
  if (options.policy === "reported") return { ...base, mode: stale ? "stale" : "observed" };
  const canEstimate =
    current.speedKnots !== null &&
    current.speedKnots > 0 &&
    current.course !== null;
  // Freeze the same delayed display clock used immediately before expiry.
  // Jumping straight to destination(current, horizonMs) ignored the delay and
  // moved a 360-knot aircraft another 278 metres as its report became stale.
  const displayTime = stale ? current.sourceTimeMs + horizonMs : nowMs;
  const targetTime = displayTime - delayMs;
  const previous = track.previous;
  if (
    previous?.sourceTimeMs !== null &&
    previous?.sourceTimeMs !== undefined &&
    current.sourceTimeMs !== null &&
    previous.sourceTimeMs < current.sourceTimeMs &&
    targetTime < current.sourceTimeMs
  ) {
    const fraction = Math.max(
      0,
      Math.min(
        1,
        (targetTime - previous.sourceTimeMs) /
          (current.sourceTimeMs - previous.sourceTimeMs),
      ),
    );
    const interpolatedHeading =
      previous.heading === null
        ? current.heading
        : current.heading === null
          ? previous.heading
          : wrapHeading(
              previous.heading +
                angleDelta(previous.heading, current.heading) * fraction,
            );
    return {
      lon: wrapLongitude(
        previous.lon + angleDelta(previous.lon, current.lon) * fraction,
      ),
      lat: previous.lat + (current.lat - previous.lat) * fraction,
      heading: interpolatedHeading,
      mode: stale
        ? "stale"
        : fraction > 0 && fraction < 1
          ? "interpolated"
          : "observed",
      ageMs,
    };
  }
  if (targetTime > current.sourceTimeMs && canEstimate) {
    const estimateMs = Math.min(
      horizonMs,
      Math.max(0, targetTime - current.sourceTimeMs),
    );
    return {
      ...base,
      ...destination(current, estimateMs),
      mode: stale ? "stale" : estimateMs > 0 ? "estimated" : "observed",
    };
  }
  return { ...base, mode: stale ? "stale" : "observed" };
}

export const satelliteFreshnessMs = 30_000;
export const orbitFreshnessMs = 180_000;
export const orbitEntityId = "turboworld-iss";
const allowedClockSkewMs = 5_000;

/** @typedef {{lat: number, lon: number, time: string}} OrbitPoint */
/** @typedef {{path: OrbitPoint[], start: number, epoch: number, sourceUrl?: string}} OrbitReport */

const validCoordinates = ({ lat, lon }) =>
  Number.isFinite(lat) &&
  Math.abs(lat) <= 90 &&
  Number.isFinite(lon) &&
  Math.abs(lon) <= 180;

/** @param {import('./types').Observation | undefined} point */
export function satellitePositionTime(point) {
  const time = point?.time;
  return typeof time === "number"
    ? new Date(time).getTime()
    : Date.parse(time ?? "");
}

/** @param {import('./types').FeedResult} feed */
export function readSatellitePosition(feed) {
  if (feed.status !== "live" || feed.stale) return undefined;
  return feed.items.find((item) => {
    const timestamp = satellitePositionTime(item);
    return (
      item?.kind === "iss" &&
      item.id === "iss-25544" &&
      validCoordinates(item) &&
      Number.isFinite(timestamp) &&
      timestamp > 0
    );
  });
}

/** @param {import('./types').FeedResult} feed @returns {OrbitReport | undefined} */
export function readSatelliteOrbit(feed) {
  if (feed.status !== "live" || feed.stale) return undefined;
  const item = feed.items.find(
    (candidate) =>
      candidate?.kind === "issOrbit" && candidate.id === "iss-orbit-25544",
  );
  const details = item?.details;
  if (details?.modelBased !== true || typeof details.elementsEpoch !== "string")
    return undefined;
  const epoch = Date.parse(details.elementsEpoch);
  const path = details.orbitPath;
  if (
    !Number.isFinite(epoch) ||
    !Array.isArray(path) ||
    path.length < 2 ||
    path.length > 91
  )
    return undefined;
  let previous = 0;
  for (const point of path) {
    if (!point || !validCoordinates(point) || typeof point.time !== "string")
      return undefined;
    const time = Date.parse(point.time);
    if (!Number.isFinite(time) || time <= previous) return undefined;
    previous = time;
  }
  const start = Date.parse(path[0].time);
  if (epoch > start || previous - start > 45 * 60_000) return undefined;
  return { path, start, epoch, sourceUrl: feed.sourceUrl };
}

/** @param {OrbitReport | undefined} orbit @param {number} now */
export function satelliteOrbitIsFresh(orbit, now) {
  if (!orbit) return false;
  const age = now - orbit.start;
  return age >= -allowedClockSkewMs && age <= orbitFreshnessMs;
}

/** @param {import('./types').Observation | undefined} point @param {boolean} failed @param {number} now */
export function satellitePositionState(point, failed, now) {
  if (!point) return failed ? "unavailable" : "loading";
  const age = now - satellitePositionTime(point);
  if (
    failed ||
    !Number.isFinite(age) ||
    age < -allowedClockSkewMs ||
    age > satelliteFreshnessMs
  )
    return "held";
  return point.details?.modelBased === true ? "estimate" : "current";
}

/** @param {import('./types').Observation | undefined} previous @param {import('./types').Observation} next */
export function acceptsSatellitePosition(previous, next) {
  if (
    !previous ||
    (previous.details?.modelBased === true) !==
      (next.details?.modelBased === true)
  )
    return true;
  return satellitePositionTime(next) > satellitePositionTime(previous);
}

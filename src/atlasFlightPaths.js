import { observedFlightSegments } from "./observedFlightTrail.js";

/** @typedef {import('./types').Observation} Observation */
/** @typedef {[number, number]} Coordinate */
/** @typedef {{path: Coordinate[], selected: boolean}} AtlasFlightPath */

/** Split only the drawing geometry at the date line. Report records stay intact.
 * @param {Observation[]} segment
 * @returns {Coordinate[][]}
 */
function drawingPaths(segment) {
  const [first, ...rest] = segment;
  /** @type {Coordinate[]} */
  let path = [[first.lon, first.lat]];
  const paths = [path];
  for (const { lon, lat } of rest) {
    const [previousLon, previousLat] = path[path.length - 1];
    const delta = lon - previousLon;
    if (Math.abs(delta) > 180) {
      const edge = previousLon > 0 ? 180 : -180;
      const wrappedDelta = delta + 2 * edge;
      const latitude = wrappedDelta
        ? previousLat +
          ((edge - previousLon) / wrappedDelta) * (lat - previousLat)
        : previousLat;
      path.push([edge, latitude]);
      path = [[-edge, latitude]];
      paths.push(path);
    }
    path.push([lon, lat]);
  }
  return paths;
}

/** Build short continuous paths only from genuine reports for visible aircraft.
 * The selected aircraft is independent of the opt-in regional layer.
 * @param {Observation[]} reports
 * @param {ReadonlySet<string>} visibleIds
 * @param {string | undefined} selectedId
 * @param {number} now
 * @returns {AtlasFlightPath[]}
 */
export function atlasFlightPaths(
  reports,
  visibleIds,
  selectedId,
  now = Date.now(),
) {
  /** @type {Map<string, Observation[]>} */
  const groups = new Map();
  for (const report of reports) {
    if (
      report.kind !== "flights" ||
      (report.id !== selectedId && !visibleIds.has(report.id))
    )
      continue;
    const group = groups.get(report.id);
    if (group) group.push(report);
    else groups.set(report.id, [report]);
  }
  const paths = [];
  for (const [id, group] of groups) {
    for (const segment of observedFlightSegments(group, id, now)) {
      for (const path of drawingPaths(segment))
        paths.push({ path, selected: id === selectedId });
    }
  }
  return paths;
}

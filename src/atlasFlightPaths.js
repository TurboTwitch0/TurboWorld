import { greatCircleArc, splitAtDateline } from "./greatCircle.js";
import { observedFlightSegments } from "./observedFlightTrail.js";

/** @typedef {import('./types').Observation} Observation */
/** @typedef {[number, number]} Coordinate */
/** @typedef {{path: Coordinate[], selected: boolean}} AtlasFlightPath */

/** @param {Observation[]} segment */
function drawingPaths(segment) {
  /** @type {Coordinate[]} */
  const points = [[segment[0].lon, segment[0].lat]];
  for (let i = 1; i < segment.length; i++) {
    const last = points[points.length - 1];
    /** @type {Coordinate} */
    const next = [segment[i].lon, segment[i].lat];
    // Most reports are a few km apart. Only longer gaps need subdivision.
    if (Math.abs(last[0] - next[0]) + Math.abs(last[1] - next[1]) > 0.26)
      points.push(...greatCircleArc(last, next).slice(1));
    else points.push(next);
  }
  return splitAtDateline(points);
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

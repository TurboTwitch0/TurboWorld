import { greatCircleArc, splitAtDateline } from "./greatCircle.js";
import { observedFlightSegments } from "./observedFlightTrail.js";
import { satelliteFreshnessMs, satellitePositionTime } from "./satellitePosition.js";
import { haversineKm } from "./workspace.js";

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

/** Join adjacent time-stamped ground positions only. A gap in reception,
 * an estimate or an impossible jump breaks the line. Never draw the
 * predicted orbit on top of an archived observation.
 * @param {Observation[]} reports
 * @returns {AtlasFlightPath[]}
 */
export function stationHistoryPaths(reports) {
  const paths = [];
  let segment = [];
  const finish = () => {
    if (segment.length > 1)
      for (const path of drawingPaths(segment)) paths.push({ path, selected:true });
    segment = [];
  };
  for (const row of reports) {
    const time = satellitePositionTime(row);
    if (row.kind !== "iss" || row.id !== "iss-25544" || row.details?.modelBased || row.details?.imported ||
        (row.positionStatus && row.positionStatus !== "observed") || !Number.isFinite(time)) {
      finish();
      continue;
    }
    const previous = segment.at(-1);
    if (previous) {
      const elapsed = time - satellitePositionTime(previous);
      // The station travels about 7.7 km/s. Allow for timestamp rounding.
      if (elapsed <= 0 || elapsed > satelliteFreshnessMs ||
          haversineKm(row.lat, row.lon, previous.lat, previous.lon) > 9 * elapsed / 1000)
        finish();
    }
    segment.push(row);
  }
  finish();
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

const REPORT_WINDOW_MS = 10 * 60_000;
const MAX_REPORT_GAP_MS = 60_000;
const MAX_REPORTS = 120;

/** @typedef {import('./types').Observation & {positionStatus?: string}} FlightReport */
/** @typedef {{time: number, altitude: number | null, speed: number | null}} ChartSample */

/** @param {unknown} value */
export function sourceReportTime(value) {
  const time =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)
        ? Date.parse(value)
        : NaN;
  return Number.isFinite(time) && time > 0 && time < 8.64e15 ? time : null;
}

/** @param {FlightReport} report */
function callsign(report) {
  return String(report.details?.callsign || report.title || "")
    .trim()
    .toUpperCase();
}

/**
 * Keep source reports for one aircraft and callsign. A phone's local download
 * time or an estimated map position must never become a telemetry sample.
 * @param {FlightReport} aircraft
 * @param {readonly FlightReport[]} history
 * @param {number} [now]
 * @returns {ChartSample[]}
 */
export function reportedFlightHistory(aircraft, history, now = Date.now()) {
  const reports = new Map();
  const selectedCallsign = callsign(aircraft);
  const sourceTime = sourceReportTime(aircraft.time);
  for (const row of [...history, aircraft]) {
    if (
      row.id !== aircraft.id ||
      row.kind !== "flights" ||
      callsign(row) !== selectedCallsign
    )
      continue;
    if (row.positionStatus && row.positionStatus !== "observed") continue;
    const time = sourceReportTime(row.time);
    if (
      time === null ||
      time > now + 5_000 ||
      (sourceTime !== null && time > sourceTime)
    )
      continue;
    const altitude = row.details?.altitude;
    const speed = row.details?.speed;
    reports.set(time, {
      time,
      altitude:
        typeof altitude === "number" && Number.isFinite(altitude)
          ? altitude
          : null,
      speed:
        typeof speed === "number" && Number.isFinite(speed) && speed >= 0
          ? speed
          : null,
    });
  }
  const ordered = [...reports.values()].sort((a, b) => a.time - b.time);
  const latest = ordered.at(-1);
  return latest
    ? ordered
        .filter(({ time }) => time >= latest.time - REPORT_WINDOW_MS)
        .slice(-MAX_REPORTS)
    : [];
}

/**
 * Connect only consecutive measurements. Missing values and a minute without
 * source reports produce visible gaps in the chart.
 * @param {readonly ChartSample[]} samples
 * @param {"altitude" | "speed"} field
 */
export function trendSegments(samples, field) {
  /** @type {{time: number, value: number}[][]} */
  const segments = [];
  for (const sample of samples) {
    const value = sample[field];
    if (value === null) {
      if (segments.at(-1)?.length) segments.push([]);
      continue;
    }
    const point = { time: sample.time, value };
    const segment = segments.at(-1);
    const previous = segment?.at(-1);
    if (
      !segment ||
      (previous && sample.time - previous.time > MAX_REPORT_GAP_MS)
    ) {
      segments.push([point]);
    } else {
      segment.push(point);
    }
  }
  return segments.filter((segment) => segment.length);
}

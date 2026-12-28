import { sourceReportTime } from "./flightReportHistory.js";

/** Never submit a registration or a display title as an observed callsign.
 * @param {import("./types").Observation} report
 */
export function aircraftCallsign(report) {
  const text = report?.details?.callsign;
  if (report?.kind !== "flights" || !report.id || report.details?.imported ||
      report.details?.modelBased || typeof text !== "string" || !/^[a-z0-9]{2,8}$/i.test(text.trim())) return;
  return text.trim().toUpperCase();
}

/** An open lookup can age while the user studies the map. Apply the same
 * one-minute position limit as the provider adapter, including at click time.
 * @param {import("./types").Observation & {positionStatus?:string}} row
 * @param {string} code
 */
export function currentLookupReport(row, code, now = Date.now()) {
  const time = sourceReportTime(row?.time);
  return !!time && now - time <= 60_000 && time <= now + 5_000 &&
    !!code && aircraftCallsign(row) === code &&
    (!row.positionStatus || row.positionStatus === "observed") &&
    Number.isFinite(row.lat) && Math.abs(row.lat) <= 90 &&
    Number.isFinite(row.lon) && Math.abs(row.lon) <= 180;
}

/** Callsigns can be shared or reassigned. A search from a held position is
 * for that transponder only, with no change if the identity is uncertain.
 * @param {import("./types").Observation} held
 * @param {import("./types").Observation[]} candidates
 */
export function newerAircraftReport(held, candidates, now = Date.now()) {
  const before = sourceReportTime(held.time);
  const code = aircraftCallsign(held);
  if (!before || !code) return;
  const registration = String(held.details?.registration || "").trim().toUpperCase();
  return candidates.find(row => {
    if (row.id !== held.id || !currentLookupReport(row, code, now) ||
        (sourceReportTime(row.time) ?? 0) <= before) return false;
    const next = String(row.details?.registration || "").trim().toUpperCase();
    return !registration || !next || registration === next;
  });
}

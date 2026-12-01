import assert from "node:assert/strict";
import test from "node:test";
import {
  reportedFlightHistory,
  sourceReportTime,
  trendSegments,
} from "../src/flightReportHistory.js";

const now = Date.parse("2026-12-01T04:20:00Z");
function flight(secondsAgo, altitude, speed, overrides = {}) {
  return {
    id: "abc123",
    kind: "flights",
    title: "TWP123",
    lat: 51.5,
    lon: -0.12,
    description: "",
    source: "Test source",
    time: new Date(now - 1000 * secondsAgo).toISOString(),
    details: { callsign: "TWP123", altitude, speed },
    ...overrides,
  };
}

test("report history rejects estimates, alien flights and old or later reports", () => {
  const aircraft = flight(4, 1000, 280);
  const history = [
    flight(10, 3000, 300),
    flight(1, 9999, 999),
    flight(20, 9999, 999, { positionStatus: "estimated" }),
    flight(12, 9999, 999, { id: "def456" }),
    flight(700, 9999, 999),
    flight(50, 9999, 999, {
      details: { callsign: "TWP999", altitude: 9999, speed: 999 },
    }),
    flight(32, 7000, 330, { time: undefined, observedAt: now - 32_000 }),
    flight(30, 5000, 320),
    flight(4, 9999, 999),
  ];
  assert.deepEqual(reportedFlightHistory(aircraft, history, now), [
    { time: now - 30_000, altitude: 5000, speed: 320 },
    { time: now - 10_000, altitude: 3000, speed: 300 },
    { time: now - 4000, altitude: 1000, speed: 280 },
  ]);
  assert.equal(sourceReportTime("123"), null);
  assert.equal(sourceReportTime("2026-12-01T04:20:00Z"), now);
  assert.equal(sourceReportTime(Infinity), null);
});

test("trend gaps preserve elapsed time and never turn ground or unknown into altitude zero", () => {
  const aircraft = flight(1, 3000, 280);
  const history = [
    flight(110, -40, 0),
    flight(20, "ground", 150),
    flight(10, -25, undefined),
  ];
  const samples = reportedFlightHistory(aircraft, history, now);
  assert.deepEqual(
    trendSegments(samples, "altitude").map((segment) =>
      segment.map((point) => point.value),
    ),
    [[-40], [-25, 3000]],
  );
  assert.deepEqual(
    trendSegments(samples, "speed").map((segment) =>
      segment.map((point) => point.value),
    ),
    [[0], [150], [280]],
  );
});

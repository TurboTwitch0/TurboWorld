import test from "node:test";
import assert from "node:assert/strict";
import { observedFlightSegments } from "../src/observedFlightTrail.js";

const now = Date.parse("2026-12-01T01:00:00Z");

function report(secondsAgo, lon, details = {}, id = "abc123") {
  return {
    id,
    kind: "flights",
    title: "TW860",
    lon,
    lat: 40,
    time: new Date(now - secondsAgo * 1000).toISOString(),
    details: { altitude: 12000, callsign: "TW860", ...details },
  };
}

test("the observed trail orders genuine reports and joins continuous segments", () => {
  const before = report(30, -75);
  const middle = report(20, -74.99);
  const after = report(10, -74.98);
  const reports = [after, middle, report(20, -74, {}, "other"), before, middle];
  assert.deepEqual(observedFlightSegments(reports, before.id, now), [
    [before, middle, after],
  ]);
});

test("gaps, ground reports and changed callsigns break the displayed path", () => {
  const before = report(170, -75);
  const beforeGap = report(160, -74.99);
  const afterGap = report(75, -74.95);
  const beforeLanding = report(65, -74.94);
  const ground = report(60, -74.93, { altitude: "ground" });
  const nextTakeoff = report(40, -74.93);
  const afterTakeoff = report(30, -74.92);
  const changedCall = report(20, -74.91, { callsign: "TW861" });
  const reports = [
    before,
    beforeGap,
    afterGap,
    beforeLanding,
    ground,
    nextTakeoff,
    afterTakeoff,
    changedCall,
  ];
  assert.deepEqual(observedFlightSegments(reports, before.id, now), [
    [before, beforeGap],
    [afterGap, beforeLanding],
    [nextTakeoff, afterTakeoff],
  ]);
});

test("satellite globe trails omit impossible jumps and out of date reports", () => {
  const older = report(1500, -75);
  const beforeJump = report(30, -75);
  const afterJump = report(20, -10);
  const after = report(10, -9.99);
  const invalid = report(5, 200);
  assert.deepEqual(
    observedFlightSegments(
      [older, beforeJump, afterJump, after, invalid],
      after.id,
      now,
    ),
    [[afterJump, after]],
  );
});

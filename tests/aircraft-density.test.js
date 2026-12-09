import assert from "node:assert/strict";
import test from "node:test";
import {
  aircraftPriority,
  aircraftSpacing,
  selectMapAircraft,
} from "../src/aircraftDensity.js";

test("zoom progressively reveals nearby aircraft and respects icon spacing", () => {
  const candidates = Array.from({ length: 10 }, (_, index) => ({
    id: String(index),
    x: 10 + index * 26,
    y: 80,
  }));
  const area = { width: 320, height: 300 };
  const overview = selectMapAircraft(candidates, {
    ...area,
    spacing: aircraftSpacing(3),
  });
  const closeup = selectMapAircraft(candidates, {
    ...area,
    spacing: aircraftSpacing(12),
  });
  assert.ok(overview.size < closeup.size);
  assert.equal(closeup.size, candidates.length);
  assert.ok(aircraftSpacing(4, true) > aircraftSpacing(4));
});

test("protected aircraft survive overlap, offscreen position and the wide-view cap", () => {
  const candidates = [
    { id: "selected", x: 29, y: 40 },
    { id: "held", x: 31, y: 40, priority: 1 },
    { id: "fresh", x: 150, y: 70, priority: 3 },
    { id: "offscreen", x: -50, y: 40 },
  ];
  const chosen = selectMapAircraft(candidates, {
    width: 320,
    height: 300,
    spacing: 30,
    maxVisible: 3,
    selectedId: "selected",
    followedId: "followed",
  });
  assert.deepEqual([...chosen], ["selected", "followed", "fresh"]);
});

test("current airborne reports win nearby collisions without depending on feed order", () => {
  const now = 100000;
  const fresh = aircraftPriority(
    { time: now - 8000, details: { altitude: 1000 } },
    now,
  );
  const stale = aircraftPriority(
    { time: now - 40000, details: { altitude: 1000 } },
    now,
  );
  const candidates = [
    { id: "c", x: 40, y: 43, priority: fresh },
    { id: "b", x: 39, y: 49, priority: fresh },
    { id: "a", x: 20, y: 39, priority: stale },
  ];
  const view = { width: 300, height: 200, spacing: 30 };
  assert.deepEqual([...selectMapAircraft(candidates, view)], ["b"]);
  assert.deepEqual(
    [...selectMapAircraft([...candidates].reverse(), view)],
    ["b"],
  );
});

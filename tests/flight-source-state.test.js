import assert from "node:assert/strict";
import { test } from "node:test";
import { flightSourceState, newestFlightReport } from "../src/flightSourceState.js";

const timestamp = Date.parse("2026-12-06T18:20:00Z");
const report = { time: new Date(timestamp).toISOString() };
const source = { status: "live", items: [report] };

test("flight freshness uses the most recent valid reported position", () => {
  assert.equal(newestFlightReport([{}, { time: "unknown" }]), 0);
  assert.equal(newestFlightReport([{ time: timestamp - 1000 }, report]), timestamp);
  assert.equal(flightSourceState(source, false, 15000), "live");
  assert.equal(flightSourceState(source, false, 15001), "waiting");
  assert.equal(flightSourceState(source, false, Infinity), "waiting");
  assert.equal(flightSourceState(source, false, -5000), "live");
  assert.equal(flightSourceState(source, false, -5001), "waiting");
});

test("paused, connecting, empty, and retained reports have distinct flight states", () => {
  assert.equal(flightSourceState(source, true, 0), "paused");
  assert.equal(flightSourceState(undefined, false, Infinity), "connecting");
  assert.equal(flightSourceState({ ...source, items: [] }, false, Infinity), "empty");
  assert.equal(flightSourceState({ ...source, items: [], status: "unavailable" }, false, Infinity), "unavailable");
  assert.equal(flightSourceState({ ...source, status: "unavailable", stale: true }, false, 2000), "retained");
});

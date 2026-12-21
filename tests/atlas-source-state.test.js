import test from "node:test";
import assert from "node:assert/strict";
import { positionTag, recordCount, sourceState } from "../src/atlasSourceState.js";

const now = Date.UTC(2026, 11, 20);
const observed = { time: now - 500, details: {} };
const estimate = { time: now - 500, details: { modelBased: true } };
const feed = { status: "live", items: [observed] };

test("desk and connection details distinguish live positions from orbital estimates and last reports", () => {
  assert.equal(sourceState("iss", feed, false, now), "Connected");
  assert.equal(positionTag(observed), "REPORTED POSITION");
  assert.equal(positionTag(estimate), "ORBIT ESTIMATE");
  assert.equal(positionTag(), "ISS POSITION");
  const modeled = { ...feed, items: [estimate] };
  assert.equal(sourceState("iss", modeled, false, now), "Orbit estimate");
  assert.equal(sourceState("iss", modeled, false, now + 31_000), "Last known");
  assert.equal(sourceState("iss", feed, false, now + 31_000), "Last known");
  assert.equal(sourceState("iss", { ...modeled, stale: true }, false, now), "Last known");
  assert.equal(recordCount(1), "1 record");
  assert.equal(recordCount(0), "0 records");
});

test("desk source indicators need a fresh report and an active source", () => {
  const state = (data, time = now) => sourceState("flights", data, false, time);
  assert.equal(state(undefined), "Connecting");
  assert.equal(state(feed), "Connected");
  assert.equal(state(feed, now + 16_000), "Waiting for reports");
  assert.equal(state({ ...feed, items: [] }), "No reports");
  assert.equal(state({ ...feed, partial: true }), "Partial");
  assert.equal(state({ ...feed, partial: true, stale: true }), "Last known");
  assert.equal(state({ status: "unavailable", items: [] }), "Unavailable");
  assert.equal(sourceState("flights", feed, true, now), "Paused");
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { confirmsFollowScan, followScan, followContinuity } from "../src/automaticFlightScan.js";
import { stationResult, satelliteItem } from "../src/satellitePosition.js";
import { mergeFeedResult } from "../src/feed-state.js";
import { stationHistoryPaths } from "../src/atlasFlightPaths.js";
import { stationReadings, historyCSV } from "../src/observationHistory.js";

const { flights:[first, next], station:[earlier, later] } = JSON.parse(
  readFileSync(new URL("./fixtures/scan-continuity.json", import.meta.url), "utf8"));
const aircraft = first.items[0];
const now = Date.parse(first.updatedAt) + 8000;
const target = followScan(first.center, first, aircraft.id, now);

test("one missed scan cannot drop Follow or prolong it beyond the measured fix", () => {
  const later = next.items[0];
  const limit = Date.parse(aircraft.time) + 60_000;
  assert.equal(followContinuity(aircraft, undefined, limit), "wait");
  assert.equal(followContinuity(aircraft, undefined, limit + 1), "release");
  assert.equal(followContinuity(aircraft, later, now), "track");
  assert.equal(followContinuity(later, aircraft, now), "wait");
  assert.equal(followContinuity(aircraft, {...later, time:now + 5001}, now), "wait");
  for (const override of [{id:"different"}, {lat:0}, {positionStatus:"estimated"},
      {details:{callsign:"CHANGED"}}, {details:{imported:true}}]) {
    assert.equal(followContinuity(aircraft, {...later,...override}, now), "release");
  }
});

test("an active flight near the edge requests a rounded scan at a genuine report once", () => {
  assert.deepEqual(target.area, { ...next.center, name:"RPA4537 area" });
  assert.ok(confirmsFollowScan(target, next, now));
  assert.equal(followScan(next.center, next, aircraft.id, now), undefined);
  assert.equal(followScan(first.center, first, null, now), undefined);
  assert.equal(followScan(first.center, first, aircraft.id, now+31_000), undefined);
  assert.equal(followScan(next.center, first, aircraft.id, now), undefined);
  assert.equal(followScan(first.center, { ...first, stale:true }, aircraft.id, now), undefined);
  for (const patch of [{ positionStatus:"estimated" }, { details:{altitude:"ground"} },
    { details:{...aircraft.details, imported:true} }, { lon:0 }]) {
    assert.equal(followScan(first.center, { ...first, items:[{...aircraft,...patch}] }, aircraft.id, now), undefined);
  }
});

test("an unrelated, stale, incomplete or regressing response cannot take over a scan", () => {
  assert.equal(confirmsFollowScan(target, first, now), false);
  for (const patch of [{ items:[] }, { stale:true }, { status:"unavailable" }])
    assert.equal(confirmsFollowScan(target, { ...next, ...patch }, now), false);
  for (const patch of [{id:"other"}, {details:{callsign:"other"}}, {lat:10},
    {time:new Date(target.time-1).toISOString()}])
    assert.equal(confirmsFollowScan(target, { ...next, items:[{ ...next.items[0], ...patch }] }, now), false);
});

test("a newer download cannot move the station backward or change a point at the same instant", () => {
  const current = satelliteItem(later);
  for (const incoming of [earlier, { ...later, items:[{ ...current, lon:current.lon+1 }] },
    { ...later, items:[] }, { ...later, items:[aircraft] }]) {
    const response = stationResult(later, { ...incoming, updatedAt:new Date(now).toISOString() });
    const held = mergeFeedResult(later, response);
    assert.equal(held.stale, true);
    assert.deepEqual(satelliteItem(held), current);
    const confirmed = mergeFeedResult(held, stationResult(held, later));
    assert.ok(!confirmed.stale && confirmed.status === "live");
  }
});

test("ISS archive shows metric readings and never connects estimates, jumps or long gaps", () => {
  const [a,b] = [earlier,later].map(satelliteItem);
  const [line] = stationHistoryPaths([a,b]);
  assert.deepEqual(line.path[0], [a.lon,a.lat]);
  assert.deepEqual(line.path.at(-1), [b.lon,b.lat]);
  assert.match(stationReadings(a), /430 km · .* km\/h/);
  const csv = historyCSV([{...a, observedAt:Date.parse(earlier.updatedAt)}]);
  assert.ok(csv.includes(`"${a.details.altitude}","${a.details.velocity}"`));
  for (const patch of [{ details:{ modelBased:true } }, { details:{ imported:true } }, {lon:0},
    { time:new Date(Date.parse(a.time)+31_000).toISOString() }])
    assert.deepEqual(stationHistoryPaths([a,{...b,...patch}]), []);
  const seam = stationHistoryPaths([{...a,lon:179.9},{...b,lon:-179.9}]);
  assert.equal(seam.length,2);
  assert.equal(seam[0].path.at(-1)[0],180);
  assert.equal(seam[1].path[0][0],-180);
});

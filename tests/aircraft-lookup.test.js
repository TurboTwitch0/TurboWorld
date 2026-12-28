import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { aircraftCallsign, currentLookupReport, newerAircraftReport } from "../src/aircraftLookup.js";

const scans = JSON.parse(readFileSync(new URL("./fixtures/recover-aircraft.json", import.meta.url)));
const held = scans.first.items[0];
const fresh = scans.lookup.items[0];
const now = Date.parse(scans.found.updatedAt);

test("a lost aircraft must be newer and agree on both transponder and callsign", () => {
  assert.equal(newerAircraftReport(held, scans.lookup.items, now), fresh);
  assert.equal(newerAircraftReport(held, scans.missing.items, now), undefined);
  assert.equal(newerAircraftReport(fresh, [fresh], now), undefined);
  assert.equal(newerAircraftReport(scans.found.items[0], [fresh], now), undefined);
  for (const change of [{id:"other"}, {time:null}, {time:now+5001}, {lat:99}, {lon:null},
    {positionStatus:"estimated"}, {kind:"places"}, ...[
      {callsign:""}, {callsign:"Different"}, {registration:"other"}, {modelBased:true}, {imported:true},
    ].map(patch => ({details:{...fresh.details, ...patch}}))]) {
    const unrelated = { ...fresh, ...change };
    assert.equal(newerAircraftReport(held, [unrelated], now), undefined, JSON.stringify(change));
    assert.equal(newerAircraftReport(held, [unrelated, fresh], now), fresh);
  }
});

test("old search results expire and a title or registration cannot stand in for a callsign", () => {
  const time = Date.parse(fresh.time);
  assert.equal(currentLookupReport(fresh, held.title, time+60_000), true);
  assert.equal(currentLookupReport(fresh, held.title, time+60_001), false);
  assert.equal(aircraftCallsign({...held, details:{callsign:" swa1105 "}}), "SWA1105");
  for (const details of [undefined, {}, {registration:held.title}, {callsign:"/flight?key"}])
    assert.equal(aircraftCallsign({ ...held, details }), undefined);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AIRCRAFT_PROVIDERS, normalizeAircraft } from "../lib/aircraft.js";
import { flightField, reportedRoll } from "../src/flightReadings.js";
import { historyCSV } from "../src/observationHistory.js";

const { aircraft, observedAt } = JSON.parse(readFileSync(new URL("fixtures/air-data.json", import.meta.url)));
const provider = AIRCRAFT_PROVIDERS.find(p => p.id === "adsb-lol");
const normalize = rows => normalizeAircraft({ aircraft:rows, provider, observedAt }, observedAt)
  .map(row => ({...row, kind:"flights", observedAt}));

test("captured Mode S fields keep airspeeds, ground speed, heading, track and measured bank distinct", () => {
  const flights = normalize(aircraft);
  assert.equal(flights.length, 4);
  const [right, left, unknown, level] = flights;
  const d = right.details;
  assert.equal(right.title, "MAS1385");
  assert.deepEqual([d.speed, d.trueAirspeed, d.indicatedAirspeed, d.mach], [219.8,222,183,.316]);
  assert.deepEqual([d.headingSource, d.heading, d.track], ["true",201.18,198.02]);
  assert.deepEqual(flights.map(reportedRoll), [22.15,-24.79,undefined,0]);
  assert.equal(flightField("roll",reportedRoll(left)).value, "24.79° left");
  assert.equal(flightField("roll",reportedRoll(right)).value, "22.15° right");
  assert.equal(flightField("roll",reportedRoll(level)).value, "0° · Level");
  assert.equal(flightField("indicatedAirspeed",left.details.indicatedAirspeed).value,"221 kt");
  assert.equal(unknown.details.trueAirspeed,undefined);
  const csv = historyCSV(flights).split("\r\n");
  assert.ok(csv[1].endsWith('"B738","201.18","22.15","183","222","0.316"'));
  assert.ok(csv[2].endsWith('"A20N","85.68","-24.79","221","278","0.432"'));
  assert.ok(csv[3].endsWith('"A320","326.48","","169","","0.26"'));
});

test("missing or invalid data never supplies an inferred bank or airspeed", () => {
  for (const v of [undefined, null, false, "", "1", NaN, Infinity, -999, 9999]) {
    const [result] = normalize([{ ...aircraft[0], roll:v, ias:v, tas:v, mach:v, true_heading:null }]);
    for (const key of ["roll","indicatedAirspeed","trueAirspeed","mach"])
      assert.ok(!Object.hasOwn(result.details,key));
    assert.equal(result.details.headingSource,"track");
    assert.ok(historyCSV([result]).endsWith('"B738","","","","",""'));
  }
  const [result] = normalize([{...aircraft[0], ias:0, tas:0, mach:0}]);
  assert.deepEqual([result.details.indicatedAirspeed,result.details.trueAirspeed,result.details.mach], [0,0,0]);
  for (const extra of [{modelBased:true},{imported:true},{roll:91},{roll:-91},{roll:"0"}])
    assert.equal(reportedRoll({...result,details:{...result.details,...extra}}),undefined);
});

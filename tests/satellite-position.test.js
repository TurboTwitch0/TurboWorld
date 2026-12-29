import assert from "node:assert/strict";
import { test } from "node:test";
import {
  acceptsSatellitePosition,
  satelliteUpdate,
  orbitUpdate,
  orbitFreshnessMs,
  readSatelliteOrbit,
  readSatellitePosition,
  satelliteFreshnessMs,
  satellitePositionState,
  satelliteOrbitIsFresh,
} from "../src/satellitePosition.js";

const timestamp = Date.parse("2026-12-08T16:00:00Z");
const iss = {
  id: "iss-25544",
  kind: "iss",
  lat: -42,
  lon: 143,
  time: new Date(timestamp).toISOString(),
};
const estimate = { ...iss, details: { modelBased: true } };

const orbitItem = {
  id: "iss-orbit-25544",
  kind: "issOrbit",
  details: {
    modelBased: true,
    elementsEpoch: new Date(timestamp - 3600_000).toISOString(),
    orbitPath: [
      { lat: -42, lon: 179, time: new Date(timestamp).toISOString() },
      { lat: -44, lon: -179, time: new Date(timestamp + 60_000).toISOString() },
      {
        lat: 25,
        lon: -3,
        time: new Date(timestamp + 45 * 60_000).toISOString(),
      },
    ],
  },
};

test("the ISS panel accepts only usable coordinates and a source position time", () => {
  assert.equal(
    readSatellitePosition({ status: "live", items: [null, iss] }),
    iss,
  );
  assert.equal(
    readSatellitePosition({ status: "unavailable", items: [iss] }),
    undefined,
  );
  assert.equal(
    readSatellitePosition({ status: "live", stale: true, items: [iss] }),
    undefined,
  );
  const bad = [
    { ...iss, id: "other" },
    { ...iss, lat: 91 },
    { ...iss, time: 1e20 },
    { ...iss, time: undefined },
  ];
  assert.equal(
    readSatellitePosition({ status: "live", items: bad }),
    undefined,
  );
});

test("the ISS panel distinguishes current tracking, estimates, and held positions", () => {
  assert.equal(satellitePositionState(undefined, false, timestamp), "loading");
  assert.equal(
    satellitePositionState(undefined, true, timestamp),
    "unavailable",
  );
  assert.equal(satellitePositionState(iss, false, timestamp), "current");
  assert.equal(satellitePositionState(estimate, false, timestamp), "estimate");
  assert.equal(satellitePositionState(iss, true, timestamp), "held");
  assert.equal(
    satellitePositionState(iss, false, timestamp + satelliteFreshnessMs),
    "current",
  );
  assert.equal(
    satellitePositionState(iss, false, timestamp + satelliteFreshnessMs + 1),
    "held",
  );
  assert.equal(satellitePositionState(iss, false, timestamp - 5001), "held");
});

test("consecutive ISS samples use increasing position times and can switch sources", () => {
  const older = { ...iss, time: timestamp - 3000 };
  assert.equal(acceptsSatellitePosition(undefined, iss), true);
  assert.equal(acceptsSatellitePosition(older, iss), true);
  assert.equal(acceptsSatellitePosition(iss, older), false);
  assert.equal(acceptsSatellitePosition(iss, iss), false);
  assert.equal(acceptsSatellitePosition(estimate, older), true);
});

test("repeat ISS reports confirm reception without advancing the position or accepting older elements", () => {
  assert.equal(satelliteUpdate(iss, {...iss}), "same");
  assert.equal(satelliteUpdate(iss, {...iss, time: timestamp-1000}), "rejected");
  assert.equal(satelliteUpdate(iss, {...iss, lon: iss.lon+1}), "rejected");
  assert.equal(satelliteUpdate(iss, {...iss, time: timestamp+1000}), "new");
  const orbit = readSatelliteOrbit({status:"live", items:[orbitItem]});
  assert.equal(orbitUpdate(orbit,{...orbit}), "same");
  assert.equal(orbitUpdate(orbit,{...orbit, start:orbit.start-1000}), "rejected");
  assert.equal(orbitUpdate(orbit,{...orbit, start:orbit.start+1000, epoch:orbit.epoch-1000}), "rejected");
  assert.equal(orbitUpdate(orbit,{...orbit, start:orbit.start+1000}), "new");
});

test("the predicted track requires ordered coordinates and a valid orbital epoch", () => {
  const feed = { status: "live", items: [orbitItem] };
  const orbit = readSatelliteOrbit(feed);
  assert.equal(orbit.path.length, 3);
  assert.equal(orbit.path[1].lon, -179);
  assert.equal(orbit.epoch, timestamp - 3600_000);
  assert.equal(
    satelliteOrbitIsFresh(orbit, timestamp + orbitFreshnessMs),
    true,
  );
  assert.equal(
    satelliteOrbitIsFresh(orbit, timestamp + orbitFreshnessMs + 1),
    false,
  );
  assert.equal(readSatelliteOrbit({ ...feed, stale: true }), undefined);
  for (const details of [
    { modelBased: false },
    { elementsEpoch: "unknown" },
    { elementsEpoch: new Date(timestamp + 1).toISOString() },
    { elementsEpoch: new Date(timestamp - 86_400_001).toISOString() },
    { supplemental: true, elementsEpoch: new Date(timestamp - 21_600_000).toISOString() },
    { orbitPath: [...orbit.path].reverse() },
    { orbitPath: [orbit.path[0], { ...orbit.path[1], lon: 181 }] },
  ]) {
    assert.equal(
      readSatelliteOrbit({
        ...feed,
        items: [
          { ...orbitItem, details: { ...orbitItem.details, ...details } },
        ],
      }),
      undefined,
    );
  }
});

test("the orbit panel credits the actual source of backup predictions", () => {
  const standard = readSatelliteOrbit({ status: "live", items: [orbitItem] });
  const backup = readSatelliteOrbit({ status: "live", provider: "satnogs", items: [orbitItem] });
  assert.equal(standard.sourceName, "CelesTrak");
  assert.equal(backup.sourceName, "SatNOGS DB");
  assert.equal(backup.supplemental, false);
});

test("the ISS can return from a supplemental segment to a newer forecast using valid standard elements", () => {
  const standard = readSatelliteOrbit({ status: "live", items: [orbitItem] });
  const segment = readSatelliteOrbit({ status: "live", items: [{
    ...orbitItem, details: { ...orbitItem.details, supplemental: true, elementsRefreshFailed: true,
      elementsEpoch: new Date(timestamp - 600_000).toISOString() },
  }] });
  assert.equal(segment.supplemental, true);
  assert.equal(segment.elementsRefreshFailed, true);
  assert.equal(orbitUpdate(segment, standard), "rejected");
  assert.equal(orbitUpdate(segment, { ...standard, start: timestamp - 60_000 }), "rejected");
  assert.equal(orbitUpdate(segment, { ...standard, start: timestamp + 60_000 }), "new");
  assert.equal(orbitUpdate(standard, { ...standard, start: timestamp + 60_000, epoch: standard.epoch - 60_000 }), "rejected");
});

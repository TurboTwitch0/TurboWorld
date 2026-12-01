import assert from "node:assert/strict";
import test from "node:test";
import { suggestAutomaticScan } from "../src/automaticFlightScan.js";

const current = { lat: 40.7, lon: -74 };
const farCenter = { lat: 41.884, lon: -87.633 };

test("automatic scans use rounded centers when moving to a different area", () => {
  assert.deepEqual(suggestAutomaticScan(current, farCenter, 1000000), {
    lat: 41.9,
    lon: -87.6,
    name: "Map center",
  });
});

test("nearby moves and crossing the longitude seam within one scan are ignored", () => {
  assert.equal(
    suggestAutomaticScan(current, { lat: 41, lon: -74.1 }, 1000000),
    undefined,
  );
  assert.equal(
    suggestAutomaticScan(
      { lat: 0, lon: 179.5 },
      { lat: 0, lon: -179.5 },
      1000000,
    ),
    undefined,
  );
  assert.deepEqual(
    suggestAutomaticScan(
      { lat: 0, lon: 175 },
      { lat: 0, lon: 179.96 },
      1000000,
    ),
    {
      lat: 0,
      lon: -180,
      name: "Map center",
    },
  );
});

test("automatic scans are skipped on world views, sky, and invalid coordinates", () => {
  assert.equal(suggestAutomaticScan(current, farCenter, 21000000), undefined);
  assert.equal(suggestAutomaticScan(current, undefined, 1000000), undefined);
  assert.equal(
    suggestAutomaticScan(current, { lat: 100, lon: 0 }, 1000000),
    undefined,
  );
  assert.equal(suggestAutomaticScan(current, farCenter, NaN), undefined);
});

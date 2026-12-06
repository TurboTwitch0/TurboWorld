import { open } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import { PMTiles } from "pmtiles";
import {
  loadNearbyAirfields,
  nearbyAirfieldTiles,
} from "../src/nearbyAirfields.js";

test("nearby airfield tile planning wraps across the date line and clamps polar rows", () => {
  const fiji = nearbyAirfieldTiles({ lat: -17, lon: 179.9 });
  assert.ok(fiji.some((tile) => tile.x === 0));
  assert.ok(fiji.some((tile) => tile.x === 63));
  assert.equal(new Set(fiji.map(({ x, y }) => `${x}/${y}`)).size, fiji.length);
  const north = nearbyAirfieldTiles({ lat: 84.8, lon: 180 });
  assert.ok(north.length > 0 && north.length <= 24);
  assert.ok(north.every(({ y }) => y >= 0 && y < 64));
  assert.deepEqual(nearbyAirfieldTiles({ lat: 90, lon: 0 }), []);
});

test("bounded catalogue reads retain original coordinates and actual airport codes", async () => {
  const file = await open(
    new URL("../public/catalog.pmtiles", import.meta.url),
  );
  let bytes = 0;
  const reader = new PMTiles({
    getKey: () => "nearby-airfield-catalogue",
    async getBytes(offset, length) {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await file.read(buffer, 0, length, offset);
      bytes += bytesRead;
      return {
        data: buffer.buffer.slice(
          buffer.byteOffset,
          buffer.byteOffset + bytesRead,
        ),
      };
    },
  });
  try {
    const records = await loadNearbyAirfields(reader, { lat: 40.7, lon: -74 });
    const jfk = records.find((item) => item.icao === "KJFK");
    assert.equal(jfk?.iata, "JFK");
    assert.equal(jfk?.lat, 40.639447);
    assert.equal(jfk?.type, "large_airport");
    assert.ok(
      records.every(
        (item, index) =>
          item.distance <= 120 &&
          item.distance >= (records[index - 1]?.distance ?? 0),
      ),
    );
    assert.ok(bytes > 0 && bytes < 1024 * 1024);
  } finally {
    await file.close();
  }
});

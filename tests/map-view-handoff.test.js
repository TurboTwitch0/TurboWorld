import assert from "node:assert/strict";
import test from "node:test";
import { atlasUnderGlobe, globeOverAtlas } from "../src/mapViewHandoff.js";

test("top-down handoffs preserve geographic center and local scale", () => {
  const tokyo = { lat: 35.68, lon: 139.76, zoom: 10.25 };
  const globe = globeOverAtlas(tokyo, 777);
  const atlas = atlasUnderGlobe(globe, tokyo, 777);
  assert.equal(globe.pitch, -90);
  assert.equal(atlas.lat, tokyo.lat);
  assert.equal(atlas.lon, tokyo.lon);
  assert.ok(Math.abs(atlas.zoom - tokyo.zoom) < 1e-9);
});

test("tilted globe handoffs use the visible ground center and constrain polar zoom", () => {
  const camera = { lat: 68, lon: 179.9, height: 40000, heading: 0, pitch: -20 };
  const globeCenter = { lat: 86, lon: -179.9 };
  const atlas = atlasUnderGlobe(camera, globeCenter, 580);
  assert.equal(atlas.lon, -179.9);
  assert.equal(atlas.lat, 85.051129);
  assert.ok(atlas.zoom >= -1 && atlas.zoom < 5);
});

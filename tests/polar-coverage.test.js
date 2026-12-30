import test from "node:test";
import assert from "node:assert/strict";
import { beyondAtlas, cameraViewHeight, mercatorLimit, needsPolarSurface, polarImage } from "../src/polarCoverage.js";

test("Blue Marble is a static, fixed-origin strip beyond each last Mercator row", () => {
  for (const pole of ["north", "south"]) {
    const url = new URL(polarImage(pole));
    assert.equal(url.origin, "https://gibs.earthdata.nasa.gov");
    const params = url.searchParams;
    assert.equal(params.get("srs"), "EPSG:4326");
    assert.equal(params.has("time"), false);
    const limit = mercatorLimit / (Math.PI / 180);
    assert.deepEqual(params.get("bbox").split(",").map(Number),
      pole === "north" ? [-180, limit, 180, 90] : [-180, -90, 180, -limit]);
    assert.match(params.get("layers"), /^BlueMarble_/);
  }
});

test("the globe remains continuous at both poles and returns to local terrain", () => {
  const radians = degrees => degrees * Math.PI / 180;
  assert.ok(Math.abs(mercatorLimit - radians(85.05112878)) < 1e-10);
  for (const sign of [-1, 1]) {
    const inView = (degrees, active = false, height = 8_000) =>
      needsPolarSurface(radians(degrees) * sign, height, active);
    assert.ok(inView(90));
    assert.ok(inView(85));
    assert.equal(inView(84.6), false);
    assert.equal(inView(84.6, true), true);
    assert.equal(inView(84, true), false);
    assert.equal(inView(79, true), false);
    assert.equal(inView(79, false, 850_000), true);
    assert.equal(inView(38, true, 21_000_000), false);
    assert.equal(cameraViewHeight(89.98 * sign), 3_500_000);
    assert.equal(cameraViewHeight(78.9072 * sign), 8_000);
    assert.equal(beyondAtlas(85.05112 * sign), false);
    assert.equal(beyondAtlas(85.05113 * sign), true);
  }
  assert.equal(needsPolarSurface(NaN, 1, true), true);
  assert.equal(needsPolarSurface(0, NaN, false), false);
});

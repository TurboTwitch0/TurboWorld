import test from "node:test";
import assert from "node:assert/strict";
import { adaptiveTerrainMonitor, effectiveGlobeQuality, globePixelRatio, motionUnderLoad, orbitSampleInterval } from "../src/globeQuality.js";

test("distant globe motion respects pixel scale, aircraft speed and a quarter-second limit", () => {
  const overview = orbitSampleInterval(1_050_000, 1280, 450);
  assert.equal(overview, 250);
  assert.equal(orbitSampleInterval(1_050_000, 1280, 0), overview);
  const ultra = orbitSampleInterval(1_050_000, 3840, 450);
  assert.ok(ultra > 140 && ultra < 150);
  assert.ok(orbitSampleInterval(1_050_000, 3840, 1500) < ultra / 2);
  assert.ok(orbitSampleInterval(80_000, 3840, 400) < 9);
  assert.equal(orbitSampleInterval(25_000, 1280, 400), 0);
  assert.equal(orbitSampleInterval(1_050_000, 0, 400), 0);
  assert.equal(orbitSampleInterval(NaN, 1280, 400), 0);
  assert.equal(orbitSampleInterval(1_050_000, 1280, Infinity), 0);
});

test("4K rendering uses a full 3840 by 2160 buffer at desktop sizes", () => {
  assert.equal(globePixelRatio(3840, 2160, 1), 1);
  assert.equal(globePixelRatio(1920, 1080, 2), 2);
  assert.equal(globePixelRatio(1920, 1080, 1), 2);
});
test("native high-DPR phones retain their physical screen pixels", () => {
  assert.equal(globePixelRatio(390, 844, 3, "native"), 3);
  const ratio = globePixelRatio(390, 844, 3, "4k");
  assert.equal(Math.round(844 * ratio), 3840);
  assert.ok(390 * ratio <= 2160);
});
test("4K scaling respects aspect ratio, large displays and GPU size limits", () => {
  assert.equal(globePixelRatio(7680, 4320, 2), 0.5);
  assert.equal(globePixelRatio(3840, 2160, 1, "4k", 2048), 2048 / 3840);
  assert.equal(globePixelRatio(1440, 900, 1), 2.4);
});
test("explicit speed mode and unavailable display metrics have bounded defaults", () => {
  assert.equal(globePixelRatio(390, 844, 3, "speed"), 1);
  assert.equal(globePixelRatio(0, 0, NaN), 1);
  assert.equal(globePixelRatio(1280, 720, NaN, "native"), 1);
});

test("Auto uses device density at rest and CSS pixels during movement or flight tracking", () => {
  const pixelRatio = (mode, moving) =>
    globePixelRatio(
      393,
      852,
      2.625,
      effectiveGlobeQuality("auto", mode, moving),
    );
  assert.equal(pixelRatio("orbit", false), 2.625);
  assert.equal(pixelRatio("orbit", true), 1);
  assert.equal(pixelRatio("follow", false), 1);
  assert.equal(pixelRatio("cockpit", false), 1);
  assert.equal(effectiveGlobeQuality("4k", "follow", true), "4k");
  assert.equal(effectiveGlobeQuality("native", "cockpit", true), "native");
  assert.equal(effectiveGlobeQuality("speed", "orbit", false), "speed");
});

test("Adaptive mode ignores a hitch, background gaps and isolated slow frames", () => {
  const measure = motionUnderLoad();
  let now = 0;
  for (const gap of [33, 44, 600, 4200, 180, 90, 45, 210, 225, 35, 45, 45]) {
    now += gap;
    assert.equal(measure(now, true), false);
  }
});

test("a slow stationary tile load can reduce terrain without a gesture", () => {
  const check = adaptiveTerrainMonitor();
  for (let frame = 0; frame <= 5; frame++)
    assert.equal(check(frame * 250, true, false, true, frame), false);
  assert.equal(check(1500, true, false, true, 6), true);
  assert.equal(check(1750, true, false, false, 7), false);
});

test("idle ticks, network waits and explicitly selected quality do not reduce terrain", () => {
  const check = adaptiveTerrainMonitor();
  for (let frame = 0; frame < 40; frame++) {
    const adaptive = frame < 20 || frame >= 36;
    assert.equal(check(frame * 200, adaptive, !adaptive, frame >= 10, frame < 20 ? 0 : frame), false);
  }
  // Hidden or explicit quality resets both the clock and frame counters.
  assert.equal(check(8000, false, false, false, 0), false);
  for (let frame = 0; frame < 5; frame++)
    assert.equal(check(8200 + frame * 200, true, true, false, frame), false);
  assert.equal(check(9200, true, true, false, 5), true);
});

test("the terrain signal requires five slow intervals and resets between gestures", () => {
  const measure = motionUnderLoad();
  let now = 0;
  const tick = (gap, active = true) => measure((now += gap), active);
  for (let i = 0; i < 5; i++) assert.equal(tick(180), false);
  assert.equal(tick(180), true);
  assert.equal(tick(180), true);
  assert.equal(tick(40), false);
  assert.equal(tick(180), false);
  assert.equal(tick(180), true);
  assert.equal(tick(33, false), false);
  for (let i = 0; i < 5; i++) assert.equal(tick(350), false);
  assert.equal(tick(4100), false);
  assert.equal(tick(150), false);
});

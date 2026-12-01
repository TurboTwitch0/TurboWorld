import test from "node:test";
import assert from "node:assert/strict";
import { effectiveGlobeQuality, globePixelRatio } from "../src/globeQuality.js";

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

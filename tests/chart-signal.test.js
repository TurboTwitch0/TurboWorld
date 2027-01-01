import test from "node:test";
import assert from "node:assert/strict";
import { chartNotice } from "../src/chartSignal.js";

// Generated colour bars only. A scrolling logo must be detectable at the
// edge of the frame, without storing or matching a specific operator image.
function pattern(shift = 0, omit = "") {
  const pixels = new Uint8ClampedArray(64 * 40 * 4);
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 64; x++) {
      const column = (x + shift) % 64;
      let rgb = [249, 250, 248];
      if (y >= 10 && y < 19 && column < 25 && omit !== "blue") rgb = [19, 37, 229];
      if (y >= 12 && y < 20 && column >= 27 && column < 48 && omit !== "orange") rgb = [222, 133, 28];
      if (y >= 26 && y < 28 && column < 40 && omit !== "text") rgb = [33, 33, 33];
      if (y >= 33 && omit === "band") rgb = [118, 122, 132];
      pixels.set([...rgb, 255], (y * 64 + x) * 4);
    }
  }
  return pixels;
}

test("Maryland outage detection follows a horizontally scrolling pattern", () => {
  for (let i = 0; i < 64; i++) assert.equal(chartNotice(pattern(i)), true);
});

test("blank, dark, incomplete and partial matches are not traffic outage notices", () => {
  for (const key of ["blue", "orange", "text", "band"]) assert.equal(chartNotice(pattern(27, key)), false);
  assert.equal(chartNotice(pattern().fill(255)), false);
  assert.equal(chartNotice(pattern().fill(0)), false);
  assert.equal(chartNotice(pattern().slice(0, -4)), false);
});

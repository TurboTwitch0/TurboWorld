import assert from "node:assert/strict";
import test from "node:test";
import { atlasFocusOffset } from "../src/atlasLayout.ts";

function box(left, top, width, height) {
  return { left, top, right: left + width, bottom: top + height, width, height };
}

function focus(bounds, controls) {
  const [dx, dy] = atlasFocusOffset({
    getBoundingClientRect: () => bounds,
    querySelector(selector) {
      const rect = controls[selector];
      if (rect === undefined) return null;
      return {
        getClientRects: () => rect ? [rect] : [],
        getBoundingClientRect: () => rect,
      };
    },
  });
  return { x: bounds.left + bounds.width / 2 + dx, y: bounds.top + bounds.height / 2 + dy };
}

test("a short phone leaves the aircraft ring beside the radar badge and above its card", () => {
  const screen = box(0, 106, 320, 410);
  const controls = {
    ".map-search": box(8, 114, 304, 46),
    ".following-chip": null, // hidden when the flight sheet has its own Unfollow action
    ".observation-card": box(8, 235, 304, 170),
    ".mobile-layer-toggle": box(8, 413, 78, 50),
  };
  assert.equal(focus(screen, controls).x, 160);
  const badge = box(8, 168, 167, 46);
  const { x, y } = focus(screen, { ...controls, ".radar-timestamp": badge });
  assert.ok(x - 27 > badge.right && x + 27 < screen.right);
  assert.ok(y - 27 > controls[".map-search"].bottom && y + 27 < controls[".observation-card"].top);
});

test("a tall phone keeps the aircraft centred in the gap below radar", () => {
  const { x, y } = focus(box(0, 106, 360, 642), {
    ".map-search": box(8, 114, 344, 46),
    ".radar-timestamp": box(8, 168, 167, 46),
    ".observation-card": box(8, 302, 344, 336),
  });
  assert.deepEqual({ x, y }, { x: 180, y: 258 });
});

test("landscape focus accounts for the map origin, a side card and the bottom toolbar", () => {
  const { x, y } = focus(box(44, 60, 844, 278), {
    ".map-search": box(52, 68, 469, 46),
    ".radar-timestamp": box(52, 122, 167, 46),
    ".observation-card": box(535, 68, 345, 211),
    ".map-bottom-controls": box(100, 236, 200, 48),
  });
  assert.ok(x - 27 > 219 && x + 27 < 535);
  assert.ok(y - 27 > 114 && y + 27 < 236);
});

import assert from "node:assert/strict";
import test from "node:test";
import { atlasFlightPaths } from "../src/atlasFlightPaths.js";

import { projectedArc } from "../src/greatCircle.js";

test("route drawing clips long edges before creating dashes and keeps separate parts disconnected", () => {
  const project = (x, y) => ({ x, y });
  assert.equal(projectedArc([[[-1e8, 8], [1e8, 8]]], project, 100, 120), "M-6.0 8.0L106.0 8.0");
  assert.equal(projectedArc([[[8, 1e8], [8, -1e8]]], project, 100, 120), "M8.0 126.0L8.0 -6.0");
  const split = [[[12, 26], [22, 36]], [[60, 6], [62, 4]]];
  assert.equal(projectedArc(split, project, 80, 80), "M12.0 26.0L22.0 36.0M60.0 6.0L62.0 4.0");
  assert.equal(projectedArc([[[0, 0], [NaN, 4], [6, 7]]], project, 80, 80), "");
  assert.equal(projectedArc([[[15, 15], [120, 15], [120, 45], [20, 45]]], project, 80, 80),
    "M15.0 15.0L86.0 15.0M86.0 45.0L20.0 45.0");
});

const now = Date.parse("2026-12-08T00:00:00Z");

function report(id, secondsAgo, lon, options = {}) {
  return {
    id,
    kind: "flights",
    lat: 40,
    lon,
    time: now - secondsAgo * 1000,
    title: id,
    details: { altitude: 30000 },
    ...options,
  };
}

test("only the selected and visible aircraft produce paths, in report order", () => {
  const history = [
    report("selected", 8, -73.1),
    report("selected", 16, -73.2),
    report("visible", 8, -72.1),
    report("visible", 16, -72.2),
    report("hidden", 8, -70.1),
    report("hidden", 16, -70.2),
  ];
  assert.deepEqual(
    atlasFlightPaths(history, new Set(["visible"]), "selected", now),
    [
      {
        path: [
          [-73.2, 40],
          [-73.1, 40],
        ],
        selected: true,
      },
      {
        path: [
          [-72.2, 40],
          [-72.1, 40],
        ],
        selected: false,
      },
    ],
  );
  assert.equal(atlasFlightPaths(history, new Set(), "selected", now).length, 1);
});

test("report gaps and grounded positions do not become continuous flight paths", () => {
  const history = [
    report("A", 100, -75),
    report("A", 90, -74.9),
    report("A", 18, -74.1),
    report("A", 12, -74, { details: { altitude: "ground" } }),
    report("A", 5, -73.9),
    report("A", 2, -73.8),
  ];
  assert.deepEqual(atlasFlightPaths(history, new Set(["A"]), undefined, now), [
    {
      path: [
        [-75, 40],
        [-74.9, 40],
      ],
      selected: false,
    },
    {
      path: [
        [-73.9, 40],
        [-73.8, 40],
      ],
      selected: false,
    },
  ]);
});

test("both rendering backends get a short line on each side of the date line", () => {
  const history = [
    report("A", 10, 179.9),
    report("A", 4, -179.9, { lat: 40.2 }),
  ];
  const paths = atlasFlightPaths(history, new Set(["A"]), undefined, now);
  assert.equal(paths.length, 2);
  assert.deepEqual(paths[0].path[0], [179.9, 40]);
  assert.equal(paths[0].path[1][0], 180);
  assert.equal(paths[1].path[0][0], -180);
  assert.equal(paths[0].path[1][1], paths[1].path[0][1]);
  assert.deepEqual(paths[1].path[1], [-179.9, 40.2]);
  assert.equal(history[1].lon, -179.9);
});

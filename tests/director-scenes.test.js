import test from "node:test";
import assert from "node:assert/strict";
import {
  directorSceneDuration,
  normalizeDirectorScenes,
  serializeDirectorScenes,
} from "../src/directorScenes.js";

const view = {
  lon: -73.88,
  lat: 40.77,
  height: 12500,
  heading: 34,
  pitch: -73,
};
const left = "2025-11-04";
const right = "2025-11-11";
const dateAvailable = (value) => [left, right].includes(value);

test("legacy saved scene IDs and titles survive reload while only duplicates and missing IDs are repaired", () => {
  const oldScenes = [
    { id: "same", title: "Hudson River", view, duration: "19", date: left },
    { id: "same", title: "  Approaching the coast ", view },
    { title: "Airport", view },
    { id: "scene-2", title: "Earlier reservation", view },
    { id: "scene-3", title: "Another reservation", view },
  ];
  const normalized = normalizeDirectorScenes(oldScenes, dateAvailable);
  assert.deepEqual(
    normalized.map((scene) => scene.id),
    ["same", "scene-2-2", "scene-3-2", "scene-2", "scene-3"],
  );
  assert.equal(normalized[0].duration, 19);
  assert.equal(normalized[0].date, left);
  assert.equal(normalized[1].title, "  Approaching the coast ");
  assert.deepEqual(
    normalizeDirectorScenes(
      JSON.parse(JSON.stringify(normalized)),
      dateAvailable,
    ),
    normalized,
  );
});

test("comparison dates and fractional split survive export and import, and invalid pairs safely open one date", () => {
  const scenes = normalizeDirectorScenes(
    {
      name: "TurboWorld Director",
      shots: [
        {
          id: "pair",
          title: "Before and after",
          view,
          duration: 13.5,
          date: left,
          compareDate: right,
          split: 0.37,
        },
        { id: "same-date", view, date: left, compareDate: left, split: 0.75 },
        { id: "no-primary", view, compareDate: right, split: 0.75 },
        {
          id: "default-divider",
          view,
          date: left,
          compareDate: right,
          split: -1,
        },
      ],
    },
    dateAvailable,
  );
  assert.equal(scenes[0].compareDate, right);
  assert.equal(scenes[0].split, 0.37);
  assert.equal(scenes[1].compareDate, undefined);
  assert.equal(scenes[1].split, undefined);
  assert.equal(scenes[2].compareDate, undefined);
  assert.equal(scenes[3].split, 0.5);
  const exported = JSON.parse(serializeDirectorScenes(scenes));
  assert.equal(exported.name, "TurboWorld Director");
  assert.deepEqual(normalizeDirectorScenes(exported, dateAvailable), scenes);
});

test("duration commit bounds complete values and restores empty drafts", () => {
  assert.equal(directorSceneDuration("12.5", 9), 12.5);
  assert.equal(directorSceneDuration("0", 9), 3);
  assert.equal(directorSceneDuration("31", 9), 30);
  assert.equal(directorSceneDuration("", 9), 9);
  assert.equal(directorSceneDuration("Infinity", 9), 9);
  assert.equal(directorSceneDuration(null), 7);
});

test("malformed uploads cannot replace existing scenes with invalid camera positions", () => {
  assert.throws(() => normalizeDirectorScenes(null, dateAvailable), /up to 30/);
  assert.throws(
    () => normalizeDirectorScenes(Array.from({ length: 31 }), dateAvailable),
    /up to 30/,
  );
  assert.throws(
    () =>
      normalizeDirectorScenes(
        [{ view: { ...view, pitch: Infinity } }],
        dateAvailable,
      ),
    /camera positions/,
  );
  assert.throws(
    () =>
      normalizeDirectorScenes([{ view: { ...view, lat: 91 } }], dateAvailable),
    /camera positions/,
  );
});

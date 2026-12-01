import test from "node:test";
import assert from "node:assert/strict";
import {
  readSharedCameraId,
  readSharedGlobeView,
  sharedCameraUrl,
  sharedGlobeViewUrl,
} from "../src/sharedGlobeView.js";

test("camera links carry only a catalogue ID and reject embedded destinations", () => {
  const url = new URL(
    sharedCameraUrl(
      "https://turboworld.vercel.app/?privacy=done",
      "tfl-JamCams_00001.06562",
    ),
  );
  assert.equal(url.searchParams.size, 1);
  assert.equal(readSharedCameraId(url.search), "tfl-JamCams_00001.06562");
  assert.equal(
    readSharedCameraId("?camera=https%3A%2F%2Fexternal.example%2Fstream"),
    undefined,
  );
  assert.equal(readSharedCameraId("?camera=" + "a".repeat(129)), undefined);
});

const view = {
  lon: -0.12345,
  lat: 51.5217,
  height: 96000,
  heading: 35,
  pitch: -78,
};
const area = { lat: 51.5, lon: -0.12, name: "London" };

test("a share link restores a pointed camera and its distinct flight scan center", () => {
  const url = new URL(
    sharedGlobeViewUrl(
      "https://turboworld.vercel.app/?unrelated=1",
      view,
      area,
    ),
  );
  assert.equal(url.searchParams.get("unrelated"), null);
  assert.deepEqual(readSharedGlobeView(url.search), {
    view,
    area: { ...area, name: "Shared scan area" },
  });
});

test("partial and out-of-range share coordinates leave normal startup intact", () => {
  for (const [key, value] of [
    ["lat", "91"],
    ["scanLon", ""],
    ["heading", "Infinity"],
    ["height", "0"],
    ["pitch", "hello"],
  ]) {
    const url = new URL(
      sharedGlobeViewUrl("https://turboworld.vercel.app", view, area),
    );
    url.searchParams.set(key, value);
    assert.equal(readSharedGlobeView(url.search), undefined, key);
  }
  assert.equal(readSharedGlobeView("?view=3d"), undefined);
});

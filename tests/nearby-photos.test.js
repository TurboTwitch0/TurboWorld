import test from "node:test";
import assert from "node:assert/strict";
import { nearbyPhotos } from "../src/nearbyPhotos.js";
import { publicCameras } from "../src/publicCameraDirectory.js";

const station = (id, lat, lon, url = id) =>
  ({ id, lat, lon, details: { mediaType: "snapshot", streamUrl: url } });

test("a failed polar photo offers a separate credited angle at the closest pin", () => {
  const pole = station("noaa-spo", -89.98, -24.8);
  const photos = [pole, ...publicCameras];
  const options = nearbyPhotos(pole, photos);
  assert.equal(options.length, 1);
  assert.equal(options[0].camera.id, "usap-aro");
  assert.equal(Math.round(options[0].distance), 2);
  assert.equal(nearbyPhotos(pole, photos, new Set(["usap-aro"]))[0].camera.id, "usap-darksector");
  assert.deepEqual(nearbyPhotos(structuredClone(pole), photos), []);
});

test("photo alternatives skip duplicates, occupied tiles, videos, unrelated subjects and distant roads", () => {
  const road = station("drivebc-1", 50, -120);
  const options = nearbyPhotos(road, [
    road,
    station("drivebc-2", 50, -120),
    station("drivebc-3", 50.01, -120, road.details.streamUrl),
    station("drivebc-4", 50.02, -120),
    station("noaa-brw", 50.03, -120),
    { id: "drivebc-5", lat: 50.04, lon: -120, details: { mediaType: "hls", streamUrl: "video" } },
    station("drivebc-6", 51, -120),
    station("drivebc-7", 50.05, -120),
    station("drivebc-8", 50.05, -120),
    station("drivebc-9", 50.045, -120),
  ], new Set(["drivebc-4"]));
  assert.deepEqual(options.map(o => o.camera.id), ["drivebc-9", "drivebc-7"]);
});

test("distance is geodesic across the dateline and the list stays short", () => {
  const island = station("geonet-coast", -25, 179.95);
  const photos = [island, ...[-179.98, 179.8, 179.75, 179.7, 179.79].map((lon, i) =>
    station("geonet-" + i, -25, lon))];
  const others = nearbyPhotos(island, photos);
  assert.equal(others.length, 3);
  assert.equal(others[0].camera.id, "geonet-0");
  assert.ok(others[0].distance < 8);
});

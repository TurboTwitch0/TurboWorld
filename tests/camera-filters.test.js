import test from "node:test";
import assert from "node:assert/strict";
import { cameraFilters, cameraSubject } from "../src/cameraFilters.js";
import { publicCameras } from "../src/publicCameraDirectory.js";
import { activitySourceKeys, exploreItems } from "../src/explorer.js";
import { parseWorkspace } from "../src/workspaceBackup.js";

test("every directory has an explicit camera subject, independent of playback status and name", () => {
  const nature = new Set(["eso","ismar","ingv","nps","jma","moej","jcg","dwd","npolar","usap","geoslope","arso"]);
  for (const camera of publicCameras) {
    assert.equal(cameraSubject(camera.id), nature.has(camera.details.network) ? "nature" : "roads", camera.id);
  }
  for (const id of ["geonet-example","noaa-spo","nature-sachatamia","live-jeju-witseoreum","live-alma-sky"])
    assert.equal(cameraSubject(id), "nature");
  for (const id of ["tfl-1234","caltrans-4-36","iowa-cbtv20"]) assert.equal(cameraSubject(id), "roads");
  for (const id of ["custom-nature","live-shibuya-crossing","some-park","live-naledi-dam"])
    assert.equal(cameraSubject(id), undefined);
});

test("nature and road searches stay within the right directory and polling scope", () => {
  assert.ok(exploreItems(publicCameras, { query: "nature washburn" }).length >= 2);
  assert.ok(exploreItems(publicCameras, { query: "roads H429F" }).some(c => c.id === "hktd-H429F"));
  assert.equal(exploreItems(publicCameras, { query: "roads washburn nps" }).length, 0);
  assert.deepEqual(activitySourceKeys("cameras", "nature", "all"), []);
  assert.deepEqual(activitySourceKeys("cameras", "roads", "all"), ["cameraLondon", "cameraCalifornia"]);
  assert.deepEqual(activitySourceKeys("cameras", "roads", "finland"), []);
});

test("old and new camera filter preferences round trip through the backup validator", () => {
  const read = cameraFilter => parseWorkspace(JSON.stringify({
    format: "TurboWorld workspace", version: 1, createdAt: "2026-12-30T00:00:00Z",
    data: { atlasOptions: { cameraFilter } },
  })).data.atlasOptions.cameraFilter;
  const ids = cameraFilters.map(type => type.id);
  assert.deepEqual(ids, ["live","streams","youtube","clips","snapshots","nature","roads","all"]);
  for (const id of ids) assert.equal(read(id), id);
  assert.throws(() => read("missing"), /atlasOptions/);
});

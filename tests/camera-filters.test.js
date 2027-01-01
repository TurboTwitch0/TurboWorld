import test from "node:test";
import assert from "node:assert/strict";
import { cameraFilters, cameraSubject, playbackCheckDate } from "../src/cameraFilters.js";
import { publicCameras, operatorPages } from "../src/publicCameraDirectory.js";
import { needsRegionalDirectory } from "../src/sharedGlobeView.js";
import { activitySourceKeys, exploreItems } from "../src/explorer.js";
import { parseWorkspace } from "../src/workspaceBackup.js";

test("a playback date only belongs to a tested video, in UTC", () => {
  const details = { mediaType: "hls", livePlaybackVerified: true, liveVerifiedAt: "2027-01-01T00:03:04Z" };
  assert.equal(playbackCheckDate({ details }), "1 Jan 2027");
  for (const changed of [
    { livePlaybackVerified:false }, { mediaType:"youtube", sourceLiveVerified:true },
    { mediaType:"snapshot" }, { liveVerifiedAt:"2027-02-31T23:59:59Z" },
    { liveVerifiedAt:"2027-01-01" }, { liveVerifiedAt:"invalid" },
    { liveVerifiedAt:undefined, catalogUpdatedAt:details.liveVerifiedAt },
  ]) assert.equal(playbackCheckDate({ details:{ ...details, ...changed } }), undefined);
  for (const camera of publicCameras) {
    const hasDate = Boolean(playbackCheckDate(camera));
    assert.equal(hasDate, camera.details.livePlaybackVerified === true, camera.id);
  }
});

test("camera links load the optional directory only for networks that need it", () => {
  for (const { id } of [...publicCameras, ...operatorPages])
    assert.equal(needsRegionalDirectory(id), true, id);
  for (const id of [undefined, null, "", "custom-1", "geonet-example", "noaa-spo", "live-jeju-road1100",
    "nature-sachatamia", "tfl-1234", "caltrans-4-36", "custom-eso-vlt1", "nps", "x-ingv-etna"])
    assert.equal(needsRegionalDirectory(id), false, id);
});

test("every directory has an explicit camera subject, independent of playback status and name", () => {
  const nature = new Set(["fweu","avwx","meteoswiss","eso","ismar","ingv","usgs","nps","jma","moej","jcg","dwd","metno","chmi","galicia","npolar","usap","geoslope","arso"]);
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

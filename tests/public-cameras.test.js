import test from "node:test";
import assert from "node:assert/strict";
import { publicCameras } from "../src/publicCameraDirectory.js";
import { cameraMarkers, viewsAtSite } from "../src/cameraSites.js";
import { exploreItems } from "../src/explorer.js";
import { readSharedCameraId, sharedCameraUrl } from "../src/sharedGlobeView.js";
import { parseWorkspace } from "../src/workspaceBackup.js";

const byId = new Map(publicCameras.map(c => [c.id, c]));
const hosts = {
  drivebc: "www.drivebc.ca", hktd: "tdcctv.data.one.gov.hk",
  irca: "www.vegagerdin.is", fintraffic: "weathercam.digitraffic.fi",
  qld: "cameras.qldtraffic.qld.gov.au", sdot: "61e0c5d388c2e.streamlock.net",
};

test("regional cameras use unique, unsigned HTTPS sources and stable share IDs", () => {
  const media = new Set();
  const counts = new Map();
  assert.equal(byId.size, publicCameras.length);
  assert.equal(new Set(publicCameras.map(c => c.title)).size, publicCameras.length);
  for (const c of publicCameras) {
    const d = c.details;
    const url = new URL(d.streamUrl);
    assert.equal(url.origin, "https://" + hosts[d.network]);
    assert.equal(url.href, url.origin + url.pathname);
    assert.match(url.pathname, /^\/[\w./-]+$/);
    assert.ok(!media.has(url.href), c.id);
    media.add(url.href);
    counts.set(d.network, (counts.get(d.network) || 0) + 1);
    assert.equal(c.kind, "cameras");
    assert.equal(c.id, d.network + "-" + d.code);
    assert.equal(c.id, readSharedCameraId(new URL(sharedCameraUrl("https://example.org", c.id)).search));
    assert.equal(d.site, d.network + ":" + c.lat + "," + c.lon);
    assert.ok(c.title && c.source && d.country && d.providerUrl === c.url);
    assert.doesNotMatch(c.description, /\b(None|undefined|null)\b/);
    assert.ok(Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180);
    assert.match(d.directoryDate, /^\d{4}-\d{2}-\d{2}$/);
  }
  for (const key of Object.keys(hosts)) assert.ok(counts.get(key) >= 100, key);
});

test("a directory entry is never playback proof and a snapshot is never live video", () => {
  const checked = new Set(["0230", "0261", "0302", "0303", "0389", "0432"]);
  for (const { id, details: d } of publicCameras) {
    if (d.network === "sdot") {
      assert.match(id, /^sdot-\d{4}$/); // Fixed city cameras only
      assert.equal(d.mediaType, "hls");
      assert.equal(d.playbackOnly, true);
      assert.match(d.streamUrl, /\.stream\/playlist\.m3u8$/);
      assert.equal(!!d.livePlaybackVerified, checked.has(d.code));
      if (d.livePlaybackVerified) {
        assert.ok(d.verificationMethod && Number.isFinite(Date.parse(d.liveVerifiedAt)));
        checked.delete(d.code);
      }
    } else {
      assert.equal(d.mode, "image");
      assert.equal(d.mediaType, "snapshot");
      assert.match(d.streamUrl, /\.jpg$/i);
      assert.ok(d.autoRefresh && d.refreshSeconds >= 120 && d.refreshSeconds <= 3600);
      assert.ok(!d.continuousLive && !d.isLive && !d.livePlaybackVerified && !d.providerFrameTime);
    }
  }
  assert.equal(checked.size, 0);
  assert.ok(!byId.has("fintraffic-C1453301"), "preserve the existing Tana Valley entry");
  assert.equal(byId.get("hktd-H429F").details.refreshSeconds, 120);
});

test("co-located cameras keep separate directions while sharing one selectable marker", () => {
  const ew = byId.get("sdot-0303");
  const ns = byId.get("sdot-0302");
  const other = byId.get("sdot-0261");
  const lists = [ns, other, ew];
  assert.deepEqual(cameraMarkers(lists), [ns, other]);
  assert.deepEqual(cameraMarkers(lists, ew.id), [ew, other]);
  assert.deepEqual(viewsAtSite(lists, ew), [ns, ew]);
  assert.deepEqual(viewsAtSite([other, ew], ew), []);
  const custom = { ...ew, id: "camera-custom-one", details: { mediaType: "snapshot" } };
  assert.deepEqual(cameraMarkers([...lists, custom, { ...custom, lat: Infinity }]), [ns, other, custom]);
  assert.deepEqual(viewsAtSite(lists, custom), []);
  const markers = cameraMarkers(publicCameras);
  assert.equal(markers.length, new Set(publicCameras.map(c => c.details.site)).size);
  assert.ok(markers.length < publicCameras.length);
});

test("find cameras by source, ID, accented place names and multiple words in any order", () => {
  for (const [query, id] of [["hktd-H429F", "hktd-H429F"], ["0261 Seattle", "sdot-0261"],
    ["sdot-0303", "sdot-0303"], ["IRCA almannaskard", "irca-almannaskard_1"]]) {
    const rows = exploreItems(publicCameras, {query});
    assert.ok(rows.some(c => c.id === id), query);
    if (query === id) assert.equal(rows[0].id, id);
  }
  assert.equal(exploreItems(publicCameras, {query: "H429F", onlySaved: true, watchIds: []}).length, 0);
});

test("wall settings and saved observations survive a regional camera round trip", () => {
  const selected = Object.keys(hosts).map(network => publicCameras.find(c => c.details.network === network));
  const ids = selected.map(c => c.id);
  const data = {wallIds: ids, watchIds: ids, watchRecords: Object.fromEntries(selected.map(c => [c.id, c]))};
  const file = {format: "TurboWorld workspace", version: 1, createdAt: "2026-12-30T00:00:00Z", data};
  assert.deepEqual(parseWorkspace(JSON.stringify(file)).data, data);
});

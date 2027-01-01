import test from "node:test";
import assert from "node:assert/strict";
import { reviewPlayback } from "../scripts/review_camera_playback.js";
import { publicCameras } from "../src/publicCameraDirectory.js";

function report(browser, ...ids) {
  const first = { width: 640, height: 360, seconds: 6, frames: 4, mse: browser === "chromium", session: "123/4" };
  const last = { ...first, seconds: 9, frames: 18, label: "Live HLS" };
  return {
    checkedAt: "2026-01-01T00:02:00+00:00", browser, pageErrors: [], pending: [], unverified: [],
    entries: ids.map(id => ({
      id, type: "hls", result: "advancing frames", label: "Live HLS", failures: [],
      published: publicCameras.find(c => c.id === id).details.streamUrl,
      opened: "2026-01-01T00:00:00+00:00",
      checked: browser === "webkit" ? "2026-01-01T00:01:45.325632+00:00" : "2026-01-01T00:01:04Z",
      first: { ...first }, last: { ...last },
    })),
  };
}

const id = "ismar-riva", other = "ingv-etna";

test("advancing frames without a clear CHART picture in both reports cannot certify Maryland", () => {
  const key = publicCameras.find(camera => camera.details.network === "mdsha").id;
  const a = report("chromium", key), b = report("webkit", key);
  assert.deepEqual(reviewPlayback(a, b).excluded, [key]);
  a.entries[0].trafficPicture = "clear";
  for (const picture of [undefined, "notice", "checking", "unchecked"]) {
    b.entries[0].trafficPicture = picture;
    assert.deepEqual(reviewPlayback(a, b), { eligible: {}, excluded: [key] });
  }
  b.entries[0].trafficPicture = "clear";
  assert.deepEqual(Object.keys(reviewPlayback(a, b).eligible), [key]);
});

test("a paired report uses the ID and current URL, even if playback order and transports differ", () => {
  const a = report("chromium", id, other), b = report("webkit", other, id);
  assert.deepEqual(reviewPlayback(a, b), {
    eligible: Object.fromEntries(a.entries.map(r => [r.id, {
      url: r.published, checked: "2026-01-01T00:01:45Z",
    }])),
    excluded: [],
  });
  b.entries[1].published = b.entries[0].published;
  assert.deepEqual(reviewPlayback(a, b).excluded, [id]);
  b.entries.pop();
  assert.deepEqual(reviewPlayback(a, b).excluded, [id]);
  b.unverified.push(other);
  assert.deepEqual(reviewPlayback(a, b).eligible, {});
});

test("stalls, fallback and counters spanning two media loads cannot qualify", () => {
  for (const change of [
    r => { r.result = "snapshot fallback"; },
    r => { r.last.session = "123/5"; },
    r => { delete r.first.session; delete r.last.session; },
    r => { r.first.mse = !r.last.mse; },
    r => { r.last.label = "Connecting"; },
    r => { r.label = "Snapshot"; },
    r => { r.last.width = 0; },
    r => { r.last.seconds = r.first.seconds + 2.5; },
    r => { r.last.frames = r.first.frames + 12; },
    r => { r.last.frames = Infinity; },
    r => { r.last = null; },
    r => { r.opened = r.checked; },
    r => { r.failures.push("HTTP 404"); },
  ]) {
    const a = report("chromium", id);
    change(a.entries[0]);
    assert.deepEqual(reviewPlayback(a, report("webkit", id)), { eligible: {}, excluded: [id] }, String(change));
  }
});

test("incomplete, duplicate and same-engine reports fail review", () => {
  const a = report("chromium", id), b = report("webkit", id);
  assert.throws(() => reviewPlayback(a, a), /webkit/);
  assert.throws(() => reviewPlayback(a, report("webkit", id, id)), /duplicate/);
  assert.throws(() => reviewPlayback({ ...a, pageErrors: ["error"] }, b), /chromium/);
  assert.throws(() => reviewPlayback(a, { ...b, pending: [other] }), /webkit/);
});

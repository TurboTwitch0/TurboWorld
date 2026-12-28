import test from "node:test";
import assert from "node:assert/strict";
import { videoFrames } from "../src/videoFrames.js";

test("only displayed frames count and working quality stats need no extra callbacks", () => {
  const tracker = videoFrames({
    getVideoPlaybackQuality: () => ({totalVideoFrames: 42, droppedVideoFrames: 7}),
    requestVideoFrameCallback: () => assert.fail("unnecessary callback"),
  });
  assert.equal(tracker.read(), 35);
  assert.equal(tracker.method, "getVideoPlaybackQuality");
  tracker.dispose();
  assert.equal(tracker.read(), undefined);
});

test("missing, broken and inconsistent counters use one outstanding compositor callback", () => {
  for (const stats of [undefined, () => { throw new Error("Unavailable"); },
    () => ({ totalVideoFrames: 4, droppedVideoFrames: 8 })]) {
    let queued, cancelled;
    let requests = 0;
    const tracker = videoFrames({
      getVideoPlaybackQuality: stats,
      requestVideoFrameCallback(callback) { queued = callback; return ++requests; },
      cancelVideoFrameCallback(id) { cancelled = id; },
    });
    assert.equal(tracker.read(), 0);
    assert.equal(tracker.read(), 0);
    assert.equal(requests, 1);
    assert.equal(tracker.method, "requestVideoFrameCallback");
    queued(100, { presentedFrames: 32 });
    assert.equal(tracker.read(), 32);
    tracker.dispose();
    assert.equal(cancelled, 2);
    queued(200, { presentedFrames: 42 });
    assert.equal(tracker.read(), undefined);
  }
  assert.equal(videoFrames({}).read(), undefined);
});

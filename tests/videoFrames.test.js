import test from "node:test";
import assert from "node:assert/strict";
import { captureRateLimit, displayedFrames, videoFrames } from "../src/videoFrames.js";

test("a canvas recording cannot use dropped frames or unsupported counters as new pictures", () => {
  const read = (totalVideoFrames, droppedVideoFrames) => displayedFrames({
    getVideoPlaybackQuality: () => ({ totalVideoFrames, droppedVideoFrames }),
  });
  assert.equal(read(12, 1), 11);
  assert.equal(read(14, 3), 11);
  assert.equal(read(15, 3), 12);
  for (const values of [[1, -1], [1, 2], [NaN, 0], [1.5, 0], [Infinity, 1], [7, undefined]])
    assert.equal(read(...values), undefined);
  assert.equal(displayedFrames({}), undefined);
  assert.equal(displayedFrames({ getVideoPlaybackQuality() { throw new Error("unsupported"); } }), undefined);
});

test("limit only a demanding HD recording on a constrained or dropping player", () => {
  const hd = { width:1280, height:720, frameRate:30 };
  const dropping = { totalVideoFrames:100, droppedVideoFrames:11 };
  assert.equal(captureRateLimit(hd, 2), 20);
  assert.equal(captureRateLimit(hd, 4), 24);
  assert.equal(captureRateLimit(hd, 8, dropping), 20);
  assert.equal(captureRateLimit(hd, 8), undefined);
  assert.equal(captureRateLimit(hd, 8, {totalVideoFrames:4,droppedVideoFrames:3}), undefined);
  assert.equal(captureRateLimit(hd, 8, {totalVideoFrames:40,droppedVideoFrames:41}), undefined);
  assert.equal(captureRateLimit({...hd,frameRate:15}, 1, dropping), undefined);
  assert.equal(captureRateLimit({width:640,height:360,frameRate:30}, 2), undefined);
  assert.equal(captureRateLimit({}, 1), undefined);
});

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

test("a returning picture wakes a stalled reader once without a compositor loop", () => {
  let queued, requests = 0, cancelled;
  const seen = [];
  const counter = videoFrames({
    requestVideoFrameCallback(fn) { queued = fn; return ++requests; },
    cancelVideoFrameCallback(id) { cancelled = id; },
  }, () => seen.push(counter.read()));
  assert.equal(counter.read(), 0);
  queued(10, { presentedFrames: 3 });
  assert.deepEqual(seen, [3]);
  assert.equal(requests, 1);
  for (const count of [3, undefined, -1, 0.5, 1]) {
    assert.equal(counter.read(), 3);
    queued(100, { presentedFrames: count });
  }
  assert.deepEqual(seen, [3]);
  // An actual counter reset establishes a new baseline but isn't progress.
  assert.equal(counter.read(), 1);
  queued(200, { presentedFrames: 2 });
  assert.deepEqual(seen, [3, 2]);
  assert.equal(requests, 7);
  assert.equal(counter.read(), 2);
  counter.dispose();
  assert.equal(cancelled, 8);
  queued(300, { presentedFrames: 3 });
  assert.deepEqual(seen, [3, 2]);
});

test("a regressing decoder counter switches to independent presentation evidence", () => {
  const counts = [33, 71, 10, 14];
  let callback;
  const counter = videoFrames({
    getVideoPlaybackQuality: () => ({ totalVideoFrames: counts.shift(), droppedVideoFrames: 0 }),
    requestVideoFrameCallback(fn) { callback = fn; return 1; },
    cancelVideoFrameCallback() {},
  });
  assert.equal(counter.read(), 33);
  assert.equal(counter.read(), 71);
  assert.equal(counter.read(), 0);
  assert.equal(counter.method, "requestVideoFrameCallback");
  assert.equal(counter.read(), 0);
  assert.deepEqual(counts, [14]);
  callback(1000, { presentedFrames: 92 });
  assert.equal(counter.read(), 92);
  assert.equal(counter.read(), 92);
  callback(2000, { presentedFrames: 99 });
  assert.equal(counter.read(), 99);
  counter.dispose();
});

test("a lower counter alone cannot confirm live playback without compositor support", () => {
  const counts = [71, 10, 14, 72];
  const counter = videoFrames({
    getVideoPlaybackQuality: () => ({ totalVideoFrames: counts.shift(), droppedVideoFrames: 0 }),
  });
  assert.deepEqual(counts.slice().map(() => counter.read()), [71, undefined, undefined, 72]);
});

test("a stationary count with a moving clock requires fresh compositor evidence", () => {
  let deliver, requests = 0;
  const player = {
    currentTime: 10,
    getVideoPlaybackQuality: () => ({ totalVideoFrames: 64, droppedVideoFrames: 2 }),
    requestVideoFrameCallback(fn) { deliver = fn; return ++requests; },
  };
  const counter = videoFrames(player);
  assert.equal(counter.read(), 62);
  player.currentTime += 1;
  assert.equal(counter.read(), 62);
  assert.equal(requests, 0);
  player.currentTime += 0.5;
  assert.equal(counter.read(), 0);
  assert.equal(counter.method, "requestVideoFrameCallback");
  player.currentTime += 5;
  assert.equal(counter.read(), 0);
  assert.equal(requests, 1);
  deliver(1000, {presentedFrames: 94});
  assert.equal(counter.read(), 94);
  counter.dispose();
});

test("a paused or seeking video doesn't treat a time jump as a broken counter", () => {
  const player = {
    currentTime: 10,
    getVideoPlaybackQuality: () => ({ totalVideoFrames: 0, droppedVideoFrames: 0 }),
    requestVideoFrameCallback() { assert.fail("unnecessary callback"); },
  };
  const counter = videoFrames(player);
  assert.equal(counter.read(), 0);
  for (const state of ["paused", "seeking"]) {
    player[state] = true;
    player.currentTime += 20;
    assert.equal(counter.read(), 0);
    player[state] = false;
    player.currentTime += 0.1;
    assert.equal(counter.read(), 0);
  }
  counter.dispose();
});

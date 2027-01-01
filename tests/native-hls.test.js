import test from "node:test";
import assert from "node:assert/strict";
import { atNativeLiveEnd, limitIsmarTile, nativeHlsFirst, nativeGarrVideo, nativeLiveWindow } from "../src/nativeHls.js";
import { publicCameras } from "../src/publicCameraDirectory.js";

test("only compact Linux WebKit ISMAR tiles with the known two resolutions cap the video level", () => {
  const linux = {platform:"Linux x86_64", userAgent:"Macintosh Version/26 Safari/605.1.15"};
  const levels = [{width:640, height:360}, {width:1280, height:720}];
  const camera = publicCameras.find(c => c.id === "ismar-west");
  assert.ok(limitIsmarTile(camera, linux, true, levels));
  assert.ok(!limitIsmarTile(camera, linux, false, levels));
  assert.ok(!limitIsmarTile(structuredClone(camera), linux, true, levels));
  for (const profile of [{platform:"iPhone"}, {platform:"MacIntel"}, {platform:"Win32"},
    {userAgent:"Chrome/140 Safari/537.36"}, {userAgent:"Android Safari/537.36"}, {userAgent:"Firefox/128"}])
    assert.ok(!limitIsmarTile(camera, {...linux,...profile}, true, levels));
  for (const other of [[], levels.slice(0, 1), [...levels].reverse(), [...levels, levels[1]]])
    assert.ok(!limitIsmarTile(camera, linux, true, other));
  assert.ok(!limitIsmarTile(publicCameras.find(c => c.id === "ingv-etna"), linux, true, levels));
});

test("only registered GARR stations on native-only Linux WebKit use their matching video rendition", () => {
  const linux = {userAgent:"Macintosh Version/26 Safari/605.1.15",platform:"Linux x86_64",mse:false,managed:false};
  for (const id of ["ingv-etna","ingv-eolie","ismar-riva","ismar-west","ismar-south","ismar-underwater"]) {
    const cnr = id.startsWith("ismar-");
    const camera = publicCameras.find(c => c.id === id);
    const url = camera.details.streamUrl;
    assert.equal(nativeGarrVideo(camera, linux, true), new URL(cnr ? "0.m3u8" : "1.m3u8", url).href);
    assert.equal(nativeGarrVideo(camera, linux, false), new URL(cnr ? "1.m3u8" : "2.m3u8", url).href);
    for (const change of [{mse:true}, {managed:true}, {platform:"iPhone"}, {platform:"MacIntel"},
      {userAgent:"iPhone"}, {userAgent:"Android"}, {userAgent:"Chrome"}])
      assert.equal(nativeGarrVideo(camera, {...linux, ...change}, true), undefined);
    assert.equal(nativeGarrVideo(structuredClone(camera), linux, false), undefined);
  }
  for (const camera of publicCameras.filter(c => !["ingv", "ismar"].includes(c.details.network) || c.details.mediaType !== "hls"))
    assert.equal(nativeGarrVideo(camera, linux, false), undefined);
});

test("native playback needs a fresh window only when paused on a finite live edge", () => {
  const edge = { paused:true, duration:11.013, currentTime:11.015 };
  assert.equal(atNativeLiveEnd(edge), true);
  for (const change of [{paused:false}, {duration:Infinity}, {duration:NaN}, {currentTime:4},
    {currentTime:0, duration:0.5}, {duration:0}]) {
    assert.equal(atNativeLiveEnd({...edge, ...change}), false);
  }
});

test("Linux WebKit uses MSE for reconnections without changing Safari or native-only playback", () => {
  const webkit = {userAgent:"Macintosh Version/26.5 Safari/605.1.15", platform:"Linux x86_64",
    managed:true, mse:true, touchPoints:0};
  assert.equal(nativeHlsFirst(webkit),false);
  assert.equal(nativeHlsFirst({...webkit, managed:false}),false);
  assert.equal(nativeHlsFirst({...webkit, mse:false}),false);
  assert.equal(nativeHlsFirst({...webkit, platform:"Linux aarch64"}),false);
  assert.equal(nativeHlsFirst({...webkit, managed:false, mse:false}),true);
  assert.equal(nativeHlsFirst({...webkit, platform:"MacIntel", managed:false}),true);
  assert.equal(nativeHlsFirst({...webkit, platform:"MacIntel", touchPoints:5}),true);
  assert.equal(nativeHlsFirst({...webkit, platform:"iPhone", userAgent:"iPhone"}),true);
  assert.equal(nativeHlsFirst({...webkit, platform:"MacIntel", userAgent:"Macintosh Mobile Safari/605", managed:false, touchPoints:5}),true);
  assert.equal(nativeHlsFirst({...webkit, platform:"MacIntel", userAgent:"Chrome/150 Safari/537.36", managed:false}),false);
  assert.equal(nativeHlsFirst({...webkit, userAgent:"Android Chrome/150 Safari/537.36", managed:false}),false);
});

function sample(currentTime, duration, end = currentTime, start = 0) {
  return { currentTime, duration, seekable: { length: 1, start: () => start, end: () => end } };
}

test("native HLS recognizes unlimited duration and a sliding window", () => {
  const live = nativeLiveWindow(false);
  assert.equal(live({ duration: Infinity, seekable: { length: 0 } }), true);
  assert.equal(live(sample(6, 12, 12, 2)), false);
  assert.equal(live(sample(7, 13, 13, 2.4)), false);
  assert.equal(live(sample(8, 14, 14, 3)), true);
});

test("a verified WebKit stream needs sustained duration and seekable growth at the playing edge", () => {
  const verified = nativeLiveWindow(true);
  const unknown = nativeLiveWindow(false);
  const samples = [8.8, 9.5, 10.3, 11.1].map((t) => sample(t, t - 0.23));
  assert.deepEqual(samples.map(verified), [false, false, false, true]);
  assert.deepEqual(samples.map(unknown), [false, false, false, false]);
});

test("native HLS cannot infer a live broadcast from fixed clips, seek jumps or partial downloads", () => {
  for (const sequence of [
    [1, 2, 3, 4, 5, 6].map((t) => sample(t, 6)),
    [1, 2, 3, 4, 5].map((t) => sample(t, t + 12, t + 12)),
    [2, 2.1, 2.2, 2.3, 2.4].map((t) => sample(t, t)),
    [sample(1, 1), sample(2, 2), { ...sample(23, 23), seeking: true }, sample(24, 24), sample(25, 25)],
    [sample(1, 1), sample(2, 2), sample(3, 3), sample(1, 1), sample(2, 2)],
    [1, 2, 3, 4].map((t) => sample(t, NaN)),
    [1, 2, 3, 4].map((t) => ({ ...sample(t, t), seekable: { length: 0 } })),
  ]) {
    const detect = nativeLiveWindow(true);
    assert.ok(sequence.every((value) => !detect(value)));
  }
});

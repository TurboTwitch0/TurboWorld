import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { roadPlaylistWindow, studioPlaylistWindow } from "../src/roadPlaylist.js";
import { iowaCameras, iowaReserves, iowaSnapshots, isIowaRoad } from "../src/iowaCameras.js";
import { publicCameras } from "../src/publicCameraDirectory.js";

const url = "https://wzmedia.dot.ca.gov/D3/test.stream/playlist.m3u8";
const master = (target = "chunklist_w789.m3u8") =>
  "#EXTM3U\r\n#EXT-X-STREAM-INF:BANDWIDTH=512000\r\n" + target + "\r\n";
const media = n => "#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXT-X-MEDIA-SEQUENCE:" + n + "\n#EXTINF:3,\nsegment.ts\n";

function mock(t, responses, create = () => roadPlaylistWindow(url)) {
  let time = 100;
  t.mock.method(performance, "now", () => time);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (href, options) => {
    calls.push({href, options});
    return new Response(responses.shift());
  });
  const check = create();
  async function step(ms) {
    time += ms;
    const result = check.advancing();
    await setImmediate();
    return result;
  }
  return { calls, step, check };
}

test("Iowa road video and fallback must belong to the same published camera", () => {
  assert.equal(new Set(iowaCameras.map(camera => camera.id)).size, 6);
  assert.deepEqual([...iowaReserves], ["iowa-d2tv02", "iowa-cbtv01", "iowa-ictv17"]);
  assert.equal(iowaCameras.filter(camera => !iowaReserves.has(camera.id)).length, 3);
  for (const camera of iowaCameras) {
    assert.equal(isIowaRoad(camera), true);
    const code = camera.id.slice("iowa-".length);
    const { streamUrl, snapshotUrl } = camera.details;
    assert.equal(new URL(streamUrl).origin, "https://video.iowadot.gov");
    assert.ok(streamUrl.endsWith("/" + code + "lb/playlist.m3u8"));
    assert.equal(snapshotUrl, "https://atmsqf.iowadot.gov/SNAPSHOTS/PUBLIC/Metro/" + code + "hd.jpeg");
    assert.equal(isIowaRoad({ ...camera, source: "Your camera" }), false);
    assert.equal(isIowaRoad({ ...camera, details: { ...camera.details, snapshotUrl: "https://example.org/a.jpg" } }), false);
    assert.equal(roadPlaylistWindow(streamUrl + "?other"), undefined);
    assert.equal(roadPlaylistWindow(streamUrl.replace(code, "other")), undefined);
  }
});

test("a saved US 30 camera remains at Blair when a different bridge becomes a video reserve", () => {
  const camera = iowaSnapshots.find(item => item.id === "iowa-d4tv03");
  assert.equal(camera.title, "US 30 · Missouri River");
  assert.deepEqual([camera.lat, camera.lon], [41.550951, -96.099711]);
  assert.equal(camera.details.streamUrl, "https://atmsqf.iowadot.gov/SNAPSHOTS/PUBLIC/Metro/d4tv03hd.jpeg");
  assert.equal(camera.details.mediaType, "snapshot");
  assert.equal(camera.details.autoRefresh, true);
  assert.ok(!camera.details.continuousLive && !camera.details.livePlaybackVerified);
  assert.equal(isIowaRoad(camera), false);
  assert.ok(!iowaReserves.has(camera.id));
  assert.equal(iowaCameras.find(c => c.id === "iowa-cbtv01").title, "I-80 · Missouri River");
});

test("a native Iowa window requires the exact operator playlist and a rising sequence", async t => {
  const source = iowaCameras[0].details.streamUrl;
  const { calls, step, check } = mock(t, [master("stream.m3u8"), media(40), media(40), media(41)],
    () => roadPlaylistWindow(source));
  assert.equal(await step(0), false);
  assert.equal(await step(3000), false);
  assert.equal(await step(3000), false);
  assert.equal(await step(1), true);
  const child = new URL("stream.m3u8", source).href;
  assert.deepEqual(calls.map(c => c.href), [source, child, child, child]);
  check.dispose();
});

for (const [id, variant] of [
  ["iowa-bntv01", "stream.m3u8"], ["vegvesen-0329007_1", "hls_1_stream_1_orig.m3u8"],
  ["ingv-etna", "1.m3u8"], ["ingv-eolie", "2.m3u8"],
  ["sdot-0261", "chunklist_w987.m3u8"],
  ["mdsha-000109f6004b00a6004af03676235daa", "chunklist_w409991311.m3u8"],
]) {
  const camera = publicCameras.find(c => c.id === id);
  const source = camera.details.streamUrl;

  test(id + " requires a published variant and two increasing sequence samples", async t => {
    assert.equal(roadPlaylistWindow(source), undefined);
    assert.equal(roadPlaylistWindow(source + "?changed", camera), undefined);
    assert.equal(roadPlaylistWindow(source, structuredClone(camera)), undefined);
    const { calls, step, check } = mock(t, [master(variant), media(11), media(11), media(12)],
      () => roadPlaylistWindow(source, camera));
    assert.equal(await step(0), false);
    assert.equal(await step(3000), false);
    assert.equal(await step(3000), false);
    assert.equal(await step(10), true);
    const child = new URL(variant, source).href;
    assert.deepEqual(calls.map(c => c.href), [source, child, child, child]);
    check.dispose();
  });

  test(id + " never follows an off-origin child", async t => {
    const { calls, step, check } = mock(t, [master("https://example.org/" + variant)],
      () => roadPlaylistWindow(source, camera));
    assert.equal(await step(0), false);
    assert.deepEqual(calls.map(c => c.href), [source]);
    check.dispose();
  });
}

for (const [id, file, excluded] of [
  ["ingv-eolie","1.m3u8","0.m3u8"], ["ingv-etna","2.m3u8","0.m3u8"],
  ["ismar-south","0.m3u8","2.m3u8"], ["ismar-riva","1.m3u8","2.m3u8"],
]) {
  test("fixed GARR playback checks the actual " + id + " " + file + " video track", async t => {
    const camera = publicCameras.find(c => c.id === id);
    const url = camera.details.streamUrl;
    const track = new URL(file, url).href;
    for (const other of [excluded,"3.m3u8","//example.org/1.m3u8",file+"?x"])
      assert.equal(roadPlaylistWindow(url, camera, new URL(other, url).href), undefined);
    assert.equal(roadPlaylistWindow(url, structuredClone(camera), track), undefined);
    const { calls, step, check } = mock(t, [media(8), media(9)], () => roadPlaylistWindow(url, camera, track));
    assert.equal(await step(0), false);
    assert.equal(await step(3000), false);
    assert.equal(await step(10), true);
    assert.deepEqual(calls.map(c => c.href), [track, track]);
    check.dispose();
  });
}

test("ISMAR's track 0 can prove a live window with a published video resolution", async t => {
  const camera = publicCameras.find(c => c.id === "ismar-south");
  const url = camera.details.streamUrl;
  const video = master("0.m3u8").replace("512000", '911900,RESOLUTION=640x360,CODECS="avc1.64001e"');
  assert.equal(roadPlaylistWindow(url, structuredClone(camera)), undefined);
  const { calls, step, check } = mock(t, [video, media(0), media(1)], () => roadPlaylistWindow(url, camera));
  assert.equal(await step(0), false);
  assert.equal(await step(3000), false);
  assert.equal(await step(10), true);
  const track = new URL("0.m3u8", url).href;
  assert.deepEqual(calls.map(c => c.href), [url, track, track]);
  check.dispose();
});

for (const bad of [master("0.m3u8"), master("//example.org/0.m3u8").replace("512000", "512000,RESOLUTION=640x360")]) {
  test("ISMAR ignores an unknown or external GARR track: " + bad.split("\n")[2].trim(), async t => {
    const camera = publicCameras.find(c => c.id === "ismar-south");
    const url = camera.details.streamUrl;
    const { calls, step, check } = mock(t, [bad], () => roadPlaylistWindow(url, camera));
    assert.equal(await step(0), false);
    assert.deepEqual(calls.map(c => c.href), [url]);
    check.dispose();
  });
}

test("a GARR TV audio variant cannot establish a live video window", async t => {
  const camera = publicCameras.find(c => c.id === "ingv-etna");
  const url = camera.details.streamUrl;
  const { calls, step, check } = mock(t, [master("0.m3u8")], () => roadPlaylistWindow(url, camera));
  assert.equal(await step(0), false);
  assert.deepEqual(calls.map(c => c.href), [url]);
  check.dispose();
});

test("a substituted Iowa child playlist is never followed", async t => {
  const { calls, step } = mock(t, [master("../stream.m3u8")],
    () => roadPlaylistWindow(iowaCameras[0].details.streamUrl));
  assert.equal(await step(0), false);
  assert.equal(calls.length, 1);
});

test("a native Caltrans window needs a moving sequence on the same media playlist", async t => {
  const {calls, step, check} = mock(t, [master(), media(80), media(80), media(81)]);
  assert.equal(await step(0), false);
  assert.equal(check.targetSeconds, 0);
  assert.equal(await step(2999), false);
  assert.equal(calls.length, 2);
  assert.equal(await step(1), false);
  assert.equal(await step(3000), false);
  assert.equal(await step(1), true);
  assert.equal(check.targetSeconds, 3);
  assert.equal(await step(30000), true);
  const child = url.replace("playlist.m3u8", "chunklist_w789.m3u8");
  assert.deepEqual(calls.map(c => c.href), [url, child, child, child]);
  for (const {options} of calls) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
  }
  check.dispose();
  assert.equal(check.advancing(), false);
});

const studio = "https://play.video.serverroom.net/o/wowza4/wlngstudiowebcam/livestream/playlist.m3u8";
test("the official studio playlist needs an advancing sequence from the same child", async t => {
  const variant = "main_stream.m3u8?s=0123456789abcdef12345678";
  const {calls, step} = mock(t, [master(variant),media(16),media(16),media(17)], () => studioPlaylistWindow(studio));
  assert.equal(await step(0),false);
  assert.equal(await step(3000),false);
  assert.equal(await step(3000),false);
  assert.equal(await step(1),true);
  const child = new URL(variant, studio).href;
  assert.deepEqual(calls.map(c => c.href),[studio,child,child,child]);
  assert.ok(calls.every(c => c.options.credentials === "omit" && c.options.redirect === "error"));
});

test("the studio check rejects unrelated hosts and unconstrained query strings", async t => {
  assert.equal(studioPlaylistWindow(url),undefined);
  assert.equal(studioPlaylistWindow(studio.replace(".net/",".net.example/")),undefined);
  const {calls, step} = mock(t, [master("main_stream.m3u8?s=0123456789abcdef&extra=1"),
    master("../main_stream.m3u8"),master("https://example.org/main_stream.m3u8")], () => studioPlaylistWindow(studio));
  for (let i=0;i<5;i++) assert.equal(await step(13000),false);
  assert.deepEqual(calls.map(c => c.href),[studio,studio,studio]);
});

test("the playlist check refuses unrelated hosts, arbitrary variants and redirects", async t => {
  assert.equal(roadPlaylistWindow(url.replace(".gov/", ".gov.example.org/")), undefined);
  const {calls, step} = mock(t, [master("https://example.org/x.m3u8"), master("../x.m3u8"), master("//example.org/z")]);
  for (let i = 0; i < 5; ++i) assert.equal(await step(13000), false);
  assert.deepEqual(calls.map(c => c.href), [url, url, url]);
});

test("ended, on-demand and expired playlists are never live", async t => {
  const {calls, step} = mock(t, [master(), media(2), media(3) + "#EXT-X-ENDLIST\n", media(4) + "#EXT-X-PLAYLIST-TYPE:VOD\n"]);
  for (let i = 0; i < 6; ++i) assert.equal(await step(13000), false);
  assert.equal(calls.length, 4);
});

test("disposing a source aborts the metadata request", async t => {
  let request;
  t.mock.method(globalThis, "fetch", (_url, {signal}) => new Promise((_, reject) => {
    request = signal;
    signal.addEventListener("abort", () => reject(signal.reason));
  }));
  const window = roadPlaylistWindow(url);
  assert.equal(window.advancing(), false);
  window.dispose();
  assert.equal(request.aborted, true);
  await setImmediate();
  assert.equal(window.advancing(), false);
});

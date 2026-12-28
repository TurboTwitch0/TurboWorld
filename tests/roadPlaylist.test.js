import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { roadPlaylistWindow } from "../src/roadPlaylist.js";

const url = "https://wzmedia.dot.ca.gov/D3/test.stream/playlist.m3u8";
const master = (target = "chunklist_w789.m3u8") =>
  "#EXTM3U\r\n#EXT-X-STREAM-INF:BANDWIDTH=512000\r\n" + target + "\r\n";
const media = n => "#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXT-X-MEDIA-SEQUENCE:" + n + "\n#EXTINF:3,\nsegment.ts\n";

function mock(t, responses) {
  let time = 100;
  t.mock.method(Date, "now", () => time);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (href, options) => {
    calls.push({href, options});
    return new Response(responses.shift());
  });
  const check = roadPlaylistWindow(url);
  async function step(ms) {
    time += ms;
    const result = check.advancing();
    await setImmediate();
    return result;
  }
  return { calls, step, check };
}

test("a native Caltrans window needs a moving sequence on the same media playlist", async t => {
  const {calls, step, check} = mock(t, [master(), media(80), media(80), media(81)]);
  assert.equal(await step(0), false);
  assert.equal(await step(2999), false);
  assert.equal(calls.length, 2);
  assert.equal(await step(1), false);
  assert.equal(await step(3000), false);
  assert.equal(await step(1), true);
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

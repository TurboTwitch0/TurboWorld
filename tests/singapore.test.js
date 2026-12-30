import assert from "node:assert/strict";
import test from "node:test";
import { ltaCameras, ltaIndex, singaporeReader } from "../src/singaporeCameras.js";

const at = Date.parse("2026-12-30T17:56:00+08:00");
const now = () => at;
const station = "lta-2701";
const listing = ltaCameras.get(station).listing;
const image = "https://images.data.gov.sg/api/traffic-images/2026/12/02724bbf-0dc4-4e92-873f-85d88c372220.jpg";
const row = { camera_id:"2701", timestamp:"2026-12-30T17:51:28+08:00", image,
  location:{ latitude:1.447023728, longitude:103.7716543 } };
function approved(cameras, timestamp="2026-12-30T17:56:00+08:00") {
  return Response.json({ api_info:{ status:"healthy" }, items:[{ timestamp, cameras }] });
}
const signal = () => new AbortController().signal;

test("Singapore traffic pages rotate camera IDs, the picture keeps its own time", async () => {
  const calls = [];
  const read = singaporeReader(async (url, options) => {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    calls.push(url);
    if (calls.length === 1) return approved([{ ...row, camera_id:"2702" }]);
    return approved([row], "2026-12-30T17:53:59+08:00");
  }, now);
  const { frame } = await read(station, listing, signal());
  assert.deepEqual(frame, { time:"2026-12-30T09:51:28.000Z", url:image });
  assert.deepEqual(calls, [ltaIndex, ltaIndex + "?date_time=2026-12-30T17%3A54%3A00%2B08%3A00"]);
  await read(station, listing, signal());
  assert.equal(calls.length, 2);
});

test("Singapore images require matching locations, timestamps and exact hosted image paths", async () => {
  for (const cameras of [
    [row, row], [{ ...row, location:{ latitude:1.34, longitude:103.77 } }],
    [{...row, timestamp:"2026-12-30T17:30:59+08:00"}],
    [{...row, timestamp:"2026-12-30T17:58:00+08:00"}],
    [{...row, timestamp:"2026-12-30T17:49:59"}],
    ...[image + "?redirect=1", image.replace(".sg/",".sg.example/"), image.replace("2026",".."),
      image.replace("https:", "http:")].map(url => [{...row,image:url}]),
  ]) {
    const read = singaporeReader(async () => approved(cameras), now);
    await assert.rejects(read(station, listing, signal()), /Invalid Singapore traffic photo/);
  }
  const read = singaporeReader(async () => { throw new Error("unexpected request"); }, now);
  await assert.rejects(read(station, listing + "x", signal()), /Unknown/);
  await assert.rejects(read("lta-2702", listing, signal()), /Unknown/);
});

test("an eight-camera wall shares at most five small indexes even if the station is absent", async () => {
  let requests = 0;
  const read = singaporeReader(async url => {
    requests++;
    const time = new URL(url).searchParams.get("date_time") || undefined;
    return approved([], time);
  }, now);
  const results = await Promise.allSettled([...ltaCameras].map(([id, data]) => read(id, data.listing, signal())));
  assert.equal(results.length, 8);
  assert.ok(results.every(r => r.status === "rejected" && r.reason.message.includes("No recent photo")));
  assert.equal(requests, 5);
});

test("leaving a wall aborts a Singapore listing only after the last consumer closes", async () => {
  const first = new AbortController(), last = new AbortController();
  let upstream;
  const read = singaporeReader((_, opt) => new Promise((_, reject) => {
    upstream = opt.signal;
    upstream.addEventListener("abort", () => reject(upstream.reason));
  }), now);
  const one = read(station, listing, first.signal);
  const two = read(station, listing, last.signal);
  first.abort();
  await assert.rejects(one, { name:"AbortError" });
  assert.equal(upstream.aborted, false);
  last.abort();
  await assert.rejects(two, { name:"AbortError" });
  assert.equal(upstream.aborted, true);
});

test("a Singapore rate limit covers the whole station group, even after remounting", async t => {
  let elapsed = 100, calls = 0;
  t.mock.method(performance, "now", () => elapsed);
  const read = singaporeReader(async () => {
    if (++calls === 1) return new Response(null, {status:429, headers:{"Retry-After":"70"}});
    return approved([row]);
  }, now);
  assert.equal((await read(station, listing, signal())).response.status, 429);
  elapsed += 69_000;
  await assert.rejects(read("lta-2702", ltaCameras.get("lta-2702").listing, signal()), /Waiting/);
  assert.equal(calls, 1);
  elapsed += 1_000;
  assert.equal((await read(station, listing, signal())).frame.url, image);
  assert.equal(calls, 2);
});

test("a new request after cancellation cannot be orphaned by the old request finishing", async () => {
  let rejectFirst;
  let calls = 0;
  const read = singaporeReader(async () => {
    if (++calls === 1) return new Promise((_,reject) => { rejectFirst = reject; });
    return approved([row]);
  }, now);
  const first = new AbortController();
  const pending = read(station, listing, first.signal);
  first.abort();
  await assert.rejects(pending, { name:"AbortError" });
  const fresh = read(station, listing, signal());
  rejectFirst(new Error("Cancelled by the browser"));
  assert.equal((await fresh).frame.url, image);
  assert.equal((await read(station, listing, signal())).frame.url, image);
  assert.equal(calls, 2);
});

test("a camera time must still be valid on arrival, not only when the request started", async () => {
  let readAt = at;
  const read = singaporeReader(async () => {
    readAt += 15_000;
    return approved([{ ...row, timestamp:"2026-12-30T17:31:05+08:00" }]);
  }, () => readAt);
  await assert.rejects(read(station, listing, signal()));
});

test("reject damaged, oversized or mistyped Singapore listings before choosing any image", async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(100_001)); },
    cancel() { cancelled = true; },
  });
  for (const response of [
    Response.json({ api_info:{ status:"unhealthy" }, items:[] }),
    new Response("{}", { headers:{ "content-type":"application/jsonp" } }),
    new Response(stream, { headers:{ "content-type":"application/json" } }),
  ]) {
    const read = singaporeReader(async () => response, now);
    await assert.rejects(read(station, listing, signal()));
  }
  assert.equal(cancelled, true);
});

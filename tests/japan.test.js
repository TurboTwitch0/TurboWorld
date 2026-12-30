import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../api/japan.js";
import { japanFrame, japanStations } from "../lib/japanImages.js";
import { requestStationFrame } from "../src/stationPhotos.js";

const jma = "jma-10401", lake = "moej-113";
const at = Date.parse("2026-12-30T04:26:00Z");
const current = "20261230131600";
const frame = 'file_array[0]="../camera/104_82002710/' + current + '.jpg";';
const scenery = '<img src="./camera_img/113_c/image/2026/12/30/NCS20261230130026080.jpg">';
const html = page => new Response(page, { headers: { "Content-Type": "text/html; charset=utf-8" } });
async function call(handler, id = jma, method = "GET") {
  const res = { headers: {}, setHeader(name, value) { this.headers[name] = value; },
    end(body) { if (body) this.payload = JSON.parse(body); } };
  await handler({ url: "/api/japan?station=" + id, method }, res);
  return res;
}

test("official Japanese capture times use JST, including day rollover, and never guess the latest filename", () => {
  const station = japanStations.get(jma);
  assert.deepEqual(japanFrame(station, current, at), {
    time: "2026-12-30T04:16:00.000Z",
    url: "https://www.data.jma.go.jp/vois/data/obs/camera/104_82002710/20261230131600.jpg",
  });
  const midnight = Date.parse("2027-01-01T00:01:00+09:00");
  const park = japanStations.get(lake);
  assert.deepEqual(japanFrame(park, "20270101000003015", midnight), {
    time: "2026-12-31T15:00:03.000Z",
    url: "https://www.sizenken.biodic.go.jp/camera_img/113_c/image/2027/01/01/NCS20270101000003015.jpg",
  });
  for (const invalid of [123, null, "", current + "z", "20261230134000", "20261230123000", "20261231130000"])
    assert.throws(() => japanFrame(station, invalid, at));
  assert.throws(() => japanFrame(park, "20261230094500123", at));
  assert.throws(() => japanFrame(station, "20260231070000", Date.parse("2026-03-03T07:05:00+09:00")));
});

test("the listing handler returns a stamp, never markup or an operator-supplied URL", async () => {
  const seen = [];
  let time = at;
  const handler = createHandler((url, options) => {
    seen.push(url);
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    return html(url.includes("jma.go.jp") ? frame : scenery);
  }, () => time);
  const [reply, same, lakeReply] = await Promise.all([call(handler), call(handler), call(handler, lake)]);
  assert.deepEqual(seen, [
    "https://www.data.jma.go.jp/vois/data/obs/volcam/volcam.php?VC=10401",
    "https://www.sizenken.biodic.go.jp/view_new.php?no=113",
  ]);
  assert.equal(reply.statusCode, 200);
  assert.equal(reply.headers["Content-Type"], "application/json");
  assert.deepEqual(reply.payload, { station: jma, stamp: current });
  assert.deepEqual(same.payload, reply.payload);
  assert.deepEqual(lakeReply.payload, { station: lake, stamp: "20261230130026080" });
  assert.match(lakeReply.headers["Cache-Control"], /s-maxage=600,/);
  time += 119_000;
  assert.match((await call(handler)).headers["Cache-Control"], /s-maxage=1,/);
  assert.equal(seen.length, 2);
  time += 1000;
  await call(handler);
  assert.equal(seen.length, 3);
});

test("only approved station IDs can request listings, with independent publisher cooldowns", async () => {
  let reads = 0;
  const handler = createHandler(() => ++reads === 1 ?
    new Response("", { status: 429, headers: { "Retry-After": 60 } }) : html(scenery), () => at);
  for (const id of [jma + "&url=unsafe", "https://example.org", "jma-00000", "JMA-10401",
      "moej-107", "moej-108", "moej-116", "moej-0113", "jcg-soyamisaki_lt", "%6Ama-10401"])
    assert.equal((await call(handler, id)).statusCode, 400);
  assert.equal((await call(handler, jma, "POST")).statusCode, 405);
  assert.equal(reads, 0);
  assert.equal((await call(handler)).statusCode, 429);
  const other = await call(handler, "jma-10402");
  assert.equal(other.statusCode, 429);
  assert.equal(other.headers["Retry-After"], 60);
  assert.equal((await call(handler, lake)).statusCode, 200);
  assert.equal(reads, 2);
});

test("offline notices, archives, moved viewpoints and oversized documents fail closed", async () => {
  for (const [id, page] of [
    [jma, frame.replace("[0]", "[1]")], [jma, frame.replace("82002710", "82002774")],
    [jma, frame.replace(current, "20241001131600")], [jma, new Response(frame)],
    [jma, frame + "x".repeat(128 * 1024)], [jma, frame.replace("../camera", "https://example.org")],
    [lake, scenery.replace("113_c", "118_c")], [lake, scenery.replace("/12/30", "/12/31")],
    [lake, "No camera"], [lake, scenery.replace(".jpg", ".jpg?moved")],
  ]) {
    const handler = createHandler(() => typeof page === "string" ? html(page) : page, () => at);
    const res = await call(handler, id);
    assert.equal(res.statusCode, 503);
    assert.equal(res.payload, undefined);
    assert.equal(res.headers["Cache-Control"], "no-store");
  }
});

test("the client rejects changed pages, stale captures, local preview HTML and misrouted station replies", async () => {
  const page = japanStations.get(jma).page;
  const abort = new AbortController();
  const get = (fn, src = page) => requestStationFrame(jma, src, abort.signal, fn);
  let reads = 0;
  await assert.rejects(get(() => { reads++; }, page + "/"), /Unrecognized/);
  assert.equal(reads, 0);
  await assert.rejects(get(() => html("offline page")), /index/);
  await assert.rejects(get(() => Response.json({ station: lake })), /changed/);
  await assert.rejects(get(() => Response.json({ station: jma, stamp: "20000101000000" })), /current/);
  const stamp = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 19).replace(/\D/g, "");
  const { frame: picture } = await get((url, options) => {
    assert.equal(url, "/api/japan?station=" + jma);
    assert.equal(options.signal, abort.signal);
    assert.equal(options.credentials, "omit");
    return Response.json({ station: jma, stamp, url: "https://example.org" });
  });
  assert.equal(picture.url, "https://www.data.jma.go.jp/vois/data/obs/camera/104_82002710/" + stamp + ".jpg");
  const limited = await get(() => new Response(null, { status: 429 }));
  assert.equal(limited.response.status, 429);
  assert.equal(limited.frame, undefined);
  abort.abort();
  await assert.rejects(get(() => { reads++; }), { name: "AbortError" });
  assert.equal(reads, 0);
});

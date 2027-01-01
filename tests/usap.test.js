import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../api/usap.js";
import { antarcticFrame, antarcticImage, antarcticStations } from "../lib/antarcticStations.js";
import { requestStationFrame } from "../src/stationPhotos.js";

const at = Date.parse("2026-12-30T06:12:50Z");
const id = "usap-torgersen";
const station = antarcticStations.get(id);
const name = "Penguin00060.jpg?=69283393.9739";
const time = "2026-12-30T06:12:15.000Z";
const listing = "https://www.usap.gov/components/webcams.cfc?method=outputCurrentCamImage&cameraLocation=Palmer&camera=penguin";
const image = "https://www.usap.gov/videoClipsAndMaps/SouthPoleWebcam/" + name;
const html = text => new Response(text, { headers: { "content-type": "text/html;charset=UTF-8" } });
const current = () => html(name + ",Live,Live ");
const jpeg = () => new Response(null, { headers: { "content-type": "image/jpeg", "last-modified": new Date(time).toUTCString() } });

async function call(handler, stationId = id, method = "GET") {
  const res = { headers: {}, setHeader(k, value) { this.headers[k] = value; },
    end(body) { if (body) this.payload = JSON.parse(body); } };
  await handler({ method, url: "/api/usap?station=" + stationId }, res);
  return res;
}

test("one status and one same-origin file date serve simultaneous requests for a polar view", async () => {
  let now = at;
  const requests = [];
  const handler = createHandler((address, options) => {
    requests.push([address, options.method]);
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    return options.method === "HEAD" ? jpeg() : current();
  }, () => now);
  const [first, second] = await Promise.all([call(handler), call(handler)]);
  assert.deepEqual(first.payload, { station: id, name, time });
  assert.deepEqual(second.payload, first.payload);
  assert.equal(first.headers["Content-Type"], "application/json");
  assert.match(first.headers["Cache-Control"], /s-maxage=60,/);
  now += 59000;
  assert.equal((await call(handler)).statusCode, 200);
  assert.deepEqual(requests, [[listing, "GET"], [image, "HEAD"]]);
  now += 1000;
  await call(handler);
  assert.equal(requests.length, 4);
});

test("failed station listings expose their cache deadline so the first retry can reach the operator", async () => {
  let now = at, calls = 0;
  const h = createHandler((url, { method }) => {
    calls++;
    if (calls === 1) return new Response(null, { status: 503 });
    return method === "GET" ? current() : jpeg();
  }, () => now);
  for (const elapsed of [0, 4000, 29_900]) {
    now = at + elapsed;
    const reply = await call(h);
    assert.equal(reply.statusCode, 503);
    assert.equal(reply.headers["Retry-After"], Math.ceil((30_000 - elapsed) / 1000));
    assert.equal(calls, 1);
  }
  now = at + 30_000;
  const ok = await call(h);
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.headers["Retry-After"], undefined);
  assert.equal(calls, 3);
});

test("station retry policy preserves longer limits and treats authentication as a denial", async () => {
  const h = createHandler(() => new Response(null,
    { status: 503, headers: { "Retry-After": "180" } }), () => at);
  assert.equal((await call(h)).headers["Retry-After"], 180);
  const other = await call(h, "usap-pier");
  assert.equal(other.statusCode, 429);
  assert.equal(other.headers["Retry-After"], 180);
  const noAccess = createHandler(() => new Response(null,
    { status: 401, headers: { "WWW-Authenticate": "Basic" } }), () => at);
  const denied = await call(noAccess);
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.headers["WWW-Authenticate"], undefined);
  assert.equal(denied.headers["Retry-After"], undefined);
});

test("only the named, validated USAP satellite wait gets a public reason and no JPEG request", async () => {
  for (const [raw, expected] of [
    [name + ",Live,Waiting for Satellite Visibility", "satellite"],
    [name + ",Live,Waiting for Satellite Visibility extra", undefined],
    [name + ",Offline,Waiting for Satellite Visibility", undefined],
    ["../" + name + ",Live,Waiting for Satellite Visibility", undefined],
    [name + ",Live,Live,Waiting for Satellite Visibility", undefined],
  ]) {
    const methods = [];
    const handler = createHandler((_, init) => {
      methods.push(init.method);
      return html(raw);
    }, () => at);
    for (const res of [await call(handler), await call(handler)]) {
      assert.equal(res.statusCode, 503);
      assert.equal(res.headers["X-Camera-Wait"], expected);
      assert.equal(res.headers["X-Camera-Stale-At"], undefined);
      assert.equal(res.headers["Retry-After"], 30);
      assert.equal(res.payload, undefined);
    }
    assert.deepEqual(methods, ["GET"]);
  }
});

test("unknown, offline or reassigned polar cameras make no file request", async () => {
  let calls = 0;
  const handler = createHandler(() => { calls++; return current(); }, () => at);
  assert.equal((await call(handler, id, "POST")).statusCode, 405);
  for (const code of [id + "&url=bad", "usap-unknown", "mobileCam", "usap-aims", "jma-10401"])
    assert.equal((await call(handler, code)).statusCode, 400);
  assert.equal(calls, 0);
  for (const raw of [name + ",Live,Attempting to Update...", name + ",Offline,Live", name + ",Live,Live,Live",
    "../" + name + ",Live,Live", "Pal00060.jpg?=7,Live,Live", "https://example.org/" + name + ",Live,Live",
    name + "&video=1,Live,Live", name + ",".repeat(1500)]) {
    let reads = 0;
    assert.equal((await call(createHandler(() => { reads++; return html(raw); }, () => at))).statusCode, 503);
    assert.equal(reads, 1);
  }
});

test("a Live flag cannot override the actual polar file time", async () => {
  const handler = createHandler((url, { method }) => method === "GET" ? current() : jpeg(),
    () => at + 2_000_000);
  for (let i = 0; i < 2; i++) {
    const result = await call(handler);
    assert.equal(result.statusCode, 503);
    assert.equal(result.headers["X-Camera-Stale-At"], time);
    assert.equal(result.headers["Retry-After"], 30);
    assert.equal(result.payload, undefined);
  }
});

test("the station file must be a recent JPEG and file inspection respects operator backoff", async () => {
  for (const photo of [html("maintenance"), new Response(null, { headers: { "content-type": "image/jpeg" } }),
    new Response(null, { headers: { "content-type": "image/jpeg", "last-modified": "Thu, 01 Jan 1970 00:00:00 GMT" } })]) {
    const h = createHandler((_, options) => options.method === "HEAD" ? photo : current(), () => at);
    assert.equal((await call(h)).statusCode, 503);
  }
  let calls = 0;
  const slow = createHandler(() => ++calls === 1 ? current() :
    new Response(null, { status: 429, headers: { "retry-after": "90" } }), () => at);
  const reply = await call(slow);
  assert.equal(reply.statusCode, 429);
  assert.equal(reply.headers["Retry-After"], 90);
  assert.equal((await call(slow, "usap-pier")).statusCode, 429);
  assert.equal(calls, 2);
});

test("the client reconstructs a station-bound image and rejects stale or swapped metadata", async () => {
  assert.deepEqual(antarcticFrame(station, { name, time }, at), { url: image, time });
  assert.throws(() => antarcticFrame(station, { name, time }, at + 1_200_000));
  assert.throws(() => antarcticFrame(station, { name, time }, at - 180_000));
  for (const file of ["../" + name, "Pal00060.jpg?=1", "Penguin00060.jpg#now", name + "\n", 0, null])
    assert.throws(() => antarcticImage(station, file));
  const abort = new AbortController();
  const get = (data, channel = listing) => requestStationFrame(id, channel, abort.signal, (url, init) => {
    assert.equal(url, "/api/usap?station=" + id);
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    return Response.json(data);
  });
  const valid = { station: id, name, time: new Date().toISOString(), url: "https://example.org/" };
  assert.equal((await get(valid)).frame.url, image);
  await assert.rejects(get(valid, "https://example.org/"));
  await assert.rejects(get({ ...valid, station: "usap-aro" }));
  await assert.rejects(get({ ...valid, name: "spole00060.jpg?=1" }));
  abort.abort();
  await assert.rejects(get(valid), { name: "AbortError" });
});

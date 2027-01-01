import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../api/nps.js";
import { parkObservation, parkStation } from "../lib/parkAir.js";
import { requestStationFrame } from "../src/stationPhotos.js";

const id = "nps-grca-air";
const park = parkStation(id);
const stamp = "Updated 01/01/2027 04:30 AM MST";
const at = Date.parse("2027-01-01T11:47:53Z");
const fields = { imagefile: "grca.jpg", imagefilelarge: "grcalarge.jpg", imagedate: stamp };
const file = (data = fields) => new Response(JSON.stringify(data), {
  headers: { "Content-Type": "text/plain", "Last-Modified": new Date(at).toUTCString() },
});

async function read(handler, key = id) {
  const headers = {};
  const res = {
    setHeader(k, v) { headers[k] = v; },
    end(body) { this.body = body; },
  };
  await handler({ method: "GET", url: "/api/nps?station=" + key }, res);
  return { ...res, headers };
}

test("NPS air photos use a fixed station list and expose only its observation time", async () => {
  let calls = 0;
  const handler = createHandler(async (url, options) => {
    calls++;
    assert.equal(options.redirect, "error");
    assert.equal(url, "https://www.nps.gov/featurecontent/ard/webcams/json/grcajson.txt");
    return file({ ...fields, URL: "https://example.org/", name: "test" });
  }, () => at);
  for (const invalid of [id + "&path=x", "nps-yell-mammoth", "nps-yose-air", "nps-dena-air", "nps-xxxx-air"])
    assert.equal((await read(handler, invalid)).statusCode, 400);
  assert.equal(calls, 0);
  const results = await Promise.all([read(handler), read(handler)]);
  results.push(await read(handler));
  for (const res of results) {
    assert.equal(res.statusCode, 200);
    assert.deepEqual(JSON.parse(res.body), { station: id, stamp });
  }
  assert.equal(calls, 1);
});

test("a republished NPS file cannot conceal an old, impossible or unrelated observation", async () => {
  const old = await read(createHandler(async () => file({
    ...fields, imagedate: "Updated 12/30/2026 04:30 AM MST",
  }), () => at));
  assert.equal(old.statusCode, 503);
  assert.equal(old.headers["X-Camera-Stale-At"], "2026-12-30T11:30:00.000Z");
  for (const data of [{ imagefile: "other.jpg" }, { imagefilelarge: "other.jpg" },
    { imagedate: "Updated 01/01/2027 04:50 AM MST" }, { imagedate: "Updated 02/30/2026 03:30 AM MST" },
    { imagedate: "Updated 01/01/2027 03:30 AM PST" }, { imagedate: stamp + " UTC" }]) {
    const res = await read(createHandler(async () => file({ ...fields, ...data }), () => at));
    assert.equal(res.statusCode, 503);
    assert.equal(res.headers["X-Camera-Stale-At"], undefined);
  }
  for (const body of [new Response("X".repeat(16385)), new Response(JSON.stringify(fields),
    { headers: { "Content-Type": "text/html" } })]) {
    assert.equal((await read(createHandler(async () => body, () => at))).statusCode, 503);
  }
});

test("park reports handle noon, midnight and a daylight offset without the viewer's local zone", () => {
  const rainier = parkStation("nps-mora-air");
  for (const [value, expected] of [
    ["Updated 01/01/2027 12:15 AM PST", "2027-01-01T08:15:00.000Z"],
    ["Updated 01/01/2027 12:15 PM PST", "2027-01-01T20:15:00.000Z"],
    ["Updated 06/30/2026 11:45 PM PDT", "2026-07-01T06:45:00.000Z"],
  ]) {
    assert.equal(parkObservation(rainier, value, Date.parse(expected)), expected);
    assert.throws(() => parkObservation(rainier, value, Date.parse(expected) + 45 * 60_000));
  }
});

test("an operator 404 is distinct from a static preview without station functions", async () => {
  const signal = new AbortController().signal;
  const absent = await read(createHandler(async () => new Response("", { status: 404 }), () => at));
  assert.equal(absent.statusCode, 404);
  const unavailable = await requestStationFrame(id, park.photo, signal,
    async () => new Response("", { status: absent.statusCode, headers: absent.headers }));
  assert.equal(unavailable.frame, undefined);
  assert.equal(unavailable.response.status, 404);
  const shell = await requestStationFrame(id, park.photo, signal,
    async () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html;charset=utf-8" } }));
  assert.deepEqual(shell.frame, { url: park.photo, time: null });
});

test("park players only open the original park image and respect errors and cooldowns", async () => {
  const signal = new AbortController().signal;
  let requests = 0;
  const missing = async path => {
    requests++;
    assert.equal(path, "/api/nps?station=nps-grca-air");
    return new Response("", { status: 404 });
  };
  for (const url of ["https://example.org/grca.jpg", park.photo + "?a=1", parkStation("nps-mora-air").photo])
    await assert.rejects(requestStationFrame(id, url, signal, missing));
  assert.equal(requests, 0);
  const fallback = await requestStationFrame(id, park.preview, signal, missing);
  assert.deepEqual(fallback.frame, { url: park.preview, time: null });
  for (const status of [403, 404, 429, 503]) {
    const res = await requestStationFrame(id, park.photo, signal,
      async () => new Response("", { status, headers: { "Retry-After": "90" } }));
    assert.equal(res.frame, undefined);
    assert.equal(res.response.status, status);
  }
  await assert.rejects(requestStationFrame(id, park.photo, signal,
    async () => Response.json({ station: "nps-mora-air", stamp })), /Station changed/);
});

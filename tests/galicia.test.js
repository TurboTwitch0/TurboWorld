import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../api/galicia.js";
import { galicia, galiciaPhoto, requestGaliciaPhoto } from "../lib/galiciaPhotos.js";

const id = "galicia-13", wall = id + "-wall";
const now = Date.parse("2027-01-01T12:30:00Z");
const file = new Date(now - 60_000).toUTCString();
const jpeg = Buffer.concat([Buffer.from([255, 216, 255]), Buffer.alloc(720), Buffer.from([255, 217])]);
const image = (b = jpeg, when = file, type = "image/jpeg") =>
  new Response(b, { headers: { "Content-Type": type, "Last-Modified": when } });
async function read(handler, station = id) {
  const res = {
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    end(b) { this.body = b; },
  };
  await handler({ method: "GET", url: "/api/galicia?station=" + station }, res);
  return res;
}

test("MeteoGalicia serves only listed image sizes and keeps their caches and dates separate", async () => {
  const calls = [];
  let clock = now;
  const handler = createHandler(async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.equal(options.method, "GET");
    calls.push(url);
    return image();
  }, () => clock);
  for (const bad of ["13", "galicia-9999", "galicia-013", "galicia-13-WALL", wall + "-wall",
    id + "&path=extra", id + "/x", id + "#", id + "%00", "other-13"])
    assert.equal((await read(handler, bad)).statusCode, 400);
  assert.equal(calls.length, 0);
  for (const [code] of galicia.rows) {
    const full = galiciaPhoto("galicia-" + code);
    assert.match(full, /^https:\/\/www\.meteogalicia\.gal\/datosred\/camaras\/MeteoGalicia\/\w+\/ultima\.jpg$/);
    assert.equal(galiciaPhoto("galicia-" + code + "-wall"), full.replace("ultima.jpg", "miniUltima.jpg"));
  }
  const pair = await Promise.all([read(handler), read(handler)]);
  pair.push(await read(handler, wall), await read(handler));
  for (const res of pair) {
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["Last-Modified"], file);
    assert.equal(res.headers["Content-Type"], "image/jpeg");
    assert.deepEqual(res.body, jpeg);
  }
  assert.deepEqual(calls, [galiciaPhoto(id), galiciaPhoto(wall)]);
  clock += 300_000;
  assert.equal((await read(handler)).statusCode, 200);
  assert.equal(calls.length, 3);
});

test("a Galicia outage cannot expose a diagnostic page or a stale, partial or oversized image", async () => {
  for (const sample of [
    image(jpeg, file, "text/html"), image(jpeg.subarray(0, -2)), image(Buffer.alloc(4096)),
    image(jpeg, ""), image(jpeg, new Date(now + 121_000).toUTCString()),
    image(Buffer.concat([jpeg, Buffer.alloc(256_000), jpeg])),
    new Response("error", { status: 500 }),
  ]) {
    const res = await read(createHandler(async () => sample, () => now), wall);
    assert.equal(res.statusCode, 503);
    assert.equal(res.body, undefined);
    assert.equal(res.headers["Last-Modified"], undefined);
    assert.equal(res.headers["X-Camera-Stale-At"], undefined);
  }
  const stale = new Date(now - 2_700_000);
  const res = await read(createHandler(async () => image(jpeg, stale.toUTCString()), () => now));
  assert.equal(res.statusCode, 503);
  assert.equal(res.headers["X-Camera-Stale-At"], stale.toISOString());
});

test("Galicia static previews keep the approved address and never bypass operator errors", async () => {
  const signal = new AbortController().signal;
  const small = galiciaPhoto(wall);
  const calls = [];
  const missing = async (url, opts) => {
    calls.push(url);
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.redirect, "error");
    return new Response("", { status: 404 });
  };
  for (const other of [null, galiciaPhoto("galicia-14"), small + "?other", "https://example.org/test"])
    await assert.rejects(requestGaliciaPhoto(id, other, signal, missing));
  await assert.rejects(requestGaliciaPhoto(wall, small, signal, missing));
  assert.deepEqual(calls, []);
  for (const url of [small, galiciaPhoto(id)]) {
    const { frame } = await requestGaliciaPhoto(id, url, signal, missing);
    assert.deepEqual(frame, { url, time: null });
  }
  assert.deepEqual(calls, ["/api/galicia?station=" + wall, "/api/galicia?station=" + id]);
  for (const status of [403, 404, 410, 429, 500, 503]) {
    const res = await requestGaliciaPhoto(id, small, signal,
      async () => new Response("", { status, headers: status === 404 ? { "X-Camera-Station": wall } : {} }));
    assert.equal(res.frame, undefined);
    assert.equal(res.response.status, status);
  }
});

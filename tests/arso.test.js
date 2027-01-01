import test from "node:test";
import assert from "node:assert/strict";
import { arsoFrame, arsoStations } from "../lib/arsoImages.js";
import { createHandler } from "../api/arso.js";
import { requestStationFrame } from "../src/stationPhotos.js";

const id = "arso-1402-n";
const station = arsoStations.get(id);
const observed = {
  mode: "ANL", date: "202612300710", valid: "2026-12-30T07:10:00Z",
  path: "/uploads/probase/www/observ/webcam/NOVA-GOR_BILJE_dir/siwc_20261230-0710_NOVA-GOR_BILJE_n.jpg",
};
const at = Date.parse("2026-12-30T07:21:39Z");
const frame = { time: observed.valid, url: "https://vreme.arso.gov.si" + observed.path };
async function call(handler, key = id) {
  const res = { headers: {}, setHeader(name, value) { this.headers[name] = value; },
    end(body) { if (body) this.payload = JSON.parse(body); } };
  await handler({ url: "/api/arso?station=" + key, method: "GET" }, res);
  return res;
}

test("ARSO binds each named angle to its published UTC file", () => {
  assert.deepEqual(arsoFrame(station, observed.date, at), frame);
  assert.throws(() => arsoFrame(station, observed.date, at + 30 * 60_000));
  assert.throws(() => arsoFrame(station, observed.date, at - 15 * 60_000));
  assert.throws(() => arsoFrame(station, "202602290710", Date.parse("2026-03-01T07:10Z")));
  assert.throws(() => arsoFrame({ ...station, folder: "../alternate" }, observed.date, at));
  for (const [key, view] of arsoStations) {
    assert.equal(key, "arso-" + view.code);
    assert.match(view.listing, /^https:\/\/vreme\.arso\.gov\.si\/uploads\/probase\/www\/observ\/webcam\/json\/sl\/webcam_METEO-\d{4,5}_(?:[ew]|[ns][ew]?)_data\.json$/);
    assert.match(arsoFrame(view, observed.date, at).url, /^https:\/\/vreme\.arso\.gov\.si\/uploads\/probase\/www\/observ\/webcam\//);
    assert.ok(view.lat >= 45 && view.lat <= 47 && view.lon >= 13 && view.lon <= 17);
  }
});

test("same-station lookups share one small listing and send only the latest validated timestamp", async () => {
  let calls = 0;
  let now = at;
  const handler = createHandler(async (url, options) => {
    calls++;
    assert.equal(url, station.listing);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json([observed, { ...observed, date: "202612300700" }]);
  }, () => now);
  assert.equal((await call(handler, id + "&url=other")).statusCode, 400);
  assert.equal((await call(handler, "arso-0000-n")).statusCode, 400);
  const [a, b] = await Promise.all([call(handler), call(handler)]);
  assert.equal(a.statusCode, 200);
  assert.deepEqual(a.payload, { station: id, stamp: observed.date });
  assert.deepEqual(a.payload, b.payload);
  now += 599_000;
  assert.deepEqual((await call(handler)).payload, a.payload);
  assert.equal(calls, 1);
  now += 1000;
  assert.deepEqual((await call(handler)).payload, a.payload);
  assert.equal(calls, 2);
});

test("an empty, oversized or reassigned station cannot redirect the browser to a different picture", async () => {
  for (const record of [
    [], [{ ...observed, mode: "FCST" }], [{ ...observed, path: observed.path.replace("_n.jpg", "_ne.jpg") }],
    [{ ...observed, valid: "2026-12-30T07:20:00Z" }], [{ ...observed, path: "https://example.org/file.jpg" }],
    [{ ...observed, extra: "x".repeat(65536) }],
  ]) {
    const handler = createHandler(async () => Response.json(record), () => at);
    const reply = await call(handler);
    assert.equal(reply.statusCode, 503);
    assert.equal(reply.payload, undefined);
  }
  const signal = new AbortController().signal;
  const respond = async () => Response.json({ station: "arso-0000-s", stamp: observed.date });
  await assert.rejects(requestStationFrame(id, station.listing, signal, respond), /Station changed/);
  await assert.rejects(requestStationFrame(id, station.page, signal, respond), /Unrecognized/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../api/ingv.js";
import { ingvFile, ingvFrame, ingvStations } from "../lib/ingvImages.js";
import { requestStationFrame } from "../src/stationPhotos.js";

const id = "ingv-emov";
const station = ingvStations.get(id);
const path = "/dati/webcams/Emov/20261230/0800/Emov0174.jpg";
const photo = "https://www.ct.ingv.it" + path;
const file = { station: id, key: "20261230080174", time: "2026-12-30T08:42:06.000Z" };
const at = Date.parse("2026-12-30T08:44:13Z");
const markup = "<img class='responsive' border='0' src='../.." + path + "' width='640' height='480'>";
const page = html => new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
const image = (time = file.time, type = "image/jpeg") => new Response(null, {
  headers: { "Last-Modified": new Date(time).toUTCString(), "Content-Type": type },
});

async function invoke(handler, key = id) {
  const res = { headers: {}, setHeader(name, value) { this.headers[name] = value; },
    end(body) { if (body) this.payload = JSON.parse(body); } };
  await handler({ method: "GET", url: "/api/ingv?station=" + key }, res);
  return res;
}

test("the TV channels and offline lenses are not eligible for still lookups", async () => {
  let calls = 0;
  const handler = createHandler(async () => { calls++; }, () => at);
  for (const key of ["ingv-etna", "ingv-eolie", "ingv-spt", "EMOV", id + "&key=1", id + "/../file"])
    assert.equal((await invoke(handler, key)).statusCode, 400);
  assert.equal(calls, 0);
  assert.equal(ingvStations.get("ingv-scv").listing,
    "https://www.ct.ingv.it/sezioniesterne/webcam/WebcamE.php?Vulcano=Scv");
});

test("INGV shares a bounded listing and file check, returning only the validated key and date", async () => {
  const calls = [];
  let clock = at;
  const handler = createHandler(async (url, options) => {
    const { method, signal, redirect } = options;
    calls.push({ url, method, signal, redirect });
    return url === station.listing ? page(markup) : image();
  }, () => clock);
  const [one, two] = await Promise.all([invoke(handler), invoke(handler)]);
  assert.equal(one.statusCode, 200);
  assert.deepEqual(one.payload, file);
  assert.deepEqual(one.payload, two.payload);
  assert.deepEqual(calls.map(c => [c.method, c.url, c.redirect]), [
    ["GET", "https://www.ct.ingv.it/sezioniesterne/webcam/Webcam.php?Vulcano=Emov", "error"],
    ["HEAD", photo, "error"],
  ]);
  assert.ok(calls[0].signal instanceof AbortSignal && calls[0].signal === calls[1].signal);
  clock += 179_999;
  assert.deepEqual((await invoke(handler)).payload, file);
  assert.equal(calls.length, 2);
  clock++;
  assert.equal((await invoke(handler)).statusCode, 200);
  assert.equal(calls.length, 4);
});

test("INGV never follows replacement, ambiguous or malformed camera links", async () => {
  for (const html of [markup.replace("../..", "https://example.org"),
    markup.replace("Emov0174", "Emot0174"), markup.replace("Emov/", "Emot/"),
    markup.replace("20261230", "20260229"), markup.replace("0800", "0700"),
    markup.replace(".jpg", ".jpg?other=1"), markup + markup,
    "<img src='Nowork.jpg'>", markup + "a".repeat(8200)]) {
    let calls = 0;
    const handler = createHandler(async () => { calls++; return page(html); }, () => at);
    const res = await invoke(handler);
    assert.equal(res.statusCode, 503);
    assert.equal(res.payload, undefined);
    assert.equal(calls, 1);
  }
  for (const [response, expectedTime] of [
    [image(at - 901_000), new Date(at - 901_000).toISOString()],
    [image(at + 123_000)], [image(at, "text/html")], [new Response()],
  ]) {
    const handler = createHandler(async url => url === station.listing ? page(markup) : response, () => at);
    const failure = await invoke(handler);
    assert.equal(failure.statusCode, 503);
    assert.equal(failure.headers["X-Camera-Stale-At"], expectedTime);
  }
});

test("a client reconstructs only a current station JPEG, including across UTC midnight", async t => {
  t.mock.method(Date, "now", () => at);
  const signal = new AbortController().signal;
  const request = async (url, options) => {
    assert.equal(url, "/api/ingv?station=" + id);
    assert.equal(options.signal, signal);
    return Response.json({ ...file, url: "https://example.org/ignored.jpg" });
  };
  const { frame } = await requestStationFrame(id, station.listing, signal, request);
  assert.deepEqual(frame, { url: photo, time: file.time });
  await assert.rejects(requestStationFrame(id, photo, signal, request));
  await assert.rejects(requestStationFrame(id, station.listing, signal,
    async () => Response.json({ ...file, station: "ingv-emot" })));
  for (const key of ["20261230080174/other", "2026123007..74", "20261230090174", "20261230240174"])
    assert.throws(() => ingvFile(station, key, at));
  const midnight = { key: "20261231230479", time: "2026-12-31T23:57:04.000Z" };
  assert.equal(ingvFrame(station, midnight, Date.parse("2027-01-01T00:05:00Z")).url,
    "https://www.ct.ingv.it/dati/webcams/Emov/20261231/2300/Emov0479.jpg");
  assert.throws(() => ingvFrame(station, midnight, Date.parse("2027-01-01T00:13:00Z")));
});

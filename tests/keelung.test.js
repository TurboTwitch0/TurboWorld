import test from "node:test";
import assert from "node:assert/strict";
import { firstKeelungFrame, stationUrl } from "../lib/keelungFrame.js";
import { createHandler } from "../api/keelung.js";
import { fetchStationImage } from "../src/keelungImages.js";

// Only framing is tested here. The browser checks decode a real image.
const frame = Buffer.from([255, 216, 255, 0, 0, 1, 255, 217]);
const multipart = "multipart/x-mixed-replace; boundary=---mjpeg---";
const leader = Buffer.from("\r\n---mjpeg---\r\nContent-Type: image/jpeg\r\nContent-Length: 8\r\n\r\n");
const packet = Buffer.concat([leader, frame]);
const endpoint = "/api/keelung?station=";
const id = "T000046";
const url = "https://cctv.klcg.gov.tw/5dc09fe8";

function stream(parts = [packet], onCancel = () => {}, type = multipart) {
  return new Response(new ReadableStream({
    start(controller) { for (const part of parts) controller.enqueue(part); },
    cancel: onCancel,
  }), { headers: { "Content-Type": type } });
}

test("one JPEG is extracted across arbitrary packet boundaries and the stream is cancelled", async () => {
  for (let offset = 0; offset <= packet.length; offset++) {
    let cancelled = 0;
    const response = stream([packet.subarray(0, offset), Buffer.concat([packet.subarray(offset), packet])],
      () => cancelled++);
    assert.deepEqual(Buffer.from(await firstKeelungFrame(response)), frame);
    assert.equal(cancelled, 1);
  }
});

test("the snapshot reader rejects missing, oversized, truncated and non-JPEG responses", async () => {
  const incomplete = new Response(packet.subarray(0, -1), { headers: { "Content-Type": multipart } });
  await assert.rejects(firstKeelungFrame(incomplete), /Incomplete/);
  await assert.rejects(firstKeelungFrame(new Response(null)), /Missing/);
  for (const [input, type, error] of [
    [packet, "text/plain", /Expected/],
    [Buffer.alloc(2049), multipart, /large/],
    [Buffer.from(leader.toString().replace("Length: 8", "Length: 524289")), multipart, /headers/],
    [Buffer.from(leader.toString().replace("Content-Length", "Other")), multipart, /headers/],
    [Buffer.from(leader.toString().replace("image/jpeg", "text/html")), multipart, /headers/],
    [Buffer.concat([leader, Buffer.alloc(frame.length)]), multipart, /data/],
    [Buffer.concat([packet.subarray(0, -1), Buffer.from([0])]), multipart, /data/],
  ]) {
    let cancelled = false;
    await assert.rejects(firstKeelungFrame(stream([input], () => { cancelled = true; }, type)), error);
    assert.ok(cancelled);
  }
});

test("the client uses exact published pairs and does not retry HTTP errors, invalid bytes or aborts via the server", async () => {
  const controller = new AbortController();
  const chrome = "AppleWebKit/537.36 Chrome/145.0 Safari/537.36";
  let requests = [];
  const load = (response, code = id, media = url, agent = chrome) =>
    fetchStationImage(code, media, controller.signal, agent, async (target, options) => {
      requests.push(target);
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      assert.equal(options.signal, controller.signal);
      return response;
    });
  await assert.rejects(load(null, id, url + "?bad"), /Unrecognized/);
  await assert.rejects(load(null, "T000002"), /Unrecognized/);
  await assert.rejects(load(null, "T999999"), /Unrecognized/);
  assert.deepEqual(requests, []);
  const first = await load(stream());
  assert.equal(first.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), frame);
  assert.equal((await load(new Response(null, { status: 429 }))).status, 429);
  await assert.rejects(load(new Response("not an image")), /Expected/);
  assert.deepEqual(requests, [url, url, url]);
  requests = [];
  await load(new Response(frame), id, url, "AppleWebKit/605.1.15 Mobile/15E148");
  assert.deepEqual(requests, [endpoint + id]);
  requests = [];
  const badRead = { ok: true, body: { getReader() { throw new TypeError("Load failed"); } } };
  await load(badRead);
  assert.deepEqual(requests, [url, endpoint + id]);
  controller.abort();
  await assert.rejects(load(badRead), { name: "AbortError" });
  assert.equal(requests.length, 2);
});

function request(handler, path = endpoint + id, method = "GET") {
  const result = {
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    end(image) { this.image = image; },
  };
  return handler({ url: path, method }, result).then(() => result);
}

test("camera endpoint accepts one exact bundled ID and no remote URL, extra query or method", async () => {
  for (const value of ["", "1a2B3c4D", "../", "5dc09fe8#foo", url]) {
    assert.throws(() => stationUrl(value), /Unknown/);
  }
  let reads = 0;
  const handler = createHandler(async () => { reads++; return stream(); });
  for (const value of ["", "T999999", id + "&station=" + id, id + "&foo=bar", url, "%54" + id.slice(1)])
    assert.equal((await request(handler, endpoint + value)).statusCode, 400);
  const result = await request(handler, endpoint + id, "POST");
  assert.equal(result.statusCode, 405);
  assert.equal(result.headers.Allow, "GET");
  assert.equal(reads, 0);
});

test("identical reads share one upstream request and the cache cannot extend a stale frame", async () => {
  let now = 0;
  let reads = 0;
  const handler = createHandler(async (target, options) => {
    reads++;
    assert.equal(target, url);
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    return reads === 1 ? stream() : new Response("offline", { status: 404 });
  }, () => now);
  const [one, two] = await Promise.all([request(handler), request(handler)]);
  for (const reply of [one, two]) {
    assert.equal(reply.statusCode, 200);
    assert.deepEqual(reply.image, frame);
    assert.equal(reply.headers["Content-Type"], "image/jpeg");
    assert.equal(reply.headers["X-Content-Type-Options"], "nosniff");
    assert.match(reply.headers["Cache-Control"], /s-maxage=120,/);
  }
  now = 119_000;
  assert.match((await request(handler)).headers["Cache-Control"], /s-maxage=1,/);
  assert.equal(reads, 1);
  now += 1000;
  const expired = await request(handler);
  assert.equal(expired.statusCode, 404);
  assert.equal(expired.image, undefined);
  assert.equal(expired.headers["Cache-Control"], "no-store");
  assert.equal((await request(handler)).statusCode, 404);
  assert.equal(reads, 2);
  now += 30_000;
  await request(handler);
  assert.equal(reads, 3);
});

test("operator backoff is respected across stations and thrown reads do not poison future loads", async () => {
  let now = 0, reads = 0;
  const handler = createHandler(async () => {
    reads++;
    if (reads === 1) return new Response("wait", { status: 429, headers: { "Retry-After": "90" } });
    if (reads === 2) throw new Error("timeout");
    return stream();
  }, () => now);
  assert.equal((await request(handler)).statusCode, 429);
  now = 31_000;
  const blocked = await request(handler, endpoint + "T000002");
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.headers["Retry-After"], 59);
  assert.equal(reads, 1);
  now = 90_000;
  assert.equal((await request(handler)).statusCode, 503);
  now += 30_000;
  assert.equal((await request(handler)).statusCode, 200);
  assert.equal(reads, 3);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../api/sct.js";
import { sctPhoto } from "../lib/sctPhoto.js";
import { sctStation } from "../lib/sctStations.js";

// Synthetic block framing, including marker bytes inside a compressed
// data block. The separate browser audit decodes real provider files.
const header = Buffer.from("474946383961c002e001800000000000ffffff", "hex");
const loop = Buffer.from("21ff0b4e45545343415045322e300301000000", "hex");
const end = Buffer.of(0x3b);
const block = n => Buffer.from([0x2c,0,0,0,0,0xc0,2,0xe0,1,0,8,4,0x3b,0x21,0x2c,n,0]);
const burst = (count, delay = count === 6 ? 50 : 100, frames = block) => Buffer.concat([
  header, loop, ...Array.from({ length: count }, (_, i) =>
    Buffer.concat([Buffer.from([0x21,0xf9,4,0,delay,0,0,0]), frames(i)])), end,
]);
const reply = (bytes, type = "image/gif") => new Response(bytes, { headers: { "Content-Type": type } });
const still = Buffer.concat([header, block(0), end]);

test("SCT snapshots remove the loop and keep just the first full image", async () => {
  for (const count of [3, 6]) assert.deepEqual(await sctPhoto(reply(burst(count))), still);
  const local = i => Buffer.concat([block(i).subarray(0, 9), Buffer.of(128),
    Buffer.from("ff0000000000", "hex"), block(i).subarray(10)]);
  const data = burst(3, 100, i => i ? local(i) : block(0));
  assert.deepEqual(await sctPhoto(reply(data)), still);
});

test("SCT rejects notice cards, still or partial sequences and oversized files", async () => {
  const bytes = burst(3);
  const partial = Buffer.from(bytes);
  partial[header.length + loop.length + 8 + 1] = 1;
  const oversized = 2 * 1024 * 1024 + 1;
  for (const data of [still, burst(0), burst(1), burst(2), burst(7), burst(3, 50), partial,
    burst(3, 100, () => block(0)), bytes.subarray(0, -1), bytes.subarray(0, -3),
    Buffer.concat([bytes, bytes]), Buffer.from("<html>Offline</html>"), Buffer.alloc(oversized)]) {
    await assert.rejects(sctPhoto(reply(data)));
  }
  await assert.rejects(sctPhoto(reply(bytes, "text/html")));
  const long = reply(bytes);
  long.headers.set("Content-Length", String(oversized));
  await assert.rejects(sctPhoto(long));
});

const path = "/api/sct?station=";
const id = "sct-nc85";
const base = "https://mct.gencat.cat/mct2bo/";
const next = base + "TransitCamera?nom=nc85.gif&time1798627364897&visualitzacio=imatge";
const redirect = (location, headers) => new Response(null, { status: 302, headers: { location, ...headers } });
async function request(handler, code = id) {
  const result = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(data) { this.data = data; },
  };
  await handler({ url: path + code, method: "GET" }, result);
  return result;
}

test("SCT checks the ticket against the same approved camera and shares one deadline", async () => {
  const seen = [];
  let now = Date.now();
  const handler = createHandler(async (url, options) => {
    seen.push([url, options]);
    return url === next ? reply(burst(3)) : redirect(next);
  }, () => now);
  for (const bad of ["", "nc85", "sct-unknown", "sct-nc2", "sct-nc85%20", id + "&station=" + id])
    assert.equal((await request(handler, bad)).statusCode, 400);
  assert.equal(seen.length, 0);
  const both = await Promise.all([request(handler), request(handler)]);
  now += 299_000;
  for (const result of [...both, await request(handler)]) {
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers["Content-Type"], "image/gif");
    assert.equal(result.headers["X-Content-Type-Options"], "nosniff");
    assert.deepEqual(result.data, still);
  }
  assert.deepEqual(seen.map(([url, opts]) => [url, opts.method, opts.redirect]), [
    [base + "RenderService?sctidcam=nc85.gif", "GET", "manual"], [next, "GET", "error"],
  ]);
  assert.ok(seen[0][1].signal instanceof AbortSignal);
  assert.equal(seen[0][1].signal, seen[1][1].signal);
  now += 1000;
  assert.equal((await request(handler)).statusCode, 200);
  assert.equal(seen.length, 4);
});

test("SCT never follows a different station, URL, second redirect or a publisher cooldown", async () => {
  for (const location of [null, next + "&url=example", next + "#end", next.replace("https", "http"),
    next.replace("cat/", "cat.evil.example/"), next.replace("nc85", "nc10"),
    next.replace("1798627364897", "123"), next.replace("1798", "../x"), next.replace("mct2bo/", "")]) {
    assert.equal(sctStation(id).resolveTicket(location), undefined);
    let hits = 0;
    const handler = createHandler(async () => { hits++; return redirect(location); });
    const result = await request(handler);
    assert.equal(result.statusCode, 503);
    assert.ok(!result.data);
    assert.equal(hits, 1);
  }
  let hits = 0;
  const handler = createHandler(async () => { hits++; return redirect(next); });
  assert.equal((await request(handler)).statusCode, 503);
  assert.equal(hits, 2);
  const held = createHandler(async () => { hits++; return redirect(next, { "Retry-After": "50" }); });
  const result = await request(held);
  assert.equal(result.statusCode, 503);
  assert.equal(Number(result.headers["Retry-After"]), 50);
  assert.equal(hits, 3);
});

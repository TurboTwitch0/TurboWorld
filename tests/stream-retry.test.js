import assert from "node:assert/strict";
import test from "node:test";
import { streamDeadline, streamRetry } from "../src/streamRetry.js";

const now = Date.UTC(2026, 11, 28, 1);
const first = { live:false, attempts:0 };
const live = { live:true, attempts:0 };
const error = (code, headers = "") => ({
  fatal:true, response:{ code }, networkDetails:{ getAllResponseHeaders:() => headers },
});

test("operator deadlines cover nonfatal playlist errors and survive a reopened source", () => {
  const url = "https://example.org/live.m3u8";
  const data = error(503, "Content-Length: 0\r\nrEtRy-aFteR: 18\r\n");
  data.fatal = false;
  assert.deepEqual(streamRetry(url, data, live, now), { until:now+18000, auto:true, operator:true });
  assert.equal(streamDeadline(url, now+15000), now+18000);
  assert.equal(streamDeadline("https://example.org/elsewhere.m3u8", now), 0);
  assert.equal(streamRetry(url, error(503,"Retry-After: 1"), first, now+1000).until, now+18000);
  assert.equal(streamDeadline(url, now+18000), 0);
});

test("HTTP dates and unexposed rate limits keep their cooldown after two retries", () => {
  const data = { fatal:true, networkDetails:new Response("", {
    status:429, headers:{ "Retry-After":new Date(now+90000).toUTCString() },
  }) };
  assert.deepEqual(streamRetry("camera-a", data, { live:true, attempts:2 }, now),
    { until:now+90000, auto:false, operator:true });
  const aborted = error(429);
  aborted.networkDetails.getAllResponseHeaders = () => { throw new Error("XHR cancelled"); };
  assert.equal(streamRetry("camera-b", aborted, first, now).until, now+60000);
});

test("a live stream gets at most two delayed network retries, never on a refusal or a missing playlist", () => {
  for (const code of [400,401,403,404,410,451]) assert.equal(streamRetry("source", error(code), live, now), undefined);
  for (const code of [0,408,500,502,503,504]) {
    const data = error(code);
    assert.equal(streamRetry("source", data, first, now), undefined);
    assert.equal(streamRetry("source", { ...data, fatal:false }, live, now), undefined);
    assert.equal(streamRetry("source", data, live, now).until, now+15000);
    assert.equal(streamRetry("source", data, { ...live, attempts:1 }, now).until, now+60000);
    assert.equal(streamRetry("source", data, { ...live, attempts:2 }, now), undefined);
  }
});

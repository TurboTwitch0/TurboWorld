import test from "node:test";
import assert from "node:assert/strict";
import { imageryRetryBudget } from "../src/imageryRetry.js";

const base = "https://example.org/ArcGIS/rest/services/World_Imagery/MapServer";
const tile = n => base + "/tile/6/23/" + n;

test("isolated tile retries are staggered and capped across a moving viewport", () => {
  const retry = imageryRetryBudget();
  for (const [n, code, delay] of [[1, 503, 400], [2, 0, 550], [3, 504, 700]]) {
    assert.equal(retry(tile(n), { statusCode: code }, n * 1000), delay);
    assert.equal(retry(tile(n), { statusCode: code }, n * 1000 + 1), 0);
  }
  assert.equal(retry(tile(4), { statusCode: 500 }, 30999), 0);
  assert.ok(retry(tile(1), { statusCode: 408 }, 31000) > 0);
  assert.equal(retry(tile(2), {}, 31999), 0);
  assert.ok(retry(tile(5), {}, 33000) > 0);
});

test("skip metadata, permanent errors, rate limits and server-directed waits", () => {
  const retry = imageryRetryBudget();
  for (const statusCode of [400, 401, 403, 404, 410, 429, 501]) {
    assert.equal(retry(tile(1), { statusCode }), 0);
  }
  for (const responseHeaders of [{ "retry-after": "120" }, "Expires: 0\r\nRetry-After: 1\r\n"]) {
    assert.equal(retry(tile(1), { statusCode: 503, responseHeaders }), 0);
  }
  assert.equal(retry(base + "/?f=json", {}), 0);
  assert.equal(retry(undefined, undefined), 0);
  assert.equal(retry(tile(1), { statusCode: 502 }), 400);
});

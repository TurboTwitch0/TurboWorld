import assert from "node:assert/strict";
import test from "node:test";
import { readCameraListing } from "../lib/cameraListing.js";
import { requestStationFrame } from "../src/stationPhotos.js";
import { japanStations } from "../lib/japanImages.js";

function oversized(type, byteLength, header = {}) {
  let stopped = false;
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(byteLength));
      controller.enqueue(Uint8Array.of(10));
    },
    cancel() { stopped = true; },
  }), { headers: { "Content-Type": type, ...header } });
  return { response, stopped: () => stopped };
}

test("bound camera listings while reading even when chunked or compressed", async () => {
  for (const type of ["text/html", "application/xml", "application/json", null]) {
    const { response, stopped } = oversized(type || "application/vnd.apple.mpegurl", 1024,
      { "Content-Length":"36" });
    await assert.rejects(readCameraListing(response, 1024, type), /too large/);
    assert.ok(stopped());
  }
  const valid = new Response("Å", { headers:{ "Content-Type":"application/xml; charset=utf-8" } });
  assert.equal(await readCameraListing(valid, 2, "application/xml"), "Å");
});

test("small station JSON responses never fall through to unlimited body reads", async () => {
  const [id, station] = Array.from(japanStations.entries()).find(([id]) => id.startsWith("jma-"));
  const { response, stopped } = oversized("application/json", 8192);
  await assert.rejects(requestStationFrame(id, station.page, new AbortController().signal,
    async () => response), /too large/);
  assert.ok(stopped());
});

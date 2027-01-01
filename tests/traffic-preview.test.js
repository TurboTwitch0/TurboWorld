import test from "node:test";
import assert from "node:assert/strict";
import { publicCameras } from "../src/publicCameraDirectory.js";
import { publishedNetwork } from "../src/publishedStreams.js";
import { trafficPreview } from "../src/trafficPreview.js";

test("the lower-resolution mix keeps a stable order of 16 distinct verified road feeds", () => {
  const cameras = trafficPreview([...publicCameras].reverse());
  assert.equal(cameras.length, 16);
  assert.deepEqual(cameras, trafficPreview(publicCameras));
  assert.equal(new Set(cameras.map(camera => camera.id)).size, 16);
  assert.equal(new Set(cameras.map(camera => camera.details.streamUrl)).size, 16);
  const networks = cameras.map(publishedNetwork);
  assert.deepEqual([...new Set(networks)], ["iowa", "mdsha", "vegvesen"]);
  for (const [i, camera] of cameras.entries()) {
    if (i) assert.notEqual(networks[i], networks[i - 1]);
    assert.ok(camera.details.liveVerifiedAt && camera.details.livePlaybackVerified);
    assert.equal(camera.details.mediaType, "hls");
    assert.ok(publicCameras.includes(camera));
  }
});

test("an incomplete directory or imported copy cannot fill a traffic preview", () => {
  const [first, ...rest] = trafficPreview(publicCameras);
  assert.equal(trafficPreview([]), undefined);
  assert.equal(trafficPreview(rest), undefined);
  assert.equal(trafficPreview([structuredClone(first), ...rest]), undefined);
  const replacement = structuredClone(first);
  replacement.details.streamUrl = rest[0].details.streamUrl;
  assert.equal(trafficPreview([replacement, ...rest]), undefined);
});

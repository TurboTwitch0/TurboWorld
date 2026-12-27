import test from "node:test";
import assert from "node:assert/strict";
import { isPreviewRoad, nearestPreviewRoad } from "../src/previewRoads.js";

const road = (n, lat, details = {}) => ({
  id: "caltrans-3-" + n,
  kind: "cameras",
  title: "Test location " + n,
  source: "Caltrans",
  lat, lon: -121,
  details: {
    region: "california", status: "available", mediaType: "hls",
    streamUrl: "https://wzmedia.dot.ca.gov/D3/test_" + n + ".stream/playlist.m3u8",
    snapshotUrl: "https://cwwp2.dot.ca.gov/data/d3/cctv/image/test/test.jpg",
    ...details,
  },
});

test("Direct preview rejects offline, custom, malformed and unrelated operator entries", () => {
  const current = road(1, 38);
  assert.equal(isPreviewRoad(current), true);
  for (const value of [
    { ...current, source: "Your camera" },
    { ...current, id: "custom-3-1" },
    { ...current, kind: "places" },
    { ...current, lon: NaN },
    road(2, 91),
    road(2, 38, { status: "offline" }),
    road(2, 38, { mediaType: "snapshot" }),
    road(2, 38, { streamUrl: "https://wzmedia.dot.ca.gov.example.org/D3/feed.stream/playlist.m3u8" }),
    road(2, 38, { streamUrl: "https://wzmedia.dot.ca.gov/D7/feed.stream/playlist.m3u8" }),
    road(2, 38, { snapshotUrl: "https://example.org/other.jpg" }),
  ]) assert.equal(isPreviewRoad(value), false, JSON.stringify(value));
});

test("A temporary replacement is the closest unused camera, including across pages and aliases", () => {
  const original = road(1, 38);
  const otherPage = road(2, 38.002);
  const previous = road(3, 38.003);
  const alias = road(4, 38.001, { streamUrl: previous.details.streamUrl });
  const nearest = road(5, 38.01);
  const far = road(6, 38.2);
  const used = Object.freeze([original, otherPage, previous]);
  const catalogue = Object.freeze([original, otherPage, previous, alias, far, nearest]);
  const next = nearestPreviewRoad(original, catalogue, used);
  assert.equal(next.camera, nearest);
  assert.ok(next.km > 1.11 && next.km < 1.12);
  assert.equal(nearestPreviewRoad(nearest, catalogue, [...used, nearest]).camera, far);
});

test("Never switch provider or reuse an exhausted playlist", () => {
  const original = road(1, 38);
  const alias = road(2, 38.01, { streamUrl: original.details.streamUrl });
  assert.equal(nearestPreviewRoad(original, [alias], [original]), null);
  assert.equal(nearestPreviewRoad({ ...original, source: "Other" }, [road(3, 39)], [original]), null);
  assert.equal(nearestPreviewRoad(original, [], [original]), null);
});

import test from "node:test";
import assert from "node:assert/strict";
import { isPreviewRoad, missingRoadDistrict, nearestPreviewRoad, previewRoads } from "../src/previewRoads.js";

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
    road(2, 38, { snapshotUrl: "https://cwwp2.dot.ca.gov/data/d4/cctv/image/test/1.jpg" }),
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

test("Only the matching failed operator list can retain an already open listing", () => {
  const url = "https://cwwp2.dot.ca.gov/data/d3/cctv/cctvStatusD03.json";
  const open = road(209,38,{metadataUrl:url});
  const missing = {partial:true,sourceStatuses:[{url,status:"unavailable"}]};
  assert.equal(missingRoadDistrict(open,missing),true);
  for (const response of [undefined, {partial:false}, {sourceStatuses:missing.sourceStatuses},
      {partial:true,sourceStatuses:[{url,status:"ok"}]},
      {partial:true,sourceStatuses:[{url:url.replace("/d3/", "/d4/"),status:"unavailable"}]}]) {
    assert.equal(missingRoadDistrict(open,response),false);
  }
  assert.equal(missingRoadDistrict({...open,source:"Your camera"},missing),false);
  assert.equal(missingRoadDistrict({...open,id:"caltrans-7-209"},missing),false);
  assert.equal(missingRoadDistrict(road(1,38,{status:"offline",metadataUrl:url}),missing),false);
});

test("a small catalogue keeps one distinct road in reserve even if every preview slot could be filled", () => {
  const first = road(1,38), second = road(209,38.001), next = road(1001,38.012);
  const alias = road(602,38.003,{streamUrl:first.details.streamUrl});
  for (const spare of [next, road(72,38.012)]) {
    const rows = [alias, first, second, spare];
    const picks = previewRoads(rows,3);
    assert.deepEqual(picks,[first,second]);
    assert.equal(nearestPreviewRoad(first,rows,picks).camera,spare);
  }
  assert.deepEqual(previewRoads([first],3),[first]);
});

test("a Bay Area preview prefers the checked I-80 feed and preserves manual access to 17th Street", () => {
  const bay = n => ({
    ...road(n, 37.77, {
      streamUrl: `https://wzmedia.dot.ca.gov/D4/test_${n}.stream/playlist.m3u8`,
      snapshotUrl: `https://cwwp2.dot.ca.gov/data/d4/cctv/image/test/${n}.jpg`,
    }),
    id: "caltrans-4-" + n,
  });
  const street = bay(204), interstate = bay(36);
  assert.deepEqual(previewRoads([street, interstate], 1), [interstate]);
  assert.equal(isPreviewRoad(street), true);
  assert.equal(nearestPreviewRoad(interstate, [street, interstate], [interstate]).camera, street);
});

test("A partial catalogue fills empty preview slots with distinct eligible streams", () => {
  const main = road(1,38), distant = road(650,40), nearest = road(651,38.005);
  const alias = road(601,41,{streamUrl:main.details.streamUrl});
  const bad = road(900,45,{status:"offline"});
  const unknown = {...road(700,46),source:"Your camera"};
  const rows = Array.from({length:28},(_,i)=>road(500+i,38.1+i/20));
  const catalogue = Object.freeze([unknown,bad,alias,nearest,distant, ...rows,main]);
  const picks = previewRoads(catalogue,11);
  assert.equal(picks.length,11);
  assert.equal(new Set(picks.map(c=>c.details.streamUrl)).size,11);
  assert.ok(picks.every(c=>isPreviewRoad(c)&&catalogue.includes(c)));
  assert.equal(picks[0], main);
  assert.equal(picks[1], distant);
  assert.equal(nearestPreviewRoad(main, catalogue, picks).camera,nearest);
  assert.deepEqual(previewRoads([main,nearest],11), [main]);
  assert.deepEqual(previewRoads([bad,unknown],11), []);
  assert.deepEqual(previewRoads(catalogue,0), []);
});

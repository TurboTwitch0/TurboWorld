import test from "node:test";
import assert from "node:assert/strict";
import airfields from "../src/camera-data/avwx-airfields.json" with { type: "json" };
import { airfieldViews } from "../src/airfieldPages.js";
import { operatorPages, publicCameras } from "../src/publicCameraDirectory.js";
import { cameraAtAirfield, exploreItems, rankMatches } from "../src/explorer.js";
import { cameraMarkers, viewsAtSite } from "../src/cameraSites.js";
import { needsRegionalDirectory, readSharedCameraId, sharedCameraUrl } from "../src/sharedGlobeView.js";

const pages = operatorPages.filter(p => p.details.network === "dgac");

test("DGAC angles share an airport pin but stay out of automatic playback", () => {
  assert.equal(pages.length, 88);
  assert.equal(new Set(pages.map(p => p.details.site)).size, 45);
  assert.equal(cameraMarkers(pages).length, 45);
  const ids = new Set(publicCameras.map(camera => camera.id));
  const links = new Set();
  for (const page of pages) {
    assert.equal(page.kind, "cameras");
    assert.ok(!ids.has(page.id));
    ids.add(page.id);
    const d = page.details;
    assert.match(d.icao, /^SC[A-Z]{2}$/);
    assert.equal(page.source, "DGAC Chile");
    assert.equal(d.mediaType, "external");
    assert.equal(d.mode, "external");
    assert.equal(d.autoRefresh, false);
    for (const key of ["streamUrl", "imageUrl", "snapshotUrl", "verifiedLive", "livePlaybackVerified"])
      assert.ok(!(key in d));
    assert.match(page.url, /^https:\/\/aipchile\.dgac\.gob\.cl\/camara\/show\/id\/[1-9]\d*$/);
    assert.ok(!links.has(page.url));
    links.add(page.url);
    assert.equal(page.id, "dgac-" + d.icao + "-" + page.url.split("/").at(-1));
    assert.ok(airfieldViews(d.icao).some(entry => entry.id === page.id && entry.url === page.url));
    assert.ok(needsRegionalDirectory(page.id));
    const link = new URL(sharedCameraUrl("https://turboworld.vercel.app", page.id));
    assert.equal(readSharedCameraId(link.search), page.id);
  }
});

test("exact ICAO and IATA results precede cameras at the airport", () => {
  const details = { icao: "SCDA", iata: "IQQ" };
  const airport = { id: "ourairports", title: "Diego Aracena International Airport", kind: "airports", details };
  for (const query of ["scda", "IQQ"]) {
    const views = exploreItems(pages, { query });
    assert.equal(views.length, 2);
    assert.ok(views.every(camera => cameraAtAirfield(camera, query)));
    assert.ok(!cameraAtAirfield(airport, query));
    assert.deepEqual(rankMatches([...views, airport], query), [airport, ...views]);
    assert.equal(rankMatches([airport, ...views], views[1].id)[0], views[1]);
  }
});

test("reviewed AviationWX images attach to a single airfield and never outrank its exact code", () => {
  const views = publicCameras.filter(camera => camera.details.network === "avwx");
  const found = new Set();
  for (const item of views) {
    const { airfieldId, ident, icao, faa } = item.details;
    const [key, code] = airfields[airfieldId];
    assert.ok(item.id.startsWith("avwx-" + key + "-"));
    assert.equal(ident, code);
    const airport = { id: airfieldId, title: "Airfield", kind: "airports", details: { ident, icao, faa } };
    found.add(airfieldId);
    for (const query of new Set([ident, icao, faa].filter(Boolean))) {
      assert.ok(cameraAtAirfield(item, query.toLowerCase()));
      assert.ok(exploreItems(views, { query }).includes(item));
      assert.deepEqual(rankMatches([item, airport], query), [airport, item]);
      assert.equal(rankMatches([airport, item], item.id)[0], item);
    }
  }
  assert.ok(found.size >= 20);
  assert.deepEqual([...found].sort(), Object.keys(airfields).sort());
  assert.equal(cameraAtAirfield(views[0], undefined), false);
  assert.equal(cameraAtAirfield(views[0], "constructor"), false);
});

test("airfield lookup ignores unreviewed codes and URLs, with names and aliases searchable", () => {
  for (const bad of [null, undefined, 16, [], "KJFK", "SCDA/../16", "https://elsewhere.test", "constructor"])
    assert.deepEqual(airfieldViews(bad), []);
  const flights = airfieldViews("scda");
  assert.deepEqual(flights.map(x => x.direction), ["Northeast", "Southwest"]);
  const ids = ["dgac-SCDA-16", "dgac-SCDA-17"];
  assert.deepEqual(flights.map(x => x.id), ids);
  for (const query of ["Iquique", "Diego Aracena", "SCDA", "IQQ"]) {
    const matches = exploreItems(pages, { query });
    assert.deepEqual(viewsAtSite(pages, matches[0]).map(c => c.id).sort(), ids);
    assert.deepEqual(matches.map(p => p.id).sort(), ids);
    assert.ok(matches.every(p => Math.abs(p.lat + 20.535299) < .000002 && Math.abs(p.lon + 70.181396) < .000002));
  }
});

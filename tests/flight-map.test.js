import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { greatCircleArc, mercatorArc, mercatorLimit, splitAtDateline } from "../src/greatCircle.js";
import { airlineCallsign, airportPair, routeUrl } from "../lib/flightRoute.js";
import { parseFlightRoute, referenceDirection, routeCallsign, routeNearReport } from "../src/flightRoutes.js";
import { flightReadings, flightField, isRotorcraft } from "../src/flightReadings.js";
import { atlasFlightPaths } from "../src/atlasFlightPaths.js";
import { haversineKm } from "../src/workspace.js";

const hkg = { icao: "VHHH", iata: "HKG", lon: 113.915001, lat: 22.308901 };
const jfk = { icao: "KJFK", iata: "JFK", lon: -73.7789, lat: 40.639801 };
const entry = { callsign: "CPA840", airport_codes: "VHHH-KJFK", _airports: [hkg, jfk] };
const report = {
  kind: "flights", title: "CPA840", lat: 40.610229, lon: -73.935364,
  details: { callsign: "CPA840", aircraftType: "A35K", registration: "B-LXB" },
};

test("only reported airline callsigns can generate a fixed-host route lookup", () => {
  assert.equal(routeCallsign({ ...report, details: { callsign: " cpa840 " } }), "CPA840");
  assert.equal(routeCallsign({ ...report, details: { callsign: "BAW1AB" } }), "BAW1AB");
  assert.equal(routeUrl("CPA840"), "https://vrs-standing-data.adsb.lol/routes/CP/CPA840.json");
  for (const value of [null, true, 123, "", "XXXX", "N123AA", "CPA1/abc", "../THY1", "CPA123456"]) {
    assert.equal(routeCallsign({ ...report, details: { callsign: value } }), undefined);
    assert.equal(airlineCallsign(value), undefined);
    assert.throws(() => routeUrl(value), TypeError);
  }
  assert.equal(routeCallsign({ ...report, details: {} }), undefined);
  assert.equal(routeCallsign({ ...report, kind: "places" }), undefined);
  assert.equal(routeCallsign({ ...report, details: { ...report.details, military: true } }), undefined);
  assert.equal(routeCallsign({ ...report, details: { ...report.details, registration: "CPA840" } }), undefined);
});

test("standing data supplies a reference only for an exact, plausible two-airport match", () => {
  const route = parseFlightRoute("CPA840", airportPair("CPA840", entry));
  assert.equal(route.origin.code, "HKG");
  assert.equal(route.destination.code, "JFK");
  assert.ok(route.distanceKm > 12900 && route.distanceKm < 13100);
  assert.equal(routeNearReport(route, report), true);
  assert.equal(routeNearReport(route, { ...report, ...hkg }), true);
  assert.equal(routeNearReport(route, { ...report, lat: -32, lon: 118 }), false);
  assert.equal(routeNearReport(route, { ...report, lat: NaN }), false);
  assert.equal(routeNearReport(route, { ...report, details: { callsign: "CPA841" } }), false);
  const noIata = airportPair("CPA840", { ...entry, _airports: [{ ...hkg, iata: null }, jfk] });
  assert.equal(noIata.origin.code, "VHHH");
});

test("compare ground track and direct bearing without interpreting the reference as an itinerary", () => {
  const route = parseFlightRoute("CPA840", airportPair("CPA840", entry));
  const at = (track, more = {}) => ({
    ...report, details: { ...report.details, speed: 270, heading: 70, headingSource: "true", track, ...more },
  });
  assert.deepEqual(referenceDirection(route, at(159.03)), { track: 159, bearing: 76, away: false });
  assert.deepEqual(referenceDirection(route, at(256)), { track: 256, bearing: 76, away: true });
  assert.equal(referenceDirection(route, at(null)), undefined);
  assert.equal(referenceDirection(route, at(250, { altitude: "ground" })), undefined);
  assert.equal(referenceDirection(route, at(250, { speed: 0 })), undefined);
  assert.equal(referenceDirection(route, { ...at(250), ...jfk }), undefined);
  assert.equal(referenceDirection(route, { ...at(250), lat: -jfk.lat, lon: jfk.lon + 180 }), undefined);
  const across = { ...route, destination: { ...jfk, lat: 0, lon: -179 } };
  const nearDateLine = { ...at(89), lat: 0, lon: 179 };
  assert.deepEqual(referenceDirection(across, nearDateLine), { track: 89, bearing: 90, away: false });
  assert.equal(route.destination.icao, "KJFK");
});

test("reject ambiguous, invalid and unrelated route records", () => {
  for (const item of [null, {}, { ...entry, callsign: "CPA841" }, { ...entry, airport_codes: "KJFK-VHHH" },
    { ...entry, _airports: [hkg] }, { ...entry, _airports: [hkg, jfk, hkg] },
    { ...entry, _airports: [null, jfk] }, { ...entry, _airports: [hkg, { ...jfk, lat: -90.1 }] },
    { ...entry, _airports: [hkg, { ...jfk, lon: "-74" }] },
    { ...entry, _airports: [hkg, { ...hkg, icao: "KJFK" }] },
    { ...entry, _airports: [hkg, { ...jfk, lat: -hkg.lat, lon: hkg.lon - 180 }] }])
    assert.equal(parseFlightRoute("CPA840", airportPair("CPA840", item)), undefined);
});

test("great-circle rendering takes the shorter arc and preserves both airports", () => {
  const a = [-73.7789, 40.639801], b = [-0.4619, 51.47];
  const points = greatCircleArc(a, b);
  assert.deepEqual(points.at(0), a);
  assert.deepEqual(points.at(-1), b);
  const middle = points[Math.floor(points.length / 2)];
  assert.ok(middle[1] > 52 && middle[1] < 53);
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1], [lon, lat] = points[i];
    const km = haversineKm(y, x, lat, lon);
    assert.ok(km <= 30.001);
    length += km;
  }
  assert.ok(Math.abs(length - haversineKm(a[1], a[0], b[1], b[0])) < 0.0001);
  assert.deepEqual(greatCircleArc(a, a), [a, a]);
  assert.deepEqual(greatCircleArc([0, 0], [180, 0]), []);
});

test("both date-line directions split without a horizontal chord or altered positions", () => {
  for (const sign of [1, -1]) {
    const a = [170 * sign, 60], b = [-160 * sign, 50];
    const arc = greatCircleArc(a, b);
    const before = structuredClone(arc);
    const parts = splitAtDateline(arc);
    assert.deepEqual(arc, before);
    assert.equal(parts.length, 2);
    assert.deepEqual(parts[0].at(-1), [180 * sign, parts[1][0][1]]);
    assert.equal(parts[1][0][0], -180 * sign);
    for (const path of parts) {
      assert.ok(path.flat().every(Number.isFinite));
      assert.ok(path.slice(1).every(([lon], i) => Math.abs(lon - path[i][0]) < 1));
    }
  }
});

test("polar great circles leave and re-enter the flat map without following its edge", () => {
  for (const sign of [1, -1]) {
    const arc = greatCircleArc([-87, sign * 64], [87, sign * 64]);
    const parts = mercatorArc(arc);
    assert.equal(parts.length, 2);
    assert.deepEqual(parts[0][0], arc[0]);
    assert.deepEqual(parts[1].at(-1), arc.at(-1));
    assert.equal(parts[0].at(-1)[1], sign * mercatorLimit);
    assert.equal(parts[1][0][1], sign * mercatorLimit);
    assert.ok(parts[1][0][0] - parts[0].at(-1)[0] > 100);
    assert.ok(parts.flat().every(([, lat]) => Math.abs(lat) <= mercatorLimit));
  }
});

test("intermediate drawing vertices never enter observed report history", () => {
  const now = Date.now();
  const a = { ...report, time: now - 45000, id: "a", lat: 80, lon: 10, details: { altitude: 34000 } };
  const b = { ...a, time: now, lon: 13 };
  const reports = [a, b];
  const original = structuredClone(reports);
  const [{ path }] = atlasFlightPaths(reports, new Set(), "a", now);
  assert.ok(path.length > 2 && path[1][1] > 80);
  assert.deepEqual(reports, original);
  assert.deepEqual(atlasFlightPaths([a, { ...b, lon: 18 }], new Set(), "a", now), []);
});

test("aircraft readings preserve zeroes and differentiate ground track, heading and missing data", () => {
  const north = flightReadings({ details: { heading: 0, headingSource: "true", track: 18,
    verticalRate: 0, speed: 0, altitude: 0 } });
  assert.equal(north.bearing, 0);
  assert.equal(north.bearingLabel, "True heading");
  assert.equal(north.speed, "0 kt");
  assert.equal(north.altitude, "0 ft");
  assert.equal(north.verticalRate, "0 ft/min");
  const ground = flightReadings({ details: { track: 359.7, altitude: "ground", verticalRate: -540 } });
  assert.equal(ground.bearingLabel, "Ground track");
  assert.equal(ground.angle, "0°");
  assert.equal(ground.altitude, "On ground");
  assert.equal(ground.verticalRate, "");
  const unknown = flightReadings({ details: { magneticHeading: 135, heading: null, altitude: null } });
  assert.equal(unknown.bearing, null);
  assert.equal(unknown.speed, "");
  assert.equal(unknown.altitude, "");
  assert.equal(flightField("verticalRate", -640).value, "-640 ft/min");
  assert.equal(flightField("altitude", "ground").value, "ground");
});

test("only an explicit ADS-B rotorcraft category changes the airframe", () => {
  const aircraft = { kind: "flights", title: "N136KY", details: { category: "A7" } };
  assert.ok(isRotorcraft(aircraft));
  assert.equal(flightReadings(aircraft).identity, "Rotorcraft");
  assert.equal(flightReadings(aircraft).bearing, null);
  assert.equal(flightField("category","A7").value, "Rotorcraft (A7)");
  assert.equal(isRotorcraft({ ...aircraft, kind: "places" }), false);
  for (const category of ["A1", "A3", "A5", "A70", null, undefined])
    assert.equal(isRotorcraft({ ...aircraft, details: { category, speed: 90, aircraftType: "EC35" } }), false);
});

test("the route feed reuses one bounded, per-callsign cache without publishing a live observation", async () => {
  const { loadFeed } = await import("../api/feed.js");
  const requests = [];
  const storage = new Map();
  let now = 1;
  const opts = { storage, now: () => now, request: async (url, type, options) => {
    requests.push(url);
    assert.equal(type, "json");
    assert.equal(options.redirect, "error");
    assert.ok(options.timeoutMs <= 5000);
    if (url.endsWith("CPA841.json")) throw Object.assign(new Error("Not found"), { providerStatus: 404 });
    return { ...entry, ignored: "unused" };
  }};
  const load = q => loadFeed("flightRoute", { q }, opts);
  for (const invalid of ["", "CPA", "../abc", ["CPA840"], "ßA840", "CPA8#", "CPA000000"])
    await assert.rejects(load(invalid), /valid airline/);
  const [a, b] = await Promise.all([load("CPA840"), load(" cpa840 ")]);
  assert.equal(requests.length, 1);
  assert.equal(a.route.origin.code, "HKG");
  assert.equal(a.route.destination.code, "JFK");
  assert.equal(a.route.ignored, undefined);
  assert.equal(a.status, "available");
  assert.deepEqual(a.items, []);
  assert.deepEqual(b, a);
  assert.equal((await load("CPA841")).route, null);
  assert.equal((await load("CPA841")).cached, true);
  assert.equal((await load("CPA840")).cached, true);
  assert.equal(requests.length, 2);
  now += 600001;
  assert.equal((await load("CPA840")).route.origin.code, "HKG");
  assert.equal(requests.length, 3);
});

test("route outages and inconsistent pairs are never cached as no match", async () => {
  const { loadFeed } = await import("../api/feed.js");
  const storage = new Map();
  const load = request => loadFeed("flightRoute", { q: "CPA840" }, { storage, request });
  await assert.rejects(load(async () => { throw Object.assign(new Error("Busy"), { providerStatus: 503 }); }), /Busy/);
  await assert.rejects(load(async () => ({ ...entry, callsign: "CPA841" })), /Unreadable/);
  await assert.rejects(load(async () => ({ ...entry, airport_codes: "XXXX-KJFK" })), /Inconsistent/);
  assert.equal(storage.size, 0);
  assert.equal((await load(async () => entry)).route.destination.code, "JFK");
});

function readModel(name) {
  const data = readFileSync(new URL(`../public/models/turboworld-${name}.glb`, import.meta.url));
  assert.equal(data.toString("ascii", 0, 4), "glTF");
  assert.equal(data.readUInt32LE(4), 2);
  assert.equal(data.readUInt32LE(8), data.length);
  const json = JSON.parse(data.toString("utf8", 20, 20 + data.readUInt32LE(12)));
  assert.equal(json.buffers.length, 1);
  assert.equal(json.buffers[0].uri, undefined);
  assert.ok(!json.images?.some(image => image.uri));
  return { json, data };
}

test("the Follow twinjet faces +Z, has its fin aft and engines under both wings, and uses a single glTF primitive", () => {
  const { json, data } = readModel("aircraft");
  const traffic = readModel("traffic");
  assert.ok(traffic.data.length < data.length);
  assert.ok(traffic.data.length < 12000);
  assert.equal(json.meshes.length, 1);
  assert.equal(json.meshes[0].primitives.length, 1);
  const primitive = json.meshes[0].primitives[0];
  assert.ok(Number.isInteger(primitive.attributes.COLOR_0));
  const pos = json.accessors[primitive.attributes.POSITION];
  assert.equal(pos.componentType, 5126);
  assert.equal(pos.type, "VEC3");
  const view = json.bufferViews[pos.bufferView];
  const offset = 28 + data.readUInt32LE(12) + (view.byteOffset || 0) + (pos.byteOffset || 0);
  const vertices = Array.from({ length: pos.count }, (_, i) =>
    [0, 4, 8].map(d => data.readFloatLE(offset + i * (view.byteStride || 12) + d)));
  assert.ok(vertices.flat().every(Number.isFinite));
  assert.ok(vertices.some(([x, y, z]) => Math.abs(x) < 0.15 && y < 0 && z > 20.9));
  assert.ok(vertices.some(([x, y, z]) => Math.abs(x) < 0.2 && y > 8 && z < -17));
  for (const side of [-1, 1]) {
    assert.ok(vertices.some(([x, y]) => side*x > 18 && y > 2));
    assert.ok(vertices.some(([x, y, z]) => Math.abs(side*x-6.33) < 0.3 && y < -4 && z > 4));
  }
});

test("the rotorcraft is self-contained and faces forward in the same Cesium frame as the jet", () => {
  const { json } = readModel("rotorcraft");
  const main = json.nodes.find(node => node.name === "Main rotor");
  const tail = json.nodes.find(node => node.name === "Tail rotor");
  // The main rotor is above the fuselage (+Y), the tail behind it (−Z).
  assert.ok(main.translation[1] > 0 && tail.translation[2] < 0);
  for (const rotor of [main, tail]) {
    assert.ok(json.meshes[rotor.mesh].primitives.length);
    assert.ok(json.animations.some(clip => clip.channels.some(({ target }) =>
      json.nodes[target.node] === rotor && target.path === "rotation")));
  }
});

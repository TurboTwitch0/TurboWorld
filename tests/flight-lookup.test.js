import test from "node:test";
import assert from "node:assert/strict";
import { createHandler, createUpstream, loadFeed } from "../api/feed.js";

const observedAt = 1796101200000;
const now = () => observedAt;
const fixture = (overrides = {}) => ({
  now: observedAt,
  msg: "No error",
  ac: [{ hex: "abc123", flight: "UAL123  ", lat: 38.12, lon: -96.42, seen_pos: 2.25, ...overrides }],
});
const base = { q: "UAL123" };

async function call(query, loader) {
  const headers = new Map();
  let result;
  const response = {
    setHeader(name, value) { headers.set(name.toLowerCase(), value); },
    end(value) { result = JSON.parse(value); },
  };
  await createHandler(loader)({ method: "GET", url: `/api/feed?kind=flightLookup&q=${encodeURIComponent(query)}` }, response);
  return { status: response.statusCode, headers, result };
}

test("callsign lookup rejects malformed and non-ASCII input before requesting an upstream", async () => {
  let requests = 0;
  const loader = (kind, params) => loadFeed(kind, params, {
    storage: new Map(), now, request: async () => { requests++; return fixture(); },
  });
  for (const query of ["", "A", "UAL123456", "UAL 123", "ß123", "UAL123,DL456", "../snapshot", "https://example.net", "%2Ffoo"]) {
    const response = await call(query, loader);
    assert.equal(response.status, 400, query);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.result.status, "unavailable");
  }
  assert.equal(requests, 0);
});

test("case variants coalesce on the same provider and preserve reported time and coordinates", async () => {
  const requests = [];
  const storage = new Map();
  const loader = (kind, params) => loadFeed(kind, params, {
    storage, now, request: async (url) => { requests.push(url); return fixture(); },
  });
  const [first, second] = await Promise.all([call(" ual123 ", loader), call("UAL123", loader)]);
  assert.deepEqual(requests, ["https://opendata.adsb.fi/api/v2/callsign/UAL123"]);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "public, max-age=0, s-maxage=5, must-revalidate");
  assert.deepEqual(first.result, second.result);
  const { items: [aircraft], callsign, provider, providerUpdatedAt, attribution } = first.result;
  assert.equal(callsign, "UAL123");
  assert.equal(provider, "adsb-fi");
  assert.equal(attribution, "Aircraft data: adsb.fi · https://adsb.fi/");
  assert.equal(providerUpdatedAt, new Date(observedAt).toISOString());
  assert.equal(aircraft.kind, "flights");
  assert.deepEqual([aircraft.lat, aircraft.lon], [38.12, -96.42]);
  assert.equal(aircraft.time, new Date(observedAt - 2250).toISOString());
  assert.equal(first.result.center, undefined);
});

test("vertical rate preserves reported zero and signed values with their measurement source", async () => {
  const rows = [
    { baro_rate: 0, geom_rate: 384 },
    { baro_rate: -960, geom_rate: -896 },
    { baro_rate: null, geom_rate: 1280 },
    { baro_rate: "256", geom_rate: Infinity },
  ];
  const raw = fixture();
  raw.ac = rows.map((rates, index) => ({ ...raw.ac[0], hex: `abc12${index}`, ...rates }));
  const data = await loadFeed("flightLookup", base, {
    storage: new Map(), now, request: async () => raw,
  });
  assert.deepEqual(data.items.map(({ details }) => [details.verticalRate, details.verticalRateSource]), [
    [0, "barometric"],
    [-960, "barometric"],
    [1280, "geometric"],
    [null, null],
  ]);
});

test("lookup never substitutes unrelated or positionless aircraft for a matching callsign", async () => {
  const requests = [];
  const data = await loadFeed("flightLookup", base, {
    storage: new Map(), now, request: async (url) => {
      requests.push(url);
      if (url.includes("adsb.fi")) return fixture({ flight: "UAL1234" });
      const exact = fixture().ac[0];
      return { ...fixture(), ac: [exact, { ...exact, hex: "abc124", seen_pos: undefined }, { ...exact, hex: "abc125", flight: "UAL123X" }] };
    },
  });
  assert.deepEqual(requests, ["https://opendata.adsb.fi/api/v2/callsign/UAL123", "https://api.adsb.lol/v2/callsign/UAL123"]);
  assert.equal(data.fallbackUsed, true);
  assert.equal(data.sourceUrl, "https://adsb.lol/");
  assert.deepEqual(data.items.map((item) => item.id), ["abc123"]);
  assert.equal(data.positionsOmitted, 1);
  await assert.rejects(loadFeed("flightLookup", base, {
    storage: new Map(), now, request: async () => fixture({ seen_pos: 75 }),
  }), /no recent timestamped positions/);
});

test("source-confirmed empty lookup is distinct from access denial and cooldown", async () => {
  const empty = async (kind, params) => loadFeed(kind, params, {
    storage: new Map(), now, request: async () => ({ now: observedAt, msg: "No error", ac: [], total: 0 }),
  });
  const missing = await call("ZZZX0000", empty);
  assert.equal(missing.status, 200);
  assert.deepEqual(missing.result.items, []);
  assert.equal(missing.result.status, "live");
  const unavailable = (code) => (kind, params) => loadFeed(kind, params, {
    storage: new Map(), now,
    request: createUpstream({ now, fetchRequest: async () => new Response("", { status: code, headers: { "Retry-After": "4" } }) }),
  });
  const denied = await call("UAL123", unavailable(403));
  assert.equal(denied.status, 502);
  assert.equal(denied.result.reason, "provider_access");
  assert.equal(denied.result.status, "unavailable");
  const limited = await call("UAL123", unavailable(429));
  assert.equal(limited.status, 503);
  assert.equal(limited.headers.get("retry-after"), "4");
  assert.equal(limited.headers.get("cache-control"), "no-store");
  assert.deepEqual(limited.result.items, []);
  assert.equal(limited.result.status, "unavailable");
});

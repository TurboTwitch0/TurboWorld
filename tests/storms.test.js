import test from "node:test";
import assert from "node:assert/strict";
import { loadStorms, normalizeActiveStorms } from "../lib/storms.js";
import { createStormHandler } from "../api/storms.js";

const now = Date.parse("2026-11-26T12:00:00Z");
const sourceTime = "2026-11-26T09:00:00Z";
const activeStorm = {
  id: "al132026",
  name: "Test source fixture",
  classification: "HU",
  longitudeNumeric: -72,
  latitudeNumeric: 26,
  intensity: 90,
  lastUpdate: sourceTime,
  forecastAdvisory: { issuance: sourceTime, advNum: "036A" },
};
const emptyCollection = { type: "FeatureCollection", features: [] };
const cone = {
  type: "Polygon",
  coordinates: [
    [
      [-73, 25],
      [-72, 26],
      [-70, 28],
      [-73, 25],
    ],
  ],
};
const geoFeature = (geometry, properties) => ({
  type: "Feature",
  geometry,
  properties,
});

test("a genuine empty active feed stays empty and has no invented observation time", async () => {
  const addresses = [];
  const value = await loadStorms("active", {
    now: () => now,
    cache: new Map(),
    request: async (address) => {
      addresses.push(address);
      return { activeStorms: [] };
    },
  });
  assert.equal(addresses.length, 1);
  assert.match(
    addresses[0],
    /^https:\/\/www\.nhc\.noaa\.gov\/CurrentStorms\.json$/,
  );
  assert.deepEqual(value.storms, []);
  assert.deepEqual(value.geojson.features, []);
  assert.equal(value.observedAt, null);
  assert.equal(value.archived, false);
});

test("active advisories retain source dates and expire after their supported source age", () => {
  const result = normalizeActiveStorms({ activeStorms: [activeStorm] }, now);
  assert.equal(result[0].observedAt, "2026-11-26T09:00:00.000Z");
  assert.equal(result[0].advisoryNumber, "36A");
  assert.equal(
    normalizeActiveStorms({ activeStorms: [activeStorm] }, now + 13 * 3_600_000)
      .length,
    0,
  );
  assert.throws(
    () =>
      normalizeActiveStorms(
        { activeStorms: [{ ...activeStorm, lastUpdate: null }] },
        now,
      ),
    /incomplete/,
  );
  assert.throws(
    () =>
      normalizeActiveStorms(
        { activeStorms: [{ ...activeStorm, longitudeNumeric: 181 }] },
        now,
      ),
    /incomplete/,
  );
});

test("older advisory geometry is never attached to a newer current advisory", async () => {
  const result = await loadStorms("active", {
    now: () => now,
    cache: new Map(),
    request: async (address) => {
      if (address.includes("CurrentStorms.json"))
        return { activeStorms: [activeStorm] };
      if (address.includes("/7/query"))
        return {
          type: "FeatureCollection",
          features: [
            geoFeature(cone, {
              idp_source: "al132026-035_5day_pgn",
              advisnum: "35",
            }),
          ],
        };
      return emptyCollection;
    },
  });
  assert.equal(result.storms[0].geometryAvailable, false);
  assert.equal(result.geojson.features.length, 1);
  assert.equal(result.geojson.features[0].properties.role, "center");
});

test("matching forecasts use valid-time hours from the advisory without changing measured centers", async () => {
  const result = await loadStorms("active", {
    now: () => now,
    cache: new Map(),
    request: async (address) => {
      if (address.includes("CurrentStorms.json"))
        return { activeStorms: [activeStorm] };
      if (address.includes("/5/query"))
        return {
          type: "FeatureCollection",
          features: [
            geoFeature(
              { type: "Point", coordinates: [-70, 28] },
              {
                idp_source: "al132026-036A_5day_pts",
                advisnum: "36A",
                tau: 12,
                maxwind: 80,
              },
            ),
          ],
        };
      if (address.includes("/7/query"))
        return {
          type: "FeatureCollection",
          features: [
            geoFeature(cone, {
              idp_source: "al132026-036A_5day_pgn",
              advisnum: "36A",
            }),
          ],
        };
      return emptyCollection;
    },
  });
  assert.deepEqual(result.storms[0].center, [-72, 26]);
  assert.equal(result.storms[0].geometryAvailable, true);
  const forecast = result.geojson.features.find(
    (item) => item.properties.role === "forecast",
  );
  assert.equal(forecast.properties.time, "2026-11-26T21:00:00.000Z");
  assert.equal(forecast.properties.advisoryAt, "2026-11-26T09:00:00.000Z");
});

test("historical metadata keeps forecast time, advisory timezone and observed DTG distinct", async () => {
  const result = await loadStorms("archive", {
    now: () => now,
    cache: new Map(),
    request: async (address) => {
      if (address.includes("/6/query"))
        return {
          type: "FeatureCollection",
          features: [geoFeature(cone, { ADVISNUM: "36A" })],
        };
      if (address.includes("/7/query"))
        return {
          type: "FeatureCollection",
          features: [
            geoFeature(
              { type: "Point", coordinates: [-75, 20] },
              { DTG: 2025102806, INTENSITY: 100 },
            ),
          ],
        };
      return {
        type: "FeatureCollection",
        features: [
          geoFeature(
            { type: "Point", coordinates: [-72.7, 26.8] },
            {
              ADVDATE: "800 AM EDT Thu Oct 30 2025",
              ADVISNUM: "36A",
              TAU: 0,
              VALIDTIME: "30/0900",
              MAXWIND: 90,
            },
          ),
          geoFeature(
            { type: "Point", coordinates: [-65, 40] },
            {
              ADVDATE: "800 AM EDT Thu Oct 30 2025",
              ADVISNUM: "36A",
              TAU: 48,
              VALIDTIME: "01/0900",
              MAXWIND: 75,
            },
          ),
        ],
      };
    },
  });
  assert.equal(result.archived, true);
  assert.equal(result.status, "available");
  assert.equal(result.storms[0].advisoryAt, "2025-10-30T12:00:00.000Z");
  assert.equal(result.observedAt, "2025-10-30T09:00:00.000Z");
  assert.equal(result.updatedAt, "2026-11-26T12:00:00.000Z");
  assert.equal(
    result.geojson.features.find((item) => item.properties.role === "track")
      .properties.time,
    "2025-10-28T06:00:00.000Z",
  );
  assert.equal(
    result.geojson.features.find(
      (item) =>
        item.properties.role === "forecast" &&
        item.geometry.coordinates[0] === -65,
    ).properties.time,
    "2025-11-01T09:00:00.000Z",
  );
  assert.ok(result.geojson.features.every((item) => item.properties.archived));
});

test("unsupported storm modes fail before any upstream request", async () => {
  let called = false;
  await assert.rejects(
    loadStorms("https://example.com", {
      request: async () => {
        called = true;
      },
    }),
    RangeError,
  );
  assert.equal(called, false);
});

test("storm handler supports anonymous read-only CORS and preserves invalid input errors", async () => {
  const headers = {};
  let body;
  const response = {
    setHeader: (name, value) => {
      headers[name] = value;
    },
    end: (value) => {
      body = value;
    },
  };
  const handler = createStormHandler(async (mode) => {
    throw new RangeError(`Unknown mode ${mode}`);
  });
  await handler({ method: "GET", url: "/api/storms?mode=other" }, response);
  assert.equal(response.statusCode, 400);
  assert.equal(headers["Access-Control-Allow-Origin"], "*");
  assert.equal(JSON.parse(body).status, "unavailable");
  assert.deepEqual(JSON.parse(body).geojson.features, []);
});

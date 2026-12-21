import test from 'node:test';
import assert from 'node:assert/strict';
import { airCategory } from '../lib/environment.js';
import { loadFeed } from '../api/feed.js';
import { requestFeed } from '../src/feedRequest.js';

const now = () => Date.parse('2026-12-20T22:20:00Z');
const time = Date.parse('2026-12-20T22:00:00Z') / 1000;
const mockAir = () => ({
  current: { time, us_aqi: 58, european_aqi: 53, pm2_5: 17.4, pm10: 18.2, ozone: 8,
    nitrogen_dioxide: 48.5, sulphur_dioxide: 4.3, carbon_monoxide: 278, uv_index: 0 },
  hourly: { time: Array.from({ length: 30 }, (_, i) => time + 3600 * i),
    us_aqi: Array(30).fill(58), uv_index: Array(30).fill(0) },
  timezone: 'America/New_York',
});
function loadAir(raw, args = {}) {
  return loadFeed('airQuality', args, { now, storage: new Map(), request: async () => raw });
}

test('AQI category boundaries follow the US and European indices separately', () => {
  assert.deepEqual([0, 50, 51, 100, 101, 151, 201, 301].map(k => airCategory(k)),
    ['Good', 'Good', 'Moderate', 'Moderate', 'Unhealthy for sensitive groups', 'Unhealthy', 'Very unhealthy', 'Hazardous']);
  assert.deepEqual([20, 40, 60, 80, 100, 101].map(k => airCategory(k, true)),
    ['Good', 'Fair', 'Moderate', 'Poor', 'Very poor', 'Extremely poor']);
  for (const value of [-1, null, '0', NaN, Infinity]) assert.equal(airCategory(value), null);
});

test('air quality keeps genuine zero UV, gases, both indices and 24 upcoming UTC hours', async () => {
  const result = await loadAir(mockAir(), { lat: 0, lon: 179.8764 });
  const { details: d, time: timestamp } = result.items[0];
  assert.equal(result.status, 'available');
  assert.equal(d.modelBased, true);
  assert.deepEqual(result.center, { lat: 0, lon: 179.876 });
  assert.equal(timestamp, '2026-12-20T22:00:00.000Z');
  for (const [k, v] of Object.entries(mockAir().current)) if (k !== 'time') assert.equal(d[k], v);
  assert.equal(d.usCategory, 'Moderate');
  assert.equal(d.europeanCategory, 'Moderate');
  assert.equal(d.hourlyForecast.length, 24);
  assert.equal(d.hourlyForecast[0].time, '2026-12-20T23:00:00.000Z');
  assert.equal(d.hourlyForecast.at(-1).time, '2026-12-21T22:00:00.000Z');
  assert.equal(d.hourlyForecast[0].pm2_5, null);
});

test('a missing hourly pollutant marks even 24 otherwise complete hours as partial', async () => {
  const model = mockAir();
  for (const [key, value] of Object.entries(model.current)) {
    if (key !== 'time') model.hourly[key] = Array(30).fill(value);
  }
  assert.equal((await loadAir(model)).partial, false);
  model.hourly.ozone[24] = null;
  const report = await loadAir(model);
  assert.equal(report.partial, true);
  assert.equal(report.items[0].details.hourlyForecast.length, 24);
  assert.equal(report.items[0].details.hourlyForecast.at(-1).ozone, null);
});

test('incomplete models disclose gaps without coercing missing readings into zero', async () => {
  const r = await loadAir({ current: { time, european_aqi: 39, us_aqi: null, pm2_5: -1, uv_index: '0' } });
  assert.equal(r.partial, true);
  const d = r.items[0].details;
  assert.equal(d.usCategory, null);
  assert.equal(d.pm2_5, null);
  assert.equal(d.uv_index, null);
  assert.deepEqual(d.hourlyForecast, []);
});

test('missing, expired and future air quality timestamps cannot report current values', async () => {
  for (const stamp of [undefined, 0, time - 10800, time + 3600]) {
    await assert.rejects(loadAir({ current: { time: stamp, us_aqi: 1 } }), /No current/);
  }
  await assert.rejects(loadAir({ current: { time } }), /No current/);
});

test('air quality uses a fixed provider, separate location caches and coalesced concurrent requests', async () => {
  const urls = [];
  const options = { storage: new Map(), now, request: async url => { urls.push(new URL(url)); return mockAir(); } };
  const get = lat => loadFeed('airQuality', { lat, lon: -22, url: 'https://example.com/' }, options);
  const [r] = await Promise.all([get(55), get(55), get(40)]);
  assert.equal(r.items[0].lat, 55);
  assert.equal((await get(40)).cached, true);
  assert.equal(urls.length, 2);
  for (const url of urls) {
    assert.equal(url.origin, 'https://air-quality-api.open-meteo.com');
    assert.equal(url.searchParams.get('timeformat'), 'unixtime');
    assert.equal(url.searchParams.has('url'), false);
    assert.match(url.searchParams.get('current'), /us_aqi,european_aqi,pm2_5,pm10/);
  }
  await assert.rejects(get(100), /Latitude/);
});

const observed = [{ time_tag: '2026-12-20T18:00:00', Kp: 1.33, station_count: 7 }];
const forecast = [
  { time_tag: '2026-12-20T18:00:00', kp: 1.33, observed: 'observed' },
  { time_tag: '2026-12-20T21:00:00', kp: 5, observed: 'estimated', noaa_scale: 'G1' },
  { time_tag: '2026-12-21T00:00:00', kp: 4.67, observed: 'predicted', noaa_scale: 'G1' },
  { time_tag: '2026-12-21T03:00:00', kp: 7, observed: 'predicted' },
  { time_tag: '2026-12-21T06:00:00', kp: 7, observed: 'predicted' },
];
async function space(obs, predictions) {
  const result = await loadFeed('spaceWeather', {}, { now, storage: new Map(), request: async url => {
    assert.equal(new URL(url).origin, 'https://services.swpc.noaa.gov');
    const values = url.includes('forecast') ? predictions : obs;
    if (!values) throw new Error('SWPC unavailable');
    return values;
  } });
  assert.equal(result.items[0].lat, null);
  return result.items[0].details;
}
test('SWPC separates measured Kp, provisional estimates and future predictions with the earliest peak', async () => {
  const d = await space(observed, forecast);
  assert.equal(d.current.kp, 1.33);
  assert.equal(d.current.stations, 7);
  assert.equal(d.current.time, '2026-12-20T18:00:00.000Z');
  assert.equal(d.estimate.kp, 5);
  assert.equal(d.forecast[0].scale, 'G1');
  assert.equal(d.forecast.length, 3);
  assert.equal(d.peak.time, '2026-12-21T03:00:00.000Z');
  assert.equal(d.peak.scale, 'G3');
  assert.equal(d.partial, false);
});
test('SWPC keeps 9-minus in G4, reserves G5 for 9 and preserves published scales', async () => {
  const report = await space([{ ...observed[0], Kp: 8.67 }], [
    { ...forecast[2], kp: 5.67, noaa_scale: 'G1' },
    { ...forecast[3], kp: 8.67 },
    { ...forecast[4], kp: 9 },
  ]);
  assert.equal(report.current.scale, 'G4');
  assert.deepEqual(report.forecast.map(row => row.scale), ['G1', 'G4', 'G5']);
  assert.equal(report.peak.kp, 9);
  assert.equal(report.peak.scale, 'G5');
});

test('SWPC supports old header arrays and never treats invalid Kp as quiet', async () => {
  const d = await space([['time_tag','Kp'], ['2026-12-20 15:00:00','0.00'],
    ['2026-12-20 18:00:00',null], ['2026-12-20T21:00:00','12']], null);
  assert.equal(d.current.kp, 0);
  assert.equal(d.history.length, 1);
  assert.equal(d.partial, true);
  assert.equal(d.peak, null);
});
test('a failed observed product can use explicitly observed forecast rows only', async () => {
  const d = await space(null, forecast);
  assert.equal(d.current.type, 'observed');
  assert.equal(d.partial, true);
  assert.equal(d.observationAvailable, false);
});
test('forecast-only data keeps current Kp unavailable and has no invented observation time', async () => {
  const d = await space(null, forecast.slice(2));
  assert.equal(d.current, null);
  assert.equal(d.estimate, null);
  assert.equal(d.partial, true);
  assert.ok(d.peak);
});
test('empty and old space weather products fail without fabricated Kp', async () => {
  await assert.rejects(space(null, null), /SWPC unavailable/);
  await assert.rejects(space([{ time_tag: '2026-11-14T00:00:00', Kp: 1 }], []), /No recent/);
});
for (const [path, payload] of [
  ['/api/country?code=USA', { status: 'available', indicators: [], country: { code: 'USA' } }],
  ['/api/storms?mode=active', { status: 'live', storms: [], geojson: { type: 'FeatureCollection', features: [] } }],
]) test(`static preview recovers ${path} with the same read-only transport`, async () => {
  const calls = [];
  const { result } = await requestFeed(path, { pageOrigin: 'https://preview.example', fetchRequest: async (url, options) => {
    calls.push([url, options.credentials]);
    return url === path ? new Response('<!doctype html>') : Response.json(payload);
  } });
  assert.deepEqual(result, payload);
  assert.deepEqual(calls, [[path, undefined], ['https://turboworld.vercel.app' + path, 'omit']]);
});

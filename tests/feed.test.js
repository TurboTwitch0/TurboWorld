import test from 'node:test';
import assert from 'node:assert/strict';
import handler, { createHandler, loadFeed, createUpstream } from '../api/feed.js';
const FLIGHT_NOW = Date.now();

async function call(url, { method = 'GET', run = handler, query } = {}) {
  let body = '';
  const headers = new Map();
  const res = { statusCode: 0, setHeader: (name, value) => headers.set(name.toLowerCase(), value), end: value => { body = value || ''; } };
  await run({ url, method, query }, res);
  return { status: res.statusCode, headers, body, json: body ? JSON.parse(body) : null };
}

// These requests must fail before an external request can be constructed.
for (const [name, url] of [
  ['unknown feed', '/api/feed?kind=not-a-provider'],
  ['object prototype feed', '/api/feed?kind=__proto__'],
  ['out-of-range latitude', '/api/feed?kind=weather&lat=91'],
  ['out-of-range longitude', '/api/feed?kind=flights&lon=-181'],
  ['non-finite coordinate', '/api/feed?kind=weather&lat=Infinity'],
  ['non-numeric coordinate', '/api/feed?kind=flights&lon=https://untrusted.example'],
  ['too-short search', '/api/feed?kind=search&q=a'],
  ['oversized search', `/api/feed?kind=search&q=${'x'.repeat(101)}`],
]) {
  test(`${name} is rejected without upstream data`, async () => {
    const response = await call(url);
    assert.equal(response.status, 400);
    assert.equal(response.json.status, 'unavailable');
    assert.deepEqual(response.json.items, []);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });
}

test('unsupported methods cannot call a provider', async () => {
  let calls = 0;
  const run = createHandler(async () => { calls++; throw new Error('must not run'); });
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const response = await call('/api/feed?kind=weather', { method, run });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD, OPTIONS');
  }
  assert.equal(calls, 0);
});

test('public read-only CORS preflight returns no data and never calls an upstream', async () => {
  let requests = 0;
  const run = createHandler(async () => { requests++; throw new Error('must not request'); });
  const preflight = await call('/api/feed?kind=flights', { method: 'OPTIONS', run });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.body, '');
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.equal(preflight.headers.get('access-control-allow-methods'), 'GET, HEAD, OPTIONS');
  assert.equal(preflight.headers.get('access-control-expose-headers'), 'Retry-After');
  assert.equal(preflight.headers.has('access-control-allow-credentials'), false);
  assert.equal(requests, 0);
});

test('provider outages are explicit, uncacheable, and do not expose exception contents', async () => {
  const run = createHandler(async () => { throw new Error('Upstream debug secret=must-never-escape'); });
  const response = await call('/api/feed?kind=earthquakes', { run });
  assert.equal(response.status, 502);
  assert.equal(response.json.status, 'unavailable');
  assert.deepEqual(response.json.items, []);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(response.body, /must-never-escape|debug|secret=/);
  assert.match(response.json.error, /temporarily unavailable/);
});

test('HEAD verifies a valid response without sending its body', async () => {
  const run = createHandler(async () => ({ status: 'live', items: [{ id: 'example' }] }));
  const response = await call('/api/feed?kind=earthquakes', { method: 'HEAD', run });
  assert.equal(response.status, 200);
  assert.equal(response.body, '');
  assert.match(response.headers.get('cache-control'), /s-maxage=/);
});

test('headlines stay unlocated and unsafe links are not emitted', async () => {
  const rss = `<rss><channel>
    <item><title><![CDATA[World &amp; science]]></title><description>Latest <b>world</b> story</description><link>https://www.bbc.com/news/story-1</link><guid>story-1</guid><pubDate>Mon, 16 Nov 2026 01:00:00 GMT</pubDate></item>
    <item><title>Untrusted link</title><link>javascript:alert(1)</link><guid>story-2</guid></item>
  </channel></rss>`;
  const data = await loadFeed('news', {}, { storage: new Map(), request: async () => rss });
  assert.equal(data.items.length, 2);
  assert.equal(data.items[0].title, 'World & science');
  assert.equal(data.items[0].description, 'Latest world story');
  assert.equal(data.items[0].time, '2026-11-16T01:00:00.000Z');
  for (const item of data.items) {
    assert.equal(item.lat, null);
    assert.equal(item.lon, null);
    assert.equal(item.details.geolocated, false);
    assert.ok(item.url.startsWith('https://'));
  }
  assert.equal(data.items[1].url, 'https://www.bbc.com/news/world');
});

test('cached feeds avoid repeated upstream calls and refresh after expiry', async () => {
  const storage = new Map();
  let requests = 0;
  const request = async () => ({ features: [{ id: 'usgs-example', geometry: { coordinates: [-117, 34, 8] }, properties: { mag: 3.2, place: `Observation ${++requests}`, time: 1794787200000 } }] });
  const fresh = await loadFeed('earthquakes', {}, { storage, request });
  const cached = await loadFeed('earthquakes', {}, { storage, request });
  assert.equal(requests, 1);
  assert.equal(cached.cached, true);
  assert.deepEqual(cached.items, fresh.items);
  storage.get('earthquakes').expires = Date.now() - 1;
  const refreshed = await loadFeed('earthquakes', {}, { storage, request });
  assert.equal(requests, 2);
  assert.notEqual(refreshed.items[0].title, fresh.items[0].title);
});

test('failed providers do not create a cache entry or substitute data', async () => {
  const storage = new Map();
  await assert.rejects(loadFeed('iss', {}, { storage, request: async () => { throw new Error('offline'); } }), /offline/);
  assert.equal(storage.size, 0);
});

test('blank aircraft callsigns fall back to their registration', async () => {
  const data = await loadFeed('flights', { lat: 40, lon: -74 }, { storage: new Map(), request: async () => ({ now: FLIGHT_NOW, ac: [{ hex: 'abc123', flight: '       ', r: 'N100TW', lat: 40, lon: -73, alt_baro: 12000, gs: 250, seen_pos: 0 }] }) });
  assert.equal(data.items[0].title, 'N100TW');
  assert.equal(data.items[0].details.registration, 'N100TW');
});

test('aircraft use the fixed canonical coordinate endpoint with bounded regional coverage', async () => {
  let requested;
  await loadFeed('flights', { lat: 40.7, lon: -74, url: 'https://untrusted.example' }, { storage: new Map(), request: async url => {
    requested = url;
    return flightFixture();
  } });
  assert.equal(requested, 'https://opendata.adsb.fi/api/v3/lat/40.7/lon/-74/dist/250');
});

test('aircraft fail over to an independently attributed real source with a bounded per-source budget', async () => {
  const requests = [];
  const data = await loadFeed('flights', { lat: 51.5, lon: -0.12 }, { storage: new Map(), now: () => FLIGHT_NOW, request: async (url, type, options) => {
    requests.push({ url, type, options });
    if (url.startsWith('https://opendata.adsb.fi/')) throw new Error('Provider returned HTTP503');
    return flightFixture();
  } });
  assert.deepEqual(requests.map(r => r.url), [
    'https://opendata.adsb.fi/api/v3/lat/51.5/lon/-0.12/dist/250',
    'https://api.adsb.lol/v2/lat/51.5/lon/-0.12/dist/250',
  ]);
  assert.ok(requests.every(r => r.type === 'json' && r.options.attempts === 1 && r.options.timeoutMs === 4000));
  assert.equal(data.fallbackUsed, true);
  assert.equal(data.provider, 'adsb-lol');
  assert.equal(data.sourceUrl, 'https://adsb.lol/');
  assert.equal(data.items[0].source, 'adsb.lol community ADS-B network');
  assert.match(data.items[0].url, /^https:\/\/globe\.adsb\.lol\//);
  assert.equal(data.items[0].time, new Date(FLIGHT_NOW).toISOString());
});

test('a healthy source keeps attribution and does not make unnecessary backup requests', async () => {
  let requests = 0;
  const data = await loadFeed('flights', {}, { storage: new Map(), now: () => FLIGHT_NOW, request: async () => { requests++; return flightFixture(); } });
  assert.equal(requests, 1);
  assert.equal(data.provider, 'adsb-fi');
  assert.equal(data.fallbackUsed, false);
  assert.equal(data.sourceUrl, 'https://adsb.fi/');
  assert.equal(data.items[0].source, data.source);
  assert.match(data.dataTerms, /personal\/noncommercial/);
  assert.match(data.attribution, /https:\/\/adsb\.fi\//);
});

test('missing, old and future source times cannot be replaced with the receive time', async () => {
  for (const invalidTime of [undefined, null, NaN, FLIGHT_NOW - 90001, FLIGHT_NOW + 5001]) {
    let requests = 0;
    await assert.rejects(loadFeed('flights', {}, { storage: new Map(), now: () => FLIGHT_NOW, request: async () => {
      requests++;
      return { ...flightFixture(), now: invalidTime };
    } }), /timestamp/);
    assert.equal(requests, 2);
  }
});

test('invalid source payloads trigger fallback rather than a false live empty feed', async () => {
  let requests = 0;
  const data = await loadFeed('flights', {}, { storage: new Map(), now: () => FLIGHT_NOW, request: async () => {
    requests++;
    return requests === 1 ? { now: FLIGHT_NOW, message: 'Provider error' } : flightFixture();
  } });
  assert.equal(data.fallbackUsed, true);
  assert.equal(data.items.length, 1);
});

test('only explicitly aged recent positions become source observations, preserving original coordinates and time', async () => {
  const fresh = flightFixture().ac[0];
  const raw = { now: FLIGHT_NOW, ac: [
    { ...fresh, hex: 'fresh1', seen_pos: 1.25 },
    { ...fresh, hex: 'oldpos', seen_pos: 61 },
    { ...fresh, hex: 'unknown', seen_pos: undefined },
    { ...fresh, hex: 'negative', seen_pos: -1 },
    { ...fresh, hex: undefined },
    { ...fresh, hex: 'fresh1', lat: 41 },
  ] };
  const data = await loadFeed('flights', {}, { storage: new Map(), now: () => FLIGHT_NOW, request: async () => raw });
  assert.equal(data.items.length, 1);
  assert.equal(data.positionsOmitted, 5);
  assert.equal(data.items[0].lat, fresh.lat);
  assert.equal(data.items[0].lon, fresh.lon);
  assert.equal(data.items[0].time, new Date(FLIGHT_NOW - 1250).toISOString());
  assert.equal(raw.ac[0].seen_pos, 1.25);
});

test('a genuine empty region stays empty when independent sources report no aircraft', async () => {
  const data = await loadFeed('flights', { lat: -50, lon: -140 }, { storage: new Map(), now: () => FLIGHT_NOW, request: async () => ({ now: FLIGHT_NOW, ac: [], total: 0 }) });
  assert.equal(data.status, 'live');
  assert.deepEqual(data.items, []);
  assert.equal(data.total, 0);
  assert.equal(data.provider, 'adsb-fi');
});

test('sources containing only stale or unknown-age positions do not masquerade as a live empty region', async () => {
  for (const seen_pos of [61, undefined]) {
    await assert.rejects(loadFeed('flights', {}, { storage: new Map(), now: () => FLIGHT_NOW,
      request: async () => ({ now: FLIGHT_NOW, ac: [{ ...flightFixture().ac[0], seen_pos }] }),
    }), /no recent timestamped positions/);
  }
});

test('search text is encoded into a fixed provider URL', async () => {
  let requested;
  await loadFeed('search', { q: 'London&url=https://untrusted.example', url: 'https://untrusted.example' }, { storage: new Map(), request: async url => { requested = new URL(url); return { results: [] }; } });
  assert.equal(requested.origin, 'https://geocoding-api.open-meteo.com');
  assert.equal(requested.searchParams.get('name'), 'London&url=https://untrusted.example');
  assert.equal(requested.searchParams.has('url'), false);
});

test('slow forecasts have up to 16s without extending the retry budget', async t => {
  const waits = [];
  const timeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', ms => {
    waits.push(ms);
    return timeout(ms);
  });
  let clock = 0;
  const storage = new Map();
  const request = createUpstream({
    now: () => clock,
    fetchRequest: async () => {
      if (!clock) {
        clock += 3200;
        return new Response('', { status: 503 });
      }
      clock += 12262;
      return Response.json({ current: { time: '2026-11-16T01:00', temperature_2m: 8 },
        utc_offset_seconds: 0, timezone: 'UTC', daily: {} });
    },
  });
  const data = await loadFeed('weather', {}, { storage, now: () => Date.parse('2026-11-16T01:00Z'), request });
  assert.equal(data.items[0].details.temperature_2m, 8);
  assert.deepEqual(waits, [16000, 12800]);
  const slow = createUpstream({
    now: () => clock,
    fetchRequest: async () => {
      clock += 15990;
      throw new Error('forecast timed out');
    },
  });
  await assert.rejects(slow('https://api.open-meteo.com/v1/forecast', 'json', { timeoutMs: 16_000 }), /timed out/);
  assert.deepEqual(waits, [16000, 12800, 16000]);
});

test('weather observation time accounts for provider timezone offset', async () => {
  const data = await loadFeed('weather', {}, { storage: new Map(), now: () => Date.parse('2026-11-16T01:00Z'), request: async () => ({ current: { time: '2026-11-15T20:00', temperature_2m: 12, apparent_temperature: 10, wind_speed_10m: 5, weather_code: 0 }, utc_offset_seconds: -18000, timezone: 'America/New_York', daily: {} }) });
  assert.equal(data.items[0].time, '2026-11-16T01:00:00.000Z');
  assert.equal(data.items[0].details.modelBased, true);
  assert.deepEqual(data.items[0].details.hourlyForecast, []);
});

test('hourly weather keeps upcoming model times, valid values, and a bounded horizon', async () => {
  const data = await loadFeed('weather', { lat: 27.717, lon: 85.324 }, {
    storage: new Map(), now: () => Date.parse('2026-12-06T18:15Z'),
    request: async url => {
      const query = new URL(url).searchParams;
      assert.equal(query.get('timezone'), 'auto');
      assert.equal(query.get('forecast_hours'), '8');
      assert.equal(query.get('forecast_days'), '5');
      return {
        current: { time: '2026-12-07T00:00', temperature_2m: 5, apparent_temperature: 3, wind_speed_10m: 8, weather_code: null },
        utc_offset_seconds: 20700,
        timezone: 'Asia/Kathmandu',
        hourly: {
          time: ['2026-12-06T23:00', '2026-12-07T00:00', '2026-12-07T01:00', '2026-12-07T02:00', '2026-12-07T03:00', '2026-12-07T04:00', '2026-12-07T05:00', '2026-12-07T06:00', '2026-12-07T07:00'],
          temperature_2m: [5, 4, 3, null, 1, 0, 1, 3, 4],
          precipitation_probability: [3, 4, 0, 120, 15, 1, 0, 0, 1],
          weather_code: [3, 66, 67, null, 45, 2, 1, 0, 0],
        },
      };
    },
  });
  const weather = data.items[0];
  assert.equal(weather.time, '2026-12-06T18:15:00.000Z');
  assert.equal(weather.title, 'Conditions unavailable');
  assert.equal(weather.details.hourlyForecast.length, 5);
  assert.deepEqual(weather.details.hourlyForecast[0], {
    time: '2026-12-07T01:00', temperature: 3, precipitationProbability: 0, conditions: 'Freezing rain',
  });
  assert.equal(weather.details.hourlyForecast.at(-1).time, '2026-12-07T06:00');
});

const caltransCamera = (overrides = {}) => ({
  cctv: {
    index: '196', inService: 'true', recordTimestamp: { recordEpoch: '1715124427' },
    location: { district: '7', locationName: 'I-110 · Avenue 26', nearbyPlace: 'Los Angeles', latitude: '34.0837', longitude: '-118.2215', route: 'I-110', direction: 'South' },
    imageData: { streamingVideoURL: 'https://wzmedia.dot.ca.gov/D7/CCTV-196.stream/playlist.m3u8', static: { currentImageURL: 'https://cwwp2.dot.ca.gov/data/d7/cctv/image/example.jpg' } },
    ...overrides,
  },
});

test('camera regions are a fixed allowlist and cannot introduce an arbitrary upstream', async () => {
  for (const region of ['https://untrusted.example', '__proto__', 'california/../../secrets', 'unknown']) {
    const response = await call(`/api/feed?kind=cameras&region=${encodeURIComponent(region)}`);
    assert.equal(response.status, 400);
    assert.equal(response.json.status, 'unavailable');
    assert.match(response.json.error, /california or london/);
  }
});

test('Caltrans cameras expose genuine HLS and snapshot URLs without inventing frame freshness', async () => {
  const data = await loadFeed('cameras', { region: 'california' }, { storage: new Map(), request: async () => ({ data: [caltransCamera()] }) });
  assert.equal(data.status, 'live');
  assert.equal(data.region, 'california');
  assert.equal(data.items.length, 3);
  const camera = data.items[0];
  assert.equal(camera.kind, 'cameras');
  assert.equal(camera.lat, 34.0837);
  assert.equal(camera.lon, -118.2215);
  assert.equal(camera.details.mediaType, 'hls');
  assert.equal(camera.details.mode, 'video');
  assert.match(camera.details.streamUrl, /^https:\/\/wzmedia\.dot\.ca\.gov\//);
  assert.match(camera.details.snapshotUrl, /^https:\/\/cwwp2\.dot\.ca\.gov\//);
  assert.equal(camera.details.status, 'available');
  assert.equal(camera.time, null);
  assert.equal(camera.details.updatedAt, null);
  assert.equal(camera.details.providerFrameTime, null);
  assert.equal(camera.details.catalogUpdatedAt, '2024-05-07T23:27:07.000Z');
});

test('partial camera-provider failure preserves actual successful cameras and reports the missing district', async () => {
  const request = async url => {
    if (url.includes('/d7/')) throw new Error('Provider offline');
    return { data: [caltransCamera({ location: { district: url.includes('/d3/') ? '3' : '4', locationName: 'Traffic camera', latitude: '37', longitude: '-121' } })] };
  };
  const data = await loadFeed('cameras', { region: 'california' }, { storage: new Map(), request });
  assert.equal(data.status, 'live');
  assert.equal(data.partial, true);
  assert.equal(data.items.length, 2);
  assert.equal(data.sourceStatuses.filter(source => source.status === 'unavailable').length, 1);
});

test('camera data rejects unsafe media URLs and out-of-range coordinates', async () => {
  const request = async () => ({ data: [
    caltransCamera({ location: { latitude: '999', longitude: '-118' } }),
    caltransCamera({ imageData: { streamingVideoURL: 'javascript:alert(1)', static: { currentImageURL: 'https://dot.ca.gov.untrusted.example/camera.jpg' } } }),
    caltransCamera({ imageData: { streamingVideoURL: '', static: { currentImageURL: 'https://cwwp2.dot.ca.gov/image.jpg' } } }),
  ] });
  const data = await loadFeed('cameras', { region: 'california' }, { storage: new Map(), request });
  assert.equal(data.items.length, 3); // One valid snapshot in each of three district fixtures.
  assert.ok(data.items.every(camera => camera.details.mediaType === 'snapshot' && camera.details.mode === 'image'));
});

test('TfL video entries are described as recent clips instead of continuous live streams', async () => {
  const request = async () => [{ id: 'JamCams_example', commonName: 'A406 London', lat: 51.6, lon: -0.01, additionalProperties: [
    { key: 'available', value: 'true', modified: '2026-11-07T19:02:51.727Z' },
    { key: 'videoUrl', value: 'https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/example.mp4' },
    { key: 'imageUrl', value: 'https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/example.jpg' },
  ] }];
  const data = await loadFeed('cameras', { region: 'london' }, { storage: new Map(), request });
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].details.mediaType, 'clip');
  assert.match(data.items[0].description, /looping traffic clip/);
  assert.match(data.items[0].details.note, /not continuous/);
  assert.equal(data.items[0].details.providerFrameTime, null);
  assert.equal(data.items[0].time, null);
});

test('complete camera failure returns an explicit uncacheable unavailable response', async () => {
  const run = createHandler((kind, params) => loadFeed(kind, params, { storage: new Map(), request: async () => { throw new Error('offline'); } }));
  const response = await call('/api/feed?kind=cameras&region=california', { run });
  assert.equal(response.status, 502);
  assert.equal(response.json.status, 'unavailable');
  assert.deepEqual(response.json.items, []);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('camera regions have independent cached catalogues', async () => {
  const storage = new Map();
  const request = async url => url.includes('tfl.gov.uk') ? [{ id: 'london', lat: 51.5, lon: -0.1, additionalProperties: [{ key: 'imageUrl', value: 'https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/example.jpg' }] }] : { data: [caltransCamera()] };
  await loadFeed('cameras', { region: 'california' }, { storage, request });
  await loadFeed('cameras', { region: 'london' }, { storage, request });
  assert.equal(storage.size, 2);
  assert.ok(storage.has('cameras:california') && storage.has('cameras:london'));
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const flightFixture = () => ({ now: FLIGHT_NOW, ac: [{ hex: 'abc123', flight: 'TW123', lat: 40, lon: -73, alt_baro: 12000, gs: 250, track: 45, seen_pos: 0 }] });
const issFixture = () => ({ latitude: 1, longitude: 2, altitude: 420, velocity: 27500, timestamp: Math.floor(FLIGHT_NOW / 1000) });
const issElements = {
  NORAD_CAT_ID: 25544, EPOCH: '2026-12-06T11:42:48.070368', MEAN_MOTION: 15.4975101,
  ECCENTRICITY: 0.0007282, INCLINATION: 51.63, RA_OF_ASC_NODE: 167.3732,
  ARG_OF_PERICENTER: 101.3387, MEAN_ANOMALY: 258.842, BSTAR: 0.0001746,
  MEAN_MOTION_DOT: 0.0000944, MEAN_MOTION_DDOT: 0,
};
const gpAddress = 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=CSV';
const supGpAddress = 'https://celestrak.org/NORAD/elements/supplemental/sup-gp.php?CATNR=25544&FORMAT=CSV';
const satnogsAddress = 'https://db.satnogs.org/api/tle/?norad_cat_id=25544';
// SatNOGS DB, Space-Track.org elements for ISS (25544), 29 December 2026.
// Archived for the comparison with CelesTrak below, never used by the app.
const satnogsPair = {
  norad_cat_id: 25544,
  tle1: '1 25544U 98067A   26363.44199439  .00005721  00000-0  10797-3 0  9995',
  tle2: '2 25544  51.6327  53.6515 0006433 180.3438 179.7547 15.50043346602025',
};
function issCsv(...records) {
  const fields = [...Object.keys(issElements), 'DATA_SOURCE'];
  return [fields.join(','), ...records.map(record => fields.map(field => record[field]).join(','))].join('\r\n');
}

test('ISS falls back to a labeled estimate from fresh published elements and reuses the elements', async () => {
  const paths = [];
  let clock = Date.parse('2026-12-06T18:28:38Z');
  const options = {
    storage: new Map(), now: () => clock,
    async request(address, type, options) {
      paths.push(address);
      assert.deepEqual(options, { timeoutMs: 6000, attempts: 1, redirect: 'error' });
      if (address.startsWith('https://api.wheretheiss.at/')) {
        assert.equal(type, 'json');
        return { ...issFixture(), timestamp: clock / 1000 - 60 };
      }
      assert.equal(type, 'csv');
      return issCsv(issElements);
    },
  };
  const result = await loadFeed('iss', {}, options);
  assert.deepEqual(paths, ['https://api.wheretheiss.at/v1/satellites/25544', gpAddress]);
  assert.equal(result.provider, 'celestrak');
  assert.equal(result.fallbackUsed, true);
  assert.equal(result.providerUpdatedAt, '2026-12-06T11:42:48.070Z');
  const [item] = result.items;
  assert.equal(item.details.modelBased, true);
  assert.equal(item.details.elementsEpoch, result.providerUpdatedAt);
  assert.equal(item.time, '2026-12-06T18:28:38.000Z');
  assert.ok(Math.abs(item.lat - 34.7013) < .002);
  assert.ok(Math.abs(item.lon - -39.7740) < .002);
  assert.ok(Math.abs(item.details.altitude - 415.55) < .2);
  clock += 5001;
  const advanced = await loadFeed('iss', {}, options);
  assert.equal(paths.length, 3);
  assert.notEqual(advanced.items[0].lon, item.lon);
});

test('ISS rejects missing coordinates and old orbital elements', async () => {
  await assert.rejects(loadFeed('iss', {}, {
    storage: new Map(), now: () => Date.parse('2026-12-08T12:00:00Z'),
    request: async (address) => address.startsWith('https://api.wheretheiss.at/')
      ? { ...issFixture(), longitude: null }
      : issCsv(issElements),
  }), /old or invalid ISS orbital elements/);
});

test('the ISS ground track uses published elements for ordered predictions only', async () => {
  const start = Date.parse('2026-12-06T18:28:38Z');
  const report = await loadFeed('issOrbit', {}, {
    storage: new Map(), now: () => start,
    request: async (address) => {
      assert.equal(address, gpAddress);
      return issCsv(issElements);
    },
  });
  assert.equal(report.providerUpdatedAt, '2026-12-06T11:42:48.070Z');
  const { modelBased, orbitPath, elementsEpoch } = report.items[0].details;
  assert.equal(modelBased, true);
  assert.equal(elementsEpoch, report.providerUpdatedAt);
  assert.equal(orbitPath.length, 46);
  for (const [minute, point] of orbitPath.entries()) {
    assert.equal(Date.parse(point.time), start + minute * 60_000);
    assert.ok(Number.isFinite(point.lat) && Math.abs(point.lat) <= 90);
    assert.ok(Number.isFinite(point.lon) && Math.abs(point.lon) <= 180);
  }
  assert.ok(Math.abs(orbitPath[0].lat - 34.7013) < .002);
  assert.notEqual(orbitPath.at(-1).lat, orbitPath[0].lat);
});

test('an ISS track and a position fallback share a pending elements request', async () => {
  const waiting = deferred();
  const start = Date.parse('2026-12-06T18:28:38Z');
  let elementRequests = 0;
  const options = {
    storage: new Map(), now: () => start,
    async request(address) {
      if (address.startsWith('https://api.wheretheiss.at/')) throw new Error('Unavailable');
      elementRequests++;
      await waiting.promise;
      return issCsv(issElements);
    },
  };
  const track = loadFeed('issOrbit', {}, options);
  const position = loadFeed('iss', {}, options);
  waiting.resolve();
  const [ground, estimated] = await Promise.all([track, position]);
  assert.equal(elementRequests, 1);
  assert.equal(ground.items[0].lat, estimated.items[0].lat);
  assert.equal(ground.items[0].lon, estimated.items[0].lon);
});

test('stale GP uses the ISS-E segment covering each minute and attributes the supplemental source', async () => {
  const first = { ...issElements, EPOCH: '2026-12-08T06:00:00', DATA_SOURCE: 'ISS-E' };
  const next = { ...first, EPOCH: '2026-12-08T12:00:00', MEAN_ANOMALY: 300 };
  const calls = [];
  let clock = Date.parse('2026-12-08T11:45:00Z');
  const options = {
    now: () => clock, storage: new Map(),
    async request(address, type) {
      calls.push(address);
      assert.equal(type, 'csv');
      if (address === gpAddress) return issCsv(issElements);
      assert.equal(address, supGpAddress);
      return issCsv(next, { ...first, EPOCH: '2026-12-08T11:40:00', DATA_SOURCE: 'ISS-TLE' }, first);
    },
  };
  const result = await loadFeed('issOrbit', {}, options);
  const [item] = result.items;
  const { orbitPath, elementsEpoch } = item.details;
  assert.deepEqual(calls, [gpAddress, supGpAddress]);
  assert.equal(result.provider, 'celestrak-supgp');
  assert.equal(result.fallbackUsed, true);
  assert.equal(item.details.supplemental, true);
  assert.equal(result.providerUpdatedAt, '2026-12-08T06:00:00.000Z');
  assert.equal(elementsEpoch, result.providerUpdatedAt);
  assert.match(result.sourceUrl, /sup-gp-queries\.php$/);
  assert.equal(item.source, result.source);
  assert.equal(item.details.modelBased, true);
  assert.equal(orbitPath.length, 46);
  assert.equal(orbitPath[15].time, '2026-12-08T12:00:00.000Z');
  assert.equal(orbitPath.at(-1).time, '2026-12-08T12:30:00.000Z');

  const matchingPrimary = await loadFeed('issOrbit', {}, {
    now: () => Date.parse(next.EPOCH + 'Z'), storage: new Map(), request: async () => issCsv(next),
  });
  assert.deepEqual(orbitPath[15], matchingPrimary.items[0].details.orbitPath[0]);

  clock += 16 * 60_000;
  const refreshed = await loadFeed('issOrbit', {}, options);
  assert.deepEqual(calls, [gpAddress, supGpAddress]);
  assert.equal(refreshed.providerUpdatedAt, '2026-12-08T12:00:00.000Z');
  assert.equal(refreshed.items[0].time, '2026-12-08T12:01:00.000Z');
  clock += 2 * 60 * 60_000;
  await loadFeed('issOrbit', {}, options);
  assert.deepEqual(calls, [gpAddress, supGpAddress, gpAddress, supGpAddress]);
});

test('an ISS model refresh failure retains the valid elements and their original epoch, never an old coordinate', async () => {
  const start = Date.parse('2026-12-06T18:28:38Z');
  let clock = start;
  let attempts = 0;
  const options = {
    now: () => clock, storage: new Map(),
    async request(address) {
      if (address !== gpAddress) throw new Error('tracker unavailable');
      attempts++;
      if (attempts === 1) return issCsv(issElements);
      if (attempts === 2) throw new Error('connection lost');
      if (attempts === 3) return 'unexpected HTML';
      return issCsv({ ...issElements, EPOCH: '2026-12-07T00:00:00Z' });
    },
  };
  const original = await loadFeed('issOrbit', {}, options);
  const hour = 3_600_000;
  for (const elapsed of [2, 3, 4, 5]) {
    clock = start + hour * elapsed;
    const [orbit, position] = await Promise.all([
      loadFeed('issOrbit', {}, options), loadFeed('iss', {}, options),
    ]);
    for (const result of [orbit, position]) {
      assert.equal(result.items[0].details.modelBased, true);
      assert.equal(result.items[0].details.elementsRefreshFailed, true);
      assert.equal(result.providerUpdatedAt, original.providerUpdatedAt);
      assert.equal(Date.parse(result.items[0].time), clock);
      assert.notEqual(result.items[0].lon, original.items[0].lon);
    }
    assert.equal(orbit.items[0].lon, position.items[0].lon);
  }
  assert.equal(attempts, 3);
  clock = start + 6 * hour;
  const recovered = await loadFeed('issOrbit', {}, options);
  assert.equal(attempts, 4);
  assert.equal(recovered.items[0].details.elementsRefreshFailed, undefined);
  assert.equal(recovered.providerUpdatedAt, '2026-12-07T00:00:00.000Z');
});

test('a failed ISS refresh never extends the validity of the last model', async () => {
  const epoch = Date.parse(issElements.EPOCH + 'Z');
  let clock = epoch + 23 * 3_600_000;
  let calls = 0;
  const options = {
    storage: new Map(), now: () => clock,
    async request(address) {
      if (address === gpAddress && ++calls === 1) return issCsv(issElements);
      throw new Error('Offline');
    },
  };
  await loadFeed('issOrbit', {}, options);
  clock += 2 * 3_600_000;
  await assert.rejects(loadFeed('issOrbit', {}, options));
  await assert.rejects(loadFeed('iss', {}, options));
  assert.equal(calls, 2);
});

test('a gap or invalid supplemental segment never returns a partial prediction', async () => {
  const first = { ...issElements, EPOCH: '2026-12-08T06:00:00', DATA_SOURCE: 'ISS-E' };
  const calls = [];
  const options = {
    now: () => Date.parse('2026-12-08T11:45:00Z'), storage: new Map(),
    async request(address) {
      calls.push(address);
      return address === gpAddress ? issCsv(issElements) : issCsv(
        first,
        { ...first, EPOCH: '2026-12-08T12:00:00', BSTAR: '' },
        { ...first, EPOCH: '2026-12-08T12:05:00' },
      );
    },
  };
  await assert.rejects(loadFeed('issOrbit', {}, options), /do not cover the full ISS prediction/);
  await assert.rejects(loadFeed('issOrbit', {}, options), /do not cover the full ISS prediction/);
  assert.deepEqual(calls, [gpAddress, supGpAddress, satnogsAddress]);
});

test('a GP HTTP error pauses new CelesTrak calls while the live ISS tracker stays independent', async () => {
  const calls = [];
  const start = Date.parse('2026-12-08T11:45:00Z');
  const options = {
    now: () => start, storage: new Map(),
    request: createUpstream({
      now: () => start,
      async fetchRequest(address, options) {
        calls.push(address);
        if (address === gpAddress) {
          assert.equal(options.headers.Accept, 'text/csv');
          return new Response('', { status: 503 });
        }
        if (address === satnogsAddress) {
          assert.equal(options.headers.Accept, 'application/json');
          return Response.json([]);
        }
        assert.match(address, /^https:\/\/api\.wheretheiss\.at\//);
        return Response.json({ ...issFixture(), timestamp: start / 1000 });
      },
    }),
  };
  await assert.rejects(loadFeed('issOrbit', {}, options), /Provider returned HTTP 503/);
  await assert.rejects(loadFeed('issOrbit', {}, options), /Provider returned HTTP 503/);
  const current = await loadFeed('iss', {}, options);
  assert.equal(current.provider, 'wheretheissat');
  assert.deepEqual(calls, [gpAddress, satnogsAddress, 'https://api.wheretheiss.at/v1/satellites/25544']);
});

test('an ISS tracker response arriving after four seconds still uses its observation time', async () => {
  const start = Date.parse('2026-12-29T18:41:18Z');
  let clock = start;
  const calls = [];
  const result = await loadFeed('iss', {}, {
    storage: new Map(), now: () => clock,
    async request(address, type, { timeoutMs }) {
      calls.push(address);
      clock += 4317;
      if (clock - start > timeoutMs) throw new Error('Timeout');
      return { ...issFixture(), timestamp: start / 1000 };
    },
  });
  assert.deepEqual(calls, ['https://api.wheretheiss.at/v1/satellites/25544']);
  assert.equal(result.provider, 'wheretheissat');
  assert.equal(result.fallbackUsed, false);
  assert.equal(Date.parse(result.items[0].time), start);
});

test('an independent ISS pair serves both estimates during an outage and agrees with the published GP', async () => {
  const start = Date.parse('2026-12-29T18:41:18Z');
  let clock = start;
  const calls = [];
  const options = {
    storage: new Map(), now: () => clock,
    async request(address, type, settings) {
      calls.push(address);
      assert.equal(settings.attempts, 1);
      if (address === satnogsAddress) {
        assert.equal(type, 'json');
        return [satnogsPair];
      }
      throw new Error('Unavailable');
    },
  };
  const [forecast, estimate] = await Promise.all(['issOrbit', 'iss'].map(kind => loadFeed(kind, {}, options)));
  for (const result of [forecast, estimate]) {
    assert.equal(result.provider, 'satnogs');
    assert.match(result.source, /SatNOGS DB/);
    assert.equal(new URL(result.sourceUrl).hostname, 'db.satnogs.org');
    assert.equal(result.providerUpdatedAt, '2026-12-29T10:36:28.315Z');
    assert.equal(result.fallbackUsed, true);
    assert.equal(result.items[0].details.modelBased, true);
    assert.equal(result.items[0].details.supplemental, undefined);
    assert.equal(Date.parse(result.items[0].time), start);
  }
  assert.equal(estimate.items[0].lat, forecast.items[0].lat);
  const reference = await loadFeed('issOrbit', {}, {
    storage: new Map(), now: () => start, request: async () => issCsv({
      ...issElements, EPOCH: '2026-12-29T10:36:28.315296', MEAN_MOTION: 15.50043346,
      ECCENTRICITY: 0.0006433, INCLINATION: 51.6327, RA_OF_ASC_NODE: 53.6515,
      ARG_OF_PERICENTER: 180.3438, MEAN_ANOMALY: 179.7547, BSTAR: 0.00010797,
      MEAN_MOTION_DOT: 0.00005721,
    }),
  });
  const points = forecast.items[0].details.orbitPath;
  assert.equal(points.length, 46);
  for (const [i, point] of points.entries()) {
    const expected = reference.items[0].details.orbitPath[i];
    assert.equal(point.time, expected.time);
    assert.ok(Math.abs(point.lat - expected.lat) < 0.00005);
    assert.ok(Math.abs(point.lon - expected.lon) < 0.00005);
  }
  clock += 300_000;
  const next = await loadFeed('issOrbit', {}, options);
  assert.notEqual(next.items[0].lon, forecast.items[0].lon);
  assert.deepEqual(calls.sort(), [gpAddress, satnogsAddress, 'https://api.wheretheiss.at/v1/satellites/25544'].sort());
});

test('the ISS fallback rejects corrupted, wrong, future and expired TLE records', async () => {
  const epoch = Date.parse('2026-12-29T10:36:28.315Z');
  for (const [patch, age] of [
    [{}, -1], [{}, 86_400_001], [{ norad_cat_id: 25545 }, 10_000],
    [{ tle2: satnogsPair.tle2.replace('51.6327', '51.6328') }, 10_000],
    [{ tle1: satnogsPair.tle1.slice(0, 68) }, 10_000],
    [{ tle2: satnogsPair.tle2.replace('25544', '25454') }, 10_000],
  ]) {
    const options = {
      storage: new Map(), now: () => epoch + age,
      async request(address) {
        if (address === satnogsAddress) return [{ ...satnogsPair, ...patch }];
        throw new Error('Offline');
      },
    };
    await assert.rejects(loadFeed('issOrbit', {}, options), /Offline/);
    await assert.rejects(loadFeed('iss', {}, options), /Offline/);
  }
});

test('concurrent polls for the same flight area share one provider request', async () => {
  const waiting = deferred(), storage = new Map();
  let requests = 0;
  const request = async () => { requests++; await waiting.promise; return flightFixture(); };
  const options = { storage, request };
  const first = loadFeed('flights', { lat: 40, lon: -74 }, options);
  const second = loadFeed('flights', { lat: 40, lon: -74 }, options);
  const third = loadFeed('flights', { lat: 40, lon: -74 }, options);
  assert.equal(requests, 1);
  waiting.resolve();
  const results = await Promise.all([first, second, third]);
  assert.ok(results.every(result => result === results[0]));
  const cached = await loadFeed('flights', { lat: 40, lon: -74 }, options);
  assert.equal(cached.cached, true);
  assert.equal(requests, 1);
});

test('failed shared requests are released so a subsequent poll can recover', async () => {
  const waiting = deferred(), storage = new Map();
  let requests = 0;
  const request = async () => {
    requests++;
    if (requests <= 2) await waiting.promise;
    return flightFixture();
  };
  const first = loadFeed('flights', {}, { storage, request });
  const second = loadFeed('flights', {}, { storage, request });
  const failures = Promise.allSettled([first, second]);
  waiting.reject(new Error('temporary failure'));
  assert.ok((await failures).every(result => result.status === 'rejected'));
  assert.equal(storage.size, 0);
  const recovered = await loadFeed('flights', {}, { storage, request });
  assert.equal(requests, 3);
  assert.equal(recovered.items[0].title, 'TW123');
});

test('temporary flight outages return the last same-area snapshot with its original source and timestamps', async () => {
  const storage = new Map();
  let clock = FLIGHT_NOW, offline = false;
  const request = async url => {
    if (offline || url.startsWith('https://opendata.adsb.fi/')) throw new Error('upstream debug output');
    return flightFixture();
  };
  const run = createHandler((kind, params) => loadFeed(kind, params, { storage, request, now: () => clock }));
  const address = '/api/feed?kind=flights&lat=40&lon=-74';
  const first = await call(address, { run });
  assert.equal(first.status, 200);
  assert.equal(first.json.provider, 'adsb-lol');
  clock += 5001;
  offline = true;
  const stale = await call(address, { run });
  assert.equal(stale.status, 502);
  assert.equal(stale.headers.get('cache-control'), 'no-store');
  assert.deepEqual(stale.json, {
    ...first.json, status: 'unavailable', stale: true,
    lastAttemptAt: stale.json.lastAttemptAt, error: 'Public community ADS-B networks is temporarily unavailable. Try refreshing later.',
  });
  assert.ok(Number.isFinite(Date.parse(stale.json.lastAttemptAt)));
  assert.doesNotMatch(stale.body, /upstream debug output/);
  const otherArea = await call('/api/feed?kind=flights&lat=41&lon=-74', { run });
  assert.equal(otherArea.status, 502);
  assert.deepEqual(otherArea.json.items, []);
  assert.equal(otherArea.json.stale, undefined);
  clock = FLIGHT_NOW + 120_000;
  const expired = await call(address, { run });
  assert.equal(expired.status, 502);
  assert.deepEqual(expired.json.items, []);
  assert.equal(expired.json.stale, undefined);
  assert.equal(storage.size, 0);
});

test('a fresh empty flight report clears the same area’s last good snapshot', async () => {
  const storage = new Map();
  let clock = FLIGHT_NOW, sourceState = 'aircraft';
  const request = async () => {
    if (sourceState === 'offline') throw new Error('offline');
    return sourceState === 'aircraft' ? flightFixture() : { now: clock, ac: [], total: 0 };
  };
  const run = createHandler((kind, params) => loadFeed(kind, params, { storage, request, now: () => clock }));
  const address = '/api/feed?kind=flights';
  assert.equal((await call(address, { run })).json.items.length, 1);
  sourceState = 'empty';
  clock += 5001;
  const empty = await call(address, { run });
  assert.equal(empty.status, 200);
  assert.equal(empty.json.status, 'live');
  assert.deepEqual(empty.json.items, []);
  assert.equal(empty.json.stale, undefined);
  sourceState = 'offline';
  clock += 5001;
  const outage = await call(address, { run });
  assert.equal(outage.status, 502);
  assert.deepEqual(outage.json.items, []);
  assert.equal(outage.json.stale, undefined);
});

for (const [kind, fixture] of [['flights', flightFixture], ['iss', issFixture]]) {
  test(`${kind} refreshes at five seconds while retaining provider observation timestamps`, async () => {
    const storage = new Map();
    let clock = FLIGHT_NOW, requests = 0;
    const request = async () => { requests++; return fixture(); };
    const options = { storage, request, now: () => clock };
    const first = await loadFeed(kind, {}, options);
    const observedTime = first.items[0].time;
    clock = FLIGHT_NOW + 4999;
    assert.equal((await loadFeed(kind, {}, options)).cached, true);
    assert.equal(requests, 1);
    clock = FLIGHT_NOW + 5000;
    const next = await loadFeed(kind, {}, options);
    assert.equal(requests, 2);
    assert.equal(next.items[0].time, observedTime);
    const reportedAt = kind === 'flights' ? FLIGHT_NOW : Math.floor(FLIGHT_NOW / 1000) * 1000;
    assert.equal(observedTime, new Date(reportedAt).toISOString());
  });
}

test('panning retains at most 256 cached areas and preserves recently used entries', async () => {
  const storage = new Map();
  const options = { storage, request: async () => flightFixture(), now: () => FLIGHT_NOW };
  for (let i = 0; i < 256; i++) await loadFeed('flights', { lat: 0, lon: i / 2 }, options);
  assert.equal(storage.size, 256);
  await loadFeed('flights', { lat: 0, lon: 0 }, options); // Keep the active area recent.
  await loadFeed('flights', { lat: 0, lon: 128 }, options);
  assert.equal(storage.size, 256);
  assert.equal(storage.has('flights:0:0'), true);
  assert.equal(storage.has('flights:0:0.5'), false);
});

test('distinct overlapping areas are bounded without blocking a shared active-area request', async () => {
  const storage = new Map(), waiting = deferred();
  let requests = 0;
  const options = { storage, request: async () => { requests++; await waiting.promise; return flightFixture(); } };
  const active = Array.from({ length: 64 }, (_, lat) => loadFeed('flights', { lat, lon: 0 }, options));
  const shared = loadFeed('flights', { lat: 0, lon: 0 }, options);
  assert.equal(requests, 64);
  const run = createHandler((kind, params) => loadFeed(kind, params, options));
  const overloaded = await call('/api/feed?kind=flights&lat=64&lon=0', { run });
  assert.equal(overloaded.status, 503);
  assert.equal(overloaded.headers.get('retry-after'), '1');
  assert.equal(overloaded.headers.get('cache-control'), 'no-store');
  assert.equal(requests, 64);
  waiting.resolve();
  await Promise.all([...active, shared]);
});

test('provider 429 Retry-After prevents immediate retries and cools down other areas at that origin', async () => {
  let clock = 1000, requests = 0;
  const request = createUpstream({ now: () => clock, fetchRequest: async () => {
    requests++;
    return requests === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '12' } }) : new Response('{"ok":true}', { status: 200 });
  } });
  await assert.rejects(request('https://api.adsb.lol/v2/point/40/-74/250'), /rate-limited/);
  assert.equal(requests, 1);
  clock = 12999;
  await assert.rejects(request('https://api.adsb.lol/v2/point/41/-74/250'), /rate-limited/);
  assert.equal(requests, 1);
  clock = 13000;
  assert.deepEqual(await request('https://api.adsb.lol/v2/point/41/-74/250'), { ok: true });
  assert.equal(requests, 2);
});

test('HTTP-date Retry-After is honored without waiting in the request handler', async () => {
  let clock = Date.parse('2026-11-16T04:00:00Z'), requests = 0;
  const request = createUpstream({ now: () => clock, fetchRequest: async () => {
    requests++;
    return new Response('', { status: 503, headers: { 'Retry-After': 'Mon, 16 Nov 2026 04:00:20 GMT' } });
  } });
  await assert.rejects(request('https://api.wheretheiss.at/v1/satellites/25544'), /rate-limited/);
  clock += 19999;
  await assert.rejects(request('https://api.wheretheiss.at/v1/satellites/25544'), /rate-limited/);
  assert.equal(requests, 1);
});

test('public adsb.fi requests at different areas respect its one-second origin limit', async () => {
  let clock = FLIGHT_NOW;
  const starts = [], waits = [];
  const request = createUpstream({ now: () => clock, delay: async milliseconds => { waits.push(milliseconds); clock += milliseconds; }, fetchRequest: async () => {
    starts.push(clock);
    return new Response('{"ok":true}', { status: 200 });
  } });
  await request('https://opendata.adsb.fi/api/v3/lat/40/lon/-74/dist/250', 'json', { attempts: 1 });
  await request('https://opendata.adsb.fi/api/v3/lat/41/lon/-74/dist/250', 'json', { attempts: 1 });
  assert.deepEqual(starts, [FLIGHT_NOW, FLIGHT_NOW + 1050]);
  assert.deepEqual(waits, [1050]);
});

test('bounded flight requests do not retry the same failed provider before trying its independent backup', async () => {
  let requests = 0;
  const request = createUpstream({ fetchRequest: async () => { requests++; return new Response('', { status: 503 }); } });
  await assert.rejects(request('https://api.adsb.lol/v2/lat/40/lon/-74/dist/250', 'json', { attempts: 1, timeoutMs: 4000 }), /503/);
  assert.equal(requests, 1);
});

test('rate-limited feeds return Retry-After and explicit unavailable data, never a false live result', async () => {
  const request = createUpstream({ fetchRequest: async () => new Response('', { status: 429, headers: { 'Retry-After': '15' } }) });
  const run = createHandler((kind, params) => loadFeed(kind, params, { request, storage: new Map() }));
  const response = await call('/api/feed?kind=flights', { run });
  assert.equal(response.status, 503);
  assert.equal(response.json.status, 'unavailable');
  assert.deepEqual(response.json.items, []);
  assert.equal(response.headers.get('retry-after'), '15');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('flight cooldown uses the earliest provider recovery, including on a retained snapshot', async () => {
  let clock = FLIGHT_NOW, limited = false;
  const storage = new Map();
  const request = createUpstream({ now: () => clock, fetchRequest: async url => {
    if (!limited) return Response.json(flightFixture());
    const primary = url.startsWith('https://opendata.adsb.fi/');
    if (!primary) clock += 2000;
    const seconds = primary ? '6' : '5';
    return new Response('', { status: 429, headers: { 'Retry-After': seconds } });
  } });
  const run = createHandler((kind, params) => loadFeed(kind, params, { storage, request, now: () => clock }));
  const address = '/api/feed?kind=flights';
  const fresh = await call(address, { run });
  limited = true;
  clock += 5001;
  const stale = await call(address, { run });
  assert.equal(stale.status, 503);
  assert.equal(stale.headers.get('retry-after'), '4');
  assert.equal(stale.headers.get('cache-control'), 'no-store');
  assert.equal(stale.json.status, 'unavailable');
  assert.equal(stale.json.stale, true);
  assert.deepEqual(stale.json.items, fresh.json.items);
  limited = false;
  clock += 4000;
  const recovered = await call(address, { run });
  assert.equal(recovered.status, 200);
  assert.equal(recovered.json.status, 'live');
  assert.equal(recovered.json.stale, undefined);
});

test('a cooled-down flight backup does not delay recovery of the eligible primary source', async () => {
  const request = createUpstream({ fetchRequest: async url => url.startsWith('https://opendata.adsb.fi/')
    ? new Response('', { status: 502 })
    : new Response('', { status: 429, headers: { 'Retry-After': '60' } }),
  });
  const run = createHandler((kind, params) => loadFeed(kind, params, { request, storage: new Map() }));
  const response = await call('/api/feed?kind=flights', { run });
  assert.equal(response.status, 502);
  assert.equal(response.headers.has('retry-after'), false);
  assert.equal(response.json.status, 'unavailable');
});

test('fast telemetry headers expire after five seconds and browser caches must revalidate', async () => {
  const run = createHandler(async () => ({ status: 'live', items: [] }));
  for (const [kind, seconds] of [['flights', 5], ['iss', 5], ['earthquakes', 60], ['cameras', 300]]) {
    const response = await call(`/api/feed?kind=${kind}`, { run });
    assert.equal(response.headers.get('cache-control'), `public, max-age=0, s-maxage=${seconds}, must-revalidate`);
    assert.doesNotMatch(response.headers.get('cache-control'), /stale-while-revalidate/);
  }
});

test('ADS-B distinguishes true heading, ground track, magnetic heading and unreported directions', async () => {
  const base = flightFixture().ac[0];
  const raw = { now: FLIGHT_NOW, ac: [
    {...base, true_heading:51, mag_heading:44},
    {...base, hex:'abca02', track:0, true_heading:null, alt_baro:null, alt_geom:13400},
    {...base, hex:'abca03', track:null, true_heading:-1, mag_heading:210, alt_baro:'ground', gs:-1, flight:' ', r:'N123'}
  ] };
  const {items:[a,b,c]}=await loadFeed('flights',{}, {storage:new Map(),now:()=>FLIGHT_NOW,request:async()=>raw});
  assert.deepEqual([a.details.heading,a.details.headingSource,a.details.track,a.details.magneticHeading],[51,'true',45,44]);
  assert.deepEqual([b.details.heading,b.details.headingSource,b.details.altitude,b.details.altitudeSource],[0,'track',13400,'geometric']);
  assert.deepEqual([c.details.heading,c.details.track,c.details.altitude,c.details.speed],[null,null,'ground',null]);
  assert.equal(c.title,'N123');
  assert.equal(c.details.callsign,null);
});

test('unreadable USGS and EONET documents are not successful empty observation sets', async () => {
  for (const [kind, key] of [['earthquakes','features'],['events','events']]) {
    for (const raw of [{}, {[key]:[null]}, {[key]:{}}]) {
      await assert.rejects(loadFeed(kind,{}, {storage:new Map(),request:async()=>raw}),/USGS|EONET/);
    }
    const empty=await loadFeed(kind,{}, {storage:new Map(),request:async()=>({[key]:[]})});
    assert.deepEqual(empty.items,[]);
  }
});

test('an unreported earthquake depth or timestamp is unknown, including epoch conversions', async () => {
  const result=await loadFeed('earthquakes',{}, {storage:new Map(),request:async()=>({
    metadata:{generated:null},features:[{id:'quake-1',geometry:{coordinates:[0,0,null]},properties:{mag:null,time:null,updated:null}}]
  })});
  const item=result.items[0];
  assert.equal(result.providerUpdatedAt,null);
  assert.equal(item.time,null);
  assert.equal(item.details.updated,null);
  assert.equal(item.details.depth,null);
  assert.equal(item.details.magnitude,null);
  assert.equal(item.details.tsunami,null);
  assert.equal(item.lat,0);
});

test('camera catalogues cannot synthesize zero coordinates from blank or absent fields', async () => {
  const request=async()=>({data:[null,...[null,undefined,'   ',false,'0x01'].map(latitude=>caltransCamera({
    location:{latitude,longitude:'-120',district:'7'}
  }))]});
  await assert.rejects(loadFeed('cameras',{region:'california'},{storage:new Map(),request}), /no usable cameras/);
});

test('headline text handles hexadecimal references and invalid codepoints without losing good stories', async () => {
  const xml='<rss><channel><item><title>A &#x2014; B &#9999999999; &#55396; &amp;lt;</title><link>https://www.bbc.com.example.org/</link></item><item><title>Second</title></item></channel></rss>';
  const result=await loadFeed('news',{}, {storage:new Map(),request:async()=>xml});
  assert.equal(result.items.length,2);
  assert.equal(result.items[0].title,'A — B \ufffd \ufffd &lt;');
  assert.equal(result.items[0].url,'https://www.bbc.com/news/world');
});

test('stale or unzoned forecasts never enter the current weather cache', async () => {
  const now=()=>Date.parse("2026-12-02T12:00:00Z");
  for(const [time,offset] of [['2026-12-01T12:00',0], ['2026-12-03T12:00',0], ['2026-12-02T12:00',null], ['2026-12-02T12:00',100000]]) {
    const storage=new Map();
    const request=async()=>({current:{time,temperature_2m:12},utc_offset_seconds:offset});
    await assert.rejects(loadFeed('weather',{}, {storage,request,now}), /forecast|stale or invalid/);
    assert.equal(storage.size,0);
  }
});

test('weather marks partial models, keeps valid zeroes and aligns each daily value with its date', async () => {
  const model = {
    utc_offset_seconds: 0,
    current: {
      time: '2026-12-07T20:00', temperature_2m: 0, apparent_temperature: -4,
      weather_code: 0, relative_humidity_2m: 25, wind_speed_10m: 0, wind_gusts_10m: 0, cloud_cover: 0,
    },
    hourly: {
      time: ['2026-12-07T21:00', '2026-12-07T22:00', '2026-12-07T23:00',
        '2026-12-08T00:00', '2026-12-08T01:00', '2026-12-08T02:00'],
      temperature_2m: [0, -1, -2, -3, -4, -5], precipitation_probability: [0, 0, 0, 20, 0, 0],
      weather_code: [0, 1, 2, 3, 2, 0],
    },
    daily: {
      time: ['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11'],
      temperature_2m_max: [7, 8, 9, 10, 11], temperature_2m_min: [0, -4, -3, -5, -3],
      weather_code: [0, 0, 3, 2, 1], precipitation_probability_max: [0, 20, 50, 10, 0],
    },
  };
  const load = () => loadFeed('weather', {}, { now: () => Date.parse('2026-12-07T20:10Z'),
    request: async () => model, storage: new Map() });
  const complete = await load();
  assert.equal(complete.partial, false);
  assert.equal(complete.items[0].details.wind_speed_10m, 0);
  assert.deepEqual(complete.items[0].details.daily.temperature_2m_min, [0, -4, -3, -5, -3]);

  model.daily.precipitation_probability_max[2] = 130;
  const gap = await load();
  assert.equal(gap.partial, true);
  assert.equal(gap.items[0].details.daily.precipitation_probability_max[2], null);

  model.current.relative_humidity_2m = -1;
  model.daily.time[1] = '2026-12-07';
  model.daily.time[3] = '2026-11-31';
  model.daily.time[4] = '2026-12-22';
  model.hourly.time[5] = '2027-12-08T02:00';
  const badDates = (await load()).items[0].details;
  assert.equal(badDates.relative_humidity_2m, null);
  assert.equal(badDates.hourlyForecast.length, 5);
  assert.deepEqual(badDates.daily.time, ['2026-12-07','2026-12-09']);
  assert.deepEqual(badDates.daily.temperature_2m_max, [7, 9]);

  model.current.time = '2026-11-31T20:00';
  await assert.rejects(loadFeed('weather', {}, { now: () => Date.parse('2026-12-01T20:10Z'),
    request: async () => model, storage: new Map() }), /no current/);
});

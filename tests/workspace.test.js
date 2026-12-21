import test from 'node:test';
import assert from 'node:assert/strict';
import { haversineKm, validateFence, isInsideFence, evaluateAlerts, toCSV, toGeoJSON, parseGeoJSON, answerQuestion, trackHistory } from '../src/workspace.js';

const observation = { id: 'q1', kind: 'earthquakes', title: 'M 5.1 offshore', lat: 0, lon: 0, source: 'USGS', time: 123, details: { magnitude: 5.1 } };
const fence = { id: 'area1', name: 'Observed area', lat: 0, lon: 0, radiusKm: 100, kinds: ['earthquakes'] };

test('haversine handles distance, antimeridian and antipodes', () => {
  assert.equal(haversineKm(0, 0, 0, 0), 0);
  assert.ok(Math.abs(haversineKm(0, 0, 0, 1) - 111.195) < .01);
  assert.ok(Math.abs(haversineKm(0, 179, 0, -179) - 222.39) < .02);
  assert.ok(Number.isFinite(haversineKm(10, 20, -10, -160)));
  for (const args of [[91, 0, 0, 0], [0, -181, 0, 0], [NaN, 0, 0, 0], ['0', 0, 0, 0]]) assert.throws(() => haversineKm(...args), TypeError);
});

test('geofences validate, include boundary and filter categories', () => {
  assert.equal(validateFence(fence).name, 'Observed area');
  for (const bad of [{ ...fence, radiusKm: 0 }, { ...fence, radiusKm: NaN }, { ...fence, lat: 91 }, { ...fence, name: '' }, { ...fence, kinds: ['invented'] }]) assert.throws(() => validateFence(bad), TypeError);
  assert.equal(isInsideFence(observation, fence), true);
  assert.equal(isInsideFence({ ...observation, kind: 'ships' }, fence), false);
  assert.equal(isInsideFence({ ...observation, lat: 50 }, fence), false);
  assert.equal(isInsideFence({ ...observation, lat: 1 }, { ...fence, radiusKm: haversineKm(0, 0, 1, 0) }), true);
  assert.equal(isInsideFence({ ...observation, lat: NaN }, fence), false);
});

test('alerts suppress duplicate polls and do not conflate encoded IDs', () => {
  const first = evaluateAlerts([observation, observation], [fence]);
  assert.equal(first.alerts.length, 1);
  assert.equal(first.alerts[0].time, 123);
  assert.equal(evaluateAlerts([observation], [fence], first.seenIds).alerts.length, 0);
  assert.equal(evaluateAlerts([{ ...observation, id: 'q2' }], [fence], first.seenIds).alerts.length, 1);
  const other = evaluateAlerts([{ ...observation, id: 'c' }, { ...observation, id: 'b:c' }], [{ ...fence, id: 'a:b' }, { ...fence, id: 'a' }]);
  assert.equal(new Set(other.alerts.map(a => a.id)).size, 4);
});

test('valid international IDs survive alert matching and GeoJSON round trips without truncation', () => {
  const ids = ['国'.repeat(25), 'a'.repeat(159) + '🛩', 'a'.repeat(159) + '🚁'];
  const items = parseGeoJSON(JSON.stringify(toGeoJSON(ids.map(id => ({ ...observation, id })))));
  assert.equal(new Set(items.map(item => item.id)).size, ids.length);
  assert.deepEqual(parseGeoJSON(JSON.stringify(toGeoJSON(items))).map(item => item.id), items.map(item => item.id));
  const zone = { ...fence, id: 'area-🌍' };
  const match = evaluateAlerts([{ ...observation, id: '\udc01' }, observation], [zone]);
  assert.deepEqual(match.seenIds, [encodeURIComponent(zone.id) + ':q1']);
  for (const id of ['a\ud800', '\udc01', 'a'.repeat(2050), '🛩'.repeat(200)]) {
    assert.throws(() => parseGeoJSON(JSON.stringify(toGeoJSON([{ ...observation, id }]))), /point ID/);
  }
});

test('CSV escapes quotes/newlines and neutralizes spreadsheet formulas', () => {
  const csv = toCSV([{ ...observation, title: '  =HYPERLINK("evil")', source: '@SUM(1)', url: '+cmd', lon: -122.5 }, { ...observation, title: 'a,"b"\nc', source: '-cmd' }]);
  assert.match(csv, /"'  =HYPERLINK\(""evil""\)"/);
  assert.match(csv, /"'@SUM\(1\)"/);
  assert.match(csv, /"'\+cmd"/);
  assert.match(csv, /"-122.5"/);
  assert.match(csv, /"a,""b""\nc"/);
  assert.match(csv, /"'-cmd"/);
});

test('GeoJSON export/import round trips with constrained plain-text properties', () => {
  const geo = toGeoJSON([observation]);
  assert.deepEqual(geo.features[0].geometry.coordinates, [0, 0]);
  const parsed = parseGeoJSON(JSON.stringify(geo));
  assert.equal(parsed[0].title, observation.title);
  assert.equal(parsed[0].source, 'Imported GeoJSON');
  const hostile = { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [20, 30] }, properties: { title: '<img onerror=alert(1)>hello' + 'x'.repeat(200), url: 'javascript:alert(1)', kind: 'invented', details: { html: '<script/>' } } }] };
  const item = parseGeoJSON(JSON.stringify(hostile))[0];
  assert.equal(item.title.length, 140);
  assert.equal(item.title.startsWith('hello'), true);
  assert.equal(item.kind, 'custom');
  assert.equal(item.url, undefined);
  assert.deepEqual(item.details, { imported: true });
});

test('imports derive stable point identities across no-ID files and preserve explicit IDs safely', () => {
  const collection = (title, lon, lat, id) => JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', id, geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { title } }] });
  const first = parseGeoJSON(collection('First location', 10, 20))[0];
  const second = parseGeoJSON(collection('Second location', 30, 40))[0];
  assert.notEqual(first.id, second.id);
  assert.equal(parseGeoJSON(collection('First location', 10, 20))[0].id, first.id);
  assert.match(first.id, /^import-/);
  assert.equal(parseGeoJSON(JSON.stringify(toGeoJSON([first])))[0].id, first.id);
  assert.equal(parseGeoJSON(collection('Named location', 10, 20, 'q1'))[0].id, 'import-q1');
  assert.equal(parseGeoJSON(collection('Named location', 10, 20, 'import-existing'))[0].id, 'import-existing');
  const unnamed = JSON.parse(collection(undefined, 10, 20));
  unnamed.features.push(JSON.parse(collection(undefined, 30, 40)).features[0]);
  const forward = parseGeoJSON(JSON.stringify(unnamed));
  unnamed.features.reverse();
  const reverse = parseGeoJSON(JSON.stringify(unnamed));
  assert.equal(forward[0].id, reverse[1].id);
});

test('GeoJSON rejects malformed geometry, out-of-range coordinates and oversized sets', () => {
  const collection = geometry => JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry }] });
  for (const value of ['{', '{}', '[]', collection(null), collection({ type: 'LineString', coordinates: [[1, 2], [2, 3]] }), collection({ type: 'Point', coordinates: [181, 0] }), collection({ type: 'Point', coordinates: [1, 91] }), collection({ type: 'Point', coordinates: ['1', 2] }), collection({ type: 'Point', coordinates: [1, 2, 3] })]) assert.throws(() => parseGeoJSON(value), TypeError);
  assert.throws(() => parseGeoJSON(JSON.stringify({ type: 'FeatureCollection', features: Array(5001).fill(null) })), /5,000/);
  assert.throws(() => toGeoJSON([{ ...observation, lon: Infinity }]), TypeError);
});

test('local assistant answers from loaded data only, including magnitudes and nearby', () => {
  const items = [observation, { ...observation, id: 'q2', title: 'M 3.0 inland', lat: 10, details: { magnitude: 3 } }, { ...observation, id: 'p1', kind: 'flights', title: 'British Airways BAW42', lat: 1 }];
  const strongest = answerQuestion('strongest earthquake', items);
  assert.equal(strongest.items[0].id, 'q1');
  assert.match(strongest.text, /Local data search/);
  assert.match(answerQuestion('how many flights', items).text, /1 loaded observations/);
  assert.equal(answerQuestion('earthquakes near 0, 0 within 100 km', items).items.length, 1);
  assert.equal(answerQuestion('find British Airways', items).items[0].id, 'p1');
  assert.equal(answerQuestion('flights near 100, 0', items).items.length, 0);
  assert.match(answerQuestion('nearby earthquakes', items).text, /include latitude/);
  assert.match(answerQuestion('find nonexistent', items).text, /no matching/);
});

test('history retains actual new samples, expires old records and bounds storage', () => {
  const now = 1_800_000_000_000;
  let history = trackHistory([], [observation], now);
  assert.equal(history[0].positionStatus, 'observed');
  assert.equal(history[0].observedAt, now);
  assert.equal(trackHistory(history, [observation], now + 1).length, 1);
  history = trackHistory(history, [{ ...observation, lat: 1 }], now + 1000);
  assert.equal(history.length, 2);
  assert.equal(trackHistory(history, [], now + 86400001).length, 1);
  const many = Array.from({ length: 5002 }, (_, i) => ({ ...observation, id: String(i) }));
  assert.equal(trackHistory([], many, now).length, 5000);
  assert.throws(() => trackHistory([], [], NaN), TypeError);
});

test('vessel zones stay opt-in even after restoring an old fence without categories', () => {
  const vessel = {...observation, kind:'ships', id:'ais-example'};
  const reports = [vessel, observation];
  const legacy = {...fence, kinds:undefined};
  const marine = {...fence, kinds:['ships']};
  assert.deepEqual(evaluateAlerts(reports, [legacy]).alerts.map(row=>row.kind), ['earthquakes']);
  assert.deepEqual(evaluateAlerts(reports, [marine]).alerts.map(row=>row.kind), ['ships']);
  assert.deepEqual(answerQuestion('count AIS vessels',reports).items,[vessel]);
  for (const kind of ['conflict','cables']) {
    const collection = {...observation, kind};
    assert.deepEqual(answerQuestion('count '+kind,[...reports, collection]).items,[collection]);
  }
});

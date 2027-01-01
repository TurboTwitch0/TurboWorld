import test from 'node:test';
import assert from 'node:assert/strict';
import { exploreItems, matchesFlightFilter, activitySourceKeys, nearestFlight, rankMatches } from '../src/explorer.js';

const now = Date.parse('2026-11-16T12:00:00Z');
const report = (id, changes = {}) => ({
  id, kind: 'flights', title: id, description: '', source: 'ADSB.fi', lat: 0, lon: 0,
  time: new Date(now - 1000).toISOString(), details: { speed: 200, altitude: 10000 }, ...changes,
});
const ids = items => items.map(item => item.id);

test('nearest flight considers the current map centre, active filter and actual fresh reports', () => {
  const west = report('west', { lon: 179.95 });
  const east = report('east', { lon: -179.9, details: { speed: 200, military: true } });
  const reports = [
    report('stationary', { lon: 180, details: { speed: 0 } }),
    report('taxi', { lon: 180, details: { speed: 53, altitude: 'ground' } }),
    report('old', { lon: 180, time: now - 15001 }),
    report('future', { lon: 180, time: now + 5001 }),
    report('unknown time', { lon: 180, time: null }),
    report('model', { lon: 180, details: { speed: 500, modelBased: true } }),
    report('file', { lon: 180, details: { speed: 500, imported: true } }),
    report('no location', { lat: NaN, lon: 180 }),
    report('camera', { kind: 'cameras', lon: 180 }),
    east, west,
  ];
  const origin = { lat: 0, lon: -180 };
  const nearest = nearestFlight(reports, origin, 'airborne', now);
  assert.equal(nearest.item, west);
  assert.ok(nearest.km > 5.55 && nearest.km < 5.57);
  assert.equal(nearestFlight(reports, origin, 'military', now).item, east);
  assert.equal(nearestFlight(reports, { lat: 0, lon: 540.09 }, 'all', now).item, east);
  assert.equal(nearestFlight(reports, origin, 'emergency', now), undefined);
  assert.equal(nearestFlight(reports, origin, 'airborne', now + 15000).item.id, 'future');
  assert.equal(nearestFlight(reports, origin, 'airborne', now + 20002), undefined);
  assert.equal(nearestFlight(reports, { lat: 91, lon: 0 }, 'airborne', now), undefined);
});

test('aircraft classifications match map thresholds, flags, and jet prefixes', () => {
  assert.equal(matchesFlightFilter(report('fast'), 'airborne'), true);
  for (const details of [{ speed: 40 }, { speed: 200, altitude: 'ground' }, {}, { speed: null }]) {
    assert.equal(matchesFlightFilter(report('ground', { details }), 'airborne'), false);
  }
  assert.equal(matchesFlightFilter(report('mil', { details: { military: true } }), 'military'), true);
  assert.equal(matchesFlightFilter(report('mil', { details: { military: 'true' } }), 'military'), false);
  assert.equal(matchesFlightFilter(report('squawk', { details: { emergency: '7700' } }), 'emergency'), true);
  assert.equal(matchesFlightFilter(report('normal'), 'emergency'), false);
  for (const aircraftType of ['C25B', 'GLF6', 'FA8X', 'LJ45', 'E55P']) {
    assert.equal(matchesFlightFilter(report(aircraftType, { details: { aircraftType } }), 'jets'), true);
  }
  assert.equal(matchesFlightFilter(report('airliner', { details: { aircraftType: 'B738' } }), 'jets'), false);
  assert.equal(matchesFlightFilter(report('all'), 'all'), true);
  assert.equal(matchesFlightFilter(report('unknown'), 'unknown'), false);
  assert.equal(matchesFlightFilter(report('quake', { kind: 'earthquakes' }), 'military'), true);
});

test('literal search intersects case/accent-insensitive terms across real record fields', () => {
  const sao = report('br', { title: 'São Paulo [LIVE]', description: 'Coastal arrival', details: {
    callsign: 'TAM123', registration: 'PR-ABC', aircraftType: 'A320', country: 'Brasil', operator: 'LATAM', region: 'South America',
  } });
  const other = report('other', { title: 'São Paulo', details: { callsign: 'GLO321' } });
  assert.deepEqual(ids(exploreItems([sao, other], { query: ' SAO  latam ADSB.fi ' })), ['br']);
  for (const query of ['tám123', 'pr-abc a320', 'brasil america', 'coastal arrival', '[live]']) {
    assert.deepEqual(ids(exploreItems([sao, other], { query })), ['br']);
  }
  assert.deepEqual(exploreItems([sao, other], { query: 'sao missing' }), []);
  assert.deepEqual(exploreItems([sao], { query: '.*' }), []);
  assert.deepEqual(exploreItems([sao], { query: 'military' }), []);
});

test('catalogue ranking reuses the right camera and keeps changing reports searchable', () => {
  const road = report('sdot-1234', {
    kind: 'cameras', title: 'Óðinsgata', source: 'Metro',
    details: { code: 1234, region: 'west', route: 'B-5', directoryDate: '2026-12-01' },
  });
  const name = report('other', { title: 'At 1234', kind: 'cameras' });
  const live = report('custom-1', { title: 'Pier', kind: 'cameras', details: { code: 'WX' } });
  const airplane = report('air', { title: 'In flight', details: { callsign: 'ALA421' } });
  const list = [name, live, airplane, road];
  const search = query => ids(exploreItems(list, { query }));
  assert.deepEqual(search('1234'), ['sdot-1234', 'other']);
  assert.deepEqual(search('WEST roads B-5 metro'), [road.id]);
  assert.deepEqual(search('WX'), [live.id]);
  assert.deepEqual(search('ala421'), [airplane.id]);
  live.title = 'Ferry';
  live.details.code = 'Harbor';
  airplane.details.callsign = 'ALA422';
  for (const query of ['Pier', 'WX', 'ALA421']) assert.deepEqual(search(query), []);
  assert.deepEqual(search('ferry harbor'), [live.id]);
  assert.deepEqual(search('ALA422'), [airplane.id]);
  const newer = { ...road, title: 'East bridge', details: { ...road.details, code: 4910 } };
  assert.deepEqual(exploreItems([newer, road], { query: '4910' }), [newer]);
  assert.deepEqual(exploreItems([newer, road], { query: 'oðinsgata' }), [road]);
  // Both IDs contain the digits. Only the original code is an exact match.
  assert.deepEqual(exploreItems([newer, road], { query: '1234' }), [road, newer]);
  assert.deepEqual(rankMatches([name, road], '1234'), [road, name]);
});

test('camera searches accept plain spellings without broadening local letters or callsigns', () => {
  const camera = (id, title, description = '') =>
    report(id, { kind: 'cameras', title, description, details: { directoryDate: '2027-01-01' } });
  const bodoe = camera('a', 'Bodø');
  const plain = camera('b', 'Bodo');
  const mention = camera('c', 'Harbour', 'Bodo');
  const north = camera('d', 'Tromsø · Kjær', 'View across the fjord');
  const south = camera('e', 'Þrengsli · Hveragerði');
  const reports = [mention, bodoe, plain, north, south, camera('f', 'Hohenpeißenberg'),
    camera('g', 'Łódź'), report('flight', { title: 'BODØ', details: { callsign: 'BODØ' } })];
  const search = query => ids(exploreItems(reports, { query }));
  assert.deepEqual(search('Bodo'), ['b', 'a', 'c']);
  assert.deepEqual(search('Bodø'), ['a', 'flight']);
  assert.deepEqual(search('tromso KJAER'), ['d']);
  assert.deepEqual(search('Tromsø kjaer'), ['d']);
  assert.deepEqual(search('ThRENGSLI hveragerdi'), ['e']);
  assert.deepEqual(search('hohenpeissenberg'), ['f']);
  assert.deepEqual(search('lodz'), ['g']);
  assert.deepEqual(search('þ'), ['e']);
  assert.deepEqual(search('æ'), ['d']);
  assert.deepEqual(search('Bodo'), ['b', 'a', 'c']);
  assert.equal(north.title, 'Tromsø · Kjær');
});

test('fresh flights use source-age boundaries and never download-time fallbacks', () => {
  const reports = [
    report('now', { time: now }),
    report('old-boundary', { time: now - 15000 }),
    report('old', { time: now - 15001 }),
    report('future-boundary', { time: now + 5000 }),
    report('future', { time: now + 5001 }),
    report('missing', { time: undefined, details: { receivedAt: now, updatedAt: now } }),
    report('invalid', { time: 'invalid' }),
    report('numeric-string', { time: String(now) }),
    report('empty', { time: '' }),
    report('quake', { kind: 'earthquakes', time: now - 86400000 }),
  ];
  assert.deepEqual(ids(exploreItems(reports, { onlyFresh: true, now })), ['now', 'old-boundary', 'future-boundary', 'quake']);
  assert.deepEqual(ids(exploreItems(reports, { onlyFresh: true, now: NaN })), ['quake']);
});

test('saved filtering intersects search and freshness by stable record ID', () => {
  const reports = [report('saved'), report('unsaved'), report('old-saved', { time: now - 60000 })];
  assert.deepEqual(ids(exploreItems(reports, { onlySaved: true, watchIds: ['saved', 'old-saved', 'gone'], onlyFresh: true, query: 'saved', now })), ['saved']);
  assert.deepEqual(exploreItems(reports, { onlySaved: true }), []);
});

test('recent sorting uses actual source timestamps and retains order for missing or equal times', () => {
  const reports = [report('missing', { time: undefined }), report('older', { time: now - 5000 }), report('new'), report('invalid', { time: 'bad' }), report('same')];
  assert.deepEqual(ids(exploreItems(reports, { sort: 'recent' })), ['new', 'same', 'older', 'missing', 'invalid']);
  assert.deepEqual(ids(exploreItems([report('epoch', { time: 0 }), report('missing', { time: undefined })], { sort: 'recent' })), ['epoch', 'missing']);
});

test('nearest sorting validates coordinates and handles the antimeridian', () => {
  const reports = [report('far', { lon: 160 }), report('missing', { lat: NaN }), report('across', { lon: -179 }), report('near', { lon: 178 }), report('invalid', { lat: 91 })];
  assert.deepEqual(ids(exploreItems(reports, { sort: 'nearest', center: { lat: 0, lon: 179 } })), ['near', 'across', 'far', 'missing', 'invalid']);
  assert.deepEqual(ids(exploreItems(reports, { sort: 'nearest', center: { lat: 91, lon: 0 } })), ids(reports));
  assert.deepEqual(ids(exploreItems(reports, { sort: 'nearest' })), ids(reports));
});

test('speed sorting keeps missing, null, and invalid values after actual stationary aircraft', () => {
  const speed = (id, value) => report(id, { details: { speed: value } });
  const reports = [speed('null', null), speed('zero', 0), speed('slow', 100), speed('fast', '450'), speed('missing', undefined), speed('empty', ''), speed('invalid', Infinity), speed('negative', -1)];
  assert.deepEqual(ids(exploreItems(reports, { sort: 'speed' })), ['fast', 'slow', 'zero', 'null', 'missing', 'empty', 'invalid', 'negative']);
});

test('alphabetical sort handles accents and numbered titles without changing equal-title order', () => {
  const reports = [report('z', { title: 'Zulu' }), report('10', { title: 'Flight 10' }), report('2', { title: 'Flight 2' }), report('a', { title: 'Álpha' }), report('a2', { title: 'alpha' })];
  assert.deepEqual(ids(exploreItems(reports, { sort: 'az' })), ['a', 'a2', '2', '10', 'z']);
});

test('every explorer mode returns a new array and preserves frozen input records', () => {
  const first = Object.freeze({ ...report('z'), details: Object.freeze({ speed: 100 }) });
  const second = Object.freeze({ ...report('a'), details: Object.freeze({ speed: 300 }) });
  const reports = Object.freeze([first, second]);
  for (const sort of ['default', 'recent', 'nearest', 'speed', 'az', 'unknown']) {
    const result = exploreItems(reports, { sort, center: { lat: 0, lon: 0 } });
    assert.notEqual(result, reports);
    assert.equal(result.includes(first), true);
    assert.equal(result.includes(second), true);
    assert.deepEqual(ids(reports), ['z', 'a']);
  }
});

test("world search prefers a populated city to a similarly named venue, after exact matches", () => {
  const city = { title: "New York City", kind: "places", details: { population: 8804190 } };
  const exchange = { title: "New York Stock Exchange", kind: "markets" };
  const exact = { title: "New York", kind: "search" };
  assert.deepEqual(rankMatches([exchange, city, exact], "new york"), [exact, city, exchange]);
});

test("rank exact callsigns, codes and titles before partial and descriptive matches", () => {
  const rows = [
    report("desc", { title: "B", description: "Heathrow LHR service" }),
    report("phrase", { title: "London LHR" }),
    report("icao", { title: "Heathrow Airport", details: { iata: "LHR" } }),
    report("start", { title: "LHR shuttle" }),
    report("callsign", { title: "Flight", details: { callsign: "LHR" } }),
  ];
  assert.deepEqual(ids(exploreItems(rows, { query: " lHr " })), ["icao", "callsign", "start", "phrase", "desc"]);
  assert.deepEqual(ids(rows), ["desc", "phrase", "icao", "start", "callsign"]);
});

test("combined feeds retry only the services that can supply the active filter", () => {
  assert.deepEqual(activitySourceKeys('events'), ['earthquakes', 'events']);
  assert.deepEqual(activitySourceKeys('markets'), ['quotes']);
  assert.deepEqual(activitySourceKeys('cameras','all','all'), ['cameraLondon','cameraCalifornia']);
  assert.deepEqual(activitySourceKeys('cameras','streams','all'), ['cameraCalifornia']);
  assert.deepEqual(activitySourceKeys('cameras','clips','all'), ['cameraLondon']);
  assert.deepEqual(activitySourceKeys('cameras','snapshots','london'), ['cameraLondon']);
  assert.deepEqual(activitySourceKeys('cameras','streams','london'), []);
  for (const type of ['youtube','live']) assert.deepEqual(activitySourceKeys('cameras',type,'all'), []);
});

test('AIS identities and annual indicator codes rank ahead of incidental text matches', () => {
  const marine = report('ship', {kind:'ships', details:{mmsi:'123456789', callSign:'ABCD', imo:'1234321'}});
  const series = report('country', {kind:'conflict', details:{indicator:'VC.BTL.DETH'}});
  const other = report('other', {description:'123456789 ABCD 1234321 VC.BTL.DETH'});
  for (const query of ['123456789','abcd','1234321','VC.BTL.DETH']) {
    assert.deepEqual(ids(exploreItems([other, marine, series],{query})),
      [query==='VC.BTL.DETH' ? 'country' : 'ship', 'other']);
  }
});

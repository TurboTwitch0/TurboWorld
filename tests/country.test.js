import test from 'node:test';
import assert from 'node:assert/strict';
import handler, { loadCountry, createHandler } from '../api/country.js';

const country = { id: 'USA', iso2Code: 'US', name: 'United States', capitalCity: 'Washington D.C.', region: { id: 'NAC', value: 'North America' }, incomeLevel: { value: 'High income' }, longitude: '-77.032', latitude: '38.8895' };
const row = (id, date, value, countryiso3code = 'USA') => ({ indicator: { id }, date, value, countryiso3code });
const metadata = [{ page: 1 }, [country]];
const raw = [{ page: 1 }, [
  row('SP.POP.TOTL', '2026', null), row('SP.POP.TOTL', '2023', 334914895), row('SP.POP.TOTL', '2024', 340110988),
  row('NY.GDP.MKTP.CD', '2024', 29184890000000), row('NY.GDP.PCAP.CD', '2024', 85809.9), row('SP.DYN.LE00.IN', '2023', 78.4),
  row('IT.NET.USER.ZS', '2024', 97.1), row('FP.CPI.TOTL.ZG', '2025', 0), row('FP.CPI.TOTL.ZG', '2026', null),
  row('SP.POP.TOTL', '2025', 99, 'CAN'), row('SP.POP.TOTL', '2099', 100),
]];
const time = Date.parse('2026-11-16T01:00:00Z');
const request = async url => url.includes('/indicator/') ? structuredClone(raw) : structuredClone(metadata);

async function call(url, { method = 'GET', run = handler, query } = {}) {
  let body = '';
  const headers = new Map();
  const res = { statusCode: 0, setHeader: (name, value) => headers.set(name.toLowerCase(), value), end: value => { body = value || ''; } };
  await run({ url, method, query }, res);
  return { status: res.statusCode, headers, body, json: body ? JSON.parse(body) : null };
}

for (const [name, url] of [
  ['missing code', '/api/country'], ['lowercase', '/api/country?code=usa'], ['short code', '/api/country?code=US'],
  ['long code', '/api/country?code=USAA'], ['path injection', '/api/country?code=USA/indicator'],
  ['URL injection', '/api/country?code=https://untrusted.example'], ['special characters', '/api/country?code=U%26A'],
]) {
  test(`${name} is rejected before a provider can be requested`, async () => {
    let calls = 0;
    const result = await call(url, { run: createHandler(async () => { calls++; }) });
    assert.equal(result.status, 400);
    assert.equal(result.json.status, 'unavailable');
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(calls, 0);
  });
}

test('country metadata and latest non-null values retain real observation years', async () => {
  const data = await loadCountry('USA', { request, storage: new Map(), now: () => time });
  assert.equal(data.status, 'available');
  assert.equal(data.updatedAt, '2026-11-16T01:00:00.000Z');
  assert.deepEqual(data.country, { code: 'USA', name: 'United States', capital: 'Washington D.C.', region: 'North America', incomeLevel: 'High income', lat: 38.8895, lon: -77.032 });
  assert.equal(data.indicators.length, 6);
  const population = data.indicators.find(i => i.id === 'SP.POP.TOTL');
  assert.equal(population.value, 340110988);
  assert.equal(population.year, 2024);
  assert.equal(population.unit, 'people');
  assert.equal(population.url, 'https://data.worldbank.org/indicator/SP.POP.TOTL?locations=US');
  assert.equal(data.indicators.find(i => i.id === 'FP.CPI.TOTL.ZG').value, 0);
  assert.match(data.note, /not live measurements/);
});

test('all upstream URLs use fixed World Bank country and indicator destinations', async () => {
  const urls = [];
  await loadCountry('USA', { storage: new Map(), now: () => time, request: async url => { urls.push(new URL(url)); return request(url); } });
  assert.equal(urls.length, 7);
  for (const url of urls) assert.equal(url.origin, 'https://api.worldbank.org');
  assert.equal(urls.filter(url => url.pathname.includes('/indicator/')).length, 6);
  for (const url of urls) {
    assert.match(url.pathname, /^\/v2\/country\/USA(?:\/indicator\/[A-Z0-9.]+)?$/);
    assert.equal(url.search, '?format=json');
  }
});

test('null-only indicator series are omitted rather than replaced with synthetic values', async () => {
  const data = await loadCountry('USA', { storage: new Map(), now: () => time, request: async url => url.includes('/indicator/') ? [{}, [row('SP.POP.TOTL', '2024', null)]] : metadata });
  assert.deepEqual(data.indicators, []);
});

test('cache reuses provider results for five minutes and refreshes only after expiry', async () => {
  const storage = new Map(); let calls = 0;
  const fetcher = async url => { calls++; return request(url); };
  await loadCountry('USA', { request: fetcher, storage, now: () => time });
  const cached = await loadCountry('USA', { request: fetcher, storage, now: () => time + 299999 });
  assert.equal(calls, 7);
  assert.equal(cached.cached, true);
  await loadCountry('USA', { request: fetcher, storage, now: () => time + 300000 });
  assert.equal(calls, 14);
});

test('failed provider responses remain unavailable and uncacheable', async () => {
  const storage = new Map();
  await assert.rejects(loadCountry('USA', { storage, request: async () => { throw new Error('sensitive-proxy-detail'); } }), /sensitive-proxy-detail/);
  assert.equal(storage.size, 0);
  const response = await call('/api/country?code=USA', { run: createHandler(async () => { throw new Error('sensitive-proxy-detail'); }) });
  assert.equal(response.status, 503);
  assert.equal(response.json.status, 'unavailable');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(response.body, /sensitive-proxy-detail/);
});

test('HEAD returns headers without a body on success and input errors', async () => {
  const run = createHandler(async () => ({ status: 'available', country: {}, indicators: [] }));
  const ok = await call('/api/country?code=USA', { run, method: 'HEAD' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body, '');
  assert.match(ok.headers.get('cache-control'), /s-maxage=300/);
  const invalid = await call('/api/country?code=bad', { run, method: 'HEAD' });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body, '');
});

test('unsupported methods cannot invoke a loader', async () => {
  let calls = 0;
  const response = await call('/api/country?code=USA', { method: 'POST', run: createHandler(async () => { calls++; }) });
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, HEAD');
  assert.equal(calls, 0);
});

test('unknown countries and aggregate codes do not appear as national profiles', async () => {
  const run = createHandler(code => loadCountry(code, { storage: new Map(), now: () => time, request: async url => url.includes('/indicator/') ? [{}, []] : [{}, [{ ...country, id: 'WLD', region: { id: 'NA', value: 'Aggregates' } }]] }));
  const unknown = await call('/api/country?code=XYZ', { run });
  assert.equal(unknown.status, 404);
  const aggregate = await call('/api/country?code=WLD', { run });
  assert.equal(aggregate.status, 404);
});


test('a partial series outage keeps verified indicators and discloses missing data', async () => {
  const data = await loadCountry('USA', { storage: new Map(), now: () => time, request: async url => {
    if (url.includes('/indicator/FP.CPI.TOTL.ZG')) throw new Error('temporary series outage');
    if (!url.includes('/indicator/')) return metadata;
    const id = url.split('/indicator/')[1].split('?')[0];
    return [{}, raw[1].filter(item => item.indicator.id === id)];
  } });
  assert.equal(data.status, 'available');
  assert.equal(data.indicators.length, 5);
  assert.equal(data.indicators.some(item => item.id === 'FP.CPI.TOTL.ZG'), false);
  assert.match(data.warnings[0], /missing values have not been estimated/);
});

test('provider invalid-country messages produce a clean not-found response', async () => {
  const run = createHandler(code => loadCountry(code, { storage: new Map(), now: () => time, request: async url => url.includes('/indicator/') ? [{}, []] : [{ message: [{ id: '120', value: 'Invalid value' }] }] }));
  const response = await call('/api/country?code=XYZ', { run });
  assert.equal(response.status, 404);
  assert.equal(response.json.country, null);
});

test('HEAD provider errors contain no response body', async () => {
  const response = await call('/api/country?code=USA', { method: 'HEAD', run: createHandler(async () => { throw new Error('offline'); }) });
  assert.equal(response.status, 503);
  assert.equal(response.body, '');
});

test('parallel national profiles share a single fan-out and retain metadata when all series are down', async () => {
  let calls = 0;
  const options = { storage: new Map(), request: async url => {
    calls++;
    if (url.includes('/indicator/')) throw new Error('series outage');
    return metadata;
  } };
  const [a, b] = await Promise.all([loadCountry('USA', options), loadCountry('USA', options)]);
  assert.equal(calls, 7);
  assert.equal(a.country.code, 'USA');
  assert.deepEqual(a.indicators, []);
  assert.ok(a.warnings.length);
  assert.deepEqual(a, b);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMarkets, createHandler } from '../api/markets.js';

const TIME = Date.parse('2026-11-16T02:45:00Z');
const stats = { open: '100', high: '125', low: '90', last: '110', volume: '200' };
const ticker = { price: '111', time: '2026-11-16T02:44:50.000Z', volume: '201' };
const request = async url => url.endsWith('/stats') ? { ...stats } : { ...ticker };
const load = options => loadMarkets({ request, storage: new Map(), now: () => TIME, ...options });
async function call({ method = 'GET', run = createHandler(async () => ({ status: 'live', items: [] })) } = {}) {
  let body = '';
  const headers = new Map();
  const res = { statusCode: 0, setHeader: (key, value) => headers.set(key.toLowerCase(), value), end: value => { body = value || ''; } };
  await run({ method, url: '/api/markets?url=https://untrusted.example' }, res);
  return { status: res.statusCode, headers, body, json: body ? JSON.parse(body) : null };
}

test('three global crypto quotes keep real trade time separate from retrieval time', async () => {
  const result = await load();
  assert.equal(result.status, 'live');
  assert.equal(result.items.length, 3);
  assert.equal(result.partial, false);
  assert.deepEqual(result.items.map(item => item.id), ['quote-BTC', 'quote-ETH', 'quote-SOL']);
  for (const item of result.items) {
    assert.equal(item.kind, 'quotes');
    assert.equal(item.lat, null);
    assert.equal(item.lon, null);
    assert.equal(item.time, ticker.time);
    assert.equal(item.details.providerUpdatedAt, ticker.time);
    assert.equal(item.details.fetchedAt, '2026-11-16T02:45:00.000Z');
    assert.equal(item.details.price, 111);
    assert.equal(item.details.open24h, 100);
    assert.equal(item.details.high24h, 125);
    assert.equal(item.details.low24h, 90);
    assert.equal(item.details.volume24h, 200);
    assert.equal(item.details.changePercent, 11);
    assert.equal(item.details.recentTrade, true);
  }
});

test('all six public requests use fixed symbols, paths and Coinbase host', async () => {
  const urls = [];
  await load({ request: async url => { urls.push(new URL(url)); return request(url); } });
  assert.equal(urls.length, 6);
  for (const url of urls) {
    assert.equal(url.origin, 'https://api.exchange.coinbase.com');
    assert.match(url.pathname, /^\/products\/(BTC|ETH|SOL)-USD\/(stats|ticker)$/);
    assert.equal(url.search, '');
  }
});

test('a statistics-only quote is available but never presented with fabricated trade time', async () => {
  const result = await load({ request: async url => { if (url.endsWith('/ticker')) throw new Error('ticker unavailable'); return stats; } });
  assert.equal(result.status, 'available');
  assert.equal(result.partial, true);
  for (const item of result.items) {
    assert.equal(item.time, null);
    assert.equal(item.details.providerUpdatedAt, null);
    assert.equal(item.details.price, 110);
    assert.equal(item.details.recentTrade, false);
    assert.equal(item.details.priceType, '24-hour statistics last price');
  }
});

test('missing 24-hour open leaves change absent instead of manufacturing zero percent', async () => {
  const result = await load({ request: async url => url.endsWith('/stats') ? { ...stats, open: null } : ticker });
  assert.equal(result.status, 'live');
  assert.equal(result.partial, true);
  assert.equal(result.items[0].details.changePercent, null);
  assert.equal(result.items[0].details.open24h, null);
});

test('failed products are omitted and reported while usable products remain truthful', async () => {
  const result = await load({ request: async url => { if (url.includes('SOL-USD')) throw new Error('unavailable'); return request(url); } });
  assert.equal(result.items.length, 2);
  assert.deepEqual(result.unavailableSymbols, ['SOL']);
  assert.equal(result.partial, true);
  assert.equal(result.items.some(item => item.id === 'quote-SOL'), false);
});

test('old and future-dated trades do not label the feed live', async () => {
  for (const time of ['2026-11-15T00:00:00Z', '2026-11-16T04:00:00Z', 'bad-date']) {
    const result = await load({ request: async url => url.endsWith('/stats') ? stats : { ...ticker, time } });
    assert.equal(result.status, 'available');
    assert.equal(result.items[0].details.recentTrade, false);
  }
});

test('non-finite, empty and non-positive prices are rejected', async () => {
  for (const price of ['', 'Infinity', '-5', 0, null, {}]) {
    await assert.rejects(load({ request: async url => url.endsWith('/stats') ? { ...stats, last: price } : { ...ticker, price } }), /No usable public market quote/);
  }
});

test('zero volume is valid and missing ticker time is not replaced with retrieval time', async () => {
  const result = await load({ request: async url => url.endsWith('/stats') ? { ...stats, volume: '0' } : { ...ticker, time: undefined } });
  assert.equal(result.status, 'available');
  assert.equal(result.items[0].details.volume24h, 0);
  assert.equal(result.items[0].time, null);
});

test('one-minute cache avoids provider requests and expires at the boundary', async () => {
  const storage = new Map(); let calls = 0;
  const fetcher = async url => { calls++; return request(url); };
  await loadMarkets({ request: fetcher, storage, now: () => TIME });
  const cached = await loadMarkets({ request: fetcher, storage, now: () => TIME + 59999 });
  assert.equal(calls, 6);
  assert.equal(cached.cached, true);
  await loadMarkets({ request: fetcher, storage, now: () => TIME + 60000 });
  assert.equal(calls, 12);
});

test('complete provider failures are uncacheable and never leak error details', async () => {
  const storage = new Map();
  await assert.rejects(load({ storage, request: async () => { throw new Error('private-proxy-detail'); } }));
  assert.equal(storage.size, 0);
  const result = await call({ run: createHandler(async () => { throw new Error('private-proxy-detail'); }) });
  assert.equal(result.status, 503);
  assert.equal(result.json.status, 'unavailable');
  assert.deepEqual(result.json.items, []);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(result.body, /private-proxy-detail/);
});

test('HEAD suppresses response bodies for success and errors', async () => {
  const success = await call({ method: 'HEAD' });
  assert.equal(success.status, 200);
  assert.equal(success.body, '');
  assert.match(success.headers.get('cache-control'), /s-maxage=60/);
  const failure = await call({ method: 'HEAD', run: createHandler(async () => { throw new Error('unavailable'); }) });
  assert.equal(failure.status, 503);
  assert.equal(failure.body, '');
});

test('unsupported methods cannot invoke the provider loader', async () => {
  let calls = 0;
  const result = await call({ method: 'POST', run: createHandler(async () => { calls++; }) });
  assert.equal(result.status, 405);
  assert.equal(result.headers.get('allow'), 'GET, HEAD');
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(calls, 0);
});

test('concurrent quote readers share one provider request per product and resource and recover after failure', async () => {
  const storage = new Map();
  let calls = 0, offline = true;
  const options = { storage, request:async url=>{
    calls++;
    if (offline) throw new Error('temporarily unavailable');
    return request(url);
  }};
  const failed=await Promise.allSettled([load(options),load(options)]);
  assert.ok(failed.every(r=>r.status==='rejected'));
  assert.equal(calls,6);
  offline=false;
  const [one,two]=await Promise.all([load(options),load(options)]);
  assert.equal(calls,12);
  assert.deepEqual(one.items,two.items);
  assert.equal(one.items.length,3);
});

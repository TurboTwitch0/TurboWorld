import { cacheHeader, quoteCacheMs as TTL_MS } from '../lib/feedTiming.js';
import { fetch, EnvHttpProxyAgent } from 'undici';

// Public crypto quotes are global, not geolocated. Symbols and hosts are fixed.
const PRODUCTS = [
  { symbol: 'BTC', name: 'Bitcoin', slug: 'bitcoin' },
  { symbol: 'ETH', name: 'Ethereum', slug: 'ethereum' },
  { symbol: 'SOL', name: 'Solana', slug: 'solana' },
];
const SOURCE = 'Coinbase Exchange';
const HOST = 'https://api.exchange.coinbase.com';
const LIVE_AGE_MS = 5 * 60_000;
const marketCache = new Map();
const pendingByStorage = new WeakMap();
const hasProxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy;
const dispatcher = hasProxy ? new EnvHttpProxyAgent() : undefined;

async function requestJSON(url) {
  const response = await fetch(url, {
    dispatcher,
    signal: AbortSignal.timeout(10_000),
    headers: { Accept: 'application/json', 'User-Agent': 'TurboWorld/1.0 (public-data dashboard)' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Market provider HTTP ${response.status}`);
  }
  return response.json();
}
function positive(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}
function volume(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}
function observedTime(value) {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/** Tests inject public responses and a cache; production always uses fixed upstreams. */
export async function loadMarkets({ request = requestJSON, storage = marketCache, now = Date.now } = {}) {
  const timestamp = now();
  const cached = storage.get('quotes');
  if (cached && cached.expires > timestamp) return { ...cached.value, cached: true };
  const pending = pendingByStorage.get(storage);
  if (pending) return pending;
  const job = fetchMarkets(timestamp, request, storage);
  pendingByStorage.set(storage, job);
  try { return await job; }
  finally { pendingByStorage.delete(storage); }
}

async function fetchMarkets(timestamp, request, storage) {
  const fetchedAt = new Date(timestamp).toISOString();
  const failedProducts = [];
  const incompleteProducts = [];
  const items = (await Promise.all(PRODUCTS.map(async product => {
    const path = `${HOST}/products/${product.symbol}-USD`;
    const [statsResult, tickerResult] = await Promise.allSettled([
      request(`${path}/stats`), request(`${path}/ticker`),
    ]);
    const stats = statsResult.status === 'fulfilled' ? statsResult.value : null;
    const ticker = tickerResult.status === 'fulfilled' ? tickerResult.value : null;
    const tradePrice = positive(ticker?.price);
    const statsPrice = positive(stats?.last);
    const price = tradePrice ?? statsPrice;
    if (price === null) {
      failedProducts.push(product.symbol);
      return null;
    }
    const time = tradePrice !== null ? observedTime(ticker?.time) : null;
    const age = time ? timestamp - Date.parse(time) : null;
    const recentTrade = age !== null && age >= -30_000 && age <= LIVE_AGE_MS;
    const open24h = positive(stats?.open);
    const high24h = positive(stats?.high);
    const low24h = positive(stats?.low);
    const volume24h = volume(stats?.volume) ?? volume(ticker?.volume);
    const changePercent = open24h !== null ? ((price - open24h) / open24h) * 100 : null;
    const missing24h = statsResult.status !== 'fulfilled' || open24h === null || high24h === null || low24h === null || volume24h === null;
    if (!time || missing24h) incompleteProducts.push(product.symbol);
    return {
      id: `quote-${product.symbol}`,
      kind: 'quotes',
      title: product.name,
      lat: null,
      lon: null,
      description: `${product.symbol} / USD · ${SOURCE}${recentTrade ? ' latest trade' : ' available quote'}`,
      source: SOURCE,
      url: `https://www.coinbase.com/price/${product.slug}`,
      time,
      details: {
        symbol: product.symbol,
        currency: 'USD',
        price,
        open24h,
        high24h,
        low24h,
        volume24h,
        changePercent,
        providerUpdatedAt: time,
        fetchedAt,
        asset: 'crypto',
        recentTrade,
        priceType: tradePrice !== null ? 'last trade' : '24-hour statistics last price',
        changeBasis: 'Latest available quote versus the provider’s 24-hour open',
      },
    };
  }))).filter(Boolean);
  if (!items.length) throw new Error('No usable public market quote is available');
  const value = {
    status: items.some(item => item.details.recentTrade) ? 'live' : 'available',
    items,
    source: SOURCE,
    sourceUrl: 'https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductticker',
    updatedAt: fetchedAt,
    partial: failedProducts.length > 0 || incompleteProducts.length > 0,
    unavailableSymbols: failedProducts,
    incompleteSymbols: incompleteProducts,
    note: 'Crypto only. Trade timestamps are provider observations; fetchedAt is retrieval time. Quotes have no map position. The 24-hour change uses the latest quote and provider open, and is absent when the open is unavailable.',
  };
  storage.set('quotes', { value, expires: timestamp + TTL_MS });
  return value;
}

export function createHandler(loader = loadMarkets) {
  return async function marketsHandler(req, res) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.end();
      return;
    }
    const head = req.method === 'HEAD';
    if (req.method && !['GET', 'HEAD'].includes(req.method)) {
      res.statusCode = 405;
      res.setHeader('Allow', 'GET, HEAD');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify({ status: 'unavailable', items: [], error: 'Only GET and HEAD requests are supported.' }));
      return;
    }
    try {
      const result = await loader();
      res.statusCode = 200;
      res.setHeader('Cache-Control', cacheHeader(result, TTL_MS));
      res.end(head ? '' : JSON.stringify(result));
    } catch {
      res.statusCode = 503;
      res.setHeader('Cache-Control', 'no-store');
      res.end(head ? '' : JSON.stringify({ status: 'unavailable', items: [], source: SOURCE, updatedAt: new Date().toISOString(), error: 'Public crypto quotes are temporarily unavailable. Try again later.' }));
    }
  };
}

export default createHandler();

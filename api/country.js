import { fetch, EnvHttpProxyAgent } from 'undici';

// National statistics are dated reference data, not a real-time sensor feed.
const CACHE_TTL_MS = 5 * 60 * 1000;
const countryCache = new Map();
const pendingByStorage = new WeakMap();
const hasProxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy;
const dispatcher = hasProxy ? new EnvHttpProxyAgent() : undefined;
const HOST = 'https://api.worldbank.org/v2';
const INDICATORS = [
  { id: 'SP.POP.TOTL', label: 'Population', unit: 'people' },
  { id: 'NY.GDP.MKTP.CD', label: 'GDP', unit: 'current US$' },
  { id: 'NY.GDP.PCAP.CD', label: 'GDP per capita', unit: 'current US$ per person' },
  { id: 'SP.DYN.LE00.IN', label: 'Life expectancy at birth', unit: 'years' },
  { id: 'IT.NET.USER.ZS', label: 'Internet users', unit: '% of population' },
  { id: 'FP.CPI.TOTL.ZG', label: 'Consumer price inflation', unit: '% annual' },
];

class InputError extends Error {}
class CountryNotFoundError extends Error {}

function validateCode(value) {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) throw new InputError('Use a three-letter uppercase ISO country code, for example USA.');
  return value;
}
function text(value, limit = 200) {
  return typeof value === 'string' ? value.replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, limit) : '';
}
function coordinate(value, min, max) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}
async function requestJSON(url) {
  const response = await fetch(url, {
    dispatcher,
    signal: AbortSignal.timeout(12_000),
    headers: { Accept: 'application/json', 'User-Agent': 'TurboWorld/1.0 (public-data dashboard)' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Statistics provider HTTP ${response.status}`);
  }
  return response.json();
}

/** Dependency injection keeps provider handling and caching independently testable. */
export async function loadCountry(code, { request = requestJSON, storage = countryCache, now = Date.now } = {}) {
  validateCode(code);
  const timestamp = now();
  const cached = storage.get(code);
  if (cached && cached.expires > timestamp) return { ...cached.value, cached: true };
  let pending = pendingByStorage.get(storage);
  if (!pending) { pending = new Map(); pendingByStorage.set(storage, pending); }
  if (pending.has(code)) return pending.get(code);
  if (pending.size >= 24) throw new Error('Too many active national profiles');
  const job = fetchProfile(code, request, timestamp, storage);
  pending.set(code, job);
  try { return await job; }
  finally { pending.delete(code); }
}

async function fetchProfile(code, request, timestamp, storage) {
  const throughYear = Math.max(2020, new Date(timestamp).getUTCFullYear());
  // Destinations and indicator IDs are fixed; caller input is exactly three letters.
  // The provider's common series URLs are fast and cacheable. Its multi-indicator
  // / date-filtered query currently stalls, so bound years after retrieval instead.
  const metadataUrl = `${HOST}/country/${code}?format=json`;
  const [metadata, series] = await Promise.all([
    request(metadataUrl),
    Promise.allSettled(INDICATORS.map(definition => request(`${HOST}/country/${code}/indicator/${definition.id}?format=json`))),
  ]);
  if (Array.isArray(metadata?.[0]?.message) && metadata[0].message.some(message => String(message.id) === '120')) throw new CountryNotFoundError('Country not found.');
  if (!Array.isArray(metadata) || !Array.isArray(metadata[1])) throw new Error('Unreadable country metadata');
  const rawCountry = metadata[1].find(country => country?.id === code);
  if (!rawCountry || !text(rawCountry.name) || rawCountry.region?.id === 'NA') throw new CountryNotFoundError('Country not found.');
  const readable = series.filter(result => result.status === 'fulfilled' && Array.isArray(result.value) && Array.isArray(result.value[1]));
  // Valid metadata is still useful when all six independent series are down.
  const country = {
    code,
    name: text(rawCountry.name),
    capital: text(rawCountry.capitalCity),
    region: text(rawCountry.region?.value),
    incomeLevel: text(rawCountry.incomeLevel?.value),
    lat: coordinate(rawCountry.latitude, -90, 90),
    lon: coordinate(rawCountry.longitude, -180, 180),
  };
  const rows = readable.flatMap(result => result.value[1]);
  const iso2 = /^[A-Z]{2}$/.test(rawCountry.iso2Code) ? rawCountry.iso2Code : code;
  const indicators = INDICATORS.map(definition => {
    const candidates = rows.filter(row => row?.indicator?.id === definition.id && row.countryiso3code === code && typeof row.value === 'number' && Number.isFinite(row.value) && /^\d{4}$/.test(String(row.date)) && Number(row.date) >= 2020 && Number(row.date) <= throughYear);
    candidates.sort((a, b) => Number(b.date) - Number(a.date));
    const latest = candidates[0];
    if (!latest) return null;
    return {
      ...definition,
      value: latest.value,
      year: Number(latest.date),
      source: 'World Bank · World Development Indicators',
      url: `https://data.worldbank.org/indicator/${definition.id}?locations=${iso2}`,
    };
  }).filter(Boolean);
  const result = {
    status: 'available',
    updatedAt: new Date(timestamp).toISOString(),
    country,
    indicators,
    note: 'Latest reported non-null values since 2020. Each statistic retains its observation year; these are not live measurements.',
    ...(indicators.length < INDICATORS.length ? { warnings: ['Some national indicator series are temporarily unavailable; missing values have not been estimated.'] } : {}),
  };
  if (storage.size >= 256 && !storage.has(code)) storage.delete(storage.keys().next().value);
  storage.set(code, { value: result, expires: timestamp + (readable.length < INDICATORS.length ? 60_000 : CACHE_TTL_MS) });
  return result;
}

export function createHandler(loader = loadCountry) {
  return async function countryHandler(req, res) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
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
      res.end(JSON.stringify({ status: 'unavailable', error: 'Only GET and HEAD requests are supported.' }));
      return;
    }
    try {
      const parsed = new URL(req.url || '/api/country', 'http://localhost');
      const code = req.query?.code ?? parsed.searchParams.get('code');
      validateCode(code);
      const result = await loader(code);
      res.statusCode = 200;
      res.setHeader('Cache-Control', result.warnings ? 'public, s-maxage=60' : 'public, s-maxage=300, stale-while-revalidate=600');
      res.end(head ? '' : JSON.stringify(result));
    } catch (error) {
      const invalid = error instanceof InputError;
      const missing = error instanceof CountryNotFoundError;
      res.statusCode = invalid ? 400 : missing ? 404 : 503;
      res.setHeader('Cache-Control', 'no-store');
      res.end(head ? '' : JSON.stringify({
        status: 'unavailable', updatedAt: new Date().toISOString(), country: null, indicators: [],
        error: invalid ? error.message : missing ? 'No country was found for that ISO code.' : 'World Bank country statistics are temporarily unavailable. Try again later.',
      }));
    }
  };
}

export default createHandler();

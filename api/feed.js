import { cacheHeader, feedCacheMs as TTL } from '../lib/feedTiming.js';
import { airlineCallsign, lookupRoute } from '../lib/flightRoute.js';
import { loadVessels } from '../lib/marine.js';
import { currentWeather, dailyWeather, validModelTime, weatherText } from '../lib/weather.js';
import { fetch, EnvHttpProxyAgent } from 'undici';
import { loadAirQuality, loadSpaceWeather } from '../lib/environment.js';
import { loadAircraft, lookupAircraft } from '../lib/aircraft.js';
import { ProviderBackoffError } from '../lib/provider-backoff.js';
import { loadSpaceStation, predictSpaceStationOrbit } from '../lib/space-station.js';

// Public upstreams are fixed below. Caller input can never select a destination.
const cache = new Map();
const pendingByStorage = new WeakMap();
const MAX_CACHE_ENTRIES = 256;
const MAX_IN_FLIGHT = 64;
const MAX_FLIGHT_SNAPSHOT_AGE_MS = 120_000;
const WEATHER_HOURS = 6;
// A fractional timezone offset can put both the previous local hour and the
// current local hour at the start of Open-Meteo's forecast_hours window.
const REQUESTED_WEATHER_HOURS = WEATHER_HOURS + 2;
const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy;
const dispatcher = proxy ? new EnvHttpProxyAgent() : undefined;
const SOURCES = {
  flightRoute: 'VRS standing data via adsb.lol',
  ships: 'Fintraffic / Digitraffic',
  airQuality: 'Open-Meteo · CAMS', spaceWeather: 'NOAA Space Weather Prediction Center',
  earthquakes: 'USGS Earthquake Hazards Program', events: 'NASA EONET', flights: 'Public community ADS-B networks', flightLookup: 'Public ADS-B callsign lookup',
  iss: 'Where the ISS at?', issOrbit: 'CelesTrak · predicted ground track', weather: 'Open-Meteo', search: 'Open-Meteo Geocoding · GeoNames', news: 'BBC World News', cameras: 'Caltrans QuickMap · Transport for London',
};
const INFO_URLS = {
  flightRoute: 'https://github.com/adsblol/vrs-standing-data',
  ships: 'https://www.digitraffic.fi/en/marine-traffic/',
  airQuality: 'https://open-meteo.com/en/docs/air-quality-api', spaceWeather: 'https://www.swpc.noaa.gov/products/planetary-k-index',
  earthquakes: 'https://earthquake.usgs.gov/', events: 'https://eonet.gsfc.nasa.gov/', flights: 'https://adsb.fi/', flightLookup: 'https://adsb.fi/',
  iss: 'https://wheretheiss.at/', issOrbit: 'https://celestrak.org/NORAD/documentation/gp-data-formats.php', weather: 'https://open-meteo.com/', search: 'https://open-meteo.com/', news: 'https://www.bbc.com/news/world', cameras: 'https://quickmap.dot.ca.gov/',
};

class InputError extends Error {}
function coordinate(value, name, fallback, min, max) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = providerNumber(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new InputError(`${name} must be between ${min} and ${max}.`);
  return Math.round(number * 1000) / 1000;
}
function providerNumber(value) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim()) ? Number(value) : NaN;
}

function iso(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function validPoint(lon, lat) {
  return Number.isFinite(lon) && Number.isFinite(lat) && lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90;
}
class FlightSnapshotUnavailable extends Error {
  constructor(cause, snapshot) {
    super('Live flight sources are unavailable.', { cause });
    this.snapshot = snapshot;
  }
}
function retryAfterDelay(value, timestamp) {
  if (!value) return 5_000;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1_000, Math.ceil(seconds * 1000));
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(1_000, date - timestamp) : 5_000;
}

/** Dependency injection permits deterministic retry/cooldown tests without network. */
export function createUpstream({ fetchRequest = fetch, now = Date.now, cooldowns = new Map(), delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)) } = {}) {
  const nextOriginStarts = new Map();
  return async function request(url, type = 'json', options = {}) {
    const origin = new URL(url).origin;
    const cooldown = cooldowns.get(origin);
    if (cooldown && cooldown > now()) throw new ProviderBackoffError(Math.ceil((cooldown - now()) / 1000));
    cooldowns.delete(origin);
    // adsb.fi's documented public limit is one request per second. This
    // coordinates this server process; CDN caching and same-area deduplication
    // provide additional sharing, not a claim of a global distributed limiter.
    if (origin === 'https://opendata.adsb.fi') {
      const timestamp = now();
      const permittedAt = Math.max(timestamp, nextOriginStarts.get(origin) || 0);
      const wait = permittedAt - timestamp;
      if (wait > 2500) throw new ProviderBackoffError(Math.ceil(wait / 1000));
      nextOriginStarts.set(origin, permittedAt + 1050);
      if (wait > 0) await delay(wait);
      const deferredCooldown = cooldowns.get(origin);
      if (deferredCooldown && deferredCooldown > now()) throw new ProviderBackoffError(Math.ceil((deferredCooldown - now()) / 1000));
    }
    const attempts = options.attempts === 1 ? 1 : 2;
    // Share the old two-attempt ceiling across retries. A slow first
    // forecast can still finish in time for the client's 20s deadline.
    const deadline = now() + 16_000;
    const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(1000, Math.min(16_000, options.timeoutMs)) : 8000;
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const remaining = attempt ? Math.floor(Math.min(timeoutMs, deadline - now())) : timeoutMs;
      if (attempt && remaining < 1000) break;
      try {
        const response = await fetchRequest(url, {
          dispatcher, signal: AbortSignal.timeout(remaining),
          redirect: options.redirect === 'error' ? 'error' : 'follow',
          headers: {
            'User-Agent': 'TurboWorld/1.0 (public-data dashboard)',
            Accept: type === 'csv' ? 'text/csv' : type === 'json' ? 'application/json' : 'application/rss+xml, application/xml, text/xml',
            ...(origin === 'https://meri.digitraffic.fi' && {
              'Digitraffic-User': 'TurboTwitch0/TurboWorld 1.0', 'Accept-Encoding': 'gzip',
            }),
          },
        });
        if (!response.ok) {
          await response.body?.cancel();
          const retryAfter = response.headers?.get('retry-after');
          if (response.status === 429 || (response.status === 503 && retryAfter)) {
            const delay = retryAfterDelay(retryAfter, now());
            cooldowns.set(origin, now() + delay);
            throw new ProviderBackoffError(Math.ceil(delay / 1000));
          }
          const error = new Error(`Provider returned HTTP ${response.status}`);
          error.providerStatus = response.status;
          error.retryable = response.status >= 500;
          throw error;
        }
        return type === 'json' ? await response.json() : await response.text();
      } catch (error) {
        lastError = error;
        if (attempt || error instanceof ProviderBackoffError || error.retryable === false) break;
      }
    }
    throw lastError;
  };
}
const upstream = createUpstream();
function pendingRequests(storage) {
  let pending = pendingByStorage.get(storage);
  if (!pending) { pending = new Map(); pendingByStorage.set(storage, pending); }
  return pending;
}
function storeBounded(storage, key, value) {
  storage.delete(key);
  while (storage.size >= MAX_CACHE_ENTRIES) storage.delete(storage.keys().next().value);
  storage.set(key, value);
}

function result(kind, items, extra = {}) {
  return { items, source: SOURCES[kind], sourceUrl: INFO_URLS[kind], updatedAt: new Date().toISOString(), status: 'live', ...extra };
}
function item(kind, fields) {
  return { kind, title: '', lat: null, lon: null, description: '', time: null, url: INFO_URLS[kind], source: SOURCES[kind], details: {}, ...fields };
}
function aircraftResult(kind, received, details) {
  const items = received.items.map(fields => item('flights', fields));
  return result(kind, items, {
    source: received.provider.name, sourceUrl: received.provider.website,
    provider: received.provider.id, attribution: received.provider.attribution,
    dataTerms: received.provider.terms, fallbackUsed: received.fallbackUsed,
    providerUpdatedAt: iso(received.observedAt),
    positionsOmitted: Math.max(0, received.aircraft.length - items.length),
    ...details,
  });
}
function nextWeatherHours(hourly, currentTime) {
  if (!Array.isArray(hourly?.time) || typeof currentTime !== 'string') return [];
  const hours = [];
  for (const [index, time] of hourly.time.slice(0, REQUESTED_WEATHER_HOURS).entries()) {
    // The feed supplies local wall-clock times. Skip the current hour and
    // preserve the provider's times across midnight without shifting zones.
    if (typeof time !== 'string' || time <= (hours.at(-1)?.time || currentTime)) continue;
    if (!validModelTime(time) || Date.parse(time + 'Z') - Date.parse(currentTime + 'Z') >
        REQUESTED_WEATHER_HOURS * 3600000) continue;
    const temperature = hourly.temperature_2m?.[index];
    const chance = hourly.precipitation_probability?.[index];
    const conditions = weatherText(hourly.weather_code?.[index]);
    const precipitationProbability = Number.isFinite(chance) && chance >= 0 && chance <= 100 ? chance : null;
    if (!Number.isFinite(temperature) && precipitationProbability === null && !conditions) continue;
    hours.push({
      time,
      temperature: Number.isFinite(temperature) ? temperature : null,
      precipitationProbability,
      conditions,
    });
  }
  return hours.slice(0, WEATHER_HOURS);
}
function decodeXml(text = '') {
  const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
  return text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
    .replace(/&(amp|quot|apos|lt|gt|#\d+|#x[\da-fA-F]+);/g, (_, entity) => {
      if (entity[0] !== '#') return entities[entity];
      const code = entity[1] === 'x' ? parseInt(entity.slice(2),16) : Number(entity.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code) : '\ufffd';
    }).trim();
}
function xmlField(xml, tag) {
  return decodeXml(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(xml)?.[1] || '');
}

const CAMERA_REGIONS = {
  california: [
    'https://cwwp2.dot.ca.gov/data/d7/cctv/cctvStatusD07.json',
    'https://cwwp2.dot.ca.gov/data/d4/cctv/cctvStatusD04.json',
    'https://cwwp2.dot.ca.gov/data/d3/cctv/cctvStatusD03.json',
  ],
  london: ['https://api.tfl.gov.uk/Place/Type/JamCam'],
};
// Media originates in public operator catalogues. Drop unsafe or unrelated URLs.
function cameraMediaUrl(value, region) {
  try {
    const u = new URL(String(value || ''));
    const operatorHost = region === 'california'
      ? u.hostname === 'dot.ca.gov' || u.hostname.endsWith('.dot.ca.gov')
      : (u.hostname === 's3-eu-west-1.amazonaws.com' && u.pathname.startsWith('/jamcams.tfl.gov.uk/')) || u.hostname === 'jamcams.tfl.gov.uk';
    if (!operatorHost || (u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
    u.protocol = 'https:';
    return u.href;
  } catch { return null; }
}
function normalizeCaltrans(raw, metadataUrl) {
  if (!Array.isArray(raw?.data)) throw new Error('Unreadable camera catalogue');
  return raw.data.map(row => {
    const c = row?.cctv, location = c?.location || {}, image = c?.imageData || {};
    const lat = providerNumber(location.latitude), lon = providerNumber(location.longitude);
    if (!c || !String(c.index ?? '').trim() || !validPoint(lon, lat)) return null;
    const stream = cameraMediaUrl(image.streamingVideoURL, 'california');
    const snapshot = cameraMediaUrl(image.static?.currentImageURL, 'california');
    if (!stream && !snapshot) return null;
    const inService = String(c.inService).toLowerCase();
    const status = inService === 'true' ? 'available' : inService === 'false' ? 'offline' : 'unknown';
    const catalogEpoch = Number(c.recordTimestamp?.recordEpoch);
    return item('cameras', {
      id: `caltrans-${location.district || 'unknown'}-${c.index}`,
      title: location.locationName || 'Caltrans traffic camera', lat, lon,
      description: [location.nearbyPlace, location.route, location.direction ? `${location.direction} view` : '', stream ? 'HLS video with current-image fallback' : 'Updating traffic image'].filter(Boolean).join(' · '),
      time: null, url: 'https://quickmap.dot.ca.gov/', source: 'Caltrans',
      details: { mode: stream ? 'video' : 'image', streamUrl: stream || snapshot, mediaType: stream ? 'hls' : 'snapshot', snapshotUrl: snapshot, providerUrl: 'https://quickmap.dot.ca.gov/', metadataUrl,
        updatedAt: null, providerFrameTime: null, catalogUpdatedAt: catalogEpoch > 0 ? iso(catalogEpoch * 1000) : null,
        region: 'california', autoRefresh: true, operator: 'Caltrans', status, refreshSeconds: 60,
        location: location.nearbyPlace || '', route: location.route || '', direction: location.direction || '', district: location.district || '',
        note: 'Operator availability is catalogue status. Frame freshness is determined from the media response, not the camera configuration date.' },
    });
  }).filter(Boolean);
}
function normalizeTfl(raw, metadataUrl) {
  if (!Array.isArray(raw)) throw new Error('Unreadable camera catalogue');
  return raw.map(c => {
    if (!c?.id || !validPoint(c.lon, c.lat) || !Array.isArray(c.additionalProperties)) return null;
    const props = Object.fromEntries(c.additionalProperties.filter(p => p?.key).map(p => [p.key, p.value]));
    const clip = cameraMediaUrl(props.videoUrl, 'london');
    const snapshot = cameraMediaUrl(props.imageUrl, 'london');
    if (!clip && !snapshot) return null;
    const status = props.available === 'true' ? 'available' : props.available === 'false' ? 'offline' : 'unknown';
    const catalogTime = c.additionalProperties.find(p => p?.key === 'available')?.modified;
    return item('cameras', {
      id: `tfl-${c.id}`, title: c.commonName || 'London traffic camera', lat: c.lat, lon: c.lon,
      description: `London · ${props.view || 'Traffic'} view · ${clip ? 'Recent looping traffic clip' : 'Updating traffic image'}`,
      time: null, url: 'https://tfl.gov.uk/traffic/status/', source: 'Transport for London',
      details: { mode: clip ? 'video' : 'image', streamUrl: clip || snapshot, mediaType: clip ? 'clip' : 'snapshot', snapshotUrl: snapshot,
        providerUrl: 'https://tfl.gov.uk/traffic/status/', metadataUrl, updatedAt: null, providerFrameTime: null,
        catalogUpdatedAt: catalogTime ? iso(catalogTime) : null, region: 'london', autoRefresh: true, operator: 'Transport for London', status,
        refreshSeconds: 60, location: 'London', direction: props.view || '',
        note: 'TfL publishes short recent clips, not continuous live video. The camera catalogue modification date is not the clip capture time.' },
    });
  }).filter(Boolean);
}

export async function loadFeed(kind, params = {}, { request = upstream, storage = cache, now = Date.now } = {}) {
  if (!Object.hasOwn(TTL, kind)) throw new InputError('Unknown feed. Choose earthquakes, events, ships, flights, flightLookup, flightRoute, iss, issOrbit, weather, airQuality, spaceWeather, search, news, or cameras.');
  const lat = coordinate(params.lat, 'Latitude', 40.7, -90, 90);
  const lon = coordinate(params.lon, 'Longitude', -74, -180, 180);
  const byCallsign = kind === 'flightLookup' || kind === 'flightRoute';
  const query = byCallsign && typeof params.q !== 'string' ? '' : String(params.q || '').trim();
  const callsign = byCallsign ? query.toUpperCase() : '';
  const cameraRegion = String(params.region || 'california');
  if (kind === 'cameras' && !Object.hasOwn(CAMERA_REGIONS, cameraRegion)) throw new InputError('Camera region must be california or london.');
  if (kind === 'search' && (query.length < 2 || query.length > 100)) throw new InputError('Search must be between 2 and 100 characters.');
  if (kind === 'flightLookup' && !/^[a-zA-Z0-9]{2,8}$/.test(query)) throw new InputError('Enter a callsign with 2 to 8 letters and numbers.');
  if (kind === 'flightRoute' && !airlineCallsign(query)) throw new InputError('A valid airline callsign is required.');
  const key = kind === 'weather' || kind === 'airQuality' || kind === 'flights' ? `${kind}:${lat}:${lon}` : kind === 'search' ? `${kind}:${query.toLowerCase()}` : byCallsign ? `${kind}:${callsign}` : kind === 'cameras' ? `cameras:${cameraRegion}` : kind;
  const cached = storage.get(key);
  if (cached && cached.expires > now()) {
    // Touch a hit so bounded eviction retains frequently requested areas.
    storage.delete(key); storage.set(key, cached);
    return { ...cached.value, cached: true };
  }
  const staleUntil = cached?.staleUntil || 0;
  if (cached && staleUntil <= now()) storage.delete(key);
  const keepFlightSnapshot = error => staleUntil > now()
    ? new FlightSnapshotUnavailable(error, cached.value)
    : error;
  const pending = pendingRequests(storage);
  if (pending.has(key)) return pending.get(key);
  if (pending.size >= MAX_IN_FLIGHT) throw keepFlightSnapshot(new ProviderBackoffError(1));
  const operation = (async () => {
  let data;
  if (kind === 'ships') {
    const { items, ...details } = await loadVessels({ request, now });
    data = result(kind, items, details);
  } else if (kind === 'earthquakes') {
    const raw = await request('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson');
    if (!Array.isArray(raw?.features)) throw new Error('Unreadable USGS feed');
    const items = raw.features.filter(f => typeof f?.id === 'string' && f.id.trim() &&
      validPoint(f.geometry?.coordinates?.[0], f.geometry?.coordinates?.[1])).map(f => {
      const p = f.properties || {}, c = f.geometry.coordinates;
      return item(kind, { id: f.id, title: `M ${Number.isFinite(p.mag) ? p.mag.toFixed(1) : '?'} · ${p.place || 'Earthquake'}`, lat: c[1], lon: c[0], description: p.title || p.place || 'USGS earthquake event', time: iso(p.time), url: p.url || INFO_URLS[kind], details: { magnitude: Number.isFinite(p.mag) ? p.mag : null, depth: Number.isFinite(c[2]) ? c[2] : null, place: p.place, tsunami: p.tsunami === 1 ? true : p.tsunami === 0 ? false : null, alert: p.alert, status: p.status, significance: p.sig, felt: p.felt, updated: iso(p.updated) } });
    });
    if (raw.features.length && !items.length) throw new Error('No readable USGS observations');
    data = result(kind, items, { providerUpdatedAt: iso(raw.metadata?.generated), coverage: 'Global · past 24 hours' });
  } else if (kind === 'events') {
    const raw = await request('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=100');
    if (!Array.isArray(raw?.events)) throw new Error('Unreadable EONET feed');
    const items = raw.events.map(e => {
      if (!e?.id || typeof e.title !== 'string' || !Array.isArray(e.geometry)) return null;
      const g = e.geometry.at(-1), cat = e.categories?.[0];
      if (g?.type !== 'Point' || !validPoint(g.coordinates?.[0], g.coordinates?.[1])) return null;
      return item(kind, { id: e.id, title: e.title, lat: g.coordinates[1], lon: g.coordinates[0], description: e.description || `${cat?.title || 'Natural event'} monitored by NASA EONET.`, time: iso(g.date), url: e.sources?.[0]?.url || e.link || INFO_URLS[kind], details: { category: cat?.id, categoryTitle: cat?.title, magnitude: g.magnitudeValue, magnitudeUnit: g.magnitudeUnit, sources: e.sources || [], closed: e.closed, observations: e.geometry.length } });
    }).filter(Boolean);
    if (raw.events.length && !items.length) throw new Error('No readable EONET locations');
    data = result(kind, items, { coverage: 'Global · open natural events', note: 'Active events can contain older observations. Each event displays its observation time.' });
  } else if (kind === 'flights') {
    const received = await loadAircraft({ lat, lon, request, now }).catch(error => {
      throw keepFlightSnapshot(error);
    });
    data = aircraftResult(kind, received, {
      coverage: '250 nautical miles around map centre', center: { lat, lon },
      total: received.raw.total ?? received.items.length,
      note: 'Only explicitly source-timestamped positions up to 60 seconds old at retrieval are included. Display estimates remain separate from these received positions.' });
  } else if (kind === 'flightRoute') {
    const route = await lookupRoute(callsign, request);
    data = result(kind, [], {
      status: 'available', callsign, route,
      note: 'Callsign reference only. The current flight plan is unconfirmed.',
    });
  } else if (kind === 'flightLookup') {
    const received = await lookupAircraft({ callsign, request, now });
    data = aircraftResult(kind, received, {
      callsign, coverage: 'Exact callsign in the public ADS-B source’s coverage',
      total: received.items.length,
    });
  } else if (kind === 'iss') {
    const position = await loadSpaceStation({ request, now });
    const { data: raw, provider, lat, lon, positionAt, reportedAt, fallbackUsed } = position;
    const altitude = Number.isFinite(raw.altitude) ? raw.altitude : undefined;
    const velocity = Number.isFinite(raw.velocity) ? raw.velocity : undefined;
    const summary = [
      altitude !== undefined ? `${Math.round(altitude)} km altitude` : '',
      velocity !== undefined ? `${Math.round(velocity).toLocaleString('en-US')} km/h` : '',
    ].filter(Boolean).join(' · ');
    data = result(kind, [item(kind, {
      id: 'iss-25544', title: 'International Space Station', lat, lon,
      description: fallbackUsed ? `Orbital estimate · ${summary}` : (summary || 'Current position from the public ISS tracker.'),
      time: iso(positionAt), source: provider.name, sourceUrl: provider.url,
      details: { altitude, velocity, visibility: raw.visibility, noradId: 25544, footprint: raw.footprint,
        ...(fallbackUsed ? { modelBased: true, elementsEpoch: iso(reportedAt) } : {}),
        ...(position.refreshFailed && { elementsRefreshFailed: true }) },
      url: 'https://www.nasa.gov/international-space-station/',
    })], {
      coverage: fallbackUsed ? 'Estimated current ISS orbit' : 'Current ISS position', source: provider.name, sourceUrl: provider.url,
      provider: provider.id, providerUpdatedAt: iso(reportedAt), fallbackUsed,
    });
  } else if (kind === 'issOrbit') {
    const { orbitPath, epoch, provider, fallbackUsed, supplemental, refreshFailed } = await predictSpaceStationOrbit({ request, now });
    const [start] = orbitPath;
    const elementsEpoch = iso(epoch);
    const attribution = fallbackUsed ? { source: provider.name, sourceUrl: provider.url } : {};
    data = result(kind, [item(kind, {
      id: 'iss-orbit-25544', title: 'ISS predicted ground track',
      lat: start.lat, lon: start.lon, time: start.time,
      description: 'Predicted ground track for the next 45 minutes from published orbital elements.',
      details: { orbitPath, elementsEpoch, modelBased: true,
        ...(supplemental && { supplemental: true }), ...(refreshFailed && { elementsRefreshFailed: true }) },
      ...attribution,
    })], {
      coverage: 'ISS predicted ground track · next 45 minutes',
      provider: provider.id, providerUpdatedAt: elementsEpoch, fallbackUsed, ...attribution,
    });
  } else if (kind === 'airQuality') {
    const air = await loadAirQuality(lat, lon, request, now);
    data = result(kind, [item(kind, air)], {
      status: 'available', center: { lat, lon }, providerUpdatedAt: air.time,
      coverage: 'Model-based air quality at the selected location', partial: air.details.partial,
    });
  } else if (kind === 'spaceWeather') {
    const space = await loadSpaceWeather(request, now);
    data = result(kind, [item(kind, space)], {
      status: 'available', providerUpdatedAt: space.time, coverage: 'Planetary geomagnetic activity',
      partial: space.details.partial,
    });
  } else if (kind === 'weather') {
    const forecast = new URLSearchParams({
      latitude: String(lat), longitude: String(lon), timezone: 'auto',
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
      hourly: 'temperature_2m,precipitation_probability,weather_code',
      forecast_hours: String(REQUESTED_WEATHER_HOURS),
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max',
      forecast_days: '5',
    });
    const raw = await request(`https://api.open-meteo.com/v1/forecast?${forecast}`, 'json', { timeoutMs: 16_000 });
    const c = currentWeather(raw?.current);
    const offset = raw?.utc_offset_seconds;
    if (!c || !Number.isFinite(offset) || Math.abs(offset) > 14 * 3600 ||
        ![c.temperature_2m, c.weather_code, c.wind_speed_10m, c.relative_humidity_2m].some(Number.isFinite))
      throw new Error('Provider returned no current forecast');
    const observedAt = Date.parse(c.time + 'Z') - offset * 1000;
    const age = now() - observedAt;
    if (!Number.isFinite(age) || age > 3 * 3600_000 || age < -10 * 60_000)
      throw new Error('Weather observation time is stale or invalid');
    const hours = nextWeatherHours(raw.hourly, c.time);
    const daily = dailyWeather(raw.daily, c.time);
    const partial = ['temperature_2m', 'apparent_temperature', 'weather_code', 'relative_humidity_2m',
      'cloud_cover', 'wind_speed_10m', 'wind_gusts_10m'].some(key => c[key] === null) ||
      hours.length < WEATHER_HOURS || hours.some(h => !h.conditions ||
        h.temperature === null || h.precipitationProbability === null) ||
      daily?.time.length !== 5 || ['weather_code', 'temperature_2m_max', 'temperature_2m_min',
        'precipitation_probability_max'].some(key => daily[key].includes(null));
    data = result(kind, [item(kind, {
      id: `weather-${lat}-${lon}`,
      title: weatherText(c.weather_code) || 'Conditions unavailable',
      lat, lon,
      description: [
        Number.isFinite(c.temperature_2m) && `${c.temperature_2m} °C`,
        Number.isFinite(c.apparent_temperature) && `feels like ${c.apparent_temperature} °C`,
        Number.isFinite(c.wind_speed_10m) && `wind ${c.wind_speed_10m} km/h`,
      ].filter(Boolean).join(' · ') || 'Model forecast',
      time: iso(observedAt),
      details: {
        ...c,
        units: raw.current_units,
        daily,
        dailyUnits: raw.daily_units,
        hourlyForecast: hours,
        partial,
        timezone: raw.timezone,
        elevation: raw.elevation,
        modelBased: true,
      },
    })], { status: 'available', partial, center: { lat, lon }, providerUpdatedAt: iso(observedAt),
      coverage: 'Model-based forecast for selected location', timezone: raw.timezone });
  } else if (kind === 'search') {
    const raw = await request(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=8&language=en&format=json`);
    if (!Array.isArray(raw?.results) && !Number.isFinite(raw?.generationtime_ms)) throw new Error('Unreadable geocoding response');
    const items = (raw.results || []).filter(r => r?.id != null && typeof r.name === 'string' && validPoint(r.longitude, r.latitude)).map(r => item(kind, { id: String(r.id), title: r.name, lat: r.latitude, lon: r.longitude, description: [r.admin1, r.country].filter(Boolean).join(', '), details: { country: r.country, countryCode: r.country_code, region: r.admin1, population: r.population, timezone: r.timezone, elevation: r.elevation } }));
    data = result(kind, items, { query });

  } else if (kind === 'cameras') {
    const urls = CAMERA_REGIONS[cameraRegion];
    const collected = await Promise.allSettled(urls.map(async url => {
      const raw = await request(url);
      const rows = cameraRegion === 'california' ? normalizeCaltrans(raw, url) : normalizeTfl(raw, url);
      if (!rows.length) throw new Error('Empty camera listing');
      return rows;
    }));
    const successful = collected.filter(r => r.status === 'fulfilled');
    const items = successful.flatMap(r => r.value);
    if (!successful.length || !items.length) throw collected.find(r => r.reason instanceof ProviderBackoffError)?.reason ||
      new Error('Camera providers returned no usable cameras');
    items.sort((a, b) => Number(b.details.status === 'available') - Number(a.details.status === 'available'));
    const source = cameraRegion === 'california' ? 'Caltrans QuickMap · Districts 3, 4, and 7' : 'Transport for London JamCams';
    data = result(kind, items, {
      source, sourceUrl: cameraRegion === 'california' ? 'https://quickmap.dot.ca.gov/' : 'https://tfl.gov.uk/traffic/status/',
      region: cameraRegion, coverage: cameraRegion === 'california' ? 'California · Sacramento, San Francisco Bay Area, and Los Angeles' : 'London public traffic cameras',
      partial: successful.length !== urls.length,
      sourceStatuses: collected.map((r, i) => ({ url: urls[i], status: r.status === 'fulfilled' ? 'ok' : 'unavailable', cameras: r.status === 'fulfilled' ? r.value.length : 0 })),
      note: cameraRegion === 'california' ? 'Public camera catalogue. HLS availability varies by camera; current snapshots are available when the operator publishes them. Configuration dates are not frame timestamps.' : 'Public camera catalogue. Video entries are short recent looping clips, not continuous live streams. Media freshness is separate from catalogue refresh time.',
    });
  } else if (kind === 'news') {
    const xml = await request('https://feeds.bbci.co.uk/news/world/rss.xml', 'text');
    const items = [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/g)].slice(0, 30).map((m, i) => {
      const title = xmlField(m[1], 'title'), url = xmlField(m[1], 'link');
      return item(kind, { id: xmlField(m[1], 'guid') || `bbc-${i}`, title, description: xmlField(m[1], 'description'), time: iso(xmlField(m[1], 'pubDate')), url: /^https:\/\/(?:[a-z0-9-]+\.)*bbc\.(?:com|co\.uk)\//i.test(url) ? url : INFO_URLS[kind], details: { geolocated: false } });
    }).filter(entry => entry.title);
    if (!items.length) throw new Error('Provider returned an unreadable feed');
    data = result(kind, items, { coverage: 'World headlines · not geolocated' });
  }
  const storedAt = now();
  storeBounded(storage, key, {
    value: data,
    expires: storedAt + (data.partial && kind !== 'ships' ? 30_000 : TTL[kind]),
    ...(kind === 'flights' && data.items.length > 0 ? { staleUntil: storedAt + MAX_FLIGHT_SNAPSHOT_AGE_MS } : {}),
  });
  return data;
  })();
  pending.set(key, operation);
  try { return await operation; }
  finally { if (pending.get(key) === operation) pending.delete(key); }
}

export function createHandler(loader = loadFeed) {
  return async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Read-only public data may be consumed by the user's Sites/static preview.
  // Never allow credentialed CORS or a caller-selected provider destination.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
  if (req.method === 'OPTIONS') {
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 204;
    res.end('');
    return;
  }
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 405;
    res.end(JSON.stringify({ items: [], status: 'unavailable', error: 'Only GET requests are supported.' }));
    return;
  }
  const parsed = new URL(req.url || '/api/feed', 'http://localhost');
  const params = { ...Object.fromEntries(parsed.searchParams), ...(req.query || {}) };
  const kind = String(params.kind || 'earthquakes');
  try {
    const data = await loader(kind, params);
    const lifetime = data.partial && kind !== 'ships' ? 30_000 : TTL[kind] || 0;
    res.setHeader('Cache-Control', cacheHeader(data, lifetime));
    res.statusCode = 200;
    res.end(req.method === 'HEAD' ? '' : JSON.stringify(data));
  } catch (error) {
    const snapshot = error instanceof FlightSnapshotUnavailable ? error.snapshot : null;
    const failure = snapshot ? error.cause : error;
    const invalid = failure instanceof InputError;
    const backoff = failure instanceof ProviderBackoffError;
    res.statusCode = invalid ? 400 : backoff ? 503 : 502;
    res.setHeader('Cache-Control', 'no-store');
    if (backoff) res.setHeader('Retry-After', String(failure.retryAfterSeconds));
    const attemptedAt = new Date().toISOString();
    const payload = snapshot
      ? { ...snapshot, stale: true, lastAttemptAt: attemptedAt }
      : { items: [], source: SOURCES[kind] || 'TurboWorld', sourceUrl: INFO_URLS[kind] || null, updatedAt: attemptedAt };
    const accessDenied = kind === 'flightLookup' && [401, 403].includes(failure?.providerStatus);
    res.end(req.method === 'HEAD' ? '' : JSON.stringify({
      ...payload,
      status: 'unavailable',
      ...(accessDenied ? { reason: 'provider_access' } : {}),
      error: invalid ? failure.message : accessDenied ? 'The aircraft source denied access. Try again later.' : `${SOURCES[kind] || 'This data provider'} is temporarily unavailable. Try refreshing later.`,
    }));
  }
};
}

export default createHandler();

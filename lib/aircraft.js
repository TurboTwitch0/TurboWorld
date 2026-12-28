import { ProviderBackoffError } from './provider-backoff.js';

/** Fixed public aircraft sources. No caller may supply an upstream URL.
 * adsb.fi's public API is for personal/noncommercial use, with attribution and
 * at most one request per second: https://github.com/adsbfi/opendata
 */
export const AIRCRAFT_PROVIDERS = [
  { id: 'adsb-fi', name: 'adsb.fi community ADS-B network', website: 'https://adsb.fi/',
    attribution: 'Aircraft data: adsb.fi · https://adsb.fi/',
    terms: 'Public API: personal/noncommercial use; attribution required; maximum one request per second.',
    base: 'https://opendata.adsb.fi/api/v3', lookupBase: 'https://opendata.adsb.fi/api/v2', globe: 'https://globe.adsb.fi/' },
  { id: 'adsb-lol', name: 'adsb.lol community ADS-B network', website: 'https://adsb.lol/',
    attribution: 'Aircraft data: adsb.lol · https://adsb.lol/',
    terms: 'Public community ADS-B observations; retain source attribution.',
    base: 'https://api.adsb.lol/v2', lookupBase: 'https://api.adsb.lol/v2', globe: 'https://globe.adsb.lol/' },
];
const MAX_SOURCE_AGE_MS = 90000;
const MAX_POSITION_AGE_MS = 60000;
const MAX_FUTURE_MS = 5000;
const MAX_CALLSIGN_RESULTS = 20;

function sourceObservation(raw, timestamp) {
  if (!raw || typeof raw !== 'object') throw new Error('Aircraft source returned no readable result');
  const sourceTime = Number(raw.now);
  const observedAt = sourceTime > 1e12 ? sourceTime : sourceTime * 1000;
  if (!Number.isFinite(observedAt) || observedAt <= 0 || timestamp - observedAt > MAX_SOURCE_AGE_MS || observedAt - timestamp > MAX_FUTURE_MS)
    throw new Error('Aircraft source timestamp is missing or stale');
  const aircraft = Array.isArray(raw.ac) ? raw.ac : Array.isArray(raw.aircraft) ? raw.aircraft : null;
  if (!aircraft || (!aircraft.length && Number(raw.total) > 0)) throw new Error('Aircraft source returned no readable aircraft list');
  return { raw, observedAt, aircraft };
}

/** One bounded attempt at each independently attributed public source.
 * Two network timeouts total eight seconds, below the browser's twenty-second
 * deadline. If a source has no fresh positions, another may have coverage.
 */
async function aircraftFromSources({ address, request, now, callsign }) {
  let lastError, empty;
  let earliestRetry = Infinity;
  for (let index = 0; index < AIRCRAFT_PROVIDERS.length; index++) {
    const provider = AIRCRAFT_PROVIDERS[index];
    try {
      const raw = await request(address(provider), 'json', { timeoutMs: 4000, attempts: 1 });
      const timestamp = now();
      const received = { ...sourceObservation(raw, timestamp), provider, fallbackUsed: index > 0 };
      if (callsign) {
        if (typeof raw.msg === 'string' && raw.msg.trim().toLowerCase() !== 'no error')
          throw new Error('Aircraft lookup returned a provider error');
        const matches = received.aircraft.filter((row) => typeof row?.flight === 'string' && row.flight.trim().toUpperCase() === callsign);
        if ((received.aircraft.length || Number(raw.total) > 0) && !matches.length)
          throw new Error('Aircraft lookup returned no readable exact callsign');
        received.aircraft = matches;
      }
      received.items = normalizeAircraft(received, timestamp);
      if (callsign) received.items = received.items.slice(0, MAX_CALLSIGN_RESULTS);
      if (received.items.length) return received;
      if (received.aircraft.length) throw new Error('Aircraft source returned no recent timestamped positions');
      empty ||= received;
    } catch (error) {
      if (error instanceof ProviderBackoffError)
        earliestRetry = Math.min(earliestRetry, now() + error.retryAfterSeconds * 1000);
      else lastError = error;
    }
  }
  if (empty) return empty;
  if (lastError) throw lastError;
  // Retry-After applies when every provider is cooling down.
  if (Number.isFinite(earliestRetry))
    throw new ProviderBackoffError(Math.max(1, Math.ceil((earliestRetry - now()) / 1000)));
  throw new Error('No public aircraft source is available');
}

export function loadAircraft({ lat, lon, request, now = Date.now }) {
  return aircraftFromSources({
    address: (provider) => `${provider.base}/lat/${lat}/lon/${lon}/dist/250`,
    request, now,
  });
}

export function lookupAircraft({ callsign, request, now = Date.now }) {
  if (typeof callsign !== 'string' || !/^[A-Z0-9]{2,8}$/.test(callsign))
    throw new TypeError('Lookup requires a canonical callsign');
  return aircraftFromSources({
    address: (provider) => `${provider.lookupBase}/callsign/${callsign}`,
    request, now, callsign,
  });
}

function direction(value) {
  return Number.isFinite(value) && value >= 0 && value <= 360 ? value % 360 : null;
}

function text(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

// Optional Mode S readings in the readsb JSON schema. Do not substitute
// ground speed for an unreported airspeed or estimate bank from a turn.
function airData(a) {
  const fields = {};
  if (Number.isFinite(a.roll) && Math.abs(a.roll) <= 90) fields.roll = a.roll;
  if (Number.isFinite(a.ias) && a.ias >= 0 && a.ias <= 2047) fields.indicatedAirspeed = a.ias;
  if (Number.isFinite(a.tas) && a.tas >= 0 && a.tas <= 2047) fields.trueAirspeed = a.tas;
  if (Number.isFinite(a.mach) && a.mach >= 0 && a.mach <= 4.092) fields.mach = a.mach;
  return fields;
}

/** No receive-time substitution: each returned time is a real source timestamp
 * minus its explicit position age. Unknown/old positions cannot become live.
 */
export function normalizeAircraft(received, timestamp = Date.now()) {
  const { aircraft, observedAt, provider } = received;
  if (!Number.isFinite(observedAt) || !Number.isFinite(timestamp)) return [];
  const ids = new Set();
  return aircraft.filter(a => {
    if (!a || typeof a.hex !== 'string' || !a.hex.trim() || !Number.isFinite(a.lat) || !Number.isFinite(a.lon) || a.lat < -90 || a.lat > 90 || a.lon < -180 || a.lon > 180) return false;
    if (!Number.isFinite(a.seen_pos) || a.seen_pos < 0) return false;
    const positionAt = observedAt - a.seen_pos * 1000;
    const id = a.hex.trim().toLowerCase();
    if (timestamp - positionAt > MAX_POSITION_AGE_MS || positionAt - timestamp > MAX_FUTURE_MS || ids.has(id)) return false;
    ids.add(id);
    return true;
  }).slice(0, 1000).map(a => {
    const id = a.hex.trim().toLowerCase();
    const callsign = text(a.flight);
    const registration = text(a.r);
    const aircraftType = text(a.t);
    const track = direction(a.track);
    const trueHeading = direction(a.true_heading);
    const heading = trueHeading ?? track;
    const headingSource = trueHeading !== null ? 'true' : track !== null ? 'track' : null;
    const speed = Number.isFinite(a.gs) && a.gs >= 0 && a.gs <= 5000 ? a.gs : null;
    const altitude = a.alt_baro === 'ground' || Number.isFinite(a.alt_baro)
      ? a.alt_baro : Number.isFinite(a.alt_geom) ? a.alt_geom : null;
    const altitudeSource = altitude === 'ground' || altitude === null ? null
      : Number.isFinite(a.alt_baro) ? 'barometric' : 'geometric';
    const verticalRateSource = Number.isFinite(a.baro_rate) ? 'barometric' : Number.isFinite(a.geom_rate) ? 'geometric' : null;
    const verticalRate = verticalRateSource === 'barometric' ? a.baro_rate : verticalRateSource === 'geometric' ? a.geom_rate : null;
    return { id, title: callsign || registration || id, lat: a.lat, lon: a.lon,
      source: provider.name, sourceUrl: provider.website,
      description: [registration, aircraftType, typeof altitude === 'number' ? `${altitude.toLocaleString('en-US')} ft` : altitude,
        speed !== null ? `${Math.round(speed)} kt` : ''].filter(Boolean).join(' · '),
      time: new Date(observedAt - a.seen_pos * 1000).toISOString(),
      url: `${provider.globe}?icao=${encodeURIComponent(id)}`,
      details: { registration, callsign, aircraftType, altitude, altitudeSource,
        speed, heading, headingSource, track, magneticHeading: direction(a.mag_heading),
        verticalRate, verticalRateSource, ...airData(a),
        squawk: a.squawk, emergency: a.emergency && a.emergency !== 'none' ? a.emergency : null,
        category: a.category, military: !!(Number(a.dbFlags || 0) & 1), seenSeconds: a.seen_pos, hex: id,
        provider: provider.id, attribution: provider.attribution } };
  });
}

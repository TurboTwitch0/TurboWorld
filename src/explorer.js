import { haversineKm } from './workspace.js';
import { cameraSubject } from './cameraFilters.js';
import { FLIGHT_REPORT_FRESH_MS, FLIGHT_REPORT_FUTURE_MS } from './flightSourceState.js';

/** @typedef {import('./types').Observation} Observation */
/**
 * @typedef {Object} ExploreOptions
 * @property {string} [query] Literal, case/accent-insensitive search terms.
 * @property {string} [sort] default, recent, nearest, speed, or az.
 * @property {boolean} [onlyFresh] Apply source-age limits to flights only.
 * @property {boolean} [onlySaved]
 * @property {readonly string[]} [watchIds]
 * @property {{lat: number, lon: number}} [center]
 * @property {number} [now] Current Unix time in milliseconds.
 */

const JET_TYPES = /^(C25|C56|C68|CL3|CL6|GLF|G150|G280|GALX|FA[0-9]|BE4|E50|E55|HDJT|LJ)/;
const CODE_FIELDS = ['callsign', 'registration', 'icao', 'iata', 'ident', 'faa', 'hex', 'code', 'iso3', 'callSign', 'mmsi', 'imo', 'indicator'];
const SEARCH_DETAILS = ['aircraftType', 'country', 'operator', 'region', 'countryCode', 'iso3', 'municipality', 'collection'];
const titleCollator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/**
 * Share the map's aircraft classifications with the activity explorer.
 * Other observation kinds always pass; unknown flight filters do not.
 * @param {Observation} item
 * @param {string} filter
 * @returns {boolean}
 */
export function matchesFlightFilter(item, filter) {
  if (item.kind !== 'flights' || filter === 'all') return true;
  const details = item.details;
  switch (filter) {
    case 'airborne': return Number(details?.speed) > 40 && details?.altitude !== 'ground';
    case 'military': return details?.military === true;
    case 'emergency': return !!details?.emergency;
    case 'jets': return JET_TYPES.test(String(details?.aircraftType));
    default: return false;
  }
}

/** @param {unknown} value */
function normalize(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// These letters stay intact under Unicode accent decomposition. Add a
// keyboard-friendly camera spelling alongside the publisher's own text.
// A query containing e.g. ø still searches for ø. Never rewrite flight IDs.
const plainLetters = { ø: 'o', æ: 'ae', œ: 'oe', ð: 'd', þ: 'th', ł: 'l', đ: 'd', ß: 'ss', ı: 'i' };
/** @param {string} value */
function plainCameraName(value) {
  return value.replace(/[øæœðþłđßı]/g, letter => plainLetters[letter]);
}

// Only generated camera listings are immutable. Reuse their search text
// and ranking fields as the query changes. Live reports and local edits
// must be read again, even when their ID stays the same.
const cameraIndex = new WeakMap();

/** @param {Observation} item */
function rankingFields(item) {
  const title = normalize(item.title).trim();
  const codes = [];
  for (const key of CODE_FIELDS) {
    const value = item.details?.[key];
    if (value == null) continue;
    const code = normalize(value).trim();
    if (code) codes.push(code);
  }
  if (item.kind === 'cameras') codes.push(normalize(item.id));
  const plain = item.kind === 'cameras' ? plainCameraName(title) : title;
  return { title, codes, plain };
}

/** @param {Observation} item */
function searchableText(item) {
  const camera = item.kind === 'cameras';
  const cached = camera && cameraIndex.get(item);
  if (cached) return cached.text;
  const { title, codes, plain } = rankingFields(item);
  const parts = [title, ...codes, normalize(item.description), normalize(item.source)];
  for (const key of SEARCH_DETAILS) parts.push(normalize(item.details?.[key]));
  if (camera) parts.push(normalize(item.details?.network), normalize(item.details?.route), cameraSubject(item.id));
  let text = parts.join(' ');
  if (camera) {
    // Append only the alternative title. Full descriptions can be quite long.
    if (plain !== title) text += ' ' + plain;
    if (item.details?.directoryDate) cameraIndex.set(item, { text, title, codes, plain });
  }
  return text;
}

/** Read source time only. Never substitute a download or rendering time. @param {unknown} value */
function sourceTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim() || /^[+-]?\d+(?:\.\d+)?$/.test(value.trim())) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** @param {unknown} lat @param {unknown} lon */
function located(lat, lon) {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
    typeof lon === 'number' && Number.isFinite(lon) && lon >= -180 && lon <= 180;
}

function freshFlight(item, now) {
  const time = sourceTime(item.time);
  return time !== null && Number.isFinite(now) &&
    time >= now - FLIGHT_REPORT_FRESH_MS && time <= now + FLIGHT_REPORT_FUTURE_MS;
}

/** Find a real flight outside the viewport, relative to the map centre.
 * The regional list can be centred elsewhere. Rank reported positions only.
 * @param {readonly Observation[]} items
 * @param {{lat:number,lon:number}} center
 * @param {string} filter
 */
export function nearestFlight(items, center, filter, now = Date.now()) {
  if (!Number.isFinite(center.lon)) return;
  const lon = ((center.lon % 360 + 540) % 360) - 180;
  if (!located(center.lat, lon)) return;
  let best;
  for (const item of items) {
    if (item.kind !== 'flights' || item.details?.imported || item.details?.modelBased ||
        !freshFlight(item, now) || !located(item.lat, item.lon) ||
        !matchesFlightFilter(item, 'airborne') || !matchesFlightFilter(item, filter)) continue;
    const km = haversineKm(center.lat, lon, item.lat, item.lon);
    if (!best || km < best.km) best = { item, km };
  }
  return best;
}

/** @param {unknown} value */
function numericSpeed(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const speed = Number(value);
  return Number.isFinite(speed) && speed >= 0 ? speed : null;
}

/** Nulls sort last in either direction. @param {number | null} a @param {number | null} b @param {boolean} descending */
function compareNumbers(a, b, descending) {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return descending ? b - a : a - b;
}

/**
 * Search, filter, and sort actual loaded records without modifying their data.
 * Flight freshness includes ages from -5,000 to 15,000 ms (both boundaries).
 * Other kinds pass freshness unchanged. Missing timestamps never become fresh.
 * Sort ties retain input order; an invalid nearest center retains input order.
 *
 * @template {Observation} T
 * @param {readonly T[]} items
 * @param {ExploreOptions} [options]
 * @returns {T[]}
 */
export function exploreItems(items, {
  query = '', sort = 'default', onlyFresh = false, onlySaved = false,
  watchIds = [], center, now = Date.now(),
} = {}) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  const saved = new Set(watchIds);
  const filtered = items.filter(item => {
    if (onlySaved && !saved.has(item.id)) return false;
    if (onlyFresh && item.kind === 'flights' && !freshFlight(item, now)) return false;
    if (!terms.length) return true;
    const text = searchableText(item);
    return terms.every(term => text.includes(term));
  });

  if (sort === 'az') return filtered.sort((a, b) => titleCollator.compare(a.title, b.title));
  if (sort === 'recent') return filtered.sort((a, b) => compareNumbers(sourceTime(a.time), sourceTime(b.time), true));
  if (sort === 'speed') return filtered.sort((a, b) => compareNumbers(numericSpeed(a.details?.speed), numericSpeed(b.details?.speed), true));
  if (sort === 'nearest' && center && located(center.lat, center.lon)) {
    const distances = new Map(filtered.map(item => [item, located(item.lat, item.lon) ? haversineKm(center.lat, center.lon, item.lat, item.lon) : null]));
    return filtered.sort((a, b) => compareNumbers(distances.get(a) ?? null, distances.get(b) ?? null, false));
  }
  if (terms.length && sort === 'default') return rankMatches(filtered, query);
  return filtered;
}

/** An airport code on a camera describes its location.
 * @param {Observation} item @param {string} query */
export function cameraAtAirfield(item, query) {
  if (item.kind !== 'cameras' || typeof query !== 'string') return false;
  const code = query.toUpperCase();
  const d = item.details;
  if (d?.network === 'avwx' && /^[A-Z0-9-]{3,10}$/.test(code))
    return d.ident === code || d.faa === code || d.icao === code;
  return /^[A-Z]{3,4}$/.test(code) && (d?.icao === code || d?.iata === code);
}

/** Rank already matched results, preserving provider order for equal scores.
 * Always evaluate expensive normalization once per record, not per comparison.
 * @template {Observation} T
 * @param {readonly T[]} items
 * @param {string} query
 * @returns {T[]}
 */
export function rankMatches(items, query) {
  const needle = normalize(query).trim().replace(/\s+/g, ' ');
  if (!needle) return [...items];
  const terms = needle.split(' ');
  return items.map(item => {
    const { title: original, codes, plain } = (item.kind === 'cameras' && cameraIndex.get(item)) || rankingFields(item);
    const title = original === plain || original.includes(needle) ? original : plain;
    let score = 6;
    if (original === needle) score = 0;
    else if (codes.includes(needle)) score = cameraAtAirfield(item, needle) ? 0.25 : 0;
    else if (plain === needle) score = 0.75;
    else if (title.startsWith(needle + ' ')) {
      // A populated place can have a longer catalogue name than the
      // geocoder returns. Keep it ahead of venues starting with that city
      // while preserving exact callsigns, airport codes and full names.
      const city = (item.kind === 'places' || item.kind === 'search') && Number(item.details?.population) > 0;
      score = city ? 0.5 : 1;
    }
    else if (title.startsWith(needle) || codes.some(value => value.startsWith(needle))) score = 2;
    else if (title.includes(' ' + needle)) score = 3;
    else if (title.includes(needle)) score = 4;
    else if (terms.every(term => original.includes(term) || (plain !== original && plain.includes(term)))) score = 5;
    return { item, score };
  }).sort((a, b) => a.score - b.score).map(({ item }) => item);
}

/** Feeds that can contribute to this view, including partial outages.
 * Verified webcams, saved custom sources and YouTube need no traffic catalogue.
 * @param {string} tab
 * @param {string} cameraFilter
 * @param {string} cameraRegion
 * @returns {string[]}
 */
export function activitySourceKeys(tab, cameraFilter, cameraRegion) {
  if (tab === 'events') return ['earthquakes', 'events'];
  if (tab === 'markets') return ['quotes'];
  if (tab !== 'cameras') return [tab];
  if (['live', 'youtube', 'nature'].includes(cameraFilter)) return [];
  const keys = [];
  if (cameraFilter !== 'streams' && ['all','london'].includes(cameraRegion)) keys.push('cameraLondon');
  if (cameraFilter !== 'clips' && ['all','california'].includes(cameraRegion)) keys.push('cameraCalifornia');
  return keys;
}

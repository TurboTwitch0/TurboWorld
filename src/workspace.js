/** Browser-local workspace tools. These functions never contact a service. */
const EARTH_RADIUS_KM = 6371.0088;
const DAY = 24 * 60 * 60 * 1000;
const MAX_RECORDS = 5000;
const KINDS = new Set(['earthquakes', 'events', 'flights', 'iss', 'cameras', 'airports', 'ports', 'power', 'cables', 'markets', 'conflict', 'ships', 'weather', 'news', 'custom', 'places', 'countries', 'broadcasts']);

function coordinates(lat, lon) {
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90 || typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new TypeError('Coordinates must be finite latitude −90…90 and longitude −180…180.');
  }
}

function plainText(value, max = 500) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/<[^<>]*>/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  return text.slice(0, max).replace(/[\ud800-\udbff]$/, '');
}

// With the u flag, the range matches only isolated surrogate code units.
// Valid pairs such as emoji survive URL encoding and JSON round trips.
export function validIdentifier(value, limit = 2048) {
  return typeof value === 'string' && value.length <= limit && value.trim().length > 0 &&
    !/[\x00-\x1f\ud800-\udfff]/u.test(value);
}

export function haversineKm(aLat, aLon, bLat, bLon) {
  coordinates(aLat, aLon); coordinates(bLat, bLon);
  const radians = Math.PI / 180;
  const dLat = (bLat - aLat) * radians;
  const dLon = (bLon - aLon) * radians;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * radians) * Math.cos(bLat * radians) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(Math.min(1, a)), Math.sqrt(Math.max(0, 1 - a)));
}

export function validateFence(fence) {
  if (!fence || typeof fence !== 'object') throw new TypeError('A geofence is required.');
  coordinates(fence.lat, fence.lon);
  if (typeof fence.radiusKm !== 'number' || !Number.isFinite(fence.radiusKm) || fence.radiusKm <= 0 || fence.radiusKm > 20040) throw new TypeError('Radius must be greater than zero and at most 20,040 km.');
  if (!validIdentifier(fence.id, 200)) throw new TypeError('A geofence needs a valid ID.');
  if (typeof fence.name !== 'string' || !fence.name.trim() || fence.name.length > 140) throw new TypeError('A geofence needs a name of at most 140 characters.');
  if (fence.kinds !== undefined && (!Array.isArray(fence.kinds) || fence.kinds.some(kind => typeof kind !== 'string' || !KINDS.has(kind)))) throw new TypeError('Unsupported geofence category.');
  const name = plainText(fence.name, 140);
  if (!name) throw new TypeError('A geofence needs a plain-text name.');
  return { ...fence, name, kinds: fence.kinds ? [...new Set(fence.kinds)] : undefined };
}

export function isInsideFence(observation, fence) {
  return inside(observation, validateFence(fence));
}

function inside(observation, valid) {
  if (!observation || typeof observation !== 'object') return false;
  if (valid.kinds?.length && !valid.kinds.includes(observation.kind)) return false;
  try { return haversineKm(valid.lat, valid.lon, observation.lat, observation.lon) <= valid.radiusKm + 1e-8; }
  catch { return false; }
}

/** Each geofence / observation pair alerts once, including across repeated polls. */
export function evaluateAlerts(items, fences, seenIds = []) {
  const seen = new Set(Array.isArray(seenIds) ? seenIds.filter(id => typeof id === 'string') : []);
  const alerts = [];
  for (const fence of fences) {
    const valid = validateFence(fence);
    for (const item of items) {
      // Existing zones with no kind list retain their original coverage.
      // Vessel alerts require an explicit opt-in and the regional layer.
      if (item?.kind === 'ships' && !valid.kinds?.includes('ships')) continue;
      if (!item || !validIdentifier(item.id) || item.details?.modelBased || item.details?.imported || !inside(item, valid)) continue;
      const id = `${encodeURIComponent(fence.id)}:${encodeURIComponent(item.id)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      alerts.push({ id, fenceId: fence.id, fenceName: valid.name, itemId: item.id, title: plainText(item.title, 140), kind: item.kind, lat: item.lat, lon: item.lon, time: item.time ?? null });
    }
  }
  return { alerts, seenIds: [...seen] };
}

/** Collapse aircraft from the same zone without losing individual matches. */
export function groupAlerts(alerts) {
  const rows = [];
  const aircraft = new Map();
  for (const alert of alerts) {
    if (alert.kind !== "flights") {
      rows.push([alert]);
      continue;
    }
    let group = aircraft.get(alert.fenceId);
    if (!group) {
      group = [];
      rows.push(group);
      aircraft.set(alert.fenceId, group);
    }
    group.push(alert);
  }
  return rows;
}

export function toGeoJSON(items) {
  return {
    type: 'FeatureCollection',
    features: items.map(item => {
      coordinates(item.lat, item.lon);
      return { type: 'Feature', id: String(item.id ?? ''), geometry: { type: 'Point', coordinates: [item.lon, item.lat] }, properties: { id: String(item.id ?? ''), title: plainText(item.title, 140), kind: KINDS.has(item.kind) ? item.kind : 'custom', description: plainText(item.description, 2000), source: plainText(item.source, 200), time: item.time ?? null, url: safeUrl(item.url) } };
    })
  };
}

function safeUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return undefined;
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined; }
  catch { return undefined; }
}

function csvCell(value) {
  let text = value == null ? '' : String(value);
  // Spreadsheet formula strings can hide behind leading whitespace/control chars.
  if (typeof value !== 'number' && /^[\s\u0000-\u001f]*[=+\-@]/u.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCSV(items, fields = ['id', 'title', 'kind', 'lat', 'lon', 'source', 'time', 'url']) {
  return [fields.map(csvCell).join(','), ...items.map(item => fields.map(field => csvCell(item[field])).join(','))].join('\r\n');
}

function importedId(props, feature, kind, lon, lat, title) {
  const supplied = props.id ?? feature.id;
  // Reimporting a long, URL-encoded ID must not truncate it or merge points.
  if (typeof supplied === 'string' || Number.isFinite(supplied)) {
    const explicit = String(supplied).trim();
    if (explicit) {
      if (!validIdentifier(explicit)) throw new TypeError('A point ID is too long or contains invalid characters.');
      const id = explicit.startsWith('import-') ? explicit : `import-${encodeURIComponent(explicit)}`;
      if (!validIdentifier(id)) throw new TypeError('A point ID is too long after URL encoding.');
      return id;
    }
  }
  // Content identity, independent of file name and feature order. FNV-1a 64-bit
  // is a compact stable identifier, not an authentication or integrity check.
  const identity = JSON.stringify([kind, lon, lat, title]);
  let hash = 14695981039346656037n;
  for (let i = 0; i < identity.length; i++) {
    hash ^= BigInt(identity.charCodeAt(i));
    hash = BigInt.asUintN(64, hash * 1099511628211n);
  }
  return `import-${hash.toString(16).padStart(16, '0')}`;
}

/** Imports only point observations, with a deliberately small, sanitized schema. */
export function parseGeoJSON(text) {
  if (typeof text !== 'string' || text.length > 10_000_000 || new TextEncoder().encode(text).length > 10_000_000) throw new TypeError('Choose a GeoJSON file smaller than 10 MB.');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new TypeError('The file is not valid JSON.'); }
  if (!parsed || parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) throw new TypeError('Expected a GeoJSON FeatureCollection.');
  if (parsed.features.length > MAX_RECORDS) throw new TypeError('Import supports at most 5,000 points.');
  return parsed.features.map((feature, index) => {
    if (!feature || feature.type !== 'Feature' || feature.geometry?.type !== 'Point' || !Array.isArray(feature.geometry.coordinates) || feature.geometry.coordinates.length !== 2) throw new TypeError(`Feature ${index + 1} must have a two-dimensional Point geometry.`);
    const [lon, lat] = feature.geometry.coordinates;
    coordinates(lat, lon);
    const props = feature.properties && typeof feature.properties === 'object' && !Array.isArray(feature.properties) ? feature.properties : {};
    const title = plainText(props.title ?? props.name, 140) || `Imported point ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    const time = typeof props.time === 'number' && Number.isFinite(new Date(props.time).getTime()) || typeof props.time === 'string' && !Number.isNaN(Date.parse(props.time)) ? props.time : undefined;
    const kind = KINDS.has(props.kind) ? props.kind : 'custom';
    return { id: importedId(props, feature, kind, lon, lat, title), kind, title, lat, lon, description: plainText(props.description, 2000), source: 'Imported GeoJSON', time, url: safeUrl(props.url), details: { imported: true } };
  });
}

function magnitude(item) {
  const raw = item.details?.magnitude ?? item.details?.mag;
  const n = typeof raw === 'number' || typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  if (Number.isFinite(n)) return n;
  const match = item.title?.match(/\bM\s*(\d+(?:\.\d+)?)/i);
  return match ? Number(match[1]) : -Infinity;
}

/** A deterministic query helper, not an AI model or a source of new facts. */
export function answerQuestion(question, items) {
  const q = plainText(question, 500).toLowerCase();
  const observations = Array.isArray(items) ? items.filter(item => item && typeof item.title === 'string') : [];
  const categories = { earthquake: 'earthquakes', earthquakes: 'earthquakes', quake: 'earthquakes', quakes: 'earthquakes', flight: 'flights', flights: 'flights', aircraft: 'flights', plane: 'flights', planes: 'flights', ship: 'ships', ships: 'ships', vessel: 'ships', vessels: 'ships', ais: 'ships', cable: 'cables', cables: 'cables', conflict: 'conflict', conflicts: 'conflict', camera: 'cameras', cameras: 'cameras', webcam: 'cameras', webcams: 'cameras', event: 'events', events: 'events', fire: 'events', fires: 'events', wildfire: 'events', wildfires: 'events', airport: 'airports', airports: 'airports', port: 'ports', ports: 'ports', satellite: 'iss', satellites: 'iss', iss: 'iss', weather: 'weather', market: 'markets', markets: 'markets', power: 'power' };
  const words = q.match(/[\p{L}\p{N}.-]+/gu) ?? [];
  const selectedKinds = [...new Set(words.map(word => categories[word]).filter(Boolean))];
  let matching = selectedKinds.length ? observations.filter(item => selectedKinds.includes(item.kind)) : observations;
  const prefix = 'Local data search: ';
  if (!q) return { text: `${prefix}ask about loaded observations, for example “strongest earthquake” or “count flights”. This helper does not use an AI model.`, items: [] };
  if (/\b(near|nearby|within|closest|nearest)\b/.test(q)) {
    const coords = q.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (!coords) return { text: `${prefix}include latitude, longitude to search nearby, for example “earthquakes near 37.77, -122.42”.`, items: [] };
    const lat = Number(coords[1]), lon = Number(coords[2]);
    try { coordinates(lat, lon); } catch { return { text: `${prefix}those coordinates are outside the valid latitude/longitude range.`, items: [] }; }
    const radius = q.match(/within\s+(\d+(?:\.\d+)?)\s*(km|kilomet)/);
    matching = matching.filter(item => { try { coordinates(item.lat, item.lon); return true; } catch { return false; } });
    const ordered = matching.map(item => ({ item, distance: haversineKm(lat, lon, item.lat, item.lon) })).filter(entry => !radius || entry.distance <= Number(radius[1])).sort((a, b) => a.distance - b.distance).slice(0, 8);
    return { text: ordered.length ? `${prefix}${ordered.length} nearest loaded observations${radius ? ` within ${radius[1]} km` : ''}. Closest: ${ordered[0].item.title} (${ordered[0].distance.toFixed(1)} km).` : `${prefix}no loaded observations match that area.`, items: ordered.map(entry => entry.item) };
  }
  if (/\b(strongest|largest|biggest|highest|magnitude)\b/.test(q) && (!selectedKinds.length || selectedKinds.includes('earthquakes'))) {
    const quakes = observations.filter(item => item.kind === 'earthquakes' && Number.isFinite(magnitude(item))).sort((a, b) => magnitude(b) - magnitude(a)).slice(0, 8);
    return { text: quakes.length ? `${prefix}strongest loaded earthquake: ${quakes[0].title} (magnitude ${magnitude(quakes[0])}).` : `${prefix}no earthquakes with a reported magnitude are loaded.`, items: quakes };
  }
  if (/\b(count|many|number|total|summary|overview)\b/.test(q) || q === 'what is happening') {
    const counts = matching.reduce((acc, item) => { acc[item.kind] = (acc[item.kind] ?? 0) + 1; return acc; }, {});
    const summary = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([kind, count]) => `${count} ${kind}`).join(', ');
    return { text: `${prefix}${matching.length} loaded observations${summary ? ` — ${summary}` : ''}. Counts cover this workspace only, not worldwide totals.`, items: matching.slice(0, 8) };
  }
  const stopwords = new Set(['a', 'an', 'the', 'in', 'at', 'on', 'and', 'or', 'of', 'to', 'for', 'is', 'are', 'what', 'where', 'show', 'me', 'find', 'search', 'please', 'all', 'loaded', 'latest', 'recent', 'list', 'tell', 'about', 'now', 'with']);
  const terms = words.filter(word => !stopwords.has(word) && !categories[word]);
  if (terms.length) matching = matching.filter(item => terms.every(term => `${item.title} ${item.description ?? ''} ${JSON.stringify(item.details ?? {})}`.toLowerCase().includes(term)));
  return { text: matching.length ? `${prefix}${matching.length} matching loaded observations. Select a result to inspect its source.` : `${prefix}no matching observations are loaded. Try another name, category, or refresh a feed.`, items: matching.slice(0, 8) };
}

/** Older version 1 backups used recordedAt for the same browser receipt time. */
export function receivedTime(row) {
  return row.observedAt ?? row.recordedAt;
}

// A 600-aircraft scan fills the whole log in roughly one minute. Retain
// the points used by the selected trail and some of the watched tracks
// before dropping older background rows. Keep at least 4,000 slots for
// the newest reports, even with a very large watchlist.
function boundHistory(rows, now, { selectedId, watchIds = [] }) {
  if (rows.length <= MAX_RECORDS) return rows;
  const saved = new Set(watchIds);
  const priority = new Set();
  const older = new Map();
  const slots = { selected: 240, station: 240, watched: 520 };
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    const group = row.kind === 'iss' ? 'station' :
      row.kind !== 'flights' ? null :
      row.id === selectedId && slots.selected ? 'selected' :
      saved.has(row.id) ? 'watched' : null;
    if (!group || !slots[group]) continue;
    // Preserve the full 20-minute trail first. Use spare priority slots
    // for actual earlier reports instead of losing a whole trip after a
    // coverage gap. Anchor buckets to UTC so pruning is stable on repeat
    // scans. Never invent a midpoint, average a position or change a time.
    const time = receivedTime(row);
    const age = now - time;
    if (age > 20 * 60_000) {
      const step = age > 60 * 60_000 ? 600_000 : 120_000;
      const id = row.kind + ':' + row.id;
      const bucket = older.get(id);
      if (bucket) {
        bucket.first = i;
        bucket.group = group;
        if (Math.floor(bucket.latest / step) === Math.floor(time / step)) continue;
        bucket.latest = time;
      } else older.set(id, { first: i, latest: time, group });
    }
    slots[group]--;
    priority.add(i);
  }
  // An entire short observation can fit in one bucket. If the category
  // still has room, keep its first actual fix as well as its last. Never
  // displace a recent fix or enlarge the 1,000-record priority budget.
  for (const { first, group } of older.values()) {
    if (!slots[group] || priority.has(first)) continue;
    slots[group]--;
    priority.add(first);
  }
  let remove = rows.length - MAX_RECORDS;
  return rows.filter((_, index) => {
    if (!remove || priority.has(index)) return true;
    remove--;
    return false;
  });
}

/** Stores actual samples only; observedAt records the local poll time. */
export function trackHistory(previous, items, now = Date.now(), focus = {}) {
  if (typeof now !== 'number' || !Number.isFinite(now)) throw new TypeError('History timestamp must be finite.');
  const retained = [];
  let ordered = true;
  const prior = Array.isArray(previous) ? previous : [];
  for (const row of prior) {
    const time = row && receivedTime(row);
    if (!Number.isFinite(time) || time < now - DAY || time > now) continue;
    if (ordered && retained.length && time < receivedTime(retained.at(-1))) ordered = false;
    retained.push(row);
  }
  if (!ordered) retained.sort((a,b) => receivedTime(a) - receivedTime(b));
  const unchanged = ordered && retained.length === prior.length;
  const last = new Map();
  const key = item => item.kind + ':' + item.id;
  for (const entry of retained) last.set(key(entry), entry);
  for (const item of items) {
    if (!item || !validIdentifier(item.id) || item.details?.modelBased || item.details?.imported ||
        (item.positionStatus && item.positionStatus !== 'observed')) continue;
    try { coordinates(item.lat, item.lon); } catch { continue; }
    const id = key(item);
    const latest = last.get(id);
    // Preserve stationary observations as one sample unless the source reports new data.
    if (latest && latest.lat === item.lat && latest.lon === item.lon && latest.time === item.time) continue;
    const entry = { ...item, observedAt: now, positionStatus: 'observed' };
    retained.push(entry); last.set(id, entry);
  }
  if (unchanged && retained.length === prior.length && retained.length <= MAX_RECORDS) return prior;
  return boundHistory(retained, now, focus);
}

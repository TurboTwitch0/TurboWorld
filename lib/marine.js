const BASE = 'https://meri.digitraffic.fi/api/ais/v1/';
const SOURCE = 'Fintraffic / Digitraffic';
const SOURCE_URL = 'https://www.digitraffic.fi/en/marine-traffic/';
const MAX_AGE_MS = 15 * 60_000;
const MAX_CLOCK_AHEAD_MS = 15_000;
const options = { attempts: 1, timeoutMs: 7500, redirect: 'error' };

function clean(value) {
  return typeof value === 'string' ? value.replace(/@+$/, '').trim().slice(0, 60) : '';
}
function inRange(value, limit) {
  return Number.isFinite(value) && value >= 0 && value < limit ? value : null;
}
function fresh(timestamp, now) {
  return Number.isFinite(timestamp) && timestamp >= now - MAX_AGE_MS && timestamp <= now + MAX_CLOCK_AHEAD_MS;
}

/** Fintraffic / Digitraffic, CC BY 4.0. Filter actual regional AIS messages.
 * timestampExternal is the receipt time in milliseconds. The AIS 'timestamp'
 * field is just seconds within the minute and is not a report date.
 */
export async function loadVessels({ request, now }) {
  const [positions, metadata] = await Promise.allSettled([
    request(BASE + 'locations', 'json', options),
    request(BASE + 'vessels', 'json', options),
  ]);
  if (positions.status === 'rejected') throw positions.reason;
  const collection = positions.value;
  const timestamp = now();
  const publication = Date.parse(collection?.dataUpdatedTime);
  if (collection?.type !== 'FeatureCollection' || !Array.isArray(collection.features) ||
      !fresh(publication, timestamp)) throw new Error('Missing or stale AIS publication');
  const details = new Map();
  if (metadata.status === 'fulfilled' && Array.isArray(metadata.value)) {
    for (const row of metadata.value) {
      if (Number.isInteger(row?.mmsi) && (!details.has(row.mmsi) ||
          row.timestamp > details.get(row.mmsi).timestamp)) details.set(row.mmsi, row);
    }
  }
  const vessels = new Map();
  for (const feature of collection.features) {
    const p = feature?.properties;
    const id = p?.mmsi;
    // Keep ship station identities. Exclude aids to navigation, base
    // stations, search-and-rescue aircraft and invalid coordinate sentinels.
    if (!Number.isInteger(id) || id < 200000000 || id >= 800000000 ||
        !fresh(p.timestampExternal, timestamp) || feature.geometry?.type !== 'Point' ||
        !Array.isArray(feature.geometry.coordinates)) continue;
    const [lon, lat] = feature.geometry.coordinates;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) ||
        lon < 10 || lon > 36 || lat < 53 || lat > 70) continue;
    if (vessels.has(id) && vessels.get(id).reported >= p.timestampExternal) continue;

    const meta = details.get(id);
    const name = clean(meta?.name);
    const callSign = clean(meta?.callSign);
    const speed = inRange(p.sog, 102.3);
    const course = inRange(p.cog, 360);
    const heading = inRange(p.heading, 360);
    const summary = [
      name && `MMSI ${id}`, callSign,
      speed !== null && `${speed} kt`,
      course !== null && `Course ${course}°`,
      heading !== null && `Heading ${heading}°`,
    ].filter(Boolean).join(' · ');
    vessels.set(id, {
      reported: p.timestampExternal,
      item: {
        id: `ais-${id}`, kind: 'ships', title: name || `MMSI ${id}`,
        lat, lon, description: summary || 'AIS position report',
        source: SOURCE, url: SOURCE_URL, time: new Date(p.timestampExternal).toISOString(),
        details: { mmsi: String(id), callSign: callSign || null, speed, course, heading,
          ...(Number.isInteger(meta?.imo) && meta.imo >= 1000000 && meta.imo <= 9999999 && { imo: String(meta.imo) }),
        },
      },
    });
  }
  if (collection.features.length && !vessels.size) throw new Error('No recent valid AIS reports');
  const items = Array.from(vessels.values()).sort((a, b) => b.reported - a.reported).map(row => row.item);
  return {
    items, source: SOURCE, sourceUrl: SOURCE_URL, license: 'https://creativecommons.org/licenses/by/4.0/',
    coverage: 'Baltic waters around Finland. Received within 15 minutes. Unsuitable for navigation.',
    partial: !details.size && items.length > 0,
    providerUpdatedAt: new Date(publication).toISOString(),
  };
}

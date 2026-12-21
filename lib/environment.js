// Fixed endpoints. Keep provider times and the distinction between model,
// observed, estimated and forecast values all the way through to the UI.
const AIR_FIELDS = [
  'us_aqi', 'european_aqi', 'pm2_5', 'pm10', 'ozone',
  'nitrogen_dioxide', 'sulphur_dioxide', 'carbon_monoxide', 'uv_index',
];
const HOUR = 3_600_000;
const SWPC = 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index';

export function airCategory(index, european = false) {
  if (!Number.isFinite(index) || index < 0) return null;
  const limits = european ? [20, 40, 60, 80, 100] : [50, 100, 150, 200, 300];
  const names = european
    ? ['Good', 'Fair', 'Moderate', 'Poor', 'Very poor', 'Extremely poor']
    : ['Good', 'Moderate', 'Unhealthy for sensitive groups', 'Unhealthy', 'Very unhealthy', 'Hazardous'];
  return names[limits.filter(limit => index > limit).length];
}

function airValues(raw, index) {
  const values = {};
  for (const field of AIR_FIELDS) {
    const value = index === undefined ? raw?.[field] : raw?.[field]?.[index];
    values[field] = Number.isFinite(value) && value >= 0 ? value : null;
  }
  return {
    ...values,
    usCategory: airCategory(values.us_aqi),
    europeanCategory: airCategory(values.european_aqi, true),
  };
}

export async function loadAirQuality(lat, lon, request, now) {
  const query = new URLSearchParams({
    latitude: String(lat), longitude: String(lon),
    current: AIR_FIELDS.join(','), hourly: AIR_FIELDS.join(','),
    // Request an extra hour because the current provider hour is included.
    forecast_hours: '25', timezone: 'auto', timeformat: 'unixtime',
  });
  const raw = await request(`https://air-quality-api.open-meteo.com/v1/air-quality?${query}`);
  const timestamp = raw?.current?.time;
  const current = airValues(raw?.current);
  if (!Number.isInteger(timestamp) || timestamp <= 0 ||
      timestamp * 1000 > now() + 5 * 60_000 || timestamp * 1000 < now() - 3 * HOUR ||
      !AIR_FIELDS.some(key => current[key] !== null)) {
    throw new Error('No current air quality model data');
  }
  const hourlyForecast = [];
  let last = timestamp;
  const times = raw.hourly?.time;
  if (Array.isArray(times)) {
    for (let i = 0; i < times.length && hourlyForecast.length < 24; i++) {
      const hour = times[i];
      if (!Number.isInteger(hour) || hour <= last || hour > timestamp + 24 * 3600) continue;
      const values = airValues(raw.hourly, i);
      if (!AIR_FIELDS.some(key => values[key] !== null)) continue;
      hourlyForecast.push({ time: new Date(hour * 1000).toISOString(), ...values });
      last = hour;
    }
  }
  return {
    id: `air-${lat}-${lon}`, lat, lon, time: new Date(timestamp * 1000).toISOString(),
    title: 'Air quality',
    description: [
      current.us_aqi !== null && `US AQI ${current.us_aqi} · ${current.usCategory}`,
      current.european_aqi !== null && `European AQI ${current.european_aqi} · ${current.europeanCategory}`,
    ].filter(Boolean).join(' · ') || 'Modelled pollutant concentrations',
    details: {
      ...current, hourlyForecast, units: raw.current_units, timezone: raw.timezone,
      modelBased: true,
      partial: hourlyForecast.length < 24 || [current, ...hourlyForecast].some(
        values => AIR_FIELDS.some(key => values[key] === null),
      ),
    },
  };
}

// NOAA publishes both named fields and, in older products, a header row.
// Times without a zone are UTC. Do not let null or empty fields become Kp 0.
function kpRows(raw, forecast) {
  if (!Array.isArray(raw)) return [];
  const columns = Array.isArray(raw[0]) ? raw[0] : null;
  const rows = new Map();
  for (const entry of columns ? raw.slice(1) : raw) {
    const row = columns && Array.isArray(entry)
      ? Object.fromEntries(columns.map((name, i) => [name, entry[i]])) : entry;
    if (!row || typeof row.time_tag !== 'string') continue;
    const tag = row.time_tag.trim().replace(' ', 'T');
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z?$/.test(tag)) continue;
    const time = Date.parse(tag.endsWith('Z') ? tag : tag + 'Z');
    const value = row.Kp ?? row.kp;
    const kp = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
    const type = forecast ? String(row.observed).toLowerCase() : 'observed';
    if (!Number.isFinite(time) || !Number.isFinite(kp) || kp < 0 || kp > 9 ||
        !['observed', 'estimated', 'predicted'].includes(type)) continue;
    // SWPC can issue a G1 for a 5- (4.67) forecast. Prefer its explicit scale.
    // NOAA's scale explicitly includes 9- (8.67) in G4. G5 starts at 9.
    const storm = Math.round(kp) - 4;
    const scale = /^G[1-5]$/.test(row.noaa_scale) ? row.noaa_scale :
      kp === 9 ? 'G5' : storm >= 1 ? `G${Math.min(4, storm)}` : null;
    const stations = row.station_count;
    rows.set(time, {
      time: new Date(time).toISOString(), kp, type, scale,
      ...(Number.isInteger(stations) && stations >= 0 ? { stations } : {}),
    });
  }
  return [...rows.values()].sort((a, b) => a.time.localeCompare(b.time));
}

export async function loadSpaceWeather(request, now) {
  const replies = await Promise.allSettled(['.json', '-forecast.json'].map(
    suffix => request(SWPC + suffix, 'json', { attempts: 1, timeoutMs: 7000 }),
  ));
  const at = now();
  const observed = kpRows(replies[0].value, false);
  const outlook = kpRows(replies[1].value, true);
  const recent = row => Date.parse(row.time) <= at && Date.parse(row.time) > at - 9 * HOUR;
  const primary = observed.filter(recent).at(-1);
  const alternate = outlook.filter(row => row.type === 'observed' && recent(row)).at(-1);
  const current = primary || alternate || null;
  const estimate = outlook.filter(row => row.type === 'estimated' && recent(row) &&
    (!current || row.time > current.time)).at(-1) || null;
  const forecast = outlook.filter(row => row.type === 'predicted' &&
    Date.parse(row.time) > at && Date.parse(row.time) <= at + 72 * HOUR);
  if (!current && !estimate && !forecast.length) {
    throw replies.find(reply => reply.status === 'rejected')?.reason || new Error('No recent Kp data');
  }
  const peak = forecast.reduce((best, row) => !best || row.kp > best.kp ? row : best, null);
  const history = (primary ? observed : outlook).filter(row =>
    row.type === 'observed' && Date.parse(row.time) > at - 24 * HOUR && Date.parse(row.time) <= at);
  const latest = current || estimate;
  return {
    id: 'swpc-kp', title: 'Space weather', time: latest?.time ?? null,
    description: latest ? `Kp ${latest.kp} · ${latest.type} · ${latest.scale || 'Below storm level'}` : 'Kp forecast only',
    details: {
      current, estimate, history, forecast, peak, partial: !primary || !forecast.length,
      observationAvailable: !!primary, forecastAvailable: !!forecast.length,
    },
  };
}

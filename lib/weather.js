/** WMO weather interpretation codes used by the Open-Meteo model. */
export function weatherText(code) {
  if (!Number.isInteger(code)) return undefined;
  if (code >= 0 && code <= 3) return ['Clear sky', 'Mainly clear', 'Partly cloudy', 'Overcast'][code];
  if (code === 45 || code === 48) return 'Fog';
  if ([51, 53, 55].includes(code)) return 'Drizzle';
  if ([56, 57].includes(code)) return 'Freezing drizzle';
  if ([61, 63, 65].includes(code)) return 'Rain';
  if ([66, 67].includes(code)) return 'Freezing rain';
  if ([71, 73, 75, 77].includes(code)) return 'Snow';
  if ([80, 81, 82].includes(code)) return 'Rain showers';
  if ([85, 86].includes(code)) return 'Snow showers';
  if ([95, 96, 99].includes(code)) return 'Thunderstorms';
  return undefined;
}

// Open-Meteo supplies wall-clock labels for the requested timezone. Treat
// them as calendar values here. Apply the UTC offset only to observation time.
export function validModelTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return false;
  const date = new Date(value + 'Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === value;
}

const bounded = (x, max = Infinity) => Number.isFinite(x) && x >= 0 && x <= max ? x : null;
const temperature = x => Number.isFinite(x) ? x : null;
const condition = code => weatherText(code) ? code : null;

export function currentWeather(raw) {
  if (!validModelTime(raw?.time)) return null;
  return {
    time: raw.time,
    interval: bounded(raw.interval),
    temperature_2m: temperature(raw.temperature_2m),
    apparent_temperature: temperature(raw.apparent_temperature),
    weather_code: condition(raw.weather_code),
    relative_humidity_2m: bounded(raw.relative_humidity_2m, 100),
    cloud_cover: bounded(raw.cloud_cover, 100),
    is_day: [0, 1].includes(raw.is_day) ? raw.is_day : null,
    precipitation: bounded(raw.precipitation),
    wind_speed_10m: bounded(raw.wind_speed_10m),
    wind_direction_10m: bounded(raw.wind_direction_10m, 360),
    wind_gusts_10m: bounded(raw.wind_gusts_10m),
  };
}

export function dailyWeather(raw, localTime) {
  if (!Array.isArray(raw?.time)) return undefined;
  const daily = {
    time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [],
    precipitation_probability_max: [], sunrise: [], sunset: [],
  };
  const start = Date.parse(localTime.slice(0, 10) + 'T00:00Z');
  for (const [i, day] of raw.time.entries()) {
    if (typeof day !== 'string' || !validModelTime(day + 'T00:00') || day <= (daily.time.at(-1) || '')) continue;
    const elapsed = Date.parse(day + 'T00:00Z') - start;
    if (elapsed < 0 || elapsed >= 5 * 86400000) continue;
    const code = condition(raw.weather_code?.[i]);
    const high = temperature(raw.temperature_2m_max?.[i]);
    const low = temperature(raw.temperature_2m_min?.[i]);
    const chance = bounded(raw.precipitation_probability_max?.[i], 100);
    if ([code, high, low, chance].every(x => x === null)) continue;
    daily.time.push(day);
    daily.weather_code.push(code);
    daily.temperature_2m_max.push(high);
    daily.temperature_2m_min.push(low);
    daily.precipitation_probability_max.push(chance);
    for (const field of ['sunrise', 'sunset']) {
      const value = raw[field]?.[i];
      daily[field].push(validModelTime(value) ? value : null);
    }
    if (daily.time.length === 5) break;
  }
  return daily.time.length ? daily : undefined;
}

// Keep the client schedule aligned with the time a provider response can
// spend in the function cache. A valid cached response is not an outage.
export const feedCacheMs = Object.freeze({
  ships: 60_000, earthquakes: 60_000, events: 300_000,
  flights: 5_000, flightLookup: 5_000, flightRoute: 600_000, iss: 5_000, issOrbit: 60_000,
  weather: 300_000, airQuality: 300_000, spaceWeather: 300_000,
  search: 300_000, news: 300_000, cameras: 300_000,
});
export const quoteCacheMs = 60_000;

export function pollInterval(kind) {
  if (kind === 'quotes') return quoteCacheMs;
  if (kind === 'flights' || kind === 'iss') return 8_000;
  return feedCacheMs[kind];
}

// A CDN receiving an already-cached response should only hold it for the
// remaining lifetime. Revalidate in browsers, including after offline use.
export function cacheHeader(data, lifetimeMs, now = Date.now()) {
  const age = data.cached ? Math.max(0, now - Date.parse(data.updatedAt)) : 0;
  const seconds = Number.isFinite(age) ? Math.max(0, Math.floor((lifetimeMs - age) / 1000)) : 0;
  return `public, max-age=0, s-maxage=${seconds}, must-revalidate`;
}

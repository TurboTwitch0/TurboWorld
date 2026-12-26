// Virtual Radar Server standing data, published by adsb.lol. Callsigns are
// reusable, so these airport pairs are never confirmed itineraries.
export function airlineCallsign(value) {
  if (typeof value !== "string") return;
  const text = value.trim();
  if (/^[A-Za-z]{3}[0-9][A-Za-z0-9]{0,4}$/.test(text)) return text.toUpperCase();
}

/** @param {string} code */
export function routeUrl(code) {
  if (!code || code !== airlineCallsign(code)) throw new TypeError("Invalid airline callsign");
  return 'https://vrs-standing-data.adsb.lol/routes/' + code.slice(0, 2) + '/' + code + '.json';
}

function airport(point) {
  if (!Number.isFinite(point?.lat) || Math.abs(point.lat) > 90 ||
      !Number.isFinite(point?.lon) || Math.abs(point.lon) > 180 ||
      typeof point.icao !== "string" || !/^[A-Z0-9]{4}$/.test(point.icao)) return;
  const { icao, iata, lat, lon } = point;
  const code = typeof iata === "string" && /^[A-Z]{3}$/.test(iata) ? iata : icao;
  const name = typeof point.name === "string" ? point.name.trim().slice(0, 120) : "";
  return { icao, code, name: name || icao, lat, lon };
}

/** Discard unexpected fields and ambiguous legs before caching. */
export function airportPair(callsign, data) {
  if (!callsign || callsign !== airlineCallsign(callsign) || data?.callsign !== callsign ||
      !Array.isArray(data._airports) || data._airports.length !== 2) return;
  const [origin, destination] = data._airports.map(airport);
  if (!origin || !destination || origin.icao === destination.icao ||
      data.airport_codes !== origin.icao + "-" + destination.icao) return;
  return { callsign, origin, destination };
}

export async function lookupRoute(callsign, request) {
  let data;
  try {
    data = await request(routeUrl(callsign), "json", { attempts: 1, timeoutMs: 4800, redirect: "error" });
  } catch (error) {
    if (error?.providerStatus === 404) return null;
    throw error;
  }
  if (data?.callsign !== callsign || !Array.isArray(data._airports))
    throw new Error("Unreadable route reference");
  if (data._airports.length !== 2) return null;
  const pair = airportPair(callsign, data);
  if (!pair) throw new Error("Inconsistent route airports");
  return pair;
}

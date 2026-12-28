import { mercatorLimit } from "./greatCircle.js";

function degrees(lat, lon, digits) {
  const format = n => Number(Math.abs(n).toFixed(digits));
  return `${format(lat)}°${lat < 0 ? "S" : "N"} ${format(lon)}°${lon < 0 ? "W" : "E"}`;
}

function subtitle(item) {
  if (item.kind === "search") return item.description;
  if (!item.details?.catalog) return item.source;
  const d = item.details;
  return [d.iata, d.icao ?? d.ident, d.country, d.airportType === "closed" && "Closed",
    item.kind === "places" ? "GeoNames" : "OurAirports"].filter(Boolean).join(" · ");
}

/** Only add coordinates if the user otherwise sees identical rows. Use the
 * original catalogue position and keep identifiers intact for selection. */
export function placeDescription(item, results) {
  const label = subtitle(item);
  if (item.kind !== "search" && item.kind !== "places") return label;
  const others = results.filter(r => r !== item && r.title === item.title && subtitle(r) === label);
  if (!others.length) return label;
  for (const digits of [2, 4, 6]) {
    const point = degrees(item.lat, item.lon, digits);
    if (!others.some(r => degrees(r.lat, r.lon, digits) === point)) return `${label} · ${point}`;
  }
  return `${label} · ${item.id.replace(/^(geonames|search)-/, "")}`;
}

/** Recognise a whole decimal pair, including the Atlas centre readout.
 * A coordinate query and any range errors are handled entirely on device.
 * A normal search (including a callsign, airport code or "City, US") falls
 * through to the usual providers.
 * @returns {{item?: import("./types").Observation, error?: string} | undefined}
 */
export function coordinateSearch(text, atlas = false) {
  const input = text.trim().replace(/−/g, "-").toUpperCase();
  if (input.length > 100 || !/^[+\-.\d]/.test(input)) return;
  const pair = input.replace(/([EW])\s*·\s*Z\s*\d+(?:\.\d+)?$/, "$1");
  if (!/^[\d+\-.,/°NSEW\s]+$/.test(pair)) return;
  const parts = pair.replace(/([NS])\s*(?=[+.\d-])/, "$1,").split(/[,/]/);
  if (parts.length === 1) return;
  const angle = (part, directions) => {
    const match = part.trim().match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(?:\s*°)?(?:\s*([NSEW]))?$/);
    if (!match) return NaN;
    const [, number, direction] = match;
    if (!direction) return Number(number);
    if (!directions.includes(direction) || /^[+-]/.test(number)) return NaN;
    return Number(number) * (direction === directions[0] ? 1 : -1);
  };
  const lat = angle(parts[0], "NS");
  const lon = angle(parts[1], "EW");
  if (parts.length !== 2 || !Number.isFinite(lat) || !Number.isFinite(lon))
    return {error: "Enter decimal latitude, then longitude. Try 40.7, -74."};
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return {error: "Use latitude from −90 to 90 and longitude from −180 to 180."};
  if (atlas && Math.abs(lat) > mercatorLimit)
    return {error: "Use Places on the 3D globe for polar coordinates above 85.0511°."};
  return {item: {
    id: `point-${lat}-${lon}`, kind: "search", lat, lon,
    title: degrees(lat, lon, 6), description: "Go to coordinates", source: "Entered coordinates",
  }};
}

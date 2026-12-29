/** The search index is derived from the installed PMTiles. Only request one
 * prefix bucket per query. No user-provided string becomes part of a URL.
 * @typedef {import("./types").Observation} Observation
 */
export const referenceBuckets = 2039;
export const referenceDirectory = "reference/lookup-v1";

export function referenceText(value) {
  return typeof value === "string" ? value.normalize("NFKD")
    .replace(/[\u0300-\u036f'’]/g, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu," ").trim() : "";
}

export const referenceKey = value => referenceText(value).replaceAll(" ","");

export function referenceBucket(value, splits = new Set()) {
  const key = referenceKey(value);
  if (!key) return null;
  let prefix = key.slice(0,3);
  while (prefix.length < key.length && splits.has(prefix)) prefix += key[prefix.length];
  let hash = 0;
  for (let i=0; i<prefix.length; i++) hash = (hash*53 + prefix.charCodeAt(i)) % referenceBuckets;
  return hash;
}

export function referenceWeight(row) {
  if (row[0] > 0) return row[6] || 0;
  return row[6] === "closed" ? -1 : row[6] === "large_airport" ? 500000 :
    row[6] === "medium_airport" ? 2000 : 1;
}

/** Compact positional fields keep an airport code query small. The first
 * field is the original numeric identifier, negative for OurAirports. */
export function packReference(p) {
  const airport = p.kind === "airports";
  const id = Number(p.id.slice(p.id.indexOf("-")+1));
  if (!Number.isSafeInteger(id) || id<=0) throw new Error("Unknown catalogue ID "+p.id);
  const common = [airport ? -id : id, p.name, p.country, p.lat, p.lon, p.elevation];
  return airport
    ? [...common, p.airportType, p.ident, p.icao, p.iata, p.municipality]
    : [...common, p.population, p.modified, p.featureCode, p.elevationSource];
}

export function referenceKeys(p) {
  const keys = [p.name];
  if (referenceKey(p.name).length < 3) keys.push(p.name+" "+p.country);
  if (p.kind === "airports") {
    keys.push(p.ident, p.icao, p.iata);
    // Match distinctive names such as Heathrow in London Heathrow Airport.
    const words = referenceText(p.name).split(" ");
    for (const word of words.slice(1)) {
      if (word.length >= 4 && !/^(airport|airfield|international|regional|municipal|heliport|national|aerodrome|aerodromo|aeroporto|aeropuerto|base|seaplane|field|strip|airstrip|hospital|medical|center|centre|county|farm|ranch|lake|island|military|private|park|helipad|city|landing|station|saint|general|north|south|east|west|army|force)$/.test(word))
        keys.push(word);
    }
  }
  return new Set(keys.map(referenceKey).filter(Boolean));
}

export function unpackReference(row) {
  if (!Array.isArray(row) || !Number.isSafeInteger(row[0]) || row[0] === 0 ||
      typeof row[1] !== "string" || !row[1].trim() || !Number.isFinite(row[3]) ||
      !Number.isFinite(row[4]) || Math.abs(row[3])>90 || Math.abs(row[4])>180) return;
  const [id,name,country,lat,lon,elevation] = row;
  const keys = { name, country, lat, lon, elevation };
  return id < 0 ? { ...keys, kind:"airports", id:"ourairports-"+(-id),
    airportType:row[6], ident:row[7], icao:row[8], iata:row[9], municipality:row[10] }
    : { ...keys, kind:"places", id:"geonames-"+id,
      population:row[6], modified:row[7], featureCode:row[8], elevationSource:row[9] };
}

/** Use one representation for map picks, indexed results and saved items.
 * @param {Record<string,any>} p
 * @returns {Observation | null}
 */
export function referenceObservation(p) {
  if (p.lat == null || p.lon == null || !["airports","places"].includes(p.kind)) return null;
  const lat = Number(p.lat),
    lon = Number(p.lon);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  )
    return null;
  const airport = p.kind === "airports";
  const source = airport
    ? "OurAirports · public-domain reference records"
    : "GeoNames · CC BY 4.0 reference records";
  const title = String(p.name || "Unnamed reference location");
  /** @type {Record<string, unknown>} */
  const details = {
    dataType: "Reference location",
    country: String(p.country || ""),
    coordinates: "Original source coordinates",
    catalog: "Tiled reference catalogue",
  };
  if (Number.isFinite(Number(p.population)) && p.population != null)
    details.population = Number(p.population);
  if (Number.isFinite(Number(p.elevation)) && p.elevation != null)
    details.elevationMetres = Number(p.elevation);
  if (p.modified) details.modified = String(p.modified);
  if (p.airportType) details.airportType = String(p.airportType);
  if (p.ident) details.ident = String(p.ident);
  for (const key of ["iata","icao","municipality","featureCode","elevationSource"]) {
    if (p[key]) details[key] = String(p[key]);
  }
  const codes = Array.from(new Set([p.iata,p.icao,p.ident].filter(Boolean))).join(" / ");
  const id = String(p.id || "");
  const geonames = id.startsWith("geonames-")
    ? id.slice("geonames-".length)
    : null;
  return {
    id,
    kind: p.kind,
    title,
    lat,
    lon,
    description: airport
      ? [codes, p.municipality, p.country, String(p.airportType || "Airfield").replace(/_/g, " "),
          "Reference record. Check the operator for current status."].filter(Boolean).join(" · ")
      : `Populated place · ${String(p.country || "")} · GeoNames reference location${p.modified ? ` · source modified ${String(p.modified)}` : ""}.`,
    source,
    url: airport
      ? `https://ourairports.com/airports/${encodeURIComponent(String(p.ident || ""))}/`
      : geonames
        ? `https://www.geonames.org/${encodeURIComponent(geonames)}/`
        : "https://www.geonames.org/",
    details,
  };
}

/** Only materialize the best results. Common prefixes can match thousands
 * of records in one bucket. Large airport records outrank closed sites
 * for an ambiguous code and larger populations break ties between places.
 * @param {unknown} rows
 * @param {string} query
 * @param {number} limit
 * @returns {Observation[]}
 */
export function findReferences(rows, query, limit=8) {
  if (!Array.isArray(rows)) throw new Error("Invalid reference lookup");
  const text = referenceText(query);
  const needle = text.replaceAll(" ","");
  if (!needle || limit <= 0) return [];
  const best = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const airport = row[0] < 0;
    const name = referenceText(row[1]);
    const compact = name.replaceAll(" ","");
    const codes = airport ? row.slice(7,10).map(value=>referenceText(value).replaceAll(" ","")).filter(Boolean) : [];
    let score;
    if (codes.includes(needle)) score=0;
    else if (compact === needle || name+" "+referenceText(row[2]) === text) score=1;
    else if (name.startsWith(text+" ")) score=2;
    else if (compact.startsWith(needle) || codes.some(code=>code.startsWith(needle))) score=3;
    else if (airport && name.includes(" "+text)) score=4;
    else continue;
    const weight = referenceWeight(row);
    const index = best.findIndex(match => score < match.score || (score===match.score && weight > match.weight));
    if (index < 0 && best.length >= limit) continue;
    const record = unpackReference(row);
    if (!record) continue;
    best.splice(index < 0 ? best.length : index, 0, {score, weight, record});
    if (best.length>limit) best.pop();
  }
  return best.flatMap(({record}) => {
    const item = referenceObservation(record);
    return item ? [item] : [];
  });
}

/** Use one identity for both the merge and React keys. A late online name
 * must not replace the button under a pointer or discard keyboard focus.
 * @param {Observation} item
 */
export function searchResultKey(item) {
  return item.kind === "search" ? "geonames-" + String(item.id).replace(/^search-/, "") : item.id;
}

/** Preserve all other observations. GeoNames identifiers from Open-Meteo
 * match their static counterparts, even when local spellings differ.
 * @param {Observation[]} observations
 * @param {Observation[]} cities
 * @param {Observation[]} references
 * @returns {Observation[]}
 */
export function combineMatches(observations, cities, references) {
  const items = [];
  const seen = new Set();
  const codes = new Set(references.filter(item => item.kind==="airports").map(item=>item.details?.iata).filter(Boolean));
  for (const item of [...observations, ...cities, ...references]) {
    if (item.kind==="airports" && item.details?.code && codes.has(item.details.code)) continue;
    const id = searchResultKey(item);
    if (seen.has(id)) continue;
    seen.add(id);
    items.push(item);
  }
  return items;
}

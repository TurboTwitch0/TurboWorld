import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { haversineKm } from "./workspace.js";

export const nearbyAirfieldRadiusKm = 120;
const distanceRadians = nearbyAirfieldRadiusKm / 6371.0088;
const radians = Math.PI / 180;
const degrees = distanceRadians / radians;
const mercatorLimit = 85.05112878;
const zoom = 6;
const world = 2 ** zoom;

/** @typedef {{lat: number, lon: number}} Coordinates */
/** @typedef {Coordinates & {id: string, name: string, type: string, ident: string, icao: string, iata: string, municipality: string, distance: number}} NearbyAirfield */

/** @param {number} lat */
function tileRow(lat) {
  const limited = Math.min(mercatorLimit, Math.max(-mercatorLimit, lat));
  const row = Math.floor(
    ((1 - Math.asinh(Math.tan(limited * radians)) / Math.PI) * world) / 2,
  );
  return Math.min(world - 1, Math.max(0, row));
}

/** Cover the entire nearby search circle, including across the antimeridian. @param {Coordinates} center */
export function nearbyAirfieldTiles({ lat, lon }) {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  )
    return [];
  const north = lat + degrees;
  const south = lat - degrees;
  if (south > mercatorLimit || north < -mercatorLimit) return [];
  const longitudeSpan =
    Math.asin(
      Math.min(1, Math.sin(distanceRadians) / Math.cos(lat * radians)),
    ) / radians;
  const firstColumn = Math.floor(((lon - longitudeSpan + 180) * world) / 360);
  const lastColumn = Math.floor(((lon + longitudeSpan + 180) * world) / 360);
  const firstRow = tileRow(north);
  const lastRow = tileRow(south);
  const tiles = [];
  for (let column = firstColumn; column <= lastColumn; column++) {
    const x = (column + world) % world;
    for (let y = firstRow; y <= lastRow; y++) tiles.push({ z: zoom, x, y });
  }
  return tiles;
}

/** @param {import('pmtiles').PMTiles} reader @param {Coordinates} center @param {AbortSignal} [signal] */
export async function loadNearbyAirfields(reader, center, signal) {
  const tiles = nearbyAirfieldTiles(center);
  const records = await Promise.all(
    tiles.map(async ({ z, x, y }) => {
      const tile = await reader.getZxy(z, x, y, signal);
      if (!tile) return [];
      const layer = new VectorTile(new Pbf(new Uint8Array(tile.data))).layers
        .catalog;
      if (!layer) return [];

      const nearby = [];
      for (let index = 0; index < layer.length; index++) {
        const properties = layer.feature(index).properties;
        const { lat, lon, id, name } = properties;
        if (
          properties.kind !== "airports" ||
          properties.cluster ||
          typeof id !== "string" ||
          typeof name !== "string"
        )
          continue;
        if (
          typeof lat !== "number" ||
          typeof lon !== "number" ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
          Math.abs(lat) > 90 ||
          Math.abs(lon) > 180
        )
          continue;
        const distance = haversineKm(center.lat, center.lon, lat, lon);
        if (distance > nearbyAirfieldRadiusKm) continue;
        nearby.push({
          id,
          name,
          lat,
          lon,
          distance,
          type: String(properties.airportType || "airfield"),
          ident: String(properties.ident || ""),
          icao: String(properties.icao || ""),
          iata: String(properties.iata || ""),
          municipality: String(properties.municipality || ""),
        });
      }
      return nearby;
    }),
  );
  return [
    ...new Map(records.flat().map((record) => [record.id, record])).values(),
  ].sort((first, second) => first.distance - second.distance);
}

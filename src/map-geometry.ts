import type { FeatureCollection, MultiLineString } from "geojson";

const radians = Math.PI / 180;
const earthRadiusKm = 6371.0088;
export const flightRadiusKm = 250 * 1.852;

type Position = [number, number];

export function circleCoordinates(
  lat: number,
  lon: number,
  radiusKm: number,
): Position[] {
  const latitude = lat * radians;
  const longitude = lon * radians;
  const distance = radiusKm / earthRadiusKm;
  const coordinates: Position[] = [];
  for (let step = 0; step < 128; step++) {
    const bearing = (step * 2 * Math.PI) / 128;
    const nextLatitude = Math.asin(
      Math.max(
        -1,
        Math.min(
          1,
          Math.sin(latitude) * Math.cos(distance) +
            Math.cos(latitude) * Math.sin(distance) * Math.cos(bearing),
        ),
      ),
    );
    const nextLongitude =
      longitude +
      Math.atan2(
        Math.sin(bearing) * Math.sin(distance) * Math.cos(latitude),
        Math.cos(distance) - Math.sin(latitude) * Math.sin(nextLatitude),
      );
    const degrees = nextLongitude / radians;
    const wrapped = ((((degrees + 180) % 360) + 360) % 360) - 180;
    coordinates.push([wrapped, nextLatitude / radians]);
  }
  coordinates.push(coordinates[0]);
  return coordinates;
}

export function flightCoverageOutline(center?: {
  lat: number;
  lon: number;
}): FeatureCollection<MultiLineString> {
  if (
    !center ||
    !Number.isFinite(center.lat) ||
    !Number.isFinite(center.lon) ||
    Math.abs(center.lat) > 90
  ) {
    return { type: "FeatureCollection", features: [] };
  }
  const ring = circleCoordinates(center.lat, center.lon, flightRadiusKm);
  const segments: Position[][] = [[ring[0]]];
  let segment = segments[0];
  for (let index = 1; index < ring.length; index++) {
    const [previousLon, previousLat] = ring[index - 1];
    const [lon, lat] = ring[index];
    if (Math.abs(lon - previousLon) > 180) {
      const boundary = lon < previousLon ? 180 : -180;
      const unwrappedLon = lon + 2 * boundary;
      const fraction = (boundary - previousLon) / (unwrappedLon - previousLon);
      const boundaryLat = previousLat + fraction * (lat - previousLat);
      segment.push([boundary, boundaryLat]);
      segment = [[-boundary, boundaryLat]];
      segments.push(segment);
    }
    segment.push([lon, lat]);
  }
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "MultiLineString", coordinates: segments },
      },
    ],
  };
}

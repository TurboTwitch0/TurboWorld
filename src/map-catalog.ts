import maplibregl, {
  type Map as LibreMap,
  type MapGeoJSONFeature,
} from "maplibre-gl";
import { PMTiles, Protocol } from "pmtiles";
import type { Observation } from "./types";

export type CatalogKind = "places" | "airports";
const protocolState = globalThis as typeof globalThis & {
  __turboworldPmtilesProtocol?: Protocol;
};
/** HMR and React StrictMode share one protocol registration per browser runtime. */
export function ensureCatalogProtocol() {
  if (!protocolState.__turboworldPmtilesProtocol) {
    const protocol = new Protocol();
    maplibregl.addProtocol("pmtiles", protocol.tile);
    protocolState.__turboworldPmtilesProtocol = protocol;
  }
  return protocolState.__turboworldPmtilesProtocol;
}
const archiveUrl = () => `${window.location.origin}/catalog.pmtiles`;
export const catalogLayerIds = [
  "catalog-cluster-counts",
  "catalog-clusters",
  "catalog-points",
];
const catalogGlow = "catalog-cluster-glow";
const clusterFilter: maplibregl.ExpressionSpecification = [
  "==",
  ["get", "cluster"],
  true,
];
const pointFilter: maplibregl.ExpressionSpecification = [
  "!=",
  ["get", "cluster"],
  true,
];
const countFilter: maplibregl.ExpressionSpecification = [
  "all",
  clusterFilter,
  [">=", ["get", "count"], 10],
];

function layerFilter(
  id: string,
  kinds: CatalogKind[],
): maplibregl.FilterSpecification {
  return [
    "all",
    ["in", ["get", "kind"], ["literal", kinds]],
    id === "catalog-points"
      ? pointFilter
      : id === "catalog-cluster-counts"
        ? countFilter
        : clusterFilter,
  ];
}

export function addCatalog(
  map: LibreMap,
  kinds: CatalogKind[] | undefined,
  beforeId: string,
) {
  const activeKinds = kinds ?? ["places", "airports"];
  ensureCatalogProtocol();
  map.addSource("catalog", {
    type: "vector",
    url: `pmtiles://${archiveUrl()}`,
    promoteId: "id",
    attribution:
      'Reference places © <a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a> (CC BY 4.0) · Airfield records © <a href="https://ourairports.com/data/" target="_blank" rel="noopener">OurAirports</a> (public domain)',
  });
  map.addLayer(
    {
      id: catalogGlow,
      type: "circle",
      source: "catalog",
      "source-layer": "catalog",
      filter: layerFilter(catalogGlow, activeKinds),
      paint: {
        "circle-color": [
          "match",
          ["get", "kind"],
          "airports",
          "#b8a4f0",
          "#7db6e4",
        ],
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["coalesce", ["get", "count"], 1],
          1,
          5,
          100,
          12,
          1000,
          15,
          10000,
          20,
        ],
        "circle-opacity": 0.09,
        "circle-blur": 0.85,
      },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: "catalog-clusters",
      type: "circle",
      source: "catalog",
      "source-layer": "catalog",
      filter: layerFilter("catalog-clusters", activeKinds),
      paint: {
        "circle-color": [
          "match",
          ["get", "kind"],
          "airports",
          "#583d91",
          "#245776",
        ],
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["coalesce", ["get", "count"], 1],
          1,
          2.7,
          10,
          9,
          1000,
          13,
          10000,
          16,
        ],
        "circle-opacity": 0.84,
        "circle-stroke-width": 1,
        "circle-stroke-color": [
          "match",
          ["get", "kind"],
          "airports",
          "#d0b8fc",
          "#93cdf4",
        ],
        "circle-stroke-opacity": 0.76,
      },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: "catalog-cluster-counts",
      type: "symbol",
      source: "catalog",
      "source-layer": "catalog",
      filter: layerFilter("catalog-cluster-counts", activeKinds),
      layout: {
        "text-field": [
          "case",
          [">=", ["get", "count"], 1000],
          [
            "concat",
            ["to-string", ["round", ["/", ["get", "count"], 1000]]],
            "k",
          ],
          ["to-string", ["get", "count"]],
        ],
        "text-font": ["Arial"],
        "text-size": 10,
        "text-padding": 4,
        "symbol-sort-key": ["-", 0, ["get", "count"]],
      },
      paint: {
        "text-color": "#f7f8ff",
        "text-halo-color": "#142235",
        "text-halo-width": 0.6,
      },
    },
    beforeId,
  );
  map.addLayer(
    {
      id: "catalog-points",
      type: "circle",
      source: "catalog",
      "source-layer": "catalog",
      filter: layerFilter("catalog-points", activeKinds),
      paint: {
        "circle-color": [
          "match",
          ["get", "kind"],
          "airports",
          "#bd9aef",
          "#8ebddc",
        ],
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          0,
          1,
          6,
          1.45,
          10,
          2.1,
          15,
          3,
        ],
        "circle-opacity": [
          "interpolate",
          ["linear"],
          ["zoom"],
          6,
          0.45,
          11,
          0.55,
          15,
          0.82,
        ],
        "circle-stroke-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          0,
          0,
          10,
          0,
          15,
          0.6,
        ],
        "circle-stroke-color": "#0b2630",
      },
    },
    beforeId,
  );
}
export function reloadCatalog(
  map: LibreMap,
  kinds: CatalogKind[] | undefined,
  beforeId: string,
) {
  for (const id of [...catalogLayerIds, catalogGlow]) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  if (map.getSource("catalog")) map.removeSource("catalog");
  // PMTiles shares the archive header promise between map tiles. A failed
  // request leaves that promise rejected, so a retry needs a fresh reader.
  ensureCatalogProtocol().add(new PMTiles(archiveUrl()));
  addCatalog(map, kinds, beforeId);
}
export function setCatalogVisibility(
  map: LibreMap,
  visible: boolean,
  kinds: CatalogKind[] = ["places", "airports"],
) {
  for (const id of [catalogGlow, ...catalogLayerIds]) {
    if (!map.getLayer(id)) continue;
    map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
    if (visible) map.setFilter(id, layerFilter(id, kinds));
  }
}
export function isCatalogCluster(feature: MapGeoJSONFeature) {
  const value = feature.properties?.cluster;
  return value === true || value === 1 || value === "true";
}
export function catalogObservation(
  feature: MapGeoJSONFeature,
): Observation | null {
  const p = feature.properties || {};
  if (isCatalogCluster(feature) || !["places", "airports"].includes(p.kind))
    return null;
  // Tile geometry is quantized. Cards retain the original source coordinates.
  const geometry =
    feature.geometry.type === "Point" ? feature.geometry.coordinates : [];
  const lat = Number(p.lat ?? geometry[1]),
    lon = Number(p.lon ?? geometry[0]);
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
  const details: Record<string, unknown> = {
    dataType: "Reference location",
    country: String(p.country || ""),
    coordinates: "Original source coordinates",
    catalog: "Tiled reference catalogue",
  };
  if (Number.isFinite(Number(p.population)) && p.population !== undefined)
    details.population = Number(p.population);
  if (Number.isFinite(Number(p.elevation)) && p.elevation !== undefined)
    details.elevationMetres = Number(p.elevation);
  if (p.modified) details.modified = String(p.modified);
  if (p.airportType) details.airportType = String(p.airportType);
  if (p.ident) details.ident = String(p.ident);
  const id = String(p.id || feature.id || "");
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
      ? `${String(p.airportType || "Airfield").replace(/_/g, " ")} · ${String(p.country || "")} · Reference record; operational status and traffic are not live.`
      : `Populated place · ${String(p.country || "")} · GeoNames reference location${p.modified ? `; source modified ${String(p.modified)}` : ""}.`,
    source,
    url: airport
      ? `https://ourairports.com/airports/${encodeURIComponent(String(p.ident || ""))}/`
      : geonames
        ? `https://www.geonames.org/${encodeURIComponent(geonames)}/`
        : "https://www.geonames.org/",
    details,
  };
}

import type { GeoJSONSource, Map as LibreMap, MapGeoJSONFeature } from "maplibre-gl";
import { cameraHalo } from "./cameraMarker";

export const cameraHitLayers = ["camera-clusters", "live-camera-points"];

/** Let MapLibre cluster the catalogue on its worker. A cluster icon is made
 * once per count, with a bounded sprite cache and no external glyph requests. */
export function handleClusterImage(map: LibreMap, id: string) {
  const group = /^(camera|vessel)-group-(\d{1,3})$/.exec(id);
  if (!group || map.hasImage(id)) return;
  const count = Number(group[2]);
  if (count < 2 || count > 100) return;
  const context = cameraHalo(count, group[1] === "vessel" ? "#6ed8ff" : "#90f4dd").getContext("2d");
  if (context) map.addImage(id, context.getImageData(0, 0, 96, 96), { pixelRatio: 2 });
}

export function addCameraLayers(map: LibreMap) {
  map.addSource("cameras", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
    cluster: true,
    clusterRadius: 46,
    clusterMaxZoom: 15,
    maxzoom: 17,
  });
  map.addLayer({
    id: "live-camera-glow", source: "cameras", type: "circle",
    filter: ["!", ["has", "point_count"]],
    paint: {
      "circle-color": ["get", "color"],
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 0, 16, 8, 21],
      "circle-blur": 0.78, "circle-opacity": 0.64,
    },
  });
  map.addLayer({
    id: "live-camera-ring", source: "cameras", type: "circle",
    filter: ["!", ["has", "point_count"]],
    paint: {
      "circle-color": "#061822", "circle-opacity": 0.68,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 0, 8, 8, 10],
      "circle-stroke-color": ["get", "color"], "circle-stroke-width": 1.5,
    },
  });
  map.addLayer({
    id: "live-camera-points", source: "cameras", type: "circle",
    filter: ["!", ["has", "point_count"]],
    paint: {
      "circle-color": ["get", "color"], "circle-stroke-color": "#edfff9", "circle-stroke-width": 1.25,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 0, 4, 8, 5],
    },
  });
  map.addLayer({
    id: "camera-clusters", source: "cameras", type: "symbol",
    filter: ["has", "point_count"],
    layout: {
      "icon-image": ["concat", "camera-group-", ["to-string", ["min", 100, ["get", "point_count"]]]],
      "icon-allow-overlap": true, "icon-ignore-placement": true,
    },
  });
}

export async function zoomToCluster(map: LibreMap, hit: MapGeoJSONFeature, mounted: () => boolean) {
  const sourceId = hit.layer.id === "vessel-clusters" ? "vessels" : "cameras";
  const source = map.getSource(sourceId) as GeoJSONSource | undefined;
  if (!source || hit.geometry.type !== "Point") return;
  const [lon, lat] = hit.geometry.coordinates;
  const fallback = map.getZoom() + 2;
  const zoom = await source.getClusterExpansionZoom(Number(hit.properties.cluster_id))
    .catch(() => fallback);
  if (!mounted() || map.getSource(sourceId) !== source) return;
  map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom() + 1, zoom), duration: 500 });
}

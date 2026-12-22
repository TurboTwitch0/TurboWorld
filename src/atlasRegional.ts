import type { Map as LibreMap, GeoJSONSource } from "maplibre-gl";
import type { Observation } from "./types";

export const vesselHitLayers = ["vessel-clusters", "vessel-symbols", "vessel-positions"];
export const corridorHitLayer = "cable-corridors";
const license = '<a class="layer-credit" href="https://creativecommons.org/licenses/by/4.0/" rel="noopener" target="_blank">CC BY 4.0</a>';

function vesselSprite(map: LibreMap) {
  if (map.hasImage("ais-vessel")) return;
  const canvas = document.createElement("canvas");
  canvas.width = 80;
  canvas.height = 80;
  const c = canvas.getContext("2d")!;
  c.beginPath();
  c.moveTo(40, 6);
  c.lineTo(61, 34);
  c.lineTo(58, 69);
  c.lineTo(22, 69);
  c.lineTo(19, 34);
  c.closePath();
  c.lineWidth = 7;
  c.fillStyle = "#6ed8ff";
  c.strokeStyle = "#051727";
  c.stroke();
  c.fill();
  c.fillStyle = "#0c465e";
  c.fillRect(27, 46, 26, 9);
  map.addImage("ais-vessel", c.getImageData(0, 0, 80, 80), { pixelRatio: 3 });
}

export function updateVessels(map: LibreMap, items: Observation[] | undefined, stale: boolean) {
  const source = map.getSource<GeoJSONSource>("vessels");
  if (!items) {
    for (const layer of vesselHitLayers) if (map.getLayer(layer)) map.removeLayer(layer);
    if (source) map.removeSource("vessels");
    return;
  }
  const data: GeoJSON.FeatureCollection<GeoJSON.Point> = {
    type: "FeatureCollection",
    features: items.map(item => {
      const direction = item.details?.heading ?? item.details?.course;
      return {
        type: "Feature",
        geometry: { type: "Point", coordinates: [item.lon, item.lat] },
        properties: { id: item.id, bearing: Number.isFinite(direction) ? direction : null },
      };
    }),
  };
  if (source) source.setData(data);
  else {
    vesselSprite(map);
    map.addSource("vessels", {
      type: "geojson", data, cluster: true, clusterRadius: 40, clusterMaxZoom: 13,
      attribution: '<a href="https://www.digitraffic.fi/en/marine-traffic/" target="_blank" rel="noopener">Fintraffic / Digitraffic</a> · '+license,
    });
    map.addLayer({
      id: "vessel-clusters", source: "vessels", type: "symbol",
      filter: ["has","point_count"],
      layout: {
        "icon-image": ["concat","vessel-group-",["to-string",["min",100,["get","point_count"]]]],
        "icon-allow-overlap": true, "icon-ignore-placement": true,
      },
    }, "observation-glow");
    map.addLayer({
      id: "vessel-symbols", source: "vessels", type: "symbol",
      filter: ["all",["!",["has","point_count"]],["!=",["get","bearing"],null]],
      layout: {
        "icon-image": "ais-vessel", "icon-rotate":["get","bearing"], "icon-rotation-alignment":"map",
        "icon-size": ["interpolate",["linear"],["zoom"],4,0.77,10,1],
        "icon-allow-overlap": true, "icon-ignore-placement": true,
      },
    }, "observation-glow");
    map.addLayer({
      id: "vessel-positions", source: "vessels", type: "circle",
      filter: ["all",["!",["has","point_count"]],["==",["get","bearing"],null]],
      paint: { "circle-color":"#6ed8ff", "circle-radius":6, "circle-stroke-color":"#051727", "circle-stroke-width":2 },
    }, "observation-glow");
  }
  for (const layer of vesselHitLayers) {
    map.setPaintProperty(layer, layer === "vessel-positions" ? "circle-opacity" : "icon-opacity", stale ? 0.55 : 1);
  }
}

export function updateCorridors(map: LibreMap, paths?: GeoJSON.FeatureCollection<GeoJSON.MultiLineString>) {
  const source = map.getSource<GeoJSONSource>("cable-routes");
  const border = "cable-outline";
  if (!paths) {
    for (const layer of [corridorHitLayer, border]) if (map.getLayer(layer)) map.removeLayer(layer);
    if (source) map.removeSource("cable-routes");
    return;
  }
  if (source) return;
  map.addSource("cable-routes", {
    type: "geojson", data: paths,
    attribution: '<a href="https://emodnet.ec.europa.eu/en/human-activities" target="_blank" rel="noopener">EMODnet · Cogea Srl</a> · '+license,
  });
  // The generalized geometry is only meaningful at regional scales.
  for (const id of [border, corridorHitLayer]) {
    map.addLayer({
      id, source: "cable-routes", type: "line", maxzoom: 9,
      layout: { "line-cap":"round", "line-join":"round" },
      paint: {
        "line-color": id === border ? "#140d23" : "#deafff",
        "line-opacity": ["interpolate",["linear"],["zoom"],0,0.32,3,0.62,7,0.82,9,0],
        "line-width": ["interpolate",["linear"],["zoom"],1,id === border ? 1.8 : 0.8,6,id === border ? 3.4 : 1.8],
      },
    }, "observed-track");
  }
}

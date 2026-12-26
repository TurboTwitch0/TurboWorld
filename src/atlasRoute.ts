import { LngLatBounds, type Map as LibreMap } from "maplibre-gl";
import { atlasUsableBounds } from "./atlasLayout";
import type { FlightRoute } from "./flightRoutes.js";
import { mercatorArc, mercatorLimit as limit } from "./greatCircle.js";
import type { Observation } from "./types";

// MapLibre may display a second copy of an airport while fitting across
// ±180°. Use one consistent longitude branch for *both* airports, the
// aircraft hit target and button zooms, even if the centre wraps.
function near(lon: number, anchor: number) {
  return lon + 360 * Math.round((anchor - lon) / 360);
}

export function routeLongitude(map: LibreMap, route: FlightRoute | undefined, lon: number) {
  if (!route || !map.getRenderWorldCopies() || map.getProjection().type !== "mercator") return lon;
  const west = route.origin.lon;
  const middle = (west + near(route.destination.lon, west)) / 2;
  return near(lon, near(middle, map.getCenter().lng));
}

/** A temporary overlay, deliberately separate from the observed trace.
 * Install it only when the user asks to see the airport pair. */
export function showReferenceRoute(map: LibreMap, route: FlightRoute, report: Observation) {
  const area = map.getContainer().closest<HTMLElement>(".map-area")!;
  const paths = mercatorArc(route.arc);
  const wraps = Math.abs(route.destination.lon - route.origin.lon) > 180;
  const copies = map.getRenderWorldCopies();
  if (wraps) map.setRenderWorldCopies(true);
  const bounds = new LngLatBounds();
  function extend(lon: number, lat: number) {
    const lng = near(lon, route.origin.lon);
    bounds.extend([lng, Math.max(-limit, Math.min(limit, lat))]);
  }
  for (const [lon, lat] of route.arc) extend(lon, lat);
  extend(report.lon, report.lat);
  map.addSource("flight-reference", {
    type: "geojson",
    data: {
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: paths } },
        { type: "Feature", properties: {}, geometry: {
          type: "MultiPoint", coordinates: [route.arc[0], route.arc[route.arc.length - 1]],
        } },
      ],
    },
    tolerance: 0.1,
  });
  map.addLayer({
    id: "reference-outline", type: "line", source: "flight-reference",
    filter: ["==", ["geometry-type"], "LineString"],
    paint: { "line-width": 5, "line-color": "#0b1022", "line-opacity": 0.72 },
  }, "observed-track");
  map.addLayer({
    id: "reference-route", type: "line", source: "flight-reference",
    filter: ["==", ["geometry-type"], "LineString"],
    layout: { "line-join": "round" },
    paint: { "line-width": 2.5, "line-color": "#c7b6ff", "line-dasharray": [4, 2] },
  }, "observed-track");
  map.addLayer({
    id: "reference-airports", type: "circle", source: "flight-reference",
    filter: ["==", ["geometry-type"], "Point"],
    paint: { "circle-radius": 5, "circle-color": "#cebbff", "circle-stroke-color": "#171331", "circle-stroke-width": 2 },
  }, "observed-track");
  const airports = [route.origin, route.destination];
  const markers = airports.map(airport => {
    const element = document.createElement("div");
    element.className = "route-endpoint";
    element.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = airport.code;
    element.append(label);
    map.getCanvasContainer().append(element);
    return element;
  });

  const canvas = map.getCanvas();
  const oldClip = canvas.style.clipPath;
  let previous = "";
  let repaint = 0;
  let frame = atlasUsableBounds(area);
  function positionLabels() {
    const { top, bottom, box } = frame;
    const positions = airports.map(a => map.project([routeLongitude(map, route, a.lon), a.lat]));
    if (wraps) {
      // Wrap only to join the Pacific edges. If the viewport is wider
      // than one world, prevent a repeated flight, line and airport dots.
      const width = 512 * 2 ** map.getZoom();
      const gap = box.width - width;
      if (gap > 0 && !map.getPitch() && !map.getBearing() && map.getProjection().type === "mercator") {
        const middle = (positions[0].x + positions[1].x) / 2;
        const start = Math.max(0, Math.min(gap, middle - width / 2));
        canvas.style.clipPath = `inset(0 ${gap - start}px 0 ${start}px)`;
      } else canvas.style.clipPath = oldClip;
    }
    markers.forEach((label, i) => {
      const { x, y } = positions[i];
      label.style.transform = `translate(${x}px,${y}px)`;
      const other = positions[1 - i];
      // At small scales the aircraft can be directly over an airport. Keep
      // text outside the selection ring and away from the flight sheet.
      const above = box.top + y > bottom - 61 && box.top + y >= top + 61;
      const close = Math.abs(other.x - x) < 58 && Math.abs(other.y - y) < 32;
      label.dataset.side = close || (box.top + y > bottom - 61 && !above)
        ? (x > other.x ? "left" : "right") : above ? "top" : "bottom";
    });
  }
  map.on("move", positionLabels);
  // WebKit can present only one half of the wrapped raster on the frame
  // that finishes a resize. Wait for tiles and camera to settle, then
  // present once more. A persistent idle handler would keep rendering.
  function presentFit() {
    repaint = requestAnimationFrame(() => {
      repaint = 0;
      map.triggerRepaint();
    });
  }
  function fit() {
    frame = atlasUsableBounds(area);
    const { left, right, top, bottom, box } = frame;
    const width = right - left;
    const height = bottom - top;
    if (width < 60 || height < 60) return;
    const x = Math.min(wraps ? 32 : 48, width * 0.18);
    const y = Math.min(64, height * 0.22);
    const padX = (box.width - width) / 2 + x;
    const padY = (box.height - height) / 2 + y;
    const next = JSON.stringify([box.width, box.height, left, right, top, bottom]);
    if (next === previous) return;
    // Fit symmetrically first. Clamp the zoom *before* applying the offset:
    // an off-centre fitBounds below minZoom drifts under a short phone sheet.
    const camera = map.cameraForBounds(bounds, {
      padding: { left: padX, right: padX, top: padY, bottom: padY }, maxZoom: 11,
    });
    if (!camera || camera.zoom === undefined || !camera.center) return;
    const zoom = Math.max(map.getMinZoom(), camera.zoom);
    const offset = (left + right - box.left - box.right) / 2;
    const limitX = wraps ? 512 * 2 ** zoom * 0.44 : Infinity;
    if (wraps || previous) {
      cancelAnimationFrame(repaint);
      map.off("idle", presentFit);
      map.once("idle", presentFit);
    }
    map.easeTo({
      center: camera.center, zoom, bearing: 0, pitch: 0,
      offset: [Math.max(-limitX, Math.min(limitX, offset)), (top + bottom - box.top - box.bottom) / 2],
      duration: previous ? 0 : 700,
    }, { focusId: report.id });
    previous = next;
    positionLabels();
  }
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(area);
  const card = area.querySelector(".flight-detail");
  if (card) observer.observe(card);
  return () => {
    cancelAnimationFrame(repaint);
    observer.disconnect();
    map.off("move", positionLabels);
    map.off("idle", presentFit);
    canvas.style.clipPath = oldClip;
    for (const marker of markers) marker.remove();
    if (wraps && map.style) map.setRenderWorldCopies(copies);
    if (!map.style || !map.getLayer("reference-route")) return;
    map.removeLayer("reference-route");
    map.removeLayer("reference-outline");
    map.removeLayer("reference-airports");
    map.removeSource("flight-reference");
  };
}

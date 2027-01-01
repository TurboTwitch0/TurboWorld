import { LngLatBounds, type Map as LibreMap } from "maplibre-gl";
import { atlasUsableBounds } from "./atlasLayout";
import type { FlightRoute } from "./flightRoutes.js";
import { mercatorArc, projectedArc, mercatorLimit as limit } from "./greatCircle.js";
import type { Observation } from "./types";
import { airframePath } from "./aircraftSprite";
import type { Airframe } from "./airframes.js";

type RouteAircraft = {
  geometry: { coordinates: number[] };
  properties: { heading?: number; locatedOnly?: boolean; mode?: string; airframe?: Airframe };
};

// MapLibre may display a second copy of an airport while fitting across
// ±180°. Use one consistent longitude branch for *both* airports, the
// aircraft hit target and button zooms, even if the centre wraps.
function near(lon: number, anchor: number) {
  return lon + 360 * Math.round((anchor - lon) / 360);
}

function routeAnchor(map: LibreMap, route: FlightRoute) {
  if (!map.getRenderWorldCopies() || map.getProjection().type !== "mercator") return;
  const west = route.origin.lon;
  const middle = (west + near(route.destination.lon, west)) / 2;
  return near(middle, map.getCenter().lng);
}

export function routeLongitude(map: LibreMap, route: FlightRoute | undefined, lon: number) {
  const anchor = route && routeAnchor(map, route);
  return anchor === undefined ? lon : near(lon, anchor);
}

// Paint the reference in the same projection pass as its two airport
// labels. A separate GeoJSON tile worker can leave one or both halves of
// a route unpainted even after the map reports that its source is ready.
function routeDrawing(map: LibreMap, route: FlightRoute, currentFlight: () => RouteAircraft | undefined) {
  const paths = mercatorArc(route.arc);
  const ns = "http://www.w3.org/2000/svg";
  const preview = document.createElementNS(ns, "svg");
  preview.classList.add("route-preview-line");
  preview.setAttribute("aria-hidden", "true");
  const lines = ["halo", "dashes"].map(name => {
    const line = document.createElementNS(ns, "path");
    line.classList.add(name);
    preview.append(line);
    return line;
  });
  const dots = [route.origin, route.destination].map(() => {
    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("r", "5");
    preview.append(dot);
    return dot;
  });
  // Read the same feature as the map. Never put the plane on the arc
  // or infer a direction from the airport pair.
  const marker = document.createElementNS(ns, "g");
  const ring = document.createElementNS(ns, "circle");
  ring.setAttribute("r", "26");
  const plane = document.createElementNS(ns, "path");
  marker.append(ring, plane);
  preview.append(marker);
  let drawn: RouteAircraft | undefined;
  function refreshPlane() {
    const flight = currentFlight();
    if (!flight) {
      marker.style.display = "none";
      drawn = undefined;
      return;
    }
    if (drawn === flight) return;
    drawn = flight;
    const [lon, lat] = flight.geometry.coordinates;
    const { x, y } = map.project([routeLongitude(map, route, lon), lat]);
    const { airframe, heading, locatedOnly, mode } = flight.properties;
    const direction = !locatedOnly && typeof heading === "number" && Number.isFinite(heading);
    marker.style.display = "";
    marker.setAttribute("transform", `translate(${x} ${y})`);
    plane.style.opacity = mode === "stale" ? "0.4" : mode === "estimated" ? "0.92" : "1";
    plane.setAttribute("d", direction ? airframePath[airframe || "plane"] : "M32 23a9 9 0 1 0 .01 0Z");
    const turn = direction ? heading - map.getBearing() : 0;
    plane.setAttribute("transform", `rotate(${turn}) scale(.6) translate(-32 -32)`);
  }
  function position(width: number, height: number, airports: { x: number; y: number }[]) {
    const anchor = routeAnchor(map, route);
    const d = projectedArc(paths, (lon, lat) =>
      map.project([anchor === undefined ? lon : near(lon, anchor), lat]), width, height);
    for (const line of lines) line.setAttribute("d", d);
    dots.forEach((dot, i) => {
      dot.setAttribute("cx", String(airports[i].x));
      dot.setAttribute("cy", String(airports[i].y));
    });
    drawn = undefined;
    refreshPlane();
  }
  return { element: preview, position, refreshPlane };
}

/** A temporary overlay, deliberately separate from the observed trace.
 * Install it only when the user asks to see the airport pair. */
export function showReferenceRoute(
  map: LibreMap, route: FlightRoute, report: Observation, currentFlight: () => RouteAircraft | undefined,
) {
  const area = map.getContainer().closest<HTMLElement>(".map-area")!;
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
  const drawing = routeDrawing(map, route, currentFlight);
  map.getCanvasContainer().append(drawing.element);
  map.on("render", drawing.refreshPlane);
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
    drawing.element.style.clipPath = canvas.style.clipPath;
    drawing.position(box.width, box.height, positions);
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
    map.off("render", drawing.refreshPlane);
    drawing.element.remove();
    map.off("move", positionLabels);
    map.off("idle", presentFit);
    canvas.style.clipPath = oldClip;
    for (const marker of markers) marker.remove();
    if (wraps && map.style) map.setRenderWorldCopies(copies);
  };
}

import * as Cesium from "cesium";
import type { FlightRoute } from "./flightRoutes.js";

const V = Cesium.Cartesian3;
const scale = (v: Cesium.Cartesian3, factor: number) => V.multiplyByScalar(v, factor, new V());
const sum = (a: Cesium.Cartesian3, b: Cesium.Cartesian3) => V.add(a, b, new V());
const unit = (v: Cesium.Cartesian3) => V.normalize(v, new V());
const cross = (a: Cesium.Cartesian3, b: Cesium.Cartesian3) => V.cross(a, b, new V());

export function usesWholeEarth(route?: FlightRoute) {
  return (route?.distanceKm ?? 0) > 500;
}

// Keep the view between the navigation and the selected-flight sheet. On
// landscape phones the sheet sits at the side instead of below the map.
function roomForRoute(canvas: HTMLCanvasElement) {
  const workspace = canvas.closest(".cinema-workspace");
  const width = canvas.clientWidth, height = canvas.clientHeight;
  let left = 0, right = width, top = 0, bottom = height;
  const rect = (selector: string) => workspace?.querySelector(selector)?.getBoundingClientRect();
  const header = rect(".cinema-header"), nav = rect(".cinema-nav");
  const hud = rect(".cinema-flight-hud"), controls = rect(".cinema-view-controls");
  if (header) top = header.bottom;
  if (nav && nav.width < nav.height) left = nav.right;
  else if (nav && nav.top < height / 2) top = Math.max(top, nav.bottom);
  else if (nav) bottom = Math.min(bottom, nav.top);
  if (controls) bottom = Math.min(bottom, controls.top);
  if (hud && hud.left > width * 0.4 && hud.top < height * 0.43) right = hud.left;
  else if (hud) bottom = Math.min(bottom, hud.top);
  return { width, height, left, top, right, bottom };
}

/** Looking straight down at the midpoint places the camera in the plane of
 * the great circle, projecting even a long arc as a straight line. Move the
 * camera perpendicular to that plane. Only the viewpoint changes. */
function routeCamera(route: FlightRoute, canvas: HTMLCanvasElement) {
  const { origin, destination } = route;
  const a = unit(V.fromDegrees(origin.lon, origin.lat));
  const b = unit(V.fromDegrees(destination.lon, destination.lat));
  const middle = unit(sum(a, b));
  let right = unit(V.subtract(b, a, new V()));
  if (cross(middle, right).z < 0) right = scale(right, -1);
  const normal = unit(cross(middle, right));
  const half = V.angleBetween(a, b) / 2;
  const f = roomForRoute(canvas);
  const focalLength = Math.max(f.width, f.height) / (2 * Math.tan(Math.PI / 6));
  const span = Math.max(54, Math.min((f.right - f.left) / 2 - 48, (f.bottom - f.top - 78) * 1.8));
  // Close to the horizon the angle must shrink to keep both airports visible.
  const angle = Math.min(0.55, half * 0.85,
    Math.acos(Math.min(1, 0.21 / Math.cos(half))));
  const radial = sum(scale(middle, Math.cos(angle)), scale(normal, -Math.sin(angle)));
  const vertical = cross(radial, right);
  const radius = Cesium.Ellipsoid.WGS84.maximumRadius;
  const edge = Math.cos(angle) * Math.cos(half);
  const fit = edge + focalLength * Math.sin(half) / span;
  const distance = Math.min(radius + 29_000_000,
    Math.max(radius + 18_000, radius * fit, radius * 1.04 / Math.max(0.1, edge)));
  // Aim the centre of the projected arc at the open part of the viewport.
  // Reserve a little more space above it for the two airport labels.
  const elevation = (t: number) => Math.atan2(radius * Math.sin(angle) * Math.cos(t),
    distance - radius * Math.cos(angle) * Math.cos(t));
  const y = (f.height - f.top - f.bottom) / 2 - 10;
  const pitch = (elevation(0) + elevation(half)) / 2 - Math.atan2(y, focalLength);
  const yaw = Math.atan2((f.width - f.left - f.right) / 2, focalLength);
  const forward = sum(scale(radial, -Math.cos(pitch)), scale(vertical, Math.sin(pitch)));
  return {
    destination: scale(radial, distance),
    orientation: {
      direction: sum(scale(forward, Math.cos(yaw)), scale(right, Math.sin(yaw))),
      up: sum(scale(radial, Math.sin(pitch)), scale(vertical, Math.cos(pitch))),
    },
  };
}

/** Flight references never enter the ADS-B sample collection. At overview
 * scale the surface uses an ellipsoid. A slight rendering offset keeps the
 * dashes above the tessellated surface without adding a fictitious profile. */
export function showGlobeRoute(viewer: Cesium.Viewer, route: FlightRoute) {
  const { arc, origin, destination } = route;
  const distant = usesWholeEarth(route);
  const height = distant ? 1500 : 0;
  const heightReference = distant ? Cesium.HeightReference.NONE : Cesium.HeightReference.CLAMP_TO_GROUND;
  const color = Cesium.Color.fromCssColorString("#d3baff");
  const ink = Cesium.Color.fromCssColorString("#241d42");
  const line = viewer.entities.add({
    polyline: {
      positions: arc.map(([lon, lat]) => V.fromDegrees(lon, lat, height)),
      clampToGround: !distant,
      arcType: distant ? Cesium.ArcType.NONE : Cesium.ArcType.GEODESIC,
      width: 4,
      material: new Cesium.PolylineDashMaterialProperty({
        color, gapColor: ink.withAlpha(0.84), dashLength: 19,
      }),
    },
  });
  const endpoints = [origin, destination].map(airport => viewer.entities.add({
    position: V.fromDegrees(airport.lon, airport.lat, height),
    point: { heightReference, color, pixelSize: 9, outlineColor: ink, outlineWidth: 2 },
    label: {
      text: airport.code,
      font: "600 15px Inter, sans-serif",
      fillColor: Cesium.Color.WHITE,
      showBackground: true,
      backgroundColor: ink.withAlpha(0.95),
      pixelOffset: new Cesium.Cartesian2(0, -36),
      heightReference,
    },
  }));
  const { scene, camera } = viewer;
  camera.cancelFlight();
  camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
  function frame(duration: number) {
    camera.flyTo({ ...routeCamera(route, scene.canvas), duration });
    scene.requestRender();
  }
  frame(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1.15);
  let size = [scene.canvas.clientWidth, scene.canvas.clientHeight].join();
  const observer = new ResizeObserver(() => {
    const next = [scene.canvas.clientWidth, scene.canvas.clientHeight].join();
    if (next === size || viewer.isDestroyed() || !scene.canvas.clientHeight || !scene.canvas.clientWidth) return;
    size = next;
    frame(0);
  });
  observer.observe(scene.canvas);
  return () => {
    observer.disconnect();
    if (viewer.isDestroyed()) return;
    viewer.entities.remove(line);
    for (const end of endpoints) viewer.entities.remove(end);
    scene.requestRender();
  };
}

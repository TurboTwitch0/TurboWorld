import * as Cesium from "cesium";
import { flightViewport } from "./globeFlightViewport";

export function pickMapCenter(viewer: Cesium.Viewer) {
  const { camera, scene } = viewer;
  if (!scene.canvas.clientWidth || !scene.canvas.clientHeight) return;
  const center = new Cesium.Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2);
  const ray = camera.getPickRay(center);
  return ray && (scene.globe.pick(ray, scene) ?? camera.pickEllipsoid(center, scene.globe.ellipsoid));
}

type Step = { started: number; from: number; last: number; to: number } & (
  { kind: "zoom"; direction: Cesium.Cartesian3 } |
  { kind: "pan"; horizontal: boolean; axis: Cesium.Cartesian3; height: number }
);

/** Button and keyboard steps share the viewer's existing clock. Cesium still
 * owns drag, wheel and pinch, any of which can take over immediately. */
export function globeNavigation(viewer: Cesium.Viewer, free: () => boolean, reduced: MediaQueryList,
  selectedPoint: () => Cesium.Cartesian3 | undefined, onInput: () => void) {
  const { camera, scene, canvas } = viewer;
  let step: Step | undefined;

  function range() {
    const target = pickMapCenter(viewer);
    return target ? Cesium.Cartesian3.distance(camera.positionWC, target)
      : Math.max(0, camera.positionCartographic.height);
  }

  function cancel() {
    step = undefined;
  }

  function interrupt() {
    onInput();
    cancel();
  }

  function tick() {
    if (!step) return;
    if (!free()) return cancel();
    const progress = reduced.matches ? 1 : Math.min(1, (performance.now() - step.started) / 260);
    const eased = 1 - (1 - progress) ** 3;
    if (step.kind === "zoom") {
      const distance = step.from * (step.to / step.from) ** eased;
      camera.move(step.direction, step.last - distance);
      step.last = distance;
    } else {
      const angle = step.to * eased;
      camera.rotate(step.axis, angle - step.last);
      step.last = angle;
      // A rigid rotation keeps geocentric radius constant. Correct for the
      // ellipsoid so north/south pans don't also change altitude.
      const { longitude, latitude } = camera.positionCartographic;
      Cesium.Cartesian3.fromRadians(longitude, latitude, step.height, scene.globe.ellipsoid, camera.position);
    }
    if (progress === 1) cancel();
    scene.requestRender();
    return progress === 1;
  }

  function start(next: Step) {
    onInput();
    camera.cancelFlight();
    step = next;
    if (reduced.matches) tick();
    else scene.requestRender();
  }

  function zoomBy(factor: number) {
    if (!free() || !Number.isFinite(factor) || factor <= 0 || factor === 1) return;
    const target = selectedPoint();
    const V = Cesium.Cartesian3;
    const from = target ? V.distance(camera.positionWC, target) : range();
    if (!Number.isFinite(from) || from <= 0) return;
    // Travel along the ray through an off-centre aircraft. Moving straight
    // ahead would push a selected plane under the sheet on successive taps.
    const direction = target
      ? camera.worldToCameraCoordinatesVector(V.divideByScalar(V.subtract(target, camera.positionWC, new V()), from, new V()))
      : V.clone(camera.direction);
    const { minimumZoomDistance, maximumZoomDistance } = scene.screenSpaceCameraController;
    const to = Cesium.Math.clamp((step?.kind === "zoom" ? step.to : from) / factor,
      Math.min(from, minimumZoomDistance), Math.max(from, maximumZoomDistance));
    start({ kind: "zoom", direction, from, last: from, to, started: performance.now() });
  }

  function pan(key: string) {
    const horizontal = key === "ArrowLeft" || key === "ArrowRight";
    const sign = key === "ArrowUp" || key === "ArrowLeft" ? 1 : -1;
    const V = Cesium.Cartesian3;
    // Use screen right even when north is rotated away from screen up.
    const axis = horizontal ? V.cross(camera.position, camera.right, new V()) : V.clone(camera.right);
    const height = camera.positionCartographic.height;
    const distance = range();
    if (!Number.isFinite(distance + height) || distance <= 0 || !(V.magnitudeSquared(axis) > 1e-8)) return;
    const pending = step?.kind === "pan" && horizontal === step.horizontal ? step.to - step.last : 0;
    // Scale pans down to street level and bound key repeat on slow frames.
    const angle = sign * Math.min(0.16, distance * 0.16 / scene.globe.ellipsoid.maximumRadius);
    const to = Cesium.Math.clamp(angle + pending, -3 * Math.abs(angle), 3 * Math.abs(angle));
    start({ kind: "pan", horizontal, axis: V.normalize(axis, axis), height,
      from: 0, last: 0, to, started: performance.now() });
  }

  function keydown(event: KeyboardEvent) {
    if (!free() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "+" || event.key === "=") zoomBy(1.5);
    else if (event.key === "-" || event.key === "_") zoomBy(1 / 1.5);
    else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) pan(event.key);
    else return;
    event.preventDefault();
  }

  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "3D globe. In Free view use arrow keys to pan and plus or minus to zoom.");
  canvas.addEventListener("keydown", keydown);
  canvas.addEventListener("wheel", interrupt, { passive: true });
  canvas.addEventListener("pointerdown", interrupt);
  return {
    cancel, tick, zoomBy,
    dispose() {
      cancel();
      canvas.removeEventListener("keydown", keydown);
      canvas.removeEventListener("wheel", interrupt);
      canvas.removeEventListener("pointerdown", interrupt);
    },
  };
}

/**
 * A ground report often has no altitude. Aim vertically at its
 * coordinates and move the camera in the local tangent plane so the symbol
 * sits between the controls. Do not move the report to fit the sheet.
 */
export function frameFreeView(viewer: Cesium.Viewer, lon: number, lat: number, altitude: number) {
  const { camera, canvas, scene } = viewer;
  const workspace = canvas.closest(".cinema-workspace");
  const sheet = workspace?.querySelector(".cinema-flight-hud");
  const panel = workspace?.querySelector(".cinema-panel:not([hidden])");
  const target = Cesium.Cartesian3.fromDegrees(lon, lat, altitude);
  const transform = Cesium.Transforms.eastNorthUpToFixedFrame(target);
  let last = "";
  let stopped = false;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  function focus() {
    if (stopped || viewer.isDestroyed() || !(camera.frustum instanceof Cesium.PerspectiveFrustum)) return;
    const f = flightViewport(canvas, true);
    if (!f.width || !f.height || f.right <= f.left || f.bottom <= f.top) return;
    const key = [f.width, f.height, f.left, f.right, f.top, f.bottom].join();
    if (key === last) return;
    const duration = !last && !reduced.matches ? 0.95 : 0;
    const above = camera.positionCartographic.height - altitude;
    const height = last && above >= 30 && above < 15_000 ? above : 9000;
    // ResizeObserver can run before Cesium updates the aspect ratio.
    // A portrait fovy applied to a landscape canvas can push the target
    // all the way to the edge. Cesium's fov is for the longer dimension.
    const scale = 2 * height * Math.tan((camera.frustum.fov ?? Math.PI / 3) / 2) / Math.max(f.width, f.height);
    const east = (f.width - f.left - f.right) * scale / 2;
    const north = (f.top + f.bottom - f.height) * scale / 2;
    const destination = Cesium.Matrix4.multiplyByPoint(transform,
      new Cesium.Cartesian3(east, north, height), new Cesium.Cartesian3());
    last = key;
    camera.cancelFlight();
    camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    camera.flyTo({ destination, orientation: { heading: 0, pitch: -Math.PI/2, roll: 0 }, duration });
    scene.requestRender();
  }
  const observer = new ResizeObserver(focus);
  observer.observe(canvas);
  if (sheet) observer.observe(sheet);
  if (panel) observer.observe(panel);
  function stop() {
    stopped = true;
    observer.disconnect();
    canvas.removeEventListener("pointerdown", stop);
    canvas.removeEventListener("wheel", stop);
    canvas.removeEventListener("keydown", stop);
  }
  canvas.addEventListener("pointerdown", stop);
  canvas.addEventListener("wheel", stop, { passive: true });
  canvas.addEventListener("keydown", stop);
  focus();
  return stop;
}
